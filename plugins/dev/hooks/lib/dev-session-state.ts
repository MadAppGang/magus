/**
 * The state of a /dev:dev run, read from its session directory. This is the only reader of
 * session-meta.json, waiting.json and plan-approval.json: the hooks, /dev:status,
 * outer-loop.ts and run-state.ts all go through it.
 *
 * The next phase is derived from the files the phases write, because a run that died never
 * recorded where it stopped.
 *
 * Reading goes through an injected Probe, so the rules can be tested without a filesystem.
 */
import { Database, SQLiteError } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { isPidAlive } from "../../scripts/status/sessions.ts";

const META_FILE = "session-meta.json";
const LOCK_FILE = ".owner.db";
const LOCK_WAIT_MS = 2_000;
/** How long ps may take: a hook holds up the session, a claim has to be right. */
const START_WAIT_MS = 2_000;
export const CLAIM_START_WAIT_MS = 10_000;
const HOUR_MS = 60 * 60 * 1000;

/** How long a run nobody owns stays worth offering, and how long a start record counts. */
export const RECENT_MS = 6 * HOUR_MS;

// ── Shapes ──────────────────────────────────────────────────────────────────

export type PhaseId =
  | "phase0"
  | "phase1"
  | "phase2"
  | "phase3"
  | "phase4"
  | "phase5"
  | "phase6"
  | "phase7"
  | "phase8";
export type PhaseState = "complete" | "partial" | "not-started" | "skipped" | "not-in-depth";
export type Verdict = "PASS" | "CONDITIONAL" | "FAIL";
export type Depth = "quick" | "standard" | "full";
export type Meta = Record<string, unknown>;

export interface Owner {
  sessionId: string;
  pid: number | null;
  startedAt: string | null;
}

export interface PhaseStatus {
  phase: PhaseId;
  name: string;
  state: PhaseState;
  /** Why the phase was skipped. */
  reason: string | null;
  /** What keeps a partial phase from being complete. */
  errors: string[];
  /** Set while the phase stands still for another session's answer. */
  waits?: true;
  /** Set when something is open in the phase that a recorded skip does not close. */
  noSkip?: true;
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

/**
 * planning: this iteration's plan is not finished, and a plan on disk may be an older one.
 * pending: plan and review are done, and the request for approval was sent.
 */
export type PlanState = "planning" | "pending" | "approved";

export interface Run {
  path: string;
  id: string;
  meta: "ok" | "missing" | "malformed";
  status: string | null;
  feature: string | null;
  /** null reads as full. */
  depth: Depth | null;
  automation: string | null;
  repoPath: string | null;
  baselineCommit: string | null;
  createdAt: number;
  /** The newest file under path, so a long phase keeps its run fresh. */
  lastChange: number;
  phases: PhaseStatus[];
  current: PhaseId | null;
  next: PhaseId | null;
  verdicts: {
    plan: Verdict | null;
    planAccepted: boolean;
    code: Verdict | null;
    codePass: number;
    codeAccepted: boolean;
    tests: "PASS" | "FAIL" | null;
    validation: "PASS" | "FAIL" | "PARTIAL" | null;
  };
  loops: { outer: number; outerLimit: number | "infinite" };
  /** The open question, "damaged" when its file cannot be read as one, null when none is open. */
  waiting: WaitingQuestion | "damaged" | null;
  /** The security sitting was begun and has not ended. Where a depth has no phase8, no phase shows it. */
  sittingPending: boolean;
  finished: boolean;
  owner: Owner | null;
}

export interface Caller {
  sessionId: string;
  pid: number | null;
  startedAt: string | null;
  /** startedAt is null only because it could not be read in time. */
  startLate?: boolean;
  claudishChild: boolean;
}

export interface Probe {
  runs(): string[];
  /** Every file under path; file is relative to it. */
  files(path: string): { file: string; size: number; mtime: number }[];
  read(path: string): string | null;
  /**
   * null: the process runs and its start is unreadable. "late": it runs and its start could
   * not be read in time, so asking again may give it.
   */
  processStart(pid: number): string | null | "gone" | "late";
  now(): number;
}

export interface Artifact {
  file: string;
  minSize: number;
  patterns?: RegExp[];
  /** Written before its phase begins, so on its own it does not start the phase. */
  early?: true;
  /** Required at full depth only. */
  fullOnly?: true;
}

export interface PhaseSpec {
  name: string;
  required: Artifact[];
}

// ── The phases ──────────────────────────────────────────────────────────────

const ARCHITECTURE = "architecture.md";
const PLAN_REVIEW = "reviews/plan-review/consolidated.md";
const CODE_REVIEW = "reviews/code-review/consolidated.md";
const TEST_RESULTS = "tests/test-results.md";
const VALIDATION = "validation/result.md";
const WAITING = "waiting.json";
const PLAN_APPROVAL = "plan-approval.json";
const GATES_LOG = "gates.log";
const REVIEW_WORDS = /review|analysis|issue|concern|recommendation/i;

export const PHASE_ARTIFACTS: Record<PhaseId, PhaseSpec> = {
  phase0: { name: "Session Initialization", required: [] },
  phase1: {
    name: "Requirements + Validation Setup",
    required: [
      { file: "requirements.md", minSize: 100 },
      { file: "validation-criteria.md", minSize: 50 },
      // Phase 0 writes it when the request names the reviewers.
      { file: "iteration-config.json", minSize: 1, early: true },
    ],
  },
  phase2: { name: "Research", required: [{ file: "research.md", minSize: 1 }] },
  phase3: {
    name: "Multi-Model Planning",
    required: [
      // The size only answers "was a context produced"; its shape is checked by
      // scripts/check-context-schema.ts.
      { file: "context.json", minSize: 200, early: true },
      { file: ARCHITECTURE, minSize: 500 },
      { file: PLAN_REVIEW, minSize: 200, fullOnly: true },
      {
        file: "reviews/plan-review/claude-internal.md",
        minSize: 100,
        patterns: [REVIEW_WORDS],
        fullOnly: true,
      },
    ],
  },
  phase4: {
    name: "Implementation",
    // No content pattern: a full log organised by item number would fail one, and a thin
    // log containing the expected word would pass it.
    required: [{ file: "implementation-log.md", minSize: 100 }],
  },
  phase5: {
    name: "Code Review",
    required: [
      { file: CODE_REVIEW, minSize: 200 },
      // The consolidation cannot tell an absent internal review from an empty one.
      { file: "reviews/code-review/claude-internal.md", minSize: 100, patterns: [REVIEW_WORDS] },
      // A PASS over an empty capture is a review of nothing.
      { file: "code-changes.diff", minSize: 1 },
    ],
  },
  phase6: {
    name: "Unit Testing",
    required: [
      { file: "tests/test-plan.md", minSize: 50 },
      { file: TEST_RESULTS, minSize: 1 },
    ],
  },
  phase7: { name: "Real Validation", required: [{ file: VALIDATION, minSize: 100 }] },
  phase8: { name: "Completion", required: [{ file: "report.md", minSize: 500 }] },
};

export const PHASE_IDS = Object.keys(PHASE_ARTIFACTS) as PhaseId[];

/** The phases each depth runs, in order. */
export const DEPTH_PHASES: Record<Depth, PhaseId[]> = {
  quick: ["phase0", "phase4", "phase5"],
  standard: ["phase0", "phase3", "phase4", "phase5", "phase6", "phase8"],
  full: PHASE_IDS,
};

// ── session-meta.json ───────────────────────────────────────────────────────

/** session-meta.json is missing or damaged. The message names the file. */
export class MetaError extends Error {}

const isObject = (value: unknown): value is Meta =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

function parseObject(body: string | null): Meta | null {
  if (body === null) return null;
  try {
    const parsed: unknown = JSON.parse(body);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The raw metadata of a run. Throws MetaError when the file is missing or malformed. */
export function loadMeta(path: string): Meta {
  const file = join(path, META_FILE);
  if (!existsSync(file)) throw new MetaError(`${file} is missing`);
  const meta = parseObject(readText(file));
  if (meta === null) throw new MetaError(`${file} is not a JSON object`);
  return meta;
}

/** Change session-meta.json in one atomic step. Keys the change does not touch survive. */
export function updateMeta(path: string, change: (meta: Meta) => void): void {
  const meta = loadMeta(path);
  change(meta);
  const file = join(path, META_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(meta, null, 2)}\n`);
  renameSync(tmp, file);
}

// ── Reading a run ───────────────────────────────────────────────────────────

/** The last line holding nothing but a verdict. */
function reviewVerdict(body: string | null): Verdict | null {
  const lines = [...(body ?? "").matchAll(/^[ \t]*VERDICT:[ \t]*(PASS|CONDITIONAL|FAIL)[ \t]*\r?$/gm)];
  return (lines.at(-1)?.[1] as Verdict | undefined) ?? null;
}

/** The status in the last non-empty line. Anywhere else such a line is a test's own output. */
function testStatus(body: string | null): "PASS" | "FAIL" | null {
  const last = (body ?? "").trimEnd().split("\n").at(-1) ?? "";
  const m = /^[ \t]*Status:[ \t]*(PASS|FAIL)$/.exec(last);
  return (m?.[1] as "PASS" | "FAIL" | undefined) ?? null;
}

const sha256 = (body: string): string => createHash("sha256").update(body).digest("hex");

/** The word after Status, bold or not. "PASS / FAIL" is an unfilled template, not a result. */
function validationResult(body: string | null): "PASS" | "FAIL" | "PARTIAL" | null {
  const m = /^[ \t]*(?:[-*][ \t]+)?\**status\**[ \t]*:[ \t*]*(PASS|FAIL|PARTIAL)\b(?!\**[ \t]*[/|])/im.exec(body ?? "");
  return (m?.[1]?.toUpperCase() as "PASS" | "FAIL" | "PARTIAL" | undefined) ?? null;
}

/** What the text of `waiting.json` asks. */
export function waitingQuestion(body: string | null): WaitingQuestion | "damaged" {
  const file = parseObject(body) ?? {};
  const trimmed = (value: unknown): string => (text(value) ?? "").trim();
  const step = trimmed(file.step);
  const question = trimmed(file.question);
  if (step === "" || question === "") return "damaged";
  const options = Array.isArray(file.options) ? file.options.map(trimmed).filter((o) => o !== "") : [];
  return { step, question, options, to: trimmed(file.to) };
}

/** The phase that a waiting question names, from "phase5-review.md, Step 5.4" for example. */
export function askedIn(waiting: Run["waiting"]): PhaseId | null {
  if (waiting === null || waiting === "damaged") return null;
  const digit = /phase[\s-]*([0-8])(?!\d)/i.exec(waiting.step)?.[1];
  return digit === undefined ? null : (`phase${digit}` as PhaseId);
}

/**
 * What the text of `plan-approval.json` says: `{"schema":1,"state":<PlanState>,"at":<ms>}`.
 * A child session writes the file, because its plan waits for another session's answer. A
 * damaged one reads as "planning", so it neither starts the implementation of a plan that
 * nobody approved nor sends an old plan for approval.
 */
export function planApproval(body: string | null): PlanState {
  const file = parseObject(body);
  const known = file?.schema === 1 && (file.state === "pending" || file.state === "approved");
  return known ? (file.state as PlanState) : "planning";
}

/** The steps of phase3-planning.md that ask for the approval of the plan. */
const APPROVAL_STEPS = new Set(["3.4", "3.7b", "3.8", "3.9", "3.11"]);

function asksForApproval(step: string): boolean {
  const named = step.toLowerCase().match(/\b3\.\d+[a-z]?/g) ?? [];
  return named.length > 0 && named.every((s) => APPROVAL_STEPS.has(s));
}

/**
 * Whether the plan's state already answers a question. A child records a reply about its plan
 * in `plan-approval.json` before it removes the question. So "approved" makes every question
 * of Phase 3 an old one, and "planning" only a question about the approval: a review that
 * needs a decision asks while the plan is still being made.
 */
function isAnswered(waiting: Run["waiting"], plan: PlanState | null): boolean {
  if (waiting === null || waiting === "damaged" || askedIn(waiting) !== "phase3") return false;
  return plan === "approved" || (plan === "planning" && asksForApproval(waiting.step));
}

/** The phases with a gate whose reviewers can leave a single finding behind. */
const FINDING_GATE: Partial<Record<PhaseId, string>> = { phase3: "plan-review", phase5: "code-review" };

/**
 * Whether `gates.log` leaves a finding of this gate open, read from top to bottom. A closing
 * line closes the longest open finding that it quotes. One that quotes only closed findings, or
 * that a resumed run wrote again, closes nothing, but one with the finding in other words closes
 * the oldest, so that no run stays open for ever.
 */
function hasOpenFinding(log: string | null, gate: string): boolean {
  const opening = `single finding open: ${gate} — `;
  const closing = `single finding: ${gate} — `;
  const open: string[] = []; // oldest first; the same finding can stand here twice
  const known = new Set<string>();
  const closings = new Set<string>();

  for (const line of (log ?? "").split("\n")) {
    if (line.startsWith(opening)) {
      const finding = line.slice(opening.length).trim();
      open.push(finding);
      if (finding !== "") known.add(finding); // an empty text would be part of every line
      continue;
    }
    if (!line.startsWith(closing)) continue;
    const text = line.slice(closing.length).trim();
    const quoted = [...known].filter((finding) => text.includes(finding));
    const target = quoted.filter((finding) => open.includes(finding)).sort((a, b) => b.length - a.length)[0];
    if (target !== undefined) open.splice(open.indexOf(target), 1);
    else if (quoted.length === 0 && !closings.has(text)) open.shift();
    closings.add(text);
  }
  return open.length > 0;
}

function requiredAt(phase: PhaseId, depth: Depth): Artifact[] {
  return PHASE_ARTIFACTS[phase].required.filter((a) => !a.fullOnly || depth === "full");
}

/** What is missing or badly formed among the given artifacts of a run. */
export function checkArtifacts(
  required: Artifact[],
  sizes: Map<string, number>,
  read: (file: string) => string | null,
): string[] {
  const errors: string[] = [];
  for (const artifact of required) {
    const size = sizes.get(artifact.file);
    if (size === undefined) {
      errors.push(`missing ${artifact.file}`);
    } else if (size < artifact.minSize) {
      errors.push(`${artifact.file} is ${size} bytes, expected at least ${artifact.minSize}`);
    } else {
      for (const pattern of artifact.patterns ?? []) {
        if (!pattern.test(read(artifact.file) ?? "")) {
          errors.push(`${artifact.file} does not look complete (no ${pattern})`);
        }
      }
    }
  }
  return errors;
}

function readOwner(value: unknown): Owner | null {
  if (!isObject(value)) return null;
  const sessionId = text(value.sessionId);
  if (!sessionId) return null;
  return {
    sessionId,
    pid: typeof value.pid === "number" ? value.pid : null,
    startedAt: text(value.startedAt),
  };
}

function readSkips(value: unknown): Map<string, string> {
  const skips = new Map<string, string>();
  for (const entry of Array.isArray(value) ? value : []) {
    if (isObject(entry) && typeof entry.phase === "string") {
      skips.set(entry.phase, text(entry.reason) ?? "");
    }
  }
  return skips;
}

/** iteration-config.json wins: it is what the user edits, and start-iteration copies it. */
function readLoops(meta: Meta, config: Meta | null): Run["loops"] {
  const recorded = isObject(meta.outerLoop) ? meta.outerLoop : {};
  const wanted = isObject(config?.outerLoop) ? config.outerLoop.maxIterations : undefined;
  const limit = wanted ?? (recorded.mode === "infinite" ? "infinite" : recorded.maxIterations);
  return {
    outer: typeof recorded.currentIteration === "number" ? recorded.currentIteration : 0,
    outerLimit: limit === "infinite" || typeof limit === "number" ? limit : 3,
  };
}

/** When the running outer iteration began. null in the first one, which has no earlier plan. */
function iterationStart(meta: Meta): number | null {
  const loop = isObject(meta.outerLoop) ? meta.outerLoop : {};
  if (typeof loop.currentIteration !== "number" || loop.currentIteration < 2) return null;
  const at = Date.parse(text(loop.iterationStartedAt) ?? "");
  return Number.isNaN(at) ? null : at;
}

/** The error of a phase3 whose plan was made before the running outer iteration. */
export const OLD_PLAN = "architecture.md is from an earlier iteration";

export function readRun(path: string, probe: Probe): Run {
  const body = probe.read(join(path, META_FILE));
  const parsed = parseObject(body);
  const meta = parsed ?? {};
  const files = probe.files(path);
  const sizes = new Map(files.map((f) => [f.file, f.size]));
  const read = (file: string) => (sizes.has(file) ? probe.read(join(path, file)) : null);

  const depthName = text(meta.depth)?.toLowerCase() ?? "";
  const depth = Object.hasOwn(DEPTH_PHASES, depthName) ? (depthName as Depth) : null;
  const level = depth ?? "full";
  const sequence = DEPTH_PHASES[level];

  const planState = sizes.has(PLAN_APPROVAL) ? planApproval(read(PLAN_APPROVAL)) : null;
  const asked = sizes.has(WAITING) ? waitingQuestion(read(WAITING)) : null;
  const waiting = isAnswered(asked, planState) ? null : asked;
  const askedPhase = askedIn(waiting);
  const sittingPending = meta.securitySitting === "pending";
  const gatesLog = read(GATES_LOG);
  const iterationBegan = iterationStart(meta);
  const oldPlan =
    iterationBegan !== null && files.some((f) => f.file === ARCHITECTURE && f.mtime < iterationBegan);

  const plan = reviewVerdict(read(PLAN_REVIEW));
  const code = reviewVerdict(read(CODE_REVIEW));
  const validation = validationResult(read(VALIDATION));
  const testResults = read(TEST_RESULTS);
  const tests = testStatus(testResults);
  const codePass = files.reduce(
    (max, f) => Math.max(max, Number(/^reviews\/code-review\/iter-(\d+)\//.exec(f.file)?.[1] ?? 0)),
    0,
  );
  const planAcceptance = isObject(meta.planAccepted) ? meta.planAccepted : null;
  const accepted = isObject(meta.accepted) ? meta.accepted : {};
  const phase5Acceptance = isObject(accepted.phase5) ? accepted.phase5 : null;
  const testsAccepted =
    isObject(accepted.phase6) &&
    accepted.phase6.verdict === tests &&
    accepted.phase6.sha256 === sha256(testResults ?? "");
  const outdatedPass = typeof meta.outdatedReviewPass === "number" ? meta.outdatedReviewPass : 0;
  const verdicts: Run["verdicts"] = {
    plan,
    // A manager's yes covers the plan and its review.
    planAccepted: plan !== null && (planAcceptance?.verdict === plan || planState === "approved"),
    code,
    codePass,
    codeAccepted:
      code !== null && phase5Acceptance?.verdict === code && phase5Acceptance.pass === codePass,
    tests,
    validation,
  };

  const started = (phase: PhaseId): boolean =>
    requiredAt(phase, level).some((a) => !a.early && sizes.has(a.file));

  // A missing review is named with the other files.
  const noVerdict = (file: string): string | null =>
    sizes.has(file) ? `${file} has no VERDICT line` : null;

  /** The condition a phase has beyond its files, or null when it is met. */
  const unmet = (phase: PhaseId): string | null => {
    if (phase === "phase1") {
      return accepted.phase1 === true ? null : "the approval of the requirements is not recorded";
    }
    if (phase === "phase3" && level === "full") {
      if (plan === null) return noVerdict(PLAN_REVIEW);
      return verdicts.planAccepted ? null : `plan review says ${plan}; its approval is not recorded`;
    }
    if (phase === "phase5") {
      if (outdatedPass > 0 && codePass <= outdatedPass) {
        return `review pass ${outdatedPass} no longer covers the code`;
      }
      if (code === null) return noVerdict(CODE_REVIEW);
      return code === "PASS" || verdicts.codeAccepted ? null : `code review says ${code}, not accepted`;
    }
    if (phase === "phase6") {
      if (tests === null) {
        return sizes.has(TEST_RESULTS) ? `${TEST_RESULTS} has no Status line at its end` : null;
      }
      return tests === "PASS" || testsAccepted ? null : "the tests say FAIL, not accepted";
    }
    if (phase === "phase7") {
      if (validation === null) return `${VALIDATION} records no Status`;
      return validation === "PASS" ? null : `validation says ${validation}`;
    }
    return null;
  };

  /** Only at a depth that has the phase: without its gate there is nothing to go back to. */
  const findingOpenIn = (phase: PhaseId): boolean => {
    const gate = FINDING_GATE[phase];
    return gate !== undefined && sequence.includes(phase) && hasOpenFinding(gatesLog, gate);
  };

  /**
   * What keeps a phase open although its files may all be there, and shows that it has begun
   * although none of them may be.
   */
  const openIn = (phase: PhaseId): Pick<PhaseStatus, "errors" | "waits" | "noSkip"> => {
    const pending = phase === "phase3" && planState === "pending";
    const errors: string[] = [];
    if (phase === "phase3" && planState === "planning") errors.push("plan not finished");
    if (pending) errors.push("plan approval pending");
    if (phase === "phase8" && sittingPending && sequence.includes(phase)) errors.push("security sitting pending");
    if (findingOpenIn(phase)) errors.push("a single finding is still open");
    if (phase === askedPhase) errors.push("a question waits for its answer");
    if (errors.length === 0) return { errors };
    return { errors, noSkip: true, ...(pending || phase === askedPhase ? { waits: true } : {}) };
  };

  const skips = readSkips(meta.skippedPhases);
  const phases = PHASE_IDS.map((phase): PhaseStatus => {
    const open = openIn(phase);
    const isOpen = open.errors.length > 0;
    const base = { phase, name: PHASE_ARTIFACTS[phase].name, reason: null, ...open };
    const reason = skips.get(phase);
    if (!sequence.includes(phase)) return { ...base, state: isOpen ? "partial" : "not-in-depth" };
    if (reason !== undefined) return isOpen ? { ...base, state: "partial" } : { ...base, state: "skipped", reason };
    if (phase === "phase0" && !isOpen) {
      // A later phase proves Phase 0 is behind the run, so a forgotten record cannot send
      // an implemented run back to its first question. Phase 3 proves nothing: an approved
      // plan is put on disk before Phase 0 ends.
      const done = meta.phase0Done === true || sequence.some((p) => p !== "phase3" && started(p));
      return done
        ? { ...base, state: "complete" }
        : { ...base, state: "partial", errors: ["phase0-done is not recorded"] };
    }
    if (!started(phase) && !isOpen) return { ...base, state: "not-started" };
    const required = requiredAt(phase, level);
    const errors = checkArtifacts(required, sizes, read);
    if (phase === "phase3" && oldPlan) errors.push(OLD_PLAN);
    const condition = unmet(phase);
    if (condition !== null) errors.push(condition);
    errors.push(...open.errors);
    return { ...base, state: errors.length === 0 ? "complete" : "partial", errors };
  });

  const next =
    phases.find((p) => p.state === "partial" || p.state === "not-started")?.phase ?? null;
  const status = text(meta.status);
  const times = files.map((f) => f.mtime);
  const created = Date.parse(text(meta.createdAt) ?? "");
  return {
    path,
    id: basename(path),
    meta: body === null ? "missing" : parsed === null ? "malformed" : "ok",
    status,
    feature: text(meta.feature),
    depth,
    automation: text(meta.automation),
    repoPath: text(meta.repoPath),
    baselineCommit: text(meta.baselineCommit),
    createdAt: Number.isNaN(created) ? times.reduce((a, b) => Math.min(a, b), times[0] ?? 0) : created,
    lastChange: times.reduce((a, b) => Math.max(a, b), 0),
    phases,
    current: phases.find((p) => p.state === "partial")?.phase ?? null,
    next,
    verdicts,
    loops: readLoops(meta, parseObject(read("iteration-config.json"))),
    waiting,
    sittingPending,
    // An unanswered question, an unfinished sitting or an open finding keeps the run open,
    // whatever else says that it is over.
    finished:
      waiting === null &&
      !sittingPending &&
      !sequence.some(findingOpenIn) &&
      ((status !== null && status !== "in_progress") ||
        phases.some((p) => p.phase === "phase8" && p.state === "complete") ||
        next === null),
    owner: readOwner(meta.owner),
  };
}

export function listRuns(probe: Probe): Run[] {
  return probe
    .runs()
    .map((path) => readRun(path, probe))
    .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Whether the security sitting is what the run does next. Quick depth marks it as pending
 * before the code review starts and has no phase8, so there it is due when no phase is left.
 */
export function sittingIsDue(run: Run): boolean {
  return run.sittingPending && (run.depth !== "quick" || run.next === null);
}

// ── Ownership ───────────────────────────────────────────────────────────────

export type Ownership = "mine" | "other-live" | "unverified" | "dead" | "none";

/**
 * The same session id, or the same process. /clear changes the id and keeps the process;
 * --continue does the opposite. A pid without a readable start proves nothing, because pids
 * are reused.
 */
export function isMine(owner: Owner, caller: Caller): boolean {
  if (owner.sessionId !== "" && owner.sessionId === caller.sessionId) return true;
  return (
    owner.pid !== null &&
    owner.pid === caller.pid &&
    owner.startedAt !== null &&
    owner.startedAt === caller.startedAt
  );
}

/** Whether a run can be the caller's own, told without asking ps about any process. */
export function mayBeMine(run: Run, caller: Caller): boolean {
  if (run.owner === null) return false;
  return isMine(run.owner, caller) || (run.owner.pid !== null && run.owner.pid === caller.pid);
}

export function ownership(run: Run, caller: Caller, probe: Probe): Ownership {
  const { owner } = run;
  if (owner === null) return "none";
  if (isMine(owner, caller)) return "mine";
  if (owner.pid === null) return "unverified";
  const start = probe.processStart(owner.pid);
  // No other live session can have the caller's own pid.
  const ownPid = owner.pid === caller.pid;
  if (start === "gone") return "dead";
  // A slow machine says nothing against the owner, so the running process keeps its run.
  if (start === "late") return ownPid ? "unverified" : "other-live";
  if (start === null || owner.startedAt === null) return "unverified";
  if (start !== owner.startedAt) return "dead";
  return ownPid ? "mine" : "other-live";
}

/** Whether a session whose context is gone should be told about this run. */
export function offer(run: Run, caller: Caller, probe: Probe): boolean {
  if (run.meta !== "ok" || run.finished) return false;
  const state = ownership(run, caller, probe);
  if (state === "mine") return true;
  if (state === "other-live" || caller.claudishChild) return false;
  // No other live session can have the caller's own pid.
  const ownPid = caller.pid !== null && run.owner?.pid === caller.pid;
  if (state === "unverified" && !ownPid) return false;
  return probe.now() - run.lastChange < RECENT_MS;
}

export function callerFor(
  sessionId: string,
  pid: number | null,
  probe: Probe,
  env: NodeJS.ProcessEnv = process.env,
): Caller {
  const start = pid === null ? null : probe.processStart(pid);
  return {
    sessionId,
    pid,
    startedAt: start === "gone" || start === "late" ? null : start,
    startLate: start === "late",
    claudishChild: Boolean(env.CLAUDISH_PANE_CHILD),
  };
}

/** The Claude Code process this one runs under. */
export function claudePid(env: NodeJS.ProcessEnv = process.env): number {
  return Number(env.CLAUDE_PID) || process.ppid;
}

export type Takeover =
  | { taken: true; /** Set when that session could not be checked. */ from: string | null }
  | { taken: false; /** null: another claim held the lock for the whole wait. */ owner: Owner | null };

/**
 * Record the caller as the run's owner, unless another live session has it or takes it now.
 *
 * Reading the owner and writing the new one happen inside one exclusive SQLite transaction.
 * The database holds nothing. It is there for its lock, which the operating system frees when
 * the process ends, however it ends, so no lock is ever left behind.
 */
export function takeOwnership(path: string, caller: Caller, probe: Probe): Takeover {
  loadMeta(path);
  const before = readRun(path, probe);
  const state = ownership(before, caller, probe);
  if (state === "other-live") return { taken: false, owner: before.owner };

  const db = new Database(join(path, LOCK_FILE));
  try {
    db.run(`PRAGMA busy_timeout = ${LOCK_WAIT_MS}`);
    try {
      db.run("BEGIN EXCLUSIVE");
    } catch (e) {
      if (e instanceof SQLiteError && e.code === "SQLITE_BUSY") return { taken: false, owner: null };
      throw e;
    }
    // ps can be slow, so it is not asked again while others wait for the lock.
    const { owner } = readRun(path, probe);
    const changed = JSON.stringify(owner) !== JSON.stringify(before.owner);
    if (changed && !(owner && isMine(owner, caller))) return { taken: false, owner };
    const { sessionId, pid, startedAt } = caller;
    updateMeta(path, (meta) => {
      meta.owner = { sessionId, pid, startedAt } satisfies Owner;
    });
    return { taken: true, from: state === "unverified" && !changed ? (owner?.sessionId ?? null) : null };
  } finally {
    if (db.inTransaction) db.run("ROLLBACK");
    db.close();
  }
}

// ── Recording progress ──────────────────────────────────────────────────────

export function recordPhase0Done(path: string): void {
  updateMeta(path, (meta) => {
    meta.phase0Done = true;
  });
}

export function skipPhase(path: string, phase: PhaseId, reason: string): void {
  updateMeta(path, (meta) => {
    const others = (Array.isArray(meta.skippedPhases) ? meta.skippedPhases : []).filter(
      (entry) => !isObject(entry) || entry.phase !== phase,
    );
    meta.skippedPhases = [...others, { phase, reason }];
  });
}

function setAccepted(meta: Meta, phase: PhaseId, value: unknown): void {
  meta.accepted = { ...(isObject(meta.accepted) ? meta.accepted : {}), [phase]: value };
}

/** Record that the requirements were approved, unless a file of phase1 is not in order. */
export function acceptRequirements(path: string, probe: Probe): string[] {
  loadMeta(path);
  const sizes = new Map(probe.files(path).map((f) => [f.file, f.size]));
  const errors = checkArtifacts(PHASE_ARTIFACTS.phase1.required, sizes, (file) => probe.read(join(path, file)));
  if (errors.length === 0) updateMeta(path, (meta) => setAccepted(meta, "phase1", true));
  return errors;
}

/** Record that the verdict on disk was accepted, or say why it cannot be. */
export function acceptVerdict(
  path: string,
  phase: "phase3" | "phase5" | "phase6",
  probe: Probe,
): { verdict: Verdict; pass: number } | { refused: string } {
  const outdated = loadMeta(path).outdatedReviewPass;
  const { verdicts } = readRun(path, probe);
  const results = probe.read(join(path, TEST_RESULTS)) ?? "";
  const verdict = { phase3: verdicts.plan, phase5: verdicts.code, phase6: testStatus(results) }[phase];
  const pass = verdicts.codePass;
  if (verdict === null) return { refused: `${phase} has no verdict to accept` };
  if (phase === "phase5" && typeof outdated === "number" && pass <= outdated) {
    return { refused: `phase5 cannot be accepted: review pass ${outdated} no longer covers the code` };
  }
  updateMeta(path, (meta) => {
    if (phase === "phase3") meta.planAccepted = { verdict };
    // Only this very result is accepted, not the next one that fails too.
    else setAccepted(meta, phase, phase === "phase5" ? { pass, verdict } : { verdict, sha256: sha256(results) });
  });
  return { verdict, pass };
}

/**
 * Called before implementation code changes, so that an interruption at any point of the
 * change leaves neither the old review nor the old test result standing: only a later pass
 * completes phase5, and phase6 needs a new test run. Returns the outdated pass, or null when
 * the code was never reviewed.
 */
export function reviewAgain(path: string, probe: Probe): number | null {
  loadMeta(path);
  const pass = readRun(path, probe).verdicts.codePass;
  rmSync(join(path, TEST_RESULTS), { force: true });
  updateMeta(path, (meta) => {
    if (isObject(meta.accepted)) delete meta.accepted.phase6;
    if (pass === 0) return;
    meta.outdatedReviewPass = pass;
    dropSkips(meta, ["phase5"]);
  });
  return pass === 0 ? null : pass;
}

function dropSkips(meta: Meta, phases: unknown[]): void {
  if (!Array.isArray(meta.skippedPhases)) return;
  meta.skippedPhases = meta.skippedPhases.filter(
    (entry) => !isObject(entry) || !phases.includes(entry.phase),
  );
}

/** What an outer iteration produces; the next one starts without it. */
const ITERATION_OUTPUT = [
  "implementation-log.md",
  "code-changes.diff",
  "reviews",
  "tests",
  "qa",
  VALIDATION,
];
const ITERATION_PHASES: unknown[] = ["phase3", "phase4", "phase5", "phase6", "phase7"];

/** Move into place, joining a directory that an interrupted archive left half moved. */
function moveInto(from: string, to: string): void {
  if (existsSync(to) && statSync(from).isDirectory()) {
    for (const name of readdirSync(from)) moveInto(join(from, name), join(to, name));
    rmSync(from, { recursive: true });
    return;
  }
  mkdirSync(dirname(to), { recursive: true });
  renameSync(from, to);
}

/**
 * A new iteration makes a new plan, so an approval on record no longer holds. Only a run
 * that keeps `plan-approval.json` has one; for the others nothing is written.
 */
export function reopenPlan(path: string, now: number): void {
  const file = join(path, PLAN_APPROVAL);
  if (!existsSync(file)) return;
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ schema: 1, state: "planning", at: now }));
  renameSync(tmp, file);
}

/**
 * Archive an outer iteration under iteration-<n>/ and forget what was accepted or skipped in
 * it, so that its results complete no phase of the next one. The approval of the requirements
 * stays. The change goes into session-meta.json last, so after an interruption the iteration
 * still counts as the failed one, and calling start-iteration again finishes the archive.
 */
export function archiveIteration(path: string, iteration: number, change: (meta: Meta) => void): void {
  loadMeta(path);
  for (const name of ITERATION_OUTPUT) {
    const from = join(path, name);
    if (existsSync(from)) moveInto(from, join(path, `iteration-${iteration}`, name));
  }
  for (const dir of ["reviews/plan-review", "reviews/code-review", "tests", "validation"]) {
    mkdirSync(join(path, dir), { recursive: true });
  }
  updateMeta(path, (meta) => {
    delete meta.planAccepted;
    delete meta.outdatedReviewPass;
    if (isObject(meta.accepted)) {
      delete meta.accepted.phase5;
      delete meta.accepted.phase6;
    }
    dropSkips(meta, ITERATION_PHASES);
    change(meta);
  });
}

// ── The live probe ──────────────────────────────────────────────────────────

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return null;
  }
}

/** `until` is the moment, in ms since 1970, after which no process is asked about any more. */
export function liveProbe(cwd: string, startWaitMs = START_WAIT_MS, until = Infinity): Probe {
  return {
    runs: () => {
      const dir = join(cwd, "ai-docs/sessions");
      try {
        return readdirSync(dir)
          .filter((name) => name.startsWith("dev-feature-"))
          .map((name) => join(dir, name));
      } catch {
        return [];
      }
    },
    files: (path) => {
      const out: ReturnType<Probe["files"]> = [];
      const walk = (prefix: string): void => {
        let entries;
        try {
          entries = readdirSync(join(path, prefix), { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const file = prefix + entry.name;
          if (entry.isDirectory()) {
            walk(`${file}/`);
            continue;
          }
          try {
            const { size, mtimeMs } = statSync(join(path, file));
            out.push({ file, size, mtime: mtimeMs });
          } catch {
            // removed while we were reading, or a dangling link
          }
        }
      };
      walk("");
      return out;
    },
    read: readText,
    processStart: (pid) => {
      if (!isPidAlive(pid)) return "gone";
      const wait = Math.floor(Math.min(startWaitMs, until - Date.now()));
      if (wait <= 0) return "late";
      const ps = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
        encoding: "utf-8",
        env: { ...process.env, LC_ALL: "C" },
        timeout: wait,
      });
      const start = ps.status === 0 ? ps.stdout.trim() : "";
      if (start !== "") return start;
      if (!isPidAlive(pid)) return "gone";
      // EAGAIN: the machine had no room for another process just then.
      const code = (ps.error as NodeJS.ErrnoException | undefined)?.code;
      return code === "ETIMEDOUT" || code === "EAGAIN" ? "late" : null;
    },
    now: () => Date.now(),
  };
}