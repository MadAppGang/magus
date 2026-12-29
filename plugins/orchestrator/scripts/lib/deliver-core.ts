// The decisions of the prompt delivery (ticket-window.ts's second stage, and
// child-pane.ts's wait for a child at rest), with no IO and no clock: when
// Claude Code in a pane counts as ready for the prompt, whether its input box
// holds the whole typed line,
// when a progress line is due, where a pane's delivery files live, and what
// `--cancel-deliver` answers from a stage's final record.
//
// Readiness never asks the screen to stay still. A status band or a status line
// with a clock redraws every few seconds, so a byte-stable screen may never
// come. The agent state the multiplexer reports is the gate instead: at rest
// (idle or done) for READY_SETTLE_MS with no other state seen in between, and
// Claude Code's input box among the last lines of the screen.
//
// A detector can stay on "working" after Claude Code has finished, so the
// screen may override it, and only it: an agent reported working for
// OVERRIDE_WORKING_MS whose screen tail has shown an empty input box and no
// "esc to interrupt" line on OVERRIDE_READS reads spanning OVERRIDE_SPAN_MS is
// ready too. "blocked" (a question or a permission dialog) is never ready.

import { join } from "node:path";

/** The agent must be seen at rest for this long, with no other state seen in between. */
export const READY_SETTLE_MS = 2_000;
/** The first WAITING line comes this long after the stage starts; then one every PROGRESS_EVERY_MS. */
export const PROGRESS_FIRST_MS = 10_000;
export const PROGRESS_EVERY_MS = 30_000;
/** After the prompt is typed, a read that fails for a reason other than a gone pane is retried this long. */
export const POST_TYPE_READ_RETRY_MS = 30_000;
/** After the prompt is typed, a screen on which no input box is found is looked at again this long. */
export const UNSEEN_BOX_WAIT_MS = 5_000;
/** The pause between two tries of a transient read or pane check. */
export const RETRY_PAUSE_MS = 1_000;
/** Before anything is typed, a pane check with no usable answer is retried this long before FAILED. */
export const CHECK_RETRY_MS = 30_000;
/** How long `--cancel-deliver` waits for the stage to stop. */
export const CANCEL_WAIT_MS = 45_000;
/** How many trailing screen lines the input box is looked for in. */
export const INPUT_TAIL_LINES = 12;

/** A screen override needs the agent reported working for at least this long, */
export const OVERRIDE_WORKING_MS = 10_000;
/** and at least this many consecutive reads showing an idle input box, */
export const OVERRIDE_READS = 3;
/** spanning at least this long. */
export const OVERRIDE_SPAN_MS = 5_000;

/** The glyph Claude Code draws at the start of its input box. */
const INPUT_GLYPH = "❯";
/** The hint Claude Code shows while a turn runs. */
const BUSY_HINT = /esc to interrupt/i;

// --- readiness ----------------------------------------------------------------------

/**
 * One agent-state sample, from io.agentWait(pane, ["idle","done"], poll) and,
 * when that timed out, the status the multiplexer reports. "not-at-rest" is a
 * status other than working or blocked: starting, unknown, or none given.
 */
export type RestSample = "at-rest" | "working" | "blocked" | "not-at-rest" | "no-agent" | "no-answer";

/**
 * The sample an agentWait outcome stands for. A gone pane never reaches here:
 * the caller stops on it. `status` is the status reported after a timeout;
 * a timeout read without one counts as working.
 */
export function restSampleOf(outcome: "reached" | "timeout" | "no-agent" | "failed", status?: string | null): RestSample {
  switch (outcome) {
    case "reached":
      return "at-rest";
    case "timeout":
      if (status === undefined || status === "working") return "working";
      return status === "blocked" ? "blocked" : "not-at-rest";
    case "no-agent":
      return "no-agent";
    case "failed":
      return "no-answer";
  }
}

/**
 * `restSince`: since when the agent has been at rest. `workingSince`: since when
 * it has been reported working. `quietSince` and `quietReads`: the run of
 * consecutive reads, while working, whose screen showed an idle input box.
 */
export type ReadyState = { restSince: number | null; workingSince?: number | null; quietSince?: number | null; quietReads?: number };
export type ReadyObservation = { at: number; rest: RestSample; screen: string | null; screenError: string | null };
/** `via`: what made it ready, the agent's own state or the screen overriding a stuck "working"; null while not ready. */
export type ReadyVerdict = { state: ReadyState; ready: boolean; waiting: string; via: "agent" | "screen" | null };

const NOT_AT_REST: Readonly<Record<Exclude<RestSample, "at-rest" | "working">, string>> = {
  blocked: "Claude Code is waiting on a question or a permission",
  "not-at-rest": "Claude Code is not at rest yet",
  "no-agent": "no agent in the pane yet",
  "no-answer": "no answer on whether Claude Code is at rest",
};

const CLEARED: ReadyState = { restSince: null, workingSince: null, quietSince: null, quietReads: 0 };

/**
 * at-rest starts restSince (or keeps it); any other sample clears it. Ready when
 * restSince is at least `settleMs` old and the screen shows the input box.
 * While working, ready instead once the agent has been working for
 * OVERRIDE_WORKING_MS and at least the last OVERRIDE_READS reads, spanning
 * OVERRIDE_SPAN_MS, all showed an idle input box (`idleInputShown`).
 * `waiting` says why not: the agent state first, then the screen, then the settle.
 */
export function readinessStep(state: ReadyState, obs: ReadyObservation, settleMs: number = READY_SETTLE_MS): ReadyVerdict {
  if (obs.rest === "working") {
    const workingSince = state.workingSince ?? obs.at;
    const quiet = obs.screen !== null && idleInputShown(obs.screen);
    const quietSince = quiet ? (state.quietSince ?? obs.at) : null;
    const quietReads = quiet ? (state.quietReads ?? 0) + 1 : 0;
    const next: ReadyState = { restSince: null, workingSince, quietSince, quietReads };
    const overridden =
      quietSince !== null && obs.at - workingSince >= OVERRIDE_WORKING_MS && quietReads >= OVERRIDE_READS && obs.at - quietSince >= OVERRIDE_SPAN_MS;
    if (overridden) return { state: next, ready: true, waiting: "", via: "screen" };
    return { state: next, ready: false, waiting: "Claude Code is working", via: null };
  }
  if (obs.rest !== "at-rest") return { state: CLEARED, ready: false, waiting: NOT_AT_REST[obs.rest], via: null };
  const next: ReadyState = { ...CLEARED, restSince: state.restSince ?? obs.at };
  if (obs.screen === null) return { state: next, ready: false, waiting: `screen unreadable: ${obs.screenError ?? "no answer"}`, via: null };
  if (!inputBoxShown(obs.screen)) return { state: next, ready: false, waiting: "no input box on screen yet", via: null };
  if (obs.at - (next.restSince ?? obs.at) < settleMs) return { state: next, ready: false, waiting: "Claude Code at rest, settling", via: null };
  return { state: next, ready: true, waiting: "", via: "agent" };
}

/** The last INPUT_TAIL_LINES lines of the screen, trailing blank lines left out. */
function screenTail(screen: string): string[] {
  const lines = screen.split("\n");
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
  return lines.slice(-INPUT_TAIL_LINES);
}

/** A line among the last INPUT_TAIL_LINES (trailing blank lines left out) whose trimmed start is `❯`. */
export function inputBoxShown(screen: string): boolean {
  return screenTail(screen).some(line => line.trimStart().startsWith(INPUT_GLYPH));
}

/**
 * Claude Code at rest as its screen shows it: among the last INPUT_TAIL_LINES,
 * the last `❯` line has nothing after the glyph, and no line says "esc to
 * interrupt".
 */
export function idleInputShown(screen: string): boolean {
  const tail = screenTail(screen);
  if (tail.some(line => BUSY_HINT.test(line))) return false;
  const input = tail.filter(line => line.trimStart().startsWith(INPUT_GLYPH)).pop();
  return input !== undefined && input.trimStart().slice(INPUT_GLYPH.length).replace(/[\s ]+/g, "") === "";
}

// --- screen evidence of a typed line ----------------------------------------------

/** How many characters from each end of a typed line count as evidence of it on screen. */
export const EVIDENCE_CHARS = 40;

/** Whitespace and box-drawing characters, which Claude Code's wrapping and frame put between a line's characters. */
const LAYOUT_CHARS = /[\s ─-╿]+/g;

/** The index of the last line whose trimmed start is `❯`, or -1. */
function lastInputLine(lines: readonly string[]): number {
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i]!.trimStart().startsWith(INPUT_GLYPH)) return i;
  return -1;
}

/** What `text` holds once Claude Code's wrapping and frame are left out. */
function bare(text: string): string {
  return text.replace(LAYOUT_CHARS, "");
}

/** A line drawn across the pane: box-drawing characters at both ends, with at most a name between them. */
function isDrawnLine(line: string): boolean {
  return /^\s*[─-╿]{3,}(?:.*[─-╿])?\s*$/.test(line);
}

/** The columns of the input box that never hold text: two at the left for the glyph, two at the right. */
const BOX_MARGIN = 4;

/** How many rows a drawn line says are hidden beyond it, "↑" above or "↓" below; 0 when it says none. */
function hiddenRows(line: string, arrow: "↑" | "↓"): number {
  const said = isDrawnLine(line) ? new RegExp(`[─-╿]\\s*${arrow}\\s*(\\d+)\\s+more\\s*[─-╿]`).exec(line) : null;
  return said === null ? 0 : Number(said[1]);
}

/**
 * `closed`: the box's lower line is on screen. `top`: the index of the line
 * over the box's first row. `above` and `below`: how many rows Claude Code hides
 * at that end, which it does when the pane is too low for the whole box.
 * `width`: how many columns of text a row holds.
 */
type InputBox = { lines: string[]; closed: boolean; top: number; above: number; below: number; width: number };

/**
 * Claude Code's input box, without its glyph, or null when the screen shows
 * none. A drawn line that says rows are hidden above it is the top of a box
 * whose glyph is among them. Otherwise the box is the `❯` line right under a drawn line, down to the next drawn
 * line. A submitted prompt in the scrollback and the options of a dialog start
 * with `❯` too, but do not stand there. Only a screen with no drawn line at
 * all is read from its last `❯` line to its end; `closed` is false then,
 * because more than the box may follow.
 */
function inputBox(screen: string): InputBox | null {
  const lines = screen.split("\n");
  const boxOf = (from: number, to: number | undefined, above = 0): InputBox => {
    const [first = "", ...rest] = lines.slice(from, to);
    return {
      lines: [above > 0 ? first : first.trimStart().slice(INPUT_GLYPH.length), ...rest],
      closed: to !== undefined,
      top: from - 1,
      above,
      below: to === undefined ? 0 : hiddenRows(lines[to]!, "↓"),
      width: Bun.stringWidth((lines[from - 1] ?? "").trim()) - BOX_MARGIN,
    };
  };
  const drawn = lines.flatMap((line, i) => (isDrawnLine(line) ? [i] : []));
  if (drawn.length === 0) {
    const at = lastInputLine(lines);
    return at < 0 ? null : boxOf(at, undefined);
  }
  for (let i = drawn.length - 2; i >= 0; i--) {
    const from = drawn[i]! + 1;
    const above = hiddenRows(lines[from - 1]!, "↑");
    if (above > 0 || lines[from]!.trimStart().startsWith(INPUT_GLYPH)) return boxOf(from, drawn[i + 1], above);
  }
  return null;
}

/** Whether Claude Code shows only a part of its input box. */
export function inputBoxClipped(screen: string): boolean {
  const box = inputBox(screen);
  return box !== null && (box.above > 0 || box.below > 0);
}

/**
 * How many rows of `width` columns `text` takes, wrapped at its spaces. A word
 * longer than a row is broken; `fillRow` says whether it starts in what is left
 * of the row before it or on a row of its own.
 */
function rowsTaken(text: string, width: number, fillRow: boolean): number {
  let rows = 1;
  let used = 0;
  for (const word of text.trim().split(/\s+/)) {
    const size = Bun.stringWidth(word);
    const start = used === 0 ? 0 : used + 1;
    if (start + size <= width) {
      used = start + size;
      continue;
    }
    const here = used === 0 || (fillRow && size > width) ? Math.max(0, width - start) : 0;
    const more = Math.ceil((size - here) / width);
    rows += more;
    used = size - here - (more - 1) * width;
  }
  return rows;
}

/**
 * Whether the rows hidden above the box can be the part of `line` in front of
 * its character number `at`, layout characters not counted. That part must take
 * exactly as many rows as are hidden: more rows hide something else too, and
 * fewer cannot hold it. A few characters more in a row that wrapped early do
 * not show in the count.
 */
function hiddenIsLineBefore(box: InputBox, line: string, at: number): boolean {
  if (at <= 0 || box.width <= 0) return false;
  let end = 0;
  for (let seen = 0; seen < at; end++) if (bare(line[end]!) !== "") seen++;
  const hidden = line.slice(0, end);
  return rowsTaken(hidden, box.width, true) <= box.above && box.above <= rowsTaken(hidden, box.width, false);
}

/**
 * Whether Claude Code's input box is empty; a hint in it counts as text, and so
 * do hidden rows. Null
 * when the screen shows no input box, which on a screen with no drawn lines
 * means no `❯` line among the last INPUT_TAIL_LINES.
 */
export function inputBoxEmpty(screen: string): boolean | null {
  const box = inputBox(screen);
  if (box === null || (!box.closed && !inputBoxShown(screen))) return null;
  if (box.above > 0 || box.below > 0) return false;
  return bare(box.closed ? box.lines.join("") : box.lines[0]!) === "";
}

/**
 * Whether nobody has typed in Claude Code's input box: it is empty, or its one
 * row is the example a fresh session shows there (`Try "…"`, one quoted part and
 * nothing after it), which goes away with the first character typed. False when the whole box is not on screen.
 */
export function inputBoxUntyped(screen: string): boolean {
  if (inputBoxEmpty(screen) === true) return true;
  const box = inputBox(screen);
  if (box === null || !box.closed || box.above > 0 || box.below > 0 || box.lines.length !== 1) return false;
  return /^Try\s"[^"]+"$/.test(box.lines[0]!.trim());
}

export type InputHold = "whole" | "partial" | "none" | "unseen";

/**
 * How much of `line` Claude Code's input box shows. "whole": the box begins
 * with the line's first EVIDENCE_CHARS characters, holds them no more often
 * than the line does, and ends with its last EVIDENCE_CHARS; in a box whose end
 * is not drawn, the last ones only have to be there. In a box whose first rows
 * are hidden, what shows is the line's end, at least EVIDENCE_CHARS characters
 * of it, and the hidden rows are as many as the rest of the line takes; with
 * rows hidden below, the box is never "whole". Only then may Enter go:
 * text in front of the line or after it, or a second copy, would be submitted
 * with it. "partial": either end is there, or as much of the line's last
 * characters as the hidden rows leave on screen. "none": a box is there and holds
 * neither. "unseen": the screen shows no input box, so where the line went is
 * not known. A long line wraps in the box, so both sides are compared with
 * whitespace and box-drawing characters removed.
 */
export function inputHolds(screen: string, line: string): InputHold {
  const box = inputBox(screen);
  if (box === null) return "unseen";
  const head = bare(line.slice(0, EVIDENCE_CHARS));
  if (head === "") return "none";
  const tail = bare(line.slice(-EVIDENCE_CHARS));
  const text = bare(box.lines.join(""));
  const copies = (where: string): number => where.split(head).length - 1;
  const ends = box.closed ? text.endsWith(tail) : text.includes(tail);
  const full = bare(line);
  const isLineEnd = box.above > 0 && text !== "" && full.endsWith(text);
  const whole =
    box.above > 0
      ? isLineEnd && text.length >= EVIDENCE_CHARS && hiddenIsLineBefore(box, line, full.length - text.length)
      : text.startsWith(head) && copies(text) === copies(full) && ends;
  if (whole && box.below === 0) return "whole";
  return isLineEnd || text.includes(head) || text.includes(tail) ? "partial" : "none";
}

/**
 * `inputHolds` for a caller that typed `line` and is about to press Enter.
 * `wasEmpty`: `inputBoxUntyped` was true right before the line was typed. Hidden rows
 * can hold a short text in front of the line that their number does not give
 * away, so in a clipped box "whole" needs that too. Anything else there is
 * "partial", never "none", because the hidden rows may hold the line.
 */
export function holdForEnter(screen: string, line: string, wasEmpty: boolean): InputHold {
  const hold = inputHolds(screen, line);
  if (!inputBoxClipped(screen)) return hold;
  return hold === "whole" && wasEmpty ? "whole" : "partial";
}

/**
 * Whether the text in Claude Code's input box is a beginning of `line` of at
 * least EVIDENCE_CHARS characters, or all of it, and nothing else, so that
 * clearing the box takes no other text. False for a shorter piece, which a
 * person may have typed, and for the line's end alone, which may stand behind
 * something. With the box's first rows hidden, at least EVIDENCE_CHARS characters
 * of the line must show, and the hidden rows must be as many as the line takes
 * in front of them; a few characters more in those rows do not show, so only a
 * box seen empty before the line was typed is safe to clear then. With rows hidden below, what they hold is not known: false.
 */
export function inputIsPartOf(screen: string, line: string): boolean {
  const box = inputBox(screen);
  if (box === null || box.below > 0 || line.length < EVIDENCE_CHARS) return false;
  const text = bare(box.lines.join(""));
  if (box.above > 0) {
    if (text.length < EVIDENCE_CHARS) return false;
    const full = bare(line);
    for (let at = full.indexOf(text); at >= 0; at = full.indexOf(text, at + 1)) if (hiddenIsLineBefore(box, line, at)) return true;
    return false;
  }
  return text.startsWith(bare(line.slice(0, EVIDENCE_CHARS))) && bare(line).startsWith(text);
}

/**
 * The screen above Claude Code's input box: every line before the last `❯` line,
 * or before the upper line of a box whose first rows are hidden; the whole
 * screen when it has neither.
 */
export function aboveInput(screen: string): string {
  const lines = screen.split("\n");
  const box = inputBox(screen);
  const at = box !== null && box.above > 0 ? box.top : lastInputLine(lines);
  return at < 0 ? screen : lines.slice(0, at).join("\n");
}

/** How many times `head` appears above the input box; 0 for an empty head. */
export function headCountAboveInput(screen: string, head: string): number {
  if (head === "") return 0;
  return aboveInput(screen).split(head).length - 1;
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
 * The file-name key for a pane id or a witness: every character outside [A-Za-z0-9] as `_<hex>`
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

/**
 * `<stateDir>/deliveries/<key>.lock/`, `<key>.cancel` and `<key>.json`. `name`
 * is the pane's witness, which stays while the pane moves and its id changes,
 * or the pane id for a stage that was given no witness.
 */
export function deliveryPaths(stateDir: string, name: string): { lock: string; cancel: string; state: string } {
  const base = join(stateDir, "deliveries", deliveryKey(name));
  return { lock: `${base}.lock`, cancel: `${base}.cancel`, state: `${base}.json` };
}

export type DeliveryPhase = "waiting" | "typing" | "typed" | "ended";
/**
 * `inInput`: whether text was left in the input box after a line that was not
 * sent, null when no box could be read. Only a stage that typed and did not
 * press Enter writes it.
 */
export type DeliveryState = { schema: 1; pane: string; pid: number; phase: DeliveryPhase; typed: boolean; outcome: string | null; inInput?: boolean | null; at: number };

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
  const inInput = typeof r.inInput === "boolean" || r.inInput === null ? { inInput: r.inInput } : {};
  return { schema: 1, pane: r.pane, pid: r.pid as number, phase: r.phase as DeliveryPhase, typed: r.typed, outcome: r.outcome as string | null, ...inInput, at: r.at };
}

/**
 * What a stage that was stopped at its time limit, `pid`, had done, from its
 * own record. "untyped" only when the record says so: a send that had begun,
 * or no record of that stage, counts as typed.
 */
export function stoppedStage(state: DeliveryState | null, pid: number): "untyped" | "typed" {
  if (state === null || state.pid !== pid || state.typed || state.phase === "typing") return "typed";
  return "untyped";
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

function typedAlready(outcome: string | null): string {
  return `the prompt was already typed (${outcome ?? "no outcome"}): do not type it again; read the pane`;
}

/**
 * No live stage holds the pane, so there is nothing to cancel, but the last
 * one's record, `last`, still says whether the prompt may be typed by hand.
 * `witnessRead`: the multiplexer named the pane's witness. Without it, a missing
 * record proves nothing: a pane that moved after its delivery has another id
 * than the record names.
 */
export function notRunningAnswer(pane: string, last: DeliveryState | null, witnessRead = true): CancelAnswer {
  const view = { pane, running: false, last: last?.outcome ?? null };
  if (last === null && !witnessRead) {
    return {
      code: 4,
      view: {
        ...view,
        error: "the multiplexer did not name the pane's witness, and no delivery record names the pane",
        message: "a delivery may have typed before the pane's id changed: read the pane before typing anything",
      },
    };
  }
  if (last === null) return { code: 0, view };
  if (last.phase !== "ended") {
    return { code: 4, view: { ...view, error: "the last delivery stopped without a result", message: "it may have typed: read the pane before typing anything" } };
  }
  return last.typed ? { code: 3, view: { ...view, typed: true, message: typedAlready(last.outcome) } } : { code: 0, view };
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
      view: { pane, cancelled: false, typed: true, outcome: own.outcome, message: typedAlready(own.outcome) },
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
