import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { grantQuestion, offersFor } from "../scripts/lib/grants-core";
import { notesPath, productHash, readRecord, updateNotes } from "../scripts/lib/record-store";
import { ancestor, gitCheckout, sandbox } from "../scripts/lib/process-testdata";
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
      const response = { questions: toolQuestions, answers: answers ?? {}, annotations: {} };
      return a.run("hooks/user-answer.ts", [], JSON.stringify({
        session_id: SELF, cwd: s.root, hook_event_name: "PostToolUse",
        tool_name: "AskUserQuestion", tool_input: response,
        tool_response: wrapped ? JSON.stringify(response) : response,
      }));
    };
    await run({ s, ask, hook, asks: (key = MANAGER) => readRecord(s.ctx, key)!.asks });
  } finally { await a.stop(); s.cleanup(); }
}

test("[REQ-1108, REQ-1160] two questions close their own tags, including grouped IDs and one-layer JSON responses", () =>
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
      const submission = { questions, answers: { [displayed]: "EU" }, annotations: {} };
      return caller.run("hooks/user-answer.ts", [], JSON.stringify({
        session_id: SELF, cwd: s.root, hook_event_name: "PostToolUse", tool_name: "AskUserQuestion",
        tool_input: submission, tool_response: submission,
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
type GrantRole = "manager" | "triage" | "child";
type GrantAnswerOptions = {
  responseFields?: Record<string, unknown>;
  otherProcess?: boolean;
  sessionId?: string;
  ordinary?: { text: string; choice: string; position: 0 | 1 };
};

async function withGrantAnswer(role: GrantRole, body: (data: {
  repo: string;
  pending: string;
  saved: string;
  answer: (choice?: string, changeDescription?: boolean, options?: GrantAnswerOptions) =>
    Promise<{ code: number; stdout: string; stderr: string }>;
  openAsk: (text: string) => string;
  asks: () => NonNullable<ReturnType<typeof readRecord>>["asks"];
  setRole: (role: GrantRole) => void;
  setPendingOwner: (key: string, sessionId: string, at?: number) => void;
}) => Promise<void>) {
  const s = sandbox();
  let owner: Awaited<ReturnType<typeof ancestor>> | undefined;
  try {
    const repo = gitCheckout(s);
    const a = owner = await ancestor(s, SELF);
    const setRole = (next: GrantRole) => {
      s.identity(identity({
        role: next, pid: a.pid, procStart: a.procStart, cwd: repo, product: repo,
        previousIds: ["prior0001"],
      }));
      s.alias(SELF, MANAGER);
    };
    setRole(role);
    const dir = join(s.ctx.stateDir, "grants");
    mkdirSync(dir);
    const hash = productHash(repo);
    const pending = join(dir, hash + ".pending.json"), saved = join(dir, hash + ".json");
    const offers = offersFor("## Merge rule\n- Merging deploys production: no\n- Release branch: none\n");
    const { questions } = grantQuestion(repo, offers);
    const question = questions[0]!.question;
    const setPendingOwner = (key: string, sessionId: string, at = Date.now()) => writeFileSync(pending, JSON.stringify({
      schema: 1, repo, key, sessionId, pid: a.pid, procStart: a.procStart, at,
      offers, input: { questions },
    }));
    setPendingOwner(MANAGER, SELF);
    const answer = async (choice?: string, changeDescription = false, options?: GrantAnswerOptions) => {
      const shown = structuredClone(questions);
      if (changeDescription) shown[0]!.options[0]!.description += " to a different destination";
      const answers: Record<string, string> = choice === undefined ? {} : { [question]: choice };
      if (options?.ordinary) {
        const { text, choice, position } = options.ordinary;
        shown.splice(position, 0, {
          question: text, header: "Region", multiSelect: false,
          options: [{ label: "EU", description: "Europe" }, { label: "US", description: "United States" }],
        });
        answers[text] = choice;
      }
      const submission = { questions: shown, answers, annotations: {} };
      const sessionId = options?.sessionId ?? SELF;
      const input = JSON.stringify({
        session_id: sessionId, cwd: repo, hook_event_name: "PostToolUse",
        tool_name: "AskUserQuestion", tool_use_id: "toolu_grant0001",
        tool_input: submission,
        tool_response: { ...submission, ...options?.responseFields },
      });
      if (!options?.otherProcess) return a.run("hooks/user-answer.ts", [], input, {}, sessionId);
      const other = await ancestor(s, sessionId);
      try {
        return await other.run("hooks/user-answer.ts", [], input);
      } finally { await other.stop(); }
    };
    const asks = () => readRecord(s.ctx, MANAGER)!.asks;
    const openAsk = (text: string) => {
      updateNotes(s.ctx, MANAGER, { op: "ask-open", text, where: "api-manager" }, NOW, 0);
      return asks().find(ask => ask.text === text)!.id;
    };
    await body({ repo, pending, saved, answer, setRole, setPendingOwner, asks, openAsk });
  } finally {
    if (owner) await owner.stop();
    s.cleanup();
  }
}

for (const scenario of ["child", "changed description", "another session", "triage"] as const) {
  test("[REQ-1400, REQ-1160, REQ-1162] checks grant provenance: " + scenario, () =>
    withGrantAnswer(scenario === "child" || scenario === "triage" ? scenario : "manager",
      async ({ repo, pending, saved, answer, setRole, setPendingOwner }) => {
        if (scenario === "another session") setPendingOwner("l-000000000004", "other0001");
        if (scenario !== "triage") {
          const before = readFileSync(pending);
          const refusal = await answer("Push a branch", scenario === "changed description");
          expect(refusal.code).toBe(0);
          const reasons = {
            child: "only a manager or triage asks this question",
            "changed description": "the question was not shown word for word as grants.ts made it",
            "another session": "another session asks this question now",
          };
          expect(grantAnswerContext(refusal.stdout)).toContain("Nothing was granted: " + reasons[scenario]);
          expect(existsSync(saved)).toBe(false);
          expect(readFileSync(pending)).toEqual(before);
          if (scenario === "child") setRole("manager");
          // A cleared context keeps the record key even though the pending question has the old ID.
          if (scenario === "another session") setPendingOwner(MANAGER, "prior0001");
        }

        const choice = scenario === "triage" ? "Push a branch, Merge its own green PR" : "Push a branch";
        expect((await answer(choice)).code).toBe(0);
        expect(existsSync(pending)).toBe(false);
        const stored = JSON.parse(readFileSync(saved, "utf8"));
        expect(stored.schema).toBe(1);
        expect(stored.repo).toBe(repo);
        expect(stored.offered.map((o: { id: string }) => o.id).sort()).toEqual(["merge-own", "push"]);
        expect(stored.grants.map((g: { id: string }) => g.id).sort())
          .toEqual(scenario === "triage" ? ["merge-own", "push"] : ["push"]);
        for (const grant of stored.grants) {
          expect(grant).toMatchObject({ deploy: null, at: expect.any(Number), session: SELF, toolUseId: "toolu_grant0001" });
        }
      }), 45_000);
}

function grantAnswerContext(stdout: string): string {
  const output = JSON.parse(stdout).hookSpecificOutput;
  expect(output.hookEventName).toBe("PostToolUse");
  return output.additionalContext;
}

for (const position of [0, 1] as const) {
  test(`[REQ-1191] a grant question ${position === 0 ? "after" : "before"} an ordinary question grants nothing but closes the ordinary ask`, () =>
    withGrantAnswer("manager", async ({ pending, saved, answer, openAsk, asks }) => {
      const id = openAsk("Which region?");
      const before = readFileSync(pending);
      expect(asks().find(ask => ask.id === id)?.closedAt).toBeNull();

      const mixed = await answer("Push a branch", false, {
        ordinary: { text: `Which region? [${id}]`, choice: "EU", position },
      });
      expect(mixed.code).toBe(0);
      expect(grantAnswerContext(mixed.stdout)).toContain("Nothing was granted: the question was not shown word for word");
      expect(existsSync(saved)).toBe(false);
      expect(readFileSync(pending)).toEqual(before);
      expect(asks().find(ask => ask.id === id)).toMatchObject({ answer: "EU", closedAt: expect.any(Number) });

      const submitted = await answer("Push a branch");
      expect(submitted.code).toBe(0);
      expect(submitted.stdout).not.toContain("Nothing was granted:");
      expect(JSON.parse(readFileSync(saved, "utf8")).grants.map((grant: { id: string }) => grant.id)).toEqual(["push"]);
      expect(existsSync(pending)).toBe(false);
    }), 45_000);
}

test("[REQ-1161] a powers answer without a pending question reports the repo and grants nothing", () =>
  withGrantAnswer("manager", async ({ repo, pending, saved, answer, setPendingOwner }) => {
    unlinkSync(pending);
    const unbound = await answer("Push a branch", false, { sessionId: "unbound01", otherProcess: true });
    expect(unbound.code).toBe(0);
    const unboundOutput = unbound.stdout.trim() ? JSON.parse(unbound.stdout) : {};
    expect(unboundOutput.hookSpecificOutput?.additionalContext ?? "").toBe("");
    expect(existsSync(pending)).toBe(false);
    expect(existsSync(saved)).toBe(false);

    const refusal = await answer("Push a branch");
    expect(refusal.code).toBe(0);
    const prefix = `Nothing was granted: no session is asking about ${repo} now:`;
    const context = grantAnswerContext(refusal.stdout).trim();
    expect(context).toContain(prefix);
    expect(context.split(prefix)[1]?.trim()).toBeTruthy();
    expect(existsSync(pending)).toBe(false);
    expect(existsSync(saved)).toBe(false);

    setPendingOwner(MANAGER, SELF);
    const accepted = await answer("Push a branch");
    expect(accepted.code).toBe(0);
    expect(accepted.stdout).not.toContain("Nothing was granted:");
    expect(JSON.parse(readFileSync(saved, "utf8")).grants.map((grant: { id: string }) => grant.id)).toEqual(["push"]);
    expect(existsSync(pending)).toBe(false);
  }), 45_000);

test("[REQ-1163] the asker can answer its own unreplaced question after 30 minutes", () =>
  withGrantAnswer("manager", async ({ pending, saved, answer, setPendingOwner }) => {
    setPendingOwner(MANAGER, SELF, Date.now() - 31 * 60_000);
    const accepted = await answer("Push a branch");
    expect(accepted.code).toBe(0);
    expect(accepted.stdout).not.toContain("Nothing was granted:");
    expect(JSON.parse(readFileSync(saved, "utf8")).grants.map((grant: { id: string }) => grant.id)).toEqual(["push"]);
    expect(existsSync(pending)).toBe(false);
  }), 45_000);

for (const [label, choice] of [["with answers", "Push a branch"], ["without answers", undefined]] as const) {
  test("[REQ-1150] an extra response field is not a submission " + label, () =>
    withGrantAnswer("manager", async ({ pending, saved, answer }) => {
      const before = readFileSync(pending);
      const refused = await answer(choice, false, {
        responseFields: { extra: true, ...(choice === undefined ? { answers: undefined } : {}) },
      });

      expect(refused.code).toBe(0);
      expect(grantAnswerContext(refused.stdout)).toContain("Nothing was granted: the question was not submitted.");
      expect(existsSync(saved)).toBe(false);
      expect(readFileSync(pending)).toEqual(before);

      const submitted = await answer("Push a branch");
      expect(submitted.code).toBe(0);
      expect(submitted.stdout).not.toContain("Nothing was granted:");
      expect(JSON.parse(readFileSync(saved, "utf8")).grants.map((grant: { id: string }) => grant.id)).toEqual(["push"]);
      expect(existsSync(pending)).toBe(false);
    }), 45_000);
}

test("[REQ-1151] a grant answer from another process reports the live owner and changes nothing", () =>
  withGrantAnswer("manager", async ({ pending, saved, answer }) => {
    const before = readFileSync(pending);
    const refused = await answer("Push a branch", false, { otherProcess: true });

    expect(refused.code).toBe(0);
    const context = grantAnswerContext(refused.stdout);
    expect(context).toContain("Nothing was granted:");
    expect(context).toMatch(/another (?:live )?(?:process|session)|other process|live owner|still (?:running|live)|owns (?:it|this (?:session|record))/i);
    expect(existsSync(saved)).toBe(false);
    expect(readFileSync(pending)).toEqual(before);

    expect((await answer("Push a branch")).code).toBe(0);
    expect(JSON.parse(readFileSync(saved, "utf8")).grants.map((grant: { id: string }) => grant.id)).toEqual(["push"]);
    expect(existsSync(pending)).toBe(false);
  }), 45_000);

for (const choice of ["None", "Push a branch, None", "Push a branch, also force it"]) {
  test("[REQ-1401, REQ-1162] never records a grant for: " + choice, () =>
    withGrantAnswer("manager", async ({ pending, saved, answer }) => {
      if (choice === "None") {
        const before = readFileSync(pending);
        const dismissed = await answer();
        expect(dismissed.code).toBe(0);
        expect(grantAnswerContext(dismissed.stdout)).toContain("Nothing was granted: the question came back without an answer");
        expect(existsSync(saved)).toBe(false);
        expect(readFileSync(pending)).toEqual(before);
      }

      const settled = await answer(choice);
      expect(settled.code).toBe(0);
      expect(existsSync(pending)).toBe(false);
      if (choice.includes("None")) {
        const stored = JSON.parse(readFileSync(saved, "utf8"));
        expect(stored.grants).toEqual([]);
        expect(stored.offered.map((o: { id: string }) => o.id).sort()).toEqual(["merge-own", "push"]);
        expect(settled.stdout).not.toContain("not one of the options");
      } else {
        expect(grantAnswerContext(settled.stdout)).toContain("Nothing was granted: that answer was not one of the options.");

        if (existsSync(saved)) expect(JSON.parse(readFileSync(saved, "utf8")).grants).toEqual([]);
      }
    }), 40_000);
}
