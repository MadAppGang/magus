import { expect, test } from "bun:test";
import { mkdirSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { identity, progress, MANAGER } from "../../tests/testdata";
import { actualStart, sandbox } from "./process-testdata";
import { rowsNow } from "./rows-now";
import { boardModel } from "./board-core";

test("[REQ-1158] a refreshed snapshot reads notes, progress and liveness without hiding damaged notes", () => {
  const s = sandbox();
  try {
    const now = Date.now(), procStart = actualStart(process.pid);
    const owner = identity({ key: MANAGER, pid: process.pid, procStart, updatedAt: now });
    s.identity(owner);
    writeFileSync(join(s.ctx.claudeConfigDir, "sessions", process.pid + ".json"),
      JSON.stringify({ pid: process.pid, procStart, sessionId: owner.sessionId, cwd: owner.cwd, status: "idle" }));
    const tasks = [{ n: 1, step: "Prepare options", who: "owner", state: "in progress" }];
    s.progress(progress({ key: MANAGER, tasks, updatedAt: now }));
    const dir = join(s.ctx.stateDir, "notes");
    mkdirSync(dir);
    const notes = join(dir, MANAGER + ".json");
    const asks = [{ id: "a1", text: "Which region?", where: "owner", since: now, closedAt: null, answer: null }];
    writeFileSync(notes, JSON.stringify({ schema: 1, key: MANAGER, updatedAt: now, rev: 1, asks, moves: [], filed: [] }));
    const first = rowsNow(s.ctx, MANAGER, now);
    expect(first.known).toBe(true);
    expect(first.records.find(r => r.key === MANAGER)).toMatchObject({ asks, tasks, notesUnreadable: false });
    const live = first.rows.find(r => r.key === MANAGER);
    expect(live).toBeDefined();
    expect(live?.status).not.toMatch(/gone|unknown/);
    writeFileSync(notes + ".tmp", "{");
    renameSync(notes + ".tmp", notes);
    const next = rowsNow(s.ctx, MANAGER, now + 6_000, first.memo);
    expect(next.known).toBe(true);
    expect(next.records.find(r => r.key === MANAGER)).toMatchObject({ asks: [], tasks, notesUnreadable: true });
    expect(next.rows.find(r => r.key === MANAGER)?.waits).toBe("notes could not be read");

    // A directory at the file path is present but cannot be read as notes.
    renameSync(notes, notes + ".bad");
    mkdirSync(notes);
    const unreadable = rowsNow(s.ctx, MANAGER, now + 12_000, next.memo);
    expect(unreadable.records.find(r => r.key === MANAGER)).toMatchObject({ asks: [], tasks, notesUnreadable: true });
    expect(unreadable.rows.find(r => r.key === MANAGER)?.waits).toBe("notes could not be read");
    rmdirSync(notes);
    const missing = rowsNow(s.ctx, MANAGER, now + 18_000, unreadable.memo);
    expect(missing.records.find(r => r.key === MANAGER)).toMatchObject({ asks: [], tasks, notesUnreadable: false });
    expect(missing.rows.find(r => r.key === MANAGER)?.waits).not.toBe("notes could not be read");
  } finally { s.cleanup(); }
}, 20_000);

test("[REQ-1191] the first readable redraw includes the question added while notes could not be listed", () => {
  const s = sandbox();
  try {
    const now = Date.now();
    const triage = identity({ key: MANAGER, role: "triage", name: "triage", parent: null,
      pid: process.pid, procStart: actualStart(process.pid), updatedAt: now });
    s.identity(triage);
    const notes = join(s.ctx.stateDir, "notes");
    const parked = notes + "-saved";
    mkdirSync(notes);
    const original = { id: "a1", text: "Which region?", where: "triage", since: now, closedAt: null, answer: null };
    const added = { ...original, id: "a2", text: "Which backup?", since: now + 6_000 };
    const storeNotes = (folder: string, asks: (typeof original)[]) => {
      const file = join(folder, MANAGER + ".json");
      writeFileSync(file + ".tmp", JSON.stringify({ schema: 1, key: MANAGER, rev: asks.length,
        updatedAt: asks.at(-1)!.since, owner: { name: "triage", product: triage.product, parent: null },
        nextAsk: asks.length + 1, asks, moves: [], filed: [] }));
      renameSync(file + ".tmp", file);
    };
    const model = (snapshot: ReturnType<typeof rowsNow>) =>
      boardModel({ ...snapshot, triageKey: MANAGER, blocks: [] });
    storeNotes(notes, [original]);
    const first = rowsNow(s.ctx, MANAGER, now);
    expect(model(first).asks.map(a => a.text)).toEqual([original.text]);

    // A file at the directory path fails even for users that bypass permission bits.
    renameSync(notes, parked);
    writeFileSync(notes, "not a directory");
    const tasks = [{ n: 1, step: "Check the backup", who: "triage", state: "in progress" }];
    s.progress(progress({ key: MANAGER, tasks, updatedAt: now + 5_000 }));
    // A failed read can throw; a caller then keeps the memo from the last draw.
    let memo = first.memo;
    const attempt = (at: number) => {
      try { memo = rowsNow(s.ctx, MANAGER, at, memo).memo; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOTDIR") throw error; }
    };
    attempt(now + 5_000);
    storeNotes(parked, [original, added]);
    attempt(now + 10_000);

    renameSync(notes, notes + ".marker");
    renameSync(parked, notes);
    const recovered = rowsNow(s.ctx, MANAGER, now + 15_000, memo);
    expect(model(recovered).unreadable).toEqual([]);
    expect(model(recovered).asks.map(a => ({ id: a.id, text: a.text }))).toEqual([
      { id: "a1", text: original.text }, { id: "a2", text: added.text },
    ]);
    expect(recovered.records.find(r => r.key === MANAGER)?.tasks).toEqual(tasks);
  } finally { s.cleanup(); }
}, 30_000);
