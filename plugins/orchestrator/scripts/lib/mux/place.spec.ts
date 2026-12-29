import { expect, test } from "bun:test";
import { callerPlace, placeDeps, sessionMuxOf, type HerdrPaneRow, type PlaceDeps } from "./place";
import { simRunner, simTab, panesOf } from "../testdata/herdr-sim";

const row = (pane: string, session: string | null = null): HerdrPaneRow => ({
  pane, session, terminal: "term-" + pane, tab: "w9:t4", workspace: "w9",
});
const env = { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_TAB_ID: "w1:t1", HERDR_WORKSPACE_ID: "w1", CLAUDE_CODE_SESSION_ID: "self" };
const tmuxEnv = { TMUX: "/socket,42,7", TMUX_PANE: "%8" };
const own = row("w9:p4", "self"), foreign = row("w2:p1", "other");
const link = { window: "@4", session: "$7" };
const probes = (patch: Partial<PlaceDeps> = {}): PlaceDeps => ({
  herdrPanes: () => ({ ok: true, panes: [] }), herdrPane: () => "absent",
  tmuxRows: () => [link], hostsSelf: () => false, ...patch,
});
const herdr = (rows: HerdrPaneRow[], verdicts: Record<string, boolean | null>, patch: Partial<PlaceDeps> = {}) =>
  probes({ herdrPanes: () => ({ ok: true, panes: rows }), hostsSelf: (_, id) => verdicts[id] === undefined ? false : verdicts[id], ...patch });

test("[REQ-1001] a scanned process witness beats the session match and inherited workspace", () => {
  const scanned = row("w9:p8", "other");
  expect(callerPlace(env, herdr([own, foreign, scanned], { [scanned.pane]: true }, { herdrPane: () => foreign })))
    .toEqual({ ok: true, mux: "herdr", pane: scanned.pane, terminal: scanned.terminal, workspace: "w9", tab: "w9:t4", via: "process", forced: false, nesting: null });
});

test("[REQ-1001] only a unique matching session with unreadable ancestry is a fallback", () => {
  const cannotRead = { [own.pane]: null };
  expect(callerPlace(env, herdr([own], cannotRead))).toMatchObject({ ok: true, pane: own.pane, via: "session" });
  expect(callerPlace(env, herdr([own], {}))).toMatchObject({ ok: false, reason: "unknown" });
  expect(callerPlace(env, herdr([foreign], {}))).toMatchObject({ ok: false, reason: "unknown" });
  expect(callerPlace(env, herdr([own, row("w9:p5", "self")], {}))).toMatchObject({ ok: false, reason: "unknown" });
});

test("[REQ-1001] a failed list is unreadable unless the variable's live row proves ancestry", () => {
  const deps = probes({ herdrPanes: () => ({ ok: false, error: "simulated list timeout" }), herdrPane: () => own });
  expect(callerPlace(env, deps)).toEqual({ ok: false, reason: "unreadable", error: "which pane this session runs in could not be read: simulated list timeout" });
  expect(callerPlace(env, { ...deps, hostsSelf: (_, id) => id === own.pane })).toMatchObject({ ok: true, pane: own.pane, workspace: "w9", via: "process" });
});

test("[REQ-1002] the nearer proven pane wins; a herdr session match alone is a fallback", () => {
  const both = { ...env, ...tmuxEnv };
  const verified = { [own.pane]: true, "%8": true };
  const near = (mux: "herdr" | "tmux") => herdr([own], verified, { distance: candidate => candidate === mux ? 2 : 6 });
  for (const mux of ["herdr", "tmux"] as const) {
    expect(callerPlace(both, near(mux))).toMatchObject({ ok: true, mux, via: "process" });
    expect(callerPlace({ ...both, ORCHESTRATOR_MULTIPLEXER: mux }, near(mux))).toMatchObject({ ok: true, mux, via: "process", forced: true });
    const outer = mux === "tmux" ? "herdr" : "tmux";
    expect(callerPlace({ ...both, ORCHESTRATOR_MULTIPLEXER: outer }, near(mux))).toMatchObject({ ok: true, mux: outer, via: "variable", forced: true });
  }
  expect(callerPlace(both, herdr([own], { [own.pane]: null, "%8": true }, { between: () => false })))
    .toMatchObject({ ok: false, reason: "unreadable", error: expect.stringContaining("herdr pane " + own.pane) });
  expect(callerPlace(both, herdr([own], { [own.pane]: null }))).toMatchObject({ ok: true, mux: "herdr", via: "session" });
  expect(callerPlace(tmuxEnv, herdr([own], { [own.pane]: true, "%8": true }, { between: () => false })))
    .toMatchObject({ ok: true, mux: "tmux", nesting: null });
  expect(callerPlace(tmuxEnv, herdr([own], { [own.pane]: true }))).toMatchObject({ ok: true, mux: "herdr", via: "process" });
  const outside = callerPlace({}, probes());
  expect(outside).toEqual({ ok: false, reason: "none", error: "not inside tmux or herdr" });
  expect(sessionMuxOf(outside)).toMatchObject({ ok: false, error: "not inside tmux or herdr" });
});

test("[REQ-1084] refuses a session-only herdr match when the tmux pane is also unreadable", () => {
  const deps = herdr([own], { [own.pane]: null, [tmuxEnv.TMUX_PANE]: null });
  expect(callerPlace({ ...env, ...tmuxEnv }, deps))
    .toMatchObject({ ok: false, reason: "unreadable" });
});

test("[REQ-1084] takes the herdr session match when tmux does not host this session", () => {
  const deps = herdr([own], { [own.pane]: null, [tmuxEnv.TMUX_PANE]: false });
  expect(callerPlace({ ...env, ...tmuxEnv }, deps))
    .toMatchObject({ ok: true, mux: "herdr", pane: own.pane, via: "session", forced: false });
});

test("[REQ-1084] takes the herdr session match when tmux variables are absent", () => {
  const deps = herdr([own], { [own.pane]: null });
  expect(callerPlace(env, deps))
    .toMatchObject({ ok: true, mux: "herdr", pane: own.pane, via: "session", forced: false });
});

test("[REQ-1084] takes the forced herdr pane when both panes are unreadable", () => {
  const deps = herdr([own], { [own.pane]: null, [tmuxEnv.TMUX_PANE]: null });
  expect(callerPlace({ ...env, ...tmuxEnv, ORCHESTRATOR_MULTIPLEXER: "herdr" }, deps))
    .toMatchObject({ ok: true, mux: "herdr", pane: own.pane, forced: true });
});

test("[REQ-1002] tmux requires both ancestry and a current session row", () => {
  const locate = (rows: ReturnType<PlaceDeps["tmuxRows"]>, host: boolean | null, tmux = tmuxEnv.TMUX) =>
    callerPlace({ ...tmuxEnv, TMUX: tmux }, probes({ tmuxRows: () => rows, hostsSelf: () => host }));
  expect(locate([], true)).toMatchObject({ ok: false, reason: "unknown" });
  expect(locate([link], false)).toMatchObject({ ok: false, reason: "unknown" });
  expect(locate([link], null)).toMatchObject({ ok: false, reason: "unreadable" });
  expect(locate({ error: "list failed" }, true)).toMatchObject({ ok: false, reason: "unreadable" });
  expect(locate([link], true)).toEqual({ ok: true, mux: "tmux", pane: "%8", window: "@4", session: "$7", via: "process", forced: false, nesting: null });
  const rows = [{ ...link, session: "$2" }, link];
  for (const field of ["7", "$7"]) expect(locate(rows, true, "/socket,42," + field)).toMatchObject({ ok: true, session: "$7" });
  expect(locate(rows, true, "/socket,42,9")).toMatchObject({ ok: false, reason: "unknown" });
});

test("[REQ-1082] ambiguous tmux links inside herdr do not silently select the outer pane", () => {
  const nested = { ...env, ...tmuxEnv, HERDR_PANE_ID: own.pane, TMUX: "/socket,42,9" };
  const deps = herdr([own], { [own.pane]: true, "%8": true }, {
    herdrPane: () => own,
    tmuxRows: () => [link, { ...link, session: "$2" }],
    distance: mux => mux === "tmux" ? 2 : 6,
    between: mux => mux === "herdr",
  });
  expect(callerPlace(nested, deps)).toMatchObject({ ok: false, reason: "unreadable" });
  expect(callerPlace({ ...nested, TMUX: tmuxEnv.TMUX }, deps)).toMatchObject({
    ok: true, mux: "tmux", pane: "%8", window: "@4", session: "$7", via: "process",
  });
  expect(callerPlace({ ...nested, ORCHESTRATOR_MULTIPLEXER: "herdr" }, deps)).toMatchObject({
    ok: true, mux: "herdr", pane: own.pane, via: "variable", forced: true,
  });
});

test("[REQ-1002] a valid force can select the outer tmux but cannot invent a place or accept an invalid name", () => {
  const deps = herdr([own], { [own.pane]: true });
  const both = { ...env, ...tmuxEnv };
  expect(callerPlace({ ...both, ORCHESTRATOR_MULTIPLEXER: "tmux" }, deps)).toMatchObject({
    ok: true, mux: "tmux", via: "variable", forced: true, nesting: "herdr-in-tmux", session: "$7",
  });
  expect(callerPlace({ ...both, ORCHESTRATOR_MULTIPLEXER: "herdr" }, deps)).toMatchObject({ ok: true, mux: "herdr", via: "process", forced: true });
  expect(callerPlace({ ...env, ORCHESTRATOR_MULTIPLEXER: "tmux" }, deps)).toMatchObject({ ok: false, reason: "unknown", error: "ORCHESTRATOR_MULTIPLEXER=tmux, but not inside tmux (TMUX is unset)" });
  expect(callerPlace({ ...both, ORCHESTRATOR_MULTIPLEXER: "other" }, deps)).toMatchObject({ ok: false, reason: "unknown", error: 'invalid ORCHESTRATOR_MULTIPLEXER "other"; one of: tmux herdr' });
});

test("[REQ-1003] a stale pane absent on stderr does not hide the fourth herdr pane or a proven tmux fallback", () => {
  const state = simTab(["w9:p1", "w9:p2", "w9:p3", "w9:p4"]);
  state.workspaces[0] = { id: "w9", focused: false };
  state.workspaces.push({ id: "w1", focused: true });
  Object.assign(state.tabs[0]!, { id: "w9:t4", workspace: "w9" });
  const panes = panesOf(state.tabs[0]!.tree);
  panes.forEach((p, i) => { p.shellPid = 100 + i; });
  const run = simRunner(state);
  const hints = { ...env, ...tmuxEnv, HERDR_PANE_ID: "w1:missing" };
  const locate = (parent: number) => callerPlace(hints, { ...placeDeps(hints, {
    home: import.meta.dir, budgetMs: 5000, run, pid: 300,
    ps: () => `300 ${parent}\n${parent} 1\n`,
    tmux: argv => {
      const format = argv.find(a => a.includes("#{")) ?? "";
      const fields: Record<string, string> = { pane_id: "%8", pane_pid: "204", window_id: "@4", session_id: "$7" };
      return { ok: true, out: format.replace(/#{(\w+)}/g, (_, key) => fields[key] ?? "") };
    },
  }), between: () => false });
  expect(locate(103)).toMatchObject({ ok: true, mux: "herdr", pane: "w9:p4", terminal: panes[3]!.terminal, via: "process" });
  expect(locate(204)).toMatchObject({ ok: true, mux: "tmux", nesting: "tmux-in-herdr", window: "@4", session: "$7" });
});

test("[REQ-1003] a server-not-running list is empty; a runner that uses the remaining time leaves the place unreadable", () => {
  const status = (stderr: string, timedOut = false) => ({ ok: false, exitCode: timedOut ? null : 1, stdout: "", stderr, timedOut, json: null, errorCode: timedOut ? null : "server_not_running" });
  expect(callerPlace({}, placeDeps({}, { home: import.meta.dir, budgetMs: 500, run: () => status('{"error":{"code":"server_not_running"}}') }))).toMatchObject({ ok: false, reason: "none" });
  const start = performance.now();
  const result = callerPlace(env, placeDeps(env, { home: import.meta.dir, budgetMs: 100, run: (_, timeout) => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, timeout ?? 600);
    return status("simulated timeout", true);
  }, ps: () => null }));
  expect(result).toMatchObject({ ok: false, reason: "unreadable" });
  expect(performance.now() - start).toBeLessThan(300);
});

test("[REQ-1003] a tmux display for a gone pane can exit zero without proving the caller", () => {
  function locate(present: boolean) {
    return callerPlace(tmuxEnv, placeDeps(tmuxEnv, {
      home: import.meta.dir, budgetMs: 500, pid: 300, ps: () => "300 204\n204 1\n",
      run: simRunner(simTab(["w1:p1"])),
      tmux: argv => {
        const format = argv.find(a => a.includes("#{")) ?? "";
        const fields: Record<string, string> = { pane_id: "%8", pane_pid: "204", window_id: "@4", session_id: "$7" };
        // Keep list-panes reporting the row, to isolate an unproven display result.
        return { ok: true, out: present || argv[0] === "list-panes" ? format.replace(/#{(\w+)}/g, (_, key) => fields[key] ?? "") : "" };
      },
    }));
  }
  expect(locate(true)).toMatchObject({ ok: true, mux: "tmux", pane: "%8" });
  expect(locate(false)).toMatchObject({ ok: false });
});

test("[REQ-1002] tmux is refused when an intervening herdr process is known but its pane is not", () => {
  const both = { ...env, ...tmuxEnv };
  const unnamed = row("w9:p8", "other");
  const tmuxHost = { "%8": true };
  expect(callerPlace(both, herdr([unnamed], { ...tmuxHost, [unnamed.pane]: true }, { between: () => false })))
    .toMatchObject({ ok: true, mux: "tmux", via: "process" });
  for (const between of [() => true, () => null, undefined]) {
    expect(callerPlace(both, herdr([unnamed], { ...tmuxHost, [unnamed.pane]: true }, { between })))
      .toMatchObject({ ok: true, mux: "herdr", pane: unnamed.pane, via: "process" });
  }
  expect(callerPlace(both, herdr([unnamed], tmuxHost, { between: () => true })))
    .toMatchObject({ ok: false, reason: "unknown", error: expect.stringContaining("herdr runs inside tmux pane %8") });
  for (const between of [() => null, undefined]) {
    expect(callerPlace(both, herdr([unnamed], tmuxHost, { between })))
      .toMatchObject({ ok: true, mux: "tmux", pane: "%8", via: "process" });
  }
  expect(callerPlace(both, herdr([own], tmuxHost, { herdrPane: () => ({ error: "named pane timeout" }) })))
    .toMatchObject({ ok: false, reason: "unreadable" });
});

test("[REQ-1002] forced tmux distinguishes process proof from a variable when herdr cannot answer", () => {
  const force = { ORCHESTRATOR_MULTIPLEXER: "tmux" };
  const deps = herdr([], { "%8": true });
  expect(callerPlace({ ...tmuxEnv, ...force }, deps)).toMatchObject({ ok: true, via: "process", forced: true });
  expect(callerPlace({ ...env, ...tmuxEnv, ...force }, deps)).toMatchObject({ ok: true, via: "process", forced: true });
  expect(callerPlace({ ...env, ...tmuxEnv, ...force }, { ...deps, herdrPanes: () => ({ ok: false, error: "timeout" }) }))
    .toMatchObject({ ok: true, via: "variable", forced: true, nesting: null });
});
