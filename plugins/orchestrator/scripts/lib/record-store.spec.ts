import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync, existsSync, utimesSync, rmSync, openSync, closeSync, fstatSync, statSync, mkdirSync, readdirSync, renameSync, symlinkSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  readRecord, readIdentity, readProgress, notesPath, updateNotes, updateNotesLocked, updateTasks, ownedKey, aliasKey, writableKey, readClaim,
  moveRecord, moveRegistryEntry, notePluginRoot, pluginRootPath, recordedPlace,
  bindSession, updateProgress, progressPath, writeClaim, fillTicket, prune, ownPid, identityLive,
  claudeConfigDirOf, pruneNow, liveHolders, takeHold, holdLockPath, identityLiveIn, productOf, type BindInput,
  withLock, updateJson, updateJsonLocked, LockBusy, DamagedFile, HOOK_LOCK_WAIT_MS, CLI_LOCK_WAIT_MS, BIND_LOCK_WAIT_MS,
} from "./record-store";
import { spawnWriter, storePrelude, waitForMarker, whileLockHeld } from "./lock-process-testdata";
import { until } from "./child-process-testdata";
import { repairCommand } from "./testdata/repair-command";
import { panesOf, simTab } from "./testdata/herdr-sim";
import { followMove } from "./place-record";
import { parseTrackerIds, trackerIdsPath, readTrackerIds } from "./tracker-ids";
import { parseRecord, renderTasksTable, type OrchestratorIdentity } from "./state-core";
import { sandbox, actualStart, ancestor, runBun, spawnBun, spawnEval, collect, script, type Sandbox } from "./process-testdata";
import { identity, progress, claim, NOW, START, LATER_START, MANAGER, CHILD, SELF, PRODUCT, taskRows } from "../../tests/testdata";

const spaces: Sandbox[] = [];
function space() { const s = sandbox(); spaces.push(s); return s; }
afterEach(() => { for (const s of spaces.splice(0)) s.cleanup(); });
const input = (s: Sandbox, patch: Partial<BindInput> = {}): BindInput => ({
  sessionId: SELF, claimId: null, cwd: s.root, herdr: null, mux: null,
  now: NOW, self: null, allowClear: false, ...patch,
});
const ownIdentity = (s: Sandbox) => {
  const i = identity({ pid: process.pid, procStart: actualStart(process.pid), product: s.root, cwd: s.root });
  s.identity(i); s.alias(SELF, MANAGER);
  return i;
};
const idPath = (s: Sandbox, key = MANAGER) => join(s.ctx.stateDir, "sessions", key + ".json");
const progPath = (s: Sandbox, key = MANAGER) => join(s.ctx.stateDir, "progress", key + ".json");
/** Every file under `dir` with its mtime and contents, sorted. */
function stateListing(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out.push(`${path} ${statSync(path).mtimeMs} ${readFileSync(path, "utf8")}`);
  }
  return out.sort();
}

test("[REQ-433] TEST-2901 prune distinguishes owned panes, orphan panes, old tmp and prompt files and permanent config", () => {
  const s = space(), now = Date.now(), hour = 3600_000, day = 24 * hour;
  ownIdentity(s);
  for (const dir of ["panes", "prompts"]) mkdirSync(join(s.ctx.stateDir, dir), { recursive: true });
  const keep = join(s.ctx.stateDir, "panes", MANAGER + ".json");
  const orphan = join(s.ctx.stateDir, "panes", "l-000000000099.json");
  const temp = join(s.ctx.stateDir, "panes", "orphan.tmp");
  const freshTemp = join(s.ctx.stateDir, "panes", "fresh.tmp");
  const oldPrompt = join(s.ctx.stateDir, "prompts", "old.txt"), freshPrompt = join(s.ctx.stateDir, "prompts", "fresh.txt");
  const config = join(s.ctx.stateDir, "config.json");
  for (const path of [keep, orphan, temp, freshTemp, oldPrompt, freshPrompt, config]) writeFileSync(path, "original");
  for (const [path, age] of [[temp, hour + 1000], [oldPrompt, day + 1000], [config, 10 * day], [freshTemp, hour - 1000], [freshPrompt, day - 1000]] as const)
    utimesSync(path, new Date(now - age), new Date(now - age));
  const r = prune(s.ctx, { days: 7, now });
  expect(r).toEqual({ records: [], aliases: [], claims: [], temps: ["panes/orphan.tmp"], panes: ["l-000000000099"], prompts: ["old.txt"], sidecars: [] });
  for (const path of [keep, freshTemp, freshPrompt, config]) expect(readFileSync(path, "utf8")).toBe("original");
  for (const path of [orphan, temp, oldPrompt]) expect(existsSync(path)).toBe(false);
});
test("[REQ-432] TEST-2901 rebinding in tmux clears old herdr ids", () => {
  const s = space(), i = ownIdentity(s);
  s.identity({ ...i, herdr: { pane: "old-pane", tab: "old-tab", workspace: "old-workspace" } });
  const r = bindSession(s.ctx, input(s, { herdr: null, self: { pid: i.pid!, procStart: i.procStart }, now: NOW + 1 }));
  expect(r).toMatchObject({ ok: true, identity: { herdr: null } });
  expect(readIdentity(s.ctx, MANAGER)?.herdr).toBeNull();
});

describe("store ownership and bind routes [R1.4, R3.4; record-store contract]", () => {
  test("[REQ-4, REQ-8, REQ-16] TEST-601 index aliases locate records but never grant ownership", async () => {
    const s = space();
    s.identity(identity({ sessionId: "current1", pid: null, procStart: null }));
    s.alias(SELF, MANAGER);
    expect(aliasKey(s.ctx, SELF)).toBe(MANAGER);
    expect(ownedKey(s.ctx, SELF)).toBeNull();
    expect(writableKey(s.ctx, SELF, null)).toEqual({ ok: false, reason: "not-owned" });
    expect(readRecord(s.ctx, MANAGER)?.sessionId).toBe("current1");
    const r = await runBun(s, "scripts/orch-state.ts", ["block", "choose"], "", { CLAUDE_CODE_SESSION_ID: SELF });
    expect(r.code).toBe(3);
    expect(r.stdout + r.stderr).toMatch(/register|role skill/i);
    expect(existsSync(progPath(s))).toBe(false);
    expect(readRecord(s.ctx, "s-missing1")).toBeNull();
    expect(claudeConfigDirOf({ CLAUDE_CONFIG_DIR: s.ctx.claudeConfigDir }, s.root)).toBe(s.ctx.claudeConfigDir);
    expect(claudeConfigDirOf({}, s.root)).toBe(join(s.root, ".claude"));
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-602 fresh claim binding is exclusive and leaves the claim file unchanged", async () => {
    const s = space();
    const c = claim({ product: s.root });
    writeClaim(s.ctx, c);
    const original = readFileSync(join(s.ctx.stateDir, "claims", c.key + ".json"), "utf8");
    expect(() => writeClaim(s.ctx, { ...c, name: "overwrite" })).toThrow();
    const code = [
      'const {bindSession}=await import(process.env.QA_MODULE);',
      'const r=bindSession(JSON.parse(process.env.QA_CTX),JSON.parse(process.env.QA_INPUT));',
      'console.log(JSON.stringify(r));',
    ].join("\n");
    const a = spawnEval(s, code, { QA_MODULE: script("scripts/lib/record-store.ts"), QA_CTX: JSON.stringify(s.ctx), QA_INPUT: JSON.stringify(input(s, { claimId: c.key, sessionId: "racer001" })) });
    const b = spawnEval(s, code, { QA_MODULE: script("scripts/lib/record-store.ts"), QA_CTX: JSON.stringify(s.ctx), QA_INPUT: JSON.stringify(input(s, { claimId: c.key, sessionId: "racer002" })) });
    const results = await Promise.all([collect(a, ""), collect(b, "")]);
    expect(results.map(r => r.code)).toEqual([0, 0]);
    const answers = results.map(r => JSON.parse(r.stdout));
    expect(answers.filter(r => r.ok)).toHaveLength(1);
    expect(answers.filter(r => !r.ok)).toHaveLength(1);
    const winner = readIdentity(s.ctx, c.key)!;
    expect(["racer001", "racer002"]).toContain(winner.sessionId);
    expect(ownedKey(s.ctx, winner.sessionId)).toBe(c.key);
    expect(ownedKey(s.ctx, winner.sessionId === "racer001" ? "racer002" : "racer001")).toBeNull();
    expect(readFileSync(join(s.ctx.stateDir, "claims", c.key + ".json"), "utf8")).toBe(original);
    expect(readClaim(s.ctx, c.key)).toEqual(c);
    expect(existsSync(progPath(s))).toBe(false);
  });

  test("a claim bind and register name the same product for every cwd of one repo: git decides, the path alone does not", () => {
    const s = space();
    const env = {
      PATH: process.env.PATH ?? "", HOME: s.root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(s.root, "gitconfig"),
      GIT_AUTHOR_NAME: "Test User", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test User", GIT_COMMITTER_EMAIL: "test@example.invalid",
    };
    writeFileSync(env.GIT_CONFIG_GLOBAL, "");
    const git = (cwd: string, ...args: string[]) => {
      const r = Bun.spawnSync(["git", ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
      if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
    };
    const main = join(s.root, "repo-x");
    mkdirSync(join(main, "src", "lib"), { recursive: true });
    git(main, "init", "--initial-branch=main");
    git(main, "commit", "--allow-empty", "-m", "base");
    const outside = join(s.root, "worktree-elsewhere");
    git(main, "worktree", "add", "-b", "outside", outside);
    const claude = join(main, ".claude", "worktrees", "feature");
    git(main, "worktree", "add", "-b", "feature", claude);
    const link = join(s.root, "link-to-repo-x");
    symlinkSync(main, link);
    const plain = join(s.root, "plain");
    mkdirSync(plain);

    const cases: [string, string][] = [
      [main, main], [join(main, "src", "lib"), main], [outside, main], [claude, main], [link, main], [join(link, "src"), main], [plain, plain],
    ];
    cases.forEach(([cwd, expected], i) => {
      const c = claim({ key: `l-${(0x100 + i).toString(16).padStart(12, "0")}`, product: join(s.root, "repo-y") });
      writeClaim(s.ctx, c);
      const bound = bindSession(s.ctx, input(s, { sessionId: `bind000${i}`, claimId: c.key, cwd }));
      expect(bound).toMatchObject({ ok: true, route: "claim", key: c.key });
      expect({ cwd, product: bound.ok ? bound.identity.product : null }).toEqual({ cwd, product: expected });
      expect(readIdentity(s.ctx, c.key)?.product).toBe(expected);
      expect(productOf(cwd)).toBe(expected);
    });
  });

  test("a session bound by a claim from a cwd that is no worktree records that cwd as its product", () => {
    const s = space();
    const repoX = join(s.root, "repo-x");
    mkdirSync(repoX, { recursive: true });
    const c = claim({ product: join(s.root, "repo-y") });
    writeClaim(s.ctx, c);
    bindSession(s.ctx, input(s, { claimId: c.key, cwd: repoX }));
    expect(readIdentity(s.ctx, c.key)?.product).toBe(repoX);
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-603 owned then resume take precedence over a new claim; live holders cannot be stolen", () => {
    const s = space();
    const old = ownIdentity(s);
    s.claim(claim({ key: CHILD, role: "child" }));
    const self = { pid: process.pid, procStart: old.procStart };
    const owned = bindSession(s.ctx, input(s, { claimId: CHILD, self }));
    expect(owned).toMatchObject({ ok: true, key: MANAGER, route: "owned" });
    expect(existsSync(idPath(s, CHILD))).toBe(false);
    s.alias("resume01", MANAGER);
    const before = readFileSync(idPath(s), "utf8");
    const refused = bindSession(s.ctx, input(s, { sessionId: "resume01", claimId: CHILD, self: null }));
    expect(refused).toEqual({ ok: false, reason: "live-owner", key: MANAGER, sessionId: SELF, pid: process.pid, why: "owner-live" });
    expect(readFileSync(idPath(s), "utf8")).toBe(before);
    expect(existsSync(idPath(s, CHILD))).toBe(false);
    const resumed = bindSession(s.ctx, input(s, { sessionId: "resume01", self }));
    expect(resumed).toMatchObject({ ok: true, route: "resume", key: MANAGER, identity: { previousIds: [SELF], sessionId: "resume01" } });
    expect(ownedKey(s.ctx, SELF)).toBeNull();
    expect(ownedKey(s.ctx, "resume01")).toBe(MANAGER);
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-604 clear rebinds only the same recorded incarnation and preserves child links and progress bytes", () => {
    const s = space();
    const i = ownIdentity(s);
    s.identity(identity({ key: CHILD, role: "child", sessionId: "child001", parent: MANAGER }));
    s.progress(progress({ tasks: taskRows(), rev: 3, updatedAt: NOW - 10 }));
    const bytes = readFileSync(progPath(s), "utf8");
    const noClear = bindSession(s.ctx, input(s, { sessionId: "clear001", self: { pid: process.pid, procStart: i.procStart } }));
    expect(noClear).toEqual({ ok: false, reason: "unbound", why: "no-claim-env" });
    const rotated = bindSession(s.ctx, input(s, { sessionId: "clear001", allowClear: true, self: { pid: process.pid, procStart: i.procStart } }));
    expect(rotated).toMatchObject({ ok: true, key: MANAGER, route: "clear", identity: { sessionId: "clear001", previousIds: [SELF] } });
    expect(readIdentity(s.ctx, CHILD)?.parent).toBe(MANAGER);
    expect(readFileSync(progPath(s), "utf8")).toBe(bytes);
    const noMatch = bindSession(s.ctx, input(s, { sessionId: "clear002", allowClear: true, self: { pid: process.pid, procStart: LATER_START } }));
    expect(noMatch).toEqual({ ok: false, reason: "unbound", why: "no-claim-env" });
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-605 writable ownership distinguishes unknown incarnation from a known competing process", () => {
    const s = space();
    const i = ownIdentity(s);
    const before = readFileSync(idPath(s), "utf8");
    expect(writableKey(s.ctx, SELF, null)).toEqual({ ok: false, reason: "unknown-incarnation", key: MANAGER, pid: process.pid });
    expect(writableKey(s.ctx, SELF, { pid: process.pid, procStart: LATER_START })).toEqual({ ok: false, reason: "live-owner", key: MANAGER, pid: process.pid });
    expect(writableKey(s.ctx, SELF, { pid: process.pid, procStart: i.procStart })).toEqual({ ok: true, key: MANAGER });
    expect(readFileSync(idPath(s), "utf8")).toBe(before);
    s.identity({ ...i, procStart: LATER_START });
    expect(writableKey(s.ctx, SELF, null)).toEqual({ ok: true, key: MANAGER });
    expect(identityLive(s.ctx, { ...i, procStart: LATER_START })).toBe(false);
    expect(identityLive(s.ctx, i)).toBe(true);
    expect(ownPid(s.ctx.claudeConfigDir)).toBeNull();
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-606 CLI unknown-incarnation refuses writes without claiming a different live process", async () => {
    const s = space();
    ownIdentity(s);
    s.progress(progress({ rev: 2, updatedAt: NOW }));
    const before = readFileSync(progPath(s), "utf8");
    const r = await runBun(s, "scripts/orch-state.ts", ["hold", "staging"], "", { CLAUDE_CODE_SESSION_ID: SELF });
    expect(r.code).toBe(3);
    expect(r.stdout + r.stderr).toMatch(/process|incarnation/i);
    expect(r.stdout + r.stderr).not.toMatch(/another live process/i);
    expect(readFileSync(progPath(s), "utf8")).toBe(before);
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-607 [REQ-1104] live triage refuses takeover; ended triage carries open asks and filed entries", async () => {
    const s = space();
    const init = Bun.spawnSync(["git", "init", "--quiet", "--initial-branch=main", s.root], { env: s.env });
    expect(init.exitCode).toBe(0);
    const first = await ancestor(s, "triage01");
    let oldKey = "";
    try {
      const r = await first.run("scripts/orch-state.ts", ["register", "--role", "triage"]);
      expect(r.code).toBe(0);
      oldKey = JSON.parse(r.stdout).key;
      expect(oldKey).toBe("t-" + createHash("sha256").update(s.root).digest("hex").slice(0, 12));
      expect((await first.run("scripts/orch-state.ts", ["block", "old block"])).code).toBe(0);
      expect((await first.run("scripts/orch-state.ts", ["hold", "old hold"])).code).toBe(0);
      updateNotes(s.ctx, oldKey, { op: "ask-open", text: "Keep this question?", where: "triage" }, NOW, 0);
      updateNotes(s.ctx, oldKey, { op: "ask-open", text: "Forget this question?", where: "triage" }, NOW + 1, 0);
      updateNotes(s.ctx, oldKey, { op: "ask-close", id: "a2", answer: "Yes" }, NOW + 2, 0);
      updateNotes(s.ctx, oldKey, { op: "filed", job: "Publish", ticket: "DEMO-8", url: null }, NOW + 3, 0);
      updateNotes(s.ctx, oldKey, { op: "moves", moves: [{ at: NOW + 4, step: "Draft", from: "next", to: "done" }] }, NOW + 4, 0);
      expect((await first.run("scripts/orch-state.ts", ["tasks"], renderTasksTable(taskRows()))).code).toBe(0);
      const denied = await runBun(s, "scripts/orch-state.ts", ["register", "--role", "triage"], "", { CLAUDE_CODE_SESSION_ID: "triage02" });
      expect(denied.code).toBe(1);
      expect(denied.stdout + denied.stderr).toContain("triage01");
      expect(denied.stdout + denied.stderr).toContain(String(first.pid));
    } finally { await first.stop(); }
    const next = await runBun(s, "scripts/orch-state.ts", ["register", "--role", "triage"], "", { CLAUDE_CODE_SESSION_ID: "triage02" });
    expect(next.code).toBe(0);
    expect(JSON.parse(next.stdout).key).toBe(oldKey);
    expect(readRecord(s.ctx, oldKey)).toMatchObject({ sessionId: "triage02", tasks: [], deps: [], blocked: null, holds: [], rev: 0 });
    expect(existsSync(progressPath(s.ctx, oldKey))).toBe(false);
    expect(readRecord(s.ctx, oldKey)).toMatchObject({
      asks: [{ id: "a1", text: "Keep this question?", closedAt: null }],
      filed: [{ job: "Publish", ticket: "DEMO-8", url: null }], moves: [], notesUnreadable: false,
    });
  }, 30_000);
});

describe("atomic storage and command protocol [R1.4, R1.8; §6 Store]", () => {
  test("[REQ-4, REQ-8, REQ-16] TEST-608 readers never see partial identity or progress during 200 writes", async () => {
    const s = space();
    s.identity(identity({ pid: null, procStart: null, cwd: s.root }));
    s.alias(SELF, MANAGER);
    s.progress(progress());
    const code = [
      'const m=await import(process.env.QA_MODULE);',
      'const ctx=JSON.parse(process.env.QA_CTX), q=JSON.parse(process.env.QA_INPUT);',
      'for(let n=1;n<=200;n++){ m.bindSession(ctx,{...q,now:q.now+n}); const tasks=Array.from({length:128},(_,i)=>({n:i===0?n:i+201,step:("iteration "+n).padEnd(200,"x"),who:"owner",state:"working"})); m.updateProgress(ctx,process.env.QA_KEY,{op:"tasks",tasks},q.now+n); await new Promise(resolve=>setImmediate(resolve)); }',
    ].join("\n");
    const p = spawnEval(s, code, { QA_MODULE: script("scripts/lib/record-store.ts"), QA_CTX: JSON.stringify(s.ctx), QA_INPUT: JSON.stringify(input(s)), QA_KEY: MANAGER });
    let finished = false;
    const result = collect(p, "", 25_000).finally(() => { finished = true; });
    let observations = 0, lastRev = 0;
    try {
      while (!finished) {
        const i = readFileSync(idPath(s), "utf8");
        const text = readFileSync(progPath(s), "utf8");
        const parsed = parseRecord(i, text, null);
        expect(parsed).not.toBeNull();
        const raw = JSON.parse(text);
        expect(raw.schema).toBe(1);
        expect(raw.key).toBe(MANAGER);
        expect(raw.rev).toBeGreaterThanOrEqual(lastRev);
        if (raw.rev > 0) expect(raw.tasks[0]?.n).toBe(raw.rev);
        lastRev = raw.rev;
        observations++;
        await new Promise(resolve => setImmediate(resolve));
      }
      expect((await result).code).toBe(0);
    } finally {
      if (p.exitCode === null) p.kill();
      await result;
    }
    expect(observations).toBeGreaterThan(0);
    const final = readProgress(s.ctx, MANAGER);
    expect(final.rev).toBe(200);
    expect(final.tasks).toHaveLength(128);
    expect(final.tasks[0]).toEqual({ n: 200, step: "iteration 200".padEnd(200, "x"), who: "owner", state: "working" });
  }, 30_000);

  test("[REQ-4, REQ-8, REQ-16] TEST-612 identity refresh replaces the inode and preserves the old content for an open reader", () => {
    const s = space();
    s.identity(identity({ pid: null, procStart: null, cwd: s.root }));
    s.alias(SELF, MANAGER);
    const path = idPath(s);

    for (let n = 1; n <= 3; n++) {
      const before = readFileSync(path, "utf8");
      const fd = openSync(path, "r");
      try {
        const inode = fstatSync(fd).ino;
        const cwd = join(s.root, "refresh-" + n), now = NOW + n;

        const result = bindSession(s.ctx, input(s, { cwd, now }));

        expect(result).toMatchObject({ ok: true, key: MANAGER, route: "owned" });
        expect(statSync(path).ino).not.toBe(inode);
        expect(readFileSync(fd, "utf8")).toBe(before);
        expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({
          schema: 1, key: MANAGER, sessionId: SELF, cwd, updatedAt: now,
        });
      } finally {
        closeSync(fd);
      }
    }
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-613 progress updates replace the inode and preserve the old content for an open reader", () => {
    const s = space();
    s.identity(identity({ pid: null, procStart: null }));
    s.alias(SELF, MANAGER);
    s.progress(progress());
    const path = progPath(s);

    for (let n = 1; n <= 3; n++) {
      const before = readFileSync(path, "utf8");
      const fd = openSync(path, "r");
      try {
        const inode = fstatSync(fd).ino;
        const reason = "write " + n, now = NOW + n;

        const result = updateProgress(s.ctx, MANAGER, { op: "block", reason }, now);

        expect(result).toMatchObject({
          schema: 1, key: MANAGER, rev: n, updatedAt: now,
          blocked: { reason, since: now },
        });
        expect(statSync(path).ino).not.toBe(inode);
        expect(readFileSync(fd, "utf8")).toBe(before);
        expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(result);
      } finally {
        closeSync(fd);
      }
    }
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-609 concurrent hook identity refresh and CLI tasks survive without crossing files", async () => {
    const s = space();
    s.identity(identity({ pid: null, procStart: null, cwd: "old-cwd" }));
    s.alias(SELF, MANAGER);
    s.progress(progress({ holds: [{ what: "staging", since: NOW }] }));
    const hook = JSON.stringify({ session_id: SELF, hook_event_name: "SessionStart", source: "startup", cwd: s.root });
    const results = await Promise.all([
      runBun(s, "hooks/session-record.ts", [], hook),
      runBun(s, "scripts/orch-state.ts", ["tasks"], renderTasksTable(taskRows()), { CLAUDE_CODE_SESSION_ID: SELF }),
    ]);
    expect(results.map(r => r.code)).toEqual([0, 0]);
    expect(readRecord(s.ctx, MANAGER)).toMatchObject({ cwd: s.root, tasks: taskRows(), holds: [{ what: "staging", since: NOW }], rev: 1 });
    const identityBytes = readFileSync(idPath(s), "utf8");
    const one = await runBun(s, "scripts/orch-state.ts", ["dep", "add", "release:api 2.0"], "", { CLAUDE_CODE_SESSION_ID: SELF });
    expect(one.code).toBe(0);
    expect(readFileSync(idPath(s), "utf8")).toBe(identityBytes);
    const progressBytes = readFileSync(progPath(s), "utf8");
    expect((await runBun(s, "hooks/session-record.ts", [], hook)).code).toBe(0);
    expect(readFileSync(progPath(s), "utf8")).toBe(progressBytes);
  }, 30_000);

  test("[REQ-4, REQ-8, REQ-16] TEST-610 fifty sequential dep calls leave fifty deps with revs 1 through 50", async () => {
    const s = space();
    s.identity(identity({ pid: null, procStart: null })); s.alias(SELF, MANAGER);
    const identityBytes = readFileSync(idPath(s), "utf8");
    for (let n = 1; n <= 50; n++) {
      const r = await runBun(s, "scripts/orch-state.ts", ["dep", "add", "release:artifact " + n], "", { CLAUDE_CODE_SESSION_ID: SELF });
      expect(r.code).toBe(0);
      expect(JSON.parse(r.stdout).rev).toBe(n);
    }
    const p = readProgress(s.ctx, MANAGER);
    expect(p.rev).toBe(50);
    expect(p.deps.map(d => d.ref)).toEqual(Array.from({ length: 50 }, (_, i) => "artifact " + (i + 1)));
    expect(readFileSync(idPath(s), "utf8")).toBe(identityBytes);
  }, 60_000);

  test("[REQ-4, REQ-8, REQ-16] TEST-611 prune deletes only old dead records and their aliases, old claims and old temps", () => {
    const s = space(), now = Date.now(), day = 24 * 3600_000;
    const live = ownIdentity(s);
    s.identity({ ...live, updatedAt: now - 9 * day });
    s.progress(progress({ updatedAt: now - 9 * day }));
    const gone = identity({ key: CHILD, sessionId: "dead0001", previousIds: ["old00001"], pid: null, procStart: null, updatedAt: now - 9 * day });
    s.identity(gone); s.progress(progress({ key: CHILD, updatedAt: gone.updatedAt }));
    s.alias("dead0001", CHILD); s.alias("old00001", CHILD);
    const fresh = identity({ key: "s-fresh001", sessionId: "fresh001", pid: null, procStart: null, updatedAt: now });
    s.identity(fresh);
    s.claim(claim({ key: "l-oldclaim1", createdAt: now - day - 1 }));
    s.claim(claim({ key: "l-newclaim1", createdAt: now - day + 1000 }));
    const oldTemp = join(s.ctx.stateDir, "progress", "old.tmp");
    const newTemp = join(s.ctx.stateDir, "progress", "new.tmp");
    writeFileSync(oldTemp, "partial"); writeFileSync(newTemp, "partial");
    utimesSync(oldTemp, new Date(now - 3600_001), new Date(now - 3600_001));
    const r = prune(s.ctx, { days: 7, now });
    expect(r).toEqual({ records: [CHILD], aliases: ["dead0001", "old00001"], claims: ["l-oldclaim1"], temps: ["progress/old.tmp"], panes: [], prompts: [], sidecars: [] });
    expect(existsSync(idPath(s))).toBe(true);
    expect(existsSync(progPath(s))).toBe(true);
    expect(existsSync(idPath(s, CHILD))).toBe(false);
    expect(existsSync(progPath(s, CHILD))).toBe(false);
    expect(existsSync(idPath(s, fresh.key))).toBe(true);
    expect(existsSync(newTemp)).toBe(true);
    expect(existsSync(oldTemp)).toBe(false);
    expect(readClaim(s.ctx, "l-newclaim1")).not.toBeNull();
  });

  test("[REQ-1166] prune keeps an old ended record and its notes until its ask is closed", () => {
    const s = space(), now = Date.now(), then = now - 9 * 86_400_000;
    s.identity(identity({ pid: null, procStart: null, updatedAt: then }));
    s.progress(progress({ state: "done", doneAt: then, updatedAt: then }));
    const ask = updateNotes(s.ctx, MANAGER, { op: "ask-open", text: "Which region?", where: "api-manager" }, then, 0).asks[0]!;
    const notes = notesPath(s.ctx, MANAGER);
    const bytes = readFileSync(notes);
    const run = () => prune(s.ctx, { days: 7, now, live: () => false });

    expect(run().records).not.toContain(MANAGER);
    expect(existsSync(idPath(s))).toBe(true);
    expect(existsSync(progPath(s))).toBe(true);
    expect(readFileSync(notes)).toEqual(bytes);

    updateNotes(s.ctx, MANAGER, { op: "ask-close", id: ask.id, answer: "West" }, then + 1_000, 0);
    expect(run().records).toContain(MANAGER);
    expect(existsSync(idPath(s))).toBe(false);
    expect(existsSync(progPath(s))).toBe(false);
  });

  test("[REQ-1166] prune keeps unreadable notes and their record but removes an equally old ended record with no ask", () => {
    const s = space(), now = Date.now(), then = now - 9 * 86_400_000;
    for (const [key, sessionId] of [[MANAGER, SELF], [CHILD, "ended001"]] as const) {
      s.identity(identity({ key, sessionId, pid: null, procStart: null, updatedAt: then }));
      s.progress(progress({ key, state: "done", doneAt: then, updatedAt: then }));
    }
    updateNotes(s.ctx, MANAGER, { op: "ask-open", text: "Which region?", where: "api-manager" }, then, 0);
    const notes = notesPath(s.ctx, MANAGER), damaged = "{invalid notes\n";
    writeFileSync(notes + ".tmp", damaged);
    renameSync(notes + ".tmp", notes);

    expect(prune(s.ctx, { days: 7, now, live: () => false }).records).toEqual([CHILD]);
    expect(existsSync(idPath(s))).toBe(true);
    expect(existsSync(progPath(s))).toBe(true);
    expect(readFileSync(notes, "utf8")).toBe(damaged);
    expect(existsSync(idPath(s, CHILD))).toBe(false);
  });

  test("[REQ-1167] prune removes board files and stale locks for missing and pruned records, not the kept board", () => {
    const s = space(), now = Date.now(), then = now - 9 * 86_400_000;
    const missing = "t-000000000009";
    for (const [key, sessionId] of [[MANAGER, SELF], [CHILD, "ended001"]] as const) {
      s.identity(identity({ key, sessionId, pid: null, procStart: null, updatedAt: then }));
    }
    const boards = join(s.ctx.stateDir, "boards"), locks = join(s.ctx.stateDir, "locks");
    mkdirSync(boards);
    const board = (key: string) => join(boards, key + ".json");
    const lock = (key: string) => join(locks, "board-" + key);
    for (const key of [missing, CHILD, MANAGER]) {
      writeFileSync(board(key), JSON.stringify({ schema: 1, key, mux: "herdr", pane: "w1:p2", witness: "term_2",
        token: "0123456789abcdef", version: "1.0.0", watcher: null, openedAt: then }));
    }
    for (const key of [missing, CHILD]) {
      mkdirSync(lock(key), { recursive: true });
      writeFileSync(join(lock(key), "info.json"), JSON.stringify({ pid: 999_999, name: "board-" + key, since: then }));
    }
    const kept = readFileSync(board(MANAGER));

    expect(prune(s.ctx, { days: 7, now, live: key => key.key === MANAGER }).records).toEqual([CHILD]);
    for (const key of [missing, CHILD]) {
      expect(existsSync(board(key))).toBe(false);
      expect(existsSync(lock(key))).toBe(false);
    }
    expect(readFileSync(board(MANAGER))).toEqual(kept);
  });

  test("prune keeps every record on the parent chain of a live session, whatever its age and repo", () => {
    const s = space(), now = Date.now(), day = 86_400_000;
    const old = { pid: null, procStart: null, updatedAt: now - 9 * day };
    const grand = identity({ key: "l-000000000a01", sessionId: "grand001", parent: null, ...old });
    const parent = identity({ key: "l-000000000a02", sessionId: "paren001", parent: grand.key, ...old });
    const lonely = identity({ key: "l-000000000a03", sessionId: "lonel001", parent: null, ...old });
    const live = identity({ key: "l-000000000a04", sessionId: "child001", parent: parent.key, product: join(s.root, "repo-x"), pid: process.pid, procStart: actualStart(process.pid), updatedAt: now - 9 * day });
    for (const i of [grand, parent, lonely, live]) { s.identity(i); s.progress(progress({ key: i.key, updatedAt: i.updatedAt })); }
    const r = prune(s.ctx, { days: 7, now, live: (i) => i.key === live.key });
    expect(r.records).toEqual([lonely.key]);
    expect(existsSync(idPath(s, grand.key))).toBe(true);
    expect(existsSync(idPath(s, parent.key))).toBe(true);
  });

  test("prune removes an alias that names no record, with no record deleted in the same run", () => {
    const s = space(), now = Date.now(), hour = 3600_000;
    s.alias("orphan01", "l-000000009f00");
    s.alias("garbage1", "not a key");
    for (const id of ["orphan01", "garbage1"]) utimesSync(join(s.ctx.stateDir, "by-session", id), new Date(now - hour - 1000), new Date(now - hour - 1000));
    const r = prune(s.ctx, { days: 7, now });
    expect(r.records).toEqual([]);
    expect(r.aliases).toEqual(["garbage1", "orphan01"]);
    expect(existsSync(join(s.ctx.stateDir, "by-session", "orphan01"))).toBe(false);
  });

  test("prune keeps a fresh alias with no record: a bind may be writing it", () => {
    const s = space(), now = Date.now();
    s.alias("orphan02", "l-000000009f01");
    utimesSync(join(s.ctx.stateDir, "by-session", "orphan02"), new Date(now - 3500_000), new Date(now - 3500_000));
    expect(prune(s.ctx, { days: 7, now }).aliases).toEqual([]);
    expect(aliasKey(s.ctx, "orphan02")).toBe("l-000000009f01");
  });

  test("prune keeps the aliases of a kept record, however old", () => {
    const s = space(), now = Date.now(), day = 24 * 3600_000;
    s.identity(identity({ previousIds: ["prev0001"], pid: null, procStart: null, updatedAt: now - day }));
    s.alias(SELF, MANAGER); s.alias("prev0001", MANAGER);
    for (const id of [SELF, "prev0001"]) utimesSync(join(s.ctx.stateDir, "by-session", id), new Date(now - 30 * day), new Date(now - 30 * day));
    const r = prune(s.ctx, { days: 7, now });
    expect(r).toMatchObject({ records: [], aliases: [] });
    expect(aliasKey(s.ctx, SELF)).toBe(MANAGER);
    expect(aliasKey(s.ctx, "prev0001")).toBe(MANAGER);
  });

  test("prune asks the liveness it is given, so a caller with one ps snapshot decides", () => {
    const s = space(), now = Date.now(), day = 24 * 3600_000;
    s.identity(identity({ pid: null, procStart: null, updatedAt: now - 9 * day }));
    expect(prune(s.ctx, { days: 7, now, live: () => true }).records).toEqual([]);
    expect(prune(s.ctx, { days: 7, now, live: () => false }).records).toEqual([MANAGER]);
  });

  test("a dry prune returns what a real prune removes, and removes nothing", () => {
    const s = space(), now = Date.now(), hour = 3600_000, day = 24 * hour;
    for (const dir of ["panes", "prompts"]) mkdirSync(join(s.ctx.stateDir, dir), { recursive: true });
    const old = identity({ key: CHILD, sessionId: "dead0001", previousIds: ["old00001"], pid: null, procStart: null, updatedAt: now - 9 * day });
    s.identity(old); s.progress(progress({ key: CHILD, updatedAt: old.updatedAt }));
    s.alias("dead0001", CHILD); s.alias("old00001", CHILD);
    writeFileSync(join(s.ctx.stateDir, "panes", CHILD + ".json"), "{}");
    s.alias("orphan01", "l-000000009f00");
    s.claim(claim({ key: "l-oldclaim1", createdAt: now - day - 1 }));
    const files = {
      orphanAlias: join(s.ctx.stateDir, "by-session", "orphan01"),
      temp: join(s.ctx.stateDir, "progress", "old.tmp"),
      prompt: join(s.ctx.stateDir, "prompts", "old.txt"),
    };
    writeFileSync(files.temp, "partial"); writeFileSync(files.prompt, "prompt");
    for (const [path, age] of [[files.orphanAlias, hour + 1000], [files.temp, hour + 1000], [files.prompt, day + 1000]] as const)
      utimesSync(path, new Date(now - age), new Date(now - age));
    const snapshot = () => stateListing(s.ctx.stateDir);
    const before = snapshot();

    const dry = prune(s.ctx, { days: 7, now, live: () => false, dryRun: true });
    expect(snapshot()).toEqual(before);
    expect(dry).toEqual({
      records: [CHILD], aliases: ["dead0001", "old00001", "orphan01"], claims: ["l-oldclaim1"],
      temps: ["progress/old.tmp"], panes: [CHILD], prompts: ["old.txt"], sidecars: [],
    });
    expect(prune(s.ctx, { days: 7, now, live: () => false })).toEqual(dry);
    expect(snapshot()).not.toEqual(before);
  });

  test("identityLiveIn reads liveness from one ps snapshot", () => {
    const s = space();
    const recorded = identity({ pid: 4242, procStart: START });
    expect(identityLiveIn(s.ctx, recorded, new Map([[4242, START]]))).toBe(true);
    expect(identityLiveIn(s.ctx, recorded, new Map([[4242, LATER_START]]))).toBe(false);
    expect(identityLiveIn(s.ctx, recorded, new Map())).toBe(false);
    const unrecorded = identity({ pid: null, procStart: null });
    writeFileSync(join(s.ctx.claudeConfigDir, "sessions", "5151.json"), JSON.stringify({ pid: 5151, procStart: START, sessionId: SELF }));
    expect(identityLiveIn(s.ctx, unrecorded, new Map([[5151, START]]))).toBe(true);
    expect(identityLiveIn(s.ctx, unrecorded, new Map())).toBe(false);
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-809 orch-state prune compares stored dates against the prune clock", async () => {
    const s = space();
    s.identity(identity({ pid: null, procStart: null, updatedAt: NOW - 1000 }));
    const r = await runBun(s, "scripts/orch-state.ts", ["prune"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).pruned.records).toEqual([]);
    expect(readIdentity(s.ctx, MANAGER)).not.toBeNull();
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-611 failed progress write reports exit 4 and the path without modifying identity", async () => {
    const s = space();
    s.identity(identity({ pid: null, procStart: null })); s.alias(SELF, MANAGER);
    const before = readFileSync(idPath(s), "utf8");
    const blockedPath = join(s.ctx.stateDir, "progress");
    rmSync(blockedPath, { recursive: true });
    writeFileSync(blockedPath, "not a directory");
    const result = await runBun(s, "scripts/orch-state.ts", ["hold", "staging"], "", { CLAUDE_CODE_SESSION_ID: SELF });
    expect(result.code).toBe(4);
    expect(result.stdout + result.stderr).toContain(blockedPath);
    expect(readFileSync(idPath(s), "utf8")).toBe(before);
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-611 register fills only null ticket, refuses role changes, and tasks echo even on exit 3", async () => {
    const s = space();
    s.identity(identity({ pid: null, procStart: null, ticket: null })); s.alias(SELF, MANAGER);
    let r = await runBun(s, "scripts/orch-state.ts", ["register", "--role", "manager", "--ticket", "DEMO-7", "--ticket-url", "not-https"], "", { CLAUDE_CODE_SESSION_ID: SELF });
    expect(r.code).toBe(0);
    expect(readIdentity(s.ctx, MANAGER)?.ticket).toEqual({ id: "DEMO-7", url: null });
    r = await runBun(s, "scripts/orch-state.ts", ["register", "--role", "triage"], "", { CLAUDE_CODE_SESSION_ID: SELF });
    expect(r.code).toBe(1);
    expect(r.stdout + r.stderr).toMatch(/already manager|role does not change/i);
    expect(fillTicket(s.ctx, MANAGER, { id: "DEMO-8", url: null }, NOW + 100, HOOK_LOCK_WAIT_MS).ticket).toEqual({ id: "DEMO-7", url: null });
    const table = renderTasksTable(taskRows());
    r = await runBun(s, "scripts/orch-state.ts", ["tasks"], table, { CLAUDE_CODE_SESSION_ID: "unowned1" });
    expect(r.code).toBe(3);
    expect(r.stdout).toBe(table);
    expect(r.stderr).toMatch(/register|role skill/i);
    expect((await runBun(s, "scripts/orch-state.ts", ["show"])).code).toBe(2);
    expect((await runBun(s, "scripts/orch-state.ts", ["unknown"], "", { CLAUDE_CODE_SESSION_ID: SELF })).code).toBe(1);
    expect((await runBun(s, "scripts/orch-state.ts", ["dep", "add", "pr:PR #7"], "", { CLAUDE_CODE_SESSION_ID: SELF })).code).toBe(1);
  }, 30_000);
});

describe("prune clock from the environment [R1.4; record-store contract]", () => {
  // Calls pruneNow and asserts it returned the real clock: a value read between the call's bounds.
  const realClock = (env: NodeJS.ProcessEnv) => {
    const before = Date.now();
    const got = pruneNow(env);
    const after = Date.now();
    expect(got).toBeGreaterThanOrEqual(before);
    expect(got).toBeLessThanOrEqual(after);
  };

  test("[REQ-4, REQ-8, REQ-16] TEST-808 ORCHESTRATOR_PRUNE_NOW holding epoch milliseconds is the prune clock", () => {
    expect(pruneNow({ ORCHESTRATOR_PRUNE_NOW: String(NOW) })).toBe(NOW);
    expect(pruneNow({ ORCHESTRATOR_PRUNE_NOW: "1700000000000" })).toBe(1_700_000_000_000);
    expect(pruneNow({ ORCHESTRATOR_PRUNE_NOW: "0" })).toBe(0);
    expect(pruneNow({ ORCHESTRATOR_PRUNE_NOW: String(Number.MAX_SAFE_INTEGER) })).toBe(Number.MAX_SAFE_INTEGER);
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-808 surrounding whitespace is trimmed before the value is read", () => {
    expect(pruneNow({ ORCHESTRATOR_PRUNE_NOW: " 12 " })).toBe(12);
    expect(pruneNow({ ORCHESTRATOR_PRUNE_NOW: `\t${NOW}\n` })).toBe(NOW);
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-808 unset, empty, non-digit, negative, fractional and unsafe values use the real clock", () => {
    realClock({});
    for (const value of ["", "   ", "abc", "-1", "1.5", "1e12", "+12", "0x10", "12abc", "99999999999999999999", String(Number.MAX_SAFE_INTEGER + 1)]) {
      realClock({ ORCHESTRATOR_PRUNE_NOW: value });
    }
  });

  test("[REQ-4, REQ-8, REQ-16] TEST-808 only ORCHESTRATOR_PRUNE_NOW is read, never another clock-like variable", () => {
    realClock({ NOW: String(NOW), ORCHESTRATOR_NOW: String(NOW), PRUNE_NOW: String(NOW) });
  });
});

describe("exclusive holds", () => {
  const OTHER = "l-000000000004";
  const HOLDER_ID = "holder01";
  // The test runner is a real process with a real start time, so a record bound to it is live.
  const liveIdentity = (patch: Partial<OrchestratorIdentity>) =>
    identity({ pid: process.pid, procStart: actualStart(process.pid), ...patch });
  // No incarnation and no Claude Code session file: never live.
  const goneIdentity = (patch: Partial<OrchestratorIdentity>) => identity({ pid: null, procStart: null, ...patch });
  const holder = (s: Sandbox, live: boolean, holds: { what: string; since: number }[], patch: Partial<OrchestratorIdentity> = {}) => {
    const i = (live ? liveIdentity : goneIdentity)({ key: CHILD, sessionId: HOLDER_ID, role: "child", name: "api-child", parent: MANAGER, ...patch });
    s.identity(i);
    s.progress(progress({ key: i.key, holds, rev: 1, updatedAt: NOW }));
    return i;
  };
  // The caller of the CLI: owns MANAGER, and has no live incarnation, so its process may write.
  const caller = (s: Sandbox, holds: { what: string; since: number }[] = []) => {
    const i = goneIdentity({});
    s.identity(i); s.alias(SELF, MANAGER);
    s.progress(progress({ holds, rev: 3, updatedAt: NOW }));
    return i;
  };
  const clock = (start = NOW) => { let t = start; return () => t++; };
  const fixed = (t = NOW) => () => t;

  describe("liveHolders and takeHold", () => {
    test("liveHolders splits the other holders of a name in the product into live and gone", () => {
      const s = space();
      const self = caller(s, [{ what: "dev cloud: mine", since: NOW - 9 }]);
      holder(s, true, [{ what: "Dev Cloud: apply", since: NOW - 5 }, { what: "Dev cloud: second", since: NOW - 7 }]);
      const gone = goneIdentity({ key: OTHER, sessionId: "gone0001", role: "child", name: "old-child" });
      s.identity(gone); s.progress(progress({ key: OTHER, holds: [{ what: "dev cloud: old", since: NOW - 100 }] }));
      const elsewhere = liveIdentity({ key: "l-000000000005", sessionId: "else0001", product: PRODUCT + "-other", parent: "t-000000000099" });
      s.identity(elsewhere); s.progress(progress({ key: elsewhere.key, holds: [{ what: "dev cloud: there", since: NOW - 200 }] }));
      const unrelated = liveIdentity({ key: "l-000000000006", sessionId: "unrel001" });
      s.identity(unrelated); s.progress(progress({ key: unrelated.key, holds: [{ what: "staging: tests", since: NOW - 300 }] }));
      const r = liveHolders(s.ctx, self, "dev cloud");
      expect(r.live).toEqual([{ key: CHILD, name: "api-child", role: "child", sessionId: HOLDER_ID, what: "Dev cloud: second", since: NOW - 7 }]);
      expect(r.gone).toEqual([{ key: OTHER, name: "old-child", role: "child", sessionId: "gone0001", what: "dev cloud: old", since: NOW - 100 }]);
    });

    test("a live session of the same family holds the name though it works in another repo", () => {
      const s = space();
      const self = caller(s);
      holder(s, true, [{ what: "dev cloud: apply", since: NOW - 5 }], { product: PRODUCT + "-x" });
      const r = takeHold(s.ctx, self, "dev cloud: mine", fixed());
      expect(r).toMatchObject({ ok: false, holder: { key: CHILD, what: "dev cloud: apply" }, withdrawn: false });
      expect(liveHolders(s.ctx, self, "dev cloud").live.map(h => h.key)).toEqual([CHILD]);
    });

    test("takeHold refuses while a live session of the product holds the name, and writes nothing", () => {
      const s = space();
      const self = caller(s);
      holder(s, true, [{ what: "dev cloud: support Slack secrets, targeted apply", since: NOW - 5 }]);
      const before = readFileSync(progPath(s), "utf8");
      const r = takeHold(s.ctx, self, "Dev  Cloud: deploy", clock());
      expect(r).toEqual({ ok: false, holder: { key: CHILD, name: "api-child", role: "child", sessionId: HOLDER_ID, what: "dev cloud: support Slack secrets, targeted apply", since: NOW - 5 }, withdrawn: false });
      expect(readFileSync(progPath(s), "utf8")).toBe(before);
    });

    test("takeHold grants a name held only by a session that is gone, and names it", () => {
      const s = space();
      const self = caller(s);
      holder(s, false, [{ what: "dev cloud: old", since: NOW - 5 }]);
      const r = takeHold(s.ctx, self, "dev cloud: new", fixed());
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.gone.map(g => g.key)).toEqual([CHILD]);
      expect(readProgress(s.ctx, MANAGER).holds).toEqual([{ what: "dev cloud: new", since: NOW }]);
    });

    test("takeHold of a text the session already holds is a no-op, even while another live session holds the name", () => {
      const s = space();
      const self = caller(s, [{ what: "dev cloud: mine", since: NOW - 50 }]);
      holder(s, true, [{ what: "dev cloud: theirs", since: NOW - 5 }]);
      const before = readFileSync(progPath(s), "utf8");
      const r = takeHold(s.ctx, self, "dev cloud: mine", fixed());
      expect(r).toMatchObject({ ok: true, gone: [] });
      expect(readFileSync(progPath(s), "utf8")).toBe(before);
    });

    test("takeHold adds a second entry under a name the session holds alone", () => {
      const s = space();
      const self = caller(s, [{ what: "dev cloud: first", since: NOW - 50 }]);
      expect(takeHold(s.ctx, self, "dev cloud: second", fixed()).ok).toBe(true);
      expect(readProgress(s.ctx, MANAGER).holds.map(h => h.what)).toEqual(["dev cloud: first", "dev cloud: second"]);
    });

    test("the tie-break is since, then key: with equal since the larger key withdraws its own entry", () => {
      const s = space();
      // The caller is CHILD here, the competitor MANAGER: MANAGER sorts first.
      const self = liveIdentity({ key: CHILD, sessionId: "caller01", role: "child", name: "late-child" });
      s.identity(self); s.progress(progress({ key: CHILD }));
      s.identity(liveIdentity({ key: MANAGER, sessionId: "rival001", name: "rival" }));
      const r = takeHold(s.ctx, self, "dev cloud: mine", fixed(), {
        beforeVerify: () => s.progress(progress({ key: MANAGER, holds: [{ what: "dev cloud: theirs", since: NOW }] })),
      });
      expect(r).toEqual({ ok: false, holder: { key: MANAGER, name: "rival", role: "manager", sessionId: "rival001", what: "dev cloud: theirs", since: NOW }, withdrawn: true });
      expect(readProgress(s.ctx, CHILD).holds).toEqual([]);
    });

    test("the tie-break is since, then key: with equal since the smaller key keeps its entry", () => {
      const s = space();
      const self = liveIdentity({ key: MANAGER, sessionId: "caller01" });
      s.identity(self); s.progress(progress({ key: MANAGER }));
      s.identity(liveIdentity({ key: CHILD, sessionId: "rival001", role: "child", name: "rival" }));
      const r = takeHold(s.ctx, self, "dev cloud: mine", fixed(), {
        beforeVerify: () => s.progress(progress({ key: CHILD, holds: [{ what: "dev cloud: theirs", since: NOW }] })),
      });
      expect(r.ok).toBe(true);
      expect(readProgress(s.ctx, MANAGER).holds).toEqual([{ what: "dev cloud: mine", since: NOW, pid: self.pid ?? undefined, procStart: self.procStart }]);
    });

    test("the tie-break is since first: an earlier since wins over a smaller key", () => {
      const s = space();
      const self = liveIdentity({ key: MANAGER, sessionId: "caller01" });
      s.identity(self); s.progress(progress({ key: MANAGER }));
      s.identity(liveIdentity({ key: CHILD, sessionId: "rival001", role: "child", name: "rival" }));
      const r = takeHold(s.ctx, self, "dev cloud: mine", fixed(NOW + 1), {
        beforeVerify: () => s.progress(progress({ key: CHILD, holds: [{ what: "dev cloud: theirs", since: NOW }] })),
      });
      expect(r).toMatchObject({ ok: false, holder: { key: CHILD } });
      expect(readProgress(s.ctx, MANAGER).holds).toEqual([]);
    });

    test("a session that reads its clock before a rival publishes, and publishes after, still leaves one holder", () => {
      const s = space();
      const a = liveIdentity({ key: MANAGER, sessionId: "first001", name: "first" });
      const b = liveIdentity({ key: CHILD, sessionId: "second01", role: "child", name: "second" });
      for (const i of [a, b]) { s.identity(i); s.progress(progress({ key: i.key })); }
      let paused = false;
      // a reads its clock, then pauses before it writes; b checks, writes and verifies in that pause.
      const aClock = () => {
        if (!paused) {
          paused = true;
          try { takeHold(s.ctx, b, "dev cloud: b", () => NOW + 1, { lockWaitMs: 50 }); } catch { /* refused while a holds the name's lock */ }
        }
        return NOW;
      };
      takeHold(s.ctx, a, "dev cloud: a", aClock);
      const holders = [MANAGER, CHILD].filter(k => readProgress(s.ctx, k).holds.length > 0);
      expect(holders).toHaveLength(1);
    });

    test("a hold an earlier process of a resumed session took neither blocks others nor is renewed by a repeat", () => {
      const s = space();
      // b took the name while a was gone; a then resumed under a new process.
      const a = liveIdentity({ key: MANAGER, sessionId: "first001", name: "resumed" });
      const b = liveIdentity({ key: CHILD, sessionId: "second01", role: "child", name: "taker" });
      s.identity(a); s.identity(b);
      s.progress(progress({ key: MANAGER, holds: [{ what: "dev cloud: a", since: NOW - 100, pid: 999_999, procStart: START }] }));
      s.progress(progress({ key: CHILD, holds: [{ what: "dev cloud: b", since: NOW - 50, pid: process.pid, procStart: b.procStart }] }));
      expect(takeHold(s.ctx, a, "dev cloud: a", fixed())).toMatchObject({ ok: false, holder: { key: CHILD } });
      expect(liveHolders(s.ctx, b, "dev cloud").live).toEqual([]);
    });

    for (const [first, second] of [[MANAGER, CHILD], [CHILD, MANAGER]] as const) {
      test(`two sessions holding at the same instant leave one holder (${first} checks first)`, () => {
        const s = space();
        const a = liveIdentity({ key: first, sessionId: "first001", name: "first" });
        const b = liveIdentity({ key: second, sessionId: "second01", name: "second" });
        for (const i of [a, b]) { s.identity(i); s.progress(progress({ key: i.key })); }
        const time = clock();
        let inner: unknown = null;
        // a checks and finds nothing; b tries in that gap and waits on the name's lock, which a holds.
        const outer = takeHold(s.ctx, a, "dev cloud: a", time, {
          afterCheck: () => { try { inner = takeHold(s.ctx, b, "dev cloud: b", time, { lockWaitMs: 50 }); } catch (err) { inner = err; } },
        });
        expect(inner).toBeInstanceOf(Error);
        expect(String(inner)).toContain("another session is taking a hold on \"dev cloud\"");
        expect(outer).toMatchObject({ ok: true });
        const holders = [first, second].filter(k => readProgress(s.ctx, k).holds.length > 0);
        expect(holders).toEqual([first]);
      });
    }

    test("a lock at the earlier per-product path neither blocks a hold nor lets a taker that used it win twice", () => {
      const s = space();
      const self = liveIdentity({ key: MANAGER, sessionId: "caller01" });
      s.identity(self); s.progress(progress({ key: MANAGER }));
      const rival = liveIdentity({ key: CHILD, sessionId: "rival001", role: "child", name: "older-taker" });
      s.identity(rival); s.progress(progress({ key: CHILD }));
      // an earlier version serialised one product's takers on hold-<hash(product, name)>, held here by a live process
      const old = join(s.ctx.stateDir, "locks", `hold-${createHash("sha256").update(`${self.product}\0dev cloud`).digest("hex").slice(0, 24)}`);
      mkdirSync(old, { recursive: true });
      writeFileSync(join(old, "info.json"), JSON.stringify({ pid: process.pid, name: `hold ${CHILD}`, since: NOW }));
      // that taker writes its hold, with an earlier since, while this one is between its check and its verify
      const r = takeHold(s.ctx, self, "dev cloud: mine", fixed(NOW + 1), {
        lockWaitMs: 50,
        beforeVerify: () => s.progress(progress({ key: CHILD, holds: [{ what: "dev cloud: theirs", since: NOW, pid: process.pid, procStart: rival.procStart }] })),
      });
      expect(r).toMatchObject({ ok: false, holder: { key: CHILD }, withdrawn: true });
      expect(readProgress(s.ctx, MANAGER).holds).toEqual([]);
      // with no rival, the leftover lock does not hold anything up
      s.progress(progress({ key: CHILD }));
      expect(takeHold(s.ctx, self, "dev cloud: mine", fixed(), { lockWaitMs: 50 }).ok).toBe(true);
    });

    test("the name's lock is freed after every hold, so a later taker is answered at once", () => {
      const s = space();
      const self = caller(s);
      holder(s, true, [{ what: "dev cloud: theirs", since: NOW - 5 }]);
      expect(takeHold(s.ctx, self, "dev cloud: mine", fixed()).ok).toBe(false);
      expect(existsSync(holdLockPath(s.ctx, "dev cloud"))).toBe(false);
      expect(takeHold(s.ctx, self, "staging: x", fixed()).ok).toBe(true);
      expect(existsSync(holdLockPath(s.ctx, "staging"))).toBe(false);
    });
  });

  describe("orch-state hold", () => {
    const run = (s: Sandbox, args: string[]) => runBun(s, "scripts/orch-state.ts", args, "", { CLAUDE_CODE_SESSION_ID: SELF });

    test("hold is refused while a live session of the product holds the name", async () => {
      const s = space();
      caller(s);
      holder(s, true, [{ what: "dev cloud: support Slack secrets, targeted apply", since: NOW - 5 }]);
      const before = readFileSync(progPath(s), "utf8");
      const r = await run(s, ["hold", "dev cloud: deploy"]);
      expect(r.code).toBe(5);
      expect(r.stderr).toContain(`"dev cloud" is held by api-child (child, record ${CHILD}, session ${HOLDER_ID}) since 2026-11-08T12:39:29Z`);
      expect(r.stderr).toContain('"dev cloud: support Slack secrets, targeted apply"');
      expect(r.stderr).toMatch(/Nothing was written/);
      expect(r.stderr).toMatch(/--wait/);
      expect(JSON.parse(r.stdout)).toMatchObject({
        ok: false, key: MANAGER, sessionId: SELF,
        held: { name: "dev cloud", what: "dev cloud: support Slack secrets, targeted apply", since: NOW - 5, by: { key: CHILD, name: "api-child", role: "child", sessionId: HOLDER_ID } },
      });
      expect(readFileSync(progPath(s), "utf8")).toBe(before);
    });

    test("hold with different text after the colon is still refused", async () => {
      const s = space();
      caller(s);
      holder(s, true, [{ what: "dev cloud: abc-7 data keys, task role policy apply", since: NOW - 5 }]);
      const before = readFileSync(progPath(s), "utf8");
      const r = await run(s, ["hold", "DEV  Cloud : support AppSync applies 1 and 2"]);
      expect(r.code).toBe(5);
      expect(r.stderr).toContain("api-child");
      expect(readFileSync(progPath(s), "utf8")).toBe(before);
    });

    test("a hold of a session that is gone does not block", async () => {
      const s = space();
      caller(s);
      holder(s, false, [{ what: "dev cloud: old apply", since: NOW - 5 }]);
      const r = await run(s, ["hold", "dev cloud: deploy"]);
      expect(r.code).toBe(0);
      expect(r.stderr).toContain('orch-state: note: "dev cloud" is also held by api-child, which is gone');
      expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, key: MANAGER });
      expect(readProgress(s.ctx, MANAGER).holds.map(h => h.what)).toEqual(["dev cloud: deploy"]);
    });

    test("a hold in another product and another family does not block", async () => {
      const s = space();
      caller(s);
      holder(s, true, [{ what: "dev cloud: there", since: NOW - 5 }], { product: PRODUCT + "-other", parent: "t-000000000099" });
      const r = await run(s, ["hold", "dev cloud: here"]);
      expect(r.code).toBe(0);
      expect(r.stderr).toBe("");
      expect(readProgress(s.ctx, MANAGER).holds.map(h => h.what)).toEqual(["dev cloud: here"]);
    });

    test("holding the same text twice is idempotent, even while another live session holds the name", async () => {
      const s = space();
      caller(s, [{ what: "dev cloud: mine", since: NOW - 50 }]);
      holder(s, true, [{ what: "dev cloud: theirs", since: NOW - 5 }]);
      const r = await run(s, ["hold", "dev cloud: mine"]);
      expect(r.code).toBe(0);
      expect(readProgress(s.ctx, MANAGER).holds).toEqual([{ what: "dev cloud: mine", since: NOW - 50 }]);
    });

    test("a session may hold a second entry under a name it already holds alone", async () => {
      const s = space();
      caller(s, [{ what: "dev cloud: first", since: NOW - 50 }]);
      const r = await run(s, ["hold", "dev cloud: second"]);
      expect(r.code).toBe(0);
      expect(readProgress(s.ctx, MANAGER).holds.map(h => h.what)).toEqual(["dev cloud: first", "dev cloud: second"]);
    });

    test("[REQ-1012] hold --wait reports to the caller's pane after the holder releases", async () => {
      const s = space();
      caller(s);
      holder(s, true, [{ what: "dev cloud: theirs", since: NOW - 5 }]);
      const sim = simTab(["w1:p1"]);
      panesOf(sim.tabs[0]!.tree)[0]!.shellPid = process.pid;
      s.installHerdr({ sim });
      const started = performance.now();
      const p = spawnBun(s, "scripts/orch-state.ts", ["hold", "dev cloud: mine", "--wait", "--timeout", "10"], {
        CLAUDE_CODE_SESSION_ID: SELF, HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1",
      });
      const done = collect(p, "", 14_000);
      try {
        await until(() => readIdentity(s.ctx, MANAGER)?.herdr?.pane === "w1:p1", 4000);
        // The first place is stored before the hold attempt. Keep the rival in
        // place through that attempt; the retry is silent.
        await Bun.sleep(1500);
        expect(p.exitCode).toBeNull();
        expect(readProgress(s.ctx, MANAGER).holds).toEqual([]);
        const simLock = s.env.QA_HERDR_STATE + ".lock";
        await until(() => {
          try { mkdirSync(simLock); return true; }
          catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
        }, 3000);
        try {
          const next = s.sim(), tab = next.tabs[0]!;
          next.workspaces.push({ id: "w9", focused: false });
          tab.workspace = "w9";
          tab.id = "w9:t1";
          tab.focused = "w9:p1";
          panesOf(tab.tree)[0]!.id = "w9:p1";
          s.saveSim(next);
        } finally { rmSync(simLock, { recursive: true, force: true }); }
      } finally {
        s.progress(progress({ key: CHILD, holds: [], rev: 2, updatedAt: NOW }));
        await done;
      }
      const r = await done;
      const elapsed = performance.now() - started;
      expect(r.code).toBe(0);
      expect(elapsed).toBeGreaterThanOrEqual(4000);
      expect(elapsed).toBeLessThan(15_000);
      expect(readProgress(s.ctx, MANAGER).holds.map(h => h.what)).toEqual(["dev cloud: mine"]);
      expect(readIdentity(s.ctx, MANAGER)?.herdr).toEqual({ pane: "w9:p1", tab: "w9:t1", workspace: "w9" });
      expect(s.reports()).toHaveLength(1);
      expect(s.reports()[0]).toContain("w9:p1");
    }, 18_000);

    test("hold --wait times out with exit 5", async () => {
      const s = space();
      caller(s);
      holder(s, true, [{ what: "dev cloud: theirs", since: NOW - 5 }]);
      const before = readFileSync(progPath(s), "utf8");
      const r = await run(s, ["hold", "dev cloud: mine", "--wait", "--timeout", "1"]);
      expect(r.code).toBe(5);
      expect(r.stderr).toContain("api-child");
      expect(r.stderr).toContain("waited 1 s");
      expect(readFileSync(progPath(s), "utf8")).toBe(before);
    }, 20_000);

    test("hold rejects a bad --timeout and a --timeout without --wait", async () => {
      const s = space();
      caller(s);
      expect((await run(s, ["hold", "dev cloud: mine", "--wait", "--timeout", "soon"])).code).toBe(1);
      expect((await run(s, ["hold", "dev cloud: mine", "--timeout", "5"])).code).toBe(1);
    });

    test("release and block are unchanged", async () => {
      const s = space();
      caller(s, [{ what: "dev cloud: mine", since: NOW - 50 }]);
      holder(s, true, [{ what: "dev cloud: theirs", since: NOW - 5 }]);
      const theirs = readFileSync(progPath(s, CHILD), "utf8");
      let r = await run(s, ["release", "dev cloud: mine"]);
      expect(r.code).toBe(0);
      expect(readProgress(s.ctx, MANAGER).holds).toEqual([]);
      r = await run(s, ["release", "never held"]);
      expect(r.code).toBe(0);
      r = await run(s, ["block", "dev cloud: choose a slot"]);
      expect(r.code).toBe(0);
      expect(readProgress(s.ctx, MANAGER).blocked?.reason).toBe("dev cloud: choose a slot");
      expect(readFileSync(progPath(s, CHILD), "utf8")).toBe(theirs);
    });
  });
});

for (const file of ["progress", "tracker-ids"] as const) {
  for (const control of [false, true]) {
    test(`[REQ-911] ${file}: ${control ? "different locks lose B's write" : "the record lock preserves both writes"}`, async () => {
      const s = space();
      const afterRead = join(s.root, "a-read"), release = join(s.root, "a-release"), bStarted = join(s.root, "b-started");
      const makeSource = (writer: "A" | "B") => {
        const op = { op: "hold", what: writer };
        const lock = control ? "control-" + writer : "rec-" + MANAGER;
        return storePrelude(s) + `
          import { applyOp, parseProgress } from ${JSON.stringify(script("scripts/lib/state-core.ts"))};
          import { learn, parseTrackerIds, trackerIdsPath } from ${JSON.stringify(script("scripts/lib/tracker-ids.ts"))};
          const key = ${JSON.stringify(MANAGER)};
          const now = ${NOW + (writer === "A" ? 1 : 2)};
          const steps = ${writer === "A"
            ? `{ afterRead: () => { mark(${JSON.stringify(afterRead)}); wait(${JSON.stringify(release)}); } }`
            : "{}"};
          const op = ${JSON.stringify(op)};
          const lock = ${JSON.stringify(lock)};
          ${writer === "B" ? `mark(${JSON.stringify(bStarted)});` : ""}
          ${file === "progress" && !control ? "store.updateProgress(ctx, key, op, now, steps);" : file === "progress" ? `
            store.updateJson(ctx, 5000, {
              lock, path: store.progressPath(ctx, key), damaged: "replace",
              read: text => parseProgress(text, key),
              change: before => applyOp(before, op, now),
            }, steps);
          ` : `
            const issue = ${JSON.stringify(writer === "A" ? "DEMO-7" : "DEMO-8")};
            const uuid = ${JSON.stringify(writer === "A" ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222")};
            store.updateJson(ctx, 5000, {
              lock, path: trackerIdsPath(ctx, key), damaged: "replace",
              read: text => parseTrackerIds(text, key),
              change: before => learn(before, "linear-server", [{ key: issue, uuid, parent: null, subIssues: null }], [issue], now),
            }, steps);
          `}
        `;
      };
      const stored = () => file === "progress"
        ? readProgress(s.ctx, MANAGER).holds.map(h => h.what).sort()
        : Object.keys(readTrackerIds(s.ctx, MANAGER).servers["linear-server"] ?? {}).sort();
      const expected = file === "progress" ? ["A", "B"] : ["DEMO-7", "DEMO-8"];
      const a = spawnWriter(s, makeSource("A"));
      let b: ReturnType<typeof spawnWriter> | undefined;
      try {
        await waitForMarker(afterRead);
        b = spawnWriter(s, makeSource("B"));
        await waitForMarker(bStarted);
        if (control) {
          const done = await b.result;
          expect(done.stderr).toBe("");
          expect(done.code).toBe(0);
          expect(stored()).toEqual([expected[1]!]);
        } else {
          const early = await Promise.race([b.result, Bun.sleep(300).then(() => null)]);
          expect(early).toBeNull();
          expect(stored()).toEqual([]);
        }
        writeFileSync(release, "");
        for (const result of await Promise.all([a.result, b.result])) {
          expect(result.stderr).toBe("");
          expect(result.code).toBe(0);
        }
        expect(stored()).toEqual(control ? [expected[0]!] : expected);
        if (file === "progress") expect(readProgress(s.ctx, MANAGER).rev).toBe(control ? 1 : 2);
      } finally {
        await Promise.all([a.stop(), b?.stop()]);
      }
    }, 18_000);
  }
}

test("[REQ-912] bind waits for a concurrent ticket fill and keeps the ticket while refreshing cwd", async () => {
  const s = space();
  s.identity(identity({ ticket: null, cwd: s.root, pid: null, procStart: null }));
  s.alias(SELF, MANAGER);
  const ready = join(s.root, "fill-read"), release = join(s.root, "fill-release"), missed = join(s.root, "bind-busy");
  const cwd = join(s.root, "new-cwd");
  mkdirSync(cwd);
  const ticket = { id: "DEMO-7", url: null };
  const a = spawnWriter(s, storePrelude(s) + `
    store.fillTicket(ctx, ${JSON.stringify(MANAGER)}, ${JSON.stringify(ticket)}, ${NOW}, 5000, {
      afterRead: () => { mark(${JSON.stringify(ready)}); wait(${JSON.stringify(release)}); },
    });
  `);
  let b: ReturnType<typeof spawnWriter> | undefined;
  try {
    await waitForMarker(ready);
    b = spawnWriter(s, storePrelude(s) + `
      const bind = ${JSON.stringify(input(s, { cwd, now: NOW + 1, waitMs: 0 }))};
      try {
        store.bindSession(ctx, bind);
        throw new Error("bind did not respect a busy record lock");
      } catch (err) {
        if (!(err instanceof store.LockBusy)) throw err;
        mark(${JSON.stringify(missed)});
      }
      const result = store.bindSession(ctx, { ...bind, waitMs: 5000 });
      if (!result.ok) throw new Error(JSON.stringify(result));
    `);
    await waitForMarker(missed);
    expect(await Promise.race([b.result, Bun.sleep(300).then(() => null)])).toBeNull();
    expect(readIdentity(s.ctx, MANAGER)?.ticket).toBeNull();
    writeFileSync(release, "");
    for (const result of await Promise.all([a.result, b.result])) {
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
    }
    expect(readIdentity(s.ctx, MANAGER)).toMatchObject({ sessionId: SELF, ticket, cwd });
  } finally {
    await Promise.all([a.stop(), b?.stop()]);
  }
}, 18_000);

test("[REQ-913] a nested take throws before waiting and outer failure releases the lock", () => {
  expect([CLI_LOCK_WAIT_MS, HOOK_LOCK_WAIT_MS]).toEqual([5000, 1000]);
  const s = space(), name = "rec-" + MANAGER;
  const failure = new Error("operation failed");
  expect(() => withLock(s.ctx, name, 0, () => {
    const start = performance.now();
    expect(() => withLock(s.ctx, name, 700, () => expect.unreachable())).toThrow("nested lock " + name);
    expect(performance.now() - start).toBeLessThan(650);
    throw failure;
  })).toThrow(failure.message);
  expect(withLock(s.ctx, name, 0, () => "available")).toBe("available");
});

test("[REQ-913] JSON writer rejects missing lock ownership and does not write an unchanged value", () => {
  const s = space(), path = join(s.root, "unchanged.json"), lock = "rec-" + MANAGER;
  writeFileSync(path, '{ "present": true }\n');
  const f = { path, lock, damaged: "refuse" as const, read: (text: string | null) => JSON.parse(text!), change: (v: unknown) => v };
  expect(() => updateJsonLocked(s.ctx, f)).toThrow("lock " + lock + " is not held");
  expect(updateJson(s.ctx, 0, f)).toEqual({ present: true });
  expect(readFileSync(path, "utf8")).toBe('{ "present": true }\n');
});

for (const kind of ["progress", "tracker-ids", "refuse"] as const) {
  test(`[REQ-914] damaged ${kind} preserves its original bytes`, () => {
    const s = space();
    const path = kind === "progress" ? progPath(s) : trackerIdsPath(s.ctx, MANAGER);
    const dir = join(path, ".."), name = MANAGER + ".json";
    mkdirSync(dir, { recursive: true });
    const original = "{broken\n";
    writeFileSync(path, original);
    const f = {
      path, lock: "rec-" + MANAGER, damaged: kind === "refuse" ? "refuse" as const : "replace" as const,
      read: (text: string | null) => parseTrackerIds(text, MANAGER),
      change: () => ({ schema: 1 as const, key: MANAGER, servers: { "linear-server": {
        "DEMO-7": { uuid: "11111111-1111-4111-8111-111111111111", parent: null, at: NOW },
      } } }),
    };
    if (kind === "refuse") {
      expect(() => updateJson(s.ctx, 0, f)).toThrow(DamagedFile);
      expect(() => updateJson(s.ctx, 0, f)).toThrow("is damaged; nothing was changed");
      expect(readFileSync(path, "utf8")).toBe(original);
      expect(readdirSync(dir)).toEqual([name]);
    } else {
      if (kind === "progress") {
        updateProgress(s.ctx, MANAGER, { op: "block", reason: "Waiting" }, NOW);
        expect(readProgress(s.ctx, MANAGER)).toMatchObject({ schema: 1, rev: 1, blocked: { reason: "Waiting" } });
      } else {
        updateJson(s.ctx, 0, f);
        expect(readTrackerIds(s.ctx, MANAGER)).toEqual(f.change());
      }
      const saved = readdirSync(dir).filter(file => file.startsWith(name + ".damaged."));
      expect(saved).toEqual([expect.stringMatching(/\.damaged\.\d+$/)]);
      expect(readFileSync(join(dir, saved[0]!), "utf8")).toBe(original);
    }
  });
}

test("[REQ-914] a launch claim never overwrites a damaged identity", () => {
  const s = space(), original = "{damaged identity";
  writeFileSync(idPath(s), original);
  s.claim(claim());
  expect(bindSession(s.ctx, input(s, { claimId: MANAGER }))).toEqual({ ok: false, reason: "unbound", why: "record-exists" });
  expect(readFileSync(idPath(s), "utf8")).toBe(original);
  expect(ownedKey(s.ctx, SELF)).toBeNull();
});

test("[REQ-918] prune keeps a locked record and removes only orphan sidecars and old deliveries", async () => {
  const s = space(), now = Date.now(), day = 24 * 3_600_000;
  s.identity(identity({ updatedAt: now - 10 * day, pid: null, procStart: null, cwd: s.root }));
  const insert = (dir: string, name: string) => {
    mkdirSync(join(s.ctx.stateDir, dir), { recursive: true });
    const path = join(s.ctx.stateDir, dir, name);
    writeFileSync(path, "keep or remove");
    return path;
  };
  const orphan = CHILD + ".json", preserved = MANAGER + ".json";
  const retained = insert("tracker-ids", preserved);
  const orphanIds = insert("tracker-ids", orphan);
  const orphanDamage = insert("tracker-ids", orphan + ".damaged.1");
  const orphanProgress = insert("progress", orphan);
  const old = insert("deliveries", "old.json"), fresh = insert("deliveries", "fresh.json");
  utimesSync(old, new Date(now - day - 1000), new Date(now - day - 1000));
  utimesSync(fresh, new Date(now - day + 1000), new Date(now - day + 1000));
  const result = await whileLockHeld(s, "rec-" + MANAGER, async () => {
    expect(() => withLock(s.ctx, "rec-" + MANAGER, 0, () => expect.unreachable())).toThrow(LockBusy);
    return prune(s.ctx, { days: 7, now, live: () => false });
  });
  expect(result.records).toEqual([]);
  expect(result.sidecars).toEqual(["deliveries/old.json", "progress/" + orphan, "tracker-ids/" + orphan, "tracker-ids/" + orphan + ".damaged.1"]);
  for (const path of [retained, fresh, idPath(s)]) expect(existsSync(path)).toBe(true);
  for (const path of [orphanIds, orphanDamage, orphanProgress, old]) expect(existsSync(path)).toBe(false);
}, 15_000);

test("[REQ-928] the SessionStart bind lock wait constant is 1 s", () => {
  expect<number>(BIND_LOCK_WAIT_MS).toBe(1000);
});

test("[REQ-928] a claim derives the cwd product before even a zero-wait busy lock attempt", async () => {
  const s = space();
  const c = claim({ product: s.root });
  s.claim(c);
  const git = join(s.bin, "git");
  const marker = join(s.root, "git-read");
  rmSync(git, { force: true });
  writeFileSync(git, '#!/bin/sh\nprintf "%s" "$*" > "$QA_GIT_MARKER"\nexit 1\n');
  chmodSync(git, 0o755);
  const params = input(s, { claimId: c.key, waitMs: 0 });

  await whileLockHeld(s, "rec-" + c.key, async () => {
    const result = await collect(spawnEval(s, storePrelude(s) + `
      try {
        store.bindSession(ctx, ${JSON.stringify(params)});
        throw new Error("bind unexpectedly returned");
      } catch (error) {
        if (!(error instanceof store.LockBusy)) throw error;
      }
    `, { QA_GIT_MARKER: marker }), "");
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    expect(readFileSync(marker, "utf8")).toContain("rev-parse");
    expect(readIdentity(s.ctx, c.key)).toBeNull();
  });
}, 15_000);

test("[REQ-928] register reads product before locking and shares one wait budget with the retry", async () => {
  const s = space();
  const newKey = "s-" + SELF;
  const other = identity({ key: CHILD, sessionId: "old00001", pid: null, procStart: null });
  s.identity(other);
  const selected = join(s.root, "product-read");
  const aliasReady = join(s.root, "alias-ready");
  const firstReady = join(s.root, "register-lock-ready");
  const first = spawnWriter(s, storePrelude(s) + `
    store.withLock(ctx, ${JSON.stringify("rec-" + newKey)}, 0, () => {
      mark(${JSON.stringify(firstReady)});
      wait(${JSON.stringify(selected)});
      const releaseAt = performance.now() + 1100;
      wait(${JSON.stringify(aliasReady)});
      Bun.sleepSync(Math.max(0, releaseAt - performance.now()));
    });
  `);
  try {
    await waitForMarker(firstReady);
    await whileLockHeld(s, "rec-" + CHILD, async () => {
      const writer = spawnWriter(s, storePrelude(s) + `
        const started = performance.now();
        try {
          store.bindSession(ctx, {
            ...${JSON.stringify(input(s, { waitMs: 1800 }))},
            register: { role: "manager", name: null, ticket: null, product: () => {
              mark(${JSON.stringify(selected)});
              return ${JSON.stringify(s.root)};
            } },
          });
          throw new Error("bind unexpectedly returned");
        } catch (error) {
          if (!(error instanceof store.LockBusy)) throw error;
          console.log(performance.now() - started);
        }
      `);
      try {
        await waitForMarker(selected, 900);
        s.alias(SELF, CHILD);
        writeFileSync(aliasReady, "");
        const firstExit = await first.result;
        const result = await writer.result;
        expect(firstExit.code).toBe(0);
        expect(result.stderr).toBe("");
        expect(result.code).toBe(0);
        const elapsed = Number(result.stdout.trim());
        expect(elapsed).toBeGreaterThanOrEqual(1725);
        expect(elapsed).toBeLessThan(2400);
        expect(readIdentity(s.ctx, newKey)).toBeNull();
        expect(readIdentity(s.ctx, CHILD)?.sessionId).toBe(other.sessionId);
        expect(ownedKey(s.ctx, SELF)).toBeNull();
      } finally { await writer.stop(); }
    });
    const resumed = bindSession(s.ctx, input(s, { waitMs: 0 }));
    expect(resumed).toMatchObject({ ok: true, key: CHILD, route: "resume" });
  } finally { await first.stop(); }
}, 18_000);

for (const busy of [true, false]) {
  test(`[REQ-935] a product lookup that uses up the bind wait still tries a ${busy ? "busy" : "free"} lock once`, async () => {
    const s = space();
    const key = "s-" + SELF;
    const waitMs = 1000;
    let lookupEnded: number | undefined;
    const bind = () => bindSession(s.ctx, input(s, {
      waitMs,
      register: { role: "manager", name: null, ticket: null, product: () => {
        Bun.sleepSync(waitMs + 100);
        lookupEnded = performance.now();
        return s.root;
      } },
    }));

    if (busy) {
      await whileLockHeld(s, "rec-" + key, async () => {
        expect(bind).toThrow(LockBusy);
        const returned = performance.now();

        expect(lookupEnded).toBeDefined();
        // Allow overhead for the lock attempt, not a fresh 1 s wait.
        expect(returned - (lookupEnded ?? 0)).toBeLessThan(waitMs / 2);
        expect(readIdentity(s.ctx, key)).toBeNull();
        expect(ownedKey(s.ctx, SELF)).toBeNull();
      });
    } else {
      expect(bind()).toMatchObject({ ok: true, key, route: "new" });
      expect(lookupEnded).toBeDefined();
      expect(readIdentity(s.ctx, key)?.product).toBe(s.root);
      expect(ownedKey(s.ctx, SELF)).toBe(key);
    }
  }, 15_000);
}

for (const useLiveNow of [true, false]) {
  test(`[REQ-929] prune keeps a record that becomes live at the locked recheck via ${useLiveNow ? "liveNow" : "live"}`, () => {
    const s = space();
    const now = Date.now(), old = now - 9 * 24 * 3600_000;
    s.identity(identity({ pid: null, procStart: null, updatedAt: old }));
    s.alias(SELF, MANAGER);
    const lock = "rec-" + MANAGER;
    let sawLockedRecheck = false;
    const liveAtRecheck = () => {
      try {
        return withLock(s.ctx, lock, 0, () => false);
      } catch (err) {
        if (!(err instanceof Error) || !err.message.includes("nested lock " + lock)) throw err;
        sawLockedRecheck = true;
        return true;
      }
    };

    const result = prune(s.ctx, {
      days: 7, now, ...(useLiveNow ? { live: () => false, liveNow: liveAtRecheck } : { live: liveAtRecheck }),
    });

    expect(sawLockedRecheck).toBe(true);
    expect(result.records).toEqual([]);
    expect(result.aliases).toEqual([]);
    expect(ownedKey(s.ctx, SELF)).toBe(MANAGER);
  });
}

test("[REQ-930] an old orphan alias survives a busy record lock while an invalid-key alias ages out", async () => {
  const s = space(), now = Date.now(), old = new Date(now - 3601_000);
  const alias = (id: string) => join(s.ctx.stateDir, "by-session", id);
  s.alias("orphan01", MANAGER);
  s.alias("garbage1", "../invalid");
  for (const id of ["orphan01", "garbage1"]) utimesSync(alias(id), old, old);

  await whileLockHeld(s, "rec-" + MANAGER, async () => {
    expect(prune(s.ctx, { days: 7, now }).aliases).toEqual(["garbage1"]);
    expect(aliasKey(s.ctx, "orphan01")).toBe(MANAGER);
    expect(existsSync(alias("garbage1"))).toBe(false);
  });
  expect(prune(s.ctx, { days: 7, now }).aliases).toEqual(["orphan01"]);
  expect(existsSync(alias("orphan01"))).toBe(false);
}, 15_000);

test("[REQ-930] prune preserves sidecars and aliases once a previously deleted record exists again", () => {
  const s = space(), now = Date.now(), old = now - 9 * 24 * 3600_000;
  const records = [
    identity({ key: MANAGER, sessionId: SELF, pid: null, procStart: null, updatedAt: old }),
    identity({ key: CHILD, sessionId: "child001", pid: null, procStart: null, updatedAt: old }),
  ];
  for (const record of records) {
    s.identity(record);
    s.alias(record.sessionId, record.key);
    mkdirSync(join(s.ctx.stateDir, "tracker-ids"), { recursive: true });
    writeFileSync(trackerIdsPath(s.ctx, record.key), JSON.stringify({ schema: 1, key: record.key, servers: {} }));
  }
  const rebound: OrchestratorIdentity[] = [];

  prune(s.ctx, { days: 7, now, live: () => false, liveNow: current => {
    const other = records.find(record => record.key !== current.key && !existsSync(idPath(s, record.key)));
    if (other) {
      rebound.push(other);
      s.identity({ ...other, updatedAt: now });
      s.alias(other.sessionId, other.key);
      writeFileSync(trackerIdsPath(s.ctx, other.key), JSON.stringify({ schema: 1, key: other.key, servers: {} }));
      const aliasAge = new Date(now - 3601_000);
      utimesSync(join(s.ctx.stateDir, "by-session", other.sessionId), aliasAge, aliasAge);
    }
    return false;
  } });

  expect(rebound).toHaveLength(1);
  const restored = rebound[0]!;
  expect(ownedKey(s.ctx, restored.sessionId)).toBe(restored.key);
  expect(existsSync(trackerIdsPath(s.ctx, restored.key))).toBe(true);
});

test("[REQ-930] an old alias retargeted to a kept record survives deletion of its former record", () => {
  const s = space(), now = Date.now(), old = now - 9 * 24 * 3600_000;
  s.identity(identity({ pid: null, procStart: null, updatedAt: old }));
  s.identity(identity({ key: CHILD, sessionId: "child001", pid: null, procStart: null, updatedAt: now }));
  const path = join(s.ctx.stateDir, "by-session", SELF);
  const date = new Date(old);
  s.alias(SELF, MANAGER);
  utimesSync(path, date, date);

  const result = prune(s.ctx, {
    days: 7, now, live: () => false,
    liveNow: () => {
      s.alias(SELF, CHILD);
      utimesSync(path, date, date);
      return false;
    },
  });

  expect(result.records).toEqual([MANAGER]);
  expect(result.aliases).toEqual([]);
  expect(aliasKey(s.ctx, SELF)).toBe(CHILD);
});

test("[REQ-931] a dry prune reports aliases and tracker IDs beside a record it would delete", () => {
  const s = space(), now = Date.now(), old = now - 9 * 24 * 3600_000;
  s.identity(identity({ pid: null, procStart: null, updatedAt: old }));
  s.alias(SELF, MANAGER);
  mkdirSync(join(s.ctx.stateDir, "tracker-ids"), { recursive: true });
  writeFileSync(trackerIdsPath(s.ctx, MANAGER), JSON.stringify({ schema: 1, key: MANAGER, servers: {} }));
  const before = stateListing(s.ctx.stateDir);

  const result = prune(s.ctx, { days: 7, now, live: () => false, dryRun: true });

  expect(result.records).toEqual([MANAGER]);
  expect(result.aliases).toEqual([SELF]);
  expect(result.sidecars).toEqual([`tracker-ids/${MANAGER}.json`]);
  expect(stateListing(s.ctx.stateDir)).toEqual(before);
});

const previousPlace = {
  herdr: { pane: "w1:p1", tab: "w1:t1", workspace: "w1" },
  mux: { kind: "herdr", nesting: null },
} as const;
const movedPlace = { ...previousPlace, herdr: { pane: "w9:p7", tab: "w9:t3", workspace: "w9" } };

test("[REQ-1005] keep preserves both stored fields, while a new claim has no place yet", () => {
  const s = space();
  const i = ownIdentity(s);
  s.identity({ ...i, ...previousPlace });
  const patch = { herdr: "keep", mux: "keep" } as const;
  bindSession(s.ctx, input(s, { ...patch, self: { pid: i.pid!, procStart: i.procStart } }));
  expect(readIdentity(s.ctx, MANAGER)).toMatchObject(previousPlace);
  s.claim(claim({ key: CHILD, parent: MANAGER, role: "child", product: s.root }));
  bindSession(s.ctx, input(s, { ...patch, sessionId: "fresh001", claimId: CHILD }));
  expect(readIdentity(s.ctx, CHILD)).toMatchObject({ herdr: null, mux: null });
});

test("[REQ-1005] a record move succeeds under a held pane registry lock and is false when unchanged or missing", () => {
  const s = space();
  s.identity(identity({ ...previousPlace }));
  const move = { key: MANAGER, to: movedPlace, now: NOW + 1, waitMs: 0 };
  expect(withLock(s.ctx, "panes-" + MANAGER, 0, () => moveRecord(s.ctx, move))).toBe(true);
  expect(readIdentity(s.ctx, MANAGER)).toMatchObject(movedPlace);
  expect(moveRecord(s.ctx, move)).toBe(false);
  expect(moveRecord(s.ctx, { ...move, key: CHILD })).toBe(false);
});

test("[REQ-1005] a registry move needs both the claim and the matching terminal witness", () => {
  const s = space(), dir = join(s.ctx.stateDir, "panes"), path = join(dir, MANAGER + ".json");
  mkdirSync(dir, { recursive: true });
  const base = { name: "child", dir: s.root, openedAt: NOW, line: "launch child", promptedAt: null };
  const child = { ...base, pane: "w1:p2", terminal: "term-child", claim: CHILD };
  const peer = { ...base, pane: "w1:p3", terminal: "term-peer", claim: "l-external0000", name: "peer" };
  const registry = { schema: 1, manager: MANAGER, mux: "herdr", main: "w1:p1", mainTerminal: "term-main", children: [child, peer], ended: [] };
  writeFileSync(path, JSON.stringify(registry));
  const move = { parent: MANAGER, key: CHILD, witness: peer.terminal, pane: "w9:p4", now: NOW, waitMs: 0 };
  expect(moveRegistryEntry(s.ctx, move)).toBe(false);
  expect(readFileSync(path, "utf8")).toBe(JSON.stringify(registry));
  expect(moveRegistryEntry(s.ctx, { ...move, witness: child.terminal })).toBe(true);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ ...registry, children: [{ ...child, pane: move.pane }, peer] });
});

test("[REQ-1006] a newer cache root remains after an older root arrives", () => {
  const s = space();
  const cache = join(s.ctx.claudeConfigDir, "plugins", "cache", "market", "orchestrator");
  const old = join(cache, "9.9.4"), next = join(cache, "9.10.0");
  for (const root of [old, next]) mkdirSync(root, { recursive: true });
  expect(notePluginRoot(s.ctx, { root: next, version: "9.10.0", waitMs: 0 })).toBe(true);
  expect(notePluginRoot(s.ctx, { root: old, version: "9.9.4", waitMs: 0 })).toBe(false);
  expect(notePluginRoot(s.ctx, { root: s.root, version: "10.0.0", waitMs: 0 })).toBe(false);
  expect(JSON.parse(readFileSync(pluginRootPath(s.ctx), "utf8"))).toEqual({ schema: 1, root: next, version: "9.10.0" });
});

test("[REQ-1005] a move competing with a ticket fill keeps both changes", async () => {
  const s = space(), ready = join(s.root, "ticket-read"), release = join(s.root, "release-fill");
  const ticket = { id: "DEMO-7", url: null };
  s.identity(identity({ ticket: null, ...previousPlace }));
  const writer = spawnWriter(s, storePrelude(s) + `
    store.fillTicket(ctx, ${JSON.stringify(MANAGER)}, ${JSON.stringify(ticket)}, ${NOW}, 5_000, {
      afterRead: () => { mark(${JSON.stringify(ready)}); wait(${JSON.stringify(release)}); },
    });
  `);
  const move = { key: MANAGER, to: movedPlace, now: NOW + 1, waitMs: 0 };
  try {
    await waitForMarker(ready);
    expect(() => moveRecord(s.ctx, move)).toThrow(LockBusy);
    expect(readIdentity(s.ctx, MANAGER)).toMatchObject({ ...previousPlace, ticket: null });
  } finally {
    writeFileSync(release, "");
    expect((await writer.result).code).toBe(0);
  }
  expect(moveRecord(s.ctx, move)).toBe(true);
  expect(readIdentity(s.ctx, MANAGER)).toMatchObject({ ...movedPlace, ticket });
});

test("[REQ-1006] the plugin-root note honors a busy lock, and can be written after release", async () => {
  const s = space();
  const root = join(s.ctx.claudeConfigDir, "plugins", "cache", "market", "orchestrator", "9.10.0");
  mkdirSync(root, { recursive: true });
  const next = { root, version: "9.10.0", waitMs: 0 };
  await whileLockHeld(s, "plugin-root", async () => {
    expect(() => notePluginRoot(s.ctx, next)).toThrow(LockBusy);
    expect(existsSync(pluginRootPath(s.ctx))).toBe(false);
  });
  expect(notePluginRoot(s.ctx, next)).toBe(true);
});

test("[REQ-1011] prune removes orphan notes and expired orphan text, not recent or owned text", () => {
  const s = space(), now = Date.now(), day = 86_400_000;
  ownIdentity(s);
  const dir = join(s.ctx.stateDir, "briefs");
  mkdirSync(dir, { recursive: true });
  const recent = "l-000000007777", old = "l-000000008888";
  const note = (key: string) => join(dir, key + ".json");
  const text = (key: string) => join(dir, key + ".md");
  for (const key of [MANAGER, old, recent]) {
    writeFileSync(note(key), JSON.stringify({ schema: 1, key, session: SELF, at: now }));
    writeFileSync(text(key), "saved launch text");
  }
  for (const key of [MANAGER, old]) utimesSync(text(key), new Date(now - day - 1000), new Date(now - day - 1000));
  prune(s.ctx, { days: 7, now });
  expect(existsSync(note(MANAGER))).toBe(true);
  expect(existsSync(note(old))).toBe(false);
  expect(existsSync(note(recent))).toBe(false);
  expect(existsSync(text(MANAGER))).toBe(true);
  expect(existsSync(text(old))).toBe(false);
  expect(existsSync(text(recent))).toBe(true);
});

test("[REQ-1005] a busy identity lock does not prevent registry repair, and the next move repairs the identity", async () => {
  const s = space(), dir = join(s.ctx.stateDir, "panes"), path = join(dir, MANAGER + ".json");
  const entry = { pane: "w1:p2", terminal: "term-a", claim: CHILD, name: "child", dir: s.root, openedAt: NOW, line: "launch" };
  const oldPlace = { ...previousPlace, herdr: { ...previousPlace.herdr, pane: entry.pane } };
  s.identity(identity({ key: CHILD, role: "child", parent: MANAGER, ...oldPlace }));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, JSON.stringify({ schema: 1, mux: "herdr", manager: MANAGER, main: "w1:p1", mainTerminal: "term-main", children: [entry], ended: [] }));
  const newPlace = { ok: true, mux: "herdr", pane: "w9:p7", terminal: entry.terminal, tab: "w9:t3", workspace: "w9", via: "process", nesting: null, forced: false } as const;
  const warnings: string[] = [];
  await whileLockHeld(s, "rec-" + CHILD, async () => {
    followMove(s.ctx, CHILD, newPlace, msg => warnings.push(msg));
    expect(readIdentity(s.ctx, CHILD)?.herdr).toEqual(oldPlace.herdr);
    expect(JSON.parse(readFileSync(path, "utf8")).children).toEqual([{ ...entry, pane: newPlace.pane }]);
    expect(warnings).toEqual([expect.stringContaining("the new place is not in this session's record yet:")]);
  });
  followMove(s.ctx, CHILD, newPlace, msg => warnings.push(msg));
  expect(readIdentity(s.ctx, CHILD)?.herdr).toEqual(movedPlace.herdr);
  expect(warnings).toHaveLength(1);
}, 15_000);

test("[REQ-1005] a variable-only forced place never overwrites recorded placement", () => {
  const base = { ok: true, mux: "tmux", pane: "%8", window: "@4", session: "$7", forced: true, nesting: null } as const;
  expect(recordedPlace({ ...base, via: "variable" })).toBe("keep");
  expect(recordedPlace({ ...base, via: "process" })).toMatchObject({ herdr: null, mux: expect.any(Object) });
});

test("[REQ-1011] an existing PID with no readable start time counts as live", () => {
  const s = space(), start = actualStart(process.pid);
  const i = identity({ pid: process.pid, procStart: start });
  expect(identityLive(s.ctx, i)).toBe(true);
  expect(identityLive(s.ctx, { ...i, procStart: start + " different" })).toBe(false);
  expect(identityLive(s.ctx, i, null, Date.now() - 1)).toBe(true);
});

test("[REQ-1011] a stalled ps call respects both the default cap and an earlier absolute deadline", async () => {
  const s = space(), validStart = actualStart(process.pid);
  rmSync(join(s.bin, "ps"));
  writeFileSync(join(s.bin, "ps"), '#!/bin/sh\nexec sleep 8\n', { mode: 0o755 });
  const i = identity({ pid: process.pid, procStart: validStart });
  s.identity(i);
  s.alias(SELF, MANAGER);
  const child = spawnEval(s, storePrelude(s) + `
    const identity = store.readIdentity(ctx, ${JSON.stringify(MANAGER)});
    const observe = (fn) => {
      const start = performance.now();
      const value = fn();
      return { value, elapsed: performance.now() - start };
    };
    const slow = observe(() => store.processStarts([identity.pid]).size);
    const short = observe(() => store.processStarts([identity.pid], Date.now() + 50).size);
    const live = observe(() => store.identityLive(ctx, identity, null, Date.now() + 50));
    const own = observe(() => store.ownPid(ctx.claudeConfigDir, Date.now() + 50));
    const writable = observe(() => store.writableKey(ctx, identity.sessionId, null, Date.now() + 50));
    console.log(JSON.stringify({ slow, short, live, own, writable }));
  `);
  const result = await collect(child, "", 4500);
  expect(result.code).toBe(0);
  const { slow, short, live, own, writable } = JSON.parse(result.stdout);
  expect(slow.value).toBe(0);
  expect(slow.elapsed).toBeLessThan(1500);
  expect(short.value).toBe(0);
  expect(live.value).toBe(true);
  expect(own.value).toBeNull();
  expect(writable.value.ok).toBe(false);
  for (const { elapsed } of [short, live, own, writable]) expect(elapsed).toBeLessThan(500);
}, 6500);

test("[REQ-1011] product lookup falls back to cwd when Git exceeds either deadline", async () => {
  const s = space();
  const project = join(s.root, "repository"), sub = join(project, "source");
  mkdirSync(join(project, ".git"), { recursive: true });
  mkdirSync(sub);
  const git = join(s.bin, "git");
  rmSync(git, { force: true });
  writeFileSync(git, [
    "#!/bin/sh",
    'if [ -n "$QA_SLOW_GIT" ]; then exec sleep 8; fi',
    'printf "%s\\n" "$QA_COMMON_DIR"',
  ].join("\n"), { mode: 0o755 });
  const command = (budget: number | null) => `
    import { productOf } from ${JSON.stringify(script("scripts/lib/record-store.ts"))};
    const started = performance.now();
    const result = productOf(${JSON.stringify(sub)}, ${budget === null ? "undefined" : "Date.now() + " + budget});
    console.log(JSON.stringify({ result, elapsed: performance.now() - started }));
  `;
  const env = { QA_COMMON_DIR: join(project, ".git") };
  const control = await collect(spawnEval(s, command(null), env), "", 2800);
  expect(control.code).toBe(0);
  expect(JSON.parse(control.stdout).result).toBe(project);
  for (const [budget, cap] of [[null, 1500], [50, 500]] as const) {
    const child = await collect(spawnEval(s, command(budget), { ...env, QA_SLOW_GIT: "1" }), "", 2800);
    expect(child.code).toBe(0);
    const observed = JSON.parse(child.stdout);
    expect(observed.result).toBe(sub);
    expect(observed.elapsed).toBeLessThan(cap);
  }
}, 6500);

test("[REQ-1103] rewriting and deleting a progress file leaves every notes list intact", () => {
  const s = space();
  s.identity(identity());
  s.progress(progress({ tasks: taskRows() }));
  const path = notesPath(s.ctx, MANAGER);
  expect(path).toBe(join(s.ctx.stateDir, "notes", MANAGER + ".json"));
  const originalProgress = readFileSync(progPath(s));
  const ask = { op: "ask-open", text: "Which region?", where: "api-manager" } as const;
  const move = { at: NOW + 1, step: "Draft", from: "next", to: "done" };
  const filed = { job: "Publish", ticket: "DEMO-8", url: "https://example.test/DEMO-8" };
  updateNotes(s.ctx, MANAGER, ask, NOW, 0);
  updateNotes(s.ctx, MANAGER, { op: "moves", moves: [move] }, NOW + 1, 0);
  updateNotes(s.ctx, MANAGER, { op: "filed", ...filed }, NOW + 2, 0);
  expect(readFileSync(progPath(s))).toEqual(originalProgress);
  const bytes = readFileSync(path);
  const assertNotes = () => {
    expect(readRecord(s.ctx, MANAGER)).toMatchObject({
      asks: [{ id: "a1", text: ask.text, where: ask.where, closedAt: null }],
      moves: [move], filed: [{ ...filed, at: NOW + 2 }], notesUnreadable: false,
    });
    expect(readFileSync(path)).toEqual(bytes);
  };
  s.progress(progress({ tasks: [], rev: 2 }));
  assertNotes();
  rmSync(progPath(s));
  assertNotes();
});

test("[REQ-1210] merged records distinguish damaged and unreadable progress from missing and valid files", () => {
  const s = space();
  const owner = identity();
  const path = progressPath(s.ctx, owner.key);
  const tasks = taskRows();
  s.identity(owner);

  expect(existsSync(path)).toBe(false);
  expect(readRecord(s.ctx, owner.key)).toMatchObject({ key: owner.key, progressUnreadable: false });

  s.progress(progress({ key: owner.key, tasks }));
  expect(readRecord(s.ctx, owner.key)).toMatchObject({ key: owner.key, tasks, progressUnreadable: false });

  writeFileSync(path + ".tmp", "{");
  renameSync(path + ".tmp", path);
  expect(readRecord(s.ctx, owner.key)).toMatchObject({ key: owner.key, progressUnreadable: true });

  // A directory in place of the file makes the read fail even under a privileged runner.
  renameSync(path, path + ".bad");
  mkdirSync(path);
  expect(() => readFileSync(path, "utf8")).toThrow();
  expect(readRecord(s.ctx, owner.key)).toMatchObject({ key: owner.key, progressUnreadable: true });
});

test("[REQ-1105] damaged notes are preserved even when the new task table is saved", () => {
  const s = space();
  s.identity(identity());
  const path = notesPath(s.ctx, MANAGER);
  const op = { op: "ask-open", text: "Where?", where: "api-manager" } as const;
  updateNotes(s.ctx, MANAGER, op, NOW, 0);
  expect(readRecord(s.ctx, MANAGER)?.asks[0]?.text).toBe(op.text);

  const damaged = Buffer.from("{damaged\r\n");
  writeFileSync(path, damaged);
  expect(() => updateNotes(s.ctx, MANAGER, op, NOW + 1, 0)).toThrow(DamagedFile);
  expect(readRecord(s.ctx, MANAGER)).toMatchObject({ asks: [], moves: [], filed: [], notesUnreadable: true });
  s.progress(progress({ tasks: taskRows() }));
  const tasks = taskRows().map(t => ({ ...t, state: "waiting" }));
  const result = updateTasks(s.ctx, MANAGER, tasks, NOW + 2, 0);
  expect(result.progress.tasks).toEqual(tasks);
  expect(result.notesError).toEqual(expect.any(String));
  expect(readProgress(s.ctx, MANAGER).tasks).toEqual(tasks);
  expect(readFileSync(path)).toEqual(damaged);
});

test("[REQ-1226] the emitted sh repair preserves an earlier notes copy", () => {
  const s = space();
  const ctx = { ...s.ctx, stateDir: join(s.root, "team's state") };
  const sessions = join(ctx.stateDir, "sessions");
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, MANAGER + ".json"), JSON.stringify(identity({ ticket: null })));
  const ask = { op: "ask-open", text: "Which region?", where: "api-manager" } as const;
  const path = notesPath(ctx, MANAGER);
  const dir = join(path, "..");
  mkdirSync(dir, { recursive: true });

  const damage = (bytes: Buffer) => {
    writeFileSync(path + ".tmp", bytes);
    renameSync(path + ".tmp", path);
  };
  const run = () => updateNotes(ctx, MANAGER, ask, NOW, 0);

  const first = Buffer.from("{first damaged copy\r\n");
  damage(first);
  let reason: unknown;
  try { run(); } catch (error) { reason = error; }
  if (!(reason instanceof DamagedFile)) throw new Error("Expected DamagedFile", { cause: reason });
  expect(readFileSync(path)).toEqual(first);

  const line = reason.message.match(/\bmv[ \t]+[^\r\n]+/)?.[0];
  if (!line) throw new Error("No shell repair in: " + reason.message);
  const sh = () => Bun.spawnSync(["sh", "-c", line], {
    cwd: s.root, env: { ...s.env, PATH: process.env.PATH ?? s.bin },
  });
  const moved = sh();
  expect(moved.exitCode, moved.stderr.toString()).toBe(0);
  expect(existsSync(path)).toBe(false);
  const saved = readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(dir, entry.name))
    .filter(file => readFileSync(file).equals(first));
  expect(saved).toHaveLength(1);

  const second = Buffer.from("{second damaged copy\n");
  damage(second);
  sh();
  expect(readFileSync(saved[0]!)).toEqual(first);
  // A collision can leave the source in place or save it under a fresh name.
  expect(readdirSync(dir, { withFileTypes: true }).some(entry =>
    entry.isFile() && readFileSync(join(dir, entry.name)).equals(second))).toBe(true);

  rmSync(path, { force: true });
  expect(run()).toMatchObject({ asks: [{ id: "a1", text: ask.text, closedAt: null }] });
});

test("[REQ-1106] notes refuse a busy record lock and allow the same write after it is released", async () => {
  const s = space();
  s.identity(identity());
  const op = { op: "ask-open", text: "Where?", where: "api-manager" } as const;
  const path = notesPath(s.ctx, MANAGER);
  await whileLockHeld(s, "rec-" + MANAGER, async () => {
    expect(() => updateNotes(s.ctx, MANAGER, op, NOW, 0)).toThrow(LockBusy);
    expect(existsSync(path)).toBe(false);
  });
  expect(updateNotes(s.ctx, MANAGER, op, NOW, 0).asks).toMatchObject([{ id: "a1", text: op.text }]);
  expect(readRecord(s.ctx, MANAGER)?.asks).toMatchObject([{ id: "a1", text: op.text }]);
}, 25_000);

test("[REQ-1106] two processes opening different asks leave two tags and neither write is lost", async () => {
  const s = space();
  s.identity(identity());
  const start = join(s.root, "start-notes");
  const workers = ["Which plan?", "Which region?"].map((question, index) => {
    const ready = join(s.root, "notes-ready-" + index);
    const source = storePrelude(s) + `
      mark(${JSON.stringify(ready)});
      wait(${JSON.stringify(start)});
      const notes = store.updateNotes(ctx, ${JSON.stringify(MANAGER)},
        {op: "ask-open", text: ${JSON.stringify(question)}, where: "api-manager"}, ${NOW + index}, 5000);
      console.log(JSON.stringify(notes.asks.find(a => a.text === ${JSON.stringify(question)})));
    `;
    return { ready, ...spawnWriter(s, source) };
  });
  try {
    await Promise.all(workers.map(w => waitForMarker(w.ready, 8_000)));
    writeFileSync(start, "");
    const results = await Promise.all(workers.map(w => w.result));
    expect(results.map(r => r.code)).toEqual([0, 0]);
    const returned = results.map(r => JSON.parse(r.stdout)).sort((a, b) => a.id.localeCompare(b.id));
    const stored = readRecord(s.ctx, MANAGER)?.asks;
    expect(stored).toHaveLength(2);
    expect([...stored!].sort((a, b) => a.id.localeCompare(b.id))).toEqual(returned);
    expect(returned.map(a => a.id)).toEqual(["a1", "a2"]);
    expect(returned.map(a => a.text).sort()).toEqual(["Which plan?", "Which region?"]);
  } finally {
    await Promise.all(workers.map(w => w.stop()));
  }
}, 28_000);

test("[REQ-1106] an already locked notes update succeeds under the caller's record lock", () => {
  const s = space();
  s.identity(identity());
  const op = { op: "ask-open", text: "When?", where: "api-manager" } as const;
  const result = withLock(s.ctx, "rec-" + MANAGER, 0, () => updateNotesLocked(s.ctx, MANAGER, op, NOW));
  expect(result.asks).toMatchObject([{ text: op.text, id: "a1" }]);
  expect(readRecord(s.ctx, MANAGER)?.asks).toEqual(result.asks);
});

test("[REQ-1105] a filesystem obstruction loses history but does not roll back the task table", () => {
  const s = space();
  s.identity(identity());
  const old = [{ n: 1, step: "Draft", who: "manager", state: "next" }];
  const next = [{ ...old[0]!, state: "done" }];
  const obstruction = join(s.ctx.stateDir, "notes");
  writeFileSync(obstruction, "not a directory");
  s.progress(progress({ tasks: old }));
  const result = updateTasks(s.ctx, MANAGER, next, NOW, 0);
  expect(result.notesError).toEqual(expect.any(String));
  expect(readProgress(s.ctx, MANAGER).tasks).toEqual(next);
  expect(readFileSync(obstruction, "utf8")).toBe("not a directory");

  rmSync(obstruction);
  const resumed = updateTasks(s.ctx, MANAGER, old, NOW + 1, 0);
  expect(resumed.notesError).toBeNull();
  expect(readRecord(s.ctx, MANAGER)).toMatchObject({
    tasks: old, moves: [{ at: NOW + 1, step: "Draft", from: "done", to: "next" }],
  });
});

test("[REQ-1113] every notes operation records the identity's name, product and parent", () => {
  const s = space();
  const i = ownIdentity(s);
  const expected = { name: i.name, product: i.product, parent: i.parent };
  const read = () => JSON.parse(readFileSync(notesPath(s.ctx, MANAGER), "utf8"));
  for (const op of [
    { op: "ask-open", text: "Which region?", where: i.name! },
    { op: "ask-close", id: "a1", answer: "EU" },
    { op: "moves", moves: [{ at: NOW, step: "Verify", from: "next", to: "done" }] },
    { op: "filed", job: "Deploy", ticket: "DEMO-3", url: null },
  ] as const) {
    // Start each write with a file from before owner information was stored.
    const path = notesPath(s.ctx, MANAGER);
    if (existsSync(path)) {
      const notes = read();
      delete notes.owner;
      writeFileSync(path + ".tmp", JSON.stringify(notes));
      renameSync(path + ".tmp", path);
    }
    updateNotes(s.ctx, MANAGER, op.op === "moves" ? { ...op, moves: [...op.moves] } : op, NOW, 0);
    expect(read().owner).toEqual(expected);
  }
  expect(read()).toMatchObject({
    nextAsk: 2, asks: [{ id: "a1", answer: "EU" }],
    moves: [{ step: "Verify" }], filed: [{ ticket: "DEMO-3" }],
  });
});

test("[REQ-1116] prune keeps every notes, board and progress file when sessions cannot be listed", async () => {
  const s = space(), sessions = join(s.ctx.stateDir, "sessions");
  const keys = [MANAGER, CHILD];
  const paths = keys.flatMap(key => [
    notesPath(s.ctx, key), progPath(s, key), join(s.ctx.stateDir, "boards", key + ".json"),
  ]);
  mkdirSync(join(s.ctx.stateDir, "boards"), { recursive: true });
  mkdirSync(join(s.ctx.stateDir, "notes"), { recursive: true });
  for (const key of keys) {
    const at = NOW - 10 * 86_400_000;
    writeFileSync(notesPath(s.ctx, key), JSON.stringify({
      schema: 1, key, rev: 0, updatedAt: at, owner: null, nextAsk: 1, asks: [], moves: [], filed: [],
    }));
    s.progress(progress({ key, updatedAt: at }));
    writeFileSync(join(s.ctx.stateDir, "boards", key + ".json"), JSON.stringify({
      schema: 1, key, mux: "herdr", pane: "w1:p2", witness: "term_2",
      token: "0123456789abcdef", version: "1.0.0", watcher: null, openedAt: at,
    }));
  }
  const saved = paths.map(path => readFileSync(path));
  const run = () => prune(s.ctx, { days: 7, now: NOW, live: () => false });
  renameSync(sessions, sessions + "-saved");
  writeFileSync(sessions, "Not a directory");
  const unknown = await runBun(s, "scripts/orch-state.ts", ["prune"]);
  expect(paths.map(path => readFileSync(path))).toEqual(saved);
  expect(unknown.stdout + unknown.stderr).toContain("sessions");

  rmSync(sessions);
  renameSync(sessions + "-saved", sessions);
  run();
  expect(paths.filter(path => existsSync(path))).toEqual([]);
});

for (const failure of ["cannot read", "cannot parse"] as const) {
  test(`[REQ-1116, REQ-1175] prune reports a kept identity it ${failure} and removes notes for a missing identity`, () => {
    const s = space();
    s.identity(identity({ pid: null, procStart: null }));
    const path = idPath(s);
    const damaged = "{invalid identity";
    if (failure === "cannot parse") {
      writeFileSync(path + ".tmp", damaged);
      renameSync(path + ".tmp", path);
    } else {
      // A symlink loop denies reads even when the test runner is root.
      rmSync(path);
      symlinkSync(path, path);
      expect(() => readFileSync(path)).toThrow(/ELOOP/);
    }

    const kept = notesPath(s.ctx, MANAGER), orphan = notesPath(s.ctx, CHILD);
    mkdirSync(join(s.ctx.stateDir, "notes"), { recursive: true });
    for (const [key, file] of [[MANAGER, kept], [CHILD, orphan]] as const) {
      writeFileSync(file, JSON.stringify({
        schema: 1, key, rev: 0, updatedAt: NOW, owner: null, nextAsk: 1, asks: [], moves: [], filed: [],
      }));
    }
    const bytes = readFileSync(kept);

    const reports: { key: string; identity: OrchestratorIdentity | null }[] = [];
    const result = prune(s.ctx, {
      days: 7, now: NOW, live: () => false,
      kept: ({ key, identity }) => reports.push({ key, identity }),
    });
    expect(reports).toEqual([{ key: MANAGER, identity: null }]);
    expect(result.records).not.toContain(MANAGER);
    expect(readFileSync(kept)).toEqual(bytes);
    if (failure === "cannot parse") expect(readFileSync(path, "utf8")).toBe(damaged);
    else expect(() => readFileSync(path)).toThrow(/ELOOP/);
    expect(existsSync(orphan)).toBe(false);
  });
}

test("[REQ-1240] prune keeps the sidecars of a repaired record but clears those without a copy", () => {
  const s = space();
  const original = idPath(s);
  const damaged = Buffer.from("{damaged identity\r\n");
  writeFileSync(original + ".tmp", damaged);
  renameSync(original + ".tmp", original);

  const sidecars = (key: string) => {
    const dir = s.ctx.stateDir;
    return [
      [progressPath(s.ctx, key), progress({ key })],
      [notesPath(s.ctx, key), {
        schema: 1, key, rev: 0, updatedAt: NOW, owner: null, nextAsk: 1, asks: [], moves: [], filed: [],
      }],
      [trackerIdsPath(s.ctx, key), { schema: 1, key, servers: {} }],
      [join(dir, "boards", key + ".json"), {
        schema: 1, key, mux: "herdr", pane: "w1:p1", witness: "term_1",
        token: "0123456789abcdef", version: "1.0.0", watcher: null, openedAt: NOW,
      }],
      [join(dir, "panes", key + ".json"), {
        schema: 1, manager: key, mux: "herdr", main: "w1:p1", mainTerminal: "term_1", children: [], ended: [],
      }],
    ] as const;
  };
  const seed = (key: string) => sidecars(key).map(([path, value]) => {
    mkdirSync(join(path, ".."), { recursive: true });
    const bytes = Buffer.from(JSON.stringify(value));
    writeFileSync(path, bytes);
    return { path, bytes };
  });
  const protectedFiles = seed(MANAGER);
  const pruneReports = () => {
    const reports: { key: string; why: string }[] = [];
    prune(s.ctx, {
      days: 7, now: NOW + 8 * 24 * 3600_000, live: () => false,
      kept: ({ key }, why) => reports.push({ key, why }),
    });
    return reports;
  };
  const damagedReports = pruneReports();
  expect(damagedReports.map(({ key }) => key)).toEqual([MANAGER]);
  const repair = repairCommand(damagedReports[0]!.why);
  const moved = Bun.spawnSync(["sh", "-c", repair], {
    cwd: s.root, env: { ...s.env, PATH: [s.bin, process.env.PATH].filter(Boolean).join(":") },
  });
  expect(moved.exitCode, moved.stderr.toString()).toBe(0);
  expect(existsSync(original)).toBe(false);

  const sessions = join(original, "..");
  const copies = readdirSync(sessions, { withFileTypes: true })
    .filter(entry => entry.isFile() && readFileSync(join(sessions, entry.name)).equals(damaged))
    .map(entry => entry.name);
  expect(copies).toHaveLength(1);
  const copy = copies[0]!;
  const controlFiles = seed(CHILD);
  expect(existsSync(idPath(s, CHILD))).toBe(false);

  const reports = pruneReports();

  expect(reports.map(({ key }) => key)).toEqual([MANAGER]);
  expect(reports[0]!.why).toContain(copy);
  expect(readFileSync(join(sessions, copy))).toEqual(damaged);
  for (const { path, bytes } of protectedFiles) expect(readFileSync(path)).toEqual(bytes);
  for (const { path } of controlFiles) expect(existsSync(path)).toBe(false);
});
for (const dir of ["launch-settings", "deliveries"] as const) {
  test("[REQ-1404] prune removes a 25-hour " + dir + " file and keeps a 23-hour one", () => {
    const s = space(), now = Date.now(), hour = 3_600_000;
    const folder = join(s.ctx.stateDir, dir);
    mkdirSync(folder);
    const old = join(folder, "l-000000000101.json"), fresh = join(folder, "l-000000000102.json");
    const bytesAt = (age: number) => dir === "launch-settings"
      ? JSON.stringify({ permissions: { allow: [] } })
      : JSON.stringify({ schema: 1, pane: "%42", pid: 99, phase: "ended", typed: true, outcome: "sent", at: now - age * hour });
    for (const [file, age] of [[old, 25], [fresh, 23]] as const) {
      writeFileSync(file, bytesAt(age));
      const date = new Date(now - age * hour);
      utimesSync(file, date, date);
    }

    prune(s.ctx, { days: 7, now });
    expect(existsSync(old)).toBe(false);
    expect(readFileSync(fresh, "utf8")).toBe(bytesAt(23));
  });
}
