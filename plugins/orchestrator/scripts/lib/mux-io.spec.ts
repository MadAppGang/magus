import { afterEach, expect, test } from "bun:test";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { managerSpace, type ManagerSpace, mutateSim, json } from "./child-process-testdata";
import { runBun, psTable } from "./process-testdata";
import { simTab, simRunner } from "./testdata/herdr-sim";
import { readIdentity } from "./record-store";
import { MANAGER, SELF } from "../../tests/testdata";
import { installPlaceTmux } from "./place-process-testdata";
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
for (const herdrHosts of [true, false]) test("[REQ-1002] process ancestry determines the inner mux; herdr hosts=" + herdrHosts, async () => {
  const c = await space();
  Object.assign(c.s.env, { TMUX: "test,42,7", TMUX_PANE: "%8" });
  installPlaceTmux(c.s, "%8", herdrHosts ? process.pid : c.a.pid);
  mutateSim(c, s => { s.tabs[0]!.tree = { pane: { id: "w1:p1", terminal: "term_1", shellPid: herdrHosts ? c.a.pid : 777777 } }; });
  const r = await query(c);
  expect(r.code).toBe(0);
  expect(json(r).session).toEqual({ mux: herdrHosts ? "herdr" : "tmux", source: "detected", nesting: herdrHosts ? "herdr-in-tmux" : "tmux-in-herdr" });
  expect((await start(c)).code).toBe(0);
  expect(readIdentity(c.s.ctx, MANAGER)?.herdr).toEqual(herdrHosts ? { pane: "w1:p1", tab: "w1:t1", workspace: "w1" } : null);
}, 15_000);

test("[REQ-1005] an unreadable process table keeps the bound record's previous place", async () => {
  const c = await space();
  const before = readIdentity(c.s.ctx, MANAGER)?.herdr;
  psTable(c.s, null);
  probeError(c, "sim_failure");
  const r = await query(c);
  expect(r.code).toBe(1);
  expect(json(r).session.error).toContain("could not be read");
  expect((await start(c)).code).toBe(0);
  expect(readIdentity(c.s.ctx, MANAGER)?.herdr).toEqual(before);
  expect(c.s.reports()).toEqual([]);
}, 15_000);

test("[REQ-1003] herdr fallback availability and placement use the same executable", async () => {
  const c = await space(), fallbackDir = join(c.s.env.HOME!, ".local", "bin");
  mkdirSync(fallbackDir, { recursive: true });
  renameSync(join(c.s.bin, "herdr"), join(fallbackDir, "herdr"));
  const r = await query(c);
  expect(r.code).toBe(0);
  expect(json(r)).toMatchObject({ herdrInstalled: true, session: { mux: "herdr" } });
  rmSync(join(fallbackDir, "herdr"));
  expect(json(await query(c)).herdrInstalled).toBe(false);
}, 15_000);

test("[REQ-1004] herdr rename changes the tab containing the pane and leaves a missing pane alone", () => {
  const state = simTab(["w1:p1"]);
  state.tabs.push({ id: "w1:t2", workspace: "w1", tree: { pane: { id: "w1:p2", terminal: "term_2" } }, focused: "w1:p2", label: "before" });
  const io = paneIO("herdr", { herdr: simRunner(state) });
  expect(io.rename("missing", "wrong")).toMatchObject({ ok: false });
  expect(state.tabs[1]?.label).toBe("before");
  expect(io.rename("w1:p2", "updated")).toEqual({ ok: true });
  expect(state.tabs[1]?.label).toBe("updated");
  expect(state.tabs[0]?.label).not.toBe("updated");
});

test("[REQ-1004] tmux rename updates the owning window and leaves the other window untouched", () => {
  const labels = new Map([["@4", "before"], ["@5", "other"]]);
  const io = paneIO("tmux", { tmux: argv => {
    const target = argv[argv.indexOf("-t") + 1];
    const window = target === "%8" ? "@4" : target;
    if (!window || !labels.has(window)) return { ok: false, out: "can't find pane" };
    if (argv[0] === "rename-window") {
      labels.set(window, argv.at(-1)!);
      return { ok: true, out: "" };
    }
    const format = argv.find(a => a.includes("#{")) ?? "";
    return { ok: true, out: format.replace("#{window_id}", window).replace("#{pane_id}", "%8") + "\n" };
  } });
  expect(io.rename("%99", "wrong")).toMatchObject({ ok: false });
  expect(io.rename("%8", "new title")).toEqual({ ok: true });
  expect([...labels]).toEqual([["@4", "new title"], ["@5", "other"]]);
});
