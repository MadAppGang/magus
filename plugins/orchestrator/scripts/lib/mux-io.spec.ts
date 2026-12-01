import { afterEach, expect, test } from "bun:test";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { managerSpace, type ManagerSpace, mutateSim, json } from "./child-process-testdata";
import { runBun, psTable, spawnEval, collect, script } from "./process-testdata";
import { panesOf } from "./testdata/herdr-sim";
import { readIdentity } from "./record-store";
import { MANAGER, SELF } from "../../tests/testdata";
import { paneIO } from "./mux/io";
import type { HerdrResult } from "./herdr-cli";

const herdrOk = (stdout: string): HerdrResult => ({ ok: true, exitCode: 0, stdout, stderr: "", timedOut: false, json: null, errorCode: null });
const herdrRefused = (code: string, message: string): HerdrResult => {
  const stderr = JSON.stringify({ error: { code, message }, id: "cli:agent:read" });
  return { ok: false, exitCode: 1, stdout: "", stderr, timedOut: false, json: JSON.parse(stderr), errorCode: code };
};
const NOT_IDLE = "cannot read 200 lines while w1:p2 is working: its alternate-screen history can only be captured by scrolling while idle. Wait and retry, or use --source visible";
/** A herdr whose `agent read` gives `agentRead`, and whose `pane read` gives the screen named by its source. */
function fakeHerdr(agentRead: HerdrResult) {
  const calls: string[][] = [];
  const herdr = (args: readonly string[]): HerdrResult => {
    calls.push([...args]);
    if (args[0] === "agent" && args[1] === "read") return agentRead;
    if (args[0] === "pane" && args[1] === "read") return herdrOk("screen from pane read " + args[4]);
    return herdrRefused("unsupported_test_command", args.join(" "));
  };
  return { calls, io: paneIO("herdr", { herdr }) };
}
test("herdr read falls back to the visible screen while the agent works", () => {
  const { calls, io } = fakeHerdr(herdrRefused("agent_not_idle", NOT_IDLE));
  expect(io.read("w1:p2", { lines: 200, source: "recent" })).toEqual({ ok: true, text: "screen from pane read visible" });
  expect(calls).toEqual([
    ["agent", "read", "w1:p2", "--source", "recent-unwrapped", "--lines", "200"],
    ["pane", "read", "w1:p2", "--source", "visible"],
  ]);
});
for (const refusal of [herdrRefused("sim_failure", "staged herdr failure"), { ...herdrRefused("timeout", "x"), errorCode: null, json: null, stderr: "", timedOut: true, exitCode: null }])
  test("herdr read still reports a refusal it does not know: " + (refusal.errorCode ?? "timed out"), () => {
    const { calls, io } = fakeHerdr(refusal);
    expect(io.read("w1:p2", { lines: 200, source: "recent" })).toMatchObject({ ok: false, gone: false, error: expect.stringContaining("could not read w1:p2") });
    expect(calls).toEqual([["agent", "read", "w1:p2", "--source", "recent-unwrapped", "--lines", "200"]]);
  });
test("herdr read of a pane with no agent still asks pane read for recent lines", () => {
  const { calls, io } = fakeHerdr(herdrRefused("agent_not_found", "agent target w1:p2 not found"));
  expect(io.read("w1:p2", { lines: 200, source: "recent" })).toEqual({ ok: true, text: "screen from pane read recent-unwrapped" });
  expect(calls.at(-1)).toEqual(["pane", "read", "w1:p2", "--source", "recent-unwrapped", "--lines", "200"]);
});
test("tmux read argv is unchanged", () => {
  const calls: string[][] = [];
  const io = paneIO("tmux", { tmux: argv => { calls.push([...argv]); return { ok: true, out: "tmux screen" }; } });
  expect(io.read("%5", { lines: 200, source: "recent" })).toEqual({ ok: true, text: "tmux screen" });
  expect(io.read("%5", { lines: 200, source: "visible" })).toEqual({ ok: true, text: "tmux screen" });
  expect(calls).toEqual([["capture-pane", "-p", "-J", "-t", "%5", "-S", "-200"], ["capture-pane", "-p", "-t", "%5"]]);
});
const contexts: ManagerSpace[] = [];
const space = async () => { const c = await managerSpace(); contexts.push(c); return c; };
afterEach(async () => { for (const c of contexts.splice(0)) await c.cleanup(); });
const probeError = (c: ManagerSpace, code: string) => mutateSim(c, s => { s.responses = [{ argv: ["pane", "process-info"], times: 50, exitCode: 1, stderr: JSON.stringify({ error: { code, message: code } }) }]; });
const query = (c: ManagerSpace) => c.a.run("scripts/orch-config.ts", ["multiplexer"], "", c.s.env);
const start = (c: ManagerSpace) => c.a.run("hooks/session-record.ts", [], JSON.stringify({ session_id: SELF, hook_event_name: "SessionStart", source: "startup", cwd: c.dir }), c.s.env);
for (const hosts of [true, false]) test("[REQ-401, REQ-404] TEST-2501 process ancestry distinguishes herdr-in-tmux from tmux-in-herdr, hosts=" + hosts, async () => {
  const c = await space(); c.s.env.TMUX = "host";
  psTable(c.s, "$CALLER " + (hosts ? process.pid : "333333") + "\n" + process.pid + " 1\n");
  if (!hosts) mutateSim(c, s => { panesOf(s.tabs[0]!.tree)[0]!.shellPid = 777777; });
  const r = await query(c);
  expect(r.code).toBe(0);
  expect(json(r).session).toEqual({ mux: hosts ? "herdr" : "tmux", source: "detected", nesting: hosts ? "herdr-in-tmux" : "tmux-in-herdr" });
  await start(c);
  expect(readIdentity(c.s.ctx, MANAGER)?.herdr).toEqual(hosts ? { pane: "w1:p1", tab: "w1:t1", workspace: "w1" } : null);
  if (!hosts) expect((await c.run(["list"])).code).toBe(10);
}, 15_000);
test("[REQ-401, REQ-404, REQ-417] TEST-2501 stderr pane_not_found agrees across config, hook and child command", async () => {
  const c = await space(); c.s.env.TMUX = "host"; probeError(c, "pane_not_found");
  expect(json(await query(c)).session).toEqual({ mux: "tmux", source: "detected", nesting: "tmux-in-herdr" });
  await start(c); expect(readIdentity(c.s.ctx, MANAGER)?.herdr).toBeNull();
  expect((await c.run(["list"])).code).toBe(10);
}, 15_000);
test("[REQ-404] TEST-2502 a failed process table proves nothing and the hook keeps the herdr ids", async () => {
  const c = await space(); c.s.env.TMUX = "host"; psTable(c.s, null);
  expect(json(await query(c)).session).toMatchObject({ mux: "herdr", nesting: "herdr-in-tmux" });
  await start(c); expect(readIdentity(c.s.ctx, MANAGER)?.herdr?.pane).toBe("w1:p1");
}, 15_000);
for (const exists of [true, false]) for (const tmux of [true, false])
  test("[REQ-404] TEST-2502 server_not_running socket present=" + exists + " tmux=" + tmux, async () => {
    const c = await space(); if (tmux) c.s.env.TMUX = "host";
    if (!exists) rmSync(c.s.env.HERDR_SOCKET_PATH!);
    probeError(c, "server_not_running");
    const r = await query(c);
    if (exists) expect(json(r).session).toMatchObject({ mux: "herdr" });
    else if (tmux) expect(json(r).session).toMatchObject({ mux: "tmux" });
    else { expect(r.code).toBe(1); expect(json(r).session).toEqual({ error: "not inside tmux or herdr" }); }
  }, 15_000);
test("[REQ-401, REQ-434] TEST-2503 valid forces probe nesting when both environments are present", async () => {
  const c = await space(); c.s.env.TMUX = "host";
  for (const forced of ["tmux", "herdr", "bad"]) {
    c.s.env.ORCHESTRATOR_MULTIPLEXER = forced;
    await query(c);
  }
  expect(c.s.calls()).toEqual(Array.from({ length: 2 }, () => ["pane", "process-info", "--pane", "w1:p1"]));
}, 15_000);
test("[REQ-404, REQ-434] TEST-2503 probe timeout stays unknown; fallback availability and execution use the same executable", async () => {
  const c = await space(), fallbackDir = join(c.s.env.HOME!, ".local", "bin");
  mkdirSync(fallbackDir, { recursive: true });
  renameSync(join(c.s.bin, "herdr"), join(fallbackDir, "herdr"));
  const q = await query(c);
  expect(json(q).herdrInstalled).toBe(true);
  expect(c.s.calls()).toContainEqual(["pane", "process-info", "--pane", "w1:p1"]);
  rmSync(join(fallbackDir, "herdr"));
  expect(json(await query(c)).herdrInstalled).toBe(false);
  // The injectable runner is public: a timed-out external dependency is unknown,
  // not "absent", without making the process test wait on a real server.
  const code = [
    "const {sessionMuxNow}=await import(process.env.QA_MODULE);",
    "console.log(JSON.stringify(sessionMuxNow(JSON.parse(process.env.QA_ENV),{home:process.env.HOME,stateDir:process.env.ORCHESTRATOR_STATE_DIR,run:()=>({ok:false,exitCode:null,stdout:'',stderr:'timeout',timedOut:true,json:null,errorCode:null}),ps:()=>null})));",
  ].join("\n");
  const r = await collect(spawnEval(c.s, code, { QA_MODULE: script("scripts/lib/mux/session.ts"), QA_ENV: JSON.stringify(c.s.env) }), "");
  expect(r.code).toBe(0); expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, mux: "herdr" });
}, 15_000);
