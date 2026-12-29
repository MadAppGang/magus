import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { type CleanupDeps, type CleanupItem, type GitRun, appendCleanupLog, cleanup, cleanupLockPath, freeLock, removeRecord, runCleanup, systemGit, tryLock } from "./cleanup";
import { CLEANUP_INTERVAL_MS, cleanupLogPath, cleanupStampPath } from "./cleanup-spawn";
import { type StoreContext, bindSession, notesPath, prune, updateNotes } from "./record-store";
import type { OrchestratorDep } from "./state-core";
import { runBun, sandbox, type Sandbox } from "./process-testdata";
import { whileLockHeld } from "./lock-process-testdata";
import { START, claim, identity, progress } from "../../tests/testdata";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T = Date.now();

// Each test builds real repositories with a dozen git calls; under load that outlasts the 5 s default.
setDefaultTimeout(30_000);

const LIVE_CLAUDE_PID = 4242;
const DEAD_CLAUDE_PID = 4243;

type World = ReturnType<typeof world>;
const worlds: { root: string }[] = [];
const spaces: Sandbox[] = [];
afterEach(() => {
  for (const w of worlds.splice(0)) rmSync(w.root, { recursive: true, force: true });
  for (const s of spaces.splice(0)) s.cleanup();
});

/** A product checkout with a bare origin, a state dir and a Claude config dir, all in one temp dir. */
function world() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "orchestrator-cleanup-")));
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: root,
    LANG: "C",
    LC_ALL: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "Test User",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test User",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
  };
  const git = (cwd: string, ...args: string[]): string => {
    const r = Bun.spawnSync(["git", ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} in ${cwd}: ${r.stderr.toString()}`);
    return r.stdout.toString().trim();
  };
  const origin = join(root, "origin.git");
  git(root, "init", "--bare", "--initial-branch=main", origin);
  const main = join(root, "product");
  mkdirSync(main);
  git(main, "init", "--initial-branch=main");
  git(main, "config", "core.hooksPath", join(root, "no-hooks"));
  writeFileSync(join(main, "README.md"), "base\n");
  writeFileSync(join(main, ".gitignore"), ["node_modules/", "dist/", "ai-docs/sessions/", ".env.local", ".claude/", ""].join("\n"));
  git(main, "add", ".");
  git(main, "commit", "-m", "base");
  git(main, "remote", "add", "origin", origin);
  git(main, "push", "-u", "origin", "main");
  git(main, "remote", "set-head", "origin", "main");

  const ctx: StoreContext = { stateDir: join(root, "state"), claudeConfigDir: join(root, "config") };
  for (const dir of ["sessions", "progress", "by-session", "panes"]) mkdirSync(join(ctx.stateDir, dir), { recursive: true });
  mkdirSync(join(ctx.claudeConfigDir, "sessions"), { recursive: true });

  const w = { root, env, git, origin, main, ctx, ps: [] as string[], lsof: [] as string[], n: 0 };
  worlds.push(w);
  return w;
}

function addWorktree(w: World, name: string): string {
  const path = join(w.main, ".claude", "worktrees", name);
  w.git(w.main, "worktree", "add", "-b", `worktree-${name}`, path, "main");
  return path;
}

function commit(w: World, cwd: string, file: string, text: string, message = `change ${file}`): string {
  writeFileSync(join(cwd, file), text);
  w.git(cwd, "add", file);
  w.git(cwd, "commit", "-m", message);
  return w.git(cwd, "rev-parse", "HEAD");
}

/** Lands the worktree's commits on origin's main as they are, and refreshes origin/main. */
function land(w: World, wt: string): void {
  w.git(wt, "push", "origin", "HEAD:main");
  w.git(w.main, "fetch", "origin");
}

type SessionOpts = {
  doneAgo?: number | null;
  updatedAgo?: number;
  role?: "manager" | "child" | "triage";
  previousIds?: string[];
  pid?: number | null;
  procStart?: string | null;
  deps?: OrchestratorDep[];
  panes?: boolean;
  product?: string;
  parent?: string | null;
};

/** Writes a record (identity, progress, aliases) for a session that ran in `cwd`. */
function session(w: World, cwd: string, opts: SessionOpts = {}): { key: string; sessionId: string } {
  w.n++;
  const key = `l-${w.n.toString(16).padStart(12, "0")}`;
  const sessionId = `session-${w.n.toString().padStart(4, "0")}`;
  const doneAt = opts.doneAgo === undefined || opts.doneAgo === null ? null : T - opts.doneAgo;
  const updatedAt = doneAt ?? T - (opts.updatedAgo ?? HOUR);
  const previousIds = opts.previousIds ?? [];
  const i = identity({
    key, sessionId, previousIds, role: opts.role ?? "child", name: `name-${w.n}`, product: opts.product ?? w.main, cwd,
    pid: opts.pid === undefined ? 701 : opts.pid, procStart: opts.procStart === undefined ? START : opts.procStart,
    createdAt: updatedAt - 1000, updatedAt, ...(opts.parent === undefined ? {} : { parent: opts.parent }),
  });
  writeFileSync(join(w.ctx.stateDir, "sessions", `${key}.json`), JSON.stringify(i));
  const p = progress({ key, rev: 1, updatedAt, state: doneAt === null ? "active" : "done", doneAt, deps: opts.deps ?? [] });
  writeFileSync(join(w.ctx.stateDir, "progress", `${key}.json`), JSON.stringify(p));
  for (const id of [sessionId, ...previousIds]) writeFileSync(join(w.ctx.stateDir, "by-session", id), `${key}\n`);
  if (opts.panes) writeFileSync(join(w.ctx.stateDir, "panes", `${key}.json`), "{}");
  return { key, sessionId };
}

function deps(w: World, patch: Partial<CleanupDeps> = {}): CleanupDeps {
  return {
    git: systemGit(w.env),
    ps: () => [`${process.pid} ${START}`, ...w.ps].join("\n") + "\n",
    lsof: () => [`p${process.pid}`, "cbun", "fcwd", `n${w.root}`, ...w.lsof].join("\n") + "\n",
    now: () => T,
    log: appendCleanupLog(w.ctx),
    ...patch,
  };
}

function run(w: World, patch: Partial<CleanupDeps> = {}, opts = { dryRun: false, background: false }) {
  return runCleanup(w.ctx, opts, deps(w, patch));
}

/** cleanup.log lines without their time stamp. */
function lines(w: World): string[] {
  const path = cleanupLogPath(w.ctx);
  return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((l) => l.replace(/^\S+ /, "")) : [];
}

function hasRecord(w: World, key: string): boolean {
  return existsSync(join(w.ctx.stateDir, "sessions", `${key}.json`));
}

function branchExists(w: World, branch: string): boolean {
  return Bun.spawnSync(["git", "show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: w.main, env: w.env }).exitCode === 0;
}

function aliasExists(w: World, id: string): boolean {
  return existsSync(join(w.ctx.stateDir, "by-session", id));
}

/** A merged worktree with a done session 25 h ago: what a real run removes. */
function mergedDone(w: World, name = "feature-x", opts: SessionOpts = {}) {
  const wt = addWorktree(w, name);
  const head = commit(w, wt, "feature.ts", "export const x = 1;\n");
  land(w, wt);
  const s = session(w, wt, { doneAgo: 25 * HOUR, ...opts });
  return { wt, head, ...s, branch: `worktree-${name}` };
}

function keptLine(w: World, wt: string): string | undefined {
  return lines(w).find((l) => l.startsWith(`KEPT worktree ${wt}:`));
}

describe("cleanup of ended sessions", () => {
  test("removes the worktree, branch and record of a done session whose branch is merged, one REMOVED line each", () => {
    const w = world();
    const m = mergedDone(w, "feature-x", { previousIds: ["prev0001"], panes: true });
    const report = run(w);
    expect(report.status).toBe("ran");
    expect(existsSync(m.wt)).toBe(false);
    expect(branchExists(w, m.branch)).toBe(false);
    expect(hasRecord(w, m.key)).toBe(false);
    expect(existsSync(join(w.ctx.stateDir, "progress", `${m.key}.json`))).toBe(false);
    expect(existsSync(join(w.ctx.stateDir, "panes", `${m.key}.json`))).toBe(false);
    expect(aliasExists(w, m.sessionId)).toBe(false);
    expect(aliasExists(w, "prev0001")).toBe(false);
    const log = lines(w);
    expect(log.filter((l) => l.startsWith(`REMOVED worktree ${m.wt}:`))).toHaveLength(1);
    expect(log.find((l) => l.startsWith("REMOVED worktree"))).toContain("merged into origin/main (ancestor)");
    expect(log.filter((l) => l.startsWith(`REMOVED branch ${m.branch} at ${m.head}:`))).toHaveLength(1);
    expect(log.filter((l) => l.startsWith(`REMOVED record ${m.key}:`))).toHaveLength(1);
    expect(log.filter((l) => l.startsWith(`REMOVED alias ${m.sessionId}:`))).toHaveLength(1);
    expect(log.filter((l) => l.startsWith("REMOVED alias prev0001:"))).toHaveLength(1);
    expect(log.filter((l) => l.startsWith(`REMOVED panes ${m.key}:`))).toHaveLength(1);
    expect(log.filter((l) => !l.startsWith("REMOVED"))).toEqual([]);
  });

  test("[REQ-1168] cleanup keeps open asks and damaged notes, then removes the worktree whose ask closes", () => {
    const w = world();
    const asking = mergedDone(w, "open-ask", { role: "manager", pid: null, procStart: null });
    w.git(w.main, "merge", "--ff-only", "origin/main");
    const damagedTree = addWorktree(w, "damaged-notes");
    const damagedHead = commit(w, damagedTree, "other-feature.ts", "export const y = 2;\n");
    land(w, damagedTree);
    const damaged = {
      wt: damagedTree, head: damagedHead, branch: "worktree-damaged-notes",
      ...session(w, damagedTree, { doneAgo: 25 * HOUR, role: "manager", pid: null, procStart: null }),
    };
    const then = T - 26 * HOUR;
    const opened = updateNotes(w.ctx, asking.key, { op: "ask-open", text: "Which region?", where: "name-1" }, then, 0);
    const ask = opened.asks[0]!;
    const openPath = notesPath(w.ctx, asking.key), damagedPath = notesPath(w.ctx, damaged.key);
    const openBytes = readFileSync(openPath);
    const damagedBytes = "{invalid notes\n";
    updateNotes(w.ctx, damaged.key, { op: "ask-open", text: "Which plan?", where: "name-2" }, then, 0);
    writeFileSync(damagedPath + ".tmp", damagedBytes);
    renameSync(damagedPath + ".tmp", damagedPath);

    expect(run(w).status).toBe("ran");
    const keptFor = (m: typeof asking) => lines(w).filter(line =>
      line.startsWith("KEPT ") && (line.includes(m.wt) || line.includes(m.key))).join("\n");
    expect(keptFor(asking)).toMatch(new RegExp("\\b" + ask.id + "\\b"));
    expect(keptFor(damaged)).toContain(damagedPath);
    for (const m of [asking, damaged]) {
      expect(hasRecord(w, m.key)).toBe(true);
      expect(existsSync(m.wt)).toBe(true);
      expect(branchExists(w, m.branch)).toBe(true);
    }
    expect(readFileSync(openPath)).toEqual(openBytes);
    expect(readFileSync(damagedPath, "utf8")).toBe(damagedBytes);

    updateNotes(w.ctx, asking.key, { op: "ask-close", id: ask.id, answer: "West" }, then + 1_000, 0);
    expect(run(w).status).toBe("ran");
    expect(hasRecord(w, asking.key)).toBe(false);
    expect(existsSync(asking.wt)).toBe(false);
    expect(branchExists(w, asking.branch)).toBe(false);
    expect(hasRecord(w, damaged.key)).toBe(true);
    expect(existsSync(damaged.wt)).toBe(true);
    expect(readFileSync(damagedPath, "utf8")).toBe(damagedBytes);
  });

  test("removes a squash-merged worktree and its branch", () => {
    const w = world();
    const wt = addWorktree(w, "squashed");
    commit(w, wt, "a.ts", "a\n");
    const head = commit(w, wt, "b.ts", "b\n");
    w.git(w.main, "merge", "--squash", "worktree-squashed");
    w.git(w.main, "commit", "-m", "squash");
    commit(w, w.main, "later.ts", "unrelated\n");
    w.git(w.main, "push", "origin", "main");
    w.git(w.main, "fetch", "origin");
    const s = session(w, wt, { doneAgo: 25 * HOUR });
    run(w);
    expect(existsSync(wt)).toBe(false);
    expect(branchExists(w, "worktree-squashed")).toBe(false);
    expect(hasRecord(w, s.key)).toBe(false);
    expect(lines(w)).toContain(`REMOVED branch worktree-squashed at ${head}: merged into origin/main (content)`);
  });

  test("keeps a worktree with a modified tracked file, and its record", () => {
    const w = world();
    const m = mergedDone(w);
    writeFileSync(join(m.wt, "README.md"), "edited\n");
    run(w);
    expect(existsSync(m.wt)).toBe(true);
    expect(hasRecord(w, m.key)).toBe(true);
    expect(branchExists(w, m.branch)).toBe(true);
    expect(keptLine(w, m.wt)).toContain("1 changed file");
  });

  test("keeps a worktree with an untracked file", () => {
    const w = world();
    const m = mergedDone(w);
    writeFileSync(join(m.wt, "notes.txt"), "mine\n");
    run(w);
    expect(existsSync(join(m.wt, "notes.txt"))).toBe(true);
    expect(keptLine(w, m.wt)).toContain("1 untracked file: notes.txt");
  });

  test("removes a worktree whose only extra files are ignored and rebuildable", () => {
    const w = world();
    const m = mergedDone(w);
    mkdirSync(join(m.wt, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(m.wt, "node_modules", "pkg", "index.js"), "x\n");
    mkdirSync(join(m.wt, "dist"));
    writeFileSync(join(m.wt, "dist", "out.js"), "x\n");
    mkdirSync(join(m.wt, "ai-docs", "sessions", "run"), { recursive: true });
    writeFileSync(join(m.wt, "ai-docs", "sessions", "run", "log.md"), "x\n");
    run(w);
    expect(existsSync(m.wt)).toBe(false);
    expect(hasRecord(w, m.key)).toBe(false);
  });

  test("keeps a worktree holding an ignored file outside the rebuildable list, naming it", () => {
    const w = world();
    const m = mergedDone(w);
    mkdirSync(join(m.wt, "node_modules"));
    writeFileSync(join(m.wt, "node_modules", "x.js"), "x\n");
    writeFileSync(join(m.wt, ".env.local"), "SECRET=1\n");
    run(w);
    expect(readFileSync(join(m.wt, ".env.local"), "utf8")).toBe("SECRET=1\n");
    expect(hasRecord(w, m.key)).toBe(true);
    expect(keptLine(w, m.wt)).toContain("1 ignored file that is not rebuildable: .env.local");
  });

  test("keeps a worktree whose branch has an unmerged commit, branch untouched", () => {
    const w = world();
    const wt = addWorktree(w, "unmerged");
    const head = commit(w, wt, "wip.ts", "wip\n");
    session(w, wt, { doneAgo: 25 * HOUR });
    run(w);
    expect(existsSync(wt)).toBe(true);
    expect(w.git(w.main, "rev-parse", "refs/heads/worktree-unmerged")).toBe(head);
    expect(keptLine(w, wt)).toContain("branch worktree-unmerged is 1 commit ahead of origin/main, not merged");
  });

  test("keeps a branch whose commits cancel out", () => {
    const w = world();
    const wt = addWorktree(w, "reverted");
    commit(w, wt, "README.md", "changed\n");
    w.git(wt, "revert", "--no-edit", "HEAD");
    session(w, wt, { doneAgo: 25 * HOUR });
    run(w);
    expect(existsSync(wt)).toBe(true);
    expect(branchExists(w, "worktree-reverted")).toBe(true);
    expect(keptLine(w, wt)).toContain("whose changes cancel out");
  });

  test("keeps a worktree locked by a live Claude Code process", () => {
    const w = world();
    const m = mergedDone(w);
    w.git(w.main, "worktree", "lock", "--reason", `claude session feature-x (pid ${LIVE_CLAUDE_PID} start ${START})`, m.wt);
    w.ps.push(`${LIVE_CLAUDE_PID} ${START}`);
    run(w);
    expect(existsSync(m.wt)).toBe(true);
    expect(keptLine(w, m.wt)).toContain(`locked by a running Claude Code (pid ${LIVE_CLAUDE_PID})`);
  });

  test("unlocks and removes a worktree whose lock names a dead process", () => {
    const w = world();
    const m = mergedDone(w);
    w.git(w.main, "worktree", "lock", "--reason", `claude session feature-x (pid ${DEAD_CLAUDE_PID} start ${START})`, m.wt);
    run(w);
    expect(existsSync(m.wt)).toBe(false);
    expect(hasRecord(w, m.key)).toBe(false);
    expect(lines(w).find((l) => l.startsWith("REMOVED worktree"))).toContain("unlocked");
  });

  test("keeps a worktree locked for any other reason", () => {
    const w = world();
    const m = mergedDone(w);
    w.git(w.main, "worktree", "lock", "--reason", "keep for the demo", m.wt);
    run(w);
    expect(existsSync(m.wt)).toBe(true);
    expect(keptLine(w, m.wt)).toContain('locked: "keep for the demo"');
  });

  test("keeps a worktree while a process has its cwd inside", () => {
    const w = world();
    const m = mergedDone(w);
    mkdirSync(join(m.wt, "src"));
    w.lsof.push("p999", "czsh", "fcwd", `n${join(m.wt, "src")}`);
    run(w);
    expect(existsSync(m.wt)).toBe(true);
    expect(keptLine(w, m.wt)).toContain("a process works inside it: 999 zsh");
  });

  test("removes nothing when the process list cannot be read", () => {
    for (const patch of [{ ps: () => null }, { ps: () => "1 Sun Nov  8 12:39:30 2026\n" }] as Partial<CleanupDeps>[]) {
      const w = world();
      const m = mergedDone(w);
      const gone = session(w, join(w.main, ".claude", "worktrees", "long-gone"), { doneAgo: 25 * HOUR });
      run(w, patch);
      expect(existsSync(m.wt)).toBe(true);
      expect(hasRecord(w, m.key)).toBe(true);
      expect(hasRecord(w, gone.key)).toBe(true);
      expect(lines(w).filter((l) => l.startsWith("FAILED"))).toHaveLength(1);
      expect(lines(w).filter((l) => l.startsWith("REMOVED"))).toEqual([]);
    }
  });

  test("removes no worktree when the open directories cannot be read", () => {
    for (const lsof of [() => null, () => ""]) {
      const w = world();
      const m = mergedDone(w);
      run(w, { lsof });
      expect(existsSync(m.wt)).toBe(true);
      expect(hasRecord(w, m.key)).toBe(true);
      expect(lines(w).filter((l) => l.startsWith("FAILED"))).toHaveLength(1);
      expect(lines(w).filter((l) => l.startsWith("REMOVED"))).toEqual([]);
    }
  });

  test("never touches the main checkout or a path outside .claude/worktrees", () => {
    const w = world();
    const outside = join(w.root, "elsewhere");
    mkdirSync(outside);
    const a = session(w, w.main, { doneAgo: 3 * DAY });
    const b = session(w, outside, { doneAgo: 3 * DAY });
    run(w);
    expect(existsSync(join(w.main, "README.md"))).toBe(true);
    expect(existsSync(outside)).toBe(true);
    expect(hasRecord(w, a.key)).toBe(true);
    expect(hasRecord(w, b.key)).toBe(true);
    expect(lines(w)).toEqual([]);
  });

  test("keeps a worktree that holds another registered worktree", () => {
    const w = world();
    const m = mergedDone(w);
    w.git(w.main, "worktree", "add", "-b", "nested-branch", join(m.wt, "inner"), "main");
    run(w);
    expect(existsSync(m.wt)).toBe(true);
    expect(keptLine(w, m.wt)).toContain(`another worktree is inside it: ${join(m.wt, "inner")}`);
  });

  test("removes the records of a done session whose worktree is already gone, with every alias", () => {
    const w = world();
    const s = session(w, join(w.main, ".claude", "worktrees", "long-gone"), { doneAgo: 25 * HOUR, previousIds: ["prev0002", "prev0003"], panes: true });
    run(w);
    expect(hasRecord(w, s.key)).toBe(false);
    expect(existsSync(join(w.ctx.stateDir, "progress", `${s.key}.json`))).toBe(false);
    for (const id of [s.sessionId, "prev0002", "prev0003"]) expect(aliasExists(w, id)).toBe(false);
    const log = lines(w);
    expect(log.filter((l) => l.startsWith(`REMOVED record ${s.key}:`))).toHaveLength(1);
    expect(log.find((l) => l.startsWith(`REMOVED record ${s.key}:`))).toContain("worktree gone");
    expect(log.filter((l) => l.startsWith("REMOVED alias"))).toHaveLength(3);
  });

  test("keeps a gone session's record while its repository is not there", () => {
    const w = world();
    const s = session(w, join(w.root, "unmounted", ".claude", "worktrees", "x"), { doneAgo: 25 * HOUR });
    run(w);
    expect(hasRecord(w, s.key)).toBe(true);
  });

  test("keeps a record that a live session waits on", () => {
    const w = world();
    const target = session(w, join(w.main, ".claude", "worktrees", "long-gone"), { doneAgo: 25 * HOUR });
    session(w, w.main, { role: "manager", pid: process.pid, procStart: START, deps: [{ kind: "session", ref: target.key, note: null, since: T, doneAt: null }] });
    run(w);
    expect(hasRecord(w, target.key)).toBe(true);
    expect(aliasExists(w, target.sessionId)).toBe(true);
    expect(lines(w).find((l) => l.startsWith(`KEPT record ${target.key}:`))).toContain("waits on it");
  });

  test("keeps an ended record while a live session below it works in another repo, so that session keeps its family", () => {
    const w = world();
    const manager = session(w, join(w.main, ".claude", "worktrees", "long-gone"), { role: "manager", doneAgo: 25 * HOUR });
    const repoX = join(w.root, "repo-x");
    session(w, repoX, { role: "child", product: repoX, parent: manager.key, pid: process.pid, procStart: START });
    run(w);
    expect(hasRecord(w, manager.key)).toBe(true);
    expect(lines(w).find((l) => l.startsWith(`KEPT record ${manager.key}:`))).toContain("is on the parent chain of the live session");
  });

  test("prune keeps a long-quiet ancestor of a live session in another repo, and removes the same record with no live descendant", () => {
    const w = world();
    const quiet = { role: "manager" as const, updatedAgo: 8 * DAY };
    const grand = session(w, join(w.root, "somewhere"), quiet);
    const manager = session(w, join(w.root, "somewhere"), { ...quiet, parent: grand.key });
    const repoX = join(w.root, "repo-x");
    session(w, repoX, { role: "child", product: repoX, parent: manager.key, pid: process.pid, procStart: START });
    const lonely = session(w, join(w.root, "somewhere"), quiet);
    run(w);
    expect(hasRecord(w, grand.key)).toBe(true);
    expect(hasRecord(w, manager.key)).toBe(true);
    expect(hasRecord(w, lonely.key)).toBe(false);
  });

  test("keeps a record that a live session of its family waits on from another repo", () => {
    const w = world();
    const target = session(w, join(w.main, ".claude", "worktrees", "long-gone"), { doneAgo: 25 * HOUR });
    session(w, join(w.root, "repo-x"), { role: "manager", product: join(w.root, "repo-x"), pid: process.pid, procStart: START, deps: [{ kind: "session", ref: target.key, note: null, since: T, doneAt: null }] });
    run(w);
    expect(hasRecord(w, target.key)).toBe(true);
    expect(lines(w).find((l) => l.startsWith(`KEPT record ${target.key}:`))).toContain("waits on it");
  });

  test("a recent session resumes after a cleanup run", () => {
    const w = world();
    const m = mergedDone(w, "recent", { doneAgo: HOUR, previousIds: ["prev0004"] });
    const files = [join(w.ctx.stateDir, "sessions", `${m.key}.json`), join(w.ctx.stateDir, "progress", `${m.key}.json`), join(w.ctx.stateDir, "by-session", m.sessionId), join(w.ctx.stateDir, "by-session", "prev0004")];
    const before = files.map((f) => readFileSync(f, "utf8"));
    run(w);
    expect(existsSync(join(m.wt, "feature.ts"))).toBe(true);
    expect(files.map((f) => readFileSync(f, "utf8"))).toEqual(before);
    const bound = bindSession(w.ctx, { sessionId: m.sessionId, claimId: null, cwd: m.wt, herdr: null, mux: null, now: T, self: null, allowClear: false });
    expect(bound).toMatchObject({ ok: true, key: m.key, route: "owned" });
  });

  test("a kept worktree's session still resumes", () => {
    const w = world();
    const m = mergedDone(w, "kept", { doneAgo: 3 * DAY });
    writeFileSync(join(m.wt, "README.md"), "dirty\n");
    run(w);
    expect(existsSync(m.wt)).toBe(true);
    const bound = bindSession(w.ctx, { sessionId: m.sessionId, claimId: null, cwd: m.wt, herdr: null, mux: null, now: T, self: null, allowClear: false });
    expect(bound).toMatchObject({ ok: true, key: m.key, route: "owned" });
  });

  test("keeps the worktree of a session that never said done until 7 quiet days", () => {
    const w = world();
    const wt = addWorktree(w, "quiet");
    land(w, wt);
    const recent = session(w, wt, { updatedAgo: 6 * DAY });
    run(w);
    expect(existsSync(wt)).toBe(true);
    expect(hasRecord(w, recent.key)).toBe(true);
  });

  test("keeps a worktree while another session recorded in it has not ended", () => {
    const w = world();
    const m = mergedDone(w);
    const other = session(w, m.wt, { doneAgo: null, updatedAgo: HOUR });
    run(w);
    expect(existsSync(m.wt)).toBe(true);
    expect(keptLine(w, m.wt)).toContain(`a session recorded in it has not ended: ${other.key}`);
  });

  test("an unchanged kept worktree is logged once, not on every run", () => {
    const w = world();
    const m = mergedDone(w);
    writeFileSync(join(m.wt, "notes.txt"), "mine\n");
    run(w);
    run(w);
    expect(lines(w).filter((l) => l.startsWith("KEPT"))).toHaveLength(1);
    writeFileSync(join(m.wt, "more.txt"), "more\n");
    run(w);
    expect(lines(w).filter((l) => l.startsWith("KEPT"))).toHaveLength(2);
  });

  test("dry run changes nothing and reports what a real run removes", () => {
    const w = world();
    const m = mergedDone(w, "dry");
    const wt = m.wt;
    const s = { key: m.key };
    const content = squashMerged(w, "dry-content");
    session(w, content, { doneAgo: 25 * HOUR });
    const old = session(w, join(w.main, ".claude", "worktrees", "long-gone"), { doneAgo: 25 * HOUR });
    const snapshot = () => ({
      state: listing(w.root),
      worktrees: w.git(w.main, "worktree", "list", "--porcelain"),
      refs: w.git(w.main, "for-each-ref"),
      objects: w.git(w.main, "count-objects", "-v"),
    });
    const before = snapshot();
    const report = run(w, {}, { dryRun: true, background: false });
    expect(snapshot()).toEqual(before);
    expect(report.dryRun).toBe(true);
    const removed = report.items.filter((i) => i.action === "REMOVED").map((i) => `${i.kind} ${i.target}`);
    expect(removed).toEqual(expect.arrayContaining([`worktree ${wt}`, `record ${s.key}`, `record ${old.key}`]));
    expect(removed.some((r) => r.startsWith("branch worktree-dry at "))).toBe(true);
    expect(report.items.filter((i) => i.action === "CHECK").map((i) => `${i.kind} ${i.target}`)).toEqual([`worktree ${content}`]);
    expect(existsSync(cleanupLogPath(w.ctx))).toBe(false);
  });

  test("dry run lists what prune removes in a real run, once each, and writes nothing", () => {
    const w = world();
    const state = w.ctx.stateDir;
    const ended = session(w, join(w.main, ".claude", "worktrees", "long-gone"), { doneAgo: 9 * DAY, previousIds: ["session-old1"], panes: true });
    writeFileSync(join(state, "by-session", "orphan01"), "l-000000009f00\n");
    mkdirSync(join(state, "claims"), { recursive: true });
    writeFileSync(join(state, "claims", "l-oldclaim1.json"), JSON.stringify(claim({ key: "l-oldclaim1", createdAt: T - DAY - 1000 })));
    writeFileSync(join(state, "progress", "old.tmp"), "partial");
    for (const [path, age] of [[join(state, "by-session", "orphan01"), HOUR + 1000], [join(state, "progress", "old.tmp"), HOUR + 1000]] as const)
      utimesSync(path, new Date(T - age), new Date(T - age));
    const removedOf = (items: CleanupItem[]) => items.filter((i) => i.action === "REMOVED").map((i) => `${i.kind} ${i.target}`);

    const before = stateListing(state);
    const dry = removedOf(cleanup(w.ctx, { dryRun: true }, deps(w)));
    expect(stateListing(state)).toEqual(before);
    expect(dry).toEqual(expect.arrayContaining(["alias orphan01", "claim l-oldclaim1", "temp progress/old.tmp"]));
    expect(dry).toEqual(expect.arrayContaining([`record ${ended.key}`, `alias ${ended.sessionId}`, "alias session-old1", `panes ${ended.key}`]));
    expect(new Set(dry).size).toBe(dry.length);

    const real = removedOf(cleanup(w.ctx, { dryRun: false }, deps(w)));
    expect([...dry].sort()).toEqual([...real].sort());
  });

  test("a second cleanup exits at the lock", () => {
    const w = world();
    const m = mergedDone(w);
    const lock = cleanupLockPath(w.ctx);
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "info.json"), JSON.stringify({ pid: process.pid, name: "cleanup", since: Date.now() }));
    const report = run(w);
    expect(report.status).toBe("busy");
    expect(existsSync(m.wt)).toBe(true);
    expect(existsSync(lock)).toBe(true);
  });

  test("a cleanup takes over a lock whose holder is gone, and frees it", () => {
    const w = world();
    const m = mergedDone(w);
    const lock = cleanupLockPath(w.ctx);
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "info.json"), JSON.stringify({ pid: 999_999, name: "cleanup", since: Date.now() }));
    expect(run(w).status).toBe("ran");
    expect(existsSync(m.wt)).toBe(false);
    expect(existsSync(lock)).toBe(false);
  });

  test("the stamp spaces automatic runs", () => {
    const w = world();
    const m = mergedDone(w);
    const background = { dryRun: false, background: true };
    const stamp = cleanupStampPath(w.ctx);
    writeFileSync(stamp, "");
    expect(run(w, {}, background).status).toBe("not-due");
    expect(existsSync(m.wt)).toBe(true);
    const old = new Date(Date.now() - CLEANUP_INTERVAL_MS - 60_000);
    utimesSync(stamp, old, old);
    expect(run(w, {}, background).status).toBe("ran");
    expect(existsSync(m.wt)).toBe(false);
    expect(Date.now() - statSync(stamp).mtimeMs).toBeLessThan(60_000);
    expect(existsSync(cleanupLockPath(w.ctx))).toBe(false);
  });

  test("a run that throws logs one FAILED line and frees the lock", () => {
    const w = world();
    mergedDone(w);
    const report = run(w, { lsof: () => { throw new Error("boom"); } });
    expect(report.items.filter((i: CleanupItem) => i.action === "FAILED")).toHaveLength(1);
    expect(lines(w).filter((l) => l.startsWith("FAILED run cleanup: boom"))).toHaveLength(1);
    expect(existsSync(cleanupLockPath(w.ctx))).toBe(false);
  });
});

/** An `lsof` that runs `effect` on its second call: the read again under the checkout lock, right before removal. */
function onSecondLsof(w: World, effect: () => void): () => string {
  let calls = 0;
  return () => {
    calls++;
    if (calls === 2) effect();
    return [`p${process.pid}`, "cbun", "fcwd", `n${w.root}`, ...w.lsof].join("\n") + "\n";
  };
}

/** Lands a squash of two commits from a new worktree `name`, so only the content proof can show it merged. */
function squashMerged(w: World, name: string): string {
  w.git(w.main, "merge", "--ff-only", "origin/main");
  const wt = addWorktree(w, name);
  commit(w, wt, "a.ts", "a\n");
  commit(w, wt, "b.ts", "b\n");
  w.git(w.main, "merge", "--squash", `worktree-${name}`);
  w.git(w.main, "commit", "-m", "squash");
  w.git(w.main, "push", "origin", "main");
  w.git(w.main, "fetch", "origin");
  return wt;
}

describe("cleanup safety", () => {
  test("prune keeps the record of a kept worktree, however old", () => {
    const w = world();
    const m = mergedDone(w, "old-kept", { doneAgo: 8 * DAY });
    writeFileSync(join(m.wt, "notes.txt"), "mine\n");
    run(w);
    expect(existsSync(join(m.wt, "notes.txt"))).toBe(true);
    expect(hasRecord(w, m.key)).toBe(true);
    expect(aliasExists(w, m.sessionId)).toBe(true);
    expect(lines(w).filter((l) => l.startsWith(`REMOVED record ${m.key}`))).toEqual([]);
  });

  test("prune alone keeps a record whose worktree is on disk", () => {
    const w = world();
    const wt = join(w.main, ".claude", "worktrees", "on-disk");
    mkdirSync(wt, { recursive: true });
    const s = session(w, wt, { updatedAgo: 9 * DAY });
    const gone = session(w, join(w.main, ".claude", "worktrees", "not-on-disk"), { updatedAgo: 9 * DAY });
    const result = prune(w.ctx, { days: 7, now: T, live: () => false });
    expect(result.records).toEqual([gone.key]);
    expect(hasRecord(w, s.key)).toBe(true);
  });

  test("a worktree reached through a symlinked .claude/worktrees is found: kept with its record", () => {
    const w = world();
    const elsewhere = join(w.root, "elsewhere-worktrees");
    mkdirSync(elsewhere);
    mkdirSync(join(w.main, ".claude"));
    symlinkSync(elsewhere, join(w.main, ".claude", "worktrees"));
    const wt = addWorktree(w, "linked");
    commit(w, wt, "wip.ts", "wip\n");
    const s = session(w, wt, { doneAgo: 25 * HOUR });
    run(w);
    expect(existsSync(join(wt, "wip.ts"))).toBe(true);
    expect(hasRecord(w, s.key)).toBe(true);
    expect(lines(w).find((l) => l.startsWith("KEPT worktree"))).toContain("not merged");
  });

  test("a merged worktree reached through a symlinked .claude/worktrees is removed with its record", () => {
    const w = world();
    const elsewhere = join(w.root, "elsewhere-worktrees");
    mkdirSync(elsewhere);
    mkdirSync(join(w.main, ".claude"));
    symlinkSync(elsewhere, join(w.main, ".claude", "worktrees"));
    const m = mergedDone(w, "linked-merged");
    run(w);
    expect(existsSync(m.wt)).toBe(false);
    expect(hasRecord(w, m.key)).toBe(false);
    expect(branchExists(w, m.branch)).toBe(false);
  });

  test("keeps a worktree holding another repository's checkout in an ignored directory", () => {
    const w = world();
    const m = mergedDone(w);
    appendFileSync(join(w.main, ".git", "info", "exclude"), ".cache/\n");
    const other = join(w.root, "other");
    mkdirSync(other);
    w.git(other, "init", "--initial-branch=main");
    writeFileSync(join(other, "o.txt"), "o\n");
    w.git(other, "add", ".");
    w.git(other, "commit", "-m", "other");
    mkdirSync(join(m.wt, ".cache"));
    w.git(other, "worktree", "add", "-b", "side", join(m.wt, ".cache", "inner"));
    writeFileSync(join(m.wt, ".cache", "inner", "uncommitted.txt"), "mine\n");
    run(w);
    expect(readFileSync(join(m.wt, ".cache", "inner", "uncommitted.txt"), "utf8")).toBe("mine\n");
    expect(hasRecord(w, m.key)).toBe(true);
    expect(keptLine(w, m.wt)).toContain(".cache/inner");
  });

  test("a session that resumes during the run keeps its record and aliases", () => {
    const w = world();
    const target = session(w, join(w.main, ".claude", "worktrees", "long-gone"), { doneAgo: 25 * HOUR });
    w.ps.push(`${LIVE_CLAUDE_PID} ${START}`);
    const base = systemGit(w.env);
    let rebound = false;
    const git: GitRun = (args, cwd, env) => {
      if (!rebound && args[0] === "worktree" && args[1] === "list") {
        rebound = true;
        const bound = bindSession(w.ctx, { sessionId: target.sessionId, claimId: null, cwd: w.main, herdr: null, mux: null, now: T, self: { pid: LIVE_CLAUDE_PID, procStart: START }, allowClear: false });
        expect(bound.ok).toBe(true);
      }
      return base(args, cwd, env);
    };
    run(w, { git });
    expect(rebound).toBe(true);
    expect(hasRecord(w, target.key)).toBe(true);
    expect(aliasExists(w, target.sessionId)).toBe(true);
  });

  test("a merge driver cannot make an unmerged branch look merged", () => {
    const w = world();
    const wt = addWorktree(w, "driven");
    const head = commit(w, wt, "README.md", "branch\n");
    commit(w, w.main, "README.md", "main\n");
    w.git(w.main, "push", "origin", "main");
    w.git(w.main, "fetch", "origin");
    w.git(w.main, "config", "merge.keep.driver", "true");
    writeFileSync(join(w.main, ".git", "info", "attributes"), "* merge=keep\n");
    session(w, wt, { doneAgo: 25 * HOUR });
    run(w);
    expect(existsSync(wt)).toBe(true);
    expect(w.git(w.main, "rev-parse", "refs/heads/worktree-driven")).toBe(head);
    expect(keptLine(w, wt)).toContain("not merged");
  });

  test("the check under the checkout lock reads the status again: an ignored file written late keeps the worktree", () => {
    const w = world();
    const m = mergedDone(w);
    run(w, { lsof: onSecondLsof(w, () => writeFileSync(join(m.wt, ".env.local"), "SECRET=1\n")) });
    expect(readFileSync(join(m.wt, ".env.local"), "utf8")).toBe("SECRET=1\n");
    expect(hasRecord(w, m.key)).toBe(true);
    expect(keptLine(w, m.wt)).toContain(".env.local");
  });

  test("the check under the checkout lock lists worktrees again: one nested late keeps the worktree", () => {
    const w = world();
    const m = mergedDone(w);
    run(w, { lsof: onSecondLsof(w, () => w.git(w.main, "worktree", "add", "-b", "late-branch", join(m.wt, "inner"), "main")) });
    expect(existsSync(join(m.wt, "inner", "README.md"))).toBe(true);
    expect(keptLine(w, m.wt)).toContain("another worktree is inside it");
  });

  test("the check under the checkout lock reads the records again: a session recorded late keeps the worktree", () => {
    const w = world();
    const m = mergedDone(w);
    let late = "";
    run(w, { lsof: onSecondLsof(w, () => { late = session(w, m.wt, { doneAgo: null, updatedAgo: HOUR }).key; }) });
    expect(existsSync(m.wt)).toBe(true);
    expect(hasRecord(w, m.key)).toBe(true);
    expect(keptLine(w, m.wt)).toContain(`a session recorded in it has not ended: ${late}`);
  });

  test("freeLock leaves a lock whose holder has not written its info yet", () => {
    const w = world();
    const lock = join(w.root, "locks", "x");
    mkdirSync(lock, { recursive: true });
    freeLock(lock);
    expect(existsSync(lock)).toBe(true);
  });

  test("a dry run runs no git command that writes, and reports a content merge as not checked", () => {
    const w = world();
    const wt = squashMerged(w, "dry-content");
    const s = session(w, wt, { doneAgo: 25 * HOUR });
    const calls: { args: readonly string[]; env?: Readonly<Record<string, string>> }[] = [];
    const base = systemGit(w.env);
    const git: GitRun = (args, cwd, env) => {
      calls.push({ args, env });
      return base(args, cwd, env);
    };
    const report = run(w, { git }, { dryRun: true, background: false });
    expect(calls.filter((c) => c.env !== undefined || c.args.some((a) => ["merge-tree", "update-ref", "remove", "unlock"].includes(a)))).toEqual([]);
    expect(report.items).toContainEqual(expect.objectContaining({ action: "CHECK", kind: "worktree", target: wt }));
    expect(report.items.filter((i) => i.action === "REMOVED" && (i.kind === "worktree" || i.kind === "branch" || i.target === s.key))).toEqual([]);
  });

  test("unusable process output removes nothing", () => {
    for (const patch of [{ lsof: () => "this is not lsof output\n" }, { ps: () => `${process.pid} not a start time\n` }] as Partial<CleanupDeps>[]) {
      const w = world();
      const m = mergedDone(w);
      run(w, patch);
      expect(existsSync(m.wt)).toBe(true);
      expect(hasRecord(w, m.key)).toBe(true);
      expect(lines(w).filter((l) => l.startsWith("REMOVED"))).toEqual([]);
      expect(lines(w).filter((l) => l.startsWith("FAILED"))).toHaveLength(1);
    }
  });

  test("a record whose files cannot be removed is reported FAILED, not REMOVED", () => {
    const w = world();
    const s = session(w, join(w.main, ".claude", "worktrees", "long-gone"), { doneAgo: 25 * HOUR });
    const dir = join(w.ctx.stateDir, "sessions");
    chmodSync(dir, 0o555);
    let report: ReturnType<typeof run>;
    try {
      report = run(w);
    } finally {
      chmodSync(dir, 0o755);
    }
    expect(hasRecord(w, s.key)).toBe(true);
    expect(aliasExists(w, s.sessionId)).toBe(true);
    expect(lines(w).filter((l) => l.startsWith(`REMOVED record ${s.key}`))).toEqual([]);
    expect(lines(w).find((l) => l.startsWith(`FAILED record ${s.key}`))).toBeDefined();
    expect(report.items.some((i) => i.action === "FAILED")).toBe(true);
  });

  test("a background run that finds the lock busy reads nothing", () => {
    const w = world();
    const lock = cleanupLockPath(w.ctx);
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "info.json"), JSON.stringify({ pid: process.pid, name: "cleanup", since: Date.now() }));
    const boom = () => {
      throw new Error("read while busy");
    };
    const report = runCleanup(w.ctx, { dryRun: false, background: true }, { ...deps(w), git: boom, ps: boom, lsof: boom });
    expect(report.status).toBe("busy");
  });

  test("two takeovers of one dead lock leave one holder", () => {
    const w = world();
    const lock = join(w.root, "locks", "x");
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "info.json"), JSON.stringify({ pid: 999_999, name: "dead", since: Date.now() }));
    let inner: boolean | null = null;
    const outer = tryLock(lock, "a", { beforeTakeover: () => { inner = tryLock(lock, "b"); } });
    expect([outer, inner].filter((x) => x === true)).toHaveLength(1);
    expect(existsSync(join(lock, "info.json"))).toBe(true);
  });

  test("never deletes the default branch, even when a removed worktree had it checked out", () => {
    const w = world();
    w.git(w.main, "switch", "-c", "side");
    const wt = join(w.main, ".claude", "worktrees", "on-main");
    w.git(w.main, "worktree", "add", wt, "main");
    session(w, wt, { doneAgo: 25 * HOUR });
    run(w);
    expect(branchExists(w, "main")).toBe(true);
  });

  test("never deletes a branch another worktree has checked out", () => {
    const w = world();
    const m = mergedDone(w);
    const twin = join(w.root, "twin");
    w.git(w.main, "worktree", "add", "--force", twin, m.branch);
    run(w);
    expect(branchExists(w, m.branch)).toBe(true);
    expect(existsSync(join(twin, "feature.ts"))).toBe(true);
  });

  test("a run that throws leaves cleanup-state.json as the last completed run wrote it", () => {
    const w = world();
    const m = mergedDone(w);
    const statePath = join(w.ctx.stateDir, "cleanup-state.json");
    const kept = `${JSON.stringify({ kept: { [`worktree ${m.wt}`]: "1 untracked file: notes.txt" } }, null, 2)}\n`;
    writeFileSync(statePath, kept);
    run(w, { lsof: () => { throw new Error("boom"); } });
    expect(readFileSync(statePath, "utf8")).toBe(kept);
  });

  test("keeps an ignored file in a build directory that is not at a package root", () => {
    const w = world();
    const m = mergedDone(w);
    mkdirSync(join(m.wt, "secrets", "dist"), { recursive: true });
    writeFileSync(join(m.wt, "secrets", "dist", "key.pem"), "KEY\n");
    run(w);
    expect(readFileSync(join(m.wt, "secrets", "dist", "key.pem"), "utf8")).toBe("KEY\n");
    expect(keptLine(w, m.wt)).toContain("secrets/dist/");
  });
});

/** Every entry under `dir` with its mtime and, for a file, its contents, sorted. */
function stateListing(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    out.push(entry.isFile() ? `${path} ${statSync(path).mtimeMs} ${readFileSync(path, "utf8")}` : `${path}/`);
  }
  return out.sort();
}

function listing(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, name.name);
      if (name.isDirectory()) {
        if (name.name === "objects" && dir.endsWith(".git")) continue;
        out.push(`${relative(root, path)}/`);
        walk(path);
      } else {
        out.push(`${relative(root, path)} ${statSync(path).mtimeMs} ${readFileSync(path).length}`);
      }
    }
  };
  walk(root);
  return out.sort();
}

describe("orch-state cleanup", () => {
  const space = () => { const s = sandbox(); spaces.push(s); return s; };

  test("--dry-run --json prints the report and writes nothing", async () => {
    const s = space();
    const r = await runBun(s, "scripts/orch-state.ts", ["cleanup", "--dry-run", "--json"]);
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out).toMatchObject({ ok: true, status: "ran", dryRun: true });
    expect(Array.isArray(out.items)).toBe(true);
    expect(existsSync(cleanupLogPath(s.ctx))).toBe(false);
    expect(existsSync(cleanupStampPath(s.ctx))).toBe(false);
  });

  test("a foreground run with a FAILED item exits 4 and prints ok: false", async () => {
    const s = space();
    rmSync(join(s.bin, "lsof"), { force: true });
    const r = await runBun(s, "scripts/orch-state.ts", ["cleanup", "--json"]);
    expect(r.code).toBe(4);
    const out = JSON.parse(r.stdout);
    expect(out).toMatchObject({ ok: false, status: "ran" });
    expect(out.items.some((i: CleanupItem) => i.action === "FAILED")).toBe(true);
  });

  test("--background exits 0 silently, touches the stamp, and is spaced by it", async () => {
    const s = space();
    const first = await runBun(s, "scripts/orch-state.ts", ["cleanup", "--background"]);
    expect(first).toEqual({ code: 0, stdout: "", stderr: "" });
    const stamped = statSync(cleanupStampPath(s.ctx)).mtimeMs;
    expect(existsSync(cleanupLockPath(s.ctx))).toBe(false);
    const second = await runBun(s, "scripts/orch-state.ts", ["cleanup", "--background"]);
    expect(second).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(statSync(cleanupStampPath(s.ctx)).mtimeMs).toBe(stamped);
  });

  test("--background exits 0 even when the state dir is unusable", async () => {
    const s = space();
    const r = await runBun(s, "scripts/orch-state.ts", ["cleanup", "--background"], "", { ORCHESTRATOR_STATE_DIR: "relative/state" });
    expect(r).toEqual({ code: 0, stdout: "", stderr: "" });
  });

  test("a cleanup while another holds the lock says so and changes nothing", async () => {
    const s = space();
    const lock = cleanupLockPath(s.ctx);
    mkdirSync(lock, { recursive: true });
    writeFileSync(join(lock, "info.json"), JSON.stringify({ pid: process.pid, name: "cleanup", since: Date.now() }));
    const r = await runBun(s, "scripts/orch-state.ts", ["cleanup"]);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("another cleanup");
    expect(existsSync(cleanupStampPath(s.ctx))).toBe(false);
  });

  test("an unknown flag or --background with --dry-run is bad input", async () => {
    const s = space();
    expect((await runBun(s, "scripts/orch-state.ts", ["cleanup", "--fetch"])).code).toBe(1);
    expect((await runBun(s, "scripts/orch-state.ts", ["cleanup", "--dry-run", "--background"])).code).toBe(1);
  });

  test("prune logs each removal through the cleanup log", async () => {
    const s = space();
    s.alias("orphan03", "l-000000009f03");
    const old = new Date(Number(s.env.ORCHESTRATOR_PRUNE_NOW) - 2 * HOUR);
    utimesSync(join(s.ctx.stateDir, "by-session", "orphan03"), old, old);
    const r = await runBun(s, "scripts/orch-state.ts", ["prune"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).pruned.aliases).toEqual(["orphan03"]);
    expect(readFileSync(cleanupLogPath(s.ctx), "utf8")).toContain("REMOVED alias orphan03: ");
  });
});

test("[REQ-936] record removal leaves an alias that changes to another record during the liveness check", () => {
  const s = sandbox();
  spaces.push(s);
  const original = identity({ previousIds: ["previous1"], pid: null, procStart: null });
  const successor = identity({ key: "l-000000000099", sessionId: "previous1", pid: null, procStart: null });
  s.identity(original);
  s.identity(successor);
  s.alias(original.sessionId, original.key);
  s.alias(successor.sessionId, original.key);
  const alias = (id: string) => join(s.ctx.stateDir, "by-session", id);

  const removed = removeRecord(s.ctx, original, () => {
    s.alias(successor.sessionId, successor.key);
    return false;
  });

  expect(removed).toMatchObject({ kind: "removed", aliases: [original.sessionId], failed: [] });
  expect(existsSync(join(s.ctx.stateDir, "sessions", original.key + ".json"))).toBe(false);
  expect(existsSync(alias(original.sessionId))).toBe(false);
  expect(readFileSync(alias(successor.sessionId), "utf8")).toBe(successor.key + "\n");
});

test("[REQ-937] cleanup reports an old ended record as KEPT and leaves its progress while its pane lock is busy", async () => {
  const w = world();
  const lockSpace = { ...sandbox(), ctx: w.ctx };
  spaces.push(lockSpace);
  const s = session(w, join(w.main, ".claude", "worktrees", "long-gone"), {
    doneAgo: 9 * DAY, panes: true, pid: null, procStart: null,
  });
  const progressPath = join(w.ctx.stateDir, "progress", s.key + ".json");
  const originalProgress = readFileSync(progressPath, "utf8");
  const actionsForRecord = (report: ReturnType<typeof run>) =>
    report.items.filter(item => item.kind === "record" && item.target === s.key).map(item => item.action);

  await whileLockHeld(lockSpace, "panes-" + s.key, async () => {
    const report = run(w);

    expect(report.status).toBe("ran");
    const actions = actionsForRecord(report);
    expect(actions).toContain("KEPT");
    expect(actions).not.toContain("REMOVED");
    expect(hasRecord(w, s.key)).toBe(true);
    expect(readFileSync(progressPath, "utf8")).toBe(originalProgress);
  });

  expect(actionsForRecord(run(w))).toContain("REMOVED");
  expect(hasRecord(w, s.key)).toBe(false);
}, 30_000);

for (const lockKind of ["rec", "panes"] as const) {
  test(`[REQ-917] busy ${lockKind} lock keeps identity, progress, panes, tracker IDs and all aliases`, async () => {
    const s = sandbox();
    spaces.push(s);
    const original = identity({ previousIds: ["previous-id"], pid: null, procStart: null, cwd: s.root });
    const key = original.key;
    s.identity(original);
    s.progress(progress({ key }));
    s.alias(original.sessionId, key);
    s.alias("previous-id", key);
    for (const dir of ["panes", "tracker-ids"]) mkdirSync(join(s.ctx.stateDir, dir));
    const panes = join(s.ctx.stateDir, "panes", key + ".json");
    const tracker = join(s.ctx.stateDir, "tracker-ids", key + ".json");
    writeFileSync(panes, JSON.stringify({ schema: 1, manager: key, mux: "herdr", main: "w1:p1", children: [], ended: [] }));
    writeFileSync(tracker, JSON.stringify({ schema: 1, key, servers: {} }));
    const paths = [
      join(s.ctx.stateDir, "sessions", key + ".json"), join(s.ctx.stateDir, "progress", key + ".json"),
      join(s.ctx.stateDir, "by-session", original.sessionId), join(s.ctx.stateDir, "by-session", "previous-id"),
      panes, tracker,
    ];
    const before = paths.map(path => readFileSync(path));
    const removal = await whileLockHeld(s, lockKind + "-" + key, async () => removeRecord(s.ctx, original, () => false));
    expect(removal).toEqual({ kind: "changed", why: "it is being written" });
    expect(paths.map(path => readFileSync(path))).toEqual(before);
    expect(removeRecord(s.ctx, original, () => false).kind).toBe("removed");
    expect(paths.filter(path => existsSync(path))).toEqual([]);
  }, 15_000);
}
