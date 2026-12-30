import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { managerSpace, type ManagerSpace, mutateSim, json } from "./child-process-testdata";
import { collect, psTable, sandbox, script, spawnEval } from "./process-testdata";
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
for (const side of ["down", "right"] as const) {
  test("[REQ-1165] herdr splits " + side + " without focus and gives the new pane 28 percent", () => {
    const state = simTab(["w1:p1"]);
    const run = simRunner(state), dir = join(import.meta.dir, "testdata");
    const result = paneIO("herdr", { herdr: run }).split("w1:p1", { dir, side, share: 0.28 });
    expect(result).toMatchObject({ ok: true, pane: "w1:p2", witness: "term_2" });
    expect(state.tabs[0]?.focused).toBe("w1:p1");
    expect(state.tabs[0]?.tree).toMatchObject({ direction: side, ratio: 0.72, second: { pane: { id: "w1:p2", cwd: dir } } });
  });

  test("[REQ-1165] tmux splits " + side + " without focus and gives the new pane 28 percent", () => {
    const calls: string[][] = [], dir = join(import.meta.dir, "testdata");
    const io = paneIO("tmux", { tmux: argv => {
      calls.push([...argv]);
      if (argv[0] === "split-window" || argv[0] === "splitw" || argv[0] === "display-message" || argv[0] === "display") {
        const format = argv.find(a => a.includes("#{"));
        return { ok: true, out: format?.replaceAll("#{pane_id}", "%8").replaceAll("#{pane_pid}", "740") ?? "" };
      }
      return { ok: false, out: "unexpected command" };
    } });
    expect(io.split("%5", { dir, side, share: 0.28 })).toEqual({ ok: true, pane: "%8", witness: "%8:740" });
    const split = calls.find(a => a[0] === "split-window" || a[0] === "splitw")!;
    for (const [flag, value] of [["-t", "%5"], ["-c", dir], ["-l", "28%"]]) expect(split[split.indexOf(flag!) + 1]).toBe(value);
    expect(split).toContain("-d");
    expect(split).toContain(side === "down" ? "-v" : "-h");
    expect(split).not.toContain(side === "down" ? "-h" : "-v");
  });
}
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

for (const relation of ["matching", "wrong owner", "stale terminal", "invalid JSON", "wrong version", "missing version", "unmarked", "different root"] as const) {
  test("[REQ-30] herdr recognizes only a current session mark in the configured root: " + relation, () => {
    const root = mkdtempSync(join(tmpdir(), "qa-herdr-panes-"));
    const priorRoot = process.env.CLAUDISH_PANE_ROOT;
    const priorSocket = process.env.HERDR_SOCKET_PATH;
    try {
      const socket = join(root, "herdr.sock");
      const key = createHash("sha256").update(socket).digest("hex").slice(0, 12);
      process.env.HERDR_SOCKET_PATH = socket;
      process.env.CLAUDISH_PANE_ROOT = join(root, "active");
      const recordRoot = relation === "different root" ? join(root, "other") : process.env.CLAUDISH_PANE_ROOT;
      const directory = join(recordRoot, "herdr-panes", key);
      mkdirSync(directory, { recursive: true });
      const state = simTab(["w1:p1", "w1:p2"]);
      // The simulator's pane IDs and terminal IDs are a pair, just like a live tab.
      const tree = state.tabs[0]!.tree;
      function terminalFor(value: unknown): string | undefined {
        if (!value || typeof value !== "object") return undefined;
        if ("id" in value && value.id === "w1:p2" && "terminal" in value && typeof value.terminal === "string") return value.terminal;
        return Object.values(value).map(terminalFor).find(terminal => terminal !== undefined);
      }
      const terminal = terminalFor(tree);
      expect(terminal).toBeDefined();
      if (relation !== "unmarked") writeFileSync(join(directory, "session.json"),
        relation === "invalid JSON" ? "{" : JSON.stringify({
          version: relation === "missing version" ? undefined : relation === "wrong version" ? 2 : 1,
          pane_id: "w1:p2",
          terminal_id: relation === "stale terminal" ? terminal + "-stale" : terminal,
          owner_pane_id: relation === "wrong owner" ? "w1:p3" : "w1:p1",
        }));
      const result = paneIO("herdr", { herdr: simRunner(state) }).family("w1:p1");
      if (!result.ok) throw new Error(result.error);
      expect(result.slots).toEqual(new Set(relation === "matching" ? ["w1:p2"] : []));
    } finally {
      if (priorRoot === undefined) delete process.env.CLAUDISH_PANE_ROOT;
      else process.env.CLAUDISH_PANE_ROOT = priorRoot;
      if (priorSocket === undefined) delete process.env.HERDR_SOCKET_PATH;
      else process.env.HERDR_SOCKET_PATH = priorSocket;
      rmSync(root, { recursive: true, force: true });
    }
  });
}


test("[REQ-28] tmux family puts only the matching session mark in the slots", () => {
  const main = "%1";
  const owners: Record<string, string> = { "%1": "", "%2": main, "%3": "%99", "%4": "" };
  const io = paneIO("tmux", { tmux: argv => {
    const target = argv[argv.indexOf("-t") + 1] ?? main;
    const format = argv[argv.indexOf("-F") + 1] ?? argv.at(-1) ?? "";
    const render = (pane: string, index: number) => {
      const fields: Record<string, string> = {
        pane_id: pane, pane_index: String(index), pane_active: String(Number(pane === main)),
        window_width: "120", window_height: "40", "@claudish_owner": owners[pane] ?? "",
      };
      return format.replace(/#\{([^}]+)\}/g, (_, field: string) => fields[field] ?? "");
    };
    switch (argv[0]) {
      case "display":
      case "display-message": return { ok: true, out: render(main, 0) };
      case "list-panes": return { ok: true, out: Object.keys(owners).map(render).join("\n") };
      case "show-options":
      case "show-option": return { ok: true, out: owners[target] ?? "" };
      default: return { ok: false, out: "unexpected tmux command" };
    }
  } });
  const family = io.family(main);
  if (!family.ok) throw new Error(family.error);
  expect(family.slots).toEqual(new Set(["%2"]));
});

test("[REQ-1157] herdr family omits the board but keeps ordinary siblings in split order", () => {
  const state = simTab(["w1:p1", "w1:p2", "w1:p3"]);
  const io = paneIO("herdr", { herdr: simRunner(state) });
  const live = io.livePanes();
  expect(live.ok).toBe(true);
  if (!live.ok) throw new Error(live.error);
  expect(io.family("w1:p1", live.panes)).toMatchObject({ ok: true, order: ["w1:p1", "w1:p2", "w1:p3"] });
  const family = io.family("w1:p1", live.panes, new Set(["w1:p2"]));
  expect(family).toMatchObject({ ok: true, order: ["w1:p1", "w1:p3"] });
  if (!family.ok) throw new Error(family.error);
  expect(family.slots.has("w1:p2")).toBe(false);
});

const foregroundCases = [
  { label: "the pane's interactive shell with flags", command: "bash -i", own: true, expected: true },
  { label: "bash running a script as the pane process", command: "bash maintenance.sh", own: true, expected: false },
  { label: "a foreground child running a bash script", command: "bash maintenance.sh", expected: false },
  { label: "bash running a command with -c", command: "bash -c 'sleep 90'", own: true, expected: false },
  { label: "a bare dash is not an interactive flag", command: "bash -", own: true, expected: false },
  { label: "a bare double dash is not an interactive flag", command: "bash --", own: true, expected: false },
  { label: "a dash-prefixed script after the option terminator", command: "bash -- -job", own: true, expected: false },
  { label: "an interactive shell started by the first shell", command: "fish -i", expected: true },
  { label: "the descendant has the pane shell's argv", command: "bash -i", expected: null },
  { label: "argv matches the grandparent but not the immediate parent", command: "bash -i", middle: "zsh -i", expected: null },
  { label: "argv matches the immediate parent but not the pane", command: "fish -i", middle: "fish -i", expected: null },
  { label: "same executable but different flags from its ancestor", command: "bash -il", expected: true },
  { label: "an interactive shell outside the pane's ancestry", command: "fish -i", unrelated: true, expected: false },
  { label: "an unreadable foreground", command: null, expected: null },
] as const;

for (const mux of ["tmux", "herdr"] as const) {
  test("[REQ-1190, REQ-1220] " + mux + " distinguishes shell prompts, commands, ancestry and unreadable panes", async () => {
    const s = sandbox();
    try {
      const ps = join(s.bin, "ps");
      rmSync(ps);
      writeFileSync(ps, "#!" + process.execPath + " --no-env-file\n" + `
const args = process.argv.slice(2);
const { pane, foreground, rows } = JSON.parse(process.env.QA_PROCESS_TREE);
if (!rows) process.exit(1);
const fields = args.flatMap((arg, i) =>
  /^-[a-zA-Z]*o$/.test(arg) ? (args[i + 1] ?? "").split(/[ ,]+/) : []).filter(Boolean);
const index = args.findIndex(arg => arg === "-p" || arg === "--pid");
const pids = index === -1 ? Object.keys(rows).map(Number) : args[index + 1].trim().split(/[, ]+/).map(Number);
if (fields.length === 0) process.exit(1);
for (const pid of pids) {
  if (!rows[pid]) continue;
  const { command, parent } = rows[pid];
  const name = command.split(" ")[0];
  const row = { pid, ppid: parent, pgid: pid, tpgid: foreground, tty: "pts/4", tt: "pts/4",
    stat: pid === foreground ? "S+" : "S", state: "S", comm: name, ucomm: name, args: command, command };
  console.log(fields.map(field => row[field.split("=")[0]] ?? "").join(" "));
}
`, { mode: 0o755 });

      for (const scenario of foregroundCases) {
        const pane = 73001;
        const middle = pane + 2;
        const foreground = "own" in scenario ? pane : pane + 1;
        const rows = scenario.command === null ? null : {
          [pane]: { command: "bash -i", parent: 1 },
          ...("middle" in scenario ? { [middle]: { command: scenario.middle, parent: pane } } : {}),
          [foreground]: { command: scenario.command,
            parent: foreground === pane || "unrelated" in scenario ? 1 : "middle" in scenario ? middle : pane },
        };
        const result = await collect(spawnEval(s, `
          import { paneIO } from ${JSON.stringify(script("scripts/lib/mux/io.ts"))};
          const { pane, foreground, rows } = JSON.parse(process.env.QA_PROCESS_TREE);
          const mux = process.env.QA_MUX;
          const id = mux === "tmux" ? "%4" : "w1:p1";
          const args = rows?.[foreground].command.split(" ");
          const fields = { pane_id: id, pane_pid: pane, pane_current_command: args?.[0] ?? "bash", pane_tty: "/dev/pts/4" };
          const tmux = argv => {
            const format = argv.find(arg => arg.includes("#{")) ?? "";
            return { ok: true, out: format.replace(/#{(\\w+)}/g, (_, name) => fields[name] ?? "") };
          };
          const herdr = argv => {
            const ok = rows !== null && argv[0] === "pane" && argv[1] === "process-info" && argv.includes(id);
            const name = args?.[0];
            const json = ok ? { result: { process_info: {
              pane_id: id, shell_pid: pane, foreground_process_group_id: foreground,
              foreground_processes: [{ pid: foreground, argv0: name, name, argv: args }],
            } } } : { error: { code: "sim_failure", message: "process-info unavailable" } };
            return { ok, exitCode: ok ? 0 : 1, stdout: ok ? JSON.stringify(json) : "",
              stderr: ok ? "" : JSON.stringify(json), timedOut: false, json, errorCode: ok ? null : "sim_failure" };
          };
          console.log(JSON.stringify(paneIO(mux, { tmux, herdr }).shellForeground(id)));
        `, { QA_MUX: mux, QA_PROCESS_TREE: JSON.stringify({ pane, foreground, rows }) }), "");
        expect(result.code, scenario.label + ": " + result.stderr).toBe(0);
        expect(JSON.parse(result.stdout), scenario.label).toBe(scenario.expected);
      }
    } finally { s.cleanup(); }
  }, 120_000);
}
