import { describe, expect, test } from "bun:test";
import {
  ENDED_GRACE_MS,
  ENDED_QUIET_MS,
  REBUILDABLE_DIRS,
  type WorktreeFacts,
  cleanupLine,
  endedReason,
  isRebuildable,
  parseClaudeLock,
  parseLsofCwd,
  parseStatusZ,
  parseWorktreeList,
  removalBlockers,
  worktreeOf,
  worktreeRootOf,
} from "./ended";

const NOW = Date.UTC(2026, 11, 1, 6, 0, 0);
const HOUR = 3_600_000;
const base = { role: "child" as const, state: "active" as const, doneAt: null, updatedAt: NOW - HOUR };
const present = { live: false, worktree: "present" as const };

describe("endedReason", () => {
  test("a live session is never ended", () => {
    for (const worktree of ["present", "gone", "none", "unknown"] as const) {
      expect(endedReason({ ...base, state: "done", doneAt: NOW - 30 * 24 * HOUR, updatedAt: NOW - 30 * 24 * HOUR }, { live: true, worktree }, NOW)).toBeNull();
    }
  });

  test("a done session ends 24 h after it said done, not before", () => {
    const done = (at: number) => ({ ...base, state: "done" as const, doneAt: at, updatedAt: at });
    expect(endedReason(done(NOW - ENDED_GRACE_MS), present, NOW)).toBe("done");
    expect(endedReason(done(NOW - ENDED_GRACE_MS + 1), present, NOW)).toBeNull();
    expect(endedReason(done(NOW - HOUR), present, NOW)).toBeNull();
  });

  test("a later update after done restarts the grace", () => {
    const r = { ...base, state: "done" as const, doneAt: NOW - 3 * ENDED_GRACE_MS, updatedAt: NOW - HOUR };
    expect(endedReason(r, present, NOW)).toBeNull();
  });

  test("a session that never said done ends only after 7 quiet days or when its worktree is gone", () => {
    expect(endedReason({ ...base, updatedAt: NOW - 6 * 24 * HOUR }, present, NOW)).toBeNull();
    expect(endedReason({ ...base, updatedAt: NOW - ENDED_QUIET_MS }, present, NOW)).toBe("quiet");
    expect(endedReason({ ...base, updatedAt: NOW - ENDED_GRACE_MS }, { live: false, worktree: "gone" }, NOW)).toBe("worktree-gone");
    expect(endedReason({ ...base, updatedAt: NOW - HOUR }, { live: false, worktree: "gone" }, NOW)).toBeNull();
    expect(endedReason({ ...base, updatedAt: NOW - ENDED_GRACE_MS }, { live: false, worktree: "unknown" }, NOW)).toBeNull();
  });

  test("triage is never ended by this rule", () => {
    const r = { ...base, role: "triage" as const, state: "done" as const, doneAt: NOW - ENDED_QUIET_MS, updatedAt: NOW - ENDED_QUIET_MS };
    expect(endedReason(r, { live: false, worktree: "gone" }, NOW)).toBeNull();
  });
});

describe("worktreeOf", () => {
  test("accepts only <main>/.claude/worktrees/<name>", () => {
    expect(worktreeOf("/repo/.claude/worktrees/feature-x")).toEqual({ main: "/repo", root: "/repo/.claude/worktrees/feature-x", name: "feature-x" });
    expect(worktreeOf("/repo/.claude/worktrees/feature-x/")).toEqual({ main: "/repo", root: "/repo/.claude/worktrees/feature-x", name: "feature-x" });
    expect(worktreeOf("/repo")).toBeNull();
    expect(worktreeOf("/repo/.claude/worktrees")).toBeNull();
    expect(worktreeOf("/repo/.claude/worktrees/x/benches/setups/stale-tree")).toBeNull();
    expect(worktreeOf("/elsewhere/project")).toBeNull();
    expect(worktreeOf("/repo/.claude/worktrees/..")).toBeNull();
    expect(worktreeOf("/repo/../other/.claude/worktrees/x")).toBeNull();
    expect(worktreeOf("/repo/./.claude/worktrees/x")).toBeNull();
    expect(worktreeOf("relative/.claude/worktrees/x")).toBeNull();
    expect(worktreeOf("/.claude/worktrees/x")).toBeNull();
  });
});

describe("parseWorktreeList", () => {
  test("reads branch, detached, locked and prunable entries", () => {
    const text = [
      "worktree /main",
      "HEAD 1111111111111111111111111111111111111111",
      "branch refs/heads/main",
      "",
      "worktree /main/.claude/worktrees/magus-stale-lock",
      "HEAD 2222222222222222222222222222222222222222",
      "branch refs/heads/worktree-magus-stale-lock",
      "locked claude session magus-stale-lock (pid 57240 start Tue Dec  1 05:51:47 2026)",
      "",
      "worktree /main/.claude/worktrees/abc-1-skill-sync",
      "HEAD 3333333333333333333333333333333333333333",
      "branch refs/heads/worktree-abc-1-skill-sync",
      "",
      "worktree /main/.claude/worktrees/abc-2-refactor/benches/sample/setups/stale-tree",
      "HEAD 4444444444444444444444444444444444444444",
      "detached",
      "prunable gitdir file points to non-existent location",
      "",
      "worktree /main/.claude/worktrees/plain-lock",
      "HEAD 5555555555555555555555555555555555555555",
      "branch refs/heads/plain",
      "locked",
      "",
    ].join("\n");
    expect(parseWorktreeList(text)).toEqual([
      { path: "/main", head: "1111111111111111111111111111111111111111", branch: "main", locked: null, prunable: false },
      { path: "/main/.claude/worktrees/magus-stale-lock", head: "2222222222222222222222222222222222222222", branch: "worktree-magus-stale-lock", locked: "claude session magus-stale-lock (pid 57240 start Tue Dec  1 05:51:47 2026)", prunable: false },
      { path: "/main/.claude/worktrees/abc-1-skill-sync", head: "3333333333333333333333333333333333333333", branch: "worktree-abc-1-skill-sync", locked: null, prunable: false },
      { path: "/main/.claude/worktrees/abc-2-refactor/benches/sample/setups/stale-tree", head: "4444444444444444444444444444444444444444", branch: null, locked: null, prunable: true },
      { path: "/main/.claude/worktrees/plain-lock", head: "5555555555555555555555555555555555555555", branch: "plain", locked: "", prunable: false },
    ]);
    expect(parseWorktreeList("")).toEqual([]);
  });
});

describe("parseClaudeLock", () => {
  test("reads pid and start, and rejects any other reason", () => {
    expect(parseClaudeLock("claude session magus-stale-lock (pid 57240 start Tue Dec  1 05:51:47 2026)")).toEqual({ name: "magus-stale-lock", pid: 57240, start: "Tue Dec  1 05:51:47 2026" });
    expect(parseClaudeLock("")).toBeNull();
    expect(parseClaudeLock("keep: on a USB drive")).toBeNull();
    expect(parseClaudeLock("claude session x (pid abc start Tue Dec  1 05:51:47 2026)")).toBeNull();
    expect(parseClaudeLock("my claude session x (pid 1 start Tue Dec  1 05:51:47 2026)")).toBeNull();
  });
});

describe("parseLsofCwd", () => {
  test("reads pid, command and cwd per process", () => {
    const text = ["p101", "czsh", "fcwd", "n/main/.claude/worktrees/x", "p202", "cnode", "fcwd", "n/tmp", "p303", "cbroken", ""].join("\n");
    expect(parseLsofCwd(text)).toEqual([
      { pid: 101, command: "zsh", cwd: "/main/.claude/worktrees/x" },
      { pid: 202, command: "node", cwd: "/tmp" },
    ]);
  });
});

describe("parseStatusZ", () => {
  test("splits changed, untracked and ignored paths, renames counted once", () => {
    const text = [" M a.ts", "R  new.ts", "old.ts", "?? notes.txt", "!! node_modules/", "!! .env.local", ""].join("\0");
    expect(parseStatusZ(text)).toEqual({ changed: ["a.ts", "new.ts"], untracked: ["notes.txt"], ignored: ["node_modules/", ".env.local"] });
  });
});

describe("rebuildable ignored files", () => {
  // The worktree root ("") and one package below it.
  const roots = new Set(["", "tools/x"]);
  const atRoot = (dir: string) => roots.has(dir);

  test("the lists are defined once", () => {
    expect([...REBUILDABLE_DIRS.anyDepth]).toEqual(["node_modules", ".mnemex", "ai-docs/sessions", ".next", ".turbo"]);
    expect([...REBUILDABLE_DIRS.packageRoot]).toEqual(["dist", "build", "coverage", ".cache"]);
  });
  test("matches the directory at the top or nested, never a file of that name or a lookalike", () => {
    for (const path of ["node_modules/", "node_modules/x/y.js", "packages/a/node_modules/", ".mnemex/", "ai-docs/sessions/", "ai-docs/sessions/run/x.md", "tools/x/dist/", "build/", "web/.next/", ".turbo/", "coverage/", ".cache/"]) {
      expect(isRebuildable(path, atRoot)).toBe(true);
    }
    for (const path of [".env.local", "data/local.db", "dist", "node_modules_backup/", "ai-docs/", "ai-docs/other/", "sessions/", "builds/", "src/build.ts"]) {
      expect(isRebuildable(path, atRoot)).toBe(false);
    }
  });
  test("a generic build directory name counts only at a package root; a tool's own directory at any depth", () => {
    for (const path of ["secrets/build/key.pem", "src/.cache/notes.txt", "docs/dist/", "tools/y/coverage/x"]) {
      expect(isRebuildable(path, atRoot)).toBe(false);
    }
    for (const path of ["dist/out.js", "tools/x/build/", "tools/y/node_modules/x/index.js", "nested/ai-docs/sessions/run/log.md", "deep/web/.next/x"]) {
      expect(isRebuildable(path, atRoot)).toBe(true);
    }
  });
});

const clean: WorktreeFacts = {
  path: "/main/.claude/worktrees/x",
  branch: "worktree-x",
  head: "abc",
  unreadable: null,
  changed: [],
  untracked: [],
  ignored: [],
  ignoredCheckouts: [],
  operation: null,
  nested: [],
  lock: { kind: "none" },
  processes: [],
  activeSessions: [],
  merge: { base: "origin/main", ahead: 0, proof: "ancestor", netDiffEmpty: false, unchecked: false },
};

describe("removalBlockers", () => {
  test("a clean, merged, unlocked worktree has none", () => {
    expect(removalBlockers(clean)).toEqual([]);
    expect(removalBlockers({ ...clean, merge: { base: "origin/main", ahead: 2, proof: "content", netDiffEmpty: false, unchecked: false } })).toEqual([]);
    expect(removalBlockers({ ...clean, lock: { kind: "claude", pid: 9, live: false } })).toEqual([]);
  });

  test("names each blocker", () => {
    const one = (patch: Partial<WorktreeFacts>) => removalBlockers({ ...clean, ...patch });
    expect(one({ changed: ["a", "b"] })).toEqual(["2 changed files"]);
    expect(one({ untracked: ["c"] })).toEqual(["1 untracked file: c"]);
    expect(one({ ignored: [".env.local", "data/local.db", "x", "y"] })).toEqual(["4 ignored files that are not rebuildable: .env.local, data/local.db, x and 1 more"]);
    expect(one({ operation: "rebase" })).toEqual(["a rebase is in progress"]);
    expect(one({ nested: ["/main/.claude/worktrees/x/sub"] })).toEqual(["another worktree is inside it: /main/.claude/worktrees/x/sub"]);
    expect(one({ lock: { kind: "claude", pid: 42, live: true } })).toEqual(["locked by a running Claude Code (pid 42)"]);
    expect(one({ lock: { kind: "person", reason: "keep: demo" } })).toEqual(['locked: "keep: demo"']);
    expect(one({ lock: { kind: "person", reason: "" } })).toEqual(["locked with no reason"]);
    expect(one({ processes: [{ pid: 7, command: "zsh" }] })).toEqual(["a process works inside it: 7 zsh"]);
    expect(one({ activeSessions: ["l-1 (manager m)"] })).toEqual(["a session recorded in it has not ended: l-1 (manager m)"]);
    expect(one({ merge: { base: "origin/main", ahead: 3, proof: null, netDiffEmpty: false, unchecked: false } })).toEqual(["branch worktree-x is 3 commits ahead of origin/main, not merged"]);
    expect(one({ merge: { base: "origin/main", ahead: 2, proof: null, netDiffEmpty: true, unchecked: false } })).toEqual(["branch worktree-x has 2 commits ahead of origin/main whose changes cancel out, so nothing proves they landed"]);
    expect(one({ merge: { base: null, ahead: 0, proof: null, netDiffEmpty: false, unchecked: false } })).toEqual(["no origin default branch to prove the work merged"]);
    expect(one({ branch: null, merge: { base: "origin/main", ahead: 1, proof: null, netDiffEmpty: false, unchecked: false } })).toEqual(["HEAD is 1 commit ahead of origin/main, not merged"]);
    expect(one({ unreadable: "git status failed" })).toEqual(["git status failed"]);
    expect(one({ ignoredCheckouts: [".cache/inner"] })).toEqual(["a git checkout is inside an ignored directory: .cache/inner"]);
  });

  test("a content proof a dry run did not run leaves the merge undecided, not a blocker", () => {
    const unchecked = { base: "origin/main", ahead: 2, proof: null, netDiffEmpty: false, unchecked: true };
    expect(removalBlockers({ ...clean, merge: unchecked })).toEqual([]);
    expect(removalBlockers({ ...clean, merge: unchecked, untracked: ["c"] })).toEqual(["1 untracked file: c"]);
    expect(removalBlockers({ ...clean, branch: null, merge: unchecked })).toEqual(["HEAD is 2 commits ahead of origin/main, not merged"]);
  });

  test("worktreeRootOf finds the worktree a cwd is at or inside", () => {
    expect(worktreeRootOf("/repo/.claude/worktrees/x")).toBe("/repo/.claude/worktrees/x");
    expect(worktreeRootOf("/repo/.claude/worktrees/x/src/deep")).toBe("/repo/.claude/worktrees/x");
    expect(worktreeRootOf("/repo")).toBeNull();
    expect(worktreeRootOf("/repo/.claude/worktrees/../x")).toBeNull();
    expect(worktreeRootOf("relative/.claude/worktrees/x")).toBeNull();
  });

  test("a detached HEAD is proven only by ancestry", () => {
    expect(removalBlockers({ ...clean, branch: null, merge: { base: "origin/main", ahead: 2, proof: "content", netDiffEmpty: false, unchecked: false } })).toEqual(["HEAD is 2 commits ahead of origin/main, not merged"]);
  });
});

describe("cleanupLine", () => {
  test("time, action, kind, target and why on one line", () => {
    expect(cleanupLine(Date.UTC(2026, 11, 1, 6, 10, 2, 114), "REMOVED", "branch", "worktree-x", "at 1a2b3c4d")).toBe("2026-12-01T06:10:02.114Z REMOVED branch worktree-x: at 1a2b3c4d");
    expect(cleanupLine(0, "KEPT", "worktree", "/a", "two\nlines")).toBe("1970-01-01T00:00:00.000Z KEPT worktree /a: two lines");
  });
});
