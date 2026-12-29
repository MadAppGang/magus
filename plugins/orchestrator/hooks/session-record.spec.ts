import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, renameSync, readFileSync, readdirSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { sandbox, runBun, spawnBun, collect, ancestor, pluginRoot, type Sandbox } from "../scripts/lib/process-testdata";
import { readIdentity, readRecord, ownedKey } from "../scripts/lib/record-store";
import { CLEANUP_INTERVAL_MS, cleanupArgv, cleanupStampPath, maybeSpawnCleanup } from "../scripts/lib/cleanup-spawn";
import { cleanupLockPath } from "../scripts/lib/cleanup";
import { whileLockHeld } from "../scripts/lib/lock-process-testdata";
import { identity, progress, claim, taskRows, SELF, MANAGER, CHILD } from "../tests/testdata";

import { panesOf, simTab } from "../scripts/lib/testdata/herdr-sim";

const spaces: Sandbox[] = [];
const space = () => { const s = sandbox(); spaces.push(s); return s; };
afterEach(() => { for (const s of spaces.splice(0)) s.cleanup(); });
const start = (s: Sandbox, id = SELF, source = "startup") => JSON.stringify({ session_id: id, hook_event_name: "SessionStart", source, cwd: s.root });
const end = (s: Sandbox, id = SELF, reason = "other") => JSON.stringify({ session_id: id, hook_event_name: "SessionEnd", reason, cwd: s.root });

function startContext(result: { code: number; stdout: string; stderr: string }): string {
  expect(result.code).toBe(0);
  expect(result.stdout.trimEnd().split('\n')).toHaveLength(1);
  const output = JSON.parse(result.stdout);
  expect(output).toEqual({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: expect.stringContaining('Orchestrator panel') } });
  return output.hookSpecificOutput.additionalContext;
}

test("[REQ-1011] compact refreshes the brief note and includes the current block", async () => {
  const s = space(), a = await ancestor(s, SELF);
  try {
    s.identity(identity({ pid: a.pid, procStart: a.procStart }));
    s.alias(SELF, MANAGER);
    s.progress(progress({ blocked: { reason: "select the staging region", since: Date.now() - 5000 } }));
    const path = join(s.ctx.stateDir, "briefs", MANAGER + ".json");
    mkdirSync(join(s.ctx.stateDir, "briefs"), { recursive: true });
    writeFileSync(path, JSON.stringify({ schema: 1, key: MANAGER, session: SELF, at: 1 }));
    const brief = startContext(await a.run("hooks/session-record.ts", [], start(s, SELF, "compact")));
    expect(brief).toContain("select the staging region");
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ schema: 1, key: MANAGER, session: SELF, at: expect.any(Number) });
    expect(JSON.parse(readFileSync(path, "utf8")).at).toBeGreaterThan(1);
    expect((await runBun(s, "hooks/session-record.ts", [], start(s, "plain001", "compact"))).stdout).toBe("");
  } finally { await a.stop(); }
}, 10_000);

describe("session-record process [R1.4–R1.5, R2.2–R2.3, R3.4; §4.5]", () => {
  test("[REQ-4, REQ-10, REQ-16] TEST-801 first claim bind uses the real ancestor and a nested inheritor gets no record or SessionEnd report", async () => {
    const s = space();
    liveHerdr(s);
    Object.assign(s.env, { HERDR_TAB_ID: "stale-tab", HERDR_WORKSPACE_ID: "stale-workspace" });
    s.claim(claim({ product: s.root }));
    const a = await ancestor(s, SELF);
    try {
      const r = await a.run("hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER, CLAUDE_PID: "1" });
      startContext(r);
      expect(readIdentity(s.ctx, MANAGER)).toMatchObject({
        key: MANAGER, sessionId: SELF, pid: a.pid, procStart: a.procStart, cwd: s.root,
        herdr: { pane: "w1:p1", tab: "w1:t1", workspace: "w1" },
      });
      expect(ownedKey(s.ctx, SELF)).toBe(MANAGER);
      expect(readdirSync(join(s.ctx.stateDir, "progress"))).toEqual([]);
      expect(s.reports()).toHaveLength(1);
      expect(s.reports()[0]).toEqual(expect.arrayContaining(["w1:p1", "--title", "--seq"]));
      const before = readFileSync(join(s.ctx.stateDir, "sessions", MANAGER + ".json"), "utf8");
      const env = { ORCHESTRATOR_CLAIM: MANAGER, ORCHESTRATOR_ROLE: "manager", CLAUDE_CODE_SESSION_ID: "nested01" };
      expect(await runBun(s, "hooks/session-record.ts", [], start(s, "nested01"), env)).toEqual({ code: 0, stdout: "", stderr: "" });
      expect(await runBun(s, "hooks/session-record.ts", [], end(s, "nested01"), env)).toEqual({ code: 0, stdout: "", stderr: "" });
      expect(ownedKey(s.ctx, "nested01")).toBeNull();
      expect(s.reports()).toHaveLength(1);
      expect(readFileSync(join(s.ctx.stateDir, "sessions", MANAGER + ".json"), "utf8")).toBe(before);
    } finally { await a.stop(); }
  }, 30_000);

  test("[REQ-4, REQ-10, REQ-16] TEST-802 clear follows the ancestor incarnation across ids and leaves progress and parent keys unchanged", async () => {
    const s = space();
    s.claim(claim({ product: s.root }));
    const a = await ancestor(s, SELF);
    try {
      expect((await a.run("hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER })).code).toBe(0);
      s.progress(progress({ tasks: taskRows(), rev: 7 }));
      s.identity(identity({ key: CHILD, sessionId: "child001", role: "child", parent: MANAGER }));
      const bytes = readFileSync(join(s.ctx.stateDir, "progress", MANAGER + ".json"), "utf8");
      startContext(await a.run("hooks/session-record.ts", [], start(s, "clear001", "clear"), {}, "clear001"));
      expect(readIdentity(s.ctx, MANAGER)).toMatchObject({ key: MANAGER, sessionId: "clear001", previousIds: [SELF], pid: a.pid, procStart: a.procStart });
      expect(readIdentity(s.ctx, CHILD)?.parent).toBe(MANAGER);
      expect(ownedKey(s.ctx, SELF)).toBeNull();
      expect(ownedKey(s.ctx, "clear001")).toBe(MANAGER);
      expect(readFileSync(join(s.ctx.stateDir, "progress", MANAGER + ".json"), "utf8")).toBe(bytes);
    } finally { await a.stop(); }
  }, 30_000);

  test("[REQ-4, REQ-10, REQ-16] TEST-803 resume cannot steal a live incarnation, then rebinds its old alias after the owner exits", async () => {
    const s = space();
    s.claim(claim({ product: s.root }));
    const a = await ancestor(s, SELF);
    const b = await ancestor(s, "resume01");
    try {
      await a.run("hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER });
      await a.run("hooks/session-record.ts", [], start(s, "clear001", "clear"), {}, "clear001");
      const before = readFileSync(join(s.ctx.stateDir, "sessions", MANAGER + ".json"), "utf8");
      expect(await b.run("hooks/session-record.ts", [], start(s, SELF, "resume"), {}, SELF)).toEqual({ code: 0, stdout: "", stderr: "" });
      expect(readFileSync(join(s.ctx.stateDir, "sessions", MANAGER + ".json"), "utf8")).toBe(before);
      await a.stop();
      startContext(await b.run("hooks/session-record.ts", [], start(s, SELF, "resume"), {}, SELF));
      expect(readIdentity(s.ctx, MANAGER)).toMatchObject({ sessionId: SELF, pid: b.pid, procStart: b.procStart, previousIds: [SELF, "clear001"] });
    } finally { await a.stop(); await b.stop(); }
  }, 30_000);

  test("[REQ-4, REQ-10, REQ-16] TEST-804 SessionEnd clears metadata only for the writable owner, never on clear or unknown incarnation", async () => {
    const s = space(); liveHerdr(s);
    s.claim(claim({ product: s.root }));
    const a = await ancestor(s, SELF);
    try {
      await a.run("hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER });
      const count = s.reports().length;
      const bytes = readFileSync(join(s.ctx.stateDir, "sessions", MANAGER + ".json"), "utf8");
      const competing = await ancestor(s, SELF);
      try {
        const write = await competing.run("scripts/orch-state.ts", ["block", "not owner"]);
        expect(write.code).toBe(3);
        expect(write.stdout + write.stderr).toMatch(/live process|live owner/i);
        expect(await competing.run("hooks/session-record.ts", [], end(s))).toEqual({ code: 0, stdout: "", stderr: "" });
        expect(s.reports()).toHaveLength(count);
      } finally { await competing.stop(); }
      expect(await a.run("hooks/session-record.ts", [], end(s, SELF, "clear"))).toEqual({ code: 0, stdout: "", stderr: "" });
      expect(s.reports()).toHaveLength(count);
      expect(await runBun(s, "hooks/session-record.ts", [], end(s))).toEqual({ code: 0, stdout: "", stderr: "" });
      expect(s.reports()).toHaveLength(count);
      expect(await a.run("hooks/session-record.ts", [], end(s))).toEqual({ code: 0, stdout: "", stderr: "" });
      const last = s.reports().at(-1)!;
      expect(last.slice(0, 4)).toEqual(["pane", "report-metadata", "w1:p1", "--source"]);
      expect(last).toContain("--clear-title");
      expect(last).toContain("--clear-state-labels");
      expect(Number(last[last.indexOf("--seq") + 1])).toBeGreaterThanOrEqual(readRecord(s.ctx, MANAGER)!.updatedAt);
      expect(readFileSync(join(s.ctx.stateDir, "sessions", MANAGER + ".json"), "utf8")).toBe(bytes);
    } finally { await a.stop(); }
  }, 30_000);

  test("[REQ-1005] a failed publish does not undo a successful bind and move", async () => {
    const s = space();
    liveHerdr(s, true);
    s.claim(claim({ product: s.root }));
    const a = await ancestor(s, SELF);
    try {
      startContext(await a.run("hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER }));
      expect(readIdentity(s.ctx, MANAGER)?.herdr?.pane).toBe("w1:p1");
      expect(s.reports()).toHaveLength(1);
    } finally { await a.stop(); }
  }, 10_000);
});

test("[REQ-432] TEST-807 a plain session with inherited herdr variables never probes or publishes", async () => {
  const s = space(); s.installHerdr();
  Object.assign(s.env, { HERDR_ENV: "1", HERDR_PANE_ID: "pane-a", TMUX: "host" });
  expect(await runBun(s, "hooks/session-record.ts", [], start(s, "plain001"))).toEqual({ code: 0, stdout: "", stderr: "" });
  expect(s.calls()).toEqual([]);
  expect(readdirSync(join(s.ctx.stateDir, "sessions"))).toEqual([]);
});

describe("background cleanup from SessionStart", () => {
  const waitFor = async (check: () => boolean, ms: number) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) { if (check()) return true; await Bun.sleep(50); }
    return check();
  };

  test("the hook returns within its deadline while a cleanup is due, and the cleanup runs outside it", async () => {
    const s = space();
    s.claim(claim({ product: s.root }));
    const a = await ancestor(s, SELF);
    try {
      const started = performance.now();
      const r = await a.run("hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER, ORCHESTRATOR_CLEANUP: "" });
      startContext(r);
      expect(performance.now() - started).toBeLessThan(3000);
      expect(ownedKey(s.ctx, SELF)).toBe(MANAGER);
      expect(await waitFor(() => existsSync(cleanupStampPath(s.ctx)) && !existsSync(cleanupLockPath(s.ctx)), 15_000)).toBe(true);
    } finally { await a.stop(); }
  }, 30_000);

  test("a slow herdr does not stop the cleanup from starting", async () => {
    const s = space();
    // The probe answers just inside its 1 s timeout and the publish never answers within its 2 s:
    // together they outlast the hook's 3 s watchdog.
    writeFileSync(join(s.bin, "herdr"), '#!/bin/sh\ncase " $* " in *" report-metadata "*) exec sleep 8 ;; esac\nsleep 0.97\nexit 0\n');
    chmodSync(join(s.bin, "herdr"), 0o755);
    s.claim(claim({ product: s.root }));
    const a = await ancestor(s, SELF);
    try {
      const env = { ORCHESTRATOR_CLAIM: MANAGER, ORCHESTRATOR_CLEANUP: "", HERDR_ENV: "1", HERDR_PANE_ID: "pane-a" };
      expect((await a.run("hooks/session-record.ts", [], start(s), env)).code).toBe(0);
      expect(ownedKey(s.ctx, SELF)).toBe(MANAGER);
      expect(await waitFor(() => existsSync(cleanupStampPath(s.ctx)), 15_000)).toBe(true);
    } finally { await a.stop(); }
  }, 40_000);

  test("ORCHESTRATOR_CLEANUP=off starts nothing", async () => {
    const s = space();
    s.claim(claim({ product: s.root }));
    const a = await ancestor(s, SELF);
    try {
      const r = await a.run("hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER, ORCHESTRATOR_CLEANUP: "off" });
      startContext(r);
      expect(ownedKey(s.ctx, SELF)).toBe(MANAGER);
      expect(await waitFor(() => existsSync(cleanupStampPath(s.ctx)), 1500)).toBe(false);
    } finally { await a.stop(); }
  }, 30_000);

  test("a plain session that binds nothing starts no cleanup", async () => {
    const s = space();
    expect(await runBun(s, "hooks/session-record.ts", [], start(s, "plain002"), { ORCHESTRATOR_CLEANUP: "" })).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(await waitFor(() => existsSync(cleanupStampPath(s.ctx)), 1500)).toBe(false);
  });

  test("maybeSpawnCleanup spawns the background verb detached in the state dir only when the stamp is due", () => {
    const s = space();
    const calls: { argv: string[]; cwd: string }[] = [];
    const spy = (argv: string[], cwd: string) => { calls.push({ argv, cwd }); };
    expect(maybeSpawnCleanup(s.ctx, {}, Date.now(), spy)).toBe("spawned");
    expect(calls).toEqual([{ argv: cleanupArgv(), cwd: s.ctx.stateDir }]);
    expect(cleanupArgv().slice(1)).toEqual(["--env-file=/dev/null", join(import.meta.dir, "..", "scripts", "orch-state.ts"), "cleanup", "--background"]);
    writeFileSync(cleanupStampPath(s.ctx), "");
    expect(maybeSpawnCleanup(s.ctx, {}, Date.now(), spy)).toBe("not-due");
    const old = new Date(Date.now() - CLEANUP_INTERVAL_MS - 1000);
    utimesSync(cleanupStampPath(s.ctx), old, old);
    expect(maybeSpawnCleanup(s.ctx, {}, Date.now(), spy)).toBe("spawned");
    expect(calls).toHaveLength(2);
    for (const value of ["off", "OFF", " off "]) expect(maybeSpawnCleanup(s.ctx, { ORCHESTRATOR_CLEANUP: value }, Date.now(), spy)).toBe("off");
    expect(calls).toHaveLength(2);
  });

  test("a cleanup that cannot start never throws", () => {
    const s = space();
    const missing = (argv: string[], cwd: string) => { Bun.spawn([join(s.root, "no-such-binary"), ...argv.slice(1)], { cwd, stdio: ["ignore", "ignore", "ignore"], detached: true }); };
    expect(maybeSpawnCleanup(s.ctx, {}, Date.now(), missing)).toBe("failed");
  });
});

describe("hook failures and deadlines [R3.4; §4.3, §4.5]", () => {
  for (const relative of ["hooks/guard.ts", "hooks/session-record.ts"]) {
    test(`[REQ-4, REQ-10, REQ-16] TEST-806 ${relative} silently allows when stdin never finishes by the watchdog`, async () => {
      const s = space();
      const started = performance.now();
      const r = await collect(spawnBun(s, relative), null, 9000);
      expect(r).toEqual({ code: 0, stdout: "", stderr: "" });
      expect(performance.now() - started).toBeLessThan(4500);
    }, 12_000);
  }
  for (const input of ["", "{", "null", "[]", JSON.stringify({ session_id: "../outside", hook_event_name: "SessionStart" })]) {
    test(`[REQ-4, REQ-10, REQ-16] TEST-806 session-record returns zero silently for bad input ${JSON.stringify(input)}`, async () => {
      const s = space();
      expect(await runBun(s, "hooks/session-record.ts", [], input)).toEqual({ code: 0, stdout: "", stderr: "" });
      expect(readdirSync(join(s.ctx.stateDir, "sessions"))).toEqual([]);
    });
  }
  test("[REQ-938] a failed identity write reports no role, exits zero and leaves progress alone", async () => {
    const s = space();
    s.claim(claim({ product: s.root }));
    const sessions = join(s.ctx.stateDir, "sessions");
    rmSync(sessions, { recursive: true });
    writeFileSync(sessions, "not a directory");
    const a = await ancestor(s, SELF);
    try {
      const result = await a.run("hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER });

      expectNoRoleAfterFailedBind(result, "its record could not be written");
      expect(readFileSync(sessions, "utf8")).toBe("not a directory");
      expect(ownedKey(s.ctx, SELF)).toBeNull();
      expect(readdirSync(join(s.ctx.stateDir, "progress"))).toEqual([]);
    } finally { await a.stop(); }
  }, 15_000);
});

function expectNoRoleAfterFailedBind(result: Awaited<ReturnType<typeof runBun>>, reason: string | RegExp, role = "manager") {
  expect(result.code).toBe(0);
  const context = JSON.parse(result.stdout).hookSpecificOutput;
  expect(context.hookEventName).toBe("SessionStart");
  const prefix = "Orchestrator: this session has no orchestrator role yet, because ";
  const suffix = ". Before any tracker call, run:";
  expect(context.additionalContext).toContain(prefix);
  expect(context.additionalContext).toContain(suffix);
  const actual = context.additionalContext.split(prefix)[1].split(suffix)[0];
  if (typeof reason === "string") expect(actual).toBe(reason);
  else expect(actual).toMatch(reason);
  expect(context.additionalContext).toContain(
    'bun --cwd "' + pluginRoot + '" --env-file=/dev/null --config=/dev/null "' +
    join(pluginRoot, "scripts", "orch-state.ts") + '" register --role ' + role,
  );
  if (role === "<role>") {
    expect(context.additionalContext).toContain("<role> is triage, manager or child: the one this session was started as.");
  }
}

test("[REQ-938] SessionStart reports no role when the claimed record already exists but is unreadable", async () => {
  const s = space();
  s.claim(claim({ product: s.root }));
  const path = join(s.ctx.stateDir, "sessions", MANAGER + ".json");
  const damaged = "{damaged identity";
  writeFileSync(path, damaged);

  const result = await runBun(s, "hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER });

  expectNoRoleAfterFailedBind(result, "its record is there but could not be read or taken");
  expect(readFileSync(path, "utf8")).toBe(damaged);
  expect(ownedKey(s.ctx, SELF)).toBeNull();
});

test("[REQ-938] SessionStart explains a missing launch claim and gives the register command", async () => {
  const s = space();

  const result = await runBun(s, "hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER });

  expect(result.code).toBe(0);
  expectNoRoleAfterFailedBind(result, "the launch claim it was started with is not there", "<role>");
  expect(ownedKey(s.ctx, SELF)).toBeNull();
});

function expectBusyUnbound(result: Awaited<ReturnType<typeof runBun>>) {
  expectNoRoleAfterFailedBind(result, /^(?:its record is there but could not be read or taken|its record could not be written)$/);
}

for (const ownsRecord of [true, false]) {
  const waitMs = 1000;
  test(`[REQ-932] SessionStart waits up to ${waitMs} ms on a busy ${ownsRecord ? "owned" : "unbound"} record`, async () => {
    const s = space();
    const path = join(s.ctx.stateDir, "sessions", MANAGER + ".json");
    if (ownsRecord) {
      s.identity(identity({ pid: null, procStart: null }));
      s.alias(SELF, MANAGER);
      s.progress(progress({ blocked: { reason: "select the staging region", since: Date.now() - 5000 } }));
    } else {
      s.claim(claim({ product: s.root }));
    }
    const before = ownsRecord ? readFileSync(path, "utf8") : null;
    const note = join(s.ctx.stateDir, "briefs", MANAGER + ".json");
    if (ownsRecord) {
      mkdirSync(join(s.ctx.stateDir, "briefs"), { recursive: true });
      writeFileSync(note, JSON.stringify({ schema: 1, key: MANAGER, session: SELF, at: 1 }));
    }

    await whileLockHeld(s, "rec-" + MANAGER, async () => {
      const started = performance.now();
      const result = await runBun(s, "hooks/session-record.ts", [], start(s),
        ownsRecord ? {} : { ORCHESTRATOR_CLAIM: MANAGER });
      const elapsed = performance.now() - started;
      // Allow for polling and the cost of spawning the hook, not another lock wait.
      expect(elapsed).toBeGreaterThanOrEqual(waitMs - 75);
      expect(elapsed).toBeLessThan(waitMs + 400);

      if (ownsRecord) {
        expect(result.code).toBe(0);
        expect(result.stdout).toBe("");
        expect(existsSync(note)).toBe(false);
        expect(readFileSync(path, "utf8")).toBe(before);
      } else {
        expectBusyUnbound(result);
        expect(existsSync(path)).toBe(false);
        expect(ownedKey(s.ctx, SELF)).toBeNull();
      }
    });
  }, 15_000);
}

test("[REQ-932] a late SessionStart input stays within the hook deadline", async () => {
  const s = space();
  s.claim(claim({ product: s.root }));

  await whileLockHeld(s, "rec-" + MANAGER, async () => {
    const started = performance.now();
    const child = spawnBun(s, "hooks/session-record.ts", [], { ORCHESTRATOR_CLAIM: MANAGER });
    await Bun.sleep(1250);
    const result = await collect(child, start(s));
    expect(performance.now() - started).toBeLessThan(2800);
    expectBusyUnbound(result);
    expect(ownedKey(s.ctx, SELF)).toBeNull();
  });
}, 15_000);

function liveHerdr(s: Sandbox, failPublish = false) {
  const sim = simTab(["w1:p1"]);
  panesOf(sim.tabs[0]!.tree)[0]!.shellPid = process.pid;
  if (failPublish) sim.failArgv = ["pane", "report-metadata"];
  s.installHerdr({ sim });
  Object.assign(s.env, { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" });
}

for (const operation of ["list", "report-metadata"]) test("[REQ-1011] a hanging herdr " + operation + " leaves a bound record and returns the brief in under 3 s", async () => {
  const s = space();
  liveHerdr(s);
  const binary = join(s.bin, "herdr"), delegate = join(s.bin, "herdr-sim"), marker = join(s.root, "hung");
  renameSync(binary, delegate);
  writeFileSync(binary, [
    "#!/bin/sh",
    'if [ "$1" = pane ] && [ "$2" = "' + operation + '" ]; then',
    '  printf attempted > "$QA_HANG_MARKER"; exec sleep 8',
    "fi",
    'exec "$QA_HERDR_DELEGATE" "$@"',
  ].join("\n") + "\n");
  chmodSync(binary, 0o755);
  const a = await ancestor(s, SELF);
  const existingPlace = { pane: "w1:p1", tab: "w1:t1", workspace: "w1" };
  try {
    s.identity(identity({ pid: a.pid, procStart: a.procStart, herdr: existingPlace }));
    s.alias(SELF, MANAGER);
    const began = performance.now();
    const r = await a.run("hooks/session-record.ts", [], start(s), {
      QA_HERDR_DELEGATE: delegate, QA_HANG_MARKER: marker,
      ...(operation === "list" ? { HERDR_PANE_ID: "w1:missing" } : {}),
    });
    const elapsed = performance.now() - began;

    startContext(r);
    expect(readFileSync(marker, "utf8")).toBe("attempted");
    expect(ownedKey(s.ctx, SELF)).toBe(MANAGER);
    expect(readIdentity(s.ctx, MANAGER)?.herdr).toEqual(existingPlace);
    expect(elapsed).toBeLessThan(3000);
  } finally { await a.stop(); }
}, 10_000);

test("[REQ-1011] a damaged launch claim gives the register command and creates no role", async () => {
  const s = space(), a = await ancestor(s, SELF);
  try {
    const path = join(s.ctx.stateDir, "claims", MANAGER + ".json"), damaged = "{damaged claim";
    writeFileSync(path, damaged);
    const result = await a.run("hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER });
    expectNoRoleAfterFailedBind(result, "the launch claim it was started with could not be read", "<role>");
    expect(readFileSync(path, "utf8")).toBe(damaged);
    expect(ownedKey(s.ctx, SELF)).toBeNull();
  } finally { await a.stop(); }
}, 12_000);

test("[REQ-1011] stalled Git does not prevent binding with the folder as the product", async () => {
  const s = space(), a = await ancestor(s, SELF);
  try {
    s.claim(claim({ product: s.root }));
    const git = join(s.bin, "git"), marker = join(s.root, "git-started");
    rmSync(git, { force: true });
    writeFileSync(git, '#!/bin/sh\nprintf probe > "$QA_GIT_MARK"\nexec sleep 20\n', { mode: 0o755 });
    const t = performance.now();
    const result = await a.run("hooks/session-record.ts", [], start(s), { ORCHESTRATOR_CLAIM: MANAGER, QA_GIT_MARK: marker });
    startContext(result);
    expect(readFileSync(marker, "utf8")).toBe("probe");
    expect(performance.now() - t).toBeLessThan(2_900);
    expect(ownedKey(s.ctx, SELF)).toBe(MANAGER);
    expect(readIdentity(s.ctx, MANAGER)?.product).toBe(s.root);
  } finally { await a.stop(); }
}, 12_000);
