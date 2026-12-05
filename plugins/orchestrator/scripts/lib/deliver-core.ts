// The decisions of the prompt delivery (ticket-window.ts's second stage), with
// no IO and no clock: when Claude Code in a pane counts as ready for the prompt,
// when a progress line is due, where a pane's delivery files live, and what
// `--cancel-deliver` answers from a stage's final record.
//
// Readiness never asks the screen to stay still. A status band or a status line
// with a clock redraws every few seconds, so a byte-stable screen may never
// come. The agent state the multiplexer reports is the gate instead: at rest
// (idle or done) for READY_SETTLE_MS with no other state seen in between, and
// Claude Code's input box among the last lines of the screen.

import { join } from "node:path";

/** The agent must be seen at rest for this long, with no other state seen in between. */
export const READY_SETTLE_MS = 2_000;
/** The first WAITING line comes this long after the stage starts; then one every PROGRESS_EVERY_MS. */
export const PROGRESS_FIRST_MS = 10_000;
export const PROGRESS_EVERY_MS = 30_000;
/** After the prompt is typed, a read that fails for a reason other than a gone pane is retried this long. */
export const POST_TYPE_READ_RETRY_MS = 30_000;
/** The pause between two tries of a transient read or pane check. */
export const RETRY_PAUSE_MS = 1_000;
/** Before anything is typed, a pane check with no usable answer is retried this long before FAILED. */
export const CHECK_RETRY_MS = 30_000;
/** How long `--cancel-deliver` waits for the stage to stop. */
export const CANCEL_WAIT_MS = 45_000;
/** How many trailing screen lines the input box is looked for in. */
export const INPUT_TAIL_LINES = 12;

/** The glyph Claude Code draws at the start of its input box. */
const INPUT_GLYPH = "❯";

// --- readiness ----------------------------------------------------------------------

/** One agent-state sample, from io.agentWait(pane, ["idle","done"], READY_POLL_MS). */
export type RestSample = "at-rest" | "working" | "no-agent" | "no-answer";

/** The sample an agentWait outcome stands for. A gone pane never reaches here: the caller stops on it. */
export function restSampleOf(outcome: "reached" | "timeout" | "no-agent" | "failed"): RestSample {
  switch (outcome) {
    case "reached":
      return "at-rest";
    case "timeout":
      return "working";
    case "no-agent":
      return "no-agent";
    case "failed":
      return "no-answer";
  }
}

export type ReadyState = { restSince: number | null };
export type ReadyObservation = { at: number; rest: RestSample; screen: string | null; screenError: string | null };
export type ReadyVerdict = { state: ReadyState; ready: boolean; waiting: string };

const NOT_AT_REST: Readonly<Record<Exclude<RestSample, "at-rest">, string>> = {
  working: "Claude Code is working",
  "no-agent": "no agent in the pane yet",
  "no-answer": "no answer on whether Claude Code is at rest",
};

/**
 * at-rest starts restSince (or keeps it); any other sample clears it. Ready when
 * restSince is at least `settleMs` old and the screen shows the input box.
 * `waiting` says why not: the agent state first, then the screen, then the settle.
 */
export function readinessStep(state: ReadyState, obs: ReadyObservation, settleMs: number = READY_SETTLE_MS): ReadyVerdict {
  if (obs.rest !== "at-rest") return { state: { restSince: null }, ready: false, waiting: NOT_AT_REST[obs.rest] };
  const next: ReadyState = { restSince: state.restSince ?? obs.at };
  if (obs.screen === null) return { state: next, ready: false, waiting: `screen unreadable: ${obs.screenError ?? "no answer"}` };
  if (!inputBoxShown(obs.screen)) return { state: next, ready: false, waiting: "no input box on screen yet" };
  if (obs.at - (next.restSince ?? obs.at) < settleMs) return { state: next, ready: false, waiting: "Claude Code at rest, settling" };
  return { state: next, ready: true, waiting: "" };
}

/** A line among the last INPUT_TAIL_LINES (trailing blank lines left out) whose trimmed start is `❯`. */
export function inputBoxShown(screen: string): boolean {
  const lines = screen.split("\n");
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
  return lines.slice(-INPUT_TAIL_LINES).some(line => line.trimStart().startsWith(INPUT_GLYPH));
}

// --- progress -----------------------------------------------------------------------

export type ProgressClock = { startedAt: number; lastAt: number | null };

/** True when a WAITING line is due now (first after PROGRESS_FIRST_MS, then every PROGRESS_EVERY_MS). */
export function progressDue(clock: ProgressClock, now: number): boolean {
  if (clock.lastAt === null) return now - clock.startedAt >= PROGRESS_FIRST_MS;
  return now - clock.lastAt >= PROGRESS_EVERY_MS;
}

// --- delivery files -----------------------------------------------------------------

/**
 * The file-name key for a pane: every character outside [A-Za-z0-9] as `_<hex>`
 * (two digits; a character above U+00FF as `__<six digits>`), so two panes never
 * share a key. `w9:pFM` → `w9_3apFM`, `%12` → `_2512`.
 */
export function deliveryKey(pane: string): string {
  let key = "";
  for (const ch of pane) {
    if (/[A-Za-z0-9]/.test(ch)) {
      key += ch;
      continue;
    }
    const code = ch.codePointAt(0) ?? 0;
    key += code <= 0xff ? `_${code.toString(16).padStart(2, "0")}` : `__${code.toString(16).padStart(6, "0")}`;
  }
  return key;
}

/** `<stateDir>/deliveries/<key>.lock/`, `<key>.cancel` and `<key>.json`. */
export function deliveryPaths(stateDir: string, pane: string): { lock: string; cancel: string; state: string } {
  const base = join(stateDir, "deliveries", deliveryKey(pane));
  return { lock: `${base}.lock`, cancel: `${base}.cancel`, state: `${base}.json` };
}

export type DeliveryPhase = "waiting" | "typing" | "typed" | "ended";
export type DeliveryState = { schema: 1; pane: string; pid: number; phase: DeliveryPhase; typed: boolean; outcome: string | null; at: number };

const PHASES: ReadonlySet<string> = new Set<DeliveryPhase>(["waiting", "typing", "typed", "ended"]);

/** The stage's record, or null when the text is missing or not a record of this shape. */
export function parseDeliveryState(text: string | null): DeliveryState | null {
  if (text === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  if (r.schema !== 1) return null;
  if (typeof r.pane !== "string" || !Number.isInteger(r.pid) || typeof r.phase !== "string" || !PHASES.has(r.phase)) return null;
  if (typeof r.typed !== "boolean" || (r.outcome !== null && typeof r.outcome !== "string") || typeof r.at !== "number") return null;
  return { schema: 1, pane: r.pane, pid: r.pid as number, phase: r.phase as DeliveryPhase, typed: r.typed, outcome: r.outcome as string | null, at: r.at };
}

/** The pid a cancel marker names, or null when it names none. A stage obeys only a marker naming its own pid. */
export function parseCancelMarker(text: string | null): number | null {
  if (text === null) return null;
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const pid = Number(t);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

/** The holder pid in a lock's `info.json`, or null when it names none. */
export function lockInfoPid(text: string | null): number | null {
  if (text === null) return null;
  try {
    const v = JSON.parse(text) as { pid?: unknown };
    return typeof v === "object" && v !== null && Number.isInteger(v.pid) && (v.pid as number) > 0 ? (v.pid as number) : null;
  } catch {
    return null;
  }
}

// --- --cancel-deliver ---------------------------------------------------------------

export type CancelAnswer = { code: 0 | 3 | 4; view: Record<string, unknown> };

/** No live stage holds the pane: nothing to cancel; `last` is the latest stage's outcome, if any. */
export function notRunningAnswer(pane: string, last: DeliveryState | null): CancelAnswer {
  return { code: 0, view: { pane, running: false, last: last?.outcome ?? null } };
}

/**
 * The answer once the wait for the stage is over, from its own final record only.
 * `stopped`: the stage no longer holds the lock or no longer runs.
 */
export function cancelAnswer(pane: string, holder: number, state: DeliveryState | null, stopped: boolean): CancelAnswer {
  const own = state !== null && state.pid === holder ? state : null;
  if (stopped && own !== null && own.phase === "ended") {
    if (!own.typed) {
      return { code: 0, view: { pane, cancelled: true, typed: false, message: `nothing was typed: type the prompt into ${pane} by hand, once` } };
    }
    return {
      code: 3,
      view: { pane, cancelled: false, typed: true, outcome: own.outcome, message: `the prompt was already typed (${own.outcome ?? "no outcome"}): do not type it again; read the pane` },
    };
  }
  if (stopped) {
    return { code: 4, view: { pane, error: "the delivery stopped without a result", message: "it may have typed: read the pane before typing anything" } };
  }
  return {
    code: 4,
    view: { pane, error: `the delivery did not stop within ${Math.round(CANCEL_WAIT_MS / 1000)} s`, message: "it may still type: read the pane before typing anything" },
  };
}
