/**
 * rebuild.ts — build a linked worktree's own index, for an engine whose index cannot be
 * copied but builds locally and free (a `rebuild` index descriptor).
 *
 * Two ways in:
 *
 *   - `rebuildWorktreeIndex`, in the foreground (the setup CLI), or as the body of the
 *     background runner (`build-runner.ts`, with `background` set).
 *   - `startBackgroundRebuild` (the start hook): settles the state record, then starts the
 *     runner as a detached process and returns at once. A large repository's build takes
 *     longer than a session start may.
 *
 * One foreground run, under the main tree's worktree lock (the one the copy takes, so the
 * two use cases never recover each other's live records):
 *
 *   recover a dead run -> eligibility (rows 6-8) -> state: copying -> the engine's build,
 *   cwd = this project dir -> marker a regular file ? state: complete : roll back, failed
 *
 * A background run takes the same lock only to decide and to write `building` (with its
 * pid), then builds without it, holding the worktree's own build lock instead: whether a
 * `building` record is live is a question for its pid.
 *
 * The build reads only this worktree's files; the main tree's index is not needed. Any
 * failure, or the deadline passing, deletes what the descriptor's `owned` allowlist names in
 * THIS worktree (never a file the VCS tracks), records `failed`, and leaves the remedy. A
 * `copying` record left by a run that died is rolled back by the next run.
 */

import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CATALOG, withProjectDir } from "../adapters/catalog";
import type { Env, IndexDescriptor } from "../core/index-descriptor";
import {
  eligibility,
  parseWorktreeState,
  worktreeBuildLogPath,
  worktreeLockPath,
  worktreeStatePath,
  type BlockStage,
  type InheritOutcome,
  type WorktreeLayout,
  type WorktreeState,
} from "../core/worktree";
import { whichOnPath } from "../setup/check";
import { containedKind } from "./containment";
import { LOCK_STALE_MS } from "./inherit";
import type { WorktreeIo } from "./ports";
import { leaveCopying, recoverDeadRun, writeRecord, type RunRecord } from "./recover";
import { ownedTrackedState, rollbackIndex } from "./state";

export type RebuildDescriptor = Extract<IndexDescriptor, { worktrees: "rebuild" }>;

export interface RebuildInput {
  layout: Extract<WorktreeLayout, { kind: "linked" }>;
  projectDir: string;
  home: string;
  env: Env;
  engineId: string;
  descriptor: RebuildDescriptor;
  /** The whole run's deadline, the lock wait included (background: the lock wait and the decision only). */
  budgetMs: number;
  /** Treat a `failed` record as absent (the setup CLI); the start hook never sets it. */
  retryFailed?: boolean;
  /** The descriptor of the engine a dead run recorded, when it is not `engineId`. Defaults to the catalog's. */
  descriptorOf?: (engineId: string) => IndexDescriptor | undefined;
  /** Whether a recorded background build's process still runs. Defaults to `pidAlive`. */
  isAlive?: (pid: number) => boolean;
  /**
   * Set by the background runner: the record says `building` with this pid while the build
   * runs, the main tree's lock is released before the build, and the build gets its own timeout.
   */
  background?: { pid: number; startedAt: number; buildTimeoutMs: number };
  /** Receives the engine's output once the build has run. */
  onOutput?: (stdout: string, stderr: string) => void;
}

/** A background build that has not finished in this long is stopped and recorded `failed`. */
export const BACKGROUND_BUILD_TIMEOUT_MS = 3_600_000;
/** The worktree build lock's stale bound: above the build's timeout, so a live runner is never reclaimed. */
export const BACKGROUND_LOCK_STALE_MS = BACKGROUND_BUILD_TIMEOUT_MS + 120_000;
/** The runner's wait for the main tree's lock: past its stale bound, the lock is reclaimable. */
export const BACKGROUND_DECIDE_BUDGET_MS = LOCK_STALE_MS + 30_000;

/** The reason recorded when a `building` record's process is gone and left no index. */
export const BACKGROUND_DIED_REASON = "the background build stopped before it finished";

/** At most this much budget left after the lock wait: do not start (nothing created, nothing recorded). */
const MIN_START_MS = 5_000;

/** The runner, started with bun by `startBackgroundRebuild`. */
const RUNNER_FILE = fileURLToPath(new URL("./build-runner.ts", import.meta.url));

function defaultDescriptorOf(engineId: string): IndexDescriptor | undefined {
  const entry = (CATALOG as Record<string, { index?: IndexDescriptor } | undefined>)[engineId];
  return entry?.index;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Whether process `pid` exists. Signal 0 only: it checks for the process and delivers
 * nothing. EPERM means it exists under another user.
 */
export function pidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A `building` record whose process still runs. */
export function buildingAlive(state: WorktreeState | undefined, isAlive: (pid: number) => boolean = pidAlive): boolean {
  return state?.phase === "building" && state.pid !== undefined && isAlive(state.pid);
}

type Prepared = { kind: "ready" } | { kind: "done"; outcome: InheritOutcome };

/** Never throws: every failure is an outcome. Every lock is released on every path. */
export async function rebuildWorktreeIndex(input: RebuildInput, io: WorktreeIo): Promise<InheritOutcome> {
  const { layout, projectDir, descriptor } = input;
  const deadline = io.now() + input.budgetMs;
  const remaining = (): number => deadline - io.now();
  const statePath = worktreeStatePath(input.env, input.home, projectDir);
  const rel = (p: string): string => (layout.relative === "" ? p : join(layout.relative, p));
  const run: RunRecord = { io, statePath, incarnation: layout.incarnation };
  const isAlive = input.isAlive ?? pidAlive;
  const background = input.background;

  // ---- the lock: the wait counts against the budget ------------------------------------
  const wait = remaining();
  if (wait <= 0) return { kind: "blocked", stage: "timeout", reason: "no time left to wait for the lock", advice: true };
  let lock: Awaited<ReturnType<WorktreeIo["acquireLock"]>>;
  try {
    lock = await io.acquireLock(worktreeLockPath(input.env, input.home, layout.mainRoot), {
      staleMs: LOCK_STALE_MS,
      waitMs: wait,
    });
  } catch (error) {
    return { kind: "blocked", stage: "timeout", reason: `the lock could not be taken: ${messageOf(error)}`, advice: true };
  }
  if (!lock.ok) return { kind: "blocked", stage: "timeout", reason: "the lock is held by another start", advice: true };

  let held = true;
  const release = async (): Promise<void> => {
    if (!held) return;
    held = false;
    await lock.release().catch(() => undefined);
  };
  try {
    const prepared = await prepare();
    if (prepared.kind === "done") return prepared.outcome;
    if (background === undefined) return await build(deadline);
    // The decision is recorded: the build runs without the main tree's lock.
    await release();
    return await build(io.now() + background.buildTimeoutMs);
  } catch (error) {
    return { kind: "blocked", stage: "state", reason: messageOf(error), advice: true };
  } finally {
    await release();
  }

  function record(s: Omit<WorktreeState, "engine" | "incarnation" | "updatedAt">): Promise<boolean> {
    return writeRecord(run, input.engineId, s);
  }

  /** Under the main tree's lock: recovery, eligibility, and the record that claims the build. */
  async function prepare(): Promise<Prepared> {
    const done = (outcome: InheritOutcome): Prepared => ({ kind: "done", outcome });
    const recorded = parseWorktreeState(io.readText(statePath), layout.incarnation);

    // Row 6: a `copying` record under the lock is a dead run; recovered with ITS engine's descriptor.
    if (recorded?.phase === "copying") {
      const dead =
        recorded.engine === input.engineId ? descriptor : (input.descriptorOf ?? defaultDescriptorOf)(recorded.engine);
      return done(await recoverDeadRun(run, { layout, projectDir, state: recorded, descriptor: dead }));
    }

    // A `building` record is this runner's own, a live background build (never two at once),
    // or a dead one, which is replaced.
    const ours = background !== undefined && recorded?.phase === "building" && recorded.pid === background.pid;
    if (!ours && buildingAlive(recorded, isAlive)) {
      return done({
        kind: "blocked",
        stage: "timeout",
        reason: "a background build of this worktree's index is still running; wait for it to finish",
        advice: false,
      });
    }

    const kinds = [descriptor.path, ...descriptor.owned].map((p) => containedKind(io, layout.root, rel(p)));
    const worktreeMarker = kinds.includes("other") ? "other" : (kinds[0] ?? "missing");
    const owned = await ownedTrackedState(io, { projectDir, owned: descriptor.owned, remainingMs: remaining });

    const restarting = recorded?.phase === "complete" && worktreeMarker === "missing";
    const retrying = recorded?.phase === "failed" && input.retryFailed === true;
    const replacing = recorded?.phase === "building";
    const command = descriptor.build[0];
    const verdict = eligibility({
      claudishChild: input.env["CLAUDISH_PANE_CHILD"] === "1",
      layout,
      engineId: input.engineId,
      setup: "active",
      descriptor,
      commandOnPath: command !== undefined && whichOnPath(command, input.env["PATH"], io) !== undefined,
      mainMarker: "missing",
      worktreeMarker,
      ownedTracked: !restarting && owned !== "clean",
      state: restarting || retrying || replacing ? undefined : recorded,
    });
    if (!verdict.ok) {
      if (verdict.reason !== "path_unsafe") return done({ kind: "skipped", reason: verdict.reason });
      if (worktreeMarker === "file") return done({ kind: "skipped", reason: "path_unsafe" });
      if (owned === "unknown" && worktreeMarker === "missing") {
        return done({ kind: "blocked", stage: "state", reason: "the VCS did not say whether engine files are tracked", advice: true });
      }
      const reason = "the worktree's index path is a link or a directory, or a file the VCS tracks sits under it";
      await record({ phase: "failed", stage: "path", reason });
      return done({ kind: "blocked", stage: "path", reason, advice: true });
    }

    if (background === undefined && remaining() <= Math.min(MIN_START_MS, Math.floor(input.budgetMs / 10))) {
      return done({ kind: "blocked", stage: "timeout", reason: "no time left to start after waiting for the lock", advice: true });
    }
    const claimed =
      background === undefined
        ? await record({ phase: "copying" })
        : await record({ phase: "building", pid: background.pid, startedAt: background.startedAt });
    if (!claimed) return done({ kind: "blocked", stage: "state", reason: "the state record could not be written", advice: true });
    return { kind: "ready" };
  }

  /** The engine's build, then `complete`, or roll back and `failed`. */
  async function build(buildDeadline: number): Promise<InheritOutcome> {
    const left = (): number => buildDeadline - io.now();
    const fail = async (stage: BlockStage, reason: string, markerMissing = false): Promise<InheritOutcome> => {
      const extra = markerMissing ? { markerMissing: true as const } : {};
      const rolled = await rollbackIndex(io, { projectDir, owned: descriptor.owned, marker: descriptor.path }).catch(() => ({
        ok: false,
      }));
      if (!rolled.ok) return { kind: "blocked", stage, reason, advice: false, ...extra };
      return { kind: "blocked", stage, reason, advice: await leaveCopying(run, input.engineId, stage, reason), ...extra };
    };

    try {
      const budget = left();
      if (budget <= 0) return await fail("build", "no time left for the build");
      const argv = withProjectDir(descriptor.build, projectDir);
      const result = await io.run(argv, { cwd: projectDir, timeoutMs: budget });
      input.onOutput?.(result.stdout, result.stderr);
      if (result.spawnError !== undefined) return await fail("build", `the engine's build did not start: ${result.spawnError}`);
      if (result.timedOut) return await fail("build", "the engine's build timed out");
      if (result.exitCode !== 0) return await fail("build", `the engine's build exited ${String(result.exitCode)}`);
      if (containedKind(io, layout.root, rel(descriptor.path)) !== "file") {
        return await fail("build", "the engine's build exited 0 but left no index", true);
      }
      if (left() <= 0) return await fail("build", "no time left to finish");
      if (!(await record({ phase: "complete" }))) return await fail("state", "the state record could not be written");
      return { kind: "built" };
    } catch (error) {
      return await fail("build", messageOf(error));
    }
  }
}

// ---------------------------------------------------------------------------
// The start hook: settle the record, start the background build, return at once
// ---------------------------------------------------------------------------

export type BackgroundStart =
  /** A background build was started. */
  | { kind: "started" }
  /** A background build of this worktree is still running. */
  | { kind: "running" }
  /** No index, and no build will start by itself: the last build failed (or its process died). */
  | { kind: "failed"; reason: string }
  /** Nothing to say: the worktree has its index, or the table does not want a build. */
  | { kind: "none" };

export const BACKGROUND_STARTED_MESSAGE =
  "Building this worktree's search index in the background; search uses it when it is done.";
export const BACKGROUND_RUNNING_MESSAGE = "This worktree's search index is still building in the background.";

/**
 * The user-facing text of a background start, or undefined for silence. `remedy` is the
 * setup CLI's `index <engine> --checkout worktree`, which builds the index in the foreground.
 */
export function renderBackgroundStart(result: BackgroundStart, remedy: string): string | undefined {
  switch (result.kind) {
    case "started":
      return BACKGROUND_STARTED_MESSAGE;
    case "running":
      return BACKGROUND_RUNNING_MESSAGE;
    case "failed":
      return `This worktree's search index could not be built (${result.reason}), so this worktree has no index yet. To build it, run: ${remedy}`;
    case "none":
      return undefined;
  }
}

export interface BackgroundStartInput {
  layout: Extract<WorktreeLayout, { kind: "linked" }>;
  projectDir: string;
  home: string;
  env: Env;
  engineId: string;
  descriptor: RebuildDescriptor;
}

export interface BackgroundDeps {
  isAlive?: (pid: number) => boolean;
  /** Starts the runner detached; returns its pid, or a reason it did not start. */
  startRunner?: (input: BackgroundStartInput, startedAt: number) => { pid: number } | { error: string };
}

/**
 * The hook's use case for a `rebuild` descriptor. Rows 1-5 are the caller's; this answers
 * the record (`building`, `failed`, `complete`) and the worktree's marker, then starts the
 * runner. Never runs the build itself and never waits for it. Never throws.
 */
export async function startBackgroundRebuild(
  input: BackgroundStartInput,
  io: WorktreeIo,
  deps: BackgroundDeps = {},
): Promise<BackgroundStart> {
  const { layout, projectDir, descriptor } = input;
  const isAlive = deps.isAlive ?? pidAlive;
  const statePath = worktreeStatePath(input.env, input.home, projectDir);
  const run: RunRecord = { io, statePath, incarnation: layout.incarnation };
  const rel = (p: string): string => (layout.relative === "" ? p : join(layout.relative, p));
  const marker = (): ReturnType<typeof containedKind> => containedKind(io, layout.root, rel(descriptor.path));
  const recorded = parseWorktreeState(io.readText(statePath), layout.incarnation);

  if (recorded?.phase === "building") {
    if (buildingAlive(recorded, isAlive)) return { kind: "running" };
    // The process is gone. An index it finished is kept; none is a failed build.
    if (marker() === "file") {
      await writeRecord(run, input.engineId, { phase: "complete" });
      return { kind: "none" };
    }
    await writeRecord(run, input.engineId, { phase: "failed", stage: "build", reason: BACKGROUND_DIED_REASON });
    return { kind: "failed", reason: BACKGROUND_DIED_REASON };
  }
  if (recorded?.phase === "failed") {
    // An index built since (by hand, or by the setup CLI that did not record it) ends the failure.
    if (marker() === "file") {
      await writeRecord(run, input.engineId, { phase: "complete" });
      return { kind: "none" };
    }
    return { kind: "failed", reason: recorded.reason ?? "an earlier build did not finish" };
  }

  const command = descriptor.build[0];
  const verdict = eligibility({
    claudishChild: input.env["CLAUDISH_PANE_CHILD"] === "1",
    layout,
    engineId: input.engineId,
    setup: "active",
    descriptor,
    commandOnPath: command !== undefined && whichOnPath(command, input.env["PATH"], io) !== undefined,
    mainMarker: "missing",
    worktreeMarker: marker(),
    // The runner asks the VCS under the lock; the hook does not wait for it.
    ownedTracked: false,
    state: recorded,
  });
  if (!verdict.ok) return { kind: "none" };

  const startedAt = io.now();
  const started = (deps.startRunner ?? startRunner)(input, startedAt);
  if ("error" in started) {
    const reason = `the background build did not start: ${started.error}`;
    await writeRecord(run, input.engineId, { phase: "failed", stage: "build", reason });
    return { kind: "failed", reason };
  }
  // The runner writes the same record under the lock; this one covers the moments before it does.
  await writeRecord(run, input.engineId, { phase: "building", pid: started.pid, startedAt });
  return { kind: "started" };
}

/** `bun build-runner.ts <projectDir> <engineId> <startedAt>`, detached, output to the log beside the record. */
function startRunner(input: BackgroundStartInput, startedAt: number): { pid: number } | { error: string } {
  const logPath = worktreeBuildLogPath(input.env, input.home, input.projectDir);
  let fd: number | undefined;
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    fd = openSync(logPath, "w", 0o600);
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(input.env)) if (value !== undefined) env[key] = value;
    const child = spawn(
      process.execPath,
      ["--env-file=/dev/null", "--config=/dev/null", RUNNER_FILE, input.projectDir, input.engineId, String(startedAt)],
      { cwd: input.projectDir, env, detached: true, stdio: ["ignore", fd, fd] },
    );
    // A start failure is reported here by the missing pid; the event itself must not crash the hook.
    child.on("error", () => undefined);
    if (child.pid === undefined) return { error: "no process was created" };
    child.unref();
    return { pid: child.pid };
  } catch (error) {
    return { error: messageOf(error) };
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Already closed.
      }
    }
  }
}
