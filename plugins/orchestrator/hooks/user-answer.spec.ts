import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { notesPath, readRecord, updateNotes } from "../scripts/lib/record-store";
import { ancestor, sandbox } from "../scripts/lib/process-testdata";
import { whileLockHeld } from "../scripts/lib/lock-process-testdata";
import { identity, CHILD, MANAGER, NOW, SELF } from "../tests/testdata";

test("[REQ-1141] registers the answer hook on AskUserQuestion with a five-second timeout", () => {
  type HookGroup = { matcher?: string; hooks: { type: string; command?: string; timeout?: number }[] };
  const { hooks } = JSON.parse(readFileSync(new URL("./hooks.json", import.meta.url), "utf8")) as {
    hooks: Record<string, HookGroup[]>;
  };
  const routes = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap(group =>
    group.hooks
      .filter(hook => hook.command?.includes("user-answer.ts"))
      .map(hook => ({ event, matcher: group.matcher, hook })),
  ));

  expect(routes).toHaveLength(1);
  const { event, matcher, hook } = routes[0]!;
  expect(event).toBe("PostToolUse");
  expect(matcher).toBeDefined();
  const tool = new RegExp(matcher!);
  expect(tool.test("AskUserQuestion")).toBe(true);
  expect(tool.test("Bash")).toBe(false);
  expect(hook.type).toBe("command");
  expect(hook.timeout).toBe(5);
});

async function withAnswers(run: (setup: {
  s: ReturnType<typeof sandbox>;
  ask: (text: string, key?: string) => void;
  hook: (questions: string[], answers?: Record<string, string>, wrapped?: boolean) => ReturnType<Awaited<ReturnType<typeof ancestor>>["run"]>;
  asks: (key?: string) => NonNullable<ReturnType<typeof readRecord>>["asks"];
}) => Promise<void>) {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    s.identity(identity({ name: "api-manager", pid: a.pid, procStart: a.procStart, cwd: s.root, product: s.root }));
    s.alias(SELF, MANAGER);
    s.identity(identity({ key: CHILD, sessionId: "another-session", name: "worker", role: "child", parent: MANAGER }));
    const ask = (text: string, key = MANAGER) => {
      updateNotes(s.ctx, key, { op: "ask-open", text, where: "api-manager" }, NOW, 0);
    };
    const hook = (questions: string[], answers?: Record<string, string>, wrapped = false) => {
      const toolQuestions = questions.map(question => ({
        question, header: "Choice", options: [{ label: "EU", description: "Europe" }, { label: "US", description: "United States" }],
        multiSelect: answers?.[question] === "EU, US",
      }));
      const response = { questions: toolQuestions, answers };
      return a.run("hooks/user-answer.ts", [], JSON.stringify({
        session_id: SELF, cwd: s.root, hook_event_name: "PostToolUse",
        tool_name: "AskUserQuestion", tool_input: { questions: toolQuestions },
        tool_response: wrapped ? JSON.stringify(response) : response,
      }));
    };
    await run({ s, ask, hook, asks: (key = MANAGER) => readRecord(s.ctx, key)!.asks });
  } finally { await a.stop(); s.cleanup(); }
}

test("[REQ-1108] two questions close their own tags, including grouped IDs and one-layer JSON responses", () =>
  withAnswers(async ({ ask, hook, asks }) => {
    for (const text of ["Which region?", "Which plan?", "What name?", "What time?"]) ask(text);
    ask("This belongs to another session", CHILD);
    const grouped = "Pick the region and plan [a1, a2]";
    const named = "Name this checkout [a3]";
    const result = await hook([grouped, named], { [grouped]: "EU, US", [named]: "My own name, with spaces" }, true);
    expect(result.code).toBe(0);
    expect(asks()).toHaveLength(4);
    for (const [id, answer] of [["a1", "EU, US"], ["a2", "EU, US"], ["a3", "My own name, with spaces"]]) {
      expect(asks().find(a => a.id === id)).toMatchObject({ answer, closedAt: expect.any(Number) });
    }
    expect(asks().find(a => a.id === "a4")).toMatchObject({ answer: null, closedAt: null });
    expect(asks(CHILD)).toMatchObject([{ id: "a1", answer: null, closedAt: null }]);
  }), 30_000);

test("[REQ-1108] an untagged question requires exact text; dismissed, missing and empty answers stay open", () =>
  withAnswers(async ({ ask, hook, asks }) => {
    for (const text of ["Which region?", "Which plan?", "Owner?", "Date?", "Dismiss this?"]) ask(text);

    expect((await hook(["Dismiss this?"])).code).toBe(0);
    const result = await hook(["Which region?", "Which plan", "Owner? [a3]", "Date? [a4]"], {
      "Which region?": "EU", "Which plan": "Basic", "Owner? [a3]": "",
    });
    expect(result.code).toBe(0);
    expect(asks().find(a => a.id === "a1")).toMatchObject({ answer: "EU", closedAt: expect.any(Number) });
    expect(asks().filter(a => a.closedAt === null).map(a => a.id).sort()).toEqual(["a2", "a3", "a4", "a5"]);
  }), 30_000);

test("[REQ-1108] unknown and already closed tags log one line each and do not block a valid answer", () =>
  withAnswers(async ({ s, ask, hook, asks }) => {
    ask("Already settled?");
    ask("Still open?");
    updateNotes(s.ctx, MANAGER, { op: "ask-close", id: "a1", answer: "First answer" }, NOW + 1, 0);
    for (const id of ["a99", "a1"]) {
      const bad = "Discard this [" + id + "]";
      const result = await hook([bad], { [bad]: "Must not replace" });
      expect(result.code).toBe(0);
      const lines = result.stderr.trim().split("\n");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(id);
    }
    const good = "Settle this [a2]";
    expect((await hook([good], { [good]: "Second answer" })).code).toBe(0);
    expect(asks()).toMatchObject([
      { answer: "First answer", closedAt: NOW + 1 },
      { answer: "Second answer", closedAt: expect.any(Number) },
    ]);
  }), 35_000);

test("[REQ-1108] a held record lock preserves the ask, prints a manual close command, and a retry closes it", () =>
  withAnswers(async ({ s, ask, hook, asks }) => {
    const question = "Choose [a1]";
    ask("Which region?");
    const path = notesPath(s.ctx, MANAGER), bytes = readFileSync(path);
    const denied = await whileLockHeld(s, "rec-" + MANAGER, () => hook([question], { [question]: "EU" }));
    expect(denied.code).toBe(0);
    expect(denied.stderr).toContain("ask close");
    expect(denied.stderr).toContain("a1");
    expect(readFileSync(path)).toEqual(bytes);
    expect((await hook([question], { [question]: "EU" })).code).toBe(0);
    expect(asks()).toMatchObject([{ answer: "EU", closedAt: expect.any(Number) }]);
  }), 30_000);

test("[REQ-1108] damaged notes make the hook exit zero with the path and repair, without rewriting bytes", () =>
  withAnswers(async ({ s, ask, hook, asks }) => {
    ask("Which region?");
    const question = "Choose [a1]";
    const path = notesPath(s.ctx, MANAGER), valid = readFileSync(path), damaged = Buffer.from("{broken\r\n");
    writeFileSync(path, damaged);
    const result = await hook([question], { [question]: "EU" });
    expect(result.code).toBe(0);
    expect(result.stderr).toContain(path);
    expect(result.stderr).toMatch(/\bmv\s/);
    expect(readFileSync(path)).toEqual(damaged);

    writeFileSync(path, valid);
    expect((await hook([question], { [question]: "EU" })).code).toBe(0);
    expect(asks()).toMatchObject([{ answer: "EU", closedAt: expect.any(Number) }]);
  }), 30_000);

test("[REQ-1174] a foreign-only tag blocks an exact-text match with the owner's question", () =>
  withAnswers(async ({ s, ask, hook, asks }) => {
    const foreign = "Which region? [worker/a1]";
    ask(foreign);
    ask("Which region?", CHILD);
    const paths = [MANAGER, CHILD].map(key => notesPath(s.ctx, key));
    const before = paths.map(path => readFileSync(path));

    expect((await hook([foreign], { [foreign]: "EU" })).code).toBe(0);
    expect(paths.map(path => readFileSync(path))).toEqual(before);

    const own = "Which region? [a1]";
    expect((await hook([own], { [own]: "US" })).code).toBe(0);
    expect(asks()).toMatchObject([{ id: "a1", text: foreign, answer: "US", closedAt: expect.any(Number) }]);
    expect(readFileSync(paths[1]!)).toEqual(before[1]!);
  }), 40_000);

test("[REQ-1119, REQ-1225] a non-owner cannot close an ask and gets a triage close command", async () => {
  const s = sandbox(), owner = await ancestor(s, SELF);
  let resumed: Awaited<ReturnType<typeof ancestor>> | undefined;
  try {
    s.identity(identity({ name: "api-manager", pid: owner.pid, procStart: owner.procStart, cwd: s.root, product: s.root }));
    s.alias(SELF, MANAGER);
    updateNotes(s.ctx, MANAGER, { op: "ask-open", text: "Which region?", where: "api-manager" }, NOW, 0);
    const path = notesPath(s.ctx, MANAGER), before = readFileSync(path);
    resumed = await ancestor(s, SELF);
    const run = (caller: typeof owner, displayed: string) => {
      const questions = [{ question: displayed, header: "Region", options: [
        { label: "EU", description: "Europe" }, { label: "US", description: "United States" },
      ], multiSelect: false }];
      return caller.run("hooks/user-answer.ts", [], JSON.stringify({
        session_id: SELF, cwd: s.root, hook_event_name: "PostToolUse", tool_name: "AskUserQuestion",
        tool_input: { questions }, tool_response: { questions, answers: { [displayed]: "EU" } },
      }));
    };

    for (const [caller, displayed] of [
      [owner, "Choose [worker/a1]"], [resumed, "Choose [a1]"], [resumed, "Which region?"],
    ] as const) {
      const answer = await run(caller, displayed);
      expect(answer.code).toBe(0);
      if (caller === resumed && displayed.endsWith("[a1]")) {
        expect(answer.stderr).toMatch(/\ba1\b/);
        expect(answer.stderr).toContain("ask close a1 --session " + MANAGER);
        expect(answer.stderr).toMatch(/\btriage\b/i);
      }
      expect(readFileSync(path)).toEqual(before);
    }
    expect((await run(owner, "Choose [a1]")).code).toBe(0);
    expect(readRecord(s.ctx, MANAGER)?.asks).toMatchObject([{ id: "a1", answer: "EU", closedAt: expect.any(Number) }]);
  } finally { if (resumed) await resumed.stop(); await owner.stop(); s.cleanup(); }
}, 40_000);
