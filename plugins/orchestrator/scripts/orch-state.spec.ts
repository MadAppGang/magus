import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { progressPath, readRecord } from "./lib/record-store";
import { ancestor, sandbox } from "./lib/process-testdata";
import { whileLockHeld } from "./lib/lock-process-testdata";
import { simTab, panesOf } from "./lib/testdata/herdr-sim";
import { renderTasksTable } from "./lib/state-core";
import { installPlaceTmux } from "./lib/place-process-testdata";
import { identity, progress, MANAGER, NOW, SELF, taskRows } from "../tests/testdata";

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

test("[REQ-916] register takes over an ended triage and clears its prior progress", async () => {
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
    } finally { await first.stop(); }
    const next = await ancestor(s, "triage-next");
    try {
      const r = await next.run("scripts/orch-state.ts", ["register", "--role", "triage"]);
      expect(r.code).toBe(0);
      expect(JSON.parse(r.stdout).key).toBe(key);
      expect(readRecord(s.ctx, key)).toMatchObject({ sessionId: "triage-next", blocked: null, tasks: [], holds: [], deps: [], rev: 0 });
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
