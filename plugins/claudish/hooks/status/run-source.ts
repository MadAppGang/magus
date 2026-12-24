// THE PORT. The mod's core (poll, wake, controls, band, pane) speaks to claudish only
// through this shape, in the mod's own vocabulary. Two adapters implement it:
// claudish-source.ts (runs and their feeds) and allowance-source.ts (the allowance report);
// nothing here names a claudish tool, mode, argument, capability or response field. Types only.

import type {
  ClaudishAllowancePart,
  ClaudishAllowanceView,
  ClaudishFeatures,
  ClaudishFrame,
  ClaudishPanelLine,
  ClaudishRunKind,
  ClaudishRunRef,
  ClaudishSlot,
  ClaudishSlotState,
  ClaudishViewer,
} from '../../types'

/** What the model's claudish tool call was, as observed after it ran. Engine envelope already stripped. */
export type CallSeen = {
  /** the engine's tool name, e.g. mcp__<server>__<tool> */
  tool: string
  /** the tool's own arguments only */
  args: Readonly<Record<string, unknown>>
  answer: {
    /** the result as the model reads it (text blocks joined) */
    text: string | null
    isError: boolean
  }
}

/** Only run starts matter to the core. Reads, cancels, judges and already-settled answers are 'other'. */
export type RecognizedCall =
  | { kind: 'start'; ref: ClaudishRunRef; label: string; taskType: string | null }
  /** a start answer that decodes but carries no per-start id: the server predates the contract */
  | { kind: 'precontract'; server: string; runKind: ClaudishRunKind; reason: string }
  /** a start answer that does not decode, or lacks its address or per-start id: one debug line */
  | { kind: 'unidentified'; reason: string }
  | { kind: 'other' }

/** What one feed (server × run kind) answered this tick. Facts, not policy: poll.ts decides support. */
export type FeedAnswer =
  /** the contract version 1, list capability present, answer decodes */
  | { kind: 'speaks'; version: 1; can: ClaudishFeatures }
  /** a declaration by the server, not a glitch: no contract version, or a non-contract error body */
  | { kind: 'precontract'; reason: string }
  /** the contract declared, but a version other than 1, or no list capability */
  | { kind: 'declines'; reason: string }
  /** not an error, but does not decode, or its row array is missing */
  | { kind: 'garbled'; reason: string }
  /** an error answer carrying the contract's error body (its code) */
  | { kind: 'refused'; code: string }
  /** the call rejected (transport, deny, protocol error) */
  | { kind: 'unanswered'; reason: string }

export type PollResult =
  /** viewers: who holds each slot's view, by slot id; present only where the feed reports it */
  | { kind: 'ok'; slots: ClaudishSlot[]; viewers?: Readonly<Record<string, ClaudishViewer>> }
  /** the feed spoke, but no row carries this run's per-start id (ref.token); or its row is too defective to list */
  | { kind: 'missing'; reason: string | null }

export type PollBatch = {
  /** key: feedKey(ref) = `${server}#${kind}` */
  feeds: ReadonlyMap<string, FeedAnswer>
  /** key: run id; only runs of feeds that answered 'speaks' */
  runs: ReadonlyMap<string, PollResult>
}

export type StopResult =
  /** changed = this call moved the slot to CANCELLED */
  | { kind: 'stopped'; changed: boolean }
  | { kind: 'failed'; reason: string }

export type CaptureResult =
  /** a screen with seq ≥ 1; final = the pane is closed; viewer: present only when the answer says who holds the view */
  | { kind: 'frame'; frame: ClaudishFrame; final: boolean; viewer?: ClaudishViewer }
  /** nothing new, or seq 0 (no frame yet, or a pane that never spawned) */
  | { kind: 'unchanged'; final: boolean; viewer?: ClaudishViewer }
  /** the run, session or slot is no longer retained */
  | { kind: 'gone' }
  /** any other error, a rejection, or an unparseable answer */
  | { kind: 'unavailable'; reason: string }

export type ResizeResult =
  /** the size claudish set, after its own clamping; viewer: present only when the answer says who holds the view */
  | { kind: 'resized'; cols: number; rows: number; viewer?: ClaudishViewer }
  /** the run, session or slot is no longer retained */
  | { kind: 'gone' }
  /** any other error (resize_unsupported included), a rejection, or an unparseable answer */
  | { kind: 'failed'; reason: string }

/** One scroll of a child's transcript: rows (negative toward older output), or back to its live bottom. */
export type ScrollMove = { by: number } | { to: 'end' }

export type ScrollResult =
  /** the keys reached the child; seq: the screen to capture since */
  | { kind: 'scrolled'; seq: number }
  /** the run, session or slot is no longer retained */
  | { kind: 'gone' }
  /** any other error (scroll_unavailable included: nothing was sent), a rejection, or an unparseable answer */
  | { kind: 'failed'; reason: string }

/** claudish's transcript cursor: opaque, passed back exactly as it came. */
export type TranscriptCursor = string | number

/** One transcript line as claudish sends it. cont: continues the previous line of the same kind (join with no separator). */
export type TranscriptLine = { kind: string; text: string; cont: boolean }

export type TranscriptResult =
  /** lines after the cursor asked with; more: more lines wait after `cursor`; final: nothing more will come */
  | { kind: 'lines'; cursor: TranscriptCursor; lines: TranscriptLine[]; more: boolean; final: boolean }
  /** the run, session or slot is no longer retained */
  | { kind: 'gone' }
  /** any other error, a rejection, or an unparseable answer */
  | { kind: 'failed'; reason: string }

export type ReplayOpenResult =
  /** the replay runs; it is addressed as a session, by this id; viewer: present only when the answer says who holds the view */
  | { kind: 'opened'; replayId: string; seq: number; viewer?: ClaudishViewer }
  /** the session has not finished letting go of its record yet (a slot is replayable a moment after it ends) */
  | { kind: 'notYet' }
  /** the run, session or slot is no longer retained */
  | { kind: 'gone' }
  /** any other error (replay_unavailable included), a rejection, or an unparseable answer */
  | { kind: 'failed'; reason: string }

/** A watched run as poll() needs it: the mod's run id and its ref. */
export type WatchedRun = { id: string; ref: ClaudishRunRef }

export type FetchSlot = { slot: string; state: ClaudishSlotState; asked: boolean }

/**
 * Which slice of the allowance report one ask is for: what the band row draws every time (accounts,
 * rate, gaps), or the forecast (accounts, refills, takeovers) its ruler marks. Each is one small
 * answer; the whole report is too large for one tool answer.
 */
export type AllowanceAsk = 'band' | 'forecast'

/** What one ask for the allowance report answered. Facts, not policy: allowance-poll.ts decides cadence and support. */
export type AllowanceAnswer =
  /** parts: the parts of the view this answer carries; absent = a whole report (every part) */
  | {
      kind: 'report'; view: ClaudishAllowanceView
      /** this claudish draws the forecast panel itself (drawPanel); never ask one that does not */
      draws: boolean
      parts?: readonly ClaudishAllowancePart[]
    }
  /** claudish has no report to give (no account pool), in its own words */
  | { kind: 'none'; reason: string }
  /** an error answer without the contract's error body: a claudish that predates the report (unknown tool) */
  | { kind: 'precontract'; reason: string }
  /** the contract declared, but a version other than 1, or no allowance capability */
  | { kind: 'declines'; reason: string }
  /** an error answer carrying the contract's error body (its code) */
  | { kind: 'refused'; code: string }
  /** not a JSON object, or a version 1 report that does not decode */
  | { kind: 'garbled'; reason: string }
  /** the call rejected (transport, timeout, a server not connected under that name) */
  | { kind: 'unanswered'; reason: string }

/**
 * What the forecast panel's drawing is asked for: the pane's width, its theme, and the session's model
 * spec, which says whose pool to draw (without it claudish draws the Claude pool).
 */
export type PanelAsk = { columns: number; appearance: 'light' | 'dark'; session: string }

/** What one ask for the forecast panel's drawing answered: claudish's own lines, or why there are none, as for the report. */
export type PanelAnswer =
  | { kind: 'drawn'; lines: ClaudishPanelLine[] }
  | Exclude<AllowanceAnswer, { kind: 'report' }>

/** The first server whose answer came from the contract, with that answer; null and the telling failure when none did. */
export type AllowanceResolution = { server: string | null; answer: AllowanceAnswer }

export type RunSource = {
  recognizeCall(call: CallSeen): RecognizedCall
  /** One list call per feed that has a watched run; answers keyed by feed and by run id. Several runs may
   *  share a ref.address (one path started twice); each is matched by its own ref.token, exactly. */
  poll(runs: readonly WatchedRun[]): Promise<PollBatch>
  /** The run's own record, kept where the run lives, as one observation: null when there is none that
   *  belongs to this run (absent, unreadable, written by another run, or naming no slot), and for a run
   *  that keeps no record. Never rejects. poll.ts asks only for a run its feed did not report this tick. */
  readRun(ref: ClaudishRunRef): Promise<PollResult | null>
  stop(ref: ClaudishRunRef, slot: string): Promise<StopResult>
  /** sinceSeq: the last seq drawn, 0 before the first frame. withSpans: ask for the child's colours;
   *  poll.ts passes the feed's can.spans, and nothing else may ask. */
  capture(ref: ClaudishRunRef, slot: string, sinceSeq: number, withSpans: boolean): Promise<CaptureResult>
  /** Sets the child's terminal size, so it draws to the Show panel's size. poll.ts calls it only
   *  where the feed's can.resize is true. */
  resize(ref: ClaudishRunRef, slot: string, cols: number, rows: number): Promise<ResizeResult>
  /** Scrolls the child's own transcript, as the person's wheel would. scroll.ts calls it only where
   *  the feed's can.scroll is true, with |by| at most SCROLL_MAX_ROWS. */
  scroll(ref: ClaudishRunRef, slot: string, move: ScrollMove): Promise<ScrollResult>
  /** The child's conversation as text lines after `since` (null: from the start). transcript.ts calls it
   *  only where the feed's can.transcript is true. Read only: nothing reaches the child. */
  transcript(ref: ClaudishRunRef, slot: string, since: TranscriptCursor | null): Promise<TranscriptResult>
  /** Resumes the finished child read only in a hidden pane. replay.ts calls it only where the feed's
   *  can.replay is true. Capture, resize and scroll then address it by a ref carrying the replay id. */
  replayOpen(ref: ClaudishRunRef, slot: string, size: { cols: number; rows: number } | null): Promise<ReplayOpenResult>
  /** Closes a replay. Never rejects: a replay already gone is closed. */
  replayClose(server: string, replayId: string): Promise<void>
  /** The wake text's line naming one run for the model: its label plus claudish's own address and id. */
  runLine(ref: ClaudishRunRef, label: string): string
  /** One sentence telling the model which call fetches these slots' results, or answers a waiting delegation. */
  fetchHint(ref: ClaudishRunRef, slots: readonly FetchSlot[]): string
  /** One slice of the allowance report (default: the band's), asked of one server. */
  allowance(server: string, ask?: AllowanceAsk): Promise<AllowanceAnswer>
  /** The forecast panel, drawn by claudish. allowance-poll.ts asks it only where the report's `draws` is true. */
  drawPanel(server: string, ask: PanelAsk): Promise<PanelAnswer>
  /** The band's slice, asked of each candidate server in order until one answers from the contract. */
  resolveAllowance(candidates: readonly string[]): Promise<AllowanceResolution>
}

/** What claudish-source.ts implements: everything but the allowance report and its panel. */
export type RunFeeds = Omit<RunSource, 'allowance' | 'drawPanel' | 'resolveAllowance'>
