import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inlinePrompt, occupantOf } from "./child-pane-core";
import { inputHolds, readinessStep, restSampleOf, type ReadyState, type RestSample } from "./deliver-core";
import { paneIO, type PaneIODeps } from "./mux/io.ts";
import {
  bindSession, claimPath, processStarts, readClaimAttempt, readIdentity, writeClaim,
  writeClaimAttempt, type BindInput, type StoreContext,
} from "./record-store";
import { buildChildLine } from "./window";
import { CHILD, MANAGER, NOW, SELF, claim } from "../../tests/testdata";

const dirs: string[] = [];
function space() {
  const root = mkdtempSync(join(tmpdir(), "delivery-identity-"));
  dirs.push(root);
  return root;
}
afterEach(() => { for (const root of dirs.splice(0)) rmSync(root, { recursive: true, force: true }); });

test("TEST-1 [REQ-1] 600 characters stay inline; 601 need a bounded line and an intact brief", () => {
  const path = join(space(), "brief.txt");
  const text = (n: number) => "review — first — last".padEnd(n, "z");
  expect(inlinePrompt(text(600), path)).toEqual({ ok: true, line: text(600), brief: null });
  const long = inlinePrompt(text(601), path);
  if (!long.ok) throw new Error(long.error);
  expect(long.line.startsWith("review — ")).toBe(true);
  expect(long.line).not.toContain("first — last");
  expect(long.line).toContain(path);
  expect(long.line.length).toBeLessThanOrEqual(600);
  expect(long.brief).toBe(text(601));
  const refused = inlinePrompt("a".repeat(600) + " — body", path);
  expect(refused.ok).toBe(false);
  if (!refused.ok) expect(refused.error).toContain("600");
});

const head = "0123456789abcdefghijklmnopqrstuvwxyzABCD";
const tail = "ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210abcd";
const prompt = head + " middle " + tail;
const box = "❯ ";
test("TEST-2 [REQ-2] both full 40-character ends must be inside the last input box", () => {
  expect(inputHolds(`${box}${head.slice(0, 20)}\n│ ${head.slice(20)} middle ${tail}`, prompt)).toBe("whole");
  expect(inputHolds(`${tail}\n${box}${head} middle ${tail.slice(0, -1)}`, prompt)).toBe("partial");
  expect(inputHolds(`${head}\n${box}${head.slice(1)} middle ${tail}`, prompt)).toBe("partial");
  expect(inputHolds(`${box}${prompt}\nanswer\n${box}`, prompt)).toBe("none");
  expect(inputHolds(prompt, prompt)).toBe("unseen");
});

function transport(mux: "tmux" | "herdr", screen: string, status: "working" | "done") {
  const agent = { agent: "claude", agent_status: status, session_id: SELF };
  const herdr: NonNullable<PaneIODeps["herdr"]> = args => {
    const json = { result: { agent, pane: { ...agent, terminal_id: "terminal" } } };
    if (args[1] === "read") return { ok: true, stdout: screen, stderr: "", exitCode: 0, timedOut: false, json: null, errorCode: null };
    return { ok: true, stdout: JSON.stringify(json), stderr: "", exitCode: 0, timedOut: false, json, errorCode: null };
  };
  return paneIO(mux, { herdr, tmux: args => args.includes("capture-pane")
    ? { ok: true, out: screen } : { ok: false, out: "unexpected tmux request" } });
}
for (const mux of ["tmux", "herdr"] as const) {
  const pane = mux === "tmux" ? "%11" : "w1:p2";
  const history = `previous output\n${head}\n`;
  for (const [label, before, after, status, screenOnly, expected] of [
    ["a new head above the box", history + box, history + head + "\n" + box, "working", true, true],
    ["unrelated output while working", box, "changed\n" + box, "working", false, false],
    ["a head still inside the box", box, "changed\n" + box + prompt, "done", false, false],
    ["old history after a screen override", history + box, history + "changed\n" + box, "done", true, false],
  ] as const) {
    test(`TEST-3 [REQ-2, REQ-5] ${mux} landed: ${label} yields ${expected}`, () => {
      const io = transport(mux, after, status);
      expect(io.landed(pane, prompt, before, false, { screenOnly })).toBe(expected);
    }, 25_000);
  }
}

test("TEST-4 [REQ-3] an unknown session in the bound pane is a child only with matching process identity", () => {
  const record = { sessionId: "current1", previousIds: [SELF] };
  for (const id of [record.sessionId, SELF]) expect(occupantOf(id, record, false, () => { throw new Error("known id"); })).toBe("child");
  expect(occupantOf("rotated1", record, false, () => true)).toBe("child");
  expect(occupantOf("rotated1", record, false, () => false)).toBe("other-agent");
  expect(occupantOf("rotated1", null, false, () => true)).toBe("unbound");
});

function store() {
  const root = space();
  const ctx: StoreContext = { stateDir: join(root, "state"), claudeConfigDir: join(root, "config") };
  const bind = (patch: Partial<BindInput> = {}) => bindSession(ctx, {
    sessionId: SELF, claimId: CHILD, cwd: root, mux: null, herdr: null, self: null,
    allowClear: false, now: NOW, ...patch,
  });
  const seed = () => writeClaim(ctx, claim({ key: CHILD, parent: MANAGER, role: "child", product: root }));
  return { ctx, bind, seed };
}
function runningSelf() {
  const procStart = processStarts([process.pid]).get(process.pid);
  if (!procStart) throw new Error("Cannot establish the test process start time");
  return { pid: process.pid, procStart };
}
test("TEST-5 [REQ-3] a claimed child can rotate twice without clear and keeps both previous ids", () => {
  const { ctx, bind, seed } = store(); seed();
  const self = runningSelf();
  for (const id of [SELF, "rotated1", "rotated2"]) expect(bind({ self, sessionId: id }).ok).toBe(true);
  expect(readIdentity(ctx, CHILD)).toMatchObject({ sessionId: "rotated2", previousIds: [SELF, "rotated1"] });
});
test("TEST-5 [REQ-3] the claim can move to a known caller after the old owner exits", () => {
  const { ctx, bind, seed } = store(); seed();
  const child = spawnSync(process.execPath, ["--version"]);
  expect(child.status).toBe(0);
  expect(bind({ self: { pid: child.pid, procStart: runningSelf().procStart } }).ok).toBe(true);
  expect(bind({ sessionId: "restart1", self: runningSelf() }).ok).toBe(true);
  expect(readIdentity(ctx, CHILD)).toMatchObject({ sessionId: "restart1", previousIds: [SELF] });
});
test("TEST-5 [REQ-3, REQ-4] a live owner blocks a different process and keeps its binding", () => {
  const { ctx, bind, seed } = store(); seed();
  const self = runningSelf();
  expect(bind({ self }).ok).toBe(true);
  const before = readIdentity(ctx, CHILD);
  expect(bind({ sessionId: "nested01", self: { pid: process.ppid, procStart: null } })).toMatchObject({ ok: false, why: "owner-live" });
  expect(readIdentity(ctx, CHILD)).toEqual(before);
});
test("TEST-6 [REQ-4] missing, unreadable, invalid and already claimed have distinct bind reasons", () => {
  const { ctx, bind, seed } = store();
  expect(bind({ claimId: null })).toMatchObject({ ok: false, why: "no-claim-env" });
  expect(bind()).toMatchObject({ ok: false, why: "claim-missing" });
  expect(bind({ sessionId: "" })).toMatchObject({ ok: false, why: "bad-session-id" });
  seed();
  expect(bind().ok).toBe(true);
  expect(bind({ sessionId: "unknown1" })).toMatchObject({ ok: false, why: "record-exists" });
  const malformed = store(); malformed.seed();
  writeFileSync(claimPath(malformed.ctx, CHILD), "{");
  expect(malformed.bind()).toMatchObject({ ok: false, why: "claim-unreadable" });
});
test("TEST-7 [REQ-4] the last attempt survives on disk under its own claim", () => {
  const { ctx } = store();
  expect(readClaimAttempt(ctx, CHILD)).toBeNull();
  for (const attempt of [
    { sessionId: SELF, result: "unbound", reason: "record-exists", at: NOW },
    { sessionId: "rotated1", result: "bound", reason: "claim", at: NOW + 1 },
  ] as const) {
    writeClaimAttempt(ctx, CHILD, attempt);
    expect(JSON.parse(readFileSync(join(ctx.stateDir, "claims", CHILD + ".attempt"), "utf8"))).toEqual(attempt);
    expect(readClaimAttempt(ctx, CHILD)).toEqual(attempt);
    expect(readClaimAttempt(ctx, MANAGER)).toBeNull();
  }
});

test("TEST-8 [REQ-4] the child syncs before launch only when magus is available", () => {
  const dir = space();
  const shim = (name: string) => `${name}() { printf '%s:%s\\n' '${name}' "$*"; }`;
  const launch = buildChildLine({ dir, name: "child", colour: "green" });
  for (const installed of [false, true]) {
    const script = [shim("git"), shim("claude"), installed ? shim("magus") : "", launch].join("\n");
    const run = Bun.spawnSync([Bun.which("sh")!, "-c", script], { env: { PATH: dir }, cwd: dir });
    expect(run.exitCode).toBe(0);
    const events = run.stdout.toString().trim().split("\n").filter(s => /^(magus|claude):/.test(s));
    expect(events.map(s => s.split(":")[0])).toEqual(installed ? ["magus", "claude"] : ["claude"]);
    if (installed) expect(events[0]).toBe("magus:sync");
    expect(events.at(-1)).toMatch(/^claude:.*-w child\b/);
  }
});

type Sample = [number, RestSample, string | null];
function ready(...samples: Sample[]) {
  let state: ReadyState = { restSince: null };
  return samples.map(([at, rest, screen]) => {
    const result = readinessStep(state, { at: NOW + at, rest, screen, screenError: screen === null ? "read failed" : null });
    state = result.state;
    return [result.ready, result.via];
  });
}
const wait = [false, null] as [boolean, null], override = [true, "screen"] as [boolean, "screen"], settled = [true, "agent"] as [boolean, "agent"];
const working = (at: number, screen = box): Sample => [at, "working", screen];
test("TEST-9 [REQ-5] screen readiness needs 10 seconds working, three quiet reads and a five-second span", () => {
  expect(ready(working(0), working(5000), working(9999), working(10000))).toEqual([wait, wait, wait, override]);
  expect(ready(working(0), working(10000), working(10001))).toEqual([wait, wait, override]);
  expect(ready(working(0, "busy"), working(6000), working(9000), working(10999), working(11000)))
    .toEqual([wait, wait, wait, wait, override]);
});
for (const disturbance of ["❯ editing", "esc to interrupt\n❯", "no input here", null]) {
  test(`TEST-9 [REQ-5] an interrupted quiet streak must start again: ${disturbance}`, () => {
    expect(ready(working(0), working(5000), [9000, "working", disturbance], working(10000), working(14000), working(15000)))
      .toEqual([wait, wait, wait, wait, wait, override]);
  });
}
test("TEST-10 [REQ-5] blocked never overrides; settled rest still needs the input box", () => {
  expect(restSampleOf("timeout", "blocked")).toBe("blocked");
  expect(restSampleOf("timeout", "working")).toBe("working");
  expect(ready(working(0), working(5000), [10000, "blocked", box], [20000, "blocked", box])).toEqual([wait, wait, wait, wait]);
  for (const status of ["idle", "done"]) {
    const rest = restSampleOf("reached", status);
    expect(ready([0, rest, box], [1999, rest, box], [2000, rest, box])).toEqual([wait, wait, settled]);
    expect(ready([0, rest, "busy"], [2000, rest, "busy"])).toEqual([wait, wait]);
  }
});
