import { expect, test } from "bun:test";
import { readFileSync, mkdirSync, readdirSync, writeFileSync, renameSync, rmSync, existsSync, chmodSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { progressPath, readRecord, notesPath } from "./lib/record-store";
import { ancestor, gitCheckout, sandbox } from "./lib/process-testdata";
import { whileLockHeld } from "./lib/lock-process-testdata";
import { repairCommand } from "./lib/testdata/repair-command";
import { simTab, panesOf } from "./lib/testdata/herdr-sim";
import { renderTasksTable } from "./lib/state-core";
import { installPlaceTmux } from "./lib/place-process-testdata";
import { identity, progress, MANAGER, NOW, SELF, TRIAGE, taskRows } from "../tests/testdata";

for (const verb of ["block", "tasks"] as const) {
  test(`[REQ-915, REQ-916] ${verb} exits 4 while a separate writer holds the lock and succeeds after release`, async () => {
    const s = sandbox();
    try {
      const a = await ancestor(s, SELF);
      try {
        s.identity(identity({ pid: a.pid, procStart: a.procStart, cwd: s.root, product: s.root }));
        s.alias(SELF, MANAGER);
        s.progress(progress({ rev: 1, updatedAt: NOW }));
        const path = progressPath(s.ctx, MANAGER);
        const before = readFileSync(path);
        const args = verb === "block" ? [verb, "Waiting for approval"] : [verb];
        const stdin = verb === "tasks" ? renderTasksTable(taskRows()) : "";
        const denied = await whileLockHeld(s, "rec-" + MANAGER,
          () => a.run("scripts/orch-state.ts", args, stdin), 6000);
        expect(denied.code).toBe(4);
        expect(denied.stderr).toContain("another call is writing this record; nothing was changed; run it again");
        expect(readFileSync(path)).toEqual(before);
        const applied = await a.run("scripts/orch-state.ts", args, stdin);
        expect(applied.code).toBe(0);
        const result = readRecord(s.ctx, MANAGER);
        if (verb === "block") expect(result?.blocked?.reason).toBe("Waiting for approval");
        else expect(result?.tasks).toEqual(taskRows());
      } finally { await a.stop(); }
    } finally { s.cleanup(); }
  }, 22_000);
}

test("[REQ-916, REQ-1104, REQ-1113] takeover carries open asks without reusing a closed ID", async () => {
  const s = sandbox();
  try {
    const first = await ancestor(s, "triage-first");
    let key: string;
    try {
      const r = await first.run("scripts/orch-state.ts", ["register", "--role", "triage"]);
      expect(r.code).toBe(0);
      key = JSON.parse(r.stdout).key;
      expect((await first.run("scripts/orch-state.ts", ["block", "Old blocker"])).code).toBe(0);
      expect(readRecord(s.ctx, key)?.blocked?.reason).toBe("Old blocker");
      const asked = await first.run("scripts/orch-state.ts", ["ask", "open", "Which region?"]);
      expect(asked.code).toBe(0);
      expect(JSON.parse(asked.stdout)).toEqual({ id: "a1", tag: "[a1]" });
      const second = await first.run("scripts/orch-state.ts", ["ask", "open", "Which plan?"]);
      expect(second.code).toBe(0);
      expect(JSON.parse(second.stdout)).toEqual({ id: "a2", tag: "[a2]" });
      expect((await first.run("scripts/orch-state.ts", ["ask", "close", "a2", "--answer", "Basic"])).code).toBe(0);
    } finally { await first.stop(); }
    const next = await ancestor(s, "triage-next");
    try {
      const r = await next.run("scripts/orch-state.ts", ["register", "--role", "triage"]);
      expect(r.code).toBe(0);
      expect(JSON.parse(r.stdout).key).toBe(key);
      expect(readRecord(s.ctx, key)).toMatchObject({ sessionId: "triage-next", blocked: null, tasks: [], holds: [], deps: [], rev: 0 });
      const record = readRecord(s.ctx, key)!;
      expect(record.asks).toMatchObject([{ id: "a1", text: "Which region?", closedAt: null }]);
      expect(JSON.parse(readFileSync(notesPath(s.ctx, key), "utf8")).owner).toEqual({
        name: "triage", product: record.product, parent: record.parent,
      });
      const asked = await next.run("scripts/orch-state.ts", ["ask", "open", "Which owner?"]);
      expect(asked.code).toBe(0);
      expect(JSON.parse(asked.stdout)).toEqual({ id: "a3", tag: "[a3]" });
    } finally { await next.stop(); }
  } finally { s.cleanup(); }
}, 20_000);

test("[REQ-1012] an owner can title the current tab without changing its session address", async () => {
  const s = sandbox(), sim = simTab(["w1:p1"]);
  panesOf(sim.tabs[0]!.tree)[0]!.shellPid = process.pid;
  s.installHerdr({ sim });
  Object.assign(s.env, { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" });
  const a = await ancestor(s, SELF);
  try {
    const ticket = { id: "DEMO-7", url: null };
    const own = { pid: a.pid, procStart: a.procStart, name: "existing-address", ticket, cwd: s.root, product: s.root } as const;
    s.identity(identity({ ...own, role: "child" }));
    s.alias(SELF, MANAGER);
    const run = (words: string[]) => a.run("scripts/orch-state.ts", ["title", ...words]);
    expect((await run(["Review 42"])).code).toBe(1);
    expect(s.sim().tabs[0]?.label).not.toBe("demo-7-review-42");

    s.identity(identity({ ...own, role: "manager" }));
    expect((await run([])).code).toBe(1);
    const result = await run(["Review 42"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ title: "demo-7-review-42", pane: "w1:p1" });
    expect(s.sim().tabs[0]?.label).toBe("demo-7-review-42");
    expect(readRecord(s.ctx, MANAGER)).toMatchObject({ name: own.name, key: MANAGER, sessionId: SELF, ticket });
    const long = await run(["A".repeat(31) + " " + "B".repeat(14)]);
    expect(long.code).toBe(0);
    expect(JSON.parse(long.stdout).title).toBe("demo-7-" + "a".repeat(31));
  } finally { await a.stop(); s.cleanup(); }
}, 15_000);

for (const id of ["not a reference", "DEMO-7"]) test("[REQ-1012] register stores a valid reference only: " + id, async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    const r = await a.run("scripts/orch-state.ts", ["register", "--role", "manager", "--ticket", id]);
    expect(r.code).toBe(0);
    const { key } = JSON.parse(r.stdout);
    if (id === "DEMO-7") expect(readRecord(s.ctx, key)?.ticket?.id).toBe(id);
    else {
      expect(r.stderr).toContain('ignoring --ticket "not a reference": not a ticket id');
      expect(readRecord(s.ctx, key)?.ticket).toBeNull();
    }
  } finally { await a.stop(); s.cleanup(); }
}, 15_000);

test("[REQ-1012] a forced outer pane cannot be retitled or stored", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    const sim = simTab(["w1:p1"]);
    panesOf(sim.tabs[0]!.tree)[0]!.shellPid = a.pid;
    s.installHerdr({ sim });
    installPlaceTmux(s);
    const herdr = { pane: "w1:p1", tab: "w1:t1", workspace: "w1" };
    s.identity(identity({ pid: a.pid, procStart: a.procStart, ticket: { id: "DEMO-7", url: null }, herdr }));
    s.alias(SELF, MANAGER);
    const env = { ...s.env, HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", TMUX: "qa,42,7", TMUX_PANE: "%8" };
    const before = readRecord(s.ctx, MANAGER);
    const refused = await a.run("scripts/orch-state.ts", ["title", "New heading"], "", { ...env, ORCHESTRATOR_MULTIPLEXER: "tmux" });
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("nothing was renamed:");
    expect(readRecord(s.ctx, MANAGER)).toEqual(before);
    expect(s.sim().tabs[0]?.label).not.toBe("demo-7-new-heading");
    const allowed = await a.run("scripts/orch-state.ts", ["title", "New heading"], "", env);
    expect(allowed.code).toBe(0);
    expect(s.sim().tabs[0]?.label).toBe("demo-7-new-heading");
  } finally { await a.stop(); s.cleanup(); }
}, 14_000);

test("[REQ-1005] a write preserves the old place but skips the herdr report when it cannot prove it", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    const sim = simTab(["w1:p1"]);
    panesOf(sim.tabs[0]!.tree)[0]!.shellPid = 777777;
    const herdr = { pane: "w1:p1", tab: "w1:t1", workspace: "w1" };
    s.identity(identity({ pid: a.pid, procStart: a.procStart, herdr }));
    s.alias(SELF, MANAGER);
    s.installHerdr({ sim });
    const env = { ...s.env, HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" };
    const unproven = await a.run("scripts/orch-state.ts", ["block", "Awaiting review"], "", env);
    expect(unproven.code).toBe(0);
    expect(JSON.parse(unproven.stdout).herdr).toBe("skipped");
    expect(readRecord(s.ctx, MANAGER)).toMatchObject({ herdr, blocked: { reason: "Awaiting review" } });
    expect(s.reports()).toEqual([]);

    panesOf(sim.tabs[0]!.tree)[0]!.shellPid = a.pid;
    s.saveSim(sim);
    expect((await a.run("scripts/orch-state.ts", ["unblock"], "", env)).code).toBe(0);
    expect(readRecord(s.ctx, MANAGER)?.blocked).toBeNull();
    expect(s.reports()).toHaveLength(1);
    expect(s.reports()[0]).toContain("w1:p1");
  } finally { await a.stop(); s.cleanup(); }
}, 14_000);

const stateScript = "scripts/orch-state.ts";
type Owner = Awaited<ReturnType<typeof ancestor>>;
type StateSandbox = ReturnType<typeof sandbox>;
function seedOwner(s: StateSandbox, a: Owner, role: "manager" | "child" | "triage", name: string, key = MANAGER, sessionId = SELF) {
  s.identity(identity({ key, sessionId, role, name, pid: a.pid, procStart: a.procStart, cwd: s.root, product: s.root }));
  s.alias(sessionId, key);
}

test("[REQ-1102, REQ-1105] tasks print and save twice; damaged notes leave the third table saved but history missed", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    seedOwner(s, a, "manager", "api-manager");
    const first = [{ n: 1, step: "Draft", who: "manager", state: "next" }];
    const second = [{ ...first[0]!, n: 2, state: "done" }];
    const third = [{ ...second[0]!, step: "New heading", state: "waiting" }];
    const runTasks = (tasks: typeof first) => a.run(stateScript, ["tasks"], renderTasksTable(tasks));
    expect((await runTasks(first)).code).toBe(0);
    expect(readRecord(s.ctx, MANAGER)?.moves).toEqual([]);
    expect((await runTasks(second)).code).toBe(0);
    expect(readRecord(s.ctx, MANAGER)).toMatchObject({
      tasks: second, moves: [{ step: "Draft", from: "next", to: "done", at: expect.any(Number) }],
    });
    const path = notesPath(s.ctx, MANAGER), damaged = Buffer.from("{broken\r\n");
    writeFileSync(path, damaged);
    const saved = await runTasks(third);
    expect(saved.code).toBe(4);
    expect(saved.stdout).toContain("New heading");
    expect(saved.stderr).toMatch(/history/i);
    expect(saved.stderr).toContain(path);
    expect(saved.stderr).toMatch(/\bmv\s/);
    expect(readRecord(s.ctx, MANAGER)).toMatchObject({ tasks: third, notesUnreadable: true });
    const denied = await a.run(stateScript, ["ask", "open", "Who signs off?"]);
    expect(denied.code).toBe(4);
    expect(denied.stderr).toContain(path);
    expect(denied.stderr).toMatch(/\bmv\s/);
    expect(readFileSync(path)).toEqual(damaged);
    const list = await a.run(stateScript, ["ask", "list"]);
    expect(list.code).toBe(0);
    const { unreadable } = JSON.parse(list.stdout);
    expect(unreadable).toEqual([expect.stringMatching(new RegExp("api-manager|" + MANAGER))]);
  } finally { await a.stop(); s.cleanup(); }
}, 45_000);

test("[REQ-1104] takeover of triage with damaged notes warns, changes owner, and leaves the notes bytes alone", async () => {
  const s = sandbox(), first = await ancestor(s, "triage-old");
  let next: Owner | undefined;
  try {
    const registered = await first.run(stateScript, ["register", "--role", "triage"]);
    expect(registered.code).toBe(0);
    const { key } = JSON.parse(registered.stdout);
    expect((await first.run(stateScript, ["ask", "open", "Where?"])).code).toBe(0);
    const path = notesPath(s.ctx, key), damaged = Buffer.from("{damaged notes\r\n");
    writeFileSync(path, damaged);
    await first.stop();

    next = await ancestor(s, "triage-new");
    const outcome = await next.run(stateScript, ["register", "--role", "triage"]);
    expect(outcome.code).toBe(0);
    expect(JSON.parse(outcome.stdout).key).toBe(key);
    expect(outcome.stderr).toContain(path);
    expect(outcome.stderr).toMatch(/\bmv\s/);
    expect(readRecord(s.ctx, key)).toMatchObject({ sessionId: "triage-new", notesUnreadable: true });
    expect(readFileSync(path)).toEqual(damaged);
  } finally { if (next) await next.stop(); await first.stop(); s.cleanup(); }
}, 45_000);

test("[REQ-1107] a child defers to its manager; triage can close an ended manager's ask and record filed work", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  let stopped = false, triage: Owner | undefined;
  try {
    const question = "Which region?";
    seedOwner(s, a, "child", "api-child");
    const denied = await a.run(stateScript, ["ask", "open", question]);
    expect(denied.code).toBe(1);
    expect(denied.stderr).toContain("ask your manager");
    expect(readRecord(s.ctx, MANAGER)?.asks).toEqual([]);
    seedOwner(s, a, "manager", "api-manager");
    const opened = await a.run(stateScript, ["ask", "open", question]);
    expect(opened.code).toBe(0);
    expect(JSON.parse(opened.stdout)).toEqual({ id: "a1", tag: "[a1]" });
    expect(readRecord(s.ctx, MANAGER)?.asks).toMatchObject([{ id: "a1", text: question, where: "api-manager" }]);
    expect((await a.run(stateScript, ["ask", "close", "a1", "--answer", "EU", "--session", MANAGER])).code).toBe(1);
    expect((await a.run(stateScript, ["ask", "close", "a99", "--answer", "EU"])).code).toBe(1);
    expect((await a.run(stateScript, ["filed", "Deploy", "DEMO-5"])).code).toBe(1);
    await a.stop();
    stopped = true;

    triage = await ancestor(s, "triage-for-asks");
    const run = (args: string[]) => triage!.run(stateScript, args);
    const registered = await run(["register", "--role", "triage"]);
    expect(registered.code).toBe(0);
    const { key } = JSON.parse(registered.stdout);
    const outstanding = await run(["ask", "list"]);
    expect(outstanding.code).toBe(0);
    expect(outstanding.stdout).toContain(question);
    expect(outstanding.stdout).toContain("api-manager");
    expect(outstanding.stdout).toMatch(/"ended"\s*:\s*true/);
    const closed = await run(["ask", "close", "a1", "--answer", "EU", "--session", "api-manager"]);
    expect(closed.code).toBe(0);
    expect(readRecord(s.ctx, MANAGER)?.asks).toMatchObject([{ id: "a1", answer: "EU", closedAt: expect.any(Number) }]);
    const openOnly = await run(["ask", "list"]);
    expect(openOnly.code).toBe(0);
    expect(openOnly.stdout).not.toContain(question);
    const all = await run(["ask", "list", "--all"]);
    expect(all.code).toBe(0);
    expect(all.stdout).toContain(question);
    const filing = await run(["filed", "Deploy", "DEMO-5", "--url", "https://example.test/DEMO-5"]);
    expect(filing.code).toBe(0);
    expect(JSON.parse(filing.stdout)).toEqual({ job: "Deploy", count: 1 });
    expect(readRecord(s.ctx, key)?.filed).toMatchObject([{ job: "Deploy", ticket: "DEMO-5", url: "https://example.test/DEMO-5" }]);
  } finally {
    if (triage) await triage.stop();
    if (!stopped) await a.stop();
    s.cleanup();
  }
}, 70_000);

test("[REQ-1109, REQ-1170] managers' blocks store their triage root or null and outlive the setter", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  let b: Owner | undefined, stopped = false;
  try {
    const secondId = "block-owner-two", secondKey = "s-" + secondId;
    s.identity(identity({
      key: TRIAGE, sessionId: "block-triage", role: "triage", name: "triage", parent: null,
      product: s.root, cwd: s.root, pid: null, procStart: null,
    }));
    seedOwner(s, a, "manager", "api-manager");
    b = await ancestor(s, secondId);
    s.identity(identity({
      key: secondKey, sessionId: secondId, name: "qa-manager", parent: null,
      product: s.root, cwd: s.root, pid: b.pid, procStart: b.procStart,
    }));
    s.alias(secondId, secondKey);
    gitAt(s, s.root, ["init", "--initial-branch=main"]);
    const repoDir = gitCheckout(s, "other-repo");
    const opts = ["--dir", repoDir];
    const results = await Promise.all([
      a.run(stateScript, ["release-block", "add", "Confirm migration", ...opts]),
      b.run(stateScript, ["release-block", "add", "Confirm rollback", ...opts]),
    ]);
    expect(results.map(r => r.code)).toEqual([0, 0]);
    const [first, second] = results.map(r => JSON.parse(r.stdout));
    expect(new Set([first.id, second.id])).toEqual(new Set(["b1", "b2"]));
    expect(first.repo).toBe(second.repo);
    const dir = join(s.ctx.stateDir, "release-blocks");
    const files = readdirSync(dir).filter(f => f.endsWith(".json"));
    expect(files).toHaveLength(1);
    const path = join(dir, files[0]!);
    expect(JSON.parse(readFileSync(path, "utf8")).blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: first.id, by: { key: MANAGER, name: "api-manager", product: s.root, triage: TRIAGE } }),
      expect.objectContaining({ id: second.id, by: { key: secondKey, name: "qa-manager", product: s.root, triage: null } }),
    ]));
    await a.stop();
    stopped = true;

    const list = (...args: string[]) => b!.run(stateScript, ["release-block", "list", ...args]);
    const before = await list(...opts);
    expect(before.code).toBe(0);
    expect(before.stdout).toContain("Confirm migration");
    expect(before.stdout).toContain("Confirm rollback");
    const defaultRepo = await list();
    expect(defaultRepo.code).toBe(0);
    expect(defaultRepo.stdout).not.toContain("Confirm migration");
    expect((await b.run(stateScript, ["release-block", "lift", "b99", "--why", "Unknown", ...opts])).code).toBe(1);
    expect((await b.run(stateScript, ["release-block", "lift", first.id, "--why", "Migration verified", ...opts])).code).toBe(0);
    const after = await list(...opts);
    expect(after.code).toBe(0);
    expect(after.stdout).not.toContain("Confirm migration");
    expect(after.stdout).toContain("Confirm rollback");

    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({
      schema: 1, repo: first.repo, blocks: expect.arrayContaining([
        expect.objectContaining({ id: first.id, text: "Confirm migration", by: { key: MANAGER, name: "api-manager", product: s.root, triage: TRIAGE },
          lifted: { by: "qa-manager", why: "Migration verified", at: expect.any(Number) } }),
        expect.objectContaining({ id: second.id, text: "Confirm rollback", by: { key: secondKey, name: "qa-manager", product: s.root, triage: null }, lifted: null }),
      ]),
    });
    // [REQ-1121] A lift that loses to a prior successful lift must not change the first reason.
    const liftedBytes = readFileSync(path);
    const retry = await b.run(stateScript, ["release-block", "lift", first.id, "--why", "Another reason", ...opts]);
    expect(retry.code).toBe(1);
    expect(readFileSync(path)).toEqual(liftedBytes);

    const damaged = Buffer.from("{damaged blocks\r\n");
    writeFileSync(path + ".tmp", damaged);
    renameSync(path + ".tmp", path);
    for (const args of [["list"], ["add", "New block"], ["lift", second.id, "--why", "Checked"]]) {
      expect((await b.run(stateScript, ["release-block", ...args, ...opts])).code).toBe(4);
      expect(readFileSync(path)).toEqual(damaged);
    }
  } finally { if (b) await b.stop(); if (!stopped) await a.stop(); s.cleanup(); }
}, 80_000);

test("[REQ-1110] live old release holds appear after blocks; new release holds are refused", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    gitAt(s, s.root, ["init", "--initial-branch=main"]);
    seedOwner(s, a, "manager", "api-manager");
    const old = "api production release: Check the migration";
    s.progress(progress({ holds: [{ what: old, since: NOW, pid: a.pid, procStart: a.procStart }] }));
    const run = (args: string[]) => a.run(stateScript, args);
    const forbidden = await run(["hold", "worker production release: Check the rollout"]);
    expect(forbidden.code).toBe(1);
    expect(forbidden.stderr).toContain("release-block add");
    expect((await run(["hold", "staging: Check the rollout"])).code).toBe(0);
    expect(readRecord(s.ctx, MANAGER)?.holds.map(h => h.what)).toEqual(expect.arrayContaining([old, "staging: Check the rollout"]));
    expect((await run(["release-block", "add", "Hold for verification"])).code).toBe(0);
    const list = await run(["release-block", "list"]);
    expect(list.code).toBe(0);
    expect(list.stdout).toContain(old + " (hold by api-manager; it ends with that session)");
    expect(list.stdout.indexOf("Hold for verification")).toBeGreaterThanOrEqual(0);
    expect(list.stdout.indexOf("Hold for verification")).toBeLessThan(list.stdout.indexOf(old));
    expect(list.stdout).not.toContain("staging: Check the rollout");
  } finally { await a.stop(); s.cleanup(); }
}, 45_000);

test("[REQ-1107] ask list and a triage session's cross-session close are limited to its product", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    seedOwner(s, a, "triage", "triage");
    const foreign = "s-foreign-manager", friendly = "s-friendly-manager";
    const foreignRepo = join(s.root, "foreign");
    mkdirSync(foreignRepo);
    for (const entry of [
      { key: foreign, sessionId: "foreign-manager", name: "foreign-manager", product: foreignRepo, cwd: foreignRepo },
      { key: friendly, sessionId: "friendly-manager", name: "friendly-manager", product: s.root, cwd: s.root },
    ]) {
      s.identity(identity({ ...entry, role: "manager", pid: null, procStart: null, parent: null }));
      const path = notesPath(s.ctx, entry.key);
      mkdirSync(join(s.ctx.stateDir, "notes"), { recursive: true });
      writeFileSync(path, JSON.stringify({ schema: 1, key: entry.key, rev: 1, updatedAt: NOW,
        asks: [{ id: "a1", text: entry.name + " question", where: entry.name, since: NOW, closedAt: null, answer: null }],
        moves: [], filed: [],
      }));
    }
    const list = await a.run(stateScript, ["ask", "list"]);
    expect(list.code).toBe(0);
    expect(list.stdout).toContain("friendly-manager question");
    expect(list.stdout).not.toContain("foreign-manager question");
    const close = (key: string) => a.run(stateScript, ["ask", "close", "a1", "--answer", "EU", "--session", key]);
    expect((await close(foreign)).code).toBe(1);
    expect(readRecord(s.ctx, foreign)?.asks).toMatchObject([{ closedAt: null, answer: null }]);
    expect((await close(friendly)).code).toBe(0);
    expect(readRecord(s.ctx, friendly)?.asks).toMatchObject([{ closedAt: expect.any(Number), answer: "EU" }]);
  } finally { await a.stop(); s.cleanup(); }
}, 35_000);

test("[REQ-1109, REQ-1170] lifting an older block keeps the newest 20 lifted entries and preserves open blocks", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    gitAt(s, s.root, ["init", "--initial-branch=main"]);
    seedOwner(s, a, "manager", "api-manager");
    const run = (args: string[]) => a.run(stateScript, ["release-block", ...args]);
    const added = await run(["add", "Complete the migration"]);
    expect(added.code).toBe(0);
    const { repo } = JSON.parse(added.stdout);
    const dir = join(s.ctx.stateDir, "release-blocks");
    const files = readdirSync(dir).filter(f => f.endsWith(".json"));
    expect(files).toHaveLength(1);
    const path = join(dir, files[0]!);
    const by = { key: MANAGER, name: "api-manager", product: null };
    const old = Array.from({ length: 20 }, (_, n) => ({
      id: "b" + (n + 1), text: "Previously checked " + n, by, since: NOW + n,
      lifted: { by: "api-manager", why: "Verified", at: NOW + 100 + n },
    }));
    const open = [
      { id: "b21", text: "Complete the migration", by, since: NOW + 21, lifted: null },
      { id: "b22", text: "Verify rollback", by, since: NOW + 22, lifted: null },
    ];
    writeFileSync(path, JSON.stringify({ schema: 1, repo, blocks: [...old, ...open] }));

    expect((await run(["lift", "b21", "--why", "Completed"])).code).toBe(0);
    const blocks = JSON.parse(readFileSync(path, "utf8")).blocks as { id: string; lifted: unknown }[];
    expect(blocks.filter(b => b.lifted !== null).map(b => b.id).sort()).toEqual(
      [...old.slice(1).map(b => b.id), "b21"].sort(),
    );
    expect(blocks.filter(b => b.lifted === null)).toMatchObject([open[1]!]);
  } finally { await a.stop(); s.cleanup(); }
}, 30_000);

test("[REQ-1110] only the holder releases an old release hold, and ended holders do not appear in the list", async () => {
  const s = sandbox(), holder = await ancestor(s, SELF);
  let other: Owner | undefined;
  try {
    gitAt(s, s.root, ["init", "--initial-branch=main"]);
    const secondId = "other-manager", secondKey = "s-" + secondId;
    seedOwner(s, holder, "manager", "api-manager");
    other = await ancestor(s, secondId);
    seedOwner(s, other, "manager", "other-manager", secondKey, secondId);
    const what = "api production release: Verify database rollback";
    const reset = () => s.progress(progress({ holds: [{ what, since: NOW, pid: holder.pid, procStart: holder.procStart }] }));
    reset();
    const listed = () => other!.run(stateScript, ["release-block", "list"]);
    const before = await listed();
    expect(before.code).toBe(0);
    expect(before.stdout).toContain(what);
    await other.run(stateScript, ["release", what]);
    expect(readRecord(s.ctx, MANAGER)?.holds).toMatchObject([{ what }]);
    expect((await holder.run(stateScript, ["release", what])).code).toBe(0);
    expect(readRecord(s.ctx, MANAGER)?.holds).toEqual([]);

    reset();
    await holder.stop();
    const after = await listed();
    expect(after.code).toBe(0);
    expect(after.stdout).not.toContain(what);
    expect(readRecord(s.ctx, MANAGER)?.holds).toMatchObject([{ what }]);
  } finally { if (other) await other.stop(); await holder.stop(); s.cleanup(); }
}, 45_000);

test("[REQ-1107, REQ-1109] a child cannot add or lift a release block; a manager can add it and close its own ask", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    gitAt(s, s.root, ["init", "--initial-branch=main"]);
    const run = (args: string[]) => a.run(stateScript, args);
    seedOwner(s, a, "child", "api-child");
    expect((await run(["release-block", "add", "Keep production unchanged"])).code).toBe(1);
    seedOwner(s, a, "manager", "api-manager");
    const added = await run(["release-block", "add", "Wait for migration"]);
    expect(added.code).toBe(0);
    const { id } = JSON.parse(added.stdout);
    expect(id).toBe("b1");
    seedOwner(s, a, "child", "api-child");
    expect((await run(["release-block", "lift", id, "--why", "Done"])).code).toBe(1);
    seedOwner(s, a, "manager", "api-manager");
    const list = await run(["release-block", "list"]);
    expect(list.code).toBe(0);
    expect(list.stdout).toContain("Wait for migration");
    expect(list.stdout).not.toContain("Keep production unchanged");
    const open = await run(["ask", "open", "Which plan?"]);
    expect(open.code).toBe(0);
    const askId = JSON.parse(open.stdout).id;
    expect((await run(["ask", "close", askId, "--answer", "Basic"])).code).toBe(0);
    expect(readRecord(s.ctx, MANAGER)?.asks).toMatchObject([{ id: askId, answer: "Basic", closedAt: expect.any(Number) }]);
    expect((await run(["release-block", "lift", id, "--why", "Migration verified"])).code).toBe(0);
  } finally { await a.stop(); s.cleanup(); }
}, 45_000);

function gitAt(s: StateSandbox, cwd: string, args: string[]) {
  // Git submodule uses system helpers; only local Git transports are allowed.
  const env = { ...s.env, PATH: s.env.PATH + delimiter + (process.env.PATH ?? ""), GIT_ALLOW_PROTOCOL: "file" };
  const result = Bun.spawnSync(["git", ...args], { cwd, env });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

const sessionFile = (s: StateSandbox, key: string) => join(s.ctx.stateDir, "sessions", key + ".json");

test("[REQ-1115] orphaned questions stay answerable after prune, then closed notes are removed", async () => {
  const s = sandbox(), manager = await ancestor(s, SELF);
  const triageId = "orphan-triage";
  let triage: Owner | undefined;
  try {
    seedOwner(s, manager, "manager", "api-manager");
    const question = "Can the job proceed?";
    expect((await manager.run(stateScript, ["ask", "open", question])).code).toBe(0);
    const path = notesPath(s.ctx, MANAGER), before = readFileSync(path);
    await manager.stop();
    rmSync(sessionFile(s, MANAGER));
    const damagedKey = "s-damaged-notes";
    const damaged = notesPath(s.ctx, damagedKey);
    writeFileSync(damaged + ".tmp", "{unreadable");
    renameSync(damaged + ".tmp", damaged);

    triage = await ancestor(s, triageId);
    seedOwner(s, triage, "triage", "triage", "t-000000000001", triageId);
    const run = (args: string[]) => triage!.run(stateScript, args);
    const first = await run(["prune"]);
    expect(first.code).toBe(0);
    const pruneReport = JSON.parse(first.stdout);
    const kept = pruneReport.kept ?? pruneReport.pruned?.kept;
    expect(JSON.stringify(kept)).toContain(MANAGER);
    expect(readFileSync(path)).toEqual(before);
    expect(readFileSync(damaged, "utf8")).toBe("{unreadable");

    const list = await run(["ask", "list"]);
    expect(list.code).toBe(0);
    expect(JSON.parse(list.stdout).asks).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: question, id: "a1", ended: true }),
    ]));
    const orphan = JSON.parse(list.stdout).asks.find((ask: { text: string }) => ask.text === question);
    expect(Object.values(orphan)).toContain(MANAGER);
    expect(JSON.stringify(JSON.parse(list.stdout).unreadable)).toContain(damagedKey);

    expect((await run(["ask", "close", "a1", "--answer", "Yes", "--session", MANAGER])).code).toBe(0);
    expect(JSON.parse(readFileSync(path, "utf8")).asks).toMatchObject([{ answer: "Yes", closedAt: expect.any(Number) }]);
    expect((await run(["prune"])).code).toBe(0);
    expect(existsSync(path)).toBe(false);
    expect(readFileSync(damaged, "utf8")).toBe("{unreadable");
  } finally { if (triage) await triage.stop(); await manager.stop(); s.cleanup(); }
}, 60_000);

test("[REQ-1117, REQ-1173] duplicate names include closed-only orphan notes and an exact key wins", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    seedOwner(s, a, "triage", "triage");
    const first = "s-duplicate-one", second = "s-duplicate-two", collision = "s-collision";
    for (const [key, name] of [[first, "same-name"], [second, "same-name"], [collision, first]] as const) {
      s.identity(identity({ key, name, sessionId: key.slice(2), product: s.root, cwd: s.root, pid: null, procStart: null }));
    }
    mkdirSync(join(s.ctx.stateDir, "notes"), { recursive: true });
    for (const [key, isClosed] of [[first, false], [second, true], [collision, false]] as const) {
      const name = key === collision ? first : "same-name";
      writeFileSync(notesPath(s.ctx, key), JSON.stringify({ schema: 1, key, rev: 1, updatedAt: NOW,
        owner: { name, product: s.root, parent: TRIAGE }, nextAsk: 2,
        asks: [{ id: "a1", text: "Which plan?", where: name, since: NOW, closedAt: isClosed ? NOW : null,
          answer: isClosed ? "Previous answer" : null }], moves: [], filed: [],
      }));
    }
    const close = (name: string) => a.run(stateScript, ["ask", "close", "a1", "--answer", "Basic", "--session", name]);
    const before = [first, second, collision].map(key => readFileSync(notesPath(s.ctx, key)));
    const expectAmbiguity = async () => {
      const refused = await close("same-name");
      expect(refused.code).toBe(1);
      for (const key of [first, second]) expect(refused.stderr).toContain(key);
      expect([first, second, collision].map(key => readFileSync(notesPath(s.ctx, key)))).toEqual(before);
    };
    await expectAmbiguity();
    rmSync(sessionFile(s, second));
    await expectAmbiguity();

    expect((await close(first)).code).toBe(0);
    expect(readRecord(s.ctx, first)?.asks).toMatchObject([{ answer: "Basic", closedAt: expect.any(Number) }]);
    expect(readFileSync(notesPath(s.ctx, second))).toEqual(before[1]!);
    expect(readFileSync(notesPath(s.ctx, collision))).toEqual(before[2]!);
  } finally { await a.stop(); s.cleanup(); }
}, 35_000);

test("[REQ-1224] triage can close by exact key when the notes directory cannot be listed", async () => {
  const s = sandbox(), triage = await ancestor(s, SELF);
  const managerId = "region-owner", key = "s-" + managerId, name = "region-manager";
  let manager: Owner | undefined;
  try {
    manager = await ancestor(s, managerId);
    seedOwner(s, triage, "triage", "triage");
    seedOwner(s, manager, "manager", name, key, managerId);
    const open = await manager.run(stateScript, ["ask", "open", "Which region?"]);
    expect(open.code).toBe(0);
    const { id } = JSON.parse(open.stdout);
    expect(id).toBe("a1");

    const dir = join(s.ctx.stateDir, "notes"), path = notesPath(s.ctx, key);
    const before = readFileSync(path);
    const close = (target: string) => triage.run(stateScript, ["ask", "close", id, "--answer", "EU", "--session", target]);
    chmodSync(dir, 0o300); // Allow known-path reads and renames, but forbid directory enumeration.
    try {
      expect(() => readdirSync(dir)).toThrow(/EACCES/);
      expect(readFileSync(path)).toEqual(before);
      const refused = await close(name);
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain(dir);
      expect(readFileSync(path)).toEqual(before);
      const closed = await close(key);
      expect(closed.code, closed.stderr).toBe(0);
      expect(JSON.parse(readFileSync(path, "utf8")).asks).toMatchObject([
        { id, answer: "EU", closedAt: expect.any(Number) },
      ]);
    } finally { chmodSync(dir, 0o700); }

    const next = await manager.run(stateScript, ["ask", "open", "Which zone?"]);
    expect(next.code).toBe(0);
    const byName = await triage.run(stateScript, ["ask", "close", JSON.parse(next.stdout).id, "--answer", "West", "--session", name]);
    expect(byName.code, byName.stderr).toBe(0);
    expect(readRecord(s.ctx, key)?.asks).toMatchObject([
      { id, answer: "EU", closedAt: expect.any(Number) },
      { text: "Which zone?", answer: "West", closedAt: expect.any(Number) },
    ]);
  } finally { await manager?.stop(); await triage.stop(); s.cleanup(); }
}, 45_000);

test("[REQ-1118] list tags name other sessions, and oversized or repeated writes leave notes unchanged", async () => {
  const s = sandbox(), a = await ancestor(s, SELF), otherId = "tag-other";
  let other: Owner | undefined;
  try {
    const otherKey = "s-" + otherId;
    other = await ancestor(s, otherId);
    seedOwner(s, a, "triage", "triage");
    seedOwner(s, other, "manager", "worker", otherKey, otherId);
    const run = (args: string[]) => a.run(stateScript, ["ask", ...args]);
    const path = notesPath(s.ctx, MANAGER);
    const oversized = await run(["open", "q".repeat(501)]);
    expect(oversized.code).toBe(1);
    expect(oversized.stderr).toContain("501");
    expect(existsSync(path)).toBe(false);

    const ownQuestion = "q".repeat(500);
    expect((await run(["open", ownQuestion])).code).toBe(0);
    expect((await other.run(stateScript, ["ask", "open", "Other question?"])).code).toBe(0);
    const list = await run(["list"]);
    expect(list.code).toBe(0);
    expect(JSON.parse(list.stdout).asks).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: ownQuestion, tag: "[a1]" }),
      expect.objectContaining({ text: "Other question?", tag: "[worker/a1]" }),
    ]));

    expect((await run(["close", "a1", "--answer", "First answer"])).code).toBe(0);
    const closed = readFileSync(path);
    expect((await run(["close", "a1", "--answer", "Second answer"])).code).toBe(1);
    expect(readFileSync(path)).toEqual(closed);
    expect(readRecord(s.ctx, MANAGER)?.asks).toMatchObject([{ answer: "First answer", closedAt: expect.any(Number) }]);
  } finally { if (other) await other.stop(); await a.stop(); s.cleanup(); }
}, 55_000);

function expectUnclearOwner(result: { code: number; stderr: string }, path: string) {
  expect(result.code).toBe(3);
  expect(result.stderr).toContain(path);
  expect(result.stderr).toMatch(/\b(?:do not|don't|must not|not to)\b[^\r\n]*\bregister\b/i);
  expect(result.stderr).not.toMatch(/owns no record/i);
}

test("[REQ-1226] tasks prints a shell repair that preserves an earlier identity copy", async () => {
  const s = sandbox();
  try {
    const stateDir = join(s.root, "team's state");
    renameSync(s.ctx.stateDir, stateDir);
    s.ctx.stateDir = stateDir;
    s.env.ORCHESTRATOR_STATE_DIR = stateDir;
    const a = await ancestor(s, SELF);
    try {
      seedOwner(s, a, "manager", "api-manager");
      const path = sessionFile(s, MANAGER), dir = join(stateDir, "sessions");
      const original = readFileSync(path);
      const replace = (bytes: Buffer) => {
        writeFileSync(path + ".tmp", bytes);
        renameSync(path + ".tmp", path);
      };
      const tasks = taskRows();
      const run = () => a.run(stateScript, ["tasks"], renderTasksTable(tasks));

      const first = Buffer.from("{first damaged copy\r\n");
      replace(first);
      const refused = await run();
      expectUnclearOwner(refused, path);
      expect(readFileSync(path)).toEqual(first);
      expect(existsSync(progressPath(s.ctx, MANAGER))).toBe(false);

      const line = repairCommand(refused.stderr);
      const sh = () => Bun.spawnSync(["sh", "-c", line], {
        cwd: s.root, env: { ...s.env, PATH: process.env.PATH ?? s.bin },
      });
      const moved = sh();
      expect(moved.exitCode, moved.stderr.toString()).toBe(0);
      expect(existsSync(path)).toBe(false);
      const filesWith = (bytes: Buffer) => readdirSync(dir, { withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(dir, entry.name))
        .filter(file => readFileSync(file).equals(bytes));
      const saved = filesWith(first);
      expect(saved).toHaveLength(1);

      const second = Buffer.from("{second damaged copy\n");
      replace(second);
      sh();
      expect(readFileSync(saved[0]!)).toEqual(first);
      expect(filesWith(second).length).toBeGreaterThan(0);

      replace(original);
      expect((await run()).code).toBe(0);
      expect(readRecord(s.ctx, MANAGER)?.tasks).toEqual(tasks);
    } finally { await a.stop(); }
  } finally { s.cleanup(); }
}, 45_000);

test("[REQ-1176] an unreadable caller identity names the path and advises against registering", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    seedOwner(s, a, "manager", "api-manager");
    const run = (...args: string[]) => a.run(stateScript, ["ask", ...args]);
    expect((await run("open", "Which region?")).code).toBe(0);
    const notes = notesPath(s.ctx, MANAGER), before = readFileSync(notes);
    const own = sessionFile(s, MANAGER);
    renameSync(own, own + ".saved");
    symlinkSync(own, own);
    expect(() => readFileSync(own)).toThrow(/ELOOP/);
    try {
      expectUnclearOwner(await run("list"), own);
      expectUnclearOwner(await run("close", "a1", "--answer", "EU"), own);
      expect(readFileSync(notes)).toEqual(before);
    } finally { renameSync(own + ".saved", own); }

    expect((await run("close", "a1", "--answer", "EU")).code).toBe(0);
    expect(JSON.parse(readFileSync(notes, "utf8")).asks).toMatchObject([
      { id: "a1", answer: "EU", closedAt: expect.any(Number) },
    ]);
  } finally { await a.stop(); s.cleanup(); }
}, 50_000);

test("[REQ-1116, REQ-1176] both lists report unreadable peers and distinguish an unreadable sessions directory", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    gitAt(s, s.root, ["init", "--initial-branch=main"]);
    seedOwner(s, a, "manager", "api-manager");
    const badKey = "s-unreadable-owner";
    const bad = sessionFile(s, badKey);
    s.identity(identity({ key: badKey, sessionId: "unreadable-owner", name: "unreadable-owner",
      product: s.root, cwd: s.root, pid: null, procStart: null }));
    expect((await a.run(stateScript, ["ask", "open", "Readable question?"])).code).toBe(0);
    expect((await a.run(stateScript, ["release-block", "add", "Readable block"])).code).toBe(0);
    const cases = [["ask", "Readable question?"], ["release-block", "Readable block"]] as const;
    const list = async (verb: string) => {
      const result = await a.run(stateScript, [verb, "list"]);
      expect(result.code).toBe(0);
      return JSON.parse(result.stdout);
    };
    for (const [verb] of cases) expect((await list(verb)).unreadable ?? []).toEqual([]);

    // Permission bits do not deny reads when the runner is root. Use a symlink
    // loop there to make the same identity path fail with a non-missing error.
    const rootRunner = process.getuid?.() === 0;
    if (rootRunner) {
      renameSync(bad, bad + ".saved");
      symlinkSync(bad, bad);
    } else chmodSync(bad, 0);
    expect(() => readFileSync(bad)).toThrow(rootRunner ? /ELOOP/ : /EACCES/);
    try {
      for (const [verb, readable] of cases) {
        const result = await list(verb);
        expect(JSON.stringify(result.unreadable)).toContain("unreadable-owner");
        expect(JSON.stringify(result)).toContain(readable);
      }
    } finally {
      if (rootRunner) renameSync(bad + ".saved", bad);
      else chmodSync(bad, 0o600);
    }

    const sessions = join(s.ctx.stateDir, "sessions");
    renameSync(sessions, sessions + "-saved");
    writeFileSync(sessions, "Not a directory");
    const asks = await a.run(stateScript, ["ask", "list"]);
    expectUnclearOwner(asks, sessions);

    const blocks = await list("release-block");
    expect(blocks.unreadable).toEqual(expect.arrayContaining([expect.stringContaining(sessions)]));
  } finally { await a.stop(); s.cleanup(); }
}, 60_000);

test("[REQ-1120] block commands use Git for default folders, linked worktrees and submodules", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    const main = gitCheckout(s, "main-checkout");
    const source = gitCheckout(s, "submodule-source");
    const linked = join(s.root, "linked-checkout");
    gitAt(s, main, ["worktree", "add", "-b", "local-work", linked]);
    gitAt(s, main, ["-c", "protocol.file.allow=always", "submodule", "add", source, "nested-module"]);
    const submodule = join(main, "nested-module");
    const nested = (root: string) => {
      const dir = join(root, "nested", "leaf");
      mkdirSync(dir, { recursive: true });
      return dir;
    };
    const mainLeaf = nested(main), linkedLeaf = nested(linked), subLeaf = nested(submodule);
    const product = join(s.root, "recorded-product");
    const cwd = s.root;
    gitAt(s, cwd, ["init", "--initial-branch=main"]);

    // The default comes from the session working folder, not its recorded product.
    s.identity(identity({ pid: a.pid, procStart: a.procStart, product, cwd }));
    s.alias(SELF, MANAGER);
    const run = (args: string[], dir?: string) =>
      a.run(stateScript, ["release-block", ...args, ...(dir ? ["--dir", dir] : [])], "", { PWD: cwd });
    const add = async (message: string, dir?: string) => {
      const result = await run(["add", message], dir);
      expect(result.code).toBe(0);
      return JSON.parse(result.stdout) as { id: string; repo: string };
    };
    const list = async (dir?: string) => {
      const result = await run(["list"], dir);
      expect(result.code).toBe(0);
      return result.stdout;
    };
    const defaultBlock = await add("Default working folder");
    const mainBlock = await add("Main checkout only", mainLeaf);
    const subBlock = await add("Submodule only", subLeaf);
    expect(defaultBlock.repo).toBe(cwd);
    expect(mainBlock.repo).not.toBe(subBlock.repo);
    expect(await list()).toContain("Default working folder");
    expect(await list(cwd)).toContain("Default working folder");
    expect(await list(main)).toContain("Main checkout only");
    const linkedList = await list(linkedLeaf);
    expect(linkedList).toContain("Main checkout only");
    expect(linkedList).not.toContain("Submodule only");
    const subList = await list(submodule);
    expect(subList).toContain("Submodule only");
    expect(subList).not.toContain("Main checkout only");

    expect((await run(["lift", mainBlock.id, "--why", "Verified from the linked checkout"], linkedLeaf)).code).toBe(0);
    expect(await list(main)).not.toContain("Main checkout only");
    expect((await run(["lift", subBlock.id, "--why", "Verified in the submodule"], submodule)).code).toBe(0);
    expect(await list(subLeaf)).not.toContain("Submodule only");
    expect((await run(["lift", defaultBlock.id, "--why", "Verified in the working folder"])).code).toBe(0);
    expect(await list(cwd)).not.toContain("Default working folder");
  } finally { await a.stop(); s.cleanup(); }
}, 90_000);

test("[REQ-1120] a Git timeout refuses add, lift and list without changing the stored blocks", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  const git = join(s.bin, "git"), saved = git + "-real";
  try {
    gitAt(s, s.root, ["init", "--initial-branch=main"]);
    seedOwner(s, a, "manager", "api-manager");
    const run = (args: string[]) => a.run(stateScript, ["release-block", ...args, "--dir", s.root]);
    const added = await run(["add", "Valid release block"]);
    expect(added.code).toBe(0);
    const { id } = JSON.parse(added.stdout);
    const dir = join(s.ctx.stateDir, "release-blocks");
    const snapshot = () => readdirSync(dir).sort().map(file => [file, readFileSync(join(dir, file), "utf8")]);
    const before = snapshot();

    renameSync(git, saved);
    writeFileSync(git, "#!/bin/sh\nexec sleep 60\n", { mode: 0o755 });
    try {
      await Promise.all([
        ["add", "Timed out block"], ["lift", id, "--why", "Timed out lift"], ["list"],
      ].map(async args => {
        const result = await run(args);
        expect(result.code).toBe(1);
        expect(result.stderr).not.toBe("");
      }));
      expect(snapshot()).toEqual(before);
    } finally { renameSync(saved, git); }

    const listed = await run(["list"]);
    expect(listed.code).toBe(0);
    expect(listed.stdout).toContain("Valid release block");
    expect(listed.stdout).not.toContain("Timed out block");
  } finally { await a.stop(); s.cleanup(); }
}, 40_000);

test("[REQ-1171, REQ-1223] malformed progress is reported only when its owner is live or not known to have ended", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  const peerId = "broken-progress-peer", peerKey = "s-" + peerId;
  let peer: Owner | undefined;
  try {
    gitAt(s, s.root, ["init", "--initial-branch=main"]);
    seedOwner(s, a, "manager", "api-manager");
    peer = await ancestor(s, peerId);
    seedOwner(s, peer, "manager", "peer-with-progress", peerKey, peerId);
    const ownHold = "api production release: Verify migration";
    const peerHold = "peer production release: Verify rollback";
    for (const [key, owner, what] of [[MANAGER, a, ownHold], [peerKey, peer, peerHold]] as const) {
      s.progress(progress({ key, holds: [{ what, since: NOW, pid: owner.pid, procStart: owner.procStart }] }));
    }
    const added = await a.run(stateScript, ["release-block", "add", "Check the deploy window"]);
    expect(added.code).toBe(0);
    const blockDir = join(s.ctx.stateDir, "release-blocks");
    const [file] = readdirSync(blockDir).filter(f => f.endsWith(".json"));
    const block = join(blockDir, file!);
    const blockBytes = readFileSync(block);
    expect(JSON.parse(blockBytes.toString()).blocks).toMatchObject([{ text: "Check the deploy window" }]);
    const path = progressPath(s.ctx, peerKey), damaged = "{broken progress";
    const healthy = progressPath(s.ctx, MANAGER), healthyBytes = readFileSync(healthy);
    const list = async () => {
      const result = await a.run(stateScript, ["release-block", "list", "--dir", s.root]);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain("Check the deploy window");
      return result.stdout;
    };

    const before = await list();
    expect(before).toContain(ownHold);
    expect(before).toContain(peerHold);
    expect(JSON.parse(before).unreadable ?? []).toEqual([]);
    writeFileSync(path + ".tmp", damaged);
    renameSync(path + ".tmp", path);

    const peerLabel = /peer-with-progress|s-broken-progress-peer/;
    const named = (output: string) => (JSON.parse(output).unreadable ?? [])
      .some((name: string) => peerLabel.test(name));
    const live = await list();
    expect(live).toContain(ownHold);
    expect(live).not.toContain(peerHold);
    expect(named(live)).toBe(true);

    // A live PID with a different start time is not the record's process.
    s.identity(identity({ key: peerKey, sessionId: peerId, name: "peer-with-progress", role: "manager",
      cwd: s.root, product: s.root, pid: peer.pid, procStart: "Thu Jan  1 00:00:00 1970" }));
    expect(named(await list())).toBe(false);

    // With no process-table answer, that same live PID no longer proves a mismatch.
    const ps = join(s.bin, "ps"), savedPs = ps + "-real";
    renameSync(ps, savedPs);
    writeFileSync(ps, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    try { expect(named(await list())).toBe(true); }
    finally { renameSync(savedPs, ps); }

    await peer.stop();
    peer = undefined;
    const ended = await list();
    expect(ended).toContain(ownHold);
    expect(named(ended)).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(damaged);
    expect(readFileSync(healthy)).toEqual(healthyBytes);
    expect(readFileSync(block)).toEqual(blockBytes);
  } finally { if (peer) await peer.stop(); await a.stop(); s.cleanup(); }
}, 55_000);

test("[REQ-1121, REQ-1172] old holds follow Git from bare worktrees and submodules, not recorded products", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  const otherId = "submodule-holder";
  let other: Owner | undefined;
  try {
    const source = gitCheckout(s, "source");
    const outer = gitCheckout(s, "superproject");
    const bare = join(s.root, "bare.git");
    gitAt(s, s.root, ["clone", "--bare", source, bare]);
    const holderTree = join(s.root, "holder-worktree");
    const listTree = join(s.root, "list-worktree");
    gitAt(s, bare, ["worktree", "add", "-b", "holder", holderTree]);
    gitAt(s, bare, ["worktree", "add", "-b", "list", listTree]);
    gitAt(s, outer, ["-c", "protocol.file.allow=always", "submodule", "add", source, "module"]);
    const moduleDir = join(outer, "module");
    const bareCwd = join(holderTree, "src"), moduleCwd = join(moduleDir, "src");
    mkdirSync(bareCwd);
    mkdirSync(moduleCwd);

    other = await ancestor(s, otherId);
    const otherKey = "s-" + otherId;
    s.identity(identity({ cwd: bareCwd, product: moduleDir, pid: a.pid, procStart: a.procStart }));
    s.alias(SELF, MANAGER);
    s.identity(identity({ key: otherKey, sessionId: otherId, name: "worker", cwd: moduleCwd, product: outer,
      pid: other.pid, procStart: other.procStart }));
    const bareHold = "api production release: Check migration";
    const moduleHold = "worker production release: Check rollback";
    s.progress(progress({ holds: [{ what: bareHold, since: NOW, pid: a.pid, procStart: a.procStart }] }));
    s.progress(progress({ key: otherKey, holds: [{ what: moduleHold, since: NOW, pid: other.pid, procStart: other.procStart }] }));
    const paths = [MANAGER, otherKey].map(key => progressPath(s.ctx, key));
    const before = paths.map(path => readFileSync(path));

    for (const [dir, included, excluded] of [
      [listTree, [bareHold], [moduleHold]],
      [moduleDir, [moduleHold], [bareHold]],
      [outer, [], [bareHold, moduleHold]],
    ] as const) {
      const result = await a.run(stateScript, ["release-block", "list", "--dir", dir]);
      expect(result.code).toBe(0);
      for (const text of included) expect(result.stdout).toContain(text);
      for (const text of excluded) expect(result.stdout).not.toContain(text);
      expect(JSON.parse(result.stdout).unreadable ?? []).toEqual([]);
    }
    expect(paths.map(path => readFileSync(path))).toEqual(before);
  } finally { if (other) await other.stop(); await a.stop(); s.cleanup(); }
}, 80_000);
