#!/usr/bin/env bun
/**
 * Outer-loop bookkeeping for `/dev:dev`.
 *
 * Tracks the iteration count and the Phase 7 validation results in the run's
 * session-meta.json, which it reads and writes through hooks/lib/dev-session-state.ts. This
 * is state, not enforcement: the command invokes it between phases and reads the exit code.
 *
 * Exit codes:
 *   0  proceed
 *   1  blocked (Phase 7 neither passed nor skipped, at a depth that has it)
 *   2  escalate to the user (iteration budget exhausted)
 *   3  session-meta.json is missing or malformed; nothing was changed
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  archiveIteration,
  liveProbe,
  loadMeta,
  MetaError,
  readRun,
  reopenPlan,
  updateMeta,
} from "../hooks/lib/dev-session-state.ts";

export interface Phase7Result {
  iteration: number;
  status: "PASS" | "FAIL" | "PARTIAL";
  timestamp: string;
  reason: string | null;
  score: number | null;
}

export interface SessionMeta {
  sessionId: string;
  createdAt: string;
  status: string;
  outerLoop: {
    currentIteration: number;
    maxIterations: number;
    notifyEvery: number;
    phase7Results: Phase7Result[];
    mode: "limited" | "infinite";
    /** When the running iteration began: an architecture.md older than that is not its plan. */
    iterationStartedAt?: string;
  };
}

/** The bookkeeping of a run that has started no iteration yet. */
export function emptyMeta(sessionPath: string, now: string): SessionMeta {
  return {
    sessionId: basename(sessionPath),
    createdAt: now,
    status: "in_progress",
    outerLoop: {
      currentIteration: 0,
      maxIterations: 3,
      notifyEvery: 5,
      phase7Results: [],
      mode: "limited",
    },
  };
}

// ── Pure transitions (no I/O, so they can be tested directly) ───────────────

export interface StartOutcome {
  meta: SessionMeta;
  iteration: number;
  maxReached: boolean;
  shouldNotify: boolean;
  regression: { previous: number; current: number } | null;
}

/** Begin an iteration. `config` is the parsed iteration-config.json, if any. */
export function startIteration(
  meta: SessionMeta,
  config?: { outerLoop?: { maxIterations?: number | "infinite"; notifyEvery?: number } },
): StartOutcome {
  const ol = meta.outerLoop;

  if (config?.outerLoop) {
    const max = config.outerLoop.maxIterations;
    ol.mode = max === "infinite" ? "infinite" : "limited";
    if (typeof max === "number") ol.maxIterations = max;
    if (typeof config.outerLoop.notifyEvery === "number") {
      ol.notifyEvery = config.outerLoop.notifyEvery;
    }
  }

  ol.currentIteration += 1;

  const results = ol.phase7Results;
  let regression: StartOutcome["regression"] = null;
  if (results.length >= 2) {
    const last = results[results.length - 1];
    const prev = results[results.length - 2];
    if (last.score !== null && prev.score !== null && last.score < prev.score) {
      regression = { previous: prev.score, current: last.score };
    }
  }

  return {
    meta,
    iteration: ol.currentIteration,
    maxReached: ol.mode === "limited" && ol.currentIteration > ol.maxIterations,
    shouldNotify:
      ol.mode === "infinite" &&
      ol.notifyEvery > 0 &&
      ol.currentIteration % ol.notifyEvery === 0,
    regression,
  };
}

export function recordResult(
  meta: SessionMeta,
  status: string,
  now: string,
  opts: { reason?: string; score?: number } = {},
): { meta: SessionMeta; result: Phase7Result } {
  const normalised = status.toUpperCase();
  const result: Phase7Result = {
    iteration: meta.outerLoop.currentIteration,
    status: (["PASS", "FAIL", "PARTIAL"].includes(normalised)
      ? normalised
      : "FAIL") as Phase7Result["status"],
    timestamp: now,
    reason: opts.reason ?? null,
    score: typeof opts.score === "number" && Number.isFinite(opts.score) ? opts.score : null,
  };

  meta.outerLoop.phase7Results.push(result);
  return { meta, result };
}

// ── I/O ─────────────────────────────────────────────────────────────────────

/** The loop's bookkeeping, with defaults for what the run has not recorded yet. */
function readLoop(sessionPath: string, now: string): SessionMeta {
  const raw = loadMeta(sessionPath) as Partial<SessionMeta>;
  const base = emptyMeta(sessionPath, now);
  return {
    ...base,
    ...raw,
    outerLoop: { ...base.outerLoop, ...raw.outerLoop },
  };
}

function usage(): never {
  console.log("Usage: outer-loop.ts <action> <session_path> [options]   (exit 3 = session-meta.json unusable)");
  console.log("");
  console.log("  start-iteration     begin an iteration (exit 2 = budget exhausted)");
  console.log("  record-result       record Phase 7 outcome: PASS | FAIL | PARTIAL");
  console.log("  check-can-complete  gate Phase 8 (exit 1 = blocked)");
  console.log("  get-status          print current loop state");
  process.exit(0);
}

function main(): void {
  const [action, sessionPath, ...rest] = process.argv.slice(2);
  if (!action) usage();
  if (!sessionPath) {
    console.error("session path is required");
    process.exit(1);
  }

  const now = new Date().toISOString();

  switch (action) {
    case "start-iteration": {
      const meta = readLoop(sessionPath, now);
      const current = meta.outerLoop.currentIteration;
      const last = meta.outerLoop.phase7Results.filter((r) => r.iteration === current).at(-1);
      const failed = last !== undefined && last.status !== "PASS";
      if (current >= 1 && !failed) {
        // A resumed session may call this twice; the iteration it opened is still running.
        console.log(`OUTER LOOP: iteration ${current} is already running; nothing changed.`);
        process.exit(0);
      }

      let config;
      const configPath = join(sessionPath, "iteration-config.json");
      if (existsSync(configPath)) {
        try {
          config = JSON.parse(readFileSync(configPath, "utf-8"));
        } catch {
          // Malformed config: fall back to the meta's own settings.
        }
      }
      const out = startIteration(meta, config);
      const max = out.meta.outerLoop.mode === "infinite" ? "∞" : out.meta.outerLoop.maxIterations;
      if (out.maxReached) {
        console.log(`OUTER LOOP: ${current} of ${max} iterations used.`);
        console.log("Iteration budget exhausted — ask the user how to proceed.");
        process.exit(2);
      }

      reopenPlan(sessionPath, Date.now());
      const save = (stored: Record<string, unknown>) => {
        stored.outerLoop = { ...out.meta.outerLoop, iterationStartedAt: now };
      };
      if (out.iteration === 1) updateMeta(sessionPath, save);
      else archiveIteration(sessionPath, current, save);

      console.log(`OUTER LOOP: iteration ${out.iteration}/${max}`);
      if (out.regression) {
        console.log(
          `Regression: score fell from ${out.regression.previous}% to ${out.regression.current}%.`,
        );
      }
      if (out.shouldNotify) {
        console.log(`${out.iteration} iterations completed in infinite mode.`);
        for (const r of out.meta.outerLoop.phase7Results.slice(-5)) {
          console.log(`  #${r.iteration}: ${r.score ?? "n/a"} ${r.reason ?? r.status}`);
        }
      }
      process.exit(0);
    }

    case "record-result": {
      const status = rest[0] ?? "FAIL";
      const reason = rest[1];
      const score = rest[2] !== undefined ? Number(rest[2]) : undefined;
      const { meta: next, result } = recordResult(readLoop(sessionPath, now), status, now, {
        reason,
        score,
      });
      updateMeta(sessionPath, (stored) => {
        stored.outerLoop = next.outerLoop;
      });
      console.log(
        `Phase 7 iteration ${result.iteration}: ${result.status}` +
          (result.score !== null ? ` (${result.score}%)` : ""),
      );
      console.log(
        result.status === "PASS" ? "Proceed to Phase 8." : "Loop back to Phase 3.",
      );
      process.exit(0);
    }

    case "check-can-complete": {
      loadMeta(sessionPath); // exit 3 when it is unusable
      const phase7 = readRun(sessionPath, liveProbe(sessionPath)).phases.find((p) => p.phase === "phase7");
      if (phase7?.state === "not-in-depth") {
        console.log("Phase 8 may proceed — this depth has no Phase 7.");
        process.exit(0);
      }
      if (phase7?.state === "skipped") {
        console.log(`Phase 8 may proceed — Phase 7 was skipped: ${phase7.reason}`);
        process.exit(0);
      }
      if (phase7?.state === "complete") {
        console.log("Phase 8 may proceed — Phase 7 passed.");
        process.exit(0);
      }
      console.error(`BLOCKED: ${phase7?.errors.join("; ") || "Phase 7 has not run"}.`);
      console.error("Phase 8 requires a passing Phase 7. Fix and revalidate, or, when the user accepts");
      console.error('the result, run: run-state.ts skip <run> phase7 "<reason>"');
      process.exit(1);
    }

    case "get-status": {
      const ol = readLoop(sessionPath, now).outerLoop;
      const max = ol.mode === "infinite" ? "∞" : ol.maxIterations;
      console.log(`Iteration ${ol.currentIteration}/${max} (${ol.mode})`);
      console.log(`Next phase: ${readRun(sessionPath, liveProbe(sessionPath)).next ?? "none"}`);
      if (ol.phase7Results.length === 0) console.log("No Phase 7 results yet.");
      for (const r of ol.phase7Results) {
        console.log(`  #${r.iteration}: ${r.status}${r.score !== null ? ` (${r.score}%)` : ""}`);
      }
      process.exit(0);
    }

    default:
      usage();
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (e) {
    if (!(e instanceof MetaError)) throw e;
    console.error(e.message);
    process.exit(3);
  }
}
