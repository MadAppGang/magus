// When an orchestrated session has ended, and whether its worktree may go.
// Pure: every fact comes in as an argument, nothing is read or run here.
// `cleanup.ts` gathers the facts and acts on the answers.

import type { OrchestratorRecord } from "./state-core.ts";

/** How long a session that said `done` stays untouched, so a person can still resume it. */
export const ENDED_GRACE_MS = 24 * 3_600_000;
/** How long a session that never said `done` must be unchanged before it counts as ended. */
export const ENDED_QUIET_MS = 7 * 86_400_000;

/**
 * Ignored directories a worktree may be removed with: a tool rebuilds them.
 *
 * - `anyDepth`: names only a tool writes, matched as a directory at any depth;
 *   an entry with a slash matches those segments in a row.
 * - `packageRoot`: generic names a person could also give a folder of their
 *   own, matched only directly under a package root: the worktree root or a
 *   directory holding a package manifest (`PACKAGE_MANIFESTS`). So
 *   `packages/app/dist/` counts when `packages/app/package.json` exists, and
 *   `secrets/build/` does not.
 */
export const REBUILDABLE_DIRS = {
  anyDepth: ["node_modules", ".mnemex", "ai-docs/sessions", ".next", ".turbo"],
  packageRoot: ["dist", "build", "coverage", ".cache"],
} as const;

/** The files that make a directory a package root for `REBUILDABLE_DIRS.packageRoot`. */
export const PACKAGE_MANIFESTS = ["package.json", "pyproject.toml", "Cargo.toml", "go.mod"] as const;

export type EndedReason = "done" | "worktree-gone" | "quiet";

/** Where a record's worktree stands: listed by git, a worktree path git no longer lists, not a worktree path, or not checkable. */
export type WorktreeState = "present" | "gone" | "none" | "unknown";

/**
 * Why a session has ended, or null while it has not:
 *
 * - only a manager or child ends by this rule; triage never does;
 * - a live session never has;
 * - `done`: it said done, and 24 h passed since then with no later update;
 * - `worktree-gone`: its worktree is gone while its repository is there, and
 *   the record did not change for 24 h;
 * - `quiet`: the record did not change for 7 days.
 */
export function endedReason(
  record: Pick<OrchestratorRecord, "role" | "state" | "doneAt" | "updatedAt">,
  facts: { live: boolean; worktree: WorktreeState },
  now: number,
): EndedReason | null {
  if (record.role === "triage" || facts.live) return null;
  if (record.state === "done" && record.doneAt !== null && now - Math.max(record.doneAt, record.updatedAt) >= ENDED_GRACE_MS) return "done";
  if (facts.worktree === "gone" && now - record.updatedAt >= ENDED_GRACE_MS) return "worktree-gone";
  if (now - record.updatedAt >= ENDED_QUIET_MS) return "quiet";
  return null;
}

const WORKTREES = "/.claude/worktrees/";

/**
 * Splits `<main>/.claude/worktrees/<name>` (one trailing slash allowed). Null
 * for any other path: relative, with `.` or `..` segments, the main checkout,
 * a path deeper inside a worktree, or one with an empty main.
 */
export function worktreeOf(cwd: string): { main: string; root: string; name: string } | null {
  if (!cwd.startsWith("/")) return null;
  const path = cwd.endsWith("/") ? cwd.slice(0, -1) : cwd;
  if (path.split("/").some((segment) => segment === "." || segment === "..")) return null;
  const at = path.indexOf(WORKTREES);
  if (at <= 0) return null;
  const name = path.slice(at + WORKTREES.length);
  if (name === "" || name.includes("/")) return null;
  return { main: path.slice(0, at), root: path, name };
}

/**
 * The worktree root `<main>/.claude/worktrees/<name>` that `cwd` is at or
 * inside, by the same rules as `worktreeOf`; null when it is in none.
 */
export function worktreeRootOf(cwd: string): string | null {
  if (!cwd.startsWith("/")) return null;
  const at = cwd.indexOf(WORKTREES);
  if (at <= 0) return null;
  const name = cwd.slice(at + WORKTREES.length).split("/")[0] ?? "";
  return worktreeOf(`${cwd.slice(0, at)}${WORKTREES}${name}`)?.root ?? null;
}

/** One entry of `git worktree list --porcelain`. `locked` is the reason, `""` for a lock with none, null when unlocked. */
export type WorktreeEntry = { path: string; head: string; branch: string | null; locked: string | null; prunable: boolean };

export function parseWorktreeList(porcelain: string): WorktreeEntry[] {
  const out: WorktreeEntry[] = [];
  let entry: WorktreeEntry | null = null;
  for (const line of porcelain.split("\n")) {
    if (line.startsWith("worktree ")) {
      entry = { path: line.slice("worktree ".length), head: "", branch: null, locked: null, prunable: false };
      out.push(entry);
    } else if (entry === null) {
      continue;
    } else if (line.startsWith("HEAD ")) {
      entry.head = line.slice("HEAD ".length);
    } else if (line.startsWith("branch ")) {
      const ref = line.slice("branch ".length);
      entry.branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
    } else if (line === "locked" || line.startsWith("locked ")) {
      entry.locked = line.slice("locked".length).trim();
    } else if (line === "prunable" || line.startsWith("prunable ")) {
      entry.prunable = true;
    }
  }
  return out;
}

/** The lock reason Claude Code writes: `claude session <name> (pid <n> start <lstart>)`. Null for any other reason. */
export function parseClaudeLock(reason: string): { name: string; pid: number; start: string } | null {
  const m = /^claude session (.+) \(pid (\d+) start (.+)\)$/.exec(reason.trim());
  if (m === null) return null;
  return { name: m[1] ?? "", pid: Number(m[2]), start: m[3] ?? "" };
}

/** `lsof -a -d cwd -Fpcn`: one entry per process that has a cwd line. */
export function parseLsofCwd(text: string): { pid: number; command: string; cwd: string }[] {
  const out: { pid: number; command: string; cwd: string }[] = [];
  let pid: number | null = null;
  let command = "";
  for (const line of text.split("\n")) {
    const field = line.slice(0, 1);
    const value = line.slice(1);
    if (field === "p") {
      const n = Number(value);
      pid = Number.isInteger(n) && n > 0 ? n : null;
      command = "";
    } else if (field === "c") {
      command = value;
    } else if (field === "n" && pid !== null) {
      out.push({ pid, command, cwd: value });
    }
  }
  return out;
}

/**
 * `git status --porcelain=v1 -z --ignored=matching --untracked-files=all`:
 * tracked changes, untracked files and ignored paths. A rename or copy names
 * its old path in the next field, which is skipped.
 */
export function parseStatusZ(text: string): { changed: string[]; untracked: string[]; ignored: string[] } {
  const out = { changed: [] as string[], untracked: [] as string[], ignored: [] as string[] };
  const fields = text.split("\0");
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i] ?? "";
    if (field.length < 4) continue;
    const xy = field.slice(0, 2);
    const path = field.slice(3);
    if (xy === "??") out.untracked.push(path);
    else if (xy === "!!") out.ignored.push(path);
    else {
      out.changed.push(path);
      if (xy.includes("R") || xy.includes("C")) i++;
    }
  }
  return out;
}

/**
 * Whether an ignored path, relative to the worktree root, lies in a
 * rebuildable directory (`REBUILDABLE_DIRS`). `isPackageRoot` answers for a
 * directory relative to the worktree root, `""` being the root itself.
 */
export function isRebuildable(path: string, isPackageRoot: (dir: string) => boolean): boolean {
  // The directories on the path: a trailing "/" leaves an empty last segment, a file name is the last one.
  const dirs = path.split("/").slice(0, -1);
  for (const entry of REBUILDABLE_DIRS.anyDepth) {
    const want = entry.split("/");
    for (let i = 0; i + want.length <= dirs.length; i++) {
      if (want.every((w, j) => dirs[i + j] === w)) return true;
    }
  }
  const generic: readonly string[] = REBUILDABLE_DIRS.packageRoot;
  return dirs.some((dir, i) => generic.includes(dir) && isPackageRoot(dirs.slice(0, i).join("/")));
}

export type MergeProof = "ancestor" | "content" | null;

export type LockState = { kind: "none" } | { kind: "claude"; pid: number; live: boolean } | { kind: "person"; reason: string };

/** What the cleanup found about one candidate worktree. */
export type WorktreeFacts = {
  path: string;
  branch: string | null;
  head: string;
  /** Set when a git read about the worktree failed: it is then kept. */
  unreadable: string | null;
  changed: string[];
  untracked: string[];
  /** Ignored paths outside the rebuildable directories. */
  ignored: string[];
  /** Git checkouts (a `.git` file or directory) inside rebuildable ignored directories, relative paths. */
  ignoredCheckouts: string[];
  operation: string | null;
  nested: string[];
  lock: LockState;
  processes: { pid: number; command: string }[];
  /** Records whose cwd is in the worktree and whose session has not ended. */
  activeSessions: string[];
  /**
   * `unchecked`: the content proof was not run (a dry run writes no objects);
   * whether the branch merged is then undecided, not "not merged".
   */
  merge: { base: string | null; ahead: number; proof: MergeProof; netDiffEmpty: boolean; unchecked: boolean };
};

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function firstFew(items: readonly string[], few = 3): string {
  const shown = items.slice(0, few).join(", ");
  return items.length > few ? `${shown} and ${items.length - few} more` : shown;
}

/**
 * Every reason the worktree must stay, in words. Empty means it may be
 * removed, or, with `merge.unchecked`, that only the content proof is left to
 * decide. A detached HEAD is proven only by ancestry; a branch also by a
 * content merge with a non-empty net diff.
 */
export function removalBlockers(facts: WorktreeFacts): string[] {
  const out: string[] = [];
  if (facts.unreadable !== null) out.push(facts.unreadable);
  if (facts.changed.length > 0) out.push(plural(facts.changed.length, "changed file", "changed files"));
  if (facts.untracked.length > 0) out.push(`${plural(facts.untracked.length, "untracked file", "untracked files")}: ${firstFew(facts.untracked)}`);
  if (facts.ignored.length > 0) out.push(`${plural(facts.ignored.length, "ignored file", "ignored files")} that ${facts.ignored.length === 1 ? "is" : "are"} not rebuildable: ${firstFew(facts.ignored)}`);
  for (const checkout of facts.ignoredCheckouts) out.push(`a git checkout is inside an ignored directory: ${checkout}`);
  if (facts.operation !== null) out.push(`a ${facts.operation} is in progress`);
  for (const nested of facts.nested) out.push(`another worktree is inside it: ${nested}`);
  if (facts.lock.kind === "claude" && facts.lock.live) out.push(`locked by a running Claude Code (pid ${facts.lock.pid})`);
  if (facts.lock.kind === "person") out.push(facts.lock.reason === "" ? "locked with no reason" : `locked: ${JSON.stringify(facts.lock.reason)}`);
  if (facts.processes.length > 0) out.push(`a process works inside it: ${firstFew(facts.processes.map((p) => `${p.pid} ${p.command}`))}`);
  if (facts.activeSessions.length > 0) out.push(`a session recorded in it has not ended: ${firstFew(facts.activeSessions)}`);

  const { base, ahead, proof, netDiffEmpty, unchecked } = facts.merge;
  const who = facts.branch === null ? "HEAD" : `branch ${facts.branch}`;
  const proven = proof === "ancestor" || (proof === "content" && facts.branch !== null);
  if (base === null) out.push("no origin default branch to prove the work merged");
  else if (!proven && unchecked && facts.branch !== null) return out;
  else if (!proven && netDiffEmpty && facts.branch !== null)
    out.push(`${who} has ${plural(ahead, "commit", "commits")} ahead of ${base} whose changes cancel out, so nothing proves they landed`);
  else if (!proven) out.push(`${who} is ${plural(ahead, "commit", "commits")} ahead of ${base}, not merged`);
  return out;
}

/** `CHECK` is a dry run's only: nothing else keeps the worktree, and the content proof it skips decides. */
export type CleanupAction = "REMOVED" | "KEPT" | "FAILED" | "CHECK";
export type CleanupKind = "worktree" | "branch" | "record" | "alias" | "panes" | "claim" | "prompt" | "temp" | "run";

/** One line of `cleanup.log`: `<ISO time> <ACTION> <kind> <target>: <why>`, newlines folded. */
export function cleanupLine(at: number, action: CleanupAction, kind: string, target: string, why: string): string {
  return `${new Date(at).toISOString()} ${action} ${kind} ${target}: ${why.replace(/\s*\n\s*/g, " ")}`;
}
