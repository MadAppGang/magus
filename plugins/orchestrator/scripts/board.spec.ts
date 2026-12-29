import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MANAGER, progress, identity } from "../tests/testdata";
import { managerSpace, mutateSim, until, type ManagerSpace } from "./lib/child-process-testdata";
import { actualStart, ancestor, collect, sandbox, spawnBun, spawnEval } from "./lib/process-testdata";
import { whileLockHeld } from "./lib/lock-process-testdata";
import { panesOf, simRunner, simTab } from "./lib/testdata/herdr-sim";
import type { BoardFile } from "./lib/board-file";

const contexts: ManagerSpace[] = [];
const space = async (role: "triage" | "manager" = "triage") => {
  const c = await managerSpace(role);
  contexts.push(c);
  return c;
};
afterEach(async () => { for (const c of contexts.splice(0)) await c.cleanup(); });

const command = (c: ManagerSpace, ...args: string[]) => c.a.run("scripts/board.ts", args, "", c.s.env);
const dir = (c: ManagerSpace) => join(c.s.ctx.stateDir, "boards");
const path = (c: ManagerSpace) => join(dir(c), MANAGER + ".json");
const read = (c: ManagerSpace): BoardFile => JSON.parse(readFileSync(path(c), "utf8"));
const save = (c: ManagerSpace, file: BoardFile) => {
  mkdirSync(dir(c), { recursive: true });
  writeFileSync(path(c) + ".tmp", JSON.stringify(file));
  renameSync(path(c) + ".tmp", path(c));
};
const allPanes = (c: ManagerSpace) => c.s.sim().tabs.flatMap(t => panesOf(t.tree));
const program = (c: ManagerSpace, pane: string) => allPanes(c).find(p => p.id === pane);
const openCalls = (c: ManagerSpace) => c.s.calls().filter(a => a[0] === "pane" && a[1] === "split");
const inputs = (c: ManagerSpace) => c.s.calls().filter(a => a[0] === "pane" && ["run", "send-text", "send-keys"].includes(a[1]!));
const linesFor = (c: ManagerSpace, pane: string) => inputs(c).filter(a => (a[2] === pane || a.includes(pane)) && a.some(x => x.includes("board.ts") && x.includes("watch")));
const action = (r: { stdout: string }) => JSON.parse(r.stdout).action;
const closeCalls = (c: ManagerSpace) => c.s.calls().filter(a => a[0] === "pane" && a[1] === "close");
const info = (r: { stdout: string; stderr: string }) => r.stdout + r.stderr;
const setPane = (c: ManagerSpace, pane: string, patch: NonNullable<ReturnType<typeof program>>) =>
  mutateSim(c, s => Object.assign(s.tabs.flatMap(t => panesOf(t.tree)).find(p => p.id === pane)!, patch));
const setShell = (c: ManagerSpace, pane: string) => {
  const p = program(c, pane)!;
  setPane(c, pane, { ...p, agentStatus: "unknown", foregroundPids: [p.shellPid ?? 8000] });
};

async function opened(c: ManagerSpace) {
  const result = await command(c, "open");
  expect(result.code).toBe(0);
  expect(action(result)).toBe("new");
  const file = read(c);
  expect(result.stdout).toContain(file.pane);
  expect(program(c, file.pane)?.terminal).toBe(file.witness);
  expect(file.token).toMatch(/^[0-9a-f]{16}$/);
  expect(linesFor(c, file.pane).some(argv => argv.some(arg => arg.includes(file.token) && arg.includes(file.key)))).toBe(true);
  expect(linesFor(c, file.pane).flat().find(arg => arg.includes("board.ts") && arg.includes("watch"))).toMatch(/^exec env /);
  return file;
}

function fakeWatcher(c: ManagerSpace, file: BoardFile, hosted = true) {
  const proc = spawnEval(c.s, "await Bun.sleep(120_000)");
  const result = collect(proc, "", 45_000);
  void result.catch(() => {});
  const stop = async () => {
    if (proc.exitCode === null) proc.kill();
    await result.catch(() => {});
  };
  const live = { ...file, watcher: { pid: proc.pid, procStart: actualStart(proc.pid) } };
  const p = program(c, file.pane)!;
  if (hosted) setPane(c, file.pane, { ...p, shellPid: proc.pid, agentStatus: "unknown",
    foregroundPids: [proc.pid] });
  save(c, live);
  return { live, stop };
}

test("[REQ-1159, REQ-1194, REQ-1221] simultaneous opens share one board, report a missing watcher, and later reuse it", async () => {
  const c = await space();
  const results = await Promise.all([command(c, "open"), command(c, "open")]);
  expect(results.map(r => r.code)).toEqual([0, 0]);
  expect(results.map(action).sort()).toEqual(["new", "starting"]);
  for (const result of results) expect(JSON.parse(result.stdout).watching).toBe(false);
  const file = read(c);
  expect(results.every(r => info(r).includes(file.pane))).toBe(true);
  expect(openCalls(c)).toHaveLength(1);
  expect(linesFor(c, file.pane)).toHaveLength(1);
  expect(file).toMatchObject({ schema: 1, key: MANAGER, mux: "herdr", watcher: null });
  expect(file.token).toMatch(/^[0-9a-f]{16}$/);
  expect(c.s.sim().tabs[0]).toMatchObject({ focused: "w1:p1", tree: { direction: "down", ratio: 0.72,
    first: { pane: { id: "w1:p1" } }, second: { pane: { id: file.pane, terminal: file.witness } } } });
  const watcher = fakeWatcher(c, file);
  try {
    const baseline = readFileSync(path(c), "utf8");
    const reuse = await command(c, "open");
    expect(reuse.code).toBe(0);
    expect(action(reuse)).toBe("reuse");
    expect(JSON.parse(reuse.stdout).watching).toBe(true);
    expect(info(reuse)).toContain(file.pane);
    expect(readFileSync(path(c), "utf8")).toBe(baseline);
    expect(openCalls(c)).toHaveLength(1);
    expect(linesFor(c, file.pane)).toHaveLength(1);
  } finally { await watcher.stop(); }
}, 45_000);

for (const hosted of [true, false]) test("[REQ-1221] starting reports a late watcher only if the board pane hosts it: " + hosted, async () => {
  const earlyActions: string[] = [];
  for (const delay of [350, 1_500, 4_000]) {
    const c = await managerSpace("triage");
    try {
      const file = await opened(c);
      save(c, { ...file, openedAt: Date.now() });
      const calls = c.s.calls().length;
      const opening = command(c, "open");
      void opening.catch(() => {});
      let watcher: ReturnType<typeof fakeWatcher> | undefined;
      try {
        await until(() => c.s.calls().slice(calls).some(a => a[0] === "pane" && a[1] === "list"));
        // The list does not prove that open has decided. Retry only if the watcher arrived too early.
        await Bun.sleep(delay);
        const lock = c.s.env.QA_HERDR_STATE + ".lock";
        await until(() => {
          try { mkdirSync(lock); return true; }
          catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
        });
        try { watcher = fakeWatcher(c, read(c), hosted); }
        finally { rmdirSync(lock); }

        const result = await opening;
        expect(result.code, info(result)).toBe(0);
        const answer = JSON.parse(result.stdout);
        if (answer.action !== "starting") {
          expect(answer.action).toBe(hosted ? "reuse" : "new");
          earlyActions.push(`${delay} ms: ${answer.action}`);
          continue;
        }
        expect(answer.watching).toBe(hosted);
        expect(read(c)).toMatchObject({ token: file.token, pane: file.pane, watcher: watcher.live.watcher });
        expect(openCalls(c)).toHaveLength(1);
        expect(linesFor(c, file.pane)).toHaveLength(1);
        return;
      } finally {
        await watcher?.stop();
        await opening.catch(() => {});
      }
    } finally { await c.cleanup(); }
  }
  throw new Error("No open reported starting; actions by registration delay: " + earlyActions.join(", "));
}, 120_000);

test("[REQ-1159] the 60-second starting window requires a live witness", async () => {
  const c = await space(), file = await opened(c);
  save(c, { ...file, openedAt: Date.now() - 40_000 });
  move(c, file.pane, "w2");
  const moved = allPanes(c).find(p => p.terminal === file.witness)!;
  const starting = await command(c, "open");
  expect(starting.code).toBe(0);
  expect(action(starting)).toBe("starting");
  expect(starting.stdout).toContain(moved.id);
  expect(read(c).token).toBe(file.token);
  expect(openCalls(c)).toHaveLength(1);
  expect(inputs(c)).toHaveLength(1);

  // The same id still exists but belongs to a different terminal.
  setPane(c, moved.id, { ...moved, terminal: "not-the-board" });
  await opened(c);
  expect(openCalls(c)).toHaveLength(2);
  expect(program(c, moved.id)?.terminal).toBe("not-the-board");
  expect(closeCalls(c)).toEqual([]);
}, 45_000);

test("[REQ-1161] a new pane without a ready shell is left and the next open splits again", async () => {
  const c = await space();
  mutateSim(c, s => { s.splitQueue = [{ shellPid: 99122, foregroundPids: [99123], screens: ["busy foreground"] }]; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("board open exceeded 120000 ms")), 120_000);
  });
  const failed = await Promise.race([command(c, "open"), timeout]).finally(() => clearTimeout(timer));
  expect(failed.code).toBe(1);
  const old = allPanes(c).find(p => p.id !== "w1:p1")!;
  expect(old.screens).toEqual(["busy foreground"]);
  expect(JSON.stringify(JSON.parse(failed.stdout).left ?? null)).toContain(old.id);
  expect(inputs(c)).toEqual([]);
  const next = await opened(c);
  expect(next.pane).not.toBe(old.id);
  expect(openCalls(c)).toHaveLength(2);
  expect(program(c, old.id)?.screens).toEqual(["busy foreground"]);
  expect(closeCalls(c)).toEqual([]);
}, 200_000);

for (const unrelatedWatcher of [false, true]) test("[REQ-1160] an occupied pane is left open when its watcher is " + (unrelatedWatcher ? "alive elsewhere" : "missing"), async () => {
  const c = await space(), file = await opened(c);
  save(c, { ...file, openedAt: 0, watcher: unrelatedWatcher ? { pid: c.a.pid, procStart: c.a.procStart } : null });
  const old = program(c, file.pane)!;
  setPane(c, file.pane, { ...old, agentStatus: "unknown", foregroundPids: [99123], screens: ["unsaved editor buffer"] });
  const replacement = await command(c, "open");
  expect(replacement.code).toBe(0);
  expect(action(replacement)).toBe("new");
  expect(JSON.stringify(JSON.parse(replacement.stdout).left ?? null)).toContain(file.pane);
  expect(read(c).pane).not.toBe(file.pane);
  expect(program(c, file.pane)?.screens).toEqual(["unsaved editor buffer"]);
  expect(linesFor(c, file.pane)).toHaveLength(1);
  expect(linesFor(c, read(c).pane)).toHaveLength(1);
  expect(closeCalls(c)).toEqual([]);
}, 35_000);

test("[REQ-1160] a same-tab shell is never reused for input after startup expires", async () => {
  const c = await space(), file = await opened(c);
  const watcher = fakeWatcher(c, { ...file, openedAt: Date.now() - 61_000 });
  await watcher.stop();
  setShell(c, file.pane);
  const result = await command(c, "open");
  expect(result.code).toBe(0);
  expect(action(result)).toBe("new");
  expect(JSON.stringify(JSON.parse(result.stdout).left ?? null)).toContain(file.pane);
  const next = read(c);
  expect(next.pane).not.toBe(file.pane);
  expect(program(c, file.pane)?.terminal).toBe(file.witness);
  expect(linesFor(c, file.pane)).toHaveLength(1);
  expect(linesFor(c, next.pane)).toHaveLength(1);
  expect(inputs(c)).toHaveLength(2);
  expect(closeCalls(c)).toEqual([]);
}, 45_000);

function move(c: ManagerSpace, pane: string, workspace?: string) {
  mutateSim(c, s => {
    if (workspace) s.workspaces.push({ id: workspace, focused: false });
    const r = simRunner(s)(["pane", "move", pane, "--new-tab", ...(workspace ? ["--workspace", workspace] : [])]);
    expect(r.ok).toBe(true);
  });
}

// Interpose at the external split boundary, after the decision and before the
// caller receives the new pane. Each stand-in runs only in its own workspace.
function afterSplit(c: ManagerSpace, action: string) {
  const binary = join(c.s.bin, "herdr"), original = join(c.s.bin, "herdr-original");
  renameSync(binary, original);
  writeFileSync(binary, `#!${process.execPath} --no-env-file
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const argv = process.argv.slice(2);
const r = Bun.spawnSync([${JSON.stringify(original)}, ...argv]);
if (r.exitCode === 0 && argv[0] === "pane" && argv[1] === "split") {
  ${action}
}
process.stdout.write(r.stdout);
process.stderr.write(r.stderr);
process.exit(r.exitCode ?? 1);
`, { mode: 0o755 });
}

// The simulator records the exec line but does not run it. Give that pane
// the test-owned watcher process tree, then run the actual watch command.
async function openWithWatcher(c: ManagerSpace, opening: ReturnType<typeof command>, previousToken?: string) {
  let newBoard: BoardFile | undefined;
  await until(() => {
    if (!existsSync(path(c))) return false;
    const file = read(c);
    if (file.token === previousToken || !program(c, file.pane)?.screens?.some(screen =>
      screen.includes("exec env ") && screen.includes(file.token))) return false;
    newBoard = file;
    return true;
  }, 25_000);
  const file = newBoard!;
  const lock = c.s.env.QA_HERDR_STATE + ".lock";
  await until(() => {
    try { mkdirSync(lock); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
  }, 5_000);
  try {
    const pane = program(c, file.pane)!;
    setPane(c, pane.id, { ...pane, shellPid: process.pid, agentStatus: "unknown", foregroundPids: [process.pid] });
  } finally { rmdirSync(lock); }

  const watch = spawnBun(c.s, "scripts/board.ts", ["watch", "--key", file.key, "--token", file.token]);
  const out = collect(watch, "", 40_000);
  void out.catch(() => {});
  try {
    const result = await opening;
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).watching).toBe(true);
    expect(read(c)).toMatchObject({ token: file.token, pane: file.pane, watcher: { pid: watch.pid } });
    return result;
  } finally {
    if (watch.exitCode === null) watch.kill();
    await out.catch(() => {});
  }
}

test("[REQ-1194] a new board reports watching when its own watcher registers", async () => {
  const c = await space();
  const opening = command(c, "open");
  try {
    expect(action(await openWithWatcher(c, opening))).toBe("new");
    expect(linesFor(c, read(c).pane)).toHaveLength(1);
  } finally { await opening.catch(() => {}); }
}, 60_000);

test("[REQ-1160, REQ-1194] a different version rotates the token and reports the registered replacement watcher", async () => {
  const c = await space(), file = await opened(c);
  const watcher = fakeWatcher(c, { ...file, version: "0.0.1" });
  const reopening = command(c, "open");
  try {
    await until(() => read(c).token !== file.token, 12_000);
    expect(openCalls(c)).toHaveLength(1);
    expect(linesFor(c, file.pane)).toHaveLength(1);
    const lock = c.s.env.QA_HERDR_STATE + ".lock";
    await until(() => {
      try { mkdirSync(lock); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
      return true;
    }, 3_000);
    try {
      mutateSim(c, s => { expect(simRunner(s)(["pane", "close", file.pane]).ok).toBe(true); });
    } finally { rmdirSync(lock); }
    const result = await openWithWatcher(c, reopening, file.token);
    expect(action(result)).toBe("replace");
    const next = read(c);
    expect(next.version).toBe(file.version);
    expect(next.pane).not.toBe(file.pane);
    expect(next.token).not.toBe(file.token);
    expect(linesFor(c, next.pane)).toHaveLength(1);
    expect(openCalls(c)).toHaveLength(2);
    expect(closeCalls(c)).toEqual([]);
  } finally { await watcher.stop(); await reopening.catch(() => {}); }
}, 45_000);

test("[REQ-1160, REQ-1194] a moved board reports a missing replacement watcher and leaves the surviving pane open", async () => {
  const c = await space(), file = await opened(c);
  const watcher = fakeWatcher(c, file);
  try {
    move(c, file.pane, "w2");
    const old = allPanes(c).find(p => p.terminal === file.witness)!;
    const result = await command(c, "open");
    expect(result.code).toBe(0);
    expect(action(result)).toBe("replace");
    expect(JSON.parse(result.stdout).watching).toBe(false);
    expect(JSON.stringify(JSON.parse(result.stdout).left ?? null)).toContain(old.id);
    const next = read(c);
    expect(next.token).not.toBe(file.token);
    expect(program(c, old.id)?.terminal).toBe(file.witness);
    expect(inputs(c)).toHaveLength(2);
    expect(linesFor(c, next.pane)).toHaveLength(1);
    expect(openCalls(c)).toHaveLength(2);
    expect(closeCalls(c)).toEqual([]);
  } finally { await watcher.stop(); }
}, 45_000);

test("[REQ-1160] after the starting window, a moved shell with no watcher is left alone", async () => {
  const c = await space(), file = await opened(c);
  save(c, { ...file, openedAt: Date.now() - 61_000 });
  move(c, file.pane, "w2");
  const old = allPanes(c).find(p => p.terminal === file.witness)!;
  setShell(c, old.id);
  const reopened = await command(c, "open");
  expect(reopened.code).toBe(0);
  expect(action(reopened)).toBe("new");
  expect(JSON.stringify(JSON.parse(reopened.stdout).left ?? null)).toContain(old.id);
  expect(program(c, old.id)?.terminal).toBe(file.witness);
  expect(read(c).witness).not.toBe(file.witness);
  expect(openCalls(c)).toHaveLength(2);
  expect(inputs(c)).toHaveLength(2);
  expect(closeCalls(c)).toEqual([]);
}, 45_000);

test("[REQ-1163] an unreadable watcher hosts check leaves the board file and panes alone", async () => {
  const c = await space(), file = await opened(c);
  const watcher = fakeWatcher(c, file);
  try {
    const baseline = readFileSync(path(c), "utf8");
    const panes = allPanes(c);
    mutateSim(c, s => { s.responses = [[file.pane], ["--pane", file.pane]].map(target => ({
      argv: ["pane", "process-info", ...target], times: 100, exitCode: 1,
      stderr: JSON.stringify({ error: { code: "sim_failure", message: "could not inspect watcher pane" } })
    })); });
    const failed = await command(c, "open");
    expect(failed.code).toBe(1);
    expect(readFileSync(path(c), "utf8")).toBe(baseline);
    expect(allPanes(c)).toEqual(panes);
    expect(openCalls(c)).toHaveLength(1);
    expect(inputs(c)).toHaveLength(1);
    expect(closeCalls(c)).toEqual([]);
    mutateSim(c, s => { delete s.responses; });
    const reuse = await command(c, "open");
    expect(reuse.code).toBe(0);
    expect(action(reuse)).toBe("reuse");
  } finally { await watcher.stop(); }
}, 45_000);

test("[REQ-1162] watch retries transient pane-list failures, proves its witness, and stops on token rotation", async () => {
  const c = await space(), file = await opened(c);
  move(c, file.pane, "w2");
  const moved = allPanes(c).find(p => p.terminal === file.witness)!;
  expect(moved.id).not.toBe(file.pane);
  setPane(c, moved.id, { ...moved, shellPid: process.pid, agentStatus: "unknown", foregroundPids: [process.pid] });
  const wrong = spawnBun(c.s, "scripts/board.ts", ["watch", "--key", file.key, "--token", "ffffffffffffffff"]);
  expect((await collect(wrong, "", 20_000)).code).toBe(0);
  expect(read(c)).toEqual(file);

  mutateSim(c, s => { s.responses = [{ argv: ["pane", "list"], times: 2, exitCode: 1,
    stderr: JSON.stringify({ error: { code: "sim_failure", message: "temporary pane list failure" } }) }]; });
  const watch = spawnBun(c.s, "scripts/board.ts", ["watch", "--key", file.key, "--token", file.token]);
  const output = collect(watch, "", 45_000);
  void output.catch(() => {});
  try {
    await until(() => read(c).watcher?.pid === watch.pid, 20_000);
    const proved = read(c);
    expect(proved).toMatchObject({ token: file.token, pane: moved.id, watcher: { pid: watch.pid, procStart: actualStart(watch.pid) } });
    expect(c.s.sim().responses?.[0]?.times).toBe(0);
    expect(watch.exitCode).toBeNull();
    await command(c, "show", "--columns", "100", "--rows", "1");
    const paneCalls = c.s.calls().length;
    move(c, moved.id);
    // Allow a scheduled redraw after the move, while this watcher still owns the token.
    await Bun.sleep(6_000);
    expect(watch.exitCode).toBeNull();
    expect(c.s.calls().slice(paneCalls)).toEqual([]);
    const rotated = { ...proved, token: "fedcba9876543210", watcher: null, openedAt: Date.now() };
    save(c, rotated);
    const r = await output;
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Nothing waits for you");
    expect(read(c)).toEqual(rotated);
  } finally { if (watch.exitCode === null) watch.kill(); await output.catch(() => {}); }
}, 45_000);

test("[REQ-1162] a watcher exits without claiming the pane if the pane list stays unreadable", async () => {
  const c = await space(), file = await opened(c);
  const p = program(c, file.pane)!;
  setPane(c, p.id, { ...p, shellPid: process.pid, agentStatus: "unknown", foregroundPids: [process.pid] });
  const baseline = readFileSync(path(c), "utf8");
  const start = c.s.calls().length;
  mutateSim(c, state => { state.failArgv = ["pane", "list"]; });
  const watch = spawnBun(c.s, "scripts/board.ts", ["watch", "--key", file.key, "--token", file.token]);
  const result = await collect(watch, "", 25_000);
  expect(result.code).toBe(0);
  expect(readFileSync(path(c), "utf8")).toBe(baseline);
  expect(result.stdout).not.toContain("Nothing waits for you");
  expect(c.s.calls().slice(start).filter(argv => argv[0] === "pane" && argv[1] === "list").length).toBeGreaterThan(1);
}, 40_000);

for (const broken of ["files", "ps"] as const) test("[REQ-1162] an unreadable snapshot keeps the last picture and warns on redraw: " + broken, async () => {
  const c = await space(), file = await opened(c);
  const askText = "Which region is safe?";
  const asked = await c.a.run("scripts/orch-state.ts", ["ask", "open", askText], "", c.s.env);
  expect(asked.code).toBe(0);
  const pane = program(c, file.pane)!;
  setPane(c, pane.id, { ...pane, shellPid: process.pid, agentStatus: "unknown" });
  // Only the watcher's test-owned command path is changed, after the first draw.
  const ps = join(c.s.bin, "ps"), realPs = ps + "-original", marker = join(c.s.root, "reject-ps");
  if (broken === "ps") {
    renameSync(ps, realPs);
    writeFileSync(ps, `#!${process.execPath} --no-env-file
import { existsSync } from "node:fs";
if (existsSync(${JSON.stringify(marker)})) process.exit(1);
const r = Bun.spawnSync([${JSON.stringify(realPs)}, ...process.argv.slice(2)]);
process.stdout.write(r.stdout);
process.stderr.write(r.stderr);
process.exit(r.exitCode ?? 1);
`, { mode: 0o755 });
  }
  const watch = spawnBun(c.s, "scripts/board.ts", ["watch", "--key", file.key, "--token", file.token]);
  watch.stdin.end();
  let output = "";
  const reader = (async () => {
    const decoder = new TextDecoder();
    for await (const bytes of watch.stdout) output += decoder.decode(bytes, { stream: true });
    output += decoder.decode();
  })();
  const stderr = new Response(watch.stderr).text();
  try {
    await until(() => output.includes(askText), 20_000);
    if (broken === "files") {
      const snapshot = join(c.s.ctx.stateDir, "sessions");
      renameSync(snapshot, snapshot + "-saved");
      writeFileSync(snapshot, "not a directory");
    } else {
      writeFileSync(marker, "fail snapshots");
    }
    const offset = output.length;
    await until(() => output.slice(offset).includes("could not read") && output.slice(offset).includes(askText), 20_000);
    expect(output.slice(offset)).not.toContain("Nothing waits for you");
    expect(output).not.toMatch(/\x1b\[(?:2|3)J/);
  } finally {
    if (watch.exitCode === null) watch.kill();
    await Promise.all([watch.exited, reader, stderr]);
  }
}, 45_000);

test("[REQ-1162] a matching token cannot register a watcher that the witnessed pane does not host", async () => {
  const c = await space(), file = await opened(c);
  const p = program(c, file.pane)!;
  setPane(c, file.pane, { ...p, shellPid: c.a.pid });
  const watch = spawnBun(c.s, "scripts/board.ts", ["watch", "--key", file.key, "--token", file.token]);
  const result = await collect(watch, "", 20_000);
  expect(result.code).toBe(0);
  expect(result.stdout).not.toContain("Nothing waits for you");
  expect(read(c)).toEqual(file);
}, 35_000);

for (const end of ["done", "gone"] as const) test("[REQ-1162] a proved watcher stops when triage is " + end, async () => {
  const c = await space(), file = await opened(c);
  const pane = program(c, file.pane)!;
  setPane(c, pane.id, { ...pane, shellPid: process.pid, agentStatus: "unknown" });
  const watch = spawnBun(c.s, "scripts/board.ts", ["watch", "--key", file.key, "--token", file.token]);
  const out = collect(watch, "", 45_000);
  void out.catch(() => {});
  try {
    await until(() => read(c).watcher?.pid === watch.pid, 20_000);
    expect(watch.exitCode).toBeNull();
    if (end === "done") {
      const doneAt = Date.now();
      c.s.progress(progress({ key: file.key, state: "done", doneAt, updatedAt: doneAt }));
    } else {
      unlinkSync(join(c.s.ctx.stateDir, "sessions", file.key + ".json"));
    }
    expect((await out).code).toBe(0);
    expect(read(c).token).toBe(file.token);
  } finally { if (watch.exitCode === null) watch.kill(); await out.catch(() => {}); }
}, 45_000);

test("[REQ-1162] watch redraws after the triage process exits while its identity stays", async () => {
  const c = await space(), file = await opened(c);
  const identityPath = join(c.s.ctx.stateDir, "sessions", file.key + ".json");
  const pane = program(c, file.pane)!;
  setPane(c, pane.id, { ...pane, shellPid: process.pid, agentStatus: "unknown" });

  const watch = spawnBun(c.s, "scripts/board.ts", ["watch", "--key", file.key, "--token", file.token]);
  watch.stdin.end();
  let output = "";
  const reader = (async () => {
    const decoder = new TextDecoder();
    for await (const bytes of watch.stdout) output += decoder.decode(bytes, { stream: true });
    output += decoder.decode();
  })();
  const stderr = new Response(watch.stderr).text();
  const saw = async (check: () => boolean, timeoutMs: number) => {
    await until(() => watch.exitCode !== null || check(), timeoutMs);
    expect(watch.exitCode).toBeNull();
  };
  const title = "Nothing waits for you";
  try {
    await saw(() => read(c).watcher?.pid === watch.pid && output.includes(title), 20_000);
    await c.a.stop();
    expect(existsSync(identityPath)).toBe(true);

    const offset = output.length;
    await saw(() => output.slice(offset).includes(title), 12_000);
    expect(read(c)).toMatchObject({ token: file.token, watcher: { pid: watch.pid } });

    unlinkSync(identityPath);
    await until(() => watch.exitCode !== null, 12_000);
    expect(watch.exitCode).toBe(0);
  } finally {
    if (watch.exitCode === null) watch.kill();
    await Promise.all([watch.exited, reader, stderr]);
  }
}, 45_000);

test("[REQ-1155] show lists live old holds after real blocks and reports a damaged blocks file", async () => {
  const c = await space();
  const run = (...args: string[]) => c.a.run("scripts/orch-state.ts", args, "", c.s.env);
  const block = await run("release-block", "add", "Wait for verification", "--dir", c.dir);
  expect(block.code).toBe(0);
  const since = Date.now();
  c.s.progress(progress({ key: MANAGER, updatedAt: since, holds: [{ what: "example production release: old gate", since,
    pid: c.a.pid, procStart: c.a.procStart }] }));
  const show = () => command(c, "show", "--columns", "180", "--rows", "12");
  const list = await show();
  expect(list.code).toBe(0);
  const real = list.stdout.indexOf("Wait for verification"), old = list.stdout.indexOf("example production release: old gate");
  expect(real).toBeGreaterThanOrEqual(0);
  expect(old).toBeGreaterThan(real);
  expect(list.stdout).toContain("; it ends with that session)");
  const files = join(c.s.ctx.stateDir, "release-blocks");
  const jsonFiles = readdirSync(files).filter(file => file.endsWith(".json"));
  expect(jsonFiles).toHaveLength(1);
  c.s.progress(progress({ key: MANAGER, updatedAt: since + 1, holds: [{ what: "example production release: prior process", since,
    pid: c.a.pid, procStart: "Thu Jan  1 00:00:00 1970" }] }));
  const withoutStale = await show();
  expect(withoutStale.code).toBe(0);
  expect(withoutStale.stdout).toContain("Wait for verification");
  expect(withoutStale.stdout).not.toContain("prior process");
  c.s.progress(progress({ key: MANAGER, updatedAt: since + 2, holds: [{ what: "example production release: old gate", since,
    pid: c.a.pid, procStart: c.a.procStart }] }));
  const damaged = join(files, jsonFiles[0]!);
  writeFileSync(damaged + ".tmp", "{");
  renameSync(damaged + ".tmp", damaged);
  const warned = await show();
  expect(warned.code).toBe(0);
  expect(warned.stdout).toContain("could not read release blocks of");
  expect(warned.stdout).not.toContain("Nothing waits for you");
  expect(warned.stdout).toContain("old gate");
  expect(readFileSync(damaged, "utf8")).toBe("{");
}, 45_000);

test("[REQ-1163] managers cannot open the board; a live triage can show it without splitting", async () => {
  const manager = await space("manager");
  expect((await command(manager, "open")).code).toBe(3);
  expect(openCalls(manager)).toEqual([]);
  expect(existsSync(path(manager))).toBe(false);
  const triage = await space();
  const shown = await command(triage, "show", "--columns", "90", "--rows", "1");
  expect(shown.code).toBe(0);
  expect(shown.stdout.trim()).toContain("Nothing waits for you");
  expect(shown.stdout.trim().split("\n")).toHaveLength(1);
  expect(openCalls(triage)).toEqual([]);
  expect(existsSync(path(triage))).toBe(false);
}, 35_000);

test("[REQ-1163] an owned triage outside either multiplexer gets exit 10, but can show the board", async () => {
  const s = sandbox();
  // Neither the test-owned PATH nor HOME offers a herdr binary.
  renameSync(join(s.bin, "herdr"), join(s.bin, "unused-herdr"));
  const owner = await ancestor(s, "triage-alone");
  try {
    const reg = await owner.run("scripts/orch-state.ts", ["register", "--role", "triage"]);
    expect(reg.code).toBe(0);
    const denied = await owner.run("scripts/board.ts", ["open"]);
    expect(denied.code).toBe(10);
    expect(info(denied)).toMatch(/\btmux\b/);
    expect(info(denied)).toMatch(/\bherdr\b/);
    expect(existsSync(join(s.ctx.stateDir, "boards"))).toBe(false);
    expect((await owner.run("scripts/board.ts", ["show"])).code).toBe(0);
  } finally { await owner.stop(); s.cleanup(); }
}, 35_000);

for (const reason of ["unknown", "unreadable"] as const) test("[REQ-1163] open exits 10 when triage's pane is " + reason, async () => {
  const c = await space(), main = program(c, "w1:p1")!;
  if (reason === "unknown") setPane(c, main.id, { ...main, shellPid: 900001, foregroundPids: [900001] });
  else mutateSim(c, s => { s.failArgv = ["pane", "process-info"]; });
  const result = await command(c, "open");
  expect(result.code).toBe(10);
  expect(info(result)).toContain(reason === "unknown" ? "unknown" : "could not be read");
  expect(openCalls(c)).toEqual([]);
  expect(existsSync(path(c))).toBe(false);
  setPane(c, main.id, main);
  mutateSim(c, s => { delete s.failArgv; });
  await opened(c);
}, 35_000);

test("[REQ-1163] an unreadable pane list leaves files and panes unchanged, and a later open succeeds", async () => {
  const c = await space();
  mutateSim(c, s => { s.failArgv = ["pane", "list"]; });
  const r = await command(c, "open");
  expect(r.code).toBe(1);
  expect(openCalls(c)).toEqual([]);
  expect(inputs(c)).toEqual([]);
  expect(existsSync(path(c))).toBe(false);
  mutateSim(c, s => { delete s.failArgv; });
  const file = await opened(c);
  const baseline = readFileSync(path(c), "utf8");
  const panes = allPanes(c);
  mutateSim(c, s => { s.failArgv = ["pane", "list"]; });
  expect((await command(c, "open")).code).toBe(1);
  expect(readFileSync(path(c), "utf8")).toBe(baseline);
  expect(allPanes(c)).toEqual(panes);
  expect(openCalls(c)).toHaveLength(1);
  expect(linesFor(c, file.pane)).toHaveLength(1);
  expect(closeCalls(c)).toEqual([]);
}, 35_000);

test("[REQ-1163] a held board lock refuses to split or write, then a later open succeeds", async () => {
  const c = await space();
  await whileLockHeld(c.s, "board-" + MANAGER, async () => {
    expect((await command(c, "open")).code).toBe(4);
    expect(openCalls(c)).toEqual([]);
    expect(inputs(c)).toEqual([]);
    expect(existsSync(path(c))).toBe(false);
  });
  await opened(c);
}, 45_000);

test("[REQ-1163] if the board file cannot be written, the new pane is removed without typing", async () => {
  const c = await space();
  afterSplit(c, `mkdirSync(${JSON.stringify(path(c))}, { recursive: true });`);
  const result = await command(c, "open");
  expect(result.code).toBe(4);
  expect(openCalls(c)).toHaveLength(1);
  expect(allPanes(c).map(pane => pane.id)).toEqual(["w1:p1"]);
  expect(inputs(c)).toEqual([]);
  expect(statSync(path(c)).isDirectory()).toBe(true);
}, 35_000);

test("[REQ-1159] triage takeover retains the board address and can start its watcher again", async () => {
  const s = sandbox();
  const sim = simTab(["w1:p1"]);
  panesOf(sim.tabs[0]!.tree)[0]!.shellPid = process.pid;
  s.installHerdr({ sim });
  Object.assign(s.env, { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_TAB_ID: "w1:t1", HERDR_WORKSPACE_ID: "w1" });
  const first = await ancestor(s, "triage-first");
  let next: Awaited<ReturnType<typeof ancestor>> | undefined;
  try {
    const registered = await first.run("scripts/orch-state.ts", ["register", "--role", "triage"]);
    expect(registered.code).toBe(0);
    const { key } = JSON.parse(registered.stdout);
    expect((await first.run("scripts/board.ts", ["open"])).code).toBe(0);
    const boardPath = join(s.ctx.stateDir, "boards", key + ".json");
    const initial: BoardFile = JSON.parse(readFileSync(boardPath, "utf8"));
    await first.stop();

    // The simulated watcher was not started; this leaves a shell behind.
    const state = s.sim();
    const board = state.tabs.flatMap(t => panesOf(t.tree)).find(p => p.id === initial.pane)!;
    board.agentStatus = "unknown";
    s.saveSim(state);
    writeFileSync(boardPath, JSON.stringify({ ...initial, openedAt: 0 }));
    next = await ancestor(s, "triage-next");
    const takeover = await next.run("scripts/orch-state.ts", ["register", "--role", "triage"]);
    expect(takeover.code).toBe(0);
    expect(JSON.parse(takeover.stdout).key).toBe(key);
    const opened = await next.run("scripts/board.ts", ["open"]);
    expect(opened.code).toBe(0);
    expect(action(opened)).toBe("new");
    expect(JSON.stringify(JSON.parse(opened.stdout).left ?? null)).toContain(initial.pane);
    const reopened: BoardFile = JSON.parse(readFileSync(boardPath, "utf8"));
    expect(reopened).toMatchObject({ key, watcher: null });
    expect(reopened.pane).not.toBe(initial.pane);
    expect(s.sim().tabs.flatMap(t => panesOf(t.tree)).find(p => p.id === initial.pane)?.terminal).toBe(initial.witness);
    expect(reopened.token).not.toBe(initial.token);
    expect(s.calls().filter(a => a[0] === "pane" && a[1] === "split")).toHaveLength(2);
    expect(s.calls().filter(a => a[0] === "pane" && a[1] === "close")).toEqual([]);
  } finally { await next?.stop(); await first.stop(); s.cleanup(); }
}, 45_000);

test("[REQ-1163] an invalid board JSON file is replaced by one new pane and a fresh watcher token", async () => {
  const c = await space();
  mkdirSync(dir(c));
  writeFileSync(path(c), "{");
  await opened(c);
  expect(openCalls(c)).toHaveLength(1);
  expect(readdirSync(dir(c))).toContain(MANAGER + ".json");
}, 35_000);

test("[REQ-1153, REQ-1154] show draws orphan asks and warns about a damaged identity beside a readable session", async () => {
  const c = await space();
  const live = await ancestor(c.s, "live0001");
  try {
    const sessions = join(c.s.ctx.stateDir, "sessions");
    const notes = join(c.s.ctx.stateDir, "notes");
    mkdirSync(notes, { recursive: true });
    const liveKey = "l-000000000021", orphanKey = "l-000000000022", brokenKey = "l-000000000023";
    c.s.identity(identity({ key: liveKey, sessionId: "live0001", name: "running-asker", parent: null,
      product: c.dir, cwd: c.dir, pid: live.pid, procStart: live.procStart }));
    const ask = (key: string, owner: string, text: string) => {
      writeFileSync(join(notes, key + ".json"), JSON.stringify({
        schema: 1, key, rev: 1, updatedAt: Date.now(), owner: { name: owner, product: c.dir, parent: null }, nextAsk: 2,
        asks: [{ id: "a1", text, where: owner, since: Date.now(), closedAt: null, answer: null }], moves: [], filed: [],
      }));
    };
    ask(liveKey, "running-asker", "Which region is ready?");
    ask(orphanKey, "orphan-asker", "Which credential expired?");
    const damaged = join(sessions, brokenKey + ".json");
    writeFileSync(damaged + ".tmp", "{");
    renameSync(damaged + ".tmp", damaged);

    const shown = await command(c, "show", "--columns", "180", "--rows", "12");
    expect(shown.code).toBe(0);
    const title = shown.stdout.split("\n").find(line => line.includes("2 questions wait for you"));
    expect(title).toContain("could not read");
    expect(title).toContain(brokenKey);
    expect(shown.stdout).not.toContain("Nothing waits for you");
    expect(shown.stdout).toContain("running-asker: Which region is ready?");
    expect(shown.stdout).toContain("orphan-asker (session ended): Which credential expired?");

    await live.stop();
    const ended = await command(c, "show", "--columns", "180", "--rows", "12");
    expect(ended.code).toBe(0);
    expect(ended.stdout).toContain("running-asker (session ended): Which region is ready?");
    expect(ended.stdout).toContain("orphan-asker (session ended): Which credential expired?");
  } finally { await live.stop(); }
}, 45_000);
