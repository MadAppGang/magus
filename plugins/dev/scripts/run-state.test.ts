import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PHASE_ARTIFACTS, type Run } from "../hooks/lib/dev-session-state.ts";

import { recordResult, type SessionMeta } from "./outer-loop.ts";

const SCRIPT = join(import.meta.dir, "run-state.ts");
const OUTER = join(import.meta.dir, "outer-loop.ts");
const CHILD_TIMEOUT = 15_000;
const CLI_TEST_TIMEOUT = 60_000;
const OWNER_DB = ".owner.db";
const runName = "dev-feature-example-20260101-000000-abcd";
const notes = "# Architecture, requirements and implementation summary\n\nCompleted criteria, acceptance, review analysis, risks, issues and concerns.\n\n## Evidence\n\n- test coverage, scenarios and recommendations\n";

function temporary() {
  const cwd = mkdtempSync(join(tmpdir(), "run-state-test-"));
  const run = join(cwd, "ai-docs/sessions", runName);
  mkdirSync(run, { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: cwd, CLAUDE_PID: String(process.pid), CLAUDE_CODE_SESSION_ID: "caller" };
  delete env.CLAUDISH_PANE_CHILD;
  delete env.CLAUDE_SESSION_PATH;
  const call = (args: string[], script = SCRIPT, overrides: Record<string, string> = {}) => spawnSync(
    process.execPath, ["--no-env-file", script, ...args],
    { cwd, env: { ...env, ...overrides }, encoding: "utf8", timeout: CHILD_TIMEOUT },
  );
  const resumeAt = (next: string) => {
    const hook = join(import.meta.dir, "../hooks/resume-after-clear.ts");
    const result = spawnSync(process.execPath, ["--no-env-file", hook], {
      cwd, env, encoding: "utf8", timeout: CHILD_TIMEOUT,
      input: JSON.stringify({ cwd, session_id: "caller", hook_event_name: "SessionStart", source: "clear" }),
    });
    expect(result.status).toBe(0);
    const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
    expect(context).toContain(runName);
    expect(context).toMatch(new RegExp(`next[^\\n]*${next}\\b`, "i"));
    return context as string;
  };
  const put = (name: string, text: string) => {
    const file = join(run, name);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  };
  const setMeta = (value: Record<string, unknown>) => put("session-meta.json", JSON.stringify(value));
  const recordValidation = (status: "PASS" | "FAIL" | "PARTIAL") => {
    const meta = JSON.parse(readFileSync(join(run, "session-meta.json"), "utf8")) as SessionMeta;
    put("session-meta.json", JSON.stringify(recordResult(meta, status, new Date().toISOString()).meta));
  };
  const show = () => {
    const result = call(["show", run]);
    expect(result.status).toBe(0);
    return JSON.parse(result.stdout) as Run;
  };
  const seed = (phase: keyof typeof PHASE_ARTIFACTS) => {
    for (const { file, minSize } of PHASE_ARTIFACTS[phase].required) {
      const content = file.endsWith(".json") ? "{}"
        : file.endsWith("/consolidated.md") ? notes + "\nVERDICT: FAIL\n"
        : file === "tests/test-results.md" ? notes + "\nStatus: FAIL\n"
        : file === "validation/result.md" ? notes + "\n- **Status**: FAIL\n"
        : file === "code-changes.diff" ? "##### SURFACE: unstaged\n+change\n" : notes;
      put(file, content.padEnd(minSize));
    }
  };
  const snapshot = () => {
    const output: Record<string, string> = {};
    function visit(dir: string, prefix: string) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const name = prefix + entry.name;
        if (entry.isDirectory()) visit(join(dir, entry.name), name + "/");
        else output[name] = readFileSync(join(dir, entry.name)).toString("base64");
      }
    }
    visit(run, "");
    return output;
  };
  return { cwd, run, env, call, put, setMeta, recordValidation, show, resumeAt, seed, snapshot, close: () => rmSync(cwd, { recursive: true, force: true }) };
}

// REQ-4
test("phase0-done, skip and accept persist their results without losing unrelated keys", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "full", unrelated: { keep: true } });
    expect(t.call(["phase0-done", t.run]).stdout.trim()).toBe("phase0: done");
    expect(t.show().next).toBe("phase1");
    t.seed("phase1");
    expect(t.call(["accept", t.run, "phase1"]).status).toBe(0);
    expect(t.call(["skip", t.run, "phase2", "Use existing research"]).stdout.trim())
      .toBe("skipped: phase2 — Use existing research");
    expect(t.call(["skip", t.run, "phase2", "Sources supplied"]).status).toBe(0);
    expect(t.show().phases[2]?.reason).toBe("Sources supplied");
    t.seed("phase3");
    expect(t.show().next).toBe("phase3");
    expect(t.call(["accept", t.run, "phase3"]).stdout.trim()).toBe("accepted: phase3 — FAIL");
    expect(t.show().next).toBe("phase4");
    t.seed("phase4");
    t.seed("phase5");
    t.put("reviews/code-review/iter-4/notes.md", notes);
    expect(t.call(["accept", t.run, "phase5"]).stdout.trim()).toBe("accepted: phase5 — FAIL, pass 4");
    expect(t.show().next).toBe("phase6");
    expect(JSON.parse(readFileSync(join(t.run, "session-meta.json"), "utf8")).unrelated).toEqual({ keep: true });
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("invalid writes and missing verdicts exit 2 and keep every file unchanged", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "full", sentinel: 1 });
    const before = t.snapshot();
    for (const args of [
      ["skip", t.run, "phase42", "Reason"], ["skip", t.run, "phase2", ""],
      ["accept", t.run, "phase4"], ["accept", t.run, "phase3"], ["accept", t.run, "phase5"],
    ]) {
      expect(t.call(args).status).toBe(2);
      expect(t.snapshot()).toEqual(before);
    }
    expect(t.call(["own", t.run], SCRIPT, { CLAUDE_PID: "", CLAUDE_CODE_SESSION_ID: "" }).status).toBe(2);
    expect(t.snapshot()).toEqual(before);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("missing and malformed metadata exit 3, and show still prints a run", () => {
  const t = temporary();
  try {
    for (const state of ["missing", "malformed"] as const) {
      if (state === "malformed") t.put("session-meta.json", "{malformed\n");
      const before = t.snapshot();
      for (const args of [
        ["show", t.run], ["own", t.run], ["phase0-done", t.run],
        ["skip", t.run, "phase2", "reason"], ["accept", t.run, "phase1"], ["accept", t.run, "phase3"],
        ["accept", t.run, "phase5"], ["accept", t.run, "phase6"], ["review-again", t.run],
      ]) {
        const result = t.call(args);
        expect(result.status).toBe(3);
        expect(result.stderr.trim().split("\n")).toHaveLength(1);
        expect(result.stderr).toContain("session-meta.json");
        if (args[0] === "show") expect(JSON.parse(result.stdout).meta).toBe(state);
        expect(t.snapshot()).toEqual(before);
      }
    }
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("list omits finished runs and shows a stale unfinished run without offering it", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "quick", phase0Done: true });
    const aged = new Date(Date.now() - 7 * 3_600_000);
    utimesSync(join(t.run, "session-meta.json"), aged, aged);
    const finished = join(t.run, "..", "dev-feature-done-20260101-000000-abcd");
    mkdirSync(finished);
    writeFileSync(join(finished, "session-meta.json"), '{"status":"released"}');
    const result = t.call(["list", "--cwd", t.cwd]);
    expect(result.status).toBe(0);
    const rows = JSON.parse(result.stdout);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(runName);
    expect(rows[0].next).toBe("phase4");
    expect(rows[0].ownership).toBe("none");
    expect(rows[0].offer).toBe(false);
    expect(t.call(["own", t.run]).status).toBe(0);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("own falls back to the process session record and updates its project start record", () => {
  const t = temporary();
  try {
    t.setMeta({ sentinel: 1 });
    const sessions = join(t.cwd, ".claude/sessions");
    const coaching = join(t.cwd, ".claude/.coaching");
    mkdirSync(sessions, { recursive: true });
    mkdirSync(coaching, { recursive: true });
    writeFileSync(join(sessions, `${process.pid}.json`), '{"sessionId":"from-record"}');
    const marker = join(coaching, `dev-run-${process.pid}.json`);
    writeFileSync(marker, JSON.stringify({
      startedAt: Date.now(), owner: { sessionId: "from-record", pid: process.pid, startedAt: null },
    }));
    const result = t.call(["own", t.run], SCRIPT, { CLAUDE_CODE_SESSION_ID: "" });
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("owner: from-record");
    const owner = t.show().owner;
    expect(owner?.sessionId).toBe("from-record");
    expect(owner?.pid).toBe(process.pid);
    expect(owner?.startedAt).toEqual(expect.any(String));
    expect(JSON.parse(readFileSync(marker, "utf8")).run).toBe(runName);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("own reports the unverifiable session it takes over", () => {
  const t = temporary();
  try {
    t.setMeta({ owner: { sessionId: "unknown-session", pid: null, startedAt: null }, sentinel: 1 });
    const result = t.call(["own", t.run]);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("owner: caller (taken from session unknown-session, which could not be checked)");
    expect(t.show().owner?.sessionId).toBe("caller");
    expect(JSON.parse(readFileSync(join(t.run, "session-meta.json"), "utf8")).sentinel).toBe(1);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("two live claimants produce one winner in each of twenty rounds", async () => {
  const t = temporary();
  const peer = Bun.spawn([process.execPath, "--no-env-file", "-e", "await Bun.stdin.text()"], {
    cwd: t.cwd, env: t.env, stdin: "pipe", stdout: "ignore", stderr: "ignore",
  });
  const claim = (session: string, pid: number) => Bun.spawn(
    ["sh", "-c", 'IFS= read -r go && exec "$@"', "claim",
      process.execPath, "--no-env-file", SCRIPT, "own", t.run, "--pid", String(pid), "--session", session],
    { cwd: t.cwd, env: t.env, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
  );
  try {
    for (let round = 0; round < 20; round++) {
      t.setMeta({ round });
      const children = [claim("first", process.pid), claim("second", peer.pid)];
      const timer = setTimeout(() => children.forEach(child => child.kill("SIGKILL")), CHILD_TIMEOUT);
      try {
        for (const child of children) {
          child.stdin.write("go\n");
          child.stdin.end();
        }
        const outcomes = await Promise.all(children.map(async child => ({
          status: await child.exited, stdout: await new Response(child.stdout).text(),
          stderr: await new Response(child.stderr).text(),
        })));
        expect(outcomes.map(r => r.status).sort()).toEqual([0, 4]);
        const winner = outcomes[0]?.status === 0 ? "first" : "second";
        const winPid = winner === "first" ? process.pid : peer.pid;
        expect(t.show().owner?.sessionId).toBe(winner);
        expect(existsSync(join(t.run, OWNER_DB))).toBe(true);
        const message = `owned by running session ${winner} (pid ${winPid}); close that session, then resume`;
        expect(outcomes.find(r => r.status === 4)?.stderr.trim()).toBe(message);
        const before = t.snapshot();
        const losingPid = winner === "first" ? peer.pid : process.pid;
        const rejected = t.call(["own", t.run, "--pid", String(losingPid), "--session", "retry"]);
        expect(rejected.status).toBe(4);
        expect(rejected.stderr.trim()).toBe(message);
        expect(t.snapshot()).toEqual(before);
      } finally {
        clearTimeout(timer);
        for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
        await Promise.all(children.map(child => child.exited));
      }
    }
    t.setMeta({});
    expect(t.call(["own", t.run, "--pid", String(peer.pid), "--session", "second"]).status).toBe(0);
    peer.stdin.end();
    await peer.exited;
    expect(t.call(["own", t.run]).status).toBe(0);
    expect(t.show().owner?.sessionId).toBe("caller");
  } finally {
    if (peer.exitCode === null) peer.kill("SIGKILL");
    await peer.exited;
    t.close();
  }
}, 120_000);

function holdProcess(t: ReturnType<typeof temporary>) {
  return Bun.spawn([process.execPath, "--no-env-file", "-e", "await Bun.stdin.text()"], {
    cwd: t.cwd, env: t.env, stdin: "pipe", stdout: "ignore", stderr: "ignore",
  });
}


// REQ-802: delay the process lookup, not the claimant.
function claimEnvironment(t: ReturnType<typeof temporary>, pids: number[], action: "slow" | "late" | "refused") {
  const realPs = Bun.which("ps");
  if (!realPs) throw new Error("ps is required for the process lookup test");
  const bin = join(t.cwd, "bin");
  mkdirSync(bin, { recursive: true });
  const effect = { slow: "sleep 3", late: "sleep 12", refused: "exit 71" }[action];
  const selected = pids.flatMap(pid => [String(pid), "-p" + pid]).join("|");
  writeFileSync(join(bin, "ps"), [
    "#!/bin/sh",
    ...(selected ? [
      'for arg in "$@"; do',
      '  case "$arg" in',
      "    " + selected + ") " + effect + "; break ;;",
      "  esac",
      "done",
    ] : [effect]),
    'exec "$REAL_TEST_PS" "$@"',
    "",
  ].join("\n"), { mode: 0o755 });
  return { ...t.env, REAL_TEST_PS: realPs, PATH: bin + ":" + (t.env.PATH ?? "") };
}

function startClaim(t: ReturnType<typeof temporary>, env: NodeJS.ProcessEnv, session: string, pid: number) {
  return Bun.spawn([
    "sh", "-c", ': > ".claim-ready-$$" && IFS= read -r go && exec "$@"', "claim",
    process.execPath, "--no-env-file", SCRIPT, "own", t.run, "--session", session, "--pid", String(pid),
  ], { cwd: t.cwd, env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
}

async function waitForClaim(t: ReturnType<typeof temporary>, child: ReturnType<typeof startClaim>) {
  const ready = join(t.cwd, ".claim-ready-" + child.pid);
  const deadline = performance.now() + CHILD_TIMEOUT;
  while (!existsSync(ready)) {
    if (child.exitCode !== null) throw new Error("Claim process exited before it was ready");
    if (performance.now() >= deadline) throw new Error("Claim process did not signal readiness");
    await Bun.sleep(10);
  }
}

async function releaseClaim(child: ReturnType<typeof startClaim>) {
  child.stdin.write("go\n");
  child.stdin.end();
  const [status, stdout, stderr] = await Promise.all([
    child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
  ]);
  return { status, stdout, stderr };
}

async function endClaim(child: ReturnType<typeof startClaim>) {
  if (child.exitCode === null) child.kill("SIGKILL");
  await child.exited;
}

test.each(["first", "second", "both"] as const)(
  "REQ-802: sequential claims with a three-second process check for %s keep the first owner",
  async (slow) => checkSlowClaims(slow, false),
  90_000,
);

test.each(["first", "second", "both"] as const)(
  "REQ-802: simultaneous claims with a three-second process check for %s record exactly one winner",
  async (slow) => checkSlowClaims(slow, true),
  90_000,
);

async function checkSlowClaims(slow: "first" | "second" | "both", concurrent: boolean) {
  const t = temporary();
  const peer = holdProcess(t);
  const children: ReturnType<typeof startClaim>[] = [];
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  try {
    t.setMeta({ sentinel: "keep" });
    const pids = [process.pid, peer.pid];
    const ids = ["first", "second"];
    const env = claimEnvironment(t, slow === "both" ? [] : pids.filter((_, i) => slow === ids[i]), "slow");
    for (const [i, pid] of pids.entries()) children.push(startClaim(t, env, ids[i]!, pid));
    watchdog = setTimeout(() => children.forEach(child => child.kill("SIGKILL")), 65_000);
    await Promise.all(children.map(child => waitForClaim(t, child)));
    const [a, b] = children as [ReturnType<typeof startClaim>, ReturnType<typeof startClaim>];
    const outcomes = concurrent
      ? await Promise.all([releaseClaim(a), releaseClaim(b)])
      : [await releaseClaim(a), await releaseClaim(b)];
    expect(outcomes.map(r => r.status).sort()).toEqual([0, 4]);
    if (!concurrent) expect(outcomes[0]!.status).toBe(0);
    const winner = outcomes.findIndex(r => r.status === 0);
    const loser = outcomes[1 - winner]!;
    expect(outcomes[winner]!.stdout.trim()).toBe("owner: " + ids[winner]);
    expect(loser.stderr.trim()).toBe(
      "owned by running session " + ids[winner] + " (pid " + pids[winner] + "); close that session, then resume",
    );
    const saved = t.show().owner;
    expect(saved).toEqual({ sessionId: ids[winner], pid: pids[winner], startedAt: expect.any(String) });
    expect(saved?.startedAt).toMatch(/\S/);
    expect(saved?.startedAt).not.toMatch(/^(late|gone)$/);
  } finally {
    clearTimeout(watchdog);
    await Promise.all(children.map(endClaim));
    if (peer.exitCode === null) peer.kill("SIGKILL");
    await peer.exited;
    t.close();
  }
}

test("REQ-802: own refuses an over-budget caller start and leaves the run and marker unchanged", async () => {
  const t = temporary();
  let child: ReturnType<typeof startClaim> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  try {
    t.setMeta({ depth: "standard", sentinel: "keep" });
    t.put("request.md", "Add a cache.\n");
    const coaching = join(t.cwd, ".claude/.coaching");
    mkdirSync(coaching, { recursive: true });
    const marker = join(coaching, "dev-run-" + process.pid + ".json");
    const bytes = JSON.stringify({
      startedAt: Date.now(), owner: { sessionId: "caller", pid: process.pid, startedAt: null },
    });
    writeFileSync(marker, bytes);
    const before = t.snapshot();
    child = startClaim(t, claimEnvironment(t, [process.pid], "late"), "caller", process.pid);
    const pending = child;
    watchdog = setTimeout(() => pending.kill("SIGKILL"), 45_000);
    await waitForClaim(t, pending);
    const refused = await releaseClaim(pending);
    expect(refused.status).toBe(4);
    expect(refused.stdout).toBe("");
    expect(refused.stderr.trim().split("\n")).toHaveLength(1);
    expect(refused.stderr.trim()).toMatch(/try again$/);
    expect(t.snapshot()).toEqual(before);
    expect(readFileSync(marker, "utf8")).toBe(bytes);
  } finally {
    clearTimeout(watchdog);
    if (child) await endClaim(child);
    t.close();
  }
}, 60_000);

test.each(["owner", "caller", "both"] as const)(
  "REQ-802: own distinguishes a process check that exits 71 for the %s from a timeout",
  async (refusing) => {
    const t = temporary();
    const peer = holdProcess(t);
    try {
      t.setMeta({ sentinel: "keep" });
      expect(t.call(["own", t.run, "--session", "previous", "--pid", String(peer.pid)]).status).toBe(0);
      expect(t.show().owner?.startedAt).toEqual(expect.any(String));
      const pids = refusing === "both" ? [] : [refusing === "owner" ? peer.pid : process.pid];
      const env = claimEnvironment(t, pids, "refused");
      const before = t.snapshot();
      const outcome = t.call(["own", t.run], SCRIPT, { PATH: env.PATH!, REAL_TEST_PS: env.REAL_TEST_PS });
      if (refusing === "caller") {
        expect(outcome.status).toBe(4);
        expect(outcome.stderr.trim()).toBe(
          "owned by running session previous (pid " + peer.pid + "); close that session, then resume",
        );
        expect(t.snapshot()).toEqual(before);
      } else {
        expect(outcome.status).toBe(0);
        expect(outcome.stdout.trim()).toBe("owner: caller (taken from session previous, which could not be checked)");
        expect(t.show().owner).toEqual({
          sessionId: "caller", pid: process.pid, startedAt: refusing === "both" ? null : expect.any(String),
        });
      }
    } finally {
      if (peer.exitCode === null) peer.kill("SIGKILL");
      await peer.exited;
      t.close();
    }
  },
  CLI_TEST_TIMEOUT,
);

// REQ-804
test.each([
  ["quick", "phase4", "implementation-log.md"],
  ["standard", "phase3", "implementation-log.md"],
  ["full", "phase1", "requirements.md"],
] as const)("REQ-804: architecture alone leaves Phase 0 next at %s depth", (depth, afterSetup, laterFile) => {
  const t = temporary();
  try {
    t.setMeta({ depth });
    t.put("architecture.md", notes);
    const before = t.show();
    expect(before.next).toBe("phase0");
    expect(before.phases[0]?.state).toBe("partial");

    expect(t.call(["phase0-done", t.run]).status).toBe(0);
    const after = t.show();
    expect(after.phases[0]?.state).toBe("complete");
    expect(after.next).toBe(afterSetup);
    expect(readFileSync(join(t.run, "architecture.md"), "utf8")).toBe(notes);

    t.setMeta({ depth });
    t.put(laterFile, notes);
    expect(t.show().phases[0]?.state).toBe("complete");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

function holdOwnerDb(t: ReturnType<typeof temporary>) {
  return Bun.spawn([process.execPath, "--no-env-file", "-e", `
    import { Database } from "bun:sqlite";
    const db = new Database(process.argv.at(-1)!, { create: true });
    db.exec("BEGIN EXCLUSIVE");
    console.log("ready");
    await Bun.stdin.text();
    db.exec("ROLLBACK");
    db.close();
  `, join(t.run, OWNER_DB)], {
    cwd: t.cwd, env: t.env, stdin: "pipe", stdout: "pipe", stderr: "inherit",
  });
}

async function waitForReady(child: { stdout: ReadableStream<Uint8Array>; kill(signal: "SIGKILL"): void }) {
  const watchdog = setTimeout(() => child.kill("SIGKILL"), CHILD_TIMEOUT);
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let output = "";
  try {
    while (!output.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) throw new Error("Child exited before it was ready");
      output += decoder.decode(value, { stream: true });
    }
    expect(output.split("\n", 1)[0]).toBe("ready");
  } finally {
    reader.releaseLock();
    clearTimeout(watchdog);
  }
}

// REQ-28
test("own succeeds after a child is killed while holding the SQLite lock", async () => {
  const t = temporary();
  const holder = holdOwnerDb(t);
  try {
    t.setMeta({ sentinel: "retain" });
    await waitForReady(holder);
    expect(holder.exitCode).toBeNull();
    holder.kill("SIGKILL");
    await holder.exited;
    expect(holder.signalCode).toBe("SIGKILL");

    const result = t.call(["own", t.run]);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("owner: caller");
    expect(t.show().owner?.sessionId).toBe("caller");
    expect(JSON.parse(readFileSync(join(t.run, "session-meta.json"), "utf8")).sentinel).toBe("retain");
    expect(existsSync(join(t.run, OWNER_DB))).toBe(true);
    expect(existsSync(join(t.run, ".owner.lock"))).toBe(false);
  } finally {
    if (holder.exitCode === null) holder.kill("SIGKILL");
    await holder.exited;
    t.close();
  }
}, CLI_TEST_TIMEOUT);

// REQ-28
test("own refuses a claim without changing files while a live child holds the SQLite lock", async () => {
  const t = temporary();
  const holder = holdOwnerDb(t);
  try {
    t.setMeta({ sentinel: "retain" });
    await waitForReady(holder);
    const before = t.snapshot();
    const args = ["own", t.run];

    const refused = t.call(args);
    expect(refused.error).toBeUndefined();
    expect(refused.status).toBeGreaterThan(0);
    expect(holder.exitCode).toBeNull();
    expect(t.snapshot()).toEqual(before);

    holder.stdin.end();
    expect(await holder.exited).toBe(0);
    expect(t.call(args).status).toBe(0);
    expect(t.show().owner?.sessionId).toBe("caller");
  } finally {
    if (holder.exitCode === null) holder.kill("SIGKILL");
    await holder.exited;
    t.close();
  }
}, CLI_TEST_TIMEOUT);

// REQ-28
test("four simultaneous claims yield exactly one owner and retain the SQLite database", async () => {
  const t = temporary();
  const peers = Array.from({ length: 4 }, () => holdProcess(t));
  const claim = (peer: ReturnType<typeof holdProcess>, index: number) => Bun.spawn(
    ["sh", "-c", 'printf "ready\\n"; IFS= read -r go && exec "$@"', "claim",
      process.execPath, "--no-env-file", SCRIPT, "own", t.run, "--pid", String(peer.pid), "--session", `claimant-${index}`],
    { cwd: t.cwd, env: t.env, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
  );
  try {
    t.setMeta({ depth: "standard", sentinel: "retain" });
    const children = peers.map(claim);
    const timer = setTimeout(() => children.forEach(child => child.kill("SIGKILL")), CHILD_TIMEOUT);
    try {
      await Promise.all(children.map(waitForReady));
      for (const child of children) {
        child.stdin.write("go\n");
        child.stdin.end();
      }
      const outcomes = await Promise.all(children.map(async child => ({
        status: await child.exited,
        stderr: (await new Response(child.stderr).text()).trim(),
      })));
      expect(outcomes.map(r => r.status).sort()).toEqual([0, 4, 4, 4]);
      const winner = outcomes.findIndex(r => r.status === 0);
      const pid = peers[winner]!.pid;
      const sessionId = `claimant-${winner}`;
      const owner = t.show().owner;
      expect(owner?.pid).toBe(pid);
      expect(owner?.sessionId).toBe(sessionId);
      expect(existsSync(join(t.run, OWNER_DB))).toBe(true);
      for (const outcome of outcomes.filter(r => r.status === 4)) {
        expect(outcome.stderr).toBe(`owned by running session ${sessionId} (pid ${pid}); close that session, then resume`);
      }
      expect(JSON.parse(readFileSync(join(t.run, "session-meta.json"), "utf8")).sentinel).toBe("retain");
    } finally {
      clearTimeout(timer);
      for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
      await Promise.all(children.map(child => child.exited));
    }
  } finally {
    for (const peer of peers) if (peer.exitCode === null) peer.kill("SIGKILL");
    await Promise.all(peers.map(peer => peer.exited));
    t.close();
  }
}, CLI_TEST_TIMEOUT);

// REQ-16
test("requirements start with evidence and advance only after all three files and approval", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "full" });
    t.put("iteration-config.json", "{}\n");
    const configOnly = t.show();
    expect(configOnly.next).toBe("phase0");
    expect(configOnly.phases[0]?.state).toBe("partial");
    expect(configOnly.phases[1]?.state).toBe("not-started");

    const approve = () => t.call(["accept", t.run, "phase1"]);
    let before = t.snapshot();
    expect(approve().status).toBe(2);
    expect(t.snapshot()).toEqual(before);
    t.put("requirements.md", notes);
    expect(t.show().phases[1]?.state).toBe("partial");
    before = t.snapshot();
    expect(approve().status).toBe(2);
    expect(t.snapshot()).toEqual(before);

    t.put("validation-criteria.md", notes);
    expect(t.show().next).toBe("phase1");
    expect(t.show().phases[1]?.state).toBe("partial");
    const accepted = approve();
    expect(accepted.status).toBe(0);
    expect(accepted.stdout.trim()).toBe("accepted: phase1");
    const run = t.show();
    expect(run.phases[0]?.state).toBe("complete");
    expect(run.phases[1]?.state).toBe("complete");
    expect(run.next).toBe("phase2");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

// REQ-16, REQ-25
test("phase6 requires both files and uses a status on the final non-empty line", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "standard", phase0Done: true });
    const plan = "tests/test-plan.md";
    const report = "tests/test-results.md";
    const approve = () => t.call(["accept", t.run, "phase6"]);
    t.put(plan, notes);
    expect(t.show().phases[6]?.state).toBe("partial");
    for (const ending of [
      "Summary mentions Status: PASS but does not record it.\n",
      "Status: PASS\nMore output from the command\n\n",
      "Status: FAIL\nAnother command began\n",
      "Status: PASS\nStatus: PA",
      "Test process interrupted before the summary",
    ]) {
      t.put(report, notes + "\n" + ending);
      const before = t.snapshot();
      const run = t.show();
      expect(run.verdicts.tests, ending).toBeNull();
      expect(run.phases[6]?.state, ending).toBe("partial");
      expect(approve().status, ending).toBe(2);
      expect(t.snapshot()).toEqual(before);
    }

    rmSync(join(t.run, plan));
    t.put(report, notes + "\nStatus: FAIL\nStatus: PASS\n\n \t\n");
    expect(t.show().verdicts.tests).toBe("PASS");
    expect(t.show().phases[6]?.state).toBe("partial");
    t.put(plan, notes);
    expect(t.show().phases[6]?.state).toBe("complete");

    t.put(report, notes + "\nStatus: PASS\nStatus: FAIL\n");
    expect(t.show().verdicts.tests).toBe("FAIL");
    expect(t.show().phases[6]?.state).toBe("partial");
    const accepted = approve();
    expect(accepted.status).toBe(0);
    expect(accepted.stdout.trim()).toBe("accepted: phase6 — FAIL");
    expect(t.show().phases[6]?.state).toBe("complete");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

const testResults = "tests/test-results.md";
const codeReport = "reviews/code-review/consolidated.md";

function reviewPass(t: ReturnType<typeof temporary>, pass: number, verdict: "PASS" | "FAIL") {
  t.seed("phase5");
  t.put(codeReport, notes + "\nVERDICT: " + verdict + "\n");
  t.put(`reviews/code-review/iter-${pass}/model.md`, notes);
}

function completedImplementation(t: ReturnType<typeof temporary>) {
  t.setMeta({ depth: "standard", phase0Done: true, repoPath: t.cwd });
  t.seed("phase3");
  t.seed("phase4");
  t.seed("phase6");
  expect(t.call(["accept", t.run, "phase6"]).status).toBe(0);
  expect(t.show().phases[6]?.state).toBe("complete");
}

function expectDeletedResults(t: ReturnType<typeof temporary>) {
  expect(existsSync(join(t.run, testResults))).toBe(false);
  const run = t.show();
  expect(run.verdicts.tests).toBeNull();
  expect(run.phases[6]?.state).toBe("partial");
}

function expectStaleReview(t: ReturnType<typeof temporary>, tests: "PASS" | null) {
  const run = t.show();
  expect(run.next).toBe("phase5");
  expect(run.phases[5]?.state).toBe("partial");
  expect([run.phases[5]?.reason, ...(run.phases[5]?.errors ?? [])].join(" "))
    .toContain("no longer covers the code");
  expect(run.verdicts.tests).toBe(tests);
}

// REQ-17, REQ-23
test("resumes at phase5 after invalidation, after the edit, and after tests pass, then advances after the second review", () => {
  const t = temporary();
  try {
    completedImplementation(t);
    reviewPass(t, 1, "PASS");
    const source = join(t.cwd, "feature.ts");
    writeFileSync(source, "export const enabled = false;\n");
    expect(t.show().next).toBe("phase8");

    const invalidated = t.call(["review-again", t.run]);
    expect(invalidated.status).toBe(0);
    expect(invalidated.stdout.trim()).toBe("review: pass 1 no longer covers the code");

    expectDeletedResults(t);
    expectStaleReview(t, null);
    t.resumeAt("phase5");

    writeFileSync(source, "export const enabled = true;\n");
    t.put("code-changes.diff", "##### SURFACE: unstaged\n+export const enabled = true;\n");
    expectDeletedResults(t);
    expectStaleReview(t, null);
    t.resumeAt("phase5");

    t.put(testResults, notes + "\nStatus: PASS\n");
    expectStaleReview(t, "PASS");
    expect(t.show().phases[6]?.state).toBe("complete");
    t.resumeAt("phase5");

    reviewPass(t, 2, "PASS");
    const resumed = t.show();
    expect(resumed.phases[5]?.state).toBe("complete");
    expect(resumed.verdicts.tests).toBe("PASS");
    expect(resumed.next).toBe("phase8");
    t.resumeAt("phase8");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

// REQ-17, REQ-23
test("review-again deletes results and clears their approval even before the first review pass", () => {
  const t = temporary();
  try {
    completedImplementation(t);
    const failure = readFileSync(join(t.run, testResults), "utf8");
    const before = t.show();
    expect(before.verdicts.codePass).toBe(0);
    expect(before.verdicts.code).toBeNull();

    expect(t.call(["review-again", t.run]).status).toBe(0);
    expectDeletedResults(t);
    expect(t.show().phases[5]?.state).toBe(before.phases[5]?.state);

    t.put(testResults, failure);
    const restored = t.show();
    expect(restored.verdicts.tests).toBe("FAIL");
    expect(restored.phases[6]?.state).toBe("partial");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

// REQ-17, REQ-23
test("review-again before Phase 5 fixes clears test approval and requires a later passing or accepted pass", () => {
  const t = temporary();
  try {
    completedImplementation(t);
    const failure = readFileSync(join(t.run, testResults), "utf8");
    reviewPass(t, 4, "FAIL");
    expect(t.show().next).toBe("phase5");

    const invalidated = t.call(["review-again", t.run]);
    expect(invalidated.status).toBe(0);
    expect(invalidated.stdout.trim()).toBe("review: pass 4 no longer covers the code");
    expectDeletedResults(t);
    expectStaleReview(t, null);

    t.put("code-changes.diff", "##### SURFACE: unstaged\n+review fix\n");
    reviewPass(t, 4, "PASS");
    expectStaleReview(t, null);
    reviewPass(t, 5, "FAIL");
    expect(t.show().next).toBe("phase5");
    expect(t.call(["accept", t.run, "phase5"]).status).toBe(0);
    expect(t.show().next).toBe("phase6");

    t.put(testResults, failure);
    const restored = t.show();
    expect(restored.verdicts.tests).toBe("FAIL");
    expect(restored.phases[6]?.state).toBe("partial");
    expect(restored.next).toBe("phase6");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

// REQ-31
test.each(["PASS", "FAIL"] as const)("rejects acceptance of an out-of-date %s review without changing files", verdict => {
  const t = temporary();
  try {
    t.setMeta({ depth: "quick", phase0Done: true, status: "in_progress" });
    t.seed("phase4");
    reviewPass(t, 1, verdict);
    expect(t.call(["review-again", t.run]).status).toBe(0);
    expectStaleReview(t, null);
    const before = t.snapshot();

    const rejected = t.call(["accept", t.run, "phase5"]);

    expect(rejected.status).toBe(2);
    expect(rejected.stderr).toContain("no longer covers the code");
    expect(t.snapshot()).toEqual(before);
    expectStaleReview(t, null);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

// REQ-24
test("accepted test failures apply only to the exact result bytes", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "standard", phase0Done: true });
    t.put("tests/test-plan.md", notes);
    const alpha = notes + "\nCase A failed\nStatus: FAIL\n";
    const beta = notes + "\nCase B failed\nStatus: FAIL\n";
    const accept = () => expect(t.call(["accept", t.run, "phase6"]).status).toBe(0);
    const check = (state: "partial" | "complete") => {
      const run = t.show();
      expect(run.verdicts.tests).toBe("FAIL");
      expect(run.phases[6]?.state).toBe(state);
    };

    t.put(testResults, alpha);
    check("partial");
    accept();
    check("complete");

    const original = join(t.run, testResults);
    const originalMtime = new Date("2026-01-01T00:00:00Z");
    utimesSync(original, originalMtime, originalMtime);
    check("complete");
    t.put(testResults, beta);
    utimesSync(original, originalMtime, originalMtime);
    check("partial");
    accept();
    check("complete");

    t.put(testResults, alpha);
    check("partial");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

// REQ-26
test("adding or removing requirements.md does not change any Standard phase state", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "standard" });
    const state = () => {
      const run = t.show();
      return { phases: run.phases.map(p => p.state), current: run.current, next: run.next, finished: run.finished };
    };
    const check = (next: string) => {
      const before = state();
      expect(before.next).toBe(next);
      t.put("requirements.md", notes);
      expect(state()).toEqual(before);
      rmSync(join(t.run, "requirements.md"));
      expect(state()).toEqual(before);
    };

    check("phase0");
    t.setMeta({ depth: "standard", phase0Done: true });
    check("phase3");
    t.seed("phase3");
    check("phase4");
    t.seed("phase4");
    reviewPass(t, 1, "PASS");
    check("phase6");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

// REQ-33
test.each([
  { depth: "quick", afterSetup: "phase4" },
  { depth: "standard", afterSetup: "phase3" },
  { depth: "full", afterSetup: "phase1" },
])("request.md does not change phase state at $depth depth", ({ depth, afterSetup }) => {
  const t = temporary();
  try {
    const request = "Add a cache.\n\nKeep cached entries for five minutes.\n";
    const phaseState = () => {
      const { phases, current, next, finished } = t.show();
      return { phases, current, next, finished };
    };

    for (const phase0Done of [false, true]) {
      t.setMeta({ depth, phase0Done, status: "in_progress" });
      const before = phaseState();
      expect(before.next).toBe(phase0Done ? afterSetup : "phase0");

      t.put("request.md", request);

      expect(phaseState()).toEqual(before);
      rmSync(join(t.run, "request.md"));
    }
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

// REQ-19
test.each(["", "0", "-1", "1.5", "123suffix", "NaN"])("rejects explicit PID %j without falling back to the environment", (pid) => {
  const t = temporary();
  try {
    t.setMeta({ depth: "standard", sentinel: true });
    const before = t.snapshot();
    expect(t.call(["own", t.run, "--pid", pid]).status).toBe(2);
    expect(t.snapshot()).toEqual(before);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

// REQ-5
test("iteration one preserves artifacts; iteration two archives the failed pass and resets phase evidence", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "full", phase0Done: true, planAccepted: { verdict: "FAIL" }, unrelated: true,
      accepted: { phase5: { pass: 0, verdict: "FAIL" } }, skippedPhases: [{ phase: "phase7", reason: "Manual check" }] });
    for (const phase of ["phase1", "phase2", "phase3", "phase4", "phase5", "phase6"] as const) t.seed(phase);
    // REQ-18
    expect(t.call(["accept", t.run, "phase1"]).status).toBe(0);
    expect(t.call(["accept", t.run, "phase6"]).status).toBe(0);
    expect(t.show().phases[6]?.state).toBe("complete");
    t.put("qa/notes.md", "QA notes");
    const start = () => t.call(["start-iteration", t.run], OUTER);
    const before = t.snapshot();
    expect(start().status).toBe(0);
    for (const [file, bytes] of Object.entries(before)) {
      if (file !== "session-meta.json") expect(t.snapshot()[file]).toBe(bytes);
    }
    expect(existsSync(join(t.run, "iteration-1"))).toBe(false);
    const first = t.snapshot();
    expect(start().status).toBe(0);
    expect(t.snapshot()).toEqual(first);

    t.seed("phase7");
    t.recordValidation("FAIL");
    const architecturePath = join(t.run, "architecture.md");
    const beforeRetry = new Date(Date.now() - 60_000);
    utimesSync(architecturePath, beforeRetry, beforeRetry);
    const failed = t.snapshot();
    expect(start().status).toBe(0);
    const afterRetry = new Date(Date.now() + 60_000);
    const after = t.snapshot();
    for (const [file, bytes] of Object.entries(failed)) {
      if (file === "session-meta.json") continue;
      const archived = /^(implementation-log\.md$|code-changes\.diff$|reviews\/|tests\/|qa\/|validation\/result\.md$)/.test(file);
      expect(after[archived ? "iteration-1/" + file : file]).toBe(bytes);
      if (archived) expect(after[file]).toBeUndefined();
    }
    const run = t.show();
    expect(run.next).toBe("phase3");
    expect(run.phases[1]?.state).toBe("complete");
    expect([4, 5, 7].map(i => run.phases[i]?.state)).toEqual(Array(3).fill("not-started"));
    expect(run.phases[6]?.state).not.toBe("complete");
    expect(run.verdicts.tests).toBeNull();
    expect(t.call(["get-status", t.run], OUTER).stdout).toContain("Next phase: phase3");
    t.seed("phase3");
    utimesSync(architecturePath, afterRetry, afterRetry);
    expect(t.show().next).toBe("phase3");
    expect(t.call(["accept", t.run, "phase3"]).status).toBe(0);
    expect(t.show().phases[3]?.state).toBe("complete");
    t.seed("phase4");
    t.seed("phase5");
    expect(t.show().next).toBe("phase5");
    expect(t.call(["accept", t.run, "phase5"]).status).toBe(0);
    t.seed("phase6");
    expect(t.show().verdicts.tests).toBe("FAIL");
    expect(t.show().next).toBe("phase6");
    expect(t.show().phases[6]?.state).toBe("partial");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("REQ-817-1: show and list keep a Quick PASS open until the finding closes", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "quick", phase0Done: true, status: "in_progress" });
    t.seed("phase4");
    t.seed("phase5");
    const report = "reviews/code-review/consolidated.md";
    t.put(report, readFileSync(join(t.run, report), "utf8") + "\nVERDICT: PASS\n");
    const opening = "single finding open: code-review — HIGH Validate the input\n";
    t.put("gates.log", opening);

    const open = t.show();
    expect(open.verdicts.code).toBe("PASS");
    expect(open.phases[5]?.state).toBe("partial");
    expect(open.phases[5]?.errors).toContain("a single finding is still open");
    expect(open.next).toBe("phase5");
    expect(open.finished).toBe(false);
    const listed = t.call(["list", "--cwd", t.cwd]);
    expect(listed.status, listed.stderr).toBe(0);
    expect(JSON.parse(listed.stdout)).toEqual([
      expect.objectContaining({ id: runName, next: "phase5" }),
    ]);

    t.put("gates.log", opening + "single finding: code-review — HIGH Validate the input\n");
    const closed = t.show();
    expect(closed.phases[5]?.state).toBe("complete");
    expect(closed.finished).toBe(true);
    const remaining = t.call(["list", "--cwd", t.cwd]);
    expect(remaining.status, remaining.stderr).toBe(0);
    expect(JSON.parse(remaining.stdout)).toEqual([]);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("REQ-819-4: list retains a Quick run with a pending sitting after its last phase completes", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "quick", phase0Done: true, status: "in_progress", securitySitting: "pending" });
    t.seed("phase4");
    const before = t.show();
    expect(before.next).toBe("phase5");
    expect(before.finished).toBe(false);
    const list = () => {
      const result = t.call(["list", "--cwd", t.cwd]);
      expect(result.status, result.stderr).toBe(0);
      return JSON.parse(result.stdout);
    };
    expect(list()).toEqual([expect.objectContaining({ id: runName, next: "phase5" })]);

    t.seed("phase5");
    const report = "reviews/code-review/consolidated.md";
    t.put(report, readFileSync(join(t.run, report), "utf8") + "\nVERDICT: PASS\n");
    const after = t.show();
    expect(after.phases[5]?.state).toBe("complete");
    expect(after.phases[8]?.state).toBe("not-in-depth");
    expect(after.next).toBeNull();
    expect(after.finished).toBe(false);
    expect(after.sittingPending).toBe(true);
    expect(list()).toEqual([expect.objectContaining({ id: runName, next: null })]);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("REQ-817-4: resuming with a stale iteration-2 plan starts at Step 3.3 with validation feedback", () => {
  const t = temporary();
  try {
    t.setMeta({
      depth: "standard", phase0Done: true, status: "in_progress",
      owner: { sessionId: "caller", pid: process.pid, startedAt: null },
    });
    t.seed("phase3");
    const plan = join(t.run, "architecture.md");
    const earlier = new Date(Date.now() - 60_000);
    utimesSync(plan, earlier, earlier);
    expect(t.show().phases[3]?.state).toBe("complete");

    const start = () => t.call(["start-iteration", t.run], OUTER);
    expect(start().status).toBe(0);
    t.seed("phase7");
    t.recordValidation("FAIL");
    expect(start().status).toBe(0);
    const late = new Date(Date.now() + 60_000);

    const stale = t.show();
    expect(stale.loops.outer).toBe(2);
    expect(stale.next).toBe("phase3");
    expect(stale.phases[3]?.state).toBe("partial");
    expect(stale.phases[3]?.errors).toContain("architecture.md is from an earlier iteration");
    const hint = t.resumeAt("phase3").replace(/\s+/g, " ");
    expect(hint).toMatch(/\bStep\s+3\.3\b/i);
    expect(hint).toMatch(/\bvalidation feedback\b/i);

    t.seed("phase3");
    utimesSync(plan, late, late);
    const fresh = t.show();
    expect(fresh.phases[3]?.state).toBe("complete");
    expect(fresh.phases[3]?.errors).not.toContain("architecture.md is from an earlier iteration");
    expect(fresh.next).toBe("phase4");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("outer-loop actions refuse malformed metadata without changing files", () => {
  const t = temporary();
  try {
    t.put("session-meta.json", "{malformed\n");
    const before = t.snapshot();
    for (const args of [
      ["start-iteration", t.run], ["get-status", t.run],
      ["check-can-complete", t.run],
    ]) {
      expect(t.call(args, OUTER).status).toBe(3);
      expect(t.snapshot()).toEqual(before);
    }
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("quick and standard runs can complete without validation, and full prints a skip reason", () => {
  const t = temporary();
  try {
    for (const depth of ["quick", "standard"]) {
      t.setMeta({ depth });
      expect(t.call(["check-can-complete", t.run], OUTER).status).toBe(0);
    }
    t.setMeta({ depth: "full", skippedPhases: [{ phase: "phase7", reason: "Manual check accepted" }] });
    const skipped = t.call(["check-can-complete", t.run], OUTER);
    expect(skipped.status).toBe(0);
    expect(skipped.stdout).toContain("Manual check accepted");
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

// REQ-18
test("completion uses phase7 evidence even when recorded history disagrees", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "full" });
    expect(t.call(["start-iteration", t.run], OUTER).status).toBe(0);
    const check = (state: string, exit: number) => {
      expect(t.show().phases[7]?.state).toBe(state);
      expect(t.call(["check-can-complete", t.run], OUTER).status).toBe(exit);
    };

    t.recordValidation("PASS");
    check("not-started", 1);
    t.seed("phase7");
    check("partial", 1);
    t.recordValidation("FAIL");
    t.put("validation/result.md", notes + "\n- **Status**: PASS\n");
    check("complete", 0);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("retry uses the latest recorded result for the current iteration", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "full" });
    const start = () => expect(t.call(["start-iteration", t.run], OUTER).status).toBe(0);
    start();

    t.recordValidation("FAIL");
    t.recordValidation("PASS");
    t.seed("phase7");
    const before = t.snapshot();
    start();
    expect(t.snapshot()).toEqual(before);

    t.recordValidation("PARTIAL");
    t.put("validation/result.md", notes + "\n- **Status**: PASS\n");
    start();
    expect(existsSync(join(t.run, "iteration-1", "validation", "result.md"))).toBe(true);

    const second = t.snapshot();
    start();
    expect(t.snapshot()).toEqual(second);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);

test("an exhausted iteration budget leaves even a failed pass byte-for-byte unchanged", () => {
  const t = temporary();
  try {
    t.setMeta({ depth: "full" });
    for (let i = 0; i < 3; i++) {
      expect(t.call(["start-iteration", t.run], OUTER).status).toBe(0);
      t.seed("phase7");
      t.recordValidation("PARTIAL");
    }
    const before = t.snapshot();
    expect(t.call(["start-iteration", t.run], OUTER).status).toBe(2);
    expect(t.snapshot()).toEqual(before);
  } finally { t.close(); }
}, CLI_TEST_TIMEOUT);
