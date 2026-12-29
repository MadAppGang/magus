import { afterEach, expect, test } from "bun:test";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expectPushSettings, seedPushDecision } from "./lib/testdata/grant-launch";
import { managerSpace, mutateSim, until, json, type ManagerSpace } from "./lib/child-process-testdata";
import { collect, pluginRoot, runBun, script, spawnBun } from "./lib/process-testdata";
import { lockPathFor, NO_KIND_LABEL } from "./lib/window";
import { panesOf, simAgentScreen, simRunner } from "./lib/testdata/herdr-sim";
import { deliveryPaths, type DeliveryState } from "./lib/deliver-core.ts";
import { lowPaneScreen } from "./lib/testdata/low-pane-screen";
import { identity, MANAGER } from "../tests/testdata";
const contexts: ManagerSpace[] = [];
const space = async () => { const c = await managerSpace(); contexts.push(c); return c; };
afterEach(async () => { for (const c of contexts.splice(0)) await c.cleanup(); });
const start = (c: ManagerSpace, extra: string[] = [], env: Record<string, string> = {}, cap?: number) =>
  collect(spawnBun(c.s, "scripts/ticket-window.ts", ["--dir", c.dir, "--name", "new-window", "--colour", "green", ...extra], env), "", cap);
function stored(c: ManagerSpace) {
  writeFileSync(join(c.s.ctx.stateDir, "config.json"), JSON.stringify({ schema: 1, multiplexer: "herdr", multiplexerAnsweredAt: 1 }));
}
const claims = (c: ManagerSpace) => readdirSync(join(c.s.ctx.stateDir, "claims"));
const tabCreates = (c: ManagerSpace) => c.s.calls().filter(a => a[0] === "tab" && a[1] === "create");
const startOnly = ["--management-only", "--no-wait"];
const noHerdr = { HERDR_ENV: "", HERDR_PANE_ID: "", HERDR_WORKSPACE_ID: "", HERDR_TAB_ID: "", HERDR_SOCKET_PATH: "" };
const tmuxEnv = { ...noHerdr, TMUX: "/tmp/qa-tmux/socket,123,3", TMUX_PANE: "%4" };

function testTmux(c: ManagerSpace) {
  const file = join(c.s.bin, "tmux");
  writeFileSync(file, "#!" + process.execPath + " --no-env-file\n" + [
    "import { appendFileSync } from 'node:fs';",
    "const args = process.argv.slice(2);",
    "const verb = args[0];",
    "if (verb === 'capture-pane') { console.log('qa-shell$ '); process.exit(0); }",
    "const fields = {pane_id:'%4', pane_pid:" + process.pid + ", window_id:'@7', session_id:'$3', session_name:'work'};",
    "if (verb === 'has-session') process.exit(args.length === 3 && args[1] === '-t' && args[2] === fields.session_id && !process.env.QA_TMUX_NO_SESSION ? 0 : 1);",
    "if (/^display(?:-message)?$/.test(verb) || verb === 'list-panes' || verb === 'new-window') {",
    "  const format = (args.includes('-F') ? args[args.indexOf('-F') + 1] : args.at(-1)) ?? '';",
    "  if (verb === 'list-panes' && process.env.QA_TMUX_NO_ROWS) process.exit(0);",
    "  if (format === '#{session_name}' && process.env.QA_TMUX_NO_NAME) process.exit(1);",
    "  const target = args[args.indexOf('-t') + 1];",
    "  if (/^display(?:-message)?$/.test(verb) && target === '%5') { fields.pane_id = '%5'; fields.window_id = '@8'; }",
    "  if (verb === 'new-window') {",
    "    appendFileSync(" + JSON.stringify(join(c.s.root, "tmux-open.jsonl")) + ", JSON.stringify(args) + '\\n');",
    "    if (process.env.QA_TMUX_FAIL_OPEN) process.exit(1);",
    "    fields.pane_id = '%5'; fields.window_id = '@8';",
    "  }",
    "  console.log(format.replace(/#\\{(\\w+)\\}/g, (_, k) => String(fields[k] ?? '')));",
    "} else if (verb === 'send-keys') process.exit(0);",
    "else process.exit(1);",
  ].join("\n"));
  chmodSync(file, 0o755);
}

test("[REQ-1051] TEST-2601 a plain tmux caller with stored herdr is refused before any tab or claim", async () => {
  const c = await space(); stored(c); testTmux(c);
  mutateSim(c, s => { panesOf(s.tabs[0]!.tree)[0]!.shellPid = 0; });
  const r = await start(c, startOnly, tmuxEnv);
  expect(r.code).toBe(11);
  expect(r.stderr).toContain("orch-config.ts multiplexer --set tmux");
  expect(tabCreates(c)).toEqual([]);
  expect(claims(c)).toEqual([]);
  const allowed = await start(c, ["--management-only", "--session", "work", "--dry-run"], tmuxEnv);
  expect(allowed.code).toBe(0);
  expect(json(allowed)).toMatchObject({ multiplexer: "tmux", workspace: null, via: null });
}, 15_000);

test("[REQ-1051] TEST-2601 the proven workspace wins over the stale variable and focus", async () => {
  const c = await space(); stored(c);
  const fallback = join(c.s.env.HOME!, ".local", "bin"); mkdirSync(fallback, { recursive: true });
  renameSync(join(c.s.bin, "herdr"), join(fallback, "herdr"));
  mutateSim(c, s => {
    s.workspaces.push({ id: "w9", focused: false });
    const tab = s.tabs[0]!;
    tab.workspace = "w9"; tab.id = "w9:t1"; tab.focused = "w9:p1";
    panesOf(tab.tree)[0]!.id = "w9:p1";
  });
  const r = await start(c, startOnly, { HERDR_PANE_ID: "w9:p1", HERDR_WORKSPACE_ID: "w1", HERDR_TAB_ID: "w1:t1" });
  expect(r.code).toBe(0);
  expect(json(r)).toMatchObject({ multiplexer: "herdr", workspace: "w9", via: "process", dir: c.dir });
  expect(tabCreates(c)).toEqual([["tab", "create", "--workspace", "w9", "--cwd", c.dir, "--label", "new-window", "--no-focus"]]);
  const launched = c.s.calls().find(a => a[0] === "pane" && a[1] === "run");
  expect(launched?.[3]).toContain("--plugin-dir " + pluginRoot);
  expect(claims(c)).toHaveLength(1);
  await until(() => !existsSync(lockPathFor(c.s.ctx.stateDir, c.dir)));
}, 15_000);
for (const location of ["outside", "tmux", "herdr", "forced-herdr"] as const) test("[REQ-403] TEST-2601 --session routes " + location + " without allowing stored preference to override tmux", async () => {
  const c = await space(); stored(c);
  const env: Record<string, string> = location === "outside" ? { ...noHerdr, TMUX: "", TMUX_PANE: "" } :
    location === "tmux" ? tmuxEnv :
    location === "forced-herdr" ? { ORCHESTRATOR_MULTIPLEXER: "herdr" } : {};
  if (location === "outside" || location === "tmux") {
    mutateSim(c, s => { panesOf(s.tabs[0]!.tree)[0]!.shellPid = 0; });
    testTmux(c);
  }
  const r = await start(c, ["--session", "work", "--dry-run", "--management-only"], env);
  if (location === "tmux" || location === "outside") {
    expect(r.code).toBe(0); expect(json(r).multiplexer).toBe("tmux");
  } else {
    expect(r.code).toBe(1);
    expect(r.stdout + r.stderr).toContain("--session is tmux only");
  }
}, 15_000);
test("[REQ-425] TEST-2602 direct deliver with a wrong terminal exits 5 without text or keys", async () => {
  const c = await space(), e = c.seed();
  const r = await runBun(c.s, "scripts/ticket-window.ts", ["--deliver-to", e.pane, "--mux", "herdr", "--expect-witness", "wrong-terminal", "--prompt", "report"], "", c.s.env);
  expect(r.code).toBe(5);
  expect(c.s.calls().filter(a => ["send-text", "send-keys"].includes(a[1]!))).toEqual([]);
  expect(readFileSync(join(c.s.ctx.stateDir, "ticket-window.log"), "utf8")).toContain("GONE");
}, 15_000);
test("[REQ-425] TEST-2602 a start prompt whose witness changes after readiness logs GONE and frees its lock without text", async () => {
  const c = await space(); mutateSim(c, s => { s.restartWhen = { argv: ["agent", "wait"], nth: 1 }; });
  const r = await start(c, ["--prompt", "/dev:dev report"]);
  expect(r.code).toBe(0);
  const log = join(c.s.ctx.stateDir, "ticket-window.log");
  await until(() => existsSync(log) && readFileSync(log, "utf8").includes("GONE"));
  await until(() => !existsSync(lockPathFor(c.s.ctx.stateDir, c.dir)));
  expect(c.s.calls().filter(a => a[1] === "send-text")).toEqual([]);
}, 30_000);
test("[REQ-425] TEST-2602 a failed pane witness prevents even the launch line and releases the lock", async () => {
  const c = await space(); mutateSim(c, s => { s.failArgv = ["pane", "get", "w1:p2"]; });
  const r = await start(c, startOnly);
  expect(r.code).toBe(1);
  expect(tabCreates(c)).toHaveLength(1);
  expect(c.s.calls().filter(a => a[1] === "run")).toEqual([]);
  expect(existsSync(lockPathFor(c.s.ctx.stateDir, c.dir))).toBe(false);
}, 15_000);
// Delivery waits out a settle, the Enter delay and the post-Enter pause, so it needs more than runBun's default cap.
const deliver = (c: ManagerSpace, pane: string, prompt: string, cap = 25_000) =>
  collect(spawnBun(c.s, "scripts/ticket-window.ts", ["--deliver-to", pane, "--mux", "herdr", "--prompt", prompt], c.s.env), "", cap);
const windowLog = (c: ManagerSpace) => readFileSync(join(c.s.ctx.stateDir, "ticket-window.log"), "utf8");
const enters = (c: ManagerSpace, pane: string) => c.s.calls().filter(a => a[0] === "pane" && a[1] === "send-keys" && a[2] === pane && a[3] === "enter");
test("[REQ-1061] direct delivery without a claim logs screen-only success", async () => {
  const c = await space(), e = c.seed();
  const r = await deliver(c, e.pane, "report the result");
  expect(windowLog(c)).toContain(`${e.pane} SENT (screen only): report the result`);
  expect(r.code).toBe(0);
  expect(c.s.calls().filter(a => a[1] === "send-text")).toEqual([["pane", "send-text", e.pane, "report the result"]]);
  expect(enters(c, e.pane)).toHaveLength(1);
}, 30_000);
const deliveryWidth = 59;
const fullInputRow = "p".repeat(55);
const deliverySuffix = "source-record-check and report the measured result";
const normalPrompt = "sample/" + "p".repeat(39) + " " + deliverySuffix;
const shortClippedPrompt = fullInputRow + "z".repeat(39);
const rowFilledPrompt = fullInputRow + " " + deliverySuffix;

for (const [description, scenario] of [
  ["submits the clipped prompt after seeing an empty box", "empty"],
  ["submits the clipped prompt after seeing a fresh start hint", "hint"],
  ["refuses Enter when a person’s draft preceded the clipped prompt", "draft"],
  ["refuses Enter when foreign text adds a hidden row", "extra-row"],
  ["does not retype a clipped prompt with only 39 visible characters", "short"],
  ["does not retype when a clipped capture shows neither end", "unrelated"],
] as const) {
  test(`[REQ-1616][REQ-1617] ${description}`, async () => {
    const c = await space();
    const session = "sample-session";
    const transcript = join(c.s.ctx.claudeConfigDir, "projects", "example", session + ".jsonl");
    mkdirSync(join(c.s.ctx.claudeConfigDir, "projects", "example"), { recursive: true });
    writeFileSync(transcript, "");

    const draft = scenario === "draft" ? "draft " : "";
    const prompt = scenario === "short" ? shortClippedPrompt :
      scenario === "extra-row" ? rowFilledPrompt : normalPrompt;
    const beforeTyping = lowPaneScreen(draft.trimEnd() || (scenario === "hint"
      ? 'Try "create a util logging.py that…"'
      : ""), deliveryWidth);
    const expected = lowPaneScreen(prompt, deliveryWidth, { top: 1 });
    const clipped = scenario === "extra-row"
      ? lowPaneScreen("q".repeat(55) + prompt, deliveryWidth, { top: 2 })
      : scenario === "unrelated"
        ? lowPaneScreen(fullInputRow + " " + "z".repeat(45), deliveryWidth, { top: 1 })
        : lowPaneScreen(draft + prompt, deliveryWidth, { top: 1 });
    // A small draft keeps the same suffix and count. A full row changes only the count.
    if (draft) expect(clipped).toBe(expected);
    if (scenario === "extra-row") expect(clipped.replace("↑ 2 more", "↑ 1 more")).toBe(expected);
    const e = c.seed({
      agentSession: session,
      screens: [beforeTyping],
      input: draft,
      transcriptOnEnter: transcript,
      afterInput: { text: { screens: [clipped] } },
    });

    const result = await collect(spawnBun(c.s, "scripts/ticket-window.ts", [
      "--deliver-to", e.pane, "--mux", "herdr", "--expect-witness", e.terminal,
      "--claim", e.claim, "--past-start", "--prompt", prompt,
    ], c.s.env), "", 120_000);
    const turns = readFileSync(transcript, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));

    expect(c.s.calls().filter(a => a[0] === "pane" && a[1] === "send-text" && a[2] === e.pane))
      .toEqual([["pane", "send-text", e.pane, prompt]]);
    if (scenario === "empty" || scenario === "hint") {
      expect(result.code).toBe(0);
      expect(enters(c, e.pane)).toHaveLength(1);
      expect(turns).toEqual([{ type: "user", message: { role: "user", content: prompt } }]);
      expect(windowLog(c)).toContain(e.pane + " SENT: " + prompt);
    } else {
      expect(enters(c, e.pane)).toEqual([]);
      expect(turns).toEqual([]);
      expect(result.code).toBe(8);
      expect(windowLog(c)).toContain(e.pane + " NOT_SENT");
    }
  }, 130_000);
}

for (const sender of ["ticket-window", "child-pane send"] as const) {
  for (const redraw of ["first", "later"] as const) {
    test(`[REQ-1620] ${sender} sends no key when a draft is clipped on the ${redraw} redraw`, async () => {
      const c = await space();
      const draft = 'Try "npm test" and then "npm run lint" ';
      const prompt = ["Review", ...Array(4).fill(fullInputRow),
        "reports/" + "r".repeat(120), "and report the result"].join(" ");
      const combined = draft + prompt;
      const beforeTyping = lowPaneScreen(draft.trimEnd(), deliveryWidth);
      const box = lowPaneScreen(combined, deliveryWidth, { top: 5 });
      const history = Array.from({ length: 19 - box.split("\n").length }, (_, i) => `Earlier output ${i + 1}`);
      const clipped = [...history, box, "  -- INSERT --"].join("\n");
      // The hidden rows and visible suffix alone cannot distinguish the draft from an empty start.
      expect(box).toBe(lowPaneScreen(prompt, deliveryWidth, { top: 5 }));
      const screens = redraw === "first" ? [clipped] : [lowPaneScreen(combined, deliveryWidth), clipped];
      const e = c.seed({ screens: [beforeTyping], input: draft, takesBackspace: true,
        afterInput: { text: { screens } } });

      const result = sender === "ticket-window"
        ? await collect(spawnBun(c.s, "scripts/ticket-window.ts", [
          "--deliver-to", e.pane, "--mux", "herdr", "--expect-witness", e.terminal,
          "--claim", e.claim, "--past-start", "--prompt", prompt,
        ], c.s.env), "", 120_000)
        : await c.run(["send", "--pane", e.pane, "--text", prompt, "--key", "enter"]);

      const calls = c.s.calls();
      const send = ["pane", "send-text", e.pane, prompt];
      expect(calls.filter(a => a[0] === "pane" && a[1] === "send-text" && a[2] === e.pane)).toEqual([send]);
      const sentAt = calls.findIndex(a => a[0] === "pane" && a[1] === "send-text" && a[2] === e.pane);
      expect(calls.slice(sentAt + 1).filter(a => a[1] === "send-keys")).toEqual([]);
      expect(c.s.sim().tabs.flatMap(t => panesOf(t.tree)).find(p => p.id === e.pane)?.input).toBe(combined);
      expect(result.code).toBe(8);
      if (sender === "ticket-window") {
        expect(windowLog(c)).toContain(`${e.pane} NOT_SENT`);
      } else {
        expect(json(result)).toMatchObject({ key: null, inInput: true });
      }
    }, 130_000);
  }
}

test("deliver types nothing into a session that started working after it was ready, and stops as TIMEOUT", async () => {
  // The screen shows the turn running, so it cannot override the busy state.
  const c = await space(), e = c.seed({ agentStatus: 'working', screens: [simAgentScreen('esc to interrupt')] });
  // Readiness samples report rest; the final, longer wait sees the actual busy pane.
  const atRest = JSON.stringify({ id: 'cli:agent:wait', result: { type: 'agent_info', agent: { pane_id: e.pane, agent: 'claude', agent_status: 'idle' } } });
  mutateSim(c, s => { s.responses = [{ argv: ['agent', 'wait', e.pane, '--until', 'idle', '--until', 'done', '--timeout', '500'], times: 100, stdout: atRest }]; });
  const r = await deliver(c, e.pane, "report the result", 45_000);
  expect(r.code).toBe(4);
  expect(c.s.calls().filter(a => ["send-text", "send-keys"].includes(a[1]!))).toEqual([]);
  expect(windowLog(c)).toContain(`${e.pane} TIMEOUT`);
  expect(windowLog(c)).toContain("not typed: report the result");
  const waits = c.s.calls().filter(a => a[0] === "agent" && a[1] === "wait");
  expect(waits.some(args => args[args.indexOf("--timeout") + 1] === "500")).toBe(true);
  expect(waits.at(-1)).toEqual(expect.arrayContaining(["--until", "idle", "done"]));
}, 50_000);
test("[REQ-1061] never presses Enter or counts a finished turn when both typed copies drop", async () => {
  // Working when sampled, done once the wait before typing is over; every typed copy is lost.
  const c = await space(), e = c.seed({ agentStatus: "working", statusSequence: ["done"], dropSendTexts: 2 });
  const atRest = JSON.stringify({ id: "cli:agent:wait", result: { type: "agent_info", agent: { pane_id: e.pane, agent: "claude", agent_status: "idle" } } });
  mutateSim(c, s => { s.responses = [{ argv: ["agent", "wait", e.pane], times: 1, stdout: atRest }]; });
  const r = await deliver(c, e.pane, "report the result");
  expect(windowLog(c)).not.toContain(`${e.pane} SENT`);
  expect(windowLog(c)).toContain(`${e.pane} NOT_SENT`);
  expect(r.code).toBe(8);
  expect(enters(c, e.pane)).toEqual([]);
  expect(c.s.calls().filter(a => a[1] === "send-text")).toHaveLength(2);
}, 30_000);
test("[REQ-1061] a second Enter joins its note with the screen-only verdict", async () => {
  const c = await space(), e = c.seed();
  // The first Enter reaches herdr but Claude Code ignores it, so the prompt stays typed in the input box.
  mutateSim(c, s => { s.responses = [{ argv: ["pane", "send-keys", e.pane, "enter"], stdout: JSON.stringify({ id: "cli:pane:send-keys", result: { type: "pane_send_keys", pane_id: e.pane } }) }]; });
  const r = await deliver(c, e.pane, "report the result");
  expect(windowLog(c)).toContain(`${e.pane} SENT (screen only; needed a second Enter): report the result`);
  expect(r.code).toBe(0);
  expect(c.s.calls().filter(a => a[1] === "send-text")).toHaveLength(1);
  expect(enters(c, e.pane)).toHaveLength(2);
}, 30_000);

const writes = (c: ManagerSpace) => c.s.calls().filter(a => a[1] === 'send-text');
const cancel = (c: ManagerSpace, pane: string) => runBun(c.s, 'scripts/ticket-window.ts', ['--cancel-deliver', pane]);
const waitLog = (c: ManagerSpace, fragment: string, cap: number) => until(() => existsSync(join(c.s.ctx.stateDir, 'ticket-window.log')) && windowLog(c).includes(fragment), cap);

async function withSimulatorLock(c: ManagerSpace, change: () => void) {
  const lock = c.s.env.QA_HERDR_STATE + ".lock";
  await until(() => {
    try { mkdirSync(lock); return true; }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
  }, 3000);
  try { change(); }
  finally { rmSync(lock, { recursive: true, force: true }); }
}

test('REQ-10: an idle pane with a ticking band receives the first prompt exactly once within the cap', async () => {
  const c = await space();
  const screens = Array.from({ length: 120 }, (_, i) => simAgentScreen('orchestrator · 1 session\n○ api-manager  idle ' + i + 's'));
  const { pane } = c.seed({ screens });
  const result = await deliver(c, pane, 'check the band');
  expect(result.code).toBe(0);
  expect(windowLog(c)).toContain(pane + ' SENT (screen only): check the band');
  expect(writes(c)).toEqual([['pane', 'send-text', pane, 'check the band']]);
}, 30000);

test('REQ-10: delivery retries a transient screen read and sends once after recovery', async () => {
  const c = await space(), { pane } = c.seed();
  const argv = ['agent', 'read', pane];
  mutateSim(c, s => { s.responses = [{ argv, times: 3, exitCode: 1, stderr: JSON.stringify({ error: { code: 'timeout', message: 'could not read ' + pane + ': timed out' } }) }]; });
  const result = await deliver(c, pane, 'after retry');
  expect(result.code).toBe(0);
  expect(c.s.calls().filter(a => argv.every((word, i) => a[i] === word)).length).toBeGreaterThan(3);
  expect(windowLog(c)).toContain(pane + ' SENT (screen only): after retry');
  expect(windowLog(c)).not.toContain(pane + ' FAILED');
  expect(writes(c)).toEqual([['pane', 'send-text', pane, 'after retry']]);
}, 30000);

test('REQ-12: a second stage on the same pane exits 9 while the first still sends exactly once', async () => {
  const c = await space(), { pane } = c.seed({ agentStatus: "working", screens: [simAgentScreen("esc to interrupt")] });
  const paths = deliveryPaths(c.s.ctx.stateDir, pane);
  const [first, second] = await Promise.all([deliver(c, pane, 'first copy'), (async () => {
    try {
      await until(() => existsSync(paths.lock) && existsSync(paths.state));
      return await deliver(c, pane, 'second copy', 12_000);
    } finally {
      await withSimulatorLock(c, () => mutateSim(c, s => {
        const child = s.tabs.flatMap(t => panesOf(t.tree)).find(p => p.id === pane)!;
        child.agentStatus = "idle";
        child.screens = [simAgentScreen()];
      }));
    }
  })()]);
  expect(first.code).toBe(0); expect(second.code).toBe(9);
  expect(windowLog(c)).toContain(pane + ' DUPLICATE');
  expect(windowLog(c)).toContain(pane + ' SENT (screen only): first copy');
  expect(writes(c)).toEqual([['pane', 'send-text', pane, 'first copy']]);
}, 30000);

test('REQ-11, REQ-14: progress explains a busy pane; cancellation stops it before any input', async () => {
  // The screen shows the turn running, so it cannot override the busy state.
  const c = await space(), { pane } = c.seed({ agentStatus: 'working', screens: [simAgentScreen('esc to interrupt')] });
  const paths = deliveryPaths(c.s.ctx.stateDir, pane);
  const [stage, reply] = await Promise.all([deliver(c, pane, 'never type this'), (async () => {
    await waitLog(c, pane + ' WAITING', 18000);
    return cancel(c, pane);
  })()]);
  expect(reply.code).toBe(0);
  expect(json(reply)).toMatchObject({ pane, cancelled: true, typed: false });
  expect(stage.code).toBe(10);
  const log = windowLog(c);
  expect(log).toContain(pane + ' STARTED');
  expect(log).toMatch(/WAITING \d+s: Claude Code is working/);
  expect(log.indexOf(pane + ' STARTED')).toBeLessThan(log.indexOf(pane + ' WAITING'));
  expect(log).toContain(pane + ' CANCELLED');
  expect(c.s.calls().filter(a => ['send-text', 'send-keys'].includes(a[1]!))).toEqual([]);
  expect(existsSync(paths.lock)).toBe(false); expect(existsSync(paths.cancel)).toBe(false);
  const again = await cancel(c, pane);
  expect(again.code).toBe(0); expect(json(again)).toMatchObject({ pane, running: false, last: "CANCELLED" });
}, 30000);

test("[REQ-14, REQ-1078] cancel without a live stage distinguishes a witnessed pane from an unknown pane", async () => {
  const c = await space(), { pane } = c.seed();
  const witnessed = await cancel(c, pane);
  expect(witnessed.code).toBe(0);
  expect(json(witnessed)).toMatchObject({ pane, running: false, last: null });

  const missing = "w1:pZZ";
  const unwitnessed = await cancel(c, missing);
  expect(unwitnessed.code).toBe(4);
  expect(json(unwitnessed)).toMatchObject({ pane: missing, running: false, last: null });
  expect(unwitnessed.stdout + unwitnessed.stderr).toMatch(/read\b[^\n]*\btyp/i);

  const record = deliveryPaths(c.s.ctx.stateDir, missing);
  mkdirSync(join(c.s.ctx.stateDir, "deliveries"), { recursive: true });
  const last: DeliveryState = { schema: 1, pane: missing, pid: c.a.pid, phase: "ended", typed: false, outcome: "CANCELLED", at: Date.now() };
  writeFileSync(record.state, JSON.stringify(last));
  const byId = await cancel(c, missing);
  expect(byId.code).toBe(0);
  expect(json(byId)).toMatchObject({ pane: missing, running: false, last: "CANCELLED" });

  const invalid = await runBun(c.s, 'scripts/ticket-window.ts', ['--cancel-deliver', pane, '--prompt', 'unexpected']);
  expect(invalid.code).toBe(1);
  expect(c.s.calls().filter(a => ["send-text", "send-keys"].includes(a[1]!))).toEqual([]);
}, 30_000);

test('REQ-10: an unreadable pane witness is retried rather than mistaken for a gone pane', async () => {
  const c = await space(), { pane, terminal } = c.seed();
  const argv = ['pane', 'get', pane];
  mutateSim(c, s => { s.responses = [{ argv, times: 3, exitCode: 1, stderr: JSON.stringify({ error: { code: 'timeout', message: 'timed out' } }) }]; });
  const result = await collect(spawnBun(c.s, 'scripts/ticket-window.ts', ['--deliver-to', pane, '--mux', 'herdr', '--expect-witness', terminal, '--prompt', 'after pane check']), '', 25_000);
  expect(result.code).toBe(0);
  expect(c.s.calls().filter(a => argv.every((word, i) => a[i] === word)).length).toBeGreaterThan(3);
  expect(windowLog(c)).toContain(pane + ' SENT (screen only): after pane check');
  expect(writes(c)).toEqual([['pane', 'send-text', pane, 'after pane check']]);
}, 30000);

const promptError = "the prompt must start with /dev:dev, /dev:fix or /dev:debug; pass --management-only for a session that runs no workflow";
const runWindow = (c: ManagerSpace, args: string[], env: Record<string, string> = {}) =>
  runBun(c.s, "scripts/ticket-window.ts", args, "", env);

test("[REQ-1052] missing and null colour fail before prompt, placement, claim or tab", async () => {
  const c = await space();
  for (const colour of [[], ["--colour", "null"]]) {
    const r = await runWindow(c, ["--name", "new-window", "--dir", c.dir, ...colour, "--prompt", "not a workflow"]);
    expect(r.code).toBe(1);
    expect(r.stderr.trim()).toBe("ticket-window: " + NO_KIND_LABEL);
    expect(tabCreates(c)).toEqual([]);
    expect(claims(c)).toEqual([]);
  }
  const allowed = await start(c, ["--management-only", "--dry-run"]);
  expect(allowed.code).toBe(0);
  expect(json(allowed)).toMatchObject({ workspace: "w1", via: "process" });
}, 15_000);

test("[REQ-1052] prompt validation applies to starts and dry runs before the ticket text check", async () => {
  const c = await space(), missing = join(c.dir, "missing.txt");
  for (const extra of [[], ["--dry-run"], ["--prompt", "not a workflow", "--dry-run"]]) {
    const r = await start(c, [...extra, "--ticket-text-file", missing]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(promptError + "; nothing was opened");
    expect(tabCreates(c)).toEqual([]);
    expect(claims(c)).toEqual([]);
  }
  const noFile = await start(c, [...startOnly, "--ticket-text-file", missing]);
  expect(noFile.code).toBe(1);
  expect(noFile.stderr).toContain("cannot read --ticket-text-file " + missing);
  expect(tabCreates(c)).toEqual([]);
  expect(claims(c)).toEqual([]);
  const accepted = await start(c, ["--dry-run", "--prompt", "/dev:debug check"]);
  expect(accepted.code).toBe(0);
  expect(json(accepted)).toMatchObject({ workspace: "w1", via: "process" });
}, 15_000);

test("[REQ-1051] unproven or unreadable placement opens nothing, but a named tmux session needs no proof", async () => {
  const c = await space(); testTmux(c);
  mutateSim(c, s => {
    panesOf(s.tabs[0]!.tree)[0]!.shellPid = 0;
  });
  const env = { HERDR_PANE_ID: "w1:pGone", CLAUDE_CODE_SESSION_ID: "" };
  const unknown = await start(c, startOnly, env);
  expect(unknown.code).toBe(11);
  expect(unknown.stderr).toContain("which pane this session runs in is unknown");
  expect(unknown.stderr).toContain("; nothing was opened");
  mutateSim(c, s => {
    s.responses = [{ argv: ["pane", "list"], times: 100, exitCode: 1, stderr: '{"error":{"code":"timeout","message":"pane list timed out"}}' }];
  });
  const unreadable = await start(c, startOnly, env);
  expect(unreadable.code).toBe(11);
  expect(unreadable.stderr).toContain("which pane this session runs in could not be read");
  expect(unreadable.stderr).toContain("; nothing was opened");
  expect(tabCreates(c)).toEqual([]);
  expect(claims(c)).toEqual([]);
  const named = await start(c, ["--management-only", "--dry-run", "--session", "work"], { ...tmuxEnv, QA_TMUX_NO_ROWS: "1" });
  expect(named.code).toBe(0);
  expect(json(named)).toMatchObject({ multiplexer: "tmux", workspace: null, via: null });
}, 18_000);

const fromCaller = (c: ManagerSpace, program: string, args: string[]) => collect(Bun.spawn(
  [process.execPath, "--cwd", pluginRoot, "--env-file=/dev/null", "--config=/dev/null", script(program), ...args],
  { cwd: c.dir, env: { ...c.s.env, PWD: c.dir }, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
), "");

test("[REQ-1057] --cwd keeps checkout and ticket text relative to the caller, and copies the exact text", async () => {
  const c = await space();
  const args = ["--name", "new-window", "--colour", "green", ...startOnly];
  const content = "## Current work\n\nRésumé and scope.\n";
  writeFileSync(join(c.dir, "t.md"), content);
  const dry = await fromCaller(c, "scripts/ticket-window.ts", [...args, "--dry-run"].filter(arg => arg !== "--no-wait"));
  expect(dry.code).toBe(0);
  expect(json(dry)).toMatchObject({ dir: c.dir, workspace: "w1" });
  const opened = await fromCaller(c, "scripts/ticket-window.ts", [...args, "--dir", ".", "--ticket-text-file", "./t.md"]);
  expect(opened.code).toBe(0);
  expect(json(opened)).toMatchObject({ dir: c.dir, workspace: "w1" });
  expect(tabCreates(c)[0]).toContain(c.dir);
  const files = claims(c);
  expect(files).toHaveLength(1);
  expect(readFileSync(join(c.s.ctx.stateDir, "briefs", files[0]!.replace(/\.json$/, ".md")), "utf8")).toBe(content);
  await until(() => !existsSync(lockPathFor(c.s.ctx.stateDir, c.dir)));
}, 20_000);

test("[REQ-1053] a plugin path with a space fails before any tab or claim", async () => {
  const c = await space();
  const unsafe = join(c.s.root, "plugin with space");
  mkdirSync(unsafe);
  for (const name of ["scripts", "hooks"])
    cpSync(script(name), join(unsafe, name), { recursive: true });
  const manifestDir = join(unsafe, ".claude-plugin");
  mkdirSync(manifestDir);
  writeFileSync(join(manifestDir, "plugin.json"), JSON.stringify({ name: "orchestrator", dependencies: [] }));
  const p = Bun.spawn([
    process.execPath, "--cwd", unsafe, "--env-file=/dev/null", "--config=/dev/null",
    join(unsafe, "scripts", "ticket-window.ts"),
    "--dir", c.dir, "--name", "new-window", "--colour", "green", ...startOnly,
  ], { cwd: c.dir, env: { ...c.s.env, CLAUDE_PLUGIN_ROOT: unsafe, PWD: c.dir }, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const r = await collect(p, "");
  expect(r.code).toBe(1);
  expect(r.stderr).toContain('the plugin folder "' + unsafe + '" cannot go in the launch line: it contains " "');
  expect(tabCreates(c)).toEqual([]);
  expect(claims(c)).toEqual([]);
  const allowed = await start(c, ["--management-only", "--dry-run"]);
  expect(allowed.code).toBe(0);
}, 20_000);

for (const count of [1, 2]) test("[REQ-1061] transcript proof after Enter " + count + " wins while the input stays on screen", async () => {
  const c = await space();
  const session = "agent-transcript", e = c.seed({ agentSession: session, takesPrompt: false });
  const dir = join(c.s.ctx.claudeConfigDir, "projects", "example");
  const file = join(dir, session + ".jsonl");
  const prompt = "report the measured result";
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, "");
  const stage = collect(spawnBun(c.s, "scripts/ticket-window.ts", [
    "--deliver-to", e.pane, "--mux", "herdr", "--expect-witness", e.terminal, "--claim", e.claim, "--prompt", prompt,
  ]), "", 35_000);
  const [r] = await Promise.all([
    stage,
    (async () => {
      await until(() => enters(c, e.pane).length >= count, 25_000);
      appendFileSync(file, JSON.stringify({ type: "user", message: { role: "user", content: prompt } }) + "\n");
    })(),
  ]);
  expect(r.code).toBe(0);
  const note = count === 1 ? "" : " (needed a second Enter)";
  expect(windowLog(c)).toContain(" SENT" + note + ": report the measured result");
  expect(enters(c, e.pane)).toHaveLength(count);
  expect(windowLog(c)).not.toContain("screen only");
  expect(writes(c)).toEqual([["pane", "send-text", e.pane, prompt]]);
}, 40_000);

for (const changeAt of ["before text", "before first Enter", "before second Enter"] as const) {
  test("[REQ-1079] a different reported session with the same witness stops delivery " + changeAt, async () => {
    const c = await space();
    const bound = "agent-bound", foreign = "agent-foreign", prompt = "keep this with the bound session";
    const e = c.seed({
      agentSession: changeAt === "before text" ? foreign : bound,
      takesPrompt: false,
      afterInput: changeAt === "before first Enter" ? { text: { agentSession: foreign } }
        : changeAt === "before second Enter" ? { enter: { agentSession: foreign } } : undefined,
    });
    c.s.identity(identity({
      key: e.claim, sessionId: bound, previousIds: [], role: "child", parent: MANAGER,
      product: c.dir, cwd: c.dir, pid: null, procStart: null,
    }));
    const result = await collect(spawnBun(c.s, "scripts/ticket-window.ts", [
      "--deliver-to", e.pane, "--mux", "herdr", "--expect-witness", e.terminal, "--claim", e.claim, "--prompt", prompt,
    ]), "", 75_000);
    expect(result.code).toBe(5);
    expect(windowLog(c)).toContain(e.pane + " GONE");
    const expected: string[][] = [];
    if (changeAt !== "before text") expected.push(["pane", "send-text", e.pane, prompt]);
    if (changeAt === "before second Enter") expected.push(["pane", "send-keys", e.pane, "enter"]);
    expect(c.s.calls().filter(a => ["send-text", "send-keys"].includes(a[1]!))).toEqual(expected);
  }, 90_000);
}

test("[REQ-1079] a previous session id of the same bound record still receives the prompt", async () => {
  const c = await space();
  const previous = "agent-previous", current = "agent-current", prompt = "report from this pane";
  const dir = join(c.s.ctx.claudeConfigDir, "projects", "example");
  mkdirSync(dir, { recursive: true });
  const transcript = join(dir, current + ".jsonl");
  const e = c.seed({ agentSession: previous, transcriptOnEnter: transcript });
  c.s.identity(identity({
    key: e.claim, sessionId: current, previousIds: [previous], role: "child", parent: MANAGER,
    product: c.dir, cwd: c.dir, pid: null, procStart: null,
  }));
  c.s.alias(current, e.claim);
  c.s.alias(previous, e.claim);
  const result = await collect(spawnBun(c.s, "scripts/ticket-window.ts", [
    "--deliver-to", e.pane, "--mux", "herdr", "--expect-witness", e.terminal, "--claim", e.claim, "--prompt", prompt,
  ]), "", 65_000);
  expect(result.code).toBe(0);
  expect(windowLog(c)).toContain(e.pane + " SENT");
  expect(c.s.calls().filter(a => ["send-text", "send-keys"].includes(a[1]!))).toEqual([
    ["pane", "send-text", e.pane, prompt],
    ["pane", "send-keys", e.pane, "enter"],
  ]);
}, 80_000);

test("[REQ-1061] Enter without evidence logs UNCONFIRMED and exits 18, not 8", async () => {
  const c = await space(), e = c.seed({ takesPrompt: false });
  const r = await deliver(c, e.pane, "not visible in history", 60_000);
  expect(r.code).toBe(18);
  expect(windowLog(c)).toContain(e.pane + " UNCONFIRMED");
  expect(windowLog(c)).not.toContain(e.pane + " NOT_SENT");
  expect(writes(c)).toEqual([["pane", "send-text", e.pane, "not visible in history"]]);
  expect(enters(c, e.pane)).toHaveLength(2);
}, 70_000);

test("[REQ-1051] a named tmux route succeeds from outside and from tmux", async () => {
  const c = await space(); testTmux(c);
  mutateSim(c, s => { panesOf(s.tabs[0]!.tree)[0]!.shellPid = 0; });
  const outside = { ...noHerdr, TMUX: "", TMUX_PANE: "" };
  const missing = await start(c, startOnly, outside);
  expect(missing.code).toBe(1);
  expect(missing.stderr).toContain("not inside tmux or herdr");
  expect(claims(c)).toEqual([]);
  expect(tabCreates(c)).toEqual([]);
  const args = ["--management-only", "--session", "work", "--dry-run"];
  const namedOutside = await start(c, args, outside);
  expect(namedOutside.code).toBe(0);
  expect(json(namedOutside)).toMatchObject({ multiplexer: "tmux", workspace: null, via: null });
  expect(claims(c)).toEqual([]);
  expect(existsSync(join(c.s.root, "tmux-open.jsonl"))).toBe(false);
  const named = await start(c, args, tmuxEnv);
  expect(named.code).toBe(0);
  expect(json(named)).toMatchObject({ multiplexer: "tmux", workspace: null, via: null });
}, 15_000);

for (const [noName, session] of [["", "work"], ["1", "$3"]] as const)
  test("[REQ-1051] a proven tmux placement targets the session id and reports " + session, async () => {
    const c = await space(); testTmux(c);
    const env = { ...tmuxEnv, ORCHESTRATOR_MULTIPLEXER: "tmux", QA_TMUX_NO_NAME: noName };
    const r = await start(c, startOnly, env, 25_000);
    expect(r.code).toBe(0);
    expect(json(r)).toMatchObject({ multiplexer: "tmux", session, workspace: null, via: "process" });
    const line = readFileSync(join(c.s.root, "tmux-open.jsonl"), "utf8").trim();
    expect(JSON.parse(line)).toContain("$3:");
    expect(tabCreates(c)).toEqual([]);
  }, 35_000);

test("[REQ-1051] a nested herdr caller can use stored outer tmux only when the outer row exists", async () => {
  const c = await space(); testTmux(c);
  const state = join(c.s.ctx.stateDir, "config.json");
  writeFileSync(state, JSON.stringify({ schema: 1, multiplexer: "tmux", multiplexerAnsweredAt: 1 }));
  const nested = { TMUX: tmuxEnv.TMUX, TMUX_PANE: tmuxEnv.TMUX_PANE };
  const absent = await start(c, startOnly, { ...nested, QA_TMUX_NO_ROWS: "1" });
  expect(absent.code).toBe(11);
  expect(absent.stderr).toContain("the tmux session around this herdr was not found");
  expect(claims(c)).toEqual([]);
  expect(tabCreates(c)).toEqual([]);
  expect(existsSync(join(c.s.root, "tmux-open.jsonl"))).toBe(false);
  const proven = await start(c, ["--management-only", "--dry-run"], nested);
  expect(proven.code).toBe(0);
  expect(json(proven)).toMatchObject({ multiplexer: "tmux", workspace: null });
}, 15_000);

test("[REQ-1051] unnamed tmux starts require a confirmed existing session, including dry-run", async () => {
  const c = await space();
  testTmux(c);
  const env = { ...tmuxEnv, ORCHESTRATOR_MULTIPLEXER: "tmux" };
  for (const extra of [startOnly, [...startOnly, "--dry-run"]]) {
    const result = await start(c, extra, { ...env, QA_TMUX_NO_SESSION: "1" });
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/tmux did not confirm this session's own tmux session .+; nothing was opened/);
    expect(claims(c)).toEqual([]);
    expect(existsSync(join(c.s.root, "tmux-open.jsonl"))).toBe(false);
  }
  expect((await start(c, [...startOnly, "--dry-run"], env)).code).toBe(0);
}, 14_000);

function keptText(c: ManagerSpace) {
  const dir = join(c.s.ctx.stateDir, "briefs");
  return existsSync(dir) ? readdirSync(dir).filter(name => name.endsWith(".md")) : [];
}
function ticketText(c: ManagerSpace) {
  const text = join(c.s.root, "tracker-text.md");
  writeFileSync(text, "Preserve this exact tracker text.");
  return ["--ticket-text-file", text];
}
function holdCheckout(c: ManagerSpace) {
  const lock = lockPathFor(c.s.ctx.stateDir, c.dir);
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "info.json"), JSON.stringify({ pid: c.a.pid, name: "held checkout", since: Date.now() }));
  return lock;
}

test("[REQ-1051] exit 6 leaves no launch claim or kept text when checkout is busy", async () => {
  const c = await space(), lock = holdCheckout(c), text = ticketText(c);
  try {
    const result = await start(c, [...startOnly, ...text]);
    expect(result.code).toBe(6);
    expect(tabCreates(c)).toEqual([]);
    expect(claims(c)).toEqual([]);
    expect(keptText(c)).toEqual([]);
    expect(existsSync(lock)).toBe(true);
  } finally { rmSync(lock, { recursive: true, force: true }); }
  expect((await start(c, [...startOnly, ...text])).code).toBe(0);
}, 18_000);

test("[REQ-1051] a failed window open leaves no launch claim, kept text or checkout lock", async () => {
  const c = await space();
  testTmux(c);
  const text = ticketText(c), env = { ...tmuxEnv, ORCHESTRATOR_MULTIPLEXER: "tmux" };
  const result = await start(c, [...startOnly, ...text], { ...env, QA_TMUX_FAIL_OPEN: "1" }, 25_000);
  expect(result.code).not.toBe(0);
  const open = JSON.parse(readFileSync(join(c.s.root, "tmux-open.jsonl"), "utf8").trim());
  expect(open).toContain("$3:");
  expect(claims(c)).toEqual([]);
  expect(keptText(c)).toEqual([]);
  expect(existsSync(lockPathFor(c.s.ctx.stateDir, c.dir))).toBe(false);
  expect((await start(c, [...startOnly, ...text], env, 25_000)).code).toBe(0);
}, 60_000);

async function changeDuringCheckoutWait(c: ManagerSpace, args: string[], change: () => void, env: Record<string, string> = {}) {
  const lock = holdCheckout(c);
  const git = join(c.s.bin, "git"), delegateDir = join(c.s.root, "real-git");
  const delegate = join(delegateDir, "git");
  const checkoutRead = join(c.s.root, "checkout-read");
  // The macOS Git launcher selects the tool by its invocation basename.
  mkdirSync(delegateDir);
  renameSync(git, delegate);
  writeFileSync(git, [
    "#!/bin/sh",
    'if [ -n "$QA_CHECKOUT_READ" ]; then rm -f "$QA_CHECKOUT_READ"; fi',
    '"$QA_GIT_DELEGATE" "$@"',
    'status=$?',
    'if [ -n "$QA_CHECKOUT_READ" ]; then : > "$QA_CHECKOUT_READ"; fi',
    'exit "$status"',
  ].join("\n") + "\n", { mode: 0o755 });
  c.s.env.QA_GIT_DELEGATE = delegate;
  const child = spawnBun(c.s, "scripts/ticket-window.ts", [
    "--dir", c.dir, "--name", "new-window", "--colour", "green", "--management-only", ...args,
  ], { ...env, QA_CHECKOUT_READ: checkoutRead });
  const result = collect(child, "", 14_000);
  try {
    // Placement alone precedes checkout validation. Keep the owner in place
    // until Git has answered and no later checkout probe has run for 1.5 s.
    await until(() => {
      const read = statSync(checkoutRead, { throwIfNoEntry: false });
      return read !== undefined && Date.now() - read.mtimeMs >= 1500;
    }, 6500);
    expect(child.exitCode).toBeNull();
    expect(existsSync(lock)).toBe(true);
    if (args.includes("--session")) change();
    else await withSimulatorLock(c, change);
  } finally {
    rmSync(lock, { recursive: true, force: true });
    await result;
  }
  return result;
}

for (const moved of [false, true]) test("[REQ-1051] checkout wait uses the current caller's workspace; caller moved=" + moved, async () => {
  const c = await space();
  const result = await changeDuringCheckoutWait(c, ticketText(c), () => {
    mutateSim(c, s => {
      if (!moved) panesOf(s.tabs[0]!.tree)[0]!.shellPid = 777777;
      else {
        s.workspaces.push({ id: "w9", focused: false });
        const tab = s.tabs[0]!;
        tab.workspace = "w9";
        tab.id = "w9:t1";
        const caller = panesOf(tab.tree)[0]!;
        caller.id = "w9:p1";
        tab.focused = caller.id;
      }
    });
  });
  if (moved) {
    expect(result.code).toBe(0);
    expect(json(result).workspace).toBe("w9");
    expect(tabCreates(c)).toHaveLength(1);
    expect(tabCreates(c)[0]).toContain("w9");
  } else {
    expect(result.code).toBe(11);
    expect(result.stderr).toMatch(/after waiting for the checkout's lock: .+; nothing was opened/);
    expect(tabCreates(c)).toEqual([]);
    expect(claims(c)).toEqual([]);
    expect(keptText(c)).toEqual([]);
    expect(existsSync(lockPathFor(c.s.ctx.stateDir, c.dir))).toBe(false);
  }
}, 18_000);

for (const code of [2, 3] as const) test("[REQ-1051] a named tmux start checks checkout exit " + code + " after its lock wait", async () => {
  const c = await space();
  testTmux(c);
  const result = await changeDuringCheckoutWait(c, ["--session", "work", ...ticketText(c)], () => {
    const args = code === 2 ? ["checkout", "-b", "different-branch"] :
      ["worktree", "add", "-b", "new-window", join(c.dir, ".claude", "worktrees", "new-window")];
    const git = Bun.spawnSync(["git", "-C", c.dir, ...args], { env: c.s.env });
    if (git.exitCode !== 0) throw new Error(git.stderr.toString());
  }, tmuxEnv);
  expect(result.code).toBe(code);
  expect(claims(c)).toEqual([]);
  expect(keptText(c)).toEqual([]);
  expect(tabCreates(c)).toEqual([]);
  expect(existsSync(join(c.s.root, "tmux-open.jsonl"))).toBe(false);
  expect(existsSync(lockPathFor(c.s.ctx.stateDir, c.dir))).toBe(false);
}, 18_000);

test("[REQ-1061] cancel uses the newest witness or pane-id record when neither stage is live", async () => {
  const c = await space(), e = c.seed();
  const witness = deliveryPaths(c.s.ctx.stateDir, e.terminal), byId = deliveryPaths(c.s.ctx.stateDir, e.pane);
  mkdirSync(join(c.s.ctx.stateDir, "deliveries"), { recursive: true });
  const last: DeliveryState = { schema: 1, pane: e.pane, pid: c.a.pid, phase: "ended", typed: true, outcome: "SENT", at: 1000 };
  writeFileSync(witness.state, JSON.stringify(last));
  writeFileSync(byId.state, JSON.stringify({ ...last, typed: false, outcome: "CANCELLED", at: 900 }));
  const typed = await cancel(c, e.pane);
  expect(typed.code).toBe(3);
  expect(json(typed)).toMatchObject({ running: false, last: "SENT", typed: true });
  expect(typed.stdout + typed.stderr).toContain("do not type it again");
  writeFileSync(byId.state, JSON.stringify({ ...last, phase: "typing", typed: false, outcome: null, at: 1100 }));
  const uncertain = await cancel(c, e.pane);
  expect(uncertain.code).toBe(4);
  expect(json(uncertain)).toMatchObject({ running: false, last: null });
  expect(writes(c)).toEqual([]);
  expect(enters(c, e.pane)).toEqual([]);
}, 14_000);

test("[REQ-1061] an unwritable delivery state stops the stage before it types", async () => {
  const c = await space(), e = c.seed({ agentStatus: "working", screens: [simAgentScreen("esc to interrupt")] });
  const path = deliveryPaths(c.s.ctx.stateDir, e.pane).state;
  const stage = deliver(c, e.pane, "do not send without a record", 14_000);
  try {
    await until(() => existsSync(path) && JSON.parse(readFileSync(path, "utf8")).phase === "waiting", 5000);
    await withSimulatorLock(c, () => {
      rmSync(path, { force: true });
      mkdirSync(path);
      mutateSim(c, s => {
        const child = s.tabs.flatMap(t => panesOf(t.tree)).find(p => p.id === e.pane)!;
        child.agentStatus = "idle";
        child.screens = [simAgentScreen()];
      });
    });
  } finally {
    await stage;
  }
  expect((await stage).code).toBe(1);
  expect(windowLog(c)).toContain("FAILED: could not note that typing begins; nothing typed:");
  expect(writes(c)).toEqual([]);
  expect(enters(c, e.pane)).toEqual([]);
}, 16_000);

test("[REQ-1061] moving a pane preserves the witness lock and lets cancel find the live stage", async () => {
  const c = await space();
  const e = c.seed({ agentStatus: "working", screens: [simAgentScreen("esc to interrupt")] });
  const args = (pane: string) => ["--deliver-to", pane, "--mux", "herdr", "--expect-witness", e.terminal, "--prompt", "never send this"];
  const paths = deliveryPaths(c.s.ctx.stateDir, e.terminal);
  const first = collect(spawnBun(c.s, "scripts/ticket-window.ts", args(e.pane)), "", 15_000);
  try {
    await until(() => existsSync(paths.lock) && existsSync(paths.state), 5000);
    const simLock = c.s.env.QA_HERDR_STATE + ".lock";
    await until(() => {
      try { mkdirSync(simLock); return true; }
      catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
    }, 3000);
    let moved: string;
    try {
      const s = c.s.sim();
      s.workspaces.push({ id: "w9", focused: false });
      expect(simRunner(s)(["pane", "move", e.pane, "--workspace", "w9", "--new-tab", "--no-focus"]).ok).toBe(true);
      moved = s.tabs.flatMap(t => panesOf(t.tree)).find(p => p.terminal === e.terminal)!.id;
      expect(moved).not.toBe(e.pane);
      c.s.saveSim(s);
    } finally { rmSync(simLock, { recursive: true, force: true }); }
    expect((await runBun(c.s, "scripts/ticket-window.ts", args(moved))).code).toBe(9);
    const reply = await cancel(c, moved);
    expect(reply.code).toBe(0);
    expect(json(reply)).toMatchObject({ cancelled: true, typed: false });
    expect((await first).code).toBe(10);
    expect(writes(c)).toEqual([]);
    expect(enters(c, moved)).toEqual([]);
  } finally { await first; }
}, 18_000);

test("[REQ-1061] a past-start delivery times out after the shorter readiness wait without typing", async () => {
  const c = await space(), e = c.seed({ agentStatus: "working", screens: [simAgentScreen("esc to interrupt")] });
  const started = performance.now();
  const result = await collect(spawnBun(c.s, "scripts/ticket-window.ts", [
    "--deliver-to", e.pane, "--mux", "herdr", "--past-start", "--prompt", "wait until ready",
  ]), "", 50_000);
  const elapsed = performance.now() - started;
  expect(result.code).toBe(4);
  expect(elapsed).toBeGreaterThanOrEqual(29_000);
  expect(elapsed).toBeLessThan(38_000);
  expect(windowLog(c)).toContain(e.pane + " TIMEOUT");
  expect(writes(c)).toEqual([]);
  expect(enters(c, e.pane)).toEqual([]);
}, 60_000);

test("[REQ-1052] a failed kept-text copy rolls back the claim before opening", async () => {
  const c = await space(), text = ticketText(c);
  const briefs = join(c.s.ctx.stateDir, "briefs");
  writeFileSync(briefs, "not a directory");
  const result = await start(c, [...startOnly, ...text]);
  expect(result.code).toBe(1);
  expect(readFileSync(briefs, "utf8")).toBe("not a directory");
  expect(claims(c)).toEqual([]);
  expect(tabCreates(c)).toEqual([]);
  expect(existsSync(lockPathFor(c.s.ctx.stateDir, c.dir))).toBe(false);
  rmSync(briefs);
  expect((await start(c, [...startOnly, ...text])).code).toBe(0);
  expect(keptText(c)).toHaveLength(1);
}, 18_000);

test("[REQ-1061] dropping the first copy then losing readiness is NOT_SENT, not TIMEOUT", async () => {
  const c = await space(), e = c.seed({ dropSendTexts: 1 });
  const shim = join(c.s.bin, "herdr"), delegate = join(c.s.bin, "herdr-sim");
  renameSync(shim, delegate);
  writeFileSync(shim, "#!" + process.execPath + " --no-env-file\n" + [
    'import { readFileSync, writeFileSync } from "node:fs";',
    'const args = process.argv.slice(2);',
    'const result = Bun.spawnSync([' + JSON.stringify(delegate) + ', ...args]);',
    'if (result.exitCode === 0 && args[0] === "pane" && args[1] === "send-text") {',
    '  const path = process.env.QA_HERDR_STATE, state = JSON.parse(readFileSync(path));',
    '  const panes = tree => tree.pane ? [tree.pane] : [...panes(tree.first), ...panes(tree.second)];',
    '  const pane = state.tabs.flatMap(t => panes(t.tree)).find(p => p.id === args[2]);',
    '  pane.agentStatus = "working"; pane.screens = ["Claude Code\\nesc to interrupt\\n❯ "];',
    '  writeFileSync(path, JSON.stringify(state));',
    '}',
    'process.stdout.write(result.stdout); process.stderr.write(result.stderr); process.exit(result.exitCode);',
  ].join("\n"), { mode: 0o755 });
  const result = await deliver(c, e.pane, "not yet ready", 120_000);
  expect(result.code).toBe(8);
  expect(windowLog(c)).toContain("NOT_SENT: the first copy never reached the input box,");
  expect(writes(c)).toEqual([["pane", "send-text", e.pane, "not yet ready"]]);
  expect(enters(c, e.pane)).toEqual([]);
}, 150_000);

test("[REQ-1061] an agent that blocks after Enter does not receive a second Enter", async () => {
  const c = await space(), e = c.seed({ takesPrompt: false });
  const shim = join(c.s.bin, "herdr"), delegate = join(c.s.bin, "herdr-sim");
  renameSync(shim, delegate);
  writeFileSync(shim, "#!" + process.execPath + " --no-env-file\n" + [
    'import { readFileSync, writeFileSync } from "node:fs";',
    'const args = process.argv.slice(2);',
    'const result = Bun.spawnSync([' + JSON.stringify(delegate) + ', ...args]);',
    'if (result.exitCode === 0 && args[0] === "pane" && args[1] === "send-keys" && args[3] === "enter") {',
    '  const path = process.env.QA_HERDR_STATE, state = JSON.parse(readFileSync(path));',
    '  const panes = tree => tree.pane ? [tree.pane] : [...panes(tree.first), ...panes(tree.second)];',
    '  state.tabs.flatMap(t => panes(t.tree)).find(p => p.id === args[2]).agentStatus = "blocked";',
    '  writeFileSync(path, JSON.stringify(state));',
    '}',
    'process.stdout.write(result.stdout); process.stderr.write(result.stderr); process.exit(result.exitCode);',
  ].join("\n"), { mode: 0o755 });
  const prompt = "stay in the input box";
  const result = await deliver(c, e.pane, prompt, 60_000);
  expect(result.code).toBe(18);
  expect(windowLog(c)).toContain(e.pane + " UNCONFIRMED");
  expect(writes(c)).toEqual([["pane", "send-text", e.pane, prompt]]);
  expect(enters(c, e.pane)).toHaveLength(1);
}, 70_000);
for (const scenario of ["granted", "no grant", "unquotable settings path"] as const) {
  test("[REQ-1406] ticket launch uses settings only for a usable repo grant: " + scenario, async () => {
    const c = await space();
    let state = c.s.ctx.stateDir;
    if (scenario === "unquotable settings path") {
      state = join(c.s.root, "state with spaces");
      renameSync(c.s.ctx.stateDir, state);
    }
    if (scenario !== "no grant") seedPushDecision(state, c.dir, true);

    const result = await start(c, startOnly, { ORCHESTRATOR_STATE_DIR: state }, 35_000);
    expect(result.code).toBe(0);
    const files = readdirSync(join(state, "claims"));
    expect(files).toHaveLength(1);
    const claim = files[0]!.replace(/\.json$/, "");
    const launch = c.s.calls().filter(a => a[0] === "pane" && a[1] === "run");
    expect(launch).toHaveLength(1);
    const line = launch[0]![3]!;
    expect(line).toContain(claim);
    if (scenario === "granted") {
      expectPushSettings(line, state, claim);
    } else {
      expect(line).not.toMatch(/\s--settings(?:\s|=)/);
      if (scenario === "unquotable settings path") {
        const { grantsNote } = json(result);
        expect(grantsNote).toEqual(expect.any(String));
        expect(grantsNote).toContain(join(state, "launch-settings", claim + ".json"));
      }
    }
  }, 50_000);
}

for (const decision of ["unasked", "declined", "unusable settings path"] as const) {
  test("[REQ-1159] print-line reports grant status and only necessary notes: " + decision, async () => {
    const c = await space();
    const unusable = decision === "unusable settings path";
    const state = unusable ? join(c.s.root, "state with spaces") : c.s.ctx.stateDir;
    if (unusable) renameSync(c.s.ctx.stateDir, state);
    if (decision !== "unasked") seedPushDecision(state, c.dir, unusable);

    const result = await start(c, ["--print-line"], { ORCHESTRATOR_STATE_DIR: state }, 35_000);
    expect(result.code).toBe(0);
    const printed = json(result);
    expect(printed.grants).toBe(decision === "unasked" ? "unasked" : "settled");
    if (unusable) expect(printed.grantsNote).toContain(join(state, "launch-settings"));
    else expect(printed).not.toHaveProperty("grantsNote");
    expect(tabCreates(c)).toEqual([]);
    expect(c.s.calls().filter(a => a[0] === "pane" && a[1] === "run")).toEqual([]);
  }, 50_000);
}
