import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inScratch, initGit, programTestLimit, runBun, scratchGit } from "../gate-program-test-support.ts";
import { PHASE_ARTIFACTS } from "../hooks/lib/dev-session-state.ts";
import {
  emptyMeta,
  recordResult,
  startIteration,
  type SessionMeta,
} from "./outer-loop.ts";

const NOW = "2026-07-29T00:00:00.000Z";
const meta = (): SessionMeta => emptyMeta("ai-docs/sessions/dev-feature-x", NOW);

function withResults(scores: Array<[string, number | undefined]>): SessionMeta {
  let m = meta();
  for (const [status, score] of scores) {
    m.outerLoop.currentIteration += 1;
    m = recordResult(m, status, NOW, { score }).meta;
  }
  return m;
}

describe("startIteration", () => {
  test("opens the first iteration without exhausting the budget", () => {
    const out = startIteration(meta());
    expect(out.iteration).toBe(1);
    expect(out.maxReached).toBe(false);
  });

  test("flags budget exhaustion only after exceeding maxIterations", () => {
    const m = meta();
    m.outerLoop.currentIteration = 3; // max is 3
    expect(startIteration(m).maxReached).toBe(true);
  });

  test("never exhausts in infinite mode", () => {
    const m = meta();
    m.outerLoop.currentIteration = 999;
    const out = startIteration(m, { outerLoop: { maxIterations: "infinite" } });
    expect(out.maxReached).toBe(false);
    expect(out.meta.outerLoop.mode).toBe("infinite");
  });

  test("notifies every N iterations in infinite mode", () => {
    const m = meta();
    m.outerLoop.currentIteration = 9;
    const out = startIteration(m, {
      outerLoop: { maxIterations: "infinite", notifyEvery: 5 },
    });
    expect(out.iteration).toBe(10);
    expect(out.shouldNotify).toBe(true);
  });

  test("detects a falling score across iterations", () => {
    const m = withResults([["FAIL", 90], ["FAIL", 70]]);
    expect(startIteration(m).regression).toEqual({ previous: 90, current: 70 });
  });

  test("does not report regression when the score improves", () => {
    const m = withResults([["FAIL", 70], ["FAIL", 90]]);
    expect(startIteration(m).regression).toBeNull();
  });

  test("does not report regression when scores are absent", () => {
    const m = withResults([["FAIL", undefined], ["FAIL", undefined]]);
    expect(startIteration(m).regression).toBeNull();
  });

  test("a malformed config leaves existing settings intact", () => {
    const out = startIteration(meta(), {} as never);
    expect(out.meta.outerLoop.maxIterations).toBe(3);
    expect(out.meta.outerLoop.mode).toBe("limited");
  });
});

const outerLoopProgram = join(import.meta.dir, "outer-loop.ts");
const planRecord = (state: string) => JSON.stringify({ schema: 1, state, at: 42 });

function withIterationRepo(run: (cwd: string, sessionPath: string, planPath: string) => void) {
  inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    const sessionPath = join(cwd, "ai-docs", "sessions", "dev-feature-x");
    mkdirSync(sessionPath, { recursive: true });
    run(cwd, sessionPath, join(sessionPath, "plan-approval.json"));
  });
}

test.each(["planning", "pending", "approved"] as const)(
  "[REQ-1517] start-iteration resets an existing %s plan record to planning with a finite timestamp on first start and retry",
  (state) => withIterationRepo((cwd, sessionPath, planPath) => {
    const metaPath = join(sessionPath, "session-meta.json");
    let current = meta();
    for (const iteration of [1, 2]) {
      writeFileSync(metaPath, JSON.stringify(current));
      writeFileSync(planPath, planRecord(state));

      const result = runBun(outerLoopProgram, cwd, { args: ["start-iteration", sessionPath] });

      expect(result.status, result.stderr).toBe(0);
      const saved = JSON.parse(readFileSync(metaPath, "utf8")) as SessionMeta;
      expect(saved.outerLoop.currentIteration).toBe(iteration);
      const plan = JSON.parse(readFileSync(planPath, "utf8"));
      expect(plan.schema).toBe(1);
      expect(plan.state).toBe("planning");
      expect(Number.isFinite(plan.at)).toBe(true);
      current = recordResult(saved, "FAIL", NOW).meta;
    }
  }),
  programTestLimit,
);

test.each(["planning", "pending", "approved", "absent"] as const)(
  "[REQ-1517] start-iteration exits 2 at the limit and leaves the %s plan record untouched",
  (state) => withIterationRepo((cwd, sessionPath, planPath) => {
    const metaPath = join(sessionPath, "session-meta.json");
    const initial = withResults([["FAIL", 40], ["FAIL", 50], ["FAIL", 60]]);
    expect(initial.outerLoop.currentIteration).toBe(initial.outerLoop.maxIterations as number);
    const before = JSON.stringify(initial);
    const planBytes = Buffer.from(JSON.stringify({ schema: 1, state, at: 42 }, null, 2) + "\n");
    writeFileSync(metaPath, before);
    if (state !== "absent") writeFileSync(planPath, planBytes);

    const result = runBun(outerLoopProgram, cwd, { args: ["start-iteration", sessionPath] });

    expect(result.status, result.stderr).toBe(2);
    expect(readFileSync(metaPath, "utf8")).toBe(before);
    if (state === "absent") expect(existsSync(planPath)).toBe(false);
    else expect(readFileSync(planPath)).toEqual(planBytes);
  }),
  programTestLimit,
);

test("REQ-817-4 [REQ-1536]: a retry archives validation and uses only a plan from the current iteration", () =>
  withIterationRepo((cwd, sessionPath) => {
    const metaPath = join(sessionPath, "session-meta.json");
    const { outerLoop } = withResults([["FAIL", 40]]);
    writeFileSync(metaPath, JSON.stringify({
      depth: "full", status: "in_progress", phase0Done: true, outerLoop,
      skippedPhases: ["phase1", "phase2"].map(phase => ({ phase, reason: "Already addressed" })),
    }));
    const result = "validation/result.md";
    const failed = "# Validation\n\n- Status: FAIL\n";
    mkdirSync(join(sessionPath, "validation"));
    writeFileSync(join(sessionPath, result), failed);
    const planningNotes = "# Plan\n\nRequirements, acceptance criteria, risks and validation scenarios.\n";
    const writePlan = () => {
      for (const { file, minSize } of PHASE_ARTIFACTS.phase3.required) {
        const path = join(sessionPath, file);
        mkdirSync(join(path, ".."), { recursive: true });
        const body = file.endsWith(".json") ? "{}"
          : file.startsWith("reviews/plan-review/")
            ? "# Plan review\n\nOne minor issue: clarify the validation scenario names.\n"
            : planningNotes;
        writeFileSync(path, body.padEnd(minSize) + (file.endsWith("/consolidated.md") ? "\nVERDICT: PASS\n" : ""));
      }
    };
    const architecture = join(sessionPath, "architecture.md");
    writePlan();
    const beforeRetry = new Date(Date.now() - 60_000);
    utimesSync(architecture, beforeRetry, beforeRetry);

    const started = runBun(outerLoopProgram, cwd, { args: ["start-iteration", sessionPath] });
    expect(started.status, started.stderr).toBe(0);
    const saved = JSON.parse(readFileSync(metaPath, "utf8"));
    expect(saved.outerLoop.currentIteration).toBe(2);
    expect(saved.checkpoint ?? {}).not.toHaveProperty("nextPhase");
    expect(saved).not.toHaveProperty("validation_override");
    expect(existsSync(join(sessionPath, result))).toBe(false);
    expect(readFileSync(join(sessionPath, "iteration-1", result), "utf8")).toBe(failed);

    const stateProgram = join(import.meta.dir, "run-state.ts");
    const show = () => {
      const reader = runBun(stateProgram, cwd, { args: ["show", sessionPath] });
      expect(reader.status, reader.stderr).toBe(0);
      return JSON.parse(reader.stdout);
    };
    const expectStatus = (next: string) => {
      const status = runBun(outerLoopProgram, cwd, { args: ["get-status", sessionPath] });
      expect(status.status, status.stderr).toBe(0);
      expect(status.stdout).toContain(`Next phase: ${next}`);
    };
    const stale = show();
    expect(stale.next).toBe("phase3");
    expect(stale.phases[3]?.state).toBe("partial");
    expect(stale.phases[3]?.errors).toContain("architecture.md is from an earlier iteration");
    expectStatus("phase3");

    writePlan();
    const afterRetry = new Date(Date.now() + 60_000);
    utimesSync(architecture, afterRetry, afterRetry);
    const accepted = runBun(stateProgram, cwd, { args: ["accept", sessionPath, "phase3"] });
    expect(accepted.status, accepted.stderr).toBe(0);
    const fresh = show();
    expect(fresh.phases[3]?.state).toBe("complete");
    expect(fresh.next).toBe("phase4");
    expectStatus("phase4");
  }), programTestLimit);

test("[REQ-1517] start-iteration never creates a missing plan record on first start or retry", () =>
  withIterationRepo((cwd, sessionPath, planPath) => {
    const metaPath = join(sessionPath, "session-meta.json");
    let current = meta();
    for (const iteration of [1, 2]) {
      writeFileSync(metaPath, JSON.stringify(current));

      const result = runBun(outerLoopProgram, cwd, { args: ["start-iteration", sessionPath] });

      expect(result.status, result.stderr).toBe(0);
      const saved = JSON.parse(readFileSync(metaPath, "utf8")) as SessionMeta;
      expect(saved.outerLoop.currentIteration).toBe(iteration);
      expect(existsSync(planPath)).toBe(false);
      current = recordResult(saved, "FAIL", NOW).meta;
    }
  }), programTestLimit);

describe("recordResult", () => {
  test("records a passing result and its score", () => {
    const { result } = recordResult(meta(), "pass", NOW, { score: 94 });
    expect(result.status).toBe("PASS");
    expect(result.score).toBe(94);
  });

  test("records a failing result and its reason", () => {
    const { meta: m, result } = recordResult(meta(), "fail", NOW, { reason: "button colour" });
    expect(result.status).toBe("FAIL");
    expect(m.outerLoop.phase7Results[0].reason).toBe("button colour");
  });

  test("an unrecognised status is treated as FAIL rather than trusted", () => {
    expect(recordResult(meta(), "probably fine", NOW).result.status).toBe("FAIL");
  });

  test("a non-numeric score becomes null instead of NaN", () => {
    const { result } = recordResult(meta(), "PASS", NOW, { score: Number.NaN });
    expect(result.score).toBeNull();
  });
});
