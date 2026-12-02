#!/usr/bin/env bun
/**
 * build-runner.ts — the background build of one linked worktree's own index, started
 * detached by the start hook (`startBackgroundRebuild`), never by hand.
 *
 *   bun build-runner.ts <projectDir> <engineId> <startedAt>
 *
 * stdout and stderr are the log file beside the worktree's state record. It holds the
 * worktree's build lock for the whole run, then runs `rebuildWorktreeIndex` in background
 * mode: `building` with this pid while the engine builds, then `complete`, or a rollback and
 * `failed`. Whatever ends the run, the record never stays `building` with this pid.
 */

import { homedir } from "node:os";
import { join } from "node:path";

import { catalogEntry } from "../adapters/catalog";
import {
  parseWorktreeState,
  resolveWorktree,
  worktreeBuildLockPath,
  worktreeStatePath,
  type InheritOutcome,
} from "../core/worktree";
import { containedKind } from "./containment";
import { makeNodeWorktreeIo } from "./node-io";
import {
  BACKGROUND_BUILD_TIMEOUT_MS,
  BACKGROUND_DECIDE_BUDGET_MS,
  BACKGROUND_LOCK_STALE_MS,
  rebuildWorktreeIndex,
} from "./rebuild";
import { writeRecord } from "./recover";

function log(line: string): void {
  process.stderr.write(`${new Date().toISOString()} ${line}\n`);
}

function describe(outcome: InheritOutcome): string {
  if (outcome.kind === "blocked") return `blocked at ${outcome.stage}: ${outcome.reason}`;
  if (outcome.kind === "skipped") return `skipped: ${outcome.reason}`;
  if (outcome.kind === "built") return "built";
  return `inherited (${outcome.refresh})`;
}

async function main(): Promise<number> {
  const [projectDir, engineId, startedText] = process.argv.slice(2);
  if (projectDir === undefined || engineId === undefined) {
    log("usage: build-runner.ts <projectDir> <engineId> <startedAt>");
    return 2;
  }
  const env = process.env;
  const home = env["HOME"] !== undefined && env["HOME"] !== "" ? env["HOME"] : homedir();
  const io = makeNodeWorktreeIo(env);
  const startedAt = Number.isFinite(Number(startedText)) ? Number(startedText) : io.now();

  const layout = resolveWorktree(projectDir, io);
  const descriptor = catalogEntry(engineId)?.index;
  if (layout.kind !== "linked" || descriptor?.worktrees !== "rebuild") {
    log(`nothing to build: ${layout.kind !== "linked" ? "not a linked worktree" : `${engineId} does not build per worktree`}`);
    return 0;
  }
  const statePath = worktreeStatePath(env, home, projectDir);
  const run = { io, statePath, incarnation: layout.incarnation };
  const rel = (p: string): string => (layout.relative === "" ? p : join(layout.relative, p));

  /** The record must not say `building` with this pid once the runner exits. */
  const settle = async (reason: string): Promise<void> => {
    const state = parseWorktreeState(io.readText(statePath), layout.incarnation);
    if (state?.phase !== "building" || state.pid !== process.pid) return;
    if (containedKind(io, layout.root, rel(descriptor.path)) === "file") {
      await writeRecord(run, engineId, { phase: "complete" });
    } else {
      await writeRecord(run, engineId, { phase: "failed", stage: "build", reason });
    }
  };

  log(`building ${engineId} index in ${projectDir}`);
  const lock = await io.acquireLock(worktreeBuildLockPath(env, home, projectDir), {
    staleMs: BACKGROUND_LOCK_STALE_MS,
    waitMs: BACKGROUND_BUILD_TIMEOUT_MS,
  });
  if (!lock.ok) {
    log("another build of this worktree's index held its lock for too long");
    await settle("another build of this worktree's index did not finish");
    return 1;
  }
  try {
    const outcome = await rebuildWorktreeIndex(
      {
        layout,
        projectDir,
        home,
        env,
        engineId,
        descriptor,
        budgetMs: BACKGROUND_DECIDE_BUDGET_MS,
        background: { pid: process.pid, startedAt, buildTimeoutMs: BACKGROUND_BUILD_TIMEOUT_MS },
        onOutput: (stdout, stderr) => {
          if (stdout !== "") process.stderr.write(stdout.endsWith("\n") ? stdout : `${stdout}\n`);
          if (stderr !== "") process.stderr.write(stderr.endsWith("\n") ? stderr : `${stderr}\n`);
        },
      },
      io,
    );
    log(describe(outcome));
    await settle(outcome.kind === "blocked" ? outcome.reason : describe(outcome));
    return outcome.kind === "built" || outcome.kind === "skipped" ? 0 : 1;
  } finally {
    await lock.release().catch(() => undefined);
  }
}

if (import.meta.main) {
  let code = 1;
  try {
    code = await main();
  } catch (error) {
    log(`failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  process.exit(code);
}
