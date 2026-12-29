#!/usr/bin/env bun
/**
 * PreToolUse:TaskUpdate — refuse to mark a `/dev:dev` phase complete when its
 * artifacts do not exist, and refuse to start a phase whose prerequisites are
 * unmet.
 *
 * Replaces scripts/phase-completion-validator.js, which never ran: it read
 * `process.env.CLAUDE_TOOL_INPUT`, a variable Claude Code does not set, so it
 * always took the "no input" branch and exited 0. It also used `exit 1` to
 * block, which is a hook *error* — logged, tool proceeds. Both are fixed here.
 *
 * Protocol: JSON payload on stdin. Exit 0 allows, exit 2 blocks with the reason
 * on stdout. Any failure inside this hook allows — a broken validator must never
 * be able to wedge the user.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readHookInput, allow, deny } from "./lib/hook-io.ts";

// ── Phase model ─────────────────────────────────────────────────────────────

interface Artifact {
  file: string;
  minSize: number;
  patterns?: RegExp[];
  /**
   * Artifacts only a deeper run produces, checked as a set.
   *
   * A grouped artifact is required only when at least one member of its group
   * is already on disk. That distinguishes the two cases this hook previously
   * conflated:
   *
   *  - **Ran at a shallower depth.** `/dev:dev` Standard is specified as
   *    single-model — "no multi-model vote" — so it never writes
   *    `reviews/plan-review/*`. No member exists, so the group is not required.
   *  - **Started the deeper work and abandoned it.** One review file exists and
   *    its sibling does not, so the group IS required and the gap is reported.
   *
   * Deliberately derived from the files rather than from a stored depth: the
   * session config is written by the command, and a hook that trusts it reports
   * nothing at all for a run that died before writing it. The files are the
   * evidence either way.
   */
  group?: string;
}

interface PhaseSpec {
  name: string;
  required: Artifact[];
  evidence?: EvidenceCheck;
}

/** Named evidence checks — things a file's existence alone cannot prove. */
type EvidenceCheck =
  | "implementationProducedChanges"
  | "reviewReachedVerdict"
  | "testsWereWritten"
  | "validationReported";

export const PHASE_ARTIFACTS: Record<string, PhaseSpec> = {
  phase1: {
    name: "Requirements + Validation Setup",
    required: [
      { file: "requirements.md", minSize: 100 },
      { file: "validation-criteria.md", minSize: 50 },
      { file: "iteration-config.json", minSize: 50 },
    ],
  },
  phase3: {
    name: "Multi-Model Planning",
    required: [
      // Written in the same step as architecture.md, and until now checked by nothing at
      // all: `context.json` was read by no code in the repo and named in no phase spec,
      // so a Phase 3 that produced no context — or produced `{}` — cleared this gate and
      // failed in Phase 4, where the missing loadout looks like an agent problem. Its
      // SHAPE is gated separately by `bun scripts/check-context-schema.ts`; minSize only
      // answers "did this phase produce anything", which is the question a completion
      // gate can ask from disk.
      { file: "context.json", minSize: 200 },
      { file: "architecture.md", minSize: 500 },
      // Full depth only — see `Artifact.group`. Standard is specified as
      // single-model planning, so it writes `architecture.md` and neither of
      // these, and demanding them made every Standard run look abandoned.
      {
        file: "reviews/plan-review/consolidated.md",
        minSize: 200,
        patterns: [/model|review|analysis|issue|concern|verdict/i],
        group: "plan-review",
      },
      {
        file: "reviews/plan-review/claude-internal.md",
        minSize: 100,
        patterns: [/review|analysis|issue|concern|recommendation/i],
        group: "plan-review",
      },
    ],
  },
  phase4: {
    name: "Implementation",
    required: [
      // No prose pattern. This used to require one of
      // `Phase|Step|Started|Completed|Created|Modified`, which scored a real
      // 15KB log — measured baseline, per-item changes, pasted command output,
      // disclosed deviations — at ZERO because it was organised by item number
      // and said "Landed in its stated order" instead. A shorter, emptier log
      // containing the word "Step" passed. The check rewarded expected words
      // over expected substance, which is the opposite of a completion gate's
      // job. `minSize` plus the `implementationProducedChanges` evidence check
      // below already answer "did this phase do anything", and they answer it
      // from the working tree rather than from vocabulary.
      { file: "implementation-log.md", minSize: 100 },
    ],
    evidence: "implementationProducedChanges",
  },
  phase5: {
    name: "Code Review",
    required: [
      { file: "reviews/code-review/consolidated.md", minSize: 200 },
      // Phase 5 writes this in step 5.5 exactly as phase 3 does, but only phase 3
      // required it — so a reviewer that produced nothing cleared the gate on the
      // consolidation alone, and the consolidation is written by a different agent
      // that cannot tell an absent review from an empty one.
      {
        file: "reviews/code-review/claude-internal.md",
        minSize: 100,
        patterns: [/review|analysis|issue|concern|recommendation/i],
      },
      // The capture the review was run over. Without it a PASS written over a
      // 0-byte capture satisfied this gate — the "reviewed nothing" case, and
      // three different capture designs each produced exactly that file.
      // Constraint: the verdict words and consolidated.md's path are
      // string-matched elsewhere and are NOT changed here; this is additive.
      // Advisory only: the Stop hook that consumes this REPORTS the empty diff, once per session.
      { file: "code-changes.diff", minSize: 1 },
    ],
    evidence: "reviewReachedVerdict",
  },
  phase6: {
    name: "Unit Testing",
    required: [{ file: "tests/test-plan.md", minSize: 50 }],
    evidence: "testsWereWritten",
  },
  phase7: {
    name: "Real Validation",
    required: [
      {
        file: "validation/result.md",
        minSize: 100,
        patterns: [/status.*:.*PASS|status.*:.*FAIL/i],
      },
    ],
    evidence: "validationReported",
  },
  phase8: {
    name: "Completion",
    required: [{ file: "report.md", minSize: 500 }],
  },
};

/** A phase may not start until these predecessors have verified artifacts. */
export const PHASE_DEPENDENCIES: Record<string, string[]> = {
  phase4: ["phase3"],
  phase5: ["phase4"],
  phase6: ["phase4"],
  phase7: ["phase6"],
};

const PHASE_PATTERNS: Array<{ pattern: RegExp; phase: string }> = [
  { pattern: /phase\s*0/i, phase: "phase0" },
  { pattern: /phase\s*1|requirements|validation setup/i, phase: "phase1" },
  { pattern: /phase\s*2|research/i, phase: "phase2" },
  { pattern: /phase\s*3|planning|architecture/i, phase: "phase3" },
  { pattern: /phase\s*4|implementation/i, phase: "phase4" },
  { pattern: /phase\s*5|code review/i, phase: "phase5" },
  { pattern: /phase\s*6|testing|unit test/i, phase: "phase6" },
  { pattern: /phase\s*7|validation|real validation/i, phase: "phase7" },
  { pattern: /phase\s*8|completion|report/i, phase: "phase8" },
];

export function detectPhase(subject: string | undefined): string | null {
  if (!subject) return null;
  for (const { pattern, phase } of PHASE_PATTERNS) {
    if (pattern.test(subject)) return phase;
  }
  return null;
}

// ── Injected environment (so tests need no filesystem or git) ───────────────

export interface Deps {
  /** Byte size of a file, or null when absent. */
  sizeOf: (path: string) => number | null;
  /** File contents, or null when unreadable. */
  read: (path: string) => string | null;
  /**
   * Candidate feature-session directories. The caller decides how to find
   * these; `resolveSession` below refuses to guess between several.
   */
  sessions: () => string[];
  /** Paths git reports as added/modified/untracked in the working tree. */
  dirtyPaths: () => string[];
}

/**
 * Pick the session this task belongs to.
 *
 * The original picked whichever directory had the newest mtime, which silently
 * validated the wrong session whenever two features were open. There is no
 * field on a TaskUpdate payload identifying the session, so: honour an explicit
 * override, accept a single unambiguous candidate, and otherwise decline to
 * choose (returning null, which allows the update).
 */
export function resolveSession(
  sessions: string[],
  override?: string,
): { path: string } | { ambiguous: true } | null {
  if (override) return { path: override };
  if (sessions.length === 1) return { path: sessions[0] };
  if (sessions.length > 1) return { ambiguous: true };
  return null;
}

// ── Evidence checks ─────────────────────────────────────────────────────────

const TEST_FILE = /(^|\/)[^/]*([._-](test|spec)\.[a-z]+|_test\.[a-z]+)$/i;

function runEvidence(
  check: EvidenceCheck,
  sessionPath: string,
  deps: Deps,
): string | null {
  switch (check) {
    case "implementationProducedChanges": {
      // Existence of a log proves nothing; implementation must touch the tree.
      const dirty = deps.dirtyPaths();
      if (dirty.length === 0) {
        return "no working-tree changes — implementation must produce code changes";
      }
      return null;
    }

    case "reviewReachedVerdict": {
      // The original passed on any heading containing the word "verdict".
      // Require the verdict itself.
      const body = deps.read(join(sessionPath, "reviews/code-review/consolidated.md"));
      if (body === null) return "consolidated code review is unreadable";
      if (!/\b(PASS|FAIL|CONDITIONAL)\b/.test(body)) {
        return "code review states no verdict — expected PASS, FAIL or CONDITIONAL";
      }
      return null;
    }

    case "testsWereWritten": {
      // The original ran `find` across the whole repo, so any pre-existing test
      // file anywhere satisfied it. Require tests among the changes this work
      // actually produced.
      const touchedTests = deps.dirtyPaths().filter((p) => TEST_FILE.test(p));
      if (touchedTests.length === 0) {
        return "no test files added or modified in the working tree";
      }
      return null;
    }

    case "validationReported": {
      const body = deps.read(join(sessionPath, "validation/result.md"));
      if (body === null) return "validation result is unreadable";
      if (!/status\s*:?\s*\**\s*(PASS|FAIL)/i.test(body)) {
        return "validation result records no PASS/FAIL status";
      }
      return null;
    }
  }
}

// ── Core decision ───────────────────────────────────────────────────────────

/** Groups with at least one member on disk — those the run actually attempted. */
function attemptedGroups(
  spec: PhaseSpec,
  sessionPath: string,
  deps: Deps,
): Set<string> {
  const attempted = new Set<string>();
  for (const artifact of spec.required) {
    if (!artifact.group) continue;
    if (deps.sizeOf(join(sessionPath, artifact.file)) !== null) {
      attempted.add(artifact.group);
    }
  }
  return attempted;
}

/** Exported for lib/dev-session-state.ts, which derives the resume point from the same evidence. */
export function checkArtifacts(
  spec: PhaseSpec,
  sessionPath: string,
  deps: Deps,
): string[] {
  const errors: string[] = [];
  const attempted = attemptedGroups(spec, sessionPath, deps);
  for (const artifact of spec.required) {
    // A group nothing touched belongs to a depth this run did not execute.
    if (artifact.group && !attempted.has(artifact.group)) continue;
    const full = join(sessionPath, artifact.file);
    const size = deps.sizeOf(full);
    if (size === null) {
      errors.push(`missing ${artifact.file}`);
      continue;
    }
    if (size < artifact.minSize) {
      errors.push(
        `${artifact.file} is ${size} bytes, expected at least ${artifact.minSize}`,
      );
      continue;
    }
    if (artifact.patterns) {
      const body = deps.read(full) ?? "";
      for (const pattern of artifact.patterns) {
        if (!pattern.test(body)) {
          errors.push(`${artifact.file} does not look complete (no ${pattern})`);
        }
      }
    }
  }
  return errors;
}

/**
 * planning: this iteration's plan is not finished, and a plan on disk may be an older one.
 * pending: plan and review are done, and the request for approval was sent.
 */
export type PlanState = "planning" | "pending" | "approved";

/**
 * What `plan-approval.json` says about the plan: `{"schema":1,"state":<PlanState>,"at":<ms>}`.
 * A child session writes it, because its plan waits for another session's answer. Null:
 * there is no such file. A damaged one reads as "planning", so it neither starts the
 * implementation of a plan that nobody approved nor sends an old plan for approval.
 */
export function planApproval(sessionPath: string, deps: Deps): PlanState | null {
  const path = join(sessionPath, "plan-approval.json");
  if (deps.sizeOf(path) === null) return null;
  try {
    const file = JSON.parse(deps.read(path) ?? "") as { schema?: unknown; state?: unknown } | null;
    const known = file?.schema === 1 && (file.state === "pending" || file.state === "approved");
    return known ? (file.state as PlanState) : "planning";
  } catch {
    return "planning";
  }
}

/**
 * Pure decision function — returns the block message, or null to allow.
 *
 * Every uncertain path returns null. This hook exists to catch a phase marked
 * done with nothing behind it, not to police ambiguity.
 */
export function evaluate(
  input: { subject?: string; status?: string },
  deps: Deps,
  sessionOverride?: string,
): string | null {
  const phase = detectPhase(input.subject);
  if (!phase) return null; // not a phase task

  const resolved = resolveSession(deps.sessions(), sessionOverride);
  if (resolved === null) return null; // no session → nothing to verify against
  if ("ambiguous" in resolved) return null; // several open → refuse to guess

  const sessionPath = resolved.path;

  if (input.status === "in_progress") {
    const predecessors = PHASE_DEPENDENCIES[phase];
    if (!predecessors) return null;
    const unmet: string[] = [];
    for (const pred of predecessors) {
      const spec = PHASE_ARTIFACTS[pred];
      if (!spec) continue;
      if (checkArtifacts(spec, sessionPath, deps).length > 0) {
        unmet.push(`${pred} (${spec.name})`);
      }
    }
    if (unmet.length === 0) return null;
    return [
      `BLOCKED: cannot start ${PHASE_ARTIFACTS[phase]?.name ?? phase} yet.`,
      `Incomplete prerequisite: ${unmet.join(", ")}.`,
      `Session: ${sessionPath}`,
    ].join("\n");
  }

  if (input.status !== "completed") return null;

  const spec = PHASE_ARTIFACTS[phase];
  if (!spec) return null; // phase has no artifacts to check (phase0, phase2)

  const errors = checkArtifacts(spec, sessionPath, deps);
  if (spec.evidence) {
    const evidenceError = runEvidence(spec.evidence, sessionPath, deps);
    if (evidenceError) errors.push(evidenceError);
  }
  if (errors.length === 0) return null;

  return [
    `BLOCKED: cannot complete ${spec.name}.`,
    ...errors.map((e) => `  - ${e}`),
    `Session: ${sessionPath}`,
  ].join("\n");
}

/**
 * Stop-event decision: is any phase HALF DONE?
 *
 * WHY THIS EXISTS ALONGSIDE `evaluate`.
 *
 * `evaluate` runs on `PreToolUse:TaskUpdate` and refuses to let a phase be marked
 * complete without its artifacts. That trigger is dead. `TaskCreate/Update/List/Get` and
 * `TodoWrite` were removed from Opus 4.8, Sonnet 5, Fable 5, Mythos 5 and newer in Claude
 * Code 2.1.233, so the tool is never called and the hook never fires. Measured with a
 * control rather than read from the changelog:
 *
 *   --model claude-sonnet-5   -> TaskCreate available? no
 *   --model claude-sonnet-4-6 -> TaskCreate available? yes
 *
 * The gate was therefore inert on every model this repo actually runs, while the command
 * text still promised it was enforced.
 *
 * WHAT REPLACED IT. `Stop` still fires, so the check moved there — but a Stop hook cannot
 * see "the agent is marking phase 3 complete", because no such event exists any more. It
 * can only see the artifacts on disk. So the question changes shape:
 *
 *   evaluate      "you are claiming this phase is done — is it?"
 *   evaluateStop  "you are ending the turn — is any phase half done?"
 *
 * A PARTIAL phase is the signal. A phase with none of its artifacts was never started; a
 * phase with all of them finished. One with SOME is a phase that was begun and abandoned,
 * which is exactly the shape of the failure this file was written to catch.
 *
 * Every uncertain path still returns null. This blocks a turn, which is disruptive, so it
 * fires only when the evidence is unambiguous.
 */
export function evaluateStop(deps: Deps, sessionOverride?: string): string | null {
  const resolved = resolveSession(deps.sessions(), sessionOverride);
  if (resolved === null) return null; // no session -> not a /dev:dev run
  if ("ambiguous" in resolved) return null; // several open -> refuse to guess

  const sessionPath = resolved.path;

  // The advisory tells the reader to write `skip-reason.md`. Until this check
  // existed it did not read it, so the escape hatch it recommended did nothing
  // and the same advisory reappeared on the next turn — an unsilenceable
  // warning, which trains people to ignore the ones that matter. A `Stop` hook
  // repeats every turn, so an acknowledgement it cannot honour is worse than no
  // advice at all.
  //
  // Any non-trivial content counts as the acknowledgement. This is a note to
  // the next human, not a form to validate: policing its wording would recreate
  // the same defect one level up.
  const skipReason = deps.sizeOf(join(sessionPath, "skip-reason.md"));
  if (skipReason !== null && skipReason >= 50) return null;

  const partial: string[] = [];

  for (const [phase, spec] of Object.entries(PHASE_ARTIFACTS)) {
    if (spec.required.length === 0) continue;
    // A plan that waits for its approval is waiting, not abandoned.
    if (phase === "phase3" && planApproval(sessionPath, deps) === "pending") continue;

    // Presence is counted from the FILES, never from the error list. One artifact can
    // produce several errors — missing, too small, and a content pattern that did not
    // match are separate strings — so `errors.length` does not correspond to artifacts
    // and cannot stand in for "how many are there". The first version of this loop
    // compared `errors.length === spec.required.length` to mean "none present", and a
    // unit test caught it scoring a COMPLETE phase as abandoned: every file existed, two
    // content patterns failed, and the arithmetic happened to line up.
    const present = spec.required.filter(
      (a) => deps.sizeOf(join(sessionPath, a.file)) !== null,
    ).length;
    if (present === 0) continue; // never started

    const errors = checkArtifacts(spec, sessionPath, deps);
    if (errors.length === 0) continue; // finished

    partial.push(`  - ${spec.name} (${phase}): ${errors.join("; ")}`);
  }

  if (partial.length === 0) return null;

  return [
    `INCOMPLETE PHASE: a /dev:dev phase was started and left without its artifacts.`,
    ...partial,
    `Session: ${sessionPath}`,
    `Finish the artifacts, or write a skip-reason.md saying why the phase was abandoned.`,
    `(Advisory: shown once per session until the incomplete phases change. If the phase is still in progress, ignore it and end your turn.)`,
  ].join("\n");
}

/** Per-session memory of the last emitted Stop advisory. Injected so tests need no disk. */
export interface EmissionStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/**
 * Decide whether a Stop advisory is actually emitted. Returns the text, or null for silence.
 *
 * On Claude Code 2.1.285 a Stop hook's `additionalContext` continues the turn, and the
 * artifacts this hook judges do not change while the model replies, so an unconditional
 * emission re-fires on every continuation. Two guards bound it:
 *
 *  - `stopHookActive` — Claude Code is already continuing because of a Stop hook. Never
 *    emit then; that alone caps the advisory at one continuation per turn.
 *  - one emission per distinct message per session — a hash of the last message is kept
 *    under the session id, so an unchanged set of incomplete phases stays silent and a
 *    changed set speaks again.
 */
export function stopEmission(
  message: string | null,
  ctx: { stopHookActive: boolean; sessionId?: string },
  store: EmissionStore,
): string | null {
  if (message === null) return null;
  if (ctx.stopHookActive) return null;
  if (!ctx.sessionId) return message;

  const hash = createHash("sha256").update(message).digest("hex");
  if (store.get(ctx.sessionId) === hash) return null;
  store.set(ctx.sessionId, hash);
  return message;
}

// ── Entry point ─────────────────────────────────────────────────────────────

function liveDeps(cwd: string): Deps {
  return {
    sizeOf: (p) => {
      try {
        return statSync(p).size;
      } catch {
        return null;
      }
    },
    read: (p) => {
      try {
        return readFileSync(p, "utf-8");
      } catch {
        return null;
      }
    },
    sessions: () => {
      const dir = join(cwd, "ai-docs/sessions");
      if (!existsSync(dir)) return [];
      try {
        return readdirSync(dir)
          .filter((d) => d.startsWith("dev-feature-"))
          .map((d) => join(dir, d));
      } catch {
        return [];
      }
    },
    dirtyPaths: () => {
      const r = spawnSync("git", ["status", "--porcelain"], {
        cwd,
        encoding: "utf-8",
        timeout: 5000,
      });
      if (r.status !== 0 || !r.stdout) return [];
      return r.stdout
        .split("\n")
        .map((line) => line.slice(3).trim())
        .filter(Boolean);
    },
  };
}

/** One file per session id under the OS temp dir. Every fs failure degrades to "not seen". */
function liveEmissionStore(): EmissionStore {
  const dir = join(tmpdir(), "magus-dev-phase-gate");
  const fileFor = (key: string) => join(dir, key.replace(/[^A-Za-z0-9_-]/g, "_"));
  return {
    get: (key) => {
      try {
        return readFileSync(fileFor(key), "utf-8").trim() || null;
      } catch {
        return null;
      }
    },
    set: (key, value) => {
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(fileFor(key), value);
      } catch {
        // unwritable temp dir → the stop_hook_active guard still bounds the loop
      }
    },
  };
}

function main(): void {
  const input = readHookInput();
  if (!input) allow(); // no or unparseable payload → allow

  const cwd = input.cwd ?? process.cwd();

  // `--stop` is the live path.
  //
  // ADVISORY, NOT BLOCKING — and that is a correction, not a preference.
  //
  // The first version called `deny()`, which is the PreToolUse convention: write the
  // reason to stdout and exit 2. Run live, it produced this on EVERY turn of a healthy
  // /dev:dev run:
  //
  //   ⎿ Stop hook error: [bun .../phase-completion-validator.ts --stop]: No stderr output
  //
  // Two distinct faults, and the second is the one that matters.
  //
  // 1. Wrong stream. A Stop hook's exit-2 reason is read from STDERR, not stdout, so the
  //    message vanished and Claude Code reported an empty hook error.
  //
  // 2. Wrong trigger. `Stop` fires at the end of EVERY assistant turn, including while
  //    work is still in progress — the observed run fired it five times while the agent
  //    was legitimately waiting on a subagent. Mid-run, a phase in progress is PARTIAL by
  //    definition, so "some artifacts but not all" cannot distinguish "being worked on"
  //    from "abandoned". The information simply is not present at Stop time.
  //
  // That is the same class of error this hook was rewritten to fix. The old
  // PreToolUse:TaskUpdate trigger could never fire; this one fired constantly and wrongly.
  // A gate is only as good as the moment it is attached to.
  //
  // So it now REPORTS instead of blocking: the model sees the incomplete phase and can
  // act, and a long-running turn is never interrupted. Enforcement was traded for
  // correctness deliberately — a blocking gate that fires on healthy runs gets disabled by
  // whoever hits it first, which is worse than an advisory one that is right.
  //
  // "Advisory" turned out to block anyway. Measured on Claude Code 2.1.285: a Stop hook's
  // additionalContext re-prompts the model, so the turn continues, Stop fires again over
  // the same unchanged files, and emitting on every Stop looped until the cap — "A hook
  // blocked the turn from ending 9 consecutive times" — on 397 of 426 turn-ends in one
  // transcript. `stopEmission` now stays silent while `stop_hook_active` is set and emits
  // a given message once per session.
  if (process.argv.includes("--stop")) {
    let stopMessage: string | null = null;
    try {
      stopMessage = stopEmission(
        evaluateStop(liveDeps(cwd), process.env.CLAUDE_SESSION_PATH),
        {
          stopHookActive: input.raw.stop_hook_active === true,
          sessionId: input.sessionId,
        },
        liveEmissionStore(),
      );
    } catch {
      process.exit(0); // any internal error → stay silent
    }
    if (stopMessage) {
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "Stop",
            additionalContext: stopMessage,
          },
        }),
      );
    }
    process.exit(0);
  }

  const subject = input.toolInput.subject;
  const status = input.toolInput.status;

  let message: string | null = null;
  try {
    message = evaluate(
      {
        subject: typeof subject === "string" ? subject : undefined,
        status: typeof status === "string" ? status : undefined,
      },
      liveDeps(cwd),
      process.env.CLAUDE_SESSION_PATH,
    );
  } catch {
    allow(); // any internal error → allow
  }

  if (message) deny(message);
  allow();
}

// Run only when executed directly, so the test file can import the pure parts.
if (import.meta.main) main();
