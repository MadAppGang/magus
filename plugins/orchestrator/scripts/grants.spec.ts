import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type PendingGrant, type Grants } from "./lib/grants-core";
import { readWorkbook } from "./lib/grants-file";
import { whileLockHeld } from "./lib/lock-process-testdata";
import { ancestor, gitCheckout, runBun, sandbox, type ProcessResult, type Sandbox } from "./lib/process-testdata";
import { productHash } from "./lib/record-store";
import { identity } from "../tests/testdata";

function paths(s: Sandbox, repo: string) {
  const hash = productHash(repo);
  return {
    grants: join(s.ctx.stateDir, "grants", hash + ".json"),
    pending: join(s.ctx.stateDir, "grants", hash + ".pending.json"),
    lock: "grants-" + hash,
  };
}

async function manager(s: Sandbox, repo: string, name: string, role: "manager" | "child" = "manager") {
  const a = await ancestor(s, name);
  const key = "s-" + name;
  let sessionId = name;
  function bind(nextId: string, previousIds: string[] = []) {
    s.identity(identity({ key, name, role, sessionId: nextId, previousIds, product: repo, cwd: repo, pid: a.pid, procStart: a.procStart }));
    s.alias(nextId, key);
    sessionId = nextId;
  }
  bind(name);
  return {
    key,
    stop: a.stop,
    rebind: (nextId: string) => bind(nextId, [sessionId]),
    cli: (verb: string[], dir = repo) => a.run("scripts/grants.ts", [...verb, "--dir", dir], "", { PWD: repo }, sessionId),
    answer(input: PendingGrant["input"], label: string) {
      const answers = Object.fromEntries(input.questions.map(({ question }) => [question, label]));
      return a.run("hooks/user-answer.ts", [], JSON.stringify({
        session_id: sessionId, cwd: repo, hook_event_name: "PostToolUse",
        tool_name: "AskUserQuestion", tool_use_id: "toolu_grant_response",
        tool_input: input, tool_response: { questions: input.questions, answers },
      }), { PWD: repo }, sessionId);
    },
  };
}

function json(result: ProcessResult) {
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout);
}

function replace(path: string, contents: string) {
  writeFileSync(path + ".test-next", contents);
  renameSync(path + ".test-next", path);
}

test("[REQ-1305] consent stays with its repo, show lists the exact power, and revoke does not re-ask", async () => {
  const s = sandbox();
  try {
    const repoA = gitCheckout(s, "repo-a"), repoB = gitCheckout(s, "repo-b");
    const a = await manager(s, repoA, "manager-a");
    try {
      const offered = json(await a.cli(["question"]));
      expect(offered.status).toBe("ask");
      expect(offered.input.questions.flatMap((q: { options: { label: string }[] }) => q.options.map(o => o.label)).sort()).toEqual(["None", "Push a branch"]);
      expect((await a.answer(offered.input, "Push a branch")).code).toBe(0);
      const granted: Grants = JSON.parse(readFileSync(paths(s, repoA).grants, "utf8"));
      expect(granted.grants).toMatchObject([{ id: "push", deploy: null, session: "manager-a", toolUseId: "toolu_grant_response" }]);
      expect(granted.repo).toBe(repoA);
      expect(existsSync(paths(s, repoA).pending)).toBe(false);
      expect(json(await a.cli(["question"]))).toMatchObject({ status: "settled" });

      const shown = await a.cli(["show"]);
      expect(shown.code).toBe(0);
      expect(shown.stdout).toMatch(/routine\.ts[^\n]*\bpush\b/);
      expect(json(await a.cli(["question"], repoB)).status).toBe("ask");
      expect(existsSync(paths(s, repoB).grants)).toBe(false);
      expect(JSON.parse(readFileSync(paths(s, repoB).pending, "utf8")).repo).toBe(repoB);

      expect((await a.cli(["revoke", "merge-own"])).code).toBe(1);
      expect(JSON.parse(readFileSync(paths(s, repoA).grants, "utf8"))).toEqual(granted);
      const revoked = await a.cli(["revoke", "push"]);
      expect(revoked.code).toBe(0);
      expect(revoked.stdout).toContain("push");
      expect(JSON.parse(readFileSync(paths(s, repoA).grants, "utf8"))).toMatchObject({
        grants: [], offered: [{ id: "push" }],
      });
      expect(json(await a.cli(["question"]))).toMatchObject({ status: "settled" });
    } finally { await a.stop(); }
  } finally { s.cleanup(); }
}, 60_000);

test("[REQ-1305] revoke all removes multiple held powers without making them unasked", async () => {
  const s = sandbox();
  try {
    const repo = gitCheckout(s);
    const path = paths(s, repo).grants;
    mkdirSync(join(repo, ".claude", "orchestrator"), { recursive: true });
    writeFileSync(join(repo, ".claude", "orchestrator", "workbook.md"), "## Merge rule\n- Merging deploys production: no\n- Release branch: none\n");
    mkdirSync(join(s.ctx.stateDir, "grants"), { recursive: true });
    const powers = (["push", "merge-own"] as const).map(id => ({ id, deploy: null, at: Date.now() }));
    const state: Grants = { schema: 1, repo, offered: powers,
      grants: powers.map(g => ({ ...g, session: "manager-all", toolUseId: "toolu_all" })) };
    writeFileSync(path, JSON.stringify(state));
    const a = await manager(s, repo, "manager-all");
    try {
      const revoked = await a.cli(["revoke", "all"]);
      expect(revoked.code).toBe(0);
      expect(revoked.stdout).toContain("push");
      expect(revoked.stdout).toContain("merge");
      expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ offered: powers, grants: [] });
      expect(json(await a.cli(["question"]))).toMatchObject({ status: "settled" });
    } finally { await a.stop(); }
  } finally { s.cleanup(); }
}, 45_000);

test("[REQ-1306] two live managers get exactly one question and the loser's pending notice names the winner", async () => {
  const s = sandbox();
  try {
    const repo = gitCheckout(s);
    const a = await manager(s, repo, "manager-first");
    try {
      const b = await manager(s, repo, "manager-second");
      try {
        const replies = (await Promise.all([a.cli(["question"]), b.cli(["question"])])).map(json);
        expect(replies.map(r => r.status).sort()).toEqual(["ask", "pending"]);
        const winner = replies[0].status === "ask" ? 0 : 1;
        const name = ["manager-first", "manager-second"][winner];
        const pending: PendingGrant = JSON.parse(readFileSync(paths(s, repo).pending, "utf8"));
        expect(pending).toMatchObject({ repo, key: [a, b][winner]!.key, sessionId: name, input: replies[winner].input });
        expect(replies[1 - winner]).toEqual({ status: "pending", by: name });
        expect((await [a, b][winner]!.answer(pending.input, "None")).code).toBe(0);
        expect(json(await [b, a][winner]!.cli(["question"]))).toMatchObject({ status: "settled" });
        expect(JSON.parse(readFileSync(paths(s, repo).grants, "utf8"))).toMatchObject({ grants: [], offered: [{ id: "push" }] });
      } finally { await b.stop(); }
    } finally { await a.stop(); }
  } finally { s.cleanup(); }
}, 60_000);

test("[REQ-1306] a pending question belongs to the record key across a session ID change", async () => {
  const s = sandbox();
  try {
    const repo = gitCheckout(s), files = paths(s, repo);
    const a = await manager(s, repo, "same-record");
    try {
      const b = await manager(s, repo, "other-record");
      try {
        const first = json(await a.cli(["question"]));
        expect(first.status).toBe("ask");
        const before = readFileSync(files.pending, "utf8");
        expect(JSON.parse(before)).toMatchObject({ key: a.key, sessionId: "same-record" });

        expect(json(await b.cli(["question"]))).toEqual({ status: "pending", by: "same-record" });
        expect(readFileSync(files.pending, "utf8")).toBe(before);

        a.rebind("same-record-after-clear");
        const resumed = json(await a.cli(["question"]));
        expect(resumed).toEqual({ status: "ask", input: first.input });
        expect(JSON.parse(readFileSync(files.pending, "utf8")).key).toBe(a.key);
        expect(json(await b.cli(["question"]))).toEqual({ status: "pending", by: "same-record" });
        expect(existsSync(files.grants)).toBe(false);
      } finally { await b.stop(); }
    } finally { await a.stop(); }
  } finally { s.cleanup(); }
}, 60_000);

for (const stale of ["dead owner", "owner older than 30 minutes", "unreadable process start"] as const) {
  test(`[REQ-1306] pending question with ${stale} never confuses unreadable with expired`, async () => {
    const s = sandbox();
    try {
      const repo = gitCheckout(s), path = paths(s, repo).pending;
      const a = await manager(s, repo, "first-owner");
      try {
        const b = await manager(s, repo, "next-owner");
        try {
          expect(json(await a.cli(["question"])).status).toBe("ask");
          expect(json(await b.cli(["question"]))).toEqual({ status: "pending", by: "first-owner" });
          const record: PendingGrant = JSON.parse(readFileSync(path, "utf8"));
          if (stale === "dead owner") await a.stop();
          if (stale === "owner older than 30 minutes") replace(path, JSON.stringify({ ...record, at: Date.now() - 31 * 60_000 }));
          if (stale === "unreadable process start") {
            const ps = join(s.bin, "ps");
            renameSync(ps, ps + ".real");
            writeFileSync(ps, "#!/bin/sh\nfor arg in \"$@\"; do\n  case \"$arg\" in *lstart*) exit 70;; esac\ndone\nexec \"$0.real\" \"$@\"\n", { mode: 0o755 });
            const before = readFileSync(path);
            const refused = await b.cli(["question"]);
            if (refused.code === 0) expect(json(refused).status).toBe("pending");
            else expect(refused.stdout).not.toMatch(/"status"\s*:\s*"ask"/);
            expect(readFileSync(path)).toEqual(before);
            expect(existsSync(paths(s, repo).grants)).toBe(false);
            rmSync(ps);
            renameSync(ps + ".real", ps);
            expect(json(await b.cli(["question"]))).toEqual({ status: "pending", by: "first-owner" });
            return;
          }
          expect(json(await b.cli(["question"])).status).toBe("ask");
          expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ key: b.key, sessionId: "next-owner" });
        } finally { await b.stop(); }
      } finally { await a.stop(); }
    } finally { s.cleanup(); }
  }, 60_000);
}

test("[REQ-1307] a busy grants lock writes nothing and a retry asks", async () => {
  const s = sandbox();
  try {
    const repo = gitCheckout(s), files = paths(s, repo);
    const a = await manager(s, repo, "busy-manager");
    try {
      const result = await whileLockHeld(s, files.lock, () => a.cli(["question"]));
      expect(result.code).toBe(4);
      expect(existsSync(files.pending)).toBe(false);
      expect(existsSync(files.grants)).toBe(false);
      expect(json(await a.cli(["question"])).status).toBe("ask");
    } finally { await a.stop(); }
  } finally { s.cleanup(); }
}, 45_000);

for (const bad of ["grants", "pending"] as const) {
  test(`[REQ-1307] a damaged ${bad} file is not replaced by another question`, async () => {
    const s = sandbox();
    try {
      const repo = gitCheckout(s), files = paths(s, repo), path = files[bad];
      const a = await manager(s, repo, "repair-manager");
      try {
        mkdirSync(join(s.ctx.stateDir, "grants"), { recursive: true });
        const broken = "{broken\r\n";
        replace(path, broken);
        const verbs = bad === "grants" ? [["question"], ["show"], ["revoke", "push"]] : [["question"]];
        for (const args of verbs) {
          const result = await a.cli(args);
          expect(result.code).toBe(4);
          expect(result.stdout + result.stderr).toContain(path);
          expect(readFileSync(path, "utf8")).toBe(broken);
        }
        expect(existsSync(files[bad === "grants" ? "pending" : "grants"])).toBe(false);
        rmSync(path);
        expect(json(await a.cli(["question"])).status).toBe("ask");
      } finally { await a.stop(); }
    } finally { s.cleanup(); }
  }, 45_000);
}


const completeWorkbook = [
  "## Merge rule", "- Merging deploys production: no", "- Release branch: none",
  "- Dev deploy command: deploy --env=dev", "- Dev deploy target: dev",
  "- Dev deploy check: where-deploys", "- Dev deploy files: ops",
].join("\n");

test("[REQ-1104] question and show explain a refused explicit deploy, and omit the field when all powers are offered", async () => {
  const s = sandbox();
  try {
    const repo = gitCheckout(s);
    const path = join(repo, ".claude", "orchestrator", "workbook.md");
    mkdirSync(dirname(path), { recursive: true });
    mkdirSync(join(repo, "ops"));
    writeFileSync(path, completeWorkbook.replace("deploy --env=dev", "deploy --env=qa"));
    const a = await manager(s, repo, "offer-manager");
    try {
      const question = json(await a.cli(["question"]));
      expect(question.status).toBe("ask");
      expect(question.notOffered).toContainEqual({ id: "deploy-dev", why: expect.stringMatching(/\S/) });
      expect(question.input.questions[0].options.map((option: { label: string }) => option.label)).not.toContain("Deploy to dev");
      const show = json(await a.cli(["show"]));
      expect(show.notOffered).toEqual(question.notOffered);
      writeFileSync(path, completeWorkbook);
      expect(json(await a.cli(["show"]))).not.toHaveProperty("notOffered");
      const allowed = json(await a.cli(["question"]));
      expect(allowed.status).toBe("ask");
      expect(allowed).not.toHaveProperty("notOffered");
      expect(allowed.input.questions[0].options.map((option: { label: string }) => option.label)).toContain("Deploy to dev");
    } finally { await a.stop(); }
  } finally { s.cleanup(); }
}, 60_000);

for (const situation of ["no session ID", "child"] as const) {
  test(`[REQ-1106] a question is settled even with ${situation} when no offer is open`, async () => {
    const s = sandbox();
    try {
      const repo = gitCheckout(s);
      const files = paths(s, repo);
      const a = situation === "no session ID" ? null : await manager(s, repo, "question-caller", "child");
      const ask = () => a ? a.cli(["question"]) : runBun(s, "scripts/grants.ts", ["question", "--dir", repo]);
      try {
        expect((await ask()).code).toBe(1);
        expect(existsSync(files.pending)).toBe(false);
        expect(existsSync(files.grants)).toBe(false);
        mkdirSync(dirname(files.grants), { recursive: true });
        const state: Grants = { schema: 1, repo, offered: [{ id: "push", deploy: null, at: Date.now() }], grants: [] };
        const saved = JSON.stringify(state);
        writeFileSync(files.grants, saved);
        expect(json(await ask())).toMatchObject({ status: "settled" });
        expect(existsSync(files.pending)).toBe(false);
        expect(readFileSync(files.grants, "utf8")).toBe(saved);
      } finally { await a?.stop(); }
    } finally { s.cleanup(); }
  }, 60_000);
}

test("[REQ-1128] a bound manager can ask when ps returns no process rows", async () => {
  const s = sandbox();
  try {
    const repo = gitCheckout(s);
    const files = paths(s, repo);
    const a = await manager(s, repo, "recorded-asker");
    try {
      const ps = join(s.bin, "ps");
      rmSync(ps);
      writeFileSync(ps, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

      const question = json(await a.cli(["question"]));
      expect(question.status).toBe("ask");
      expect(question.input.questions[0].options.map((option: { label: string }) => option.label)).toContain("Push a branch");
      expect(JSON.parse(readFileSync(files.pending, "utf8"))).toMatchObject({
        repo, key: a.key, sessionId: "recorded-asker", input: question.input,
      });
      expect(existsSync(files.grants)).toBe(false);

      rmSync(files.pending);
      const state: Grants = { schema: 1, repo, offered: [{ id: "push", deploy: null, at: Date.now() }], grants: [] };
      const saved = JSON.stringify(state);
      writeFileSync(files.grants, saved);
      expect(json(await a.cli(["question"]))).toEqual({ status: "settled" });
      expect(existsSync(files.pending)).toBe(false);
      expect(readFileSync(files.grants, "utf8")).toBe(saved);
    } finally { await a.stop(); }
  } finally { s.cleanup(); }
}, 60_000);

for (const broken of ["dangling workbook link", "dangling directory link", "non-directory component"] as const) {
  test(`[REQ-1105] readWorkbook distinguishes a ${broken} from a missing workbook`, () => {
    const s = sandbox();
    try {
      const repo = gitCheckout(s);
      const dir = join(repo, ".claude", "orchestrator");
      const path = join(dir, "workbook.md");
      expect(readWorkbook(repo)).toBeNull();
      const component = broken === "dangling workbook link" ? path : dir;
      mkdirSync(dirname(component), { recursive: true });
      if (broken === "non-directory component") writeFileSync(component, "");
      else symlinkSync(join(s.root, "missing-target"), component);
      expect(() => readWorkbook(repo)).toThrow();
      rmSync(component);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path, completeWorkbook);
      expect(readWorkbook(repo)).toBe(completeWorkbook);
    } finally { s.cleanup(); }
  });
}
