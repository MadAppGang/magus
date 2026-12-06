import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { managerSpace, mutateSim, until, json, type ManagerSpace } from "./lib/child-process-testdata";
import { collect, runBun, spawnBun } from "./lib/process-testdata";
import { lockPathFor } from "./lib/window";
import { simAgentScreen } from "./lib/testdata/herdr-sim";
import { deliveryPaths } from "./lib/deliver-core.ts";
const contexts: ManagerSpace[] = [];
const space = async () => { const c = await managerSpace(); contexts.push(c); return c; };
afterEach(async () => { for (const c of contexts.splice(0)) await c.cleanup(); });
const start = (c: ManagerSpace, extra: string[] = [], env: Record<string, string> = {}) =>
  runBun(c.s, "scripts/ticket-window.ts", ["--dir", c.dir, "--name", "new-window", "--colour", "green", ...extra], "", env);
function stored(c: ManagerSpace) {
  writeFileSync(join(c.s.ctx.stateDir, "config.json"), JSON.stringify({ schema: 1, multiplexer: "herdr", multiplexerAnsweredAt: 1 }));
}
test("[REQ-402, REQ-403] TEST-2601 stored herdr in plain tmux creates a tab in the focused workspace, using the fallback executable too", async () => {
  const c = await space(); stored(c);
  const fallback = join(c.s.env.HOME!, ".local", "bin"); mkdirSync(fallback, { recursive: true });
  renameSync(join(c.s.bin, "herdr"), join(fallback, "herdr"));
  const r = await start(c, [], { HERDR_ENV: "", HERDR_PANE_ID: "", HERDR_WORKSPACE_ID: "", TMUX: "host" });
  expect(r.code).toBe(0);
  const opened = json(r);
  expect(opened).toMatchObject({ multiplexer: "herdr", dir: c.dir });
  expect(c.s.calls().filter(a => a[0] === "pane" && a[1] === "run")).toEqual([
    ["pane", "run", opened.pane, expect.stringContaining("claude -w new-window -n new-window '/color green'")],
  ]);
  expect(c.s.calls().filter(a => a[0] === "tab" && a[1] === "create")).toEqual([
    ["tab", "create", "--workspace", "w1", "--cwd", c.dir, "--label", "new-window", "--no-focus"],
  ]);
  await until(() => !existsSync(lockPathFor(c.s.ctx.stateDir, c.dir)));
}, 15_000);
test("[REQ-402] TEST-2601 no server for the stored herdr choice is an error, never silent tmux fallback", async () => {
  const c = await space(); stored(c);
  mutateSim(c, s => { s.responses = [{ argv: ["workspace", "list"], exitCode: 1, stderr: JSON.stringify({ error: { code: "server_not_running", message: "no server" } }) }]; });
  const r = await start(c, [], { HERDR_ENV: "", HERDR_PANE_ID: "", HERDR_WORKSPACE_ID: "", TMUX: "host" });
  expect(r.code).toBe(1);
  expect(r.stdout + r.stderr).toContain("herdr is your stored choice for new ticket windows, but no herdr server answers. Start herdr, or run orch-config.ts multiplexer --set tmux.");
  expect(c.s.calls().filter(a => a[0] === "tab" && a[1] === "create")).toEqual([]);
}, 15_000);
for (const location of ["outside", "tmux", "herdr", "forced-herdr"] as const) test("[REQ-403] TEST-2601 --session routes " + location + " without allowing stored preference to override tmux", async () => {
  const c = await space(); stored(c);
  const env: Record<string, string> = location === "outside" ? { HERDR_ENV: "", HERDR_PANE_ID: "", TMUX: "" } :
    location === "tmux" ? { HERDR_ENV: "", HERDR_PANE_ID: "", TMUX: "host" } :
    location === "forced-herdr" ? { ORCHESTRATOR_MULTIPLEXER: "herdr" } : {};
  const r = await start(c, ["--session", "work", "--dry-run"], env);
  if (location === "outside" || location === "tmux") {
    expect(r.code).toBe(0); expect(json(r).multiplexer).toBe("tmux");
  } else {
    expect(r.code).toBe(1); expect(r.stdout + r.stderr).toContain("--session is tmux only");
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
  const r = await start(c, ["--prompt", "report"]);
  expect(r.code).toBe(0);
  const log = join(c.s.ctx.stateDir, "ticket-window.log");
  await until(() => existsSync(log) && readFileSync(log, "utf8").includes("GONE"));
  expect(c.s.calls().filter(a => a[1] === "send-text")).toEqual([]);
  await until(() => !existsSync(lockPathFor(c.s.ctx.stateDir, c.dir)));
}, 30_000);
test("[REQ-425] TEST-2602 a failed pane witness prevents even the launch line and releases the lock", async () => {
  const c = await space(); mutateSim(c, s => { s.failArgv = ["pane", "get"]; });
  const r = await start(c);
  expect(r.code).toBe(1);
  expect(c.s.calls().filter(a => a[1] === "run")).toEqual([]);
  expect(existsSync(lockPathFor(c.s.ctx.stateDir, c.dir))).toBe(false);
}, 15_000);
// Delivery waits out a settle, the Enter delay and the post-Enter pause, so it needs more than runBun's default cap.
const deliver = (c: ManagerSpace, pane: string, prompt: string, cap = 25_000) =>
  collect(spawnBun(c.s, "scripts/ticket-window.ts", ["--deliver-to", pane, "--mux", "herdr", "--prompt", prompt], c.s.env), "", cap);
const windowLog = (c: ManagerSpace) => readFileSync(join(c.s.ctx.stateDir, "ticket-window.log"), "utf8");
const enters = (c: ManagerSpace, pane: string) => c.s.calls().filter(a => a[0] === "pane" && a[1] === "send-keys" && a[2] === pane && a[3] === "enter");
test("deliver logs SENT when the session starts working on the prompt", async () => {
  const c = await space(), e = c.seed();
  const r = await deliver(c, e.pane, "report the result");
  expect(windowLog(c)).toContain(`${e.pane} SENT: report the result`);
  expect(r.code).toBe(0);
  expect(c.s.calls().filter(a => a[1] === "send-text")).toEqual([["pane", "send-text", e.pane, "report the result"]]);
  expect(enters(c, e.pane)).toHaveLength(1);
}, 30_000);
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
test("deliver never counts a turn that finished while it waited to type as the prompt landing", async () => {
  // Working when sampled, done once the wait before typing is over; every typed copy is lost.
  const c = await space(), e = c.seed({ agentStatus: "working", statusSequence: ["done"], dropSendTexts: 2 });
  const atRest = JSON.stringify({ id: "cli:agent:wait", result: { type: "agent_info", agent: { pane_id: e.pane, agent: "claude", agent_status: "idle" } } });
  mutateSim(c, s => { s.responses = [{ argv: ["agent", "wait", e.pane], times: 1, stdout: atRest }]; });
  const r = await deliver(c, e.pane, "report the result");
  expect(windowLog(c)).not.toContain(`${e.pane} SENT`);
  expect(windowLog(c)).toContain(`${e.pane} NOT_SENT`);
  expect(r.code).toBe(8);
  expect(c.s.calls().filter(a => a[1] === "send-text")).toHaveLength(2);
}, 30_000);
test("deliver presses a second Enter when the prompt stays in the input box", async () => {
  const c = await space(), e = c.seed();
  // The first Enter reaches herdr but Claude Code ignores it, so the prompt stays typed in the input box.
  mutateSim(c, s => { s.responses = [{ argv: ["pane", "send-keys", e.pane, "enter"], stdout: JSON.stringify({ id: "cli:pane:send-keys", result: { type: "pane_send_keys", pane_id: e.pane } }) }]; });
  const r = await deliver(c, e.pane, "report the result");
  expect(windowLog(c)).toContain(`${e.pane} SENT (needed a second Enter): report the result`);
  expect(r.code).toBe(0);
  expect(c.s.calls().filter(a => a[1] === "send-text")).toHaveLength(1);
  expect(enters(c, e.pane)).toHaveLength(2);
}, 30_000);

const writes = (c: ManagerSpace) => c.s.calls().filter(a => a[1] === 'send-text');
const cancel = (c: ManagerSpace, pane: string) => runBun(c.s, 'scripts/ticket-window.ts', ['--cancel-deliver', pane]);
const waitLog = (c: ManagerSpace, fragment: string, cap: number) => until(() => existsSync(join(c.s.ctx.stateDir, 'ticket-window.log')) && windowLog(c).includes(fragment), cap);

test('REQ-10: an idle pane with a ticking band receives the first prompt exactly once within the cap', async () => {
  const c = await space();
  const screens = Array.from({ length: 120 }, (_, i) => simAgentScreen('orchestrator · 1 session\n○ api-manager  idle ' + i + 's'));
  const { pane } = c.seed({ screens });
  const result = await deliver(c, pane, 'check the band');
  expect(result.code).toBe(0);
  expect(windowLog(c)).toContain(pane + ' SENT: check the band');
  expect(writes(c)).toEqual([['pane', 'send-text', pane, 'check the band']]);
}, 30000);

test('REQ-10: delivery retries a transient screen read and sends once after recovery', async () => {
  const c = await space(), { pane } = c.seed();
  const argv = ['agent', 'read', pane];
  mutateSim(c, s => { s.responses = [{ argv, times: 3, exitCode: 1, stderr: JSON.stringify({ error: { code: 'timeout', message: 'could not read ' + pane + ': timed out' } }) }]; });
  const result = await deliver(c, pane, 'after retry');
  expect(result.code).toBe(0);
  expect(c.s.calls().filter(a => argv.every((word, i) => a[i] === word)).length).toBeGreaterThan(3);
  expect(windowLog(c)).toContain(pane + ' SENT: after retry');
  expect(windowLog(c)).not.toContain(pane + ' FAILED');
  expect(writes(c)).toEqual([['pane', 'send-text', pane, 'after retry']]);
}, 30000);

test('REQ-12: a second stage on the same pane exits 9 while the first still sends exactly once', async () => {
  const c = await space(), { pane } = c.seed();
  const paths = deliveryPaths(c.s.ctx.stateDir, pane);
  const [first, second] = await Promise.all([deliver(c, pane, 'first copy'), (async () => {
    await until(() => existsSync(paths.lock) && existsSync(paths.state));
    return deliver(c, pane, 'second copy');
  })()]);
  expect(first.code).toBe(0); expect(second.code).toBe(9);
  expect(windowLog(c)).toContain(pane + ' DUPLICATE');
  expect(windowLog(c)).toContain(pane + ' SENT: first copy');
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
  expect(again.code).toBe(0); expect(json(again)).toMatchObject({ pane, running: false });
}, 30000);

test('REQ-14: cancel on a pane without a delivery is a no-op; extra flags are refused', async () => {
  const c = await space(), { pane } = c.seed();
  const reply = await cancel(c, pane);
  expect(reply.code).toBe(0); expect(json(reply)).toMatchObject({ pane, running: false, last: null });
  const invalid = await runBun(c.s, 'scripts/ticket-window.ts', ['--cancel-deliver', pane, '--prompt', 'unexpected']);
  expect(invalid.code).toBe(1); expect(writes(c)).toEqual([]);
});

test('REQ-10: an unreadable pane witness is retried rather than mistaken for a gone pane', async () => {
  const c = await space(), { pane, terminal } = c.seed();
  const argv = ['pane', 'get', pane];
  mutateSim(c, s => { s.responses = [{ argv, times: 3, exitCode: 1, stderr: JSON.stringify({ error: { code: 'timeout', message: 'timed out' } }) }]; });
  const result = await collect(spawnBun(c.s, 'scripts/ticket-window.ts', ['--deliver-to', pane, '--mux', 'herdr', '--expect-witness', terminal, '--prompt', 'after pane check']), '', 25_000);
  expect(result.code).toBe(0);
  expect(c.s.calls().filter(a => argv.every((word, i) => a[i] === word)).length).toBeGreaterThan(3);
  expect(windowLog(c)).toContain(pane + ' SENT: after pane check');
  expect(writes(c)).toEqual([['pane', 'send-text', pane, 'after pane check']]);
}, 30000);
