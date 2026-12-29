/**
 * Recover a /dev:dev run's state from disk — the only place it survives a cleared or
 * compacted context.
 *
 * WHY THE NEXT PHASE IS DERIVED FROM FILES, NOT READ FROM THE CHECKPOINT.
 *
 * `session-meta.json` carries a `checkpoint`, but until the resume protocol landed
 * nothing after Phase 0 updated it, so every run read `nextPhase: phase1` for its whole
 * life. The files a phase writes are the evidence the phase-artifact gate already
 * trusts, so the next phase is derived from them and the checkpoint is reported beside
 * it, never instead of it. Same rule and same reasoning as
 * `phase-completion-validator.ts`: a hook that trusts a config the command writes
 * reports nothing for a run that died before writing it.
 *
 * Pure over an injected `Deps` so the tests need no filesystem.
 */
import { join } from "node:path";
import {
  PHASE_ARTIFACTS,
  checkArtifacts,
  planApproval,
  type Deps,
} from "../phase-completion-validator.ts";

/** The phases each depth runs, in order. Mirrors <scope_selection> in commands/dev.md. */
export const DEPTH_PHASES: Record<string, string[]> = {
  quick: ["phase0", "phase4"],
  standard: ["phase0", "phase3", "phase4", "phase6", "phase8"],
  full: [
    "phase0",
    "phase1",
    "phase2",
    "phase3",
    "phase4",
    "phase5",
    "phase6",
    "phase7",
    "phase8",
  ],
};

/** The phases that PHASE_ARTIFACTS does not list. */
const UNGATED_PHASES: Record<string, string> = { phase0: "Session Initialization", phase2: "Research" };

const QUESTION_WAITS = "a question waits for its answer";

export interface SessionMeta {
  sessionId?: string;
  feature?: string;
  depth?: string;
  automation?: string;
  status?: string;
  /** "pending" from before the security sitting asks until it has ended. */
  securitySitting?: string;
  /** true once the user accepted the result without a passing validation. */
  validation_override?: boolean;
  outerLoop?: { currentIteration?: number; phase7Results?: { iteration?: number; status?: string }[] };
  checkpoint?: { lastCompletedPhase?: string; nextPhase?: string };
}

export type PhaseState = "complete" | "partial" | "not-started";

export interface PhaseStatus {
  phase: string;
  name: string;
  state: PhaseState;
  /** What is missing or malformed — empty when complete or not started. */
  errors: string[];
}

/** `waiting.json`: a question the run sent to its manager and has not acted on yet. */
export interface WaitingQuestion {
  /** The phase file and step that asked. */
  step: string;
  question: string;
  options: string[];
  /** The manager session. */
  to: string;
}

export interface RunState {
  sessionPath: string;
  /** Parsed session-meta.json, or null when absent or malformed. */
  meta: SessionMeta | null;
  /**
   * Phases with artifact specs, in the depth's order, and the phase whose question waits.
   * Phases 0 and 2 write nothing gated.
   */
  phases: PhaseStatus[];
  /** First phase whose artifacts are incomplete, or null when every gated phase is done. */
  nextPhase: string | null;
  /** The open question, "damaged" when its file cannot be read as one, null when none is open. */
  waiting: WaitingQuestion | "damaged" | null;
  /** The security sitting was begun and has not ended. */
  sittingPending: boolean;
  /** The second or a later iteration while no passing validation of it is on record, else null. */
  unprovenIteration: number | null;
}

export function waitingQuestion(sessionPath: string, deps: Deps): WaitingQuestion | "damaged" | null {
  const path = join(sessionPath, "waiting.json");
  if (deps.sizeOf(path) === null) return null;
  try {
    const file = JSON.parse(deps.read(path) ?? "") as Record<string, unknown> | null;
    const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
    const step = text(file?.step);
    const question = text(file?.question);
    if (step === "" || question === "") return "damaged";
    const options = Array.isArray(file?.options) ? file.options.map(text).filter((o) => o !== "") : [];
    return { step, question, options, to: text(file?.to) };
  } catch {
    return "damaged";
  }
}

/** The phase that a waiting question names, from "phase5-review.md, Step 5.8" for example. */
export function askedIn(waiting: RunState["waiting"]): string | null {
  if (waiting === null || waiting === "damaged") return null;
  const digit = /phase[\s-]*([0-8])(?!\d)/i.exec(waiting.step)?.[1];
  return digit === undefined ? null : `phase${digit}`;
}

/** The steps of phase3-planning.md that ask for the approval of the plan. */
const APPROVAL_STEPS = new Set(["3.4", "3.7b", "3.8", "3.9", "3.11"]);

function asksForApproval(step: string): boolean {
  const named = step.toLowerCase().match(/\b3\.\d+[a-z]?/g) ?? [];
  return named.length > 0 && named.every((s) => APPROVAL_STEPS.has(s));
}

/**
 * The question that is still open. A child records a reply about its plan in
 * `plan-approval.json` before it removes the question. So "approved" makes every question of
 * Phase 3 an old one, and "planning" only a question about the approval: a review that needs
 * a decision asks while the plan is still being made.
 */
function openQuestion(sessionPath: string, deps: Deps): RunState["waiting"] {
  const waiting = waitingQuestion(sessionPath, deps);
  if (waiting === null || waiting === "damaged" || askedIn(waiting) !== "phase3") return waiting;
  const plan = planApproval(sessionPath, deps);
  const isOld = plan === "approved" || (plan === "planning" && asksForApproval(waiting.step));
  return isOld ? null : waiting;
}

function unprovenIterationOf(meta: SessionMeta | null): number | null {
  const iteration = meta?.outerLoop?.currentIteration;
  if (typeof iteration !== "number" || iteration < 2 || meta?.validation_override === true) return null;
  const results = meta?.outerLoop?.phase7Results;
  const passed = Array.isArray(results) && results.some((r) => r?.iteration === iteration && r.status === "PASS");
  return passed ? null : iteration;
}

function isSittingPending(meta: SessionMeta | null): boolean {
  return meta?.securitySitting === "pending";
}

export function readSessionMeta(sessionPath: string, deps: Deps): SessionMeta | null {
  const body = deps.read(join(sessionPath, "session-meta.json"));
  if (body === null) return null;
  try {
    const parsed = JSON.parse(body) as unknown;
    if (typeof parsed !== "object" || parsed === null) return null;
    return parsed as SessionMeta;
  } catch {
    return null;
  }
}

/**
 * Newest first. The id is `dev-feature-<slug>-YYYYMMDD-HHMMSS-XXXX`, so the slug comes
 * BEFORE the date and a plain lexical sort would order by feature name. Sort on the date
 * segment; a directory without one sorts last.
 */
function startedAt(sessionPath: string): string {
  const m = /(\d{8}-\d{6})/.exec(sessionPath);
  return m ? m[1] : "00000000-000000";
}

/**
 * The only status Phase 0 writes for a live run (skills/feature-phases/phase0-init.md),
 * and the one commands/dev.md's resume locator selects on.
 */
const OPEN_STATUS = "in_progress";

/**
 * Whether a session is still open. An allowlist, not a denylist: `status` is free text the
 * model improvises ("released", "verified_uncommitted" were seen), so a list of closed
 * words fails open. A complete Phase 8 report closes the run whatever `status` says, but
 * an unanswered question or an unfinished security sitting keeps it open before all that. A
 * directory with no readable meta, or meta without a status, is still a candidate: a run
 * that died in or before Phase 0 is exactly the kind this exists to recover.
 */
function isOpen(sessionPath: string, deps: Deps): boolean {
  const meta = readSessionMeta(sessionPath, deps);
  if (openQuestion(sessionPath, deps) !== null || isSittingPending(meta)) return true;
  if (checkArtifacts(PHASE_ARTIFACTS.phase8, sessionPath, deps).length === 0) return false;
  if (meta === null || meta.status === undefined) return true;
  return meta.status === OPEN_STATUS;
}

export function inProgressSessions(deps: Deps): string[] {
  return deps
    .sessions()
    .filter((p) => isOpen(p, deps))
    .sort((a, b) => startedAt(b).localeCompare(startedAt(a)));
}

export function deriveRunState(sessionPath: string, deps: Deps): RunState {
  const meta = readSessionMeta(sessionPath, deps);
  const depth = typeof meta?.depth === "string" ? meta.depth.toLowerCase() : undefined;
  const sequence =
    depth && Object.hasOwn(DEPTH_PHASES, depth) ? DEPTH_PHASES[depth] : DEPTH_PHASES.full;

  const waiting = openQuestion(sessionPath, deps);
  const askedPhase = askedIn(waiting);
  const sittingPending = isSittingPending(meta);

  const phases: PhaseStatus[] = [];
  let nextPhase: string | null = null;

  for (const phase of sequence) {
    const spec = PHASE_ARTIFACTS[phase];
    if (!spec || spec.required.length === 0) continue;

    const present = spec.required.filter(
      (a) => deps.sizeOf(join(sessionPath, a.file)) !== null,
    ).length;
    const errors = checkArtifacts(spec, sessionPath, deps);

    // `checkArtifacts` skips a grouped artifact set nothing has touched, because a
    // Standard run legitimately never writes the plan review. At Full depth the review
    // IS Phase 3's second half (Steps 3.10-3.13), so a Full run cleared at approval —
    // architecture.md and context.json present, no review — must read as partial, not
    // done, or the resume would skip straight to Phase 4.
    if (depth === "full") {
      const grouped = spec.required.filter((a) => a.group);
      const untouched =
        grouped.length > 0 &&
        grouped.every((a) => deps.sizeOf(join(sessionPath, a.file)) === null);
      if (untouched && present > 0) {
        errors.push(`${grouped[0].group} not attempted (Full depth requires it)`);
      }
    }

    // Each of these keeps a phase open although its files may all be there, and shows that
    // it has begun although none of them may be.
    const open: string[] = [];
    if (phase === "phase3") {
      const plan = planApproval(sessionPath, deps);
      if (plan === "planning") open.push("plan not finished");
      if (plan === "pending") open.push("plan approval pending");
    }
    if (phase === "phase8" && sittingPending) open.push("security sitting pending");
    if (phase === askedPhase) open.push(QUESTION_WAITS);
    errors.push(...open);

    let state: PhaseState;
    if (present === 0 && open.length === 0) state = "not-started";
    else if (errors.length === 0) state = "complete";
    else state = "partial";

    phases.push({ phase, name: spec.name, state, errors });
    if (nextPhase === null && state !== "complete") nextPhase = phase;
  }

  // Phase 8 needs a passing validation of this iteration, so without one the files that led
  // there are of the iteration before. A sitting or a question of Phase 8 shows that it began.
  const unprovenIteration = unprovenIterationOf(meta);
  const phase8Began = sittingPending || askedPhase === "phase8";
  if (unprovenIteration !== null && !phase8Began && (nextPhase === null || nextPhase === "phase8")) {
    nextPhase = "phase3";
  }

  // The asking phase may have no files of its own, or lie outside the depth's list.
  if (askedPhase !== null) {
    if (!phases.some((p) => p.phase === askedPhase)) {
      const name = PHASE_ARTIFACTS[askedPhase]?.name ?? UNGATED_PHASES[askedPhase] ?? askedPhase;
      phases.push({ phase: askedPhase, name, state: "partial", errors: [QUESTION_WAITS] });
      phases.sort((a, b) => a.phase.localeCompare(b.phase));
    }
    if (nextPhase === null || askedPhase < nextPhase) nextPhase = askedPhase;
  }
  if (sittingPending && nextPhase === null) nextPhase = "phase8";

  return { sessionPath, meta, phases, nextPhase, waiting, sittingPending, unprovenIteration };
}
