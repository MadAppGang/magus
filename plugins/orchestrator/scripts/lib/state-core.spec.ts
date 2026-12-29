import { describe, expect, test } from "bun:test";
import {
  isSessionId, isFamilyKey, isRole, isDepKind, triageKey, sessionKey, launchKey,
  parseIdentity, parseProgress, parseRecord, parseNotes, applyNotes, movesBetween, carryNotes, orphanNotes, orphansFor, mergeRecord, parseClaim, emptyProgress,
  recordFromClaim, rebindIdentity, nextUpdatedAt, applyOp, depKey, parseDepSpec,
  resolveDeps, openDeps, normaliseTicketId, parseTasksTable, renderTasksTable,
  progressOf, parseLstart, sameProcess, psArgv, psAllArgv, parsePsStarts, parseTmuxField,
  holdName, ancestorsOf, familyRoot, familyRootLookup, inScope, parentLookup, type OrchestratorOp,
} from "./state-core";
import { identity, progress, record, claim, taskRows, NOW, START, MANAGER, TRIAGE, SELF, PRODUCT } from "../../tests/testdata";

const emptyNotesFields = { asks: [], moves: [], filed: [], notesUnreadable: false };

describe("state files [R1.4, R3.4; §4.1]", () => {
  test("[REQ-2, REQ-4, REQ-8; §4.1] TEST-101 accepts required identity fields and defaults optional malformed fields", () => {
    const minimal = { schema: 1, key: MANAGER, sessionId: SELF, role: "manager", product: PRODUCT, cwd: PRODUCT, createdAt: 1, updatedAt: 2 };
    expect(parseIdentity(JSON.stringify(minimal))).toEqual(identity({
      ...minimal, schema: 1, role: "manager", previousIds: [], name: null,
      ticket: null, parent: null, pid: null, procStart: null, herdr: null, mux: null,
    }));
    const parsed = parseIdentity(JSON.stringify({ ...identity(), ignored: "extra" }));
    expect(parsed).toEqual(identity());
    expect(parsed).not.toHaveProperty("ignored");
  });

  for (const [field, bad] of [
    ["schema", 2], ["key", "../escape"], ["sessionId", "../escape"],
    ["role", "owner"], ["product", 1], ["cwd", null], ["createdAt", "1"], ["updatedAt", null],
  ] as const) {
    test(`[REQ-2, REQ-4, REQ-8; §4.1] TEST-101 returns null for bad required identity ${field}`, () => {
      expect(parseIdentity(JSON.stringify({ ...identity(), [field]: bad }))).toBeNull();
      const omitted: Record<string, unknown> = { ...identity() };
      delete omitted[field];
      expect(parseIdentity(JSON.stringify(omitted))).toBeNull();
    });
  }
  for (const text of ["", "{", "null", "[]", "7"]) {
    test(`[REQ-2, REQ-4, REQ-8; §4.1] TEST-101 never throws and returns null for malformed identity ${JSON.stringify(text)}`, () => {
      expect(parseIdentity(text)).toBeNull();
      expect(parseRecord(text, null, null)).toBeNull();
      expect(parseClaim(text)).toBeNull();
    });
  }

  test("[REQ-2, REQ-4, REQ-8, REQ-1210; §4.1] TEST-102 merges max updatedAt, flags bad progress and drops bad list items", () => {
    const i = identity({ updatedAt: 50 });
    const p = progress({ rev: 3, updatedAt: 80, tasks: taskRows() });
    expect(parseRecord(JSON.stringify(i), JSON.stringify(p), null)).toEqual({
      ...i, ...p, ...emptyNotesFields, progressUnreadable: false,
    });
    expect(mergeRecord(i, { ...p, updatedAt: 20 }).updatedAt).toBe(50);
    for (const text of [null, "{", "null", JSON.stringify({ ...p, schema: 2 }), JSON.stringify({ ...p, key: TRIAGE })]) {
      expect(parseProgress(text, MANAGER)).toEqual(emptyProgress(MANAGER));
      expect(parseRecord(JSON.stringify(i), text, null)).toEqual({
        ...i, ...emptyProgress(MANAGER), updatedAt: 50, ...emptyNotesFields, progressUnreadable: text !== null,
      });
    }
    const tasks = taskRows();
    expect(tasks.length).toBeGreaterThan(0);
    const validTask = tasks[0]!;

    const mixed = parseProgress(JSON.stringify({
      ...p, tasks: [validTask, null, "bad", { n: 0 }],
      deps: [{ kind: "release", ref: "api 2.0", note: null, since: 1, doneAt: null }, { kind: "unknown" }],
      holds: [{ what: "staging", since: 1 }, null],
    }), MANAGER);
    expect(mixed.tasks).toEqual([validTask]);
    expect(mixed.deps).toEqual([{ kind: "release", ref: "api 2.0", note: null, since: 1, doneAt: null }]);
    expect(mixed.holds).toEqual([{ what: "staging", since: 1 }]);
  });

  test("[REQ-2, REQ-4, REQ-8; §4.1] TEST-103 claim and rebind preserve family identity without duplicating same-id history", () => {
    const c = claim();
    expect(parseClaim(JSON.stringify(c))).toEqual(c);
    expect(parseClaim(JSON.stringify({ ...c, role: "triage" }))).toBeNull();
    expect(parseClaim(JSON.stringify({ ...c, key: TRIAGE }))).toBeNull();
    const facts = { sessionId: SELF, cwd: PRODUCT + "/worktree", pid: 802, procStart: START, herdr: null, mux: null, now: NOW };
    const repo = PRODUCT + "-repo";
    const first = recordFromClaim(c, facts, repo);
    expect(first).toMatchObject({ schema: 1, key: c.key, role: c.role, name: c.name, ticket: c.ticket, parent: c.parent, product: repo, createdAt: expect.any(Number), sessionId: SELF, previousIds: [], cwd: facts.cwd, pid: facts.pid, procStart: START, herdr: null, mux: null, updatedAt: NOW });
    expect(first).not.toHaveProperty("tasks");
    expect(first).not.toHaveProperty("now");
    const next = rebindIdentity(first, { ...facts, sessionId: "clear0002", now: NOW - 100 });
    expect(next).toEqual({ ...first, sessionId: "clear0002", previousIds: [SELF], updatedAt: NOW + 1 });
    expect(rebindIdentity(next, { ...facts, sessionId: "clear0002", now: NOW }).previousIds).toEqual([SELF]);
    expect(first.sessionId).toBe(SELF);
    expect(first.previousIds).toEqual([]);
  });
});

describe("scope of a session's dependencies and holds", () => {
  const CHILD_KEY = "l-000000000003";
  const records = [
    identity({ key: TRIAGE, role: "triage", parent: null }),
    identity({ key: MANAGER, parent: TRIAGE, product: PRODUCT + "-x" }),
    identity({ key: CHILD_KEY, role: "child", parent: MANAGER, product: PRODUCT + "-y" }),
    identity({ key: "s-stranger1", parent: null, product: PRODUCT + "-x" }),
    identity({ key: "s-unrelated", parent: "t-000000000099", product: PRODUCT + "-z" }),
    identity({ key: "s-cycle0002", parent: "s-cycle0001", product: PRODUCT + "-c2" }),
    identity({ key: "s-cycle0001", parent: "s-cycle0003", product: PRODUCT + "-c1" }),
    identity({ key: "s-cycle0003", parent: "s-cycle0002", product: PRODUCT + "-c3" }),
    identity({ key: "s-cycletail", parent: "s-cycle0003", product: PRODUCT + "-ct" }),
  ];
  const parentOf = parentLookup(records);
  const rootOf = familyRootLookup(parentOf);
  const at = (key: string) => records.find((r) => r.key === key)!;

  test("familyRoot walks to the top of the parent chain, through a parent with no record", () => {
    expect(familyRoot(CHILD_KEY, parentOf)).toBe(TRIAGE);
    expect(familyRoot(TRIAGE, parentOf)).toBe(TRIAGE);
    expect(familyRoot("s-unrelated", parentOf)).toBe("t-000000000099");
    expect(familyRoot("s-missing01", parentOf)).toBe("s-missing01");
  });

  test("every member of a parent cycle, and every key whose chain runs into it, has the cycle's smallest key as root", () => {
    for (const key of ["s-cycle0001", "s-cycle0002", "s-cycle0003", "s-cycletail"]) {
      expect(familyRoot(key, parentOf)).toBe("s-cycle0001");
      expect(rootOf(key)).toBe("s-cycle0001");
    }
    expect(inScope(at("s-cycle0002"), at("s-cycle0003"), rootOf)).toBe(true);
    expect(inScope(at("s-cycletail"), at("s-cycle0001"), rootOf)).toBe(true);
  });

  test("familyRootLookup walks each parent link once, however often a root is asked", () => {
    let calls = 0;
    const counted = (key: string) => {
      calls++;
      return parentOf(key);
    };
    const memo = familyRootLookup(counted);
    for (let i = 0; i < 3; i++) for (const r of records) memo(r.key);
    const once = calls;
    for (const r of records) memo(r.key);
    expect(calls).toBe(once);
    expect(once).toBeLessThanOrEqual(records.length + 2);
    for (const r of records) expect(memo(r.key)).toBe(familyRoot(r.key, parentOf));
  });

  test("ancestorsOf lists the parent chain upward with records only, and stops on a cycle", () => {
    expect(ancestorsOf(CHILD_KEY, parentOf)).toEqual([MANAGER, TRIAGE]);
    expect(ancestorsOf(TRIAGE, parentOf)).toEqual([]);
    expect(ancestorsOf("s-unrelated", parentOf)).toEqual([]);
    expect(ancestorsOf("s-cycletail", parentOf)).toEqual(["s-cycle0003", "s-cycle0002", "s-cycle0001"]);
  });

  test("inScope is the same product or the same family", () => {
    expect(inScope(at(CHILD_KEY), at(MANAGER), rootOf)).toBe(true);
    expect(inScope(at(MANAGER), at(TRIAGE), rootOf)).toBe(true);
    expect(inScope(at(MANAGER), at("s-stranger1"), rootOf)).toBe(true);
    expect(inScope(at(CHILD_KEY), at("s-stranger1"), rootOf)).toBe(false);
    expect(inScope(at(MANAGER), at("s-unrelated"), rootOf)).toBe(false);
  });
});

describe("progress operations [R1.2–R1.4, R5.3, R5.5; §4.2]", () => {
  const reactivating: OrchestratorOp[] = [
    { op: "tasks", tasks: taskRows() }, { op: "dep-add", kind: "release", ref: "api 2.0", note: null },
    { op: "block", reason: "choose scope" }, { op: "hold", what: "staging" },
  ];
  for (const op of reactivating) {
    test(`[REQ-2, REQ-4, REQ-8; §4.1] TEST-104 ${op.op} changes progress, reactivates done work and bumps revision under a backwards clock`, () => {
      const before = progress({ rev: 8, updatedAt: NOW, state: "done", doneAt: NOW - 1 });
      const frozen = JSON.stringify(before);
      const after = applyOp(before, op, NOW - 1000);
      expect(after).toMatchObject({ rev: 9, updatedAt: NOW + 1, state: "active", doneAt: null });
      expect(JSON.stringify(before)).toBe(frozen);
      if (op.op === "tasks") expect(after.tasks).toEqual(taskRows());
      if (op.op === "dep-add") expect(after.deps).toEqual([{ kind: "release", ref: "api 2.0", note: null, since: NOW - 1000, doneAt: null }]);
      if (op.op === "block") expect(after.blocked).toEqual({ reason: "choose scope", since: NOW - 1000 });
      if (op.op === "hold") expect(after.holds).toEqual([{ what: "staging", since: NOW - 1000 }]);
    });
  }
  test("[REQ-2, REQ-4, REQ-8; §4.1] TEST-104 applies every non-reactivating operation without silently reopening done work", () => {
    let p = applyOp(progress(), { op: "block", reason: "review" }, NOW);
    p = applyOp(p, { op: "hold", what: "staging" }, NOW + 1);
    p = applyOp(p, { op: "hold", what: "staging" }, NOW + 2);
    expect(p.holds).toEqual([{ what: "staging", since: NOW + 1 }]);
    p = applyOp(p, { op: "done" }, NOW + 3);
    expect(p).toMatchObject({ state: "done", doneAt: NOW + 3, rev: 4 });
    p = applyOp(p, { op: "unblock" }, NOW + 4);
    p = applyOp(p, { op: "release", what: "staging" }, NOW + 5);
    p = applyOp(p, { op: "dep-done", kind: "session", ref: "absent" }, NOW + 6);
    p = applyOp(p, { op: "dep-drop", kind: "session", ref: "absent" }, NOW + 7);
    expect(p).toMatchObject({ blocked: null, holds: [], deps: [], rev: 8, updatedAt: NOW + 7, state: "done", doneAt: NOW + 3 });
  });

  test("[REQ-2, REQ-4, REQ-8; §4.1] TEST-105 dependency add/done/reopen/drop matches kind and ref and keeps since", () => {
    let p = applyOp(progress(), { op: "dep-add", kind: "session", ref: "worker", note: "first" }, 100);
    p = applyOp(p, { op: "dep-add", kind: "release", ref: "worker", note: null }, 101);
    p = applyOp(p, { op: "dep-done", kind: "session", ref: "worker" }, 102);
    expect(p.deps[0]).toEqual({ kind: "session", ref: "worker", note: "first", since: 100, doneAt: 102 });
    p = applyOp(p, { op: "dep-add", kind: "session", ref: "worker", note: null }, 103);
    expect(p.deps[0]).toEqual({ kind: "session", ref: "worker", note: "first", since: 100, doneAt: null });
    p = applyOp(p, { op: "dep-add", kind: "session", ref: "worker", note: "new" }, 104);
    expect(p.deps[0]?.note).toBe("new");
    p = applyOp(p, { op: "dep-drop", kind: "session", ref: "worker" }, 105);
    expect(p.deps.map(depKey)).toEqual(["release:worker"]);
  });

  for (const [targets, open, problem] of [
    [[], true, "not found"], [["live"], true, null], [["done"], false, null],
    [["gone"], true, "gone"], [["done", "done"], true, "not found"],
  ] as const) {
    test(`[REQ-2, REQ-4, REQ-8; §4.1] TEST-105 resolves session targets ${JSON.stringify(targets)} without declaring gone complete`, () => {
      const d = { kind: "session" as const, ref: "worker", note: null, since: 10, doneAt: null };
      const resolve = () => targets;
      expect(resolveDeps({ deps: [d] }, resolve)).toEqual([{ ...d, open, problem }]);
      expect(openDeps({ deps: [d] }, resolve)).toEqual(open ? [{ ...d, open, problem }] : []);
      expect(resolveDeps({ deps: [{ ...d, doneAt: 50 }] }, resolve)[0]).toMatchObject({ open: false, problem: null });
    });
  }
  test("[REQ-2, REQ-4, REQ-8; §4.1] TEST-105 PR and release dependencies close only explicitly and require full PR URLs", () => {
    for (const kind of ["pr", "release"] as const) {
      const d = { kind, ref: kind === "pr" ? "https://github.com/example/product/pull/8" : "api 2.0", note: null, since: 10, doneAt: null };
      expect(resolveDeps({ deps: [d] }, () => ["done"])[0]).toMatchObject({ open: true, problem: null });
      expect(resolveDeps({ deps: [{ ...d, doneAt: 20 }] }, () => [])[0]?.open).toBe(false);
    }
    expect(parseDepSpec("session: worker ")).toEqual({ ok: true, kind: "session", ref: "worker" });
    expect(parseDepSpec("pr:https://github.com/example/product/pull/8")).toEqual({ ok: true, kind: "pr", ref: "https://github.com/example/product/pull/8" });
    for (const text of ["pr:PR #8", "pr:#8", "pr:http://example.test/pull/8", "other:x", "release: ", "session"]) expect(parseDepSpec(text).ok).toBe(false);
  });
});

describe("formats and limits [R1.2, R1.8, R5.3, R5.6; §4.1]", () => {
  test("[REQ-2, REQ-4, REQ-8; §4.1] TEST-106 normalises only positive bare/hash numbers with the checkout origin", () => {
    for (const id of ["#229", "229"]) {
      expect(normaliseTicketId(id, "example/product")).toBe("example/product#229");
      expect(normaliseTicketId(id, null)).toBe("#229");
    }
    for (const id of ["DEMO-7", "other/repo#7", "#0", "0", "007", " #7 ", "https://github.com/example/product/issues/7"])
      expect(normaliseTicketId(id, "example/product")).toBe(id);
  });

  test("[REQ-2, REQ-4, REQ-8; §4.1] TEST-107 parses the first matching table, trims, unescapes bars and stops at non-rows", () => {
    const text = [
      "| Other | Table |", "|---|---|", "|x|y|", "",
      "| # | STEP | who | State |", "|---|---|---|---|",
      "| 2 | A \\| B | child | done |", "| 0 | skip | a | x |",
      "| -2 | skip | a | x |", "| 2.5 | skip | a | x |", "| nope | skip | a | x |",
      "stop", "| 9 | not part | x | x |", "",
      "| # | Step | Who | State |", "|---|---|---|---|", "| 4 | later | x | x |",
    ].join("\n");
    expect(parseTasksTable(text)).toEqual([{ n: 2, step: "A | B", who: "child", state: "done" }]);
    for (const text of ["", "|#|Step|Who|State|\n|---|---|---|---|\n", "|#|Step|State|Who|\n|1|x|x|x|"])
      expect(parseTasksTable(text)).toBeNull();
    const tasks = [{ n: 1, step: "A | B", who: "a | b", state: "done | verified" }];
    expect(renderTasksTable(tasks)).toBe("| # | Step | Who | State |\n|---|---|---|---|\n| 1 | A \\| B | a \\| b | done \\| verified |\n");
    expect(parseTasksTable(renderTasksTable(tasks))).toEqual(tasks);
  });

  test("[REQ-2, REQ-4, REQ-8; §4.1] TEST-108 progress uses done/moved/dropped word boundaries and caps stored text", () => {
    expect(progressOf([])).toBeNull();
    expect(progressOf(taskRows())).toEqual({ done: 1, total: 2 });
    const states = ["done", "DONE verified", "doneish", "moved", "dropped by user", "movedness", "undone", "working"];
    expect(progressOf(states.map((state, i) => ({ n: i + 1, step: "x", who: "x", state })))).toEqual({ done: 2, total: 6 });
    let p = applyOp(progress(), { op: "tasks", tasks: [{ n: 1, step: "s".repeat(201), who: "manager", state: "working" }] }, NOW);
    p = applyOp(p, { op: "block", reason: "r".repeat(201) }, NOW);
    p = applyOp(p, { op: "dep-add", kind: "release", ref: "f".repeat(301), note: "n".repeat(201) }, NOW);
    expect(p.tasks[0]?.step).toBe("s".repeat(200));
    expect(p.blocked?.reason).toBe("r".repeat(200));
    expect(p.deps[0]?.ref).toBe("f".repeat(300));
    expect(p.deps[0]?.note).toBe("n".repeat(200));
    expect(nextUpdatedAt(10, 1)).toBe(11);
    expect(nextUpdatedAt(10, 10)).toBe(11);
    expect(nextUpdatedAt(10, 12)).toBe(12);
  });

  test("[REQ-2, REQ-4, REQ-8; §4.1] TEST-109 parses the measured UTC process string and not the local day-month form", () => {
    expect(parseLstart(START)).toBe(Date.UTC(2026, 10, 8, 12, 39, 30));
    expect(parseLstart("  Sun   Nov 8 12:39:30   2026\n")).toBe(NOW);
    for (const invalid of ["Sun  8 Nov 23:39:30 2026", "Sun Nov 31 12:39:30 2026", "Sun Nov 8 25:39:30 2026", "2026-11-08T12:39:30Z", ""]) expect(parseLstart(invalid)).toBeNull();
    expect(sameProcess(START, START)).toBe(true);
    expect(sameProcess(START, "Sun Nov  8 12:39:31 2026")).toBe(true);
    expect(sameProcess(START, "Sun Nov  8 12:39:29 2026")).toBe(true);
    expect(sameProcess(START, "Sun Nov  8 12:39:32 2026")).toBe(false);
    for (const value of [null, undefined, "", "bad"]) {
      expect(sameProcess(value, START)).toBe(false);
      expect(sameProcess(START, value)).toBe(false);
    }
    expect(psArgv([701, 702])).toEqual(["env", "TZ=UTC", "LC_ALL=C", "ps", "-o", "pid=,lstart=", "-p", "701,702"]);
    expect(psAllArgv()).toEqual(["env", "TZ=UTC", "LC_ALL=C", "ps", "-A", "-o", "pid=,lstart="]);
    expect([...parsePsStarts("  701 " + START + "\n702 Sun Nov  8 12:39:31 2026\n").entries()]).toEqual([[701, START], [702, "Sun Nov  8 12:39:31 2026"]]);
  });

  test("[REQ-8; §4.1] TEST-109 treats lstart as UTC even in a non-UTC process", () => {
    for (const timezone of ["UTC", "Etc/GMT-11"]) {
      const code = [
        'const {parseLstart}=await import(process.env.QA_MODULE);',
        'console.log(JSON.stringify({value:parseLstart(process.env.QA_START),offset:new Date(Number(process.env.QA_NOW)).getTimezoneOffset()}));',
      ].join("\n");
      const result = Bun.spawnSync([process.execPath, "--no-env-file", "--config=/dev/null", "--eval", code], {
        env: { PATH: process.env.PATH ?? "", TZ: timezone, QA_MODULE: import.meta.dir + "/state-core.ts", QA_START: START, QA_NOW: String(NOW) },
        timeout: 3000,
      });
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout.toString())).toEqual({ value: NOW, offset: timezone === "UTC" ? 0 : -660 });
    }
  });

  test("[REQ-2, REQ-4, REQ-8; §4.1] TEST-110 validates ids and family keys before using them as paths and formats generated keys", () => {
    for (const id of ["a".repeat(8), "Z-9".repeat(21) + "Z"]) expect(isSessionId(id)).toBe(true);
    for (const id of ["a".repeat(7), "a".repeat(65), "../session", "session_id", "session\n"]) expect(isSessionId(id)).toBe(false);
    for (const prefix of ["l", "t", "s"]) {
      expect(isFamilyKey(prefix + "-" + "a".repeat(8))).toBe(true);
      expect(isFamilyKey(prefix + "-" + "a".repeat(72))).toBe(true);
      expect(isFamilyKey(prefix + "-" + "a".repeat(73))).toBe(false);
    }
    expect(isFamilyKey("x-12345678")).toBe(false);
    expect(triageKey("0123456789abcdef")).toBe("t-0123456789ab");
    expect(sessionKey(SELF)).toBe("s-" + SELF);
    expect(launchKey("01234567-89ab-cdef-0123-456789abcdef")).toBe("l-0123456789abcdef0123456789abcdef");
    for (const value of ["triage", "manager", "child"]) expect(isRole(value)).toBe(true);
    for (const value of ["session", "pr", "release"]) expect(isDepKind(value)).toBe(true);
    for (const value of ["owner", null, 1]) expect(isRole(value)).toBe(false);
    expect(isDepKind("ticket")).toBe(false);
    expect(parseTmuxField("circle:@95.%474")).toEqual({ session: "circle", window: "@95", pane: "%474" });
    expect(parseTmuxField("%474")).toEqual({ session: null, window: null, pane: "%474" });
    for (const text of ["circle:95.474", "@95", "circle:@95", "%474 junk", ""]) expect(parseTmuxField(text)).toBeNull();
  });
});

describe("hold names", () => {
  test("holdName takes the text before the first colon", () => {
    expect(holdName("Dev  Cloud : x")).toBe("dev cloud");
    expect(holdName("dev cloud: y")).toBe("dev cloud");
    expect(holdName("dev cloud: support Slack secrets: targeted apply")).toBe("dev cloud");
    expect(holdName("  Staging\tServer  ")).toBe("staging server");
    expect(holdName("staging")).toBe("staging");
    expect(holdName("api production release: cut from abc123 or earlier")).toBe("api production release");
  });

  test("holdName of a text with nothing before its colon is the whole text", () => {
    expect(holdName(": Something  Else")).toBe(": something else");
  });
});

test("[REQ-1100] repeated open text keeps its tag, and closing by ID records the answer", () => {
  const open = { op: "ask-open", text: "Which region?", where: "api-manager" } as const;
  let notes = applyNotes(parseNotes(null, MANAGER), open, NOW);
  notes = applyNotes(notes, open, NOW + 1);
  notes = applyNotes(notes, { ...open, text: "Which plan?" }, NOW + 2);
  expect(notes.asks).toHaveLength(2);
  expect(notes.asks.find(a => a.id === "a1")).toEqual({
    id: "a1", text: open.text, where: open.where, since: NOW, closedAt: null, answer: null,
  });
  notes = applyNotes(notes, { op: "ask-close", id: "a1", answer: "EU, private" }, NOW + 3);
  expect(notes.asks.find(a => a.id === "a1")).toMatchObject({ closedAt: NOW + 3, answer: "EU, private" });
  expect(notes.asks.find(a => a.id === "a2")).toMatchObject({ text: "Which plan?", closedAt: null, answer: null });
  notes = applyNotes(notes, open, NOW + 4);
  expect(notes.asks.find(a => a.id === "a3")).toMatchObject({ text: open.text, closedAt: null, answer: null });
});

test("[REQ-1101] notes cap text, retain the 20 most recent closed asks and the 40 most recent moves", () => {
  let notes = applyNotes(parseNotes(null, MANAGER), {
    op: "ask-open", text: "q".repeat(501), where: "w".repeat(201),
  }, NOW);
  expect(notes.asks[0]).toMatchObject({ text: "q".repeat(500), where: "w".repeat(200) });
  notes = applyNotes(notes, { op: "ask-close", id: "a1", answer: "a".repeat(501) }, NOW + 1);
  expect(notes.asks[0]?.answer).toBe("a".repeat(500));
  notes = applyNotes(notes, { op: "ask-open", text: "Still open?", where: "triage" }, NOW + 2);
  for (let n = 0; n < 21; n++) {
    notes = applyNotes(notes, { op: "ask-open", text: "Question " + n, where: "triage" }, NOW + 3 + 2 * n);
    const id = notes.asks.find(a => a.text === "Question " + n)!.id;
    notes = applyNotes(notes, { op: "ask-close", id, answer: "Yes" }, NOW + 4 + 2 * n);
  }
  expect(notes.asks.filter(a => a.closedAt === null).map(a => a.text)).toEqual(["Still open?"]);
  expect(notes.asks.filter(a => a.closedAt !== null).map(a => a.text).sort())
    .toEqual(Array.from({ length: 20 }, (_, n) => "Question " + (n + 1)).sort());
  const moves = Array.from({ length: 42 }, (_, n) => ({ at: NOW + n, step: "Step " + n, from: null, to: "Done" }));
  notes = applyNotes(notes, { op: "moves", moves: moves.slice(0, 20) }, NOW + 50);
  notes = applyNotes(notes, { op: "moves", moves: moves.slice(20) }, NOW + 51);
  expect([...notes.moves].sort((a, b) => a.at - b.at)).toEqual(moves.slice(2));
});

test("[REQ-1102] task moves match step before number, ignore unchanged states and skip the first table", () => {
  const task = (n: number, step: string, state: string) => ({ n, step, state, who: "manager" });
  const before = [task(1, "Draft", "next"), task(2, "Review", "waiting"), task(3, "Check", "next"), task(4, "Ship", "next")];
  const after = [task(2, "Draft", "done"), task(1, "Review", "waiting"), task(3, "Verify", "waiting"),
    task(5, "Ship", "next"), task(6, "Notify", "next")];
  expect(movesBetween([], after, NOW)).toEqual([]);
  const moves = movesBetween(before, after, NOW);
  expect(moves).toHaveLength(3);
  expect(moves).toEqual(expect.arrayContaining([
    { at: NOW, step: "Draft", from: "next", to: "done" },
    { at: NOW, step: "Verify", from: "next", to: "waiting" },
    { at: NOW, step: "Notify", from: null, to: "next" },
  ]));
});

test("[REQ-1104] carried notes retain the open ask and filed ticket but not closed asks or moves", () => {
  const open = { op: "ask-open", where: "triage", text: "Which plan?" } as const;
  let notes = applyNotes(parseNotes(null, TRIAGE), open, NOW);
  notes = applyNotes(notes, { ...open, text: "Which region?" }, NOW + 1);
  notes = applyNotes(notes, { op: "ask-close", id: "a1", answer: "Basic" }, NOW + 2);
  notes = applyNotes(notes, { op: "filed", job: "Deploy", ticket: "DEMO-4", url: null }, NOW + 3);
  notes = applyNotes(notes, { op: "moves", moves: [{ at: NOW + 4, step: "Draft", from: "next", to: "done" }] }, NOW + 4);
  expect(notes.asks).toHaveLength(2);
  expect(notes.moves).toHaveLength(1);
  expect(carryNotes(notes)).toMatchObject({
    asks: [{ id: "a2", text: "Which region?", closedAt: null }],
    filed: [{ job: "Deploy", ticket: "DEMO-4", url: null, at: NOW + 3 }],
    moves: [],
  });
});

test("[REQ-1105] missing notes differ from malformed JSON and a mismatched notes schema or key", () => {
  const i = JSON.stringify(identity());
  expect(parseNotes(null, MANAGER)).toMatchObject({ schema: 1, key: MANAGER, asks: [], moves: [], filed: [] });
  const notes = applyNotes(parseNotes(null, MANAGER), { op: "ask-open", text: "Where?", where: "manager" }, NOW);
  expect(parseRecord(i, null, JSON.stringify(notes))).toMatchObject({ asks: notes.asks, notesUnreadable: false });
  for (const bad of ["{", "[]", JSON.stringify({ ...notes, schema: 2 }), JSON.stringify({ ...notes, key: TRIAGE }),
    JSON.stringify({ ...notes, asks: "oops" })]) {
    expect(() => parseNotes(bad, MANAGER)).toThrow();
    expect(parseRecord(i, null, bad)).toMatchObject({ ...emptyNotesFields, notesUnreadable: true });
  }
  expect(parseRecord(i, null, null)).toMatchObject(emptyNotesFields);
});

test("[REQ-1113] older notes have no owner and never reuse a previously closed ID after carry", () => {
  const ask = (id: string, closedAt: number | null) => ({
    id, text: "Question " + id, where: "triage", since: NOW, closedAt, answer: closedAt === null ? null : "Done",
  });
  const old = parseNotes(JSON.stringify({
    schema: 1, key: TRIAGE, rev: 3, updatedAt: NOW,
    asks: [ask("a1", null), ask("a2", NOW)], moves: [], filed: [],
  }), TRIAGE);
  expect(old.owner).toBeNull();
  const carried = carryNotes(old);
  expect(carried.asks.map(a => a.id)).toEqual(["a1"]);
  const updated = applyNotes(carried, { op: "ask-open", text: "Next question?", where: "triage" }, NOW + 1);
  expect(updated.asks.map(a => a.id)).toEqual(["a1", "a3"]);
  expect(updated.nextAsk).toBe(4);
});

test("[REQ-1114] orphan notes keep only open questions or unreadable notes and use product or parent scope", () => {
  const local = MANAGER, linked = "l-000000000003", foreign = "s-far-work", legacy = "s-old-notes";
  const damaged = "s-broken-notes", closed = "s-closed-asks", present = "s-still-present";
  const identities = new Map([[linked, "{"], [present, JSON.stringify(identity({ key: present }))]]);
  const note = (key: string, owner?: { name: string; product: string; parent: string | null }, isClosed = false) => {
    let notes = applyNotes(parseNotes(null, key), { op: "ask-open", text: "Which plan?", where: "manager" }, NOW);
    if (isClosed) notes = applyNotes(notes, { op: "ask-close", id: "a1", answer: "Basic" }, NOW + 1);
    const { owner: _inferredOwner, nextAsk: _nextAsk, ...older } = notes;
    return JSON.stringify(owner ? { ...notes, owner } : older);
  };
  const owner = { name: "manager", product: PRODUCT, parent: null };
  const linkedOwner = { ...owner, product: "other-product", parent: TRIAGE };
  const notes = new Map([
    [local, note(local, owner)], [linked, note(linked, linkedOwner)],
    [foreign, note(foreign, { ...linkedOwner, parent: null })], [legacy, note(legacy)],
    [damaged, "{"], [closed, note(closed, owner, true)], [present, note(present, owner)],
  ]);
  const found = orphanNotes(identities, notes);
  const keys = (entries: typeof found) => entries.map(entry => entry.key).sort();
  expect(keys(found)).toEqual([local, linked, foreign, legacy, damaged].sort());
  expect(found.find(entry => entry.key === local)).toMatchObject({
    owner, unreadable: false, asks: [{ id: "a1", text: "Which plan?", closedAt: null }],
  });
  expect(found.find(entry => entry.key === damaged)).toEqual({ key: damaged, owner: null, asks: [], unreadable: true });
  expect(found.find(entry => entry.key === legacy)?.owner).toBeNull();
  for (const [products, parents, expected] of [
    [[PRODUCT], [], [local, legacy, damaged]],
    [[], [TRIAGE], [linked, legacy, damaged]],
    [[PRODUCT], [TRIAGE], [local, linked, legacy, damaged]],
    [[], [], [legacy, damaged]],
  ]) {
    expect(keys(orphansFor(found, new Set(products), new Set(parents)))).toEqual(expected!.slice().sort());
  }
});
