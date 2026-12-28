import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { progressPath, readRecord } from "./lib/record-store";
import { ancestor, sandbox } from "./lib/process-testdata";
import { whileLockHeld } from "./lib/lock-process-testdata";
import { renderTasksTable } from "./lib/state-core";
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
