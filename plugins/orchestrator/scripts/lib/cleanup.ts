// Removes what ended orchestrated sessions leave behind: their worktree, its
// branch and their record. The rules for "ended" and "safe to remove" are in
// `ended.ts`; this module gathers the facts, acts, and logs each action.
//
// Every external command goes through `CleanupDeps`, so the decisions can be
// tested against a real repository with an invented process list.
//
// Safety, in short:
//
// - A worktree goes only through `git worktree remove` without --force, so git
//   refuses a dirty tree, a lock or submodules once more behind these checks.
// - When the process list or the open working directories cannot be read, or
//   their output does not list this process, no worktree is removed; when the
//   process list cannot be trusted, no record is.
// - A session whose notes hold an open question, or cannot be read, keeps its
//   worktree and its record: the question would vanish with them.
// - Worktree paths are compared as real paths on both sides, so a symlinked
//   `.claude` or `.claude/worktrees` never makes a checkout look gone.
// - Right before a removal, under the checkout's start lock, every fact the
//   decision rests on is read again with the same inspection: processes, open
//   directories, the worktree list (HEAD, branch, lock, nested worktrees), the
//   status with ignored files, and the records inside.
// - A record is removed only under its lock, while it is unchanged since the run
//   read it and its session is not live by a process list read again for that
//   phase.
// - A branch is deleted only when the merge was proven, never the default
//   branch or one another worktree has checked out, and only when it still
//   points at the proven commit (`update-ref -d <ref> <sha>`).
// - The content proof runs `merge-tree` in a scratch repository with no
//   configuration and no attributes, so a merge driver cannot fake a clean
//   merge, and it writes nothing into the repository. A dry run skips it.

import { type Dirent, appendFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CleanupAction,
  type CleanupKind,
  type EndedReason,
  type LockState,
  type MergeProof,
  type WorktreeEntry,
  type WorktreeFacts,
  type WorktreeState,
  PACKAGE_MANIFESTS,
  cleanupLine,
  endedReason,
  isRebuildable,
  parseClaudeLock,
  parseLsofCwd,
  parseStatusZ,
  parseWorktreeList,
  removalBlockers,
  worktreeOf,
} from "./ended.ts";
import { cleanupDue, cleanupLogPath, cleanupStampPath } from "./cleanup-spawn.ts";
import {
  type PruneResult,
  type StoreContext,
  HOOK_LOCK_WAIT_MS,
  LockBusy,
  aliasPath,
  freeLock,
  identityLiveIn,
  identityPath,
  listIdentities,
  notesPath,
  openNotesReason,
  presenceOf,
  panesLock,
  progressPath,
  prune,
  readIdentity,
  readProgress,
  recordLock,
  removeAlias,
  sameIdentity,
  tryLock,
  withLock,
  writeAtomic,
} from "./record-store.ts";
import { type OrchestratorIdentity, type OrchestratorRecord, ancestorsOf, familyRootLookup, inScope, mergeRecord, parentLookup, parseIdentity, parseLstart, parsePsStarts, psAllArgv, sameProcess } from "./state-core.ts";
import { trackerIdsPath } from "./tracker-ids.ts";
import { lockPathFor, mainCheckoutFromCommonDir } from "./window.ts";

export { freeLock, tryLock } from "./record-store.ts";

/** Records unchanged this long are removed by `prune`, unless their worktree is still on disk. */
export const PRUNE_DAYS = 7;

const OPERATION_FILES: readonly (readonly [string, string])[] = [
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
  ["MERGE_HEAD", "merge"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
  ["BISECT_LOG", "bisect"],
];

/** The environment of the content proof's git calls: no system or user configuration, no system attributes. */
const ISOLATED_GIT_ENV: Readonly<Record<string, string>> = { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ATTR_NOSYSTEM: "1" };

export type GitResult = { ok: boolean; out: string; err: string };
export type GitRun = (args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>) => GitResult;

/** Every external call the cleanup makes. `ps` and `lsof` return null when they cannot be read. */
export type CleanupDeps = {
  git: GitRun;
  /** `psAllArgv()`'s output: every process with its start time. */
  ps: () => string | null;
  /** `lsof -a -d cwd -Fpcn`'s output: every process's working directory. */
  lsof: () => string | null;
  now: () => number;
  log: (line: string) => void;
};

/** `sidecar` is a file `prune` took that was kept beside a record, or for one delivery. */
export type CleanupItem = { action: CleanupAction; kind: CleanupKind | "sidecar"; target: string; why: string };

export type CleanupReport = { status: "ran" | "busy" | "not-due"; dryRun: boolean; items: CleanupItem[] };

type Lsof = ReturnType<typeof parseLsofCwd>;

// --- system dependencies ------------------------------------------------------------

/** Runs git with `baseEnv`, never prompting and never taking optional locks (a status read writes no index). */
export function systemGit(baseEnv: Readonly<Record<string, string | undefined>>): GitRun {
  return (args, cwd, env = {}) => {
    try {
      const p = Bun.spawnSync(["git", ...args], {
        cwd,
        env: { ...baseEnv, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", ...env },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      return { ok: p.exitCode === 0, out: p.stdout.toString(), err: p.stderr.toString().trim() };
    } catch (err) {
      return { ok: false, out: "", err: err instanceof Error ? err.message : String(err) };
    }
  };
}

function commandText(argv: string[]): string | null {
  try {
    const p = Bun.spawnSync(argv, { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    return p.exitCode === 0 ? p.stdout.toString() : null;
  } catch {
    return null;
  }
}

/** Appends each line to `cleanup.log`. A line that cannot be written is dropped. */
export function appendCleanupLog(ctx: StoreContext): (line: string) => void {
  return (line) => {
    try {
      mkdirSync(ctx.stateDir, { recursive: true });
      appendFileSync(cleanupLogPath(ctx), `${line}\n`);
    } catch {
      // The log is a report; a full disk must not stop the cleanup itself.
    }
  };
}

export function systemDeps(ctx: StoreContext, env: Readonly<Record<string, string | undefined>>, now: () => number): CleanupDeps {
  return {
    git: systemGit(env),
    ps: () => commandText(psAllArgv()),
    lsof: () => commandText(["lsof", "-a", "-d", "cwd", "-Fpcn"]),
    now,
    log: appendCleanupLog(ctx),
  };
}

/**
 * The process list as start times by pid, or why it cannot be trusted: it was
 * not read, or it does not list this process with a start time in the form
 * the records keep.
 */
function readStarts(deps: CleanupDeps): { starts: ReadonlyMap<number, string> } | { error: string } {
  const text = deps.ps();
  if (text === null) return { error: "the process list could not be read" };
  const starts = parsePsStarts(text);
  const own = starts.get(process.pid);
  if (own === undefined || parseLstart(own) === null) return { error: "the process list does not show this process with a start time, so it cannot be trusted" };
  return { starts };
}

/** The open working directories, or null when `lsof` could not be read or its output does not list this process. */
function readLsof(deps: CleanupDeps): Lsof | null {
  const text = deps.lsof();
  if (text === null) return null;
  const parsed = parseLsofCwd(text);
  return parsed.some((p) => p.pid === process.pid) ? parsed : null;
}

// --- locks --------------------------------------------------------------------------

export function cleanupLockPath(ctx: StoreContext): string {
  return join(ctx.stateDir, "locks", "cleanup");
}

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

// --- records ------------------------------------------------------------------------

export type RecordRemoval =
  | { kind: "removed"; aliases: string[]; panes: boolean; failed: string[] }
  | { kind: "changed"; why: string }
  | { kind: "failed"; why: string };

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Removes a record whole, only while it is still the one the caller read:
 * identity, progress, notes, tracker ids, pane list and every alias naming its key
 * (the current session id and the previous ones).
 *
 * Everything runs under the locks of its pane list (tried once) and of the
 * record (up to 1 s), so no bind, progress write or pane change happens in
 * between. While either is busy, the record is kept: `changed`. So is one whose
 * notes hold an open question or cannot be read.
 *
 * A session on an older version of this plugin writes without the lock, so the
 * identity is still first moved aside (renamed to a `.tmp` name `prune` sweeps
 * later): a bind starting now finds no record to resume. The moved file is
 * compared with `expected` again, and a record that changed since (a session
 * resumed or rebound it) is put back and kept, as is one whose session
 * `isLive` says runs. An alias that names another record by the time it goes
 * is kept too, and left out of `aliases`.
 *
 * `failed` names files that exist and could not be removed.
 */
export function removeRecord(ctx: StoreContext, expected: OrchestratorIdentity, isLive: (identity: OrchestratorIdentity) => boolean): RecordRemoval {
  const { key } = expected;
  try {
    return withLock(ctx, panesLock(key), 0, () => withLock(ctx, recordLock(key), HOOK_LOCK_WAIT_MS, () => removeLocked(ctx, expected, isLive)));
  } catch (err) {
    if (err instanceof LockBusy) return { kind: "changed", why: "it is being written" };
    return { kind: "failed", why: `its lock could not be taken: ${errText(err)}` };
  }
}

function removeLocked(ctx: StoreContext, expected: OrchestratorIdentity, isLive: (identity: OrchestratorIdentity) => boolean): RecordRemoval {
  const { key } = expected;
  const current = readIdentity(ctx, key);
  if (current === null) return { kind: "changed", why: "its identity file is gone" };
  if (!sameIdentity(current, expected)) return { kind: "changed", why: "it changed during the run" };
  if (isLive(current)) return { kind: "changed", why: "its session is live again" };
  const open = openNotesReason(ctx, key);
  if (open !== null) return { kind: "changed", why: open };

  const path = identityPath(ctx, key);
  const aside = `${path}.${process.pid}.removing.tmp`;
  try {
    renameSync(path, aside);
  } catch (err) {
    return { kind: "failed", why: `${path} could not be moved aside: ${errText(err)}` };
  }
  const moved = readOrNull(aside);
  if (!sameIdentity(moved === null ? null : parseIdentity(moved), expected)) {
    try {
      linkSync(aside, path);
    } catch {
      // A bind wrote a new identity meanwhile: it is the record now.
    }
    unlinkQuiet(aside);
    return { kind: "changed", why: "it changed during the run" };
  }

  const failed: string[] = [];
  const unlink = (file: string): boolean => {
    try {
      unlinkSync(file);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") failed.push(`${file}: ${errText(err)}`);
      return false;
    }
  };
  const aliases = aliasesOf(ctx, key).filter((id) => removeAlias(ctx, id, key, (err) => failed.push(`${aliasPath(ctx, id)}: ${errText(err)}`)));
  unlink(progressPath(ctx, key));
  unlink(notesPath(ctx, key));
  unlink(trackerIdsPath(ctx, key));
  const panes = unlink(join(ctx.stateDir, "panes", `${key}.json`));
  unlink(aside);
  return { kind: "removed", aliases, panes, failed };
}

function aliasesOf(ctx: StoreContext, key: string): string[] {
  const dir = join(ctx.stateDir, "by-session");
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((name) => !name.endsWith(".tmp") && readOrNull(join(dir, name))?.trim() === key).sort();
}

function unlinkQuiet(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch {
    return false;
  }
}

/** One item per thing `prune` removed. */
export function pruneItems(result: PruneResult): CleanupItem[] {
  const items: CleanupItem[] = [];
  const add = (kind: CleanupItem["kind"], targets: string[], why: string) => {
    for (const target of targets) items.push({ action: "REMOVED", kind, target, why });
  };
  add("record", result.records, `not live, unchanged for ${PRUNE_DAYS} days, and no worktree of it on disk`);
  add("alias", result.aliases, "its record is gone");
  add("claim", result.claims, "older than 24 h");
  add("panes", result.panes, "its record is gone");
  add("prompt", result.prompts, "older than 24 h");
  add("sidecar", result.sidecars.filter((name) => !name.startsWith("deliveries/")), "its record is gone");
  add("sidecar", result.sidecars.filter((name) => name.startsWith("deliveries/")), "older than 24 h");
  add("temp", result.temps, "a write left it behind more than 1 h ago");
  return items;
}

// --- the run ------------------------------------------------------------------------

type Repo = { main: string; entries: WorktreeEntry[]; base: string | null; objects: string };

type Seen = {
  identity: OrchestratorIdentity;
  record: OrchestratorRecord;
  root: string | null;
  repo: Repo | null;
  state: WorktreeState;
  reason: EndedReason | null;
};

function realOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function inside(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function label(identity: OrchestratorIdentity): string {
  const parts = [`${identity.role} ${identity.name ?? "unnamed"}`];
  if (identity.ticket !== null) parts.push(identity.ticket.id);
  return `${identity.key} (${parts.join(", ")})`;
}

function reasonText(seen: Seen): string {
  if (seen.reason === "done") return `done ${iso(seen.record.doneAt ?? seen.record.updatedAt)}`;
  if (seen.reason === "worktree-gone") return `worktree gone, unchanged since ${iso(seen.record.updatedAt)}`;
  return `unchanged since ${iso(seen.record.updatedAt)}`;
}

function lockState(entry: WorktreeEntry, starts: ReadonlyMap<number, string>): LockState {
  if (entry.locked === null) return { kind: "none" };
  const claude = parseClaudeLock(entry.locked);
  if (claude === null) return { kind: "person", reason: entry.locked };
  return { kind: "claude", pid: claude.pid, live: sameProcess(claude.start, starts.get(claude.pid) ?? null) };
}

function processesIn(path: string, lsof: Lsof): { pid: number; command: string }[] {
  return lsof.filter((p) => p.pid !== process.pid && inside(p.cwd, path)).map((p) => ({ pid: p.pid, command: p.command }));
}

function proven(facts: WorktreeFacts): boolean {
  return facts.merge.proof === "ancestor" || (facts.merge.proof === "content" && facts.branch !== null);
}

/**
 * The first git checkout (a `.git` file or directory) under `dir`, as a path
 * relative to `root`; symlinks are not followed. Null when there is none.
 */
function checkoutUnder(root: string, dir: string): string | null {
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let entries: Dirent[];
    try {
      entries = readdirSync(join(root, current), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.name === ".git") return current.replace(/\/$/, "");
      if (e.isDirectory()) stack.push(`${current.replace(/\/$/, "")}/${e.name}`);
    }
  }
  return null;
}

/** The branch name `origin/HEAD` points at (`origin/main` → `main`), or null. */
function defaultBranchOf(base: string | null): string | null {
  if (base === null) return null;
  const slash = base.indexOf("/");
  return slash < 0 ? base : base.slice(slash + 1);
}

class Run {
  readonly items: CleanupItem[] = [];
  private readonly repos = new Map<string, Repo | null>();

  constructor(
    private readonly ctx: StoreContext,
    private readonly dryRun: boolean,
    private readonly deps: CleanupDeps,
    private readonly emit: (item: CleanupItem) => void,
  ) {}

  add(action: CleanupAction, kind: CleanupItem["kind"], target: string, why: string): void {
    const item = { action, kind, target, why };
    this.items.push(item);
    this.emit(item);
  }

  private git(args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): GitResult {
    return this.deps.git(args, cwd, env);
  }

  /** `git worktree list` of the checkout at `main`, every path resolved to its real path; null when it fails. */
  private listWorktrees(main: string): WorktreeEntry[] | null {
    const list = this.git(["worktree", "list", "--porcelain"], main);
    return list.ok ? parseWorktreeList(list.out).map((e) => ({ ...e, path: realOr(e.path) })) : null;
  }

  /** The main checkout at `main`, listed; null when it is not there, or is not the main checkout of its repository. */
  private repo(main: string): Repo | null {
    if (this.repos.has(main)) return this.repos.get(main) ?? null;
    let repo: Repo | null = null;
    if (existsSync(main)) {
      const real = realOr(main);
      const common = this.git(["rev-parse", "--path-format=absolute", "--git-common-dir"], real);
      const entries = common.ok && mainCheckoutFromCommonDir(common.out) === real ? this.listWorktrees(real) : null;
      if (entries !== null) {
        const head = this.git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], real);
        repo = { main: real, entries, base: head.ok && head.out.trim() !== "" ? head.out.trim() : null, objects: join(common.out.trim(), "objects") };
      }
    }
    this.repos.set(main, repo);
    return repo;
  }

  run(): void {
    const now = this.deps.now();
    const read = readStarts(this.deps);
    if ("error" in read) {
      this.add("FAILED", "run", "processes", `${read.error}; nothing that depends on liveness is removed in this run`);
      // Every record counts as live, so prune removes no record; its other sweeps still run.
      this.prune(() => true, () => false, now);
      return;
    }
    const starts = read.starts;
    const lsof = readLsof(this.deps);
    if (lsof === null) this.add("FAILED", "run", "open directories", "lsof could not be read, or its output does not list this process; no worktree is removed in this run");

    const live = (identity: OrchestratorIdentity) => identityLiveIn(this.ctx, identity, starts);
    const seen = listIdentities(this.ctx).map((identity) => this.see(identity, live(identity), now));

    // A record a live session of its scope (its product or its family) waits on stays, or that
    // dependency could never close.
    const parentOf = parentLookup(seen.map((s) => s.identity));
    const rootOf = familyRootLookup(parentOf);
    const waits: { waiter: OrchestratorIdentity; ref: string }[] = [];
    // A record on the parent chain of a live session stays too: a session in another repo
    // reaches its family (holds, dependencies, the band) only through that chain.
    const below = new Map<string, OrchestratorIdentity>();
    for (const s of seen) {
      if (!live(s.identity)) continue;
      for (const dep of s.record.deps) {
        if (dep.kind === "session" && dep.doneAt === null) waits.push({ waiter: s.identity, ref: dep.ref });
      }
      for (const key of ancestorsOf(s.identity.key, parentOf)) if (!below.has(key)) below.set(key, s.identity);
    }
    const waiterOf = (identity: OrchestratorIdentity) => {
      const w = waits.find(({ waiter, ref }) => (ref === identity.key || ref === identity.name) && inScope(waiter, identity, rootOf));
      return w === undefined ? undefined : (w.waiter.name ?? w.waiter.key);
    };
    const descendantOf = (identity: OrchestratorIdentity) => {
      const d = below.get(identity.key);
      return d === undefined ? undefined : (d.name ?? d.key);
    };

    const removedRoots = new Set<string>();
    if (lsof !== null) {
      const roots = new Map<string, Seen[]>();
      for (const s of seen) {
        if (s.reason === null || s.state !== "present" || s.root === null) continue;
        roots.set(s.root, [...(roots.get(s.root) ?? []), s]);
      }
      for (const [root, ended] of roots) {
        if (this.worktree(root, ended, starts, lsof, now)) removedRoots.add(root);
      }
    }

    const candidates = seen.filter((s) => s.reason !== null && (s.state === "gone" || (s.root !== null && removedRoots.has(s.root))));
    // Read again right before records go: a session may have been resumed since the snapshot.
    const again = candidates.length > 0 && !this.dryRun ? readStarts(this.deps) : null;
    for (const s of candidates) {
      const waiter = waiterOf(s.identity);
      if (waiter !== undefined) {
        this.add("KEPT", "record", s.identity.key, `${label(s.identity)} has ended, but the live session ${waiter} waits on it`);
        continue;
      }
      const descendant = descendantOf(s.identity);
      if (descendant !== undefined) {
        this.add("KEPT", "record", s.identity.key, `${label(s.identity)} has ended, but it is on the parent chain of the live session ${descendant}`);
        continue;
      }
      const open = openNotesReason(this.ctx, s.identity.key);
      if (open !== null) {
        this.add("KEPT", "record", s.identity.key, `${label(s.identity)} has ended, but ${open}`);
        continue;
      }
      const gone = s.state === "gone";
      const why = `${label(s.identity).slice(s.identity.key.length + 1)}, session ${s.identity.sessionId}: ended (${s.reason}), ${gone ? "worktree gone" : "worktree removed"}`;
      if (this.dryRun) {
        this.add("REMOVED", "record", s.identity.key, why);
        for (const id of aliasesOf(this.ctx, s.identity.key)) this.add("REMOVED", "alias", id, `named ${s.identity.key}, removed with its record`);
        if (existsSync(join(this.ctx.stateDir, "panes", `${s.identity.key}.json`))) this.add("REMOVED", "panes", s.identity.key, "the pane list of a removed record");
        continue;
      }
      if (again === null || "error" in again) {
        this.add("FAILED", "record", s.identity.key, `kept: ${again === null ? "no process list" : again.error} when read again before removal`);
        continue;
      }
      const startsNow = again.starts;
      const result = removeRecord(this.ctx, s.identity, (identity) => identityLiveIn(this.ctx, identity, startsNow));
      if (result.kind === "changed") {
        this.add("KEPT", "record", s.identity.key, `${label(s.identity)}: ${result.why}`);
        continue;
      }
      if (result.kind === "failed") {
        this.add("FAILED", "record", s.identity.key, `kept: ${result.why}`);
        continue;
      }
      this.add("REMOVED", "record", s.identity.key, why);
      for (const id of result.aliases) this.add("REMOVED", "alias", id, `named ${s.identity.key}, removed with its record`);
      if (result.panes) this.add("REMOVED", "panes", s.identity.key, "the pane list of a removed record");
      for (const file of result.failed) this.add("FAILED", "record", s.identity.key, `a file of the removed record could not be removed: ${file}`);
    }

    // Prune never removes a record a live session waits on; one whose worktree is on disk, or
    // on the parent chain of a live session, it keeps by itself.
    this.prune(live, (identity) => waiterOf(identity) !== undefined, now);
  }

  /**
   * Runs `prune`, dry in a dry run. A dry run leaves the records it reported
   * above on disk, so prune may report them and their aliases again; an item
   * already reported as removed is not repeated. A record this run reported as
   * kept or failed stays, whatever its age. One prune itself keeps for its notes
   * is reported as kept, a triage's among them. Right before a record goes, its
   * liveness is read from a new process list; when that cannot be read, it stays.
   */
  private prune(live: (identity: OrchestratorIdentity) => boolean, keep: (identity: OrchestratorIdentity) => boolean, now: number): void {
    const reported = new Set(this.items.filter((i) => i.action === "REMOVED").map((i) => `${i.kind}\0${i.target}`));
    const spared = new Set(this.items.filter((i) => i.kind === "record" && i.action !== "REMOVED").map((i) => i.target));
    const keepHere = (identity: OrchestratorIdentity): boolean => spared.has(identity.key) || keep(identity);
    const liveNow = (identity: OrchestratorIdentity): boolean => {
      const read = readStarts(this.deps);
      return "error" in read || identityLiveIn(this.ctx, identity, read.starts);
    };
    const kept = ({ key, identity }: { key: string; identity: OrchestratorIdentity | null }, why: string): void =>
      this.add("KEPT", "record", key, identity === null ? why : `${label(identity)} has ended, but ${why}`);
    for (const item of pruneItems(prune(this.ctx, { days: PRUNE_DAYS, now, live, liveNow, keep: keepHere, kept, dryRun: this.dryRun }))) {
      if (reported.has(`${item.kind}\0${item.target}`)) continue;
      this.add(item.action, item.kind, item.target, item.why);
    }
  }

  /**
   * Where a record's worktree stands. Both sides are real paths: the path the
   * record names, resolved, against every path git lists, resolved. A path on
   * disk that git does not list is `unknown`, never `gone`.
   */
  private see(identity: OrchestratorIdentity, isLive: boolean, now: number): Seen {
    const record = mergeRecord(identity, readProgress(this.ctx, identity.key));
    const wt = worktreeOf(identity.cwd);
    let state: WorktreeState = "none";
    let root: string | null = null;
    let repo: Repo | null = null;
    if (wt !== null) {
      repo = this.repo(wt.main);
      if (repo === null) state = "unknown";
      else {
        const paths = new Set([realOr(wt.root), realOr(join(repo.main, ".claude", "worktrees", wt.name))]);
        const entry = repo.entries.find((e) => paths.has(e.path));
        if (entry !== undefined) {
          root = entry.path;
          state = "present";
        } else state = presenceOf(wt.root).there ? "unknown" : "gone";
      }
    }
    return { identity, record, root, repo, state, reason: endedReason(record, { live: isLive, worktree: state }, now) };
  }

  /** The records whose cwd is inside `root`, read now, each with whether it has ended by `starts`. */
  private sessionsIn(root: string, starts: ReadonlyMap<number, string>, now: number): Seen[] {
    return listIdentities(this.ctx)
      .filter((identity) => inside(realOr(identity.cwd), root) || inside(identity.cwd, root))
      .map((identity) => this.see(identity, identityLiveIn(this.ctx, identity, starts), now));
  }

  /** One reason to keep the worktree at `root` for each ended session in it whose notes hold an open question or cannot be read. */
  private openQuestions(root: string, starts: ReadonlyMap<number, string>, now: number): string[] {
    return this.sessionsIn(root, starts, now).flatMap((s) => {
      const open = s.reason === null ? null : openNotesReason(this.ctx, s.identity.key);
      return open === null ? [] : [`${label(s.identity)} has ended, but ${open}`];
    });
  }

  /**
   * Every fact the removal decision rests on, read now. The same inspection
   * runs for the decision and again under the checkout lock right before the
   * removal, so nothing the second look relies on is a leftover of the first.
   */
  private inspect(repo: Repo, entry: WorktreeEntry, starts: ReadonlyMap<number, string>, lsof: Lsof, now: number): WorktreeFacts {
    const path = entry.path;
    const facts: WorktreeFacts = {
      path,
      branch: entry.branch,
      head: entry.head,
      unreadable: null,
      changed: [],
      untracked: [],
      ignored: [],
      ignoredCheckouts: [],
      operation: null,
      nested: repo.entries.filter((e) => e.path !== path && e.path.startsWith(`${path}/`)).map((e) => e.path),
      lock: lockState(entry, starts),
      processes: processesIn(path, lsof),
      activeSessions: this.sessionsIn(path, starts, now).filter((s) => s.reason === null).map((s) => label(s.identity)),
      merge: { base: repo.base, ahead: 0, proof: null, netDiffEmpty: false, unchecked: false },
    };
    const status = this.git(["status", "--porcelain=v1", "-z", "--ignored=matching", "--untracked-files=all"], path);
    if (!status.ok) facts.unreadable = `git status could not be read: ${status.err}`;
    else {
      const parsed = parseStatusZ(status.out);
      facts.changed = parsed.changed;
      facts.untracked = parsed.untracked;
      const isPackageRoot = (dir: string) => dir === "" || PACKAGE_MANIFESTS.some((m) => existsSync(join(path, dir, m)));
      facts.ignored = parsed.ignored.filter((p) => !isRebuildable(p, isPackageRoot));
      // `git worktree remove` deletes ignored files, a checkout of another repository among them.
      for (const p of parsed.ignored) {
        if (!p.endsWith("/") || facts.ignored.includes(p)) continue;
        const found = checkoutUnder(path, p);
        if (found !== null) facts.ignoredCheckouts.push(found);
      }
    }
    const gitDir = this.git(["rev-parse", "--absolute-git-dir"], path);
    if (!gitDir.ok) facts.unreadable ??= `its git dir could not be read: ${gitDir.err}`;
    else facts.operation = OPERATION_FILES.find(([file]) => existsSync(join(gitDir.out.trim(), file)))?.[1] ?? null;
    const merge = this.merge(repo, entry.head);
    facts.merge = merge.facts;
    if (merge.error !== null) facts.unreadable ??= merge.error;
    return facts;
  }

  private merge(repo: Repo, head: string): { facts: WorktreeFacts["merge"]; error: string | null } {
    const base = repo.base;
    const none = (error: string | null, ahead = 0, netDiffEmpty = false, unchecked = false) => ({
      facts: { base, ahead, proof: null as MergeProof, netDiffEmpty, unchecked },
      error,
    });
    if (base === null || head === "") return none(null);
    const count = this.git(["rev-list", "--count", `${base}..${head}`], repo.main);
    const ahead = Number(count.out.trim());
    if (!count.ok || !Number.isInteger(ahead)) return none(`commits ahead of ${base} could not be counted: ${count.err}`);
    if (ahead === 0 && this.git(["merge-base", "--is-ancestor", head, base], repo.main).ok) {
      return { facts: { base, ahead, proof: "ancestor", netDiffEmpty: false, unchecked: false }, error: null };
    }

    const mergeBase = this.git(["merge-base", base, head], repo.main);
    const diff = mergeBase.ok ? this.git(["diff", "--name-only", mergeBase.out.trim(), head], repo.main) : null;
    if (diff === null || !diff.ok) return none(null, ahead);
    const netDiffEmpty = diff.out.trim() === "";
    if (netDiffEmpty) return none(null, ahead, true);
    // The content proof writes tree objects; a dry run writes nothing, so it leaves the answer open.
    if (this.dryRun) return none(null, ahead, false, true);

    const baseCommit = this.git(["rev-parse", "--verify", `${base}^{commit}`], repo.main);
    const baseTree = this.git(["rev-parse", "--verify", `${base}^{tree}`], repo.main);
    if (!baseCommit.ok || !baseTree.ok) return none(null, ahead);
    // A scratch repository borrowing the objects: no repository config (merge drivers), no info/attributes.
    const scratch = mkdtempSync(join(tmpdir(), "orchestrator-merge-tree-"));
    try {
      const init = this.git(["init", "--quiet", "--bare", "--template=", scratch], scratch, ISOLATED_GIT_ENV);
      if (!init.ok) return none(null, ahead);
      writeFileSync(join(scratch, "objects", "info", "alternates"), `${repo.objects}\n`);
      const merged = this.git([`--git-dir=${scratch}`, "merge-tree", "--write-tree", baseCommit.out.trim(), head], scratch, ISOLATED_GIT_ENV);
      const tree = merged.out.split("\n")[0]?.trim() ?? "";
      const content = merged.ok && tree !== "" && tree === baseTree.out.trim();
      return { facts: { base, ahead, proof: content ? "content" : null, netDiffEmpty: false, unchecked: false }, error: null };
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  /** Inspects one candidate worktree and removes it when nothing blocks. True when it is gone (or would be, in a dry run). */
  private worktree(root: string, ended: readonly Seen[], starts: ReadonlyMap<number, string>, lsof: Lsof, now: number): boolean {
    const repo = ended[0]?.repo ?? null;
    const entry = repo?.entries.find((e) => e.path === root);
    if (repo === null || entry === undefined || entry.path === repo.entries[0]?.path) return false;
    const facts = this.inspect(repo, entry, starts, lsof, now);
    const blockers = [...removalBlockers(facts), ...this.openQuestions(root, starts, now)];
    if (blockers.length > 0) {
      this.add("KEPT", "worktree", root, blockers.join("; "));
      return false;
    }
    const sessions = ended.map((s) => `session ${label(s.identity)} ${reasonText(s)}`).join(", ");
    if (facts.merge.unchecked) {
      const who = facts.branch === null ? "HEAD" : `branch ${facts.branch}`;
      this.add(
        "CHECK",
        "worktree",
        root,
        `${sessions}; clean; ${who} is ${facts.merge.ahead} commits ahead of ${facts.merge.base}: a real run removes it only if merging it would change nothing, which a dry run does not check because the check writes objects`,
      );
      return false;
    }
    const unlock = facts.lock.kind === "claude" ? "; unlocked: the Claude Code that locked it is gone" : "";
    const why = `${sessions}; merged into ${facts.merge.base} (${facts.merge.proof}); clean${unlock}`;
    if (this.dryRun) {
      this.add("REMOVED", "worktree", root, why);
      const branchSkip = facts.branch === null ? null : this.branchKeep(repo, facts.branch, repo.entries.filter((e) => e.path !== root));
      if (facts.branch !== null && proven(facts) && branchSkip === null) this.add("REMOVED", "branch", `${facts.branch} at ${facts.head}`, `merged into ${facts.merge.base} (${facts.merge.proof})`);
      return true;
    }
    return this.remove(repo, root, facts, why, now);
  }

  /** Why `branch` must stay although it is proven merged: it is the default branch, or a worktree has it checked out. Null when it may go. */
  private branchKeep(repo: Repo, branch: string, entries: readonly WorktreeEntry[]): string | null {
    if (branch === defaultBranchOf(repo.base)) return `it is the default branch (${repo.base})`;
    const holder = entries.find((e) => e.branch === branch);
    return holder === undefined ? null : `it is checked out in ${holder.path}`;
  }

  private remove(repo: Repo, root: string, first: WorktreeFacts, why: string, now: number): boolean {
    const checkoutLock = lockPathFor(this.ctx.stateDir, repo.main);
    if (!tryLock(checkoutLock, "cleanup")) {
      this.add("KEPT", "worktree", root, "a session start in this checkout holds its lock; tried again on the next run");
      return false;
    }
    try {
      // Everything again, in the order the first look read it: a session may have been resumed,
      // a shell opened, a lock taken, a file written or a worktree nested since.
      const read = readStarts(this.deps);
      const lsof = readLsof(this.deps);
      if ("error" in read || lsof === null) {
        this.add("FAILED", "worktree", root, "the process list or the open directories could not be read again before removal; kept");
        return false;
      }
      const entries = this.listWorktrees(repo.main);
      const entry = entries?.find((e) => e.path === root);
      if (entries === null || entry === undefined) {
        this.add("FAILED", "worktree", root, "git no longer lists it; kept");
        return false;
      }
      if (entry.head !== first.head || entry.branch !== first.branch) {
        this.add("KEPT", "worktree", root, `its HEAD moved from ${first.branch ?? "detached"} at ${first.head} to ${entry.branch ?? "detached"} at ${entry.head} during the run`);
        return false;
      }
      const fresh: Repo = { ...repo, entries };
      const facts = this.inspect(fresh, entry, read.starts, lsof, now);
      const blockers = [...removalBlockers(facts), ...this.openQuestions(root, read.starts, now)];
      if (blockers.length > 0 || facts.merge.proof !== first.merge.proof) {
        this.add("KEPT", "worktree", root, blockers.length > 0 ? blockers.join("; ") : "its merge proof changed during the run");
        return false;
      }
      if (facts.lock.kind === "claude") {
        const unlocked = this.git(["worktree", "unlock", root], repo.main);
        if (!unlocked.ok) {
          this.add("FAILED", "worktree", root, `git worktree unlock: ${unlocked.err}`);
          return false;
        }
      }
      const removed = this.git(["worktree", "remove", root], repo.main);
      if (!removed.ok) {
        this.add("FAILED", "worktree", root, `git worktree remove: ${removed.err}`);
        return false;
      }
      this.add("REMOVED", "worktree", root, why);
      if (facts.branch !== null && proven(facts)) {
        const target = `${facts.branch} at ${facts.head}`;
        const after = this.listWorktrees(repo.main);
        const keep = after === null ? "the worktree list could not be read after the removal" : this.branchKeep(repo, facts.branch, after);
        if (keep !== null) this.add("KEPT", "branch", target, keep);
        else {
          const deleted = this.git(["update-ref", "-d", `refs/heads/${facts.branch}`, facts.head], repo.main);
          if (deleted.ok) this.add("REMOVED", "branch", target, `merged into ${facts.merge.base} (${facts.merge.proof})`);
          else this.add("FAILED", "branch", target, `kept: ${deleted.err}`);
        }
      }
      return true;
    } finally {
      freeLock(checkoutLock);
    }
  }
}

/**
 * One pass over the state dir: ended sessions' worktrees, branches and
 * records, then `prune`. Takes no lock; `runCleanup` does. Each item is passed
 * to `emit` as it happens and returned. A dry run reads everything, reports
 * what a real run would remove, `prune` included, and writes nothing anywhere:
 * a branch only a content merge could prove is reported as `CHECK`.
 */
export function cleanup(ctx: StoreContext, opts: { dryRun: boolean }, deps: CleanupDeps, emit: (item: CleanupItem) => void = () => {}): CleanupItem[] {
  const run = new Run(ctx, opts.dryRun, deps, emit);
  run.run();
  return run.items;
}

function cleanupStatePath(ctx: StoreContext): string {
  return join(ctx.stateDir, "cleanup-state.json");
}

function readKept(ctx: StoreContext): Record<string, string> {
  try {
    const parsed = JSON.parse(readFileSync(cleanupStatePath(ctx), "utf8")) as { kept?: unknown };
    return typeof parsed.kept === "object" && parsed.kept !== null ? (parsed.kept as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function touchStamp(ctx: StoreContext): void {
  const path = cleanupStampPath(ctx);
  const now = new Date();
  try {
    utimesSync(path, now, now);
  } catch {
    writeFileSync(path, "");
  }
}

/**
 * The cleanup as `orch-state cleanup` runs it. A dry run takes no lock and
 * writes nothing. Otherwise the cleanup lock is taken without waiting (`busy`
 * when another run holds it, before anything else is read); a background run
 * then checks the stamp under the lock (`not-due` while it is fresh). The
 * stamp is touched, the pass runs, and each item is logged; a kept item only
 * when its reasons differ from the last run's. The kept reasons are saved
 * only after a pass that completed. Anything thrown becomes one FAILED line.
 * The lock is always freed.
 */
export function runCleanup(ctx: StoreContext, opts: { dryRun: boolean; background: boolean }, deps: CleanupDeps): CleanupReport {
  if (opts.dryRun) return { status: "ran", dryRun: true, items: cleanup(ctx, { dryRun: true }, deps) };
  const lock = cleanupLockPath(ctx);
  if (!tryLock(lock, "cleanup")) return { status: "busy", dryRun: false, items: [] };
  const items: CleanupItem[] = [];
  try {
    if (opts.background && !cleanupDue(ctx, Date.now())) return { status: "not-due", dryRun: false, items };
    touchStamp(ctx);
    const before = readKept(ctx);
    const kept: Record<string, string> = {};
    const emit = (item: CleanupItem) => {
      items.push(item);
      if (item.action === "KEPT") {
        const id = `${item.kind} ${item.target}`;
        kept[id] = item.why;
        if (before[id] === item.why) return;
      }
      deps.log(cleanupLine(deps.now(), item.action, item.kind, item.target, item.why));
    };
    try {
      cleanup(ctx, { dryRun: false }, deps, emit);
      try {
        writeAtomic(cleanupStatePath(ctx), `${JSON.stringify({ kept }, null, 2)}\n`);
      } catch (err) {
        emit({ action: "FAILED", kind: "run", target: "cleanup-state.json", why: errText(err) });
      }
    } catch (err) {
      emit({ action: "FAILED", kind: "run", target: "cleanup", why: errText(err) });
    }
    return { status: "ran", dryRun: false, items };
  } finally {
    freeLock(lock);
  }
}
