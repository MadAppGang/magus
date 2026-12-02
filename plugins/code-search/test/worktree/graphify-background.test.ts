import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync, existsSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { addLaterWorktree, jsonFile, setup, success } from "./setup-command-support";
import {
  cleanupScenarios, createScenario, readEngineLogs, resolveStateMeta, runSessionStart,
} from "./support";

const marker = "graphify-out/graph.json";
const startedMessage = "Building this worktree's search index in the background; search uses it when it is done.";
const inProgressMessage = "This worktree's search index is still building in the background.";
const interruptedReason = "the background build stopped before it finished";
const retryAdvice = "index graphify --checkout worktree";

afterEach(cleanupScenarios);

interface StateRecord {
  phase: string;
  pid?: number;
  startedAt?: number;
  stage?: string;
  reason?: string;
}

function readState(path: string): StateRecord | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function waitForTerminalState(path: string): Promise<StateRecord> {
  const deadline = performance.now() + 10_000;
  let record: StateRecord | undefined;
  do {
    record = readState(path);
    if (record?.phase === "complete" || record?.phase === "failed") return record;
    await Bun.sleep(25);
  } while (performance.now() < deadline);
  throw new Error(`Graphify did not finish within 10 s: ${path}: ${JSON.stringify(record)}`);
}

function expectNoOffer(start: ReturnType<typeof runSessionStart>): void {
  expect(start.offerSetup.ran).toBe(true);
  expect(start.offerSetup.rc).toBe(0);
  expect(start.offerSetup.stdout).toBe("");
}

function configuredGraphify() {
  const s = createScenario({ descriptorMode: "untouched" });
  success(setup(s, ["configure", "graphify", "--layer", "local"]));
  return s;
}

test("TEST-33 REQ-3/11/13 D2: Graphify SessionStart returns before the build and reports a live build without starting another", async () => {
  const first = configuredGraphify();
  success(setup(first, ["index", "graphify"]));
  const s = addLaterWorktree(first);
  const { statePath } = resolveStateMeta(s);
  const release = join(s.root, "release-graphify");
  const opts = { extraEnv: { FAKE_GRAPHIFY_RELEASE_FILE: release } };

  const beforeStart = performance.now();
  let final: StateRecord | undefined;
  try {
    const started = runSessionStart(s, opts);
    const elapsed = performance.now() - beforeStart;
    expect(started.worktreeStart.rc).toBe(0);
    expect(started.worktreeStart.systemMessage).toBe(startedMessage);
    // Allow process startup overhead. A foreground build cannot reach this point with the gate closed.
    expect(elapsed).toBeLessThan(2_000);
    const building = readState(statePath);
    expect(building?.phase).toBe("building");
    expect(building?.pid).toBeGreaterThan(0);
    expect(building?.startedAt).toBeGreaterThan(0);
    expect(existsSync(join(s.wtDir, marker))).toBe(false);
    expectNoOffer(started);

    const again = runSessionStart(s, opts);
    expect(again.worktreeStart.systemMessage).toBe(inProgressMessage);
    const stillBuilding = readState(statePath);
    expect(stillBuilding?.phase).toBe("building");
    expect(stillBuilding?.pid).toBe(building?.pid);
    expect(stillBuilding?.startedAt).toBe(building?.startedAt);
    expectNoOffer(again);
  } finally {
    writeFileSync(release, "");
    if (existsSync(statePath)) final = await waitForTerminalState(statePath);
  }

  expect(final?.phase).toBe("complete");
  expect(JSON.parse(readFileSync(join(s.wtDir, marker), "utf8")).builtIn).toBe(s.wtDir);
  const updates = readEngineLogs(s).filter((entry) => entry.action === "graphify-update" && entry.cwd === s.wtDir);
  expect(updates).toHaveLength(1);
  expect(updates[0]?.argv).toEqual(["update", s.wtDir, "--no-cluster"]);
  const logDir = dirname(statePath);
  const logs = readdirSync(logDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== basename(statePath))
    .map((entry) => readFileSync(join(logDir, entry.name), "utf8"));
  expect(logs.some((text) => text.includes("fake graphify stdout") && text.includes("fake graphify stderr"))).toBe(true);

  const complete = runSessionStart(s);
  expect(complete.worktreeStart.stdout).toBe("");
  expectNoOffer(complete);
}, 30_000);

test("TEST-34 REQ-3/9/11/13 D2: a marker-less Graphify exit zero rolls back and the explicit CLI replaces the failure", async () => {
  const s = configuredGraphify();
  const { statePath } = resolveStateMeta(s);
  const opts = { extraEnv: { FAKE_GRAPHIFY_SKIP_MARKER: "1" } };

  const started = runSessionStart(s, opts);
  expect(started.worktreeStart.systemMessage).toBe(startedMessage);
  expectNoOffer(started);
  const failed = await waitForTerminalState(statePath);
  expect(failed.phase).toBe("failed");
  expect(failed.stage).toBe("build");
  expect(failed.reason).toContain("exited 0 but left no index");
  expect(existsSync(join(s.wtDir, "graphify-out"))).toBe(false);

  const again = runSessionStart(s, opts);
  const advice = [again.worktreeStart.systemMessage, again.worktreeStart.additionalContext].join("\n");
  expect(advice).toContain(failed.reason!);
  expect(advice).toContain(retryAdvice);
  expectNoOffer(again);
  expect(readState(statePath)).toEqual(failed);
  expect(readEngineLogs(s).filter((entry) => entry.action === "graphify-update")).toHaveLength(1);

  success(setup(s, ["index", "graphify", "--checkout", "worktree"]));
  expect(statSync(join(s.wtDir, marker)).isFile()).toBe(true);
  expect(readState(statePath)?.phase).toBe("complete");
  expectNoOffer(runSessionStart(s));
}, 30_000);

test("TEST-35 REQ-3/9/11/13 D2: SessionStart detects a dead Graphify pid with no marker and advises manual retry", async () => {
  const s = configuredGraphify();
  const { statePath, incarnation } = resolveStateMeta(s);
  const dead = Bun.spawn([process.execPath, "--env-file=/dev/null", "--config=/dev/null", "-e", ""], {
    cwd: s.wtDir, env: s.env, stdout: "ignore", stderr: "ignore",
  });
  expect(await dead.exited).toBe(0);
  const now = Date.now();
  jsonFile(statePath, {
    phase: "building", engine: "graphify", incarnation, pid: dead.pid, startedAt: now, updatedAt: now,
  });

  const start = runSessionStart(s);
  const advice = [start.worktreeStart.systemMessage, start.worktreeStart.additionalContext].join("\n");
  expect(advice).toContain(retryAdvice);
  const failed = await waitForTerminalState(statePath);
  expect(failed.phase).toBe("failed");
  expect(failed.stage).toBe("build");
  expect(failed.reason).toBe(interruptedReason);
  expectNoOffer(start);
  expect(existsSync(join(s.wtDir, marker))).toBe(false);
  expect(readEngineLogs(s)).toEqual([]);
}, 20_000);
