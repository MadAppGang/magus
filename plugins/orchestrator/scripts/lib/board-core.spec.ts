import { expect, test } from "bun:test";
import { join } from "node:path";
import { boardModel, renderBoard, taskState, type BoardModel } from "./board-core";
import { record, row, NOW, TRIAGE, MANAGER, CHILD, PRODUCT } from "../../tests/testdata";

const empty = (): BoardModel => ({ asks: [], releaseBlocks: [], groups: [], moves: [], unreadable: [] });
const ask = (n: number) => ({ id: "a" + n, who: "planner", text: "Choose region " + n, where: "triage", since: NOW + n, ended: false });
const textAt = (m: BoardModel, columns: number, rows: number) => renderBoard(m, { columns, rows }, NOW + 60_000).map(l => l.text);
const session = (patch: Partial<ReturnType<typeof record>> = {}) =>
  ({ ...record(), ...patch });
const openAsk = (n: number) => ({ id: "a" + n, text: "Choose region " + n, where: "setup", since: NOW + n, closedAt: null, answer: null });
const triage = () => session({ key: TRIAGE, role: "triage", name: "triage", parent: null });
const needs = (text: string) => ({ from: "self" as const, who: "setup", text });

test("[REQ-1150] state classification uses case-insensitive ordered prefixes", () => {
  const cases = [
    ["DoNe, confirmed", "done"], ["Moved elsewhere", "done"], ["Dropped (blocked)", "done"],
    ["YOU can choose", "you"], ["Waiting on YOU: reply", "you"], ["waiting for you", "you"],
    ["waiting on the user", "you"], ["In Progress: build", "running"], ["Waiting for CI", "waiting"],
    ["BLOCKED by review", "waiting"], ["not done", "next"], ["", "next"], ["queued", "next"],
  ] as const;
  expect(cases.map(([state]) => taskState(state))).toEqual(cases.map(([, result]) => result));
});

test("[REQ-1151] three asks outrank 98 tasks, and group headers outrank task lines", () => {
  const m: BoardModel = {
    ...empty(), asks: [ask(1), ask(2), ask(3)],
    releaseBlocks: ["First gate", "Second gate", "Third gate"].map(text => ({ repo: PRODUCT, who: "planner", text })),
    groups: [
      { label: "First workstream", activity: "working", total: 98, done: 0, filed: 0,
        tasks: Array.from({ length: 98 }, (_, i) => ({ step: "Build item " + (i + 1), state: "running" as const })) },
      { label: "Second workstream", activity: "idle", total: 0, done: 0, filed: 0, tasks: [] },
    ],
    moves: [{ at: NOW, who: "planner", step: "Previous move", from: "next", to: "running" }],
  };
  const lines = textAt(m, 140, 10);
  expect(lines).toHaveLength(10);
  expect(lines[0]).toContain("3 questions wait for you");
  expect(lines.slice(1, 4)).toEqual(m.asks.map(a => `[${a.id}] ${a.who}: ${a.text} → ${a.where}`));
  expect(lines[4]).toContain("First gate");
  expect(lines[5]).toContain("+2 release blocks");
  expect(lines[6]).toContain("First workstream");
  expect(lines[7]).toContain("Second workstream");
  expect(lines[8]).toContain("Build item 1");
  expect(lines[9]).toBe("+97 open tasks");
  expect(lines.join("\n")).not.toMatch(/Second gate|Third gate|Previous move/);
});

test("[REQ-1151] nine asks in ten lines show six asks and a three-ask overflow notice", () => {
  const m = { ...empty(), asks: Array.from({ length: 9 }, (_, i) => ask(i + 1)) };
  const lines = textAt(m, 100, 10);
  expect(lines[0]).toContain("9 questions wait for you");
  expect(lines.slice(1, 7)).toEqual(m.asks.slice(0, 6).map(a => `[${a.id}] ${a.who}: ${a.text} → ${a.where}`));
  expect(lines[7]).toBe("+3 more: make this pane taller, or ask triage for the list");
  expect(lines.join("\n")).not.toContain("[a7]");
  const short = textAt({ ...m, asks: m.asks.slice(0, 3) }, 100, 4);
  expect(short[0]).toContain("3 questions wait for you");
  expect(short.slice(1)).toEqual(["[a1] planner: Choose region 1 → triage"]);
});

test("[REQ-1152] wide text uses display cells, controls become spaces, and destinations survive long questions", () => {
  const m = { ...empty(), asks: [{ ...ask(1), text: "東\x1b[31m\n西\t" + "界".repeat(80), where: "answer-here" }] };
  const lines = textAt(m, 52, 4);
  expect(lines[1]).toMatch(/^\[a1\] planner: 東/);
  expect(lines[1]).toContain("→ answer-here");
  expect(lines.join("")).not.toMatch(/[\x00-\x1f\x7f]/);
  const control = textAt({ ...m, asks: [{ ...ask(1), text: "東\n西\t北\x07南" }] }, 100, 4);
  expect(control[1]).toContain("東 西 北 南");
  for (const [columns, rows] of [[1, 1], [20, 3], [52, 4]]) {
    const narrow = textAt(m, columns!, rows!);
    expect(narrow.length).toBeGreaterThan(0);
    expect(narrow.length).toBeLessThanOrEqual(rows!);
    expect(narrow.every(line => Bun.stringWidth(line) <= columns!)).toBe(true);
  }
  expect(textAt(m, 100, 1)).toEqual(["1 question waits for you"]);
});

test("[REQ-1153] explicit asks suppress the same row's own need but keep separate child and ended lines", () => {
  const endedKey = "s-completed01";
  const records = [triage(),
    session({ key: MANAGER, role: "manager", name: "setup", asks: [openAsk(3), { ...openAsk(4), closedAt: NOW + 40, answer: "west" }] }),
    session({ key: CHILD, role: "child", parent: MANAGER, name: "database" }),
    session({ key: endedKey, role: "manager", name: "previous", state: "done", doneAt: NOW, asks: [openAsk(1)] }),
  ];
  const rows = [
    row({ key: MANAGER, name: "setup", label: "setup", needsYou: true,
      needs: [needs("Do not duplicate"), { from: "child", who: "database", text: "Choose storage" }] }),
    row({ key: endedKey, name: "previous", label: "previous", ended: true, status: "done" }),
  ];
  const live = new Map(records.map(({ key }) => [key, { live: key !== endedKey }]));
  const input = {
    triageKey: TRIAGE, records, rows, blocks: [], live, known: true, orphans: [], damaged: [],
  } satisfies Parameters<typeof boardModel>[0];
  const model = boardModel(input);
  expect(model.asks).toHaveLength(3);
  expect(model.asks.filter(a => a.id !== null).map(a => a.id)).toEqual(["a1", "a3"]);
  expect(model.asks.find(a => a.id === "a1")).toMatchObject({ ended: true, who: "previous" });
  expect(model.asks.find(a => a.id === null)).toMatchObject({ where: "setup" });
  const lines = textAt(model, 140, 20).join("\n");
  expect(lines).toContain("database stopped: Choose storage");
  expect(lines).toContain("previous (session ended): Choose region 1");
  expect(lines).not.toMatch(/Do not duplicate|Choose region 4/);
  const withoutExplicit = boardModel({
    ...input, records: records.map(r => r.key === MANAGER ? { ...r, asks: [] } : r),
  });
  expect(withoutExplicit.asks.some(a => a.text.includes("Do not duplicate"))).toBe(true);
});

test("[REQ-1154] damaged notes and unknown liveness warn instead of reporting a clean empty board", () => {
  const base = {
    triageKey: TRIAGE, records: [triage()], rows: [], blocks: [],
    live: new Map([[TRIAGE, { live: true }]]), known: true, orphans: [], damaged: [],
  } satisfies Parameters<typeof boardModel>[0];
  expect(textAt(boardModel(base), 150, 10)[0]).toBe("Nothing waits for you");
  const damaged = session({ key: MANAGER, name: "setup", notesUnreadable: true });
  const model = boardModel({ ...base, records: [...base.records, damaged], live: new Map(), known: false });
  expect(model.unreadable).toHaveLength(2);
  expect(model.unreadable).toContain("which sessions run");
  expect(model.unreadable.some(s => s.endsWith("'s questions"))).toBe(true);
  const title = textAt(model, 150, 10)[0]!;
  expect(title).toMatch(/0 questions wait for you; could not read .+ \+1/);
  expect(title).not.toContain("Nothing waits for you");
});

test("[REQ-1210] the board title names unreadable tasks and holds only when the progress flag is set", () => {
  const manager = session({ key: MANAGER, name: "setup", ticket: null, parent: TRIAGE });
  const input = {
    triageKey: TRIAGE, rows: [row({ key: MANAGER, name: "setup", label: "setup", ticket: null })],
    blocks: [], live: new Map([[TRIAGE, { live: true }], [MANAGER, { live: true }]]),
    known: true, orphans: [], damaged: [],
  } satisfies Omit<Parameters<typeof boardModel>[0], "records">;
  const title = (progressUnreadable: boolean) => textAt(boardModel({
    ...input, records: [triage(), { ...manager, progressUnreadable }],
  }), 150, 10)[0];

  const unreadable = title(true);
  expect(unreadable).toContain("could not read setup's tasks and holds");
  expect(unreadable).not.toContain("Nothing waits for you");
  expect(title(false)).toBe("Nothing waits for you");
});

test("[REQ-1155] exact repo keys, setter membership and stored product admit blocks; repo prefixes do not", () => {
  const main = PRODUCT;
  const prefixOnly = join(PRODUCT, "..", "second");
  const second = join(PRODUCT, "..", "second-service");
  const unrelated = join(PRODUCT, "..", "unrelated");
  const foreignSetter = { key: "l-000000000004", name: "outside", product: unrelated, triage: null };
  const memberSetter = { key: MANAGER, name: "setup", product: null, triage: null };
  const previousSetter = { key: "l-000000000005", name: "previous", product: main, triage: null };
  type ReleaseBlocks = Parameters<typeof boardModel>[0]["blocks"][number];
  type ReleaseBlock = ReleaseBlocks["blocks"][number];
  const block = (id: string, text: string, by: ReleaseBlock["by"] = foreignSetter): ReleaseBlock =>
    ({ id, text, by, since: NOW, lifted: null });
  const makeBlocks = (repo: string, ...blocks: ReleaseBlock[]): ReleaseBlocks => ({ schema: 1, repo, blocks });
  const records = [
    { ...triage(), product: main, cwd: main },
    session({ key: MANAGER, name: "setup", role: "manager", parent: TRIAGE, product: main, cwd: main,
      tasks: [{ n: 1, step: "Stale step", who: "setup", state: "blocked" }],
      filed: [{ at: NOW, job: "setup", ticket: "ABC-12", url: null }],
      moves: [1, 6, 3, 2, 5, 4].map(i => ({ at: NOW + i, step: "Move #" + i, from: "next", to: "running" })) }),
    session({ key: CHILD, name: "database", role: "child", parent: MANAGER, product: main, cwd: second }),
  ];
  const model = boardModel({ triageKey: TRIAGE, records, rows: [
    row({ key: MANAGER, name: "setup", label: "setup", status: "working",
      tasks: ["In progress", "Done", "Waiting on you"].map((state, i) => ({ n: i + 1, step: "Step " + i, who: "setup", state })) }),
    row({ key: CHILD, name: "database", label: "database", role: "child" }),
  ], blocks: [
    makeBlocks(main, block("b1", "Main gate")),
    makeBlocks(prefixOnly, block("b1", "Prefix-only gate")),
    { schema: 1, repo: second, blocks: [
      block("b1", "Database gate"),
      { ...block("b2", "Lifted gate"), lifted: { by: "setup", why: "cleared", at: NOW } },
    ] },
    makeBlocks(unrelated, block("b1", "Unrelated gate"), block("b2", "Member's gate", memberSetter),
      { ...block("b3", "Earlier product gate", previousSetter), since: NOW - 365 * 24 * 60 * 60 * 1_000 }),
  ], live: new Map(records.map(({ key }) => [key, { live: true }])),
  known: true, orphans: [], damaged: [] });
  expect(model.releaseBlocks.map(b => b.text).sort()).toEqual(["Database gate", "Earlier product gate", "Main gate", "Member's gate"]);
  expect(model.groups).toHaveLength(1);
  expect(model.groups[0]).toMatchObject({ done: 1, total: 3, filed: 1, tasks: [{ step: "Step 0", state: "running" }, { step: "Step 2", state: "you" }] });
  expect(model.moves.map(m => m.step)).toEqual([6, 5, 4, 3, 2, 1].map(i => "Move #" + i));
  const rendered = textAt(model, 160, 30).join("\n");
  expect([...(rendered.match(/Move #\d/g) ?? [])]).toEqual([6, 5, 4, 3, 2].map(i => "Move #" + i));
});

test("[REQ-1192] a session in a submodule sees its repo block but not a superproject block", () => {
  const home = PRODUCT;
  const superproject = join(PRODUCT, "..", "superproject");
  const submodule = join(superproject, ".git", "modules", "nested");

  const records = [
    { ...triage(), product: home, cwd: home },
    session({ key: MANAGER, role: "manager", parent: TRIAGE, product: home, cwd: submodule }),
  ];
  const by = { key: "l-000000000090", name: "outside", product: null, triage: null };
  const model = boardModel({
    triageKey: TRIAGE, records, rows: [row({ key: MANAGER })],
    live: new Map(records.map(({ key }) => [key, { live: true }])),
    known: true, orphans: [], damaged: [],
    blocks: [
      { schema: 1, repo: superproject, blocks: [{ id: "b1", text: "Superproject gate", by, since: NOW, lifted: null }] },
      { schema: 1, repo: submodule, blocks: [{ id: "b1", text: "Submodule gate", by, since: NOW, lifted: null }] },
    ],
  });
  expect(model.releaseBlocks.map(({ text }) => text)).toEqual(["Submodule gate"]);
});

test("[REQ-1193] a block follows its stored triage key after the setter disappears", () => {
  const setter = { key: "l-000000000091", name: "departed setter", product: null };
  const model = boardModel({
    triageKey: TRIAGE, records: [triage()], rows: [],
    live: new Map([[TRIAGE, { live: true }]]), known: true, orphans: [], damaged: [],
    blocks: [{
      schema: 1, repo: join(PRODUCT, "..", "other-repo"), blocks: [
        { id: "b1", text: "Our former setter", by: { ...setter, triage: TRIAGE }, since: NOW, lifted: null },
        { id: "b2", text: "Their former setter", by: { ...setter, triage: "t-000000000099" }, since: NOW, lifted: null },
        { id: "b3", text: "No stored family", by: { ...setter, triage: null }, since: NOW, lifted: null },
      ],
    }],
  });
  expect(model.releaseBlocks.map(({ text }) => text)).toEqual(["Our former setter"]);
});

test("[REQ-1152] combining marks cannot exceed four code points per available cell", () => {
  const text = "A" + "\u0301".repeat(2_000);
  const lines = textAt({ ...empty(), asks: [{ ...ask(1), text }] }, 60, 4);
  expect(lines[1]).toMatch(/^\[a1\] planner: /);
  expect(lines[1]).toContain("→ triage");
  for (const line of lines) {
    expect(Bun.stringWidth(line)).toBeLessThanOrEqual(60);
    expect(Array.from(line).length).toBeLessThanOrEqual(4 * 60);
  }
});

test("[REQ-1151] a cut manager section counts omitted managers before showing tasks", () => {
  const m: BoardModel = {
    ...empty(),
    groups: Array.from({ length: 4 }, (_, i) => ({
      label: "Workstream " + (i + 1), activity: "working", done: 0, total: 1, filed: 0,
      tasks: [{ step: "Open item " + (i + 1), state: "running" }],
    })),
  };
  const lines = textAt(m, 100, 3);
  expect(lines).toHaveLength(3);
  expect(lines[1]).toContain("Workstream 1");
  expect(lines[2]).toBe("+3 managers");
  expect(lines.join("\n")).not.toContain("Open item");
});
