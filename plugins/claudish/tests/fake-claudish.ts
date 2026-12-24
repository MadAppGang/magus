// The engine-kit fake of claudish (contract v1, sections A–E), and the test harness that
// stands beneath the plugin: `mcp.call` (the mod's calls), `tool.call` (the model's
// claudish calls), and the engine events the mod's effects reach (clock, ui.log,
// ui.toast, ui.status, ui.panes, prompt.submit, turn.start/complete, session.start/end and a state.set spy).
//
// Answers come from scenario.ts at the mocked clock's time. Every mod call is recorded
// in `calls`. Any server name other than the contract's two is denied, so a wrong
// spelling fails tests. Under `precontract` it answers what claudish 10.3.0 answered.
// `allowance_status` answers one of allowance-scenario.ts's variants (default: `unavailable`, no
// account pool, the commonest real install, so a run scenario draws no allowance row; WARN and the
// rest are opt-in), only under the server names in `allowanceServers`, so server resolution is exercised.

import type { McpToolResult, On, ToolCallResult, UiPane } from 'claude-code'
import { mock, type MockClock } from 'claude-code/testing'
import {
  CAPABILITIES,
  COLS,
  ROWS,
  PRECONTRACT_LIST_ERROR,
  REAP_MS,
  basename,
  contractError,
  frame,
  isTerminal,
  iso,
  mintRunId,
  endRecordOf,
  neverSpawned,
  precontractUnknownTool,
  seqAt,
  slotRow,
  type Json,
  type SlotControl,
} from './scenario'
import { allowanceReply, type AllowanceVariant } from './allowance-scenario'

export const SERVERS = ['plugin:claudish:claudish', 'claudish'] as const
export const TEAM_TOOL = 'mcp__plugin_claudish_claudish__team'
export const CREATE_TOOL = 'mcp__plugin_claudish_claudish__create_session'
export const CWD = '/w'
/** The home the fake answers for HOME, and Claude Code's config folder under it. */
export const FAKE_HOME = '/fake-home'
export const FAKE_CLAUDE_DIR = `${FAKE_HOME}/.claude`
/** Where the mod keeps its record of failed feed ticks, under Claude Code's config folder. */
export const STATUS_FEED_LOG = `${FAKE_CLAUDE_DIR}/claudish-status-feed.log`

/** One override of a list answer: a whole answer, an error text, or a rejection. */
export type ListOverride = { text: string; isError?: boolean } | { deny: string }

export type FakeOptions = {
  /** Optional view-protocol answers at the MCP boundary; unset preserves every existing fake path. */
  viewAnswer?: (call: Recorded) => ListOverride | undefined | Promise<ListOverride | undefined>
  /** answer as claudish 10.3.0 did */
  precontract?: boolean
  /** contract_version 2 on every list answer */
  version2?: boolean
  /** no "list" capability */
  declines?: boolean
  noCapture?: boolean
  noCancel?: boolean
  noSpans?: boolean
  /** omit the R7 resize capability; capture support is unchanged */
  noResize?: boolean
  /** a resize answers this ContractError code without changing the requested size */
  resizeError?: string
  /** opt in to scroll on list answers; absent by default for existing tests */
  listScroll?: boolean
  /** opt in to transcript on list answers; absent by default for existing tests */
  listTranscript?: boolean
  /** the n-th (1-based, per target) transcript answer; may hold, fail or reject at the MCP boundary */
  transcriptAnswer?: (call: Recorded, n: number) => ListOverride | undefined | Promise<ListOverride | undefined>
  /** Replay routes and list capability are opt-in; existing scenarios remain unchanged. */
  listReplay?: boolean
  /** Per original target, 1-based; undefined uses the normal successful open. May hold or reject. */
  replayOpenAnswer?: (call: Recorded, n: number) => ListOverride | undefined | Promise<ListOverride | undefined>
  /** Per replay, 1-based; undefined serves its current screen, unchanged after since_seq catches up. */
  replayCaptureAnswer?: (call: Recorded, n: number) => ListOverride | undefined | Promise<ListOverride | undefined>
  /** optional per-test delegation identity; existing tests keep the original generated ids */
  sessionId?: (n: number) => string
  /** a scroll answers this ContractError code, without moving its screen */
  scrollError?: string
  /** reject a scroll at the MCP boundary */
  denyScroll?: string
  /** hold a scroll response; calls are recorded before this gate */
  beforeScroll?: (call: Recorded) => Promise<void> | void
  /** the n-th (1-based) list call of a kind: answer this instead, or undefined to answer normally */
  listAnswer?: (n: number, kind: 'runs' | 'sessions') => ListOverride | undefined
  /** rewrite a slot row before it is listed (a defective entry) */
  rowPatch?: (row: Json) => Json
  /** a team start answers its run already SETTLED */
  startSettled?: boolean
  /** a team start answer without run.path */
  noRunPath?: boolean
  /** models per team start (default four) */
  models?: readonly string[]
  /** awaited before a list call is answered (to hold a list answer) */
  beforeList?: () => Promise<void> | void
  /** awaited before the model's claudish call is answered (to hold a start answer) */
  beforeModelCall?: (args: Json) => Promise<void> | void
  /** capture answers: a rejection, retention over (unknown_run / unknown_session), or never `final` */
  rejectCapture?: boolean
  captureGone?: boolean
  neverFinal?: boolean
  /** slots whose pane never spawned (capture answers seq 0, final) */
  noPane?: readonly string[]
  /** a cancel answers this ContractError code instead of cancelling */
  cancelError?: string
  /** a cancel answers changed:true but the slot keeps running (a stall) */
  cancelNoEffect?: boolean
  /** a cancel is refused before it reaches claudish (the person answered No in Claude Code's dialog): mcp.call rejects */
  denyCancel?: string
  /** the person's Claude Code theme, as `$.config.list` answers its `theme` row; absent: no theme row */
  theme?: string
  /** the custom themes under FAKE_CLAUDE_DIR/themes, by name: what `$.fs.read` answers for `<name>.json`; any other theme file is missing */
  themeFiles?: Record<string, string>
  /** what `$.env.get` answers for TERM_THEME, COLORFGBG, TMUX_PANE, HERDR_PANE_ID and HERDR_ENV; unset by default, so the machine's own never leaks in */
  env?: { TERM_THEME?: string; COLORFGBG?: string; TMUX_PANE?: string; HERDR_PANE_ID?: string; HERDR_ENV?: string }
  /**
   * what `$.env.get` answers for CLAUDISH_ACTIVE_MODEL_NAME, the model claudish launched the session
   * with (default `cx@gpt-test`, a session on the Codex pool); null: unset, a plain Claude Code session
   */
  activeModel?: string | null
  /** build the captured screen instead of scenario.frame (lines and spans as the contract sends them) */
  frame?: (args: { seq: number; model: string; slot: string; final: boolean; spans: boolean }) => Json
  /**
   * what allowance_status answers (default 'unavailable', no account pool; under `precontract`, 'unknown-tool-error'), or a function
   * of the n-th (1-based) allowance_status call and its server. A test may reassign it to change the answer.
   */
  allowance?: AllowanceVariant | ((n: number, server: string) => AllowanceVariant)
  /** the server names allowance_status answers under (default both); under any other the call rejects, as an unconnected server's does */
  allowanceServers?: readonly string[]
  /** the ISO time the harness's clock starts at (default 2026-10-07 00:00 UTC), for an answer whose times must be near */
  now?: string
  /** list answers announce the `allowance` capability (default: they do not, as claudish before 14.5) */
  listAllowance?: boolean
  /** awaited before an allowance_status call is answered (to hold it, as claudish's cold evaluation does) */
  beforeAllowance?: () => Promise<void> | void
}

export type FakeSlot = { slot: string; model: string; control: SlotControl; noPane: boolean; finalFrame: boolean }
export type FakeRun = { runId: string; path: string; startedAt: number; slots: FakeSlot[]; hidden: boolean }
export type FakeSession = { id: string; model: string; startedAt: number; control: SlotControl; noPane: boolean }
export type Recorded = { server: string; tool: string; args: Json; at: number }
/** The external fake's allocated processes, including closed ones for leak assertions. */
export type FakeReplay = {
  id: string; server: string; model: string; slot: string
  seq: number; cols: number; rows: number; closed: boolean
}

export type Fake = {
  readonly options: FakeOptions
  readonly runs: FakeRun[]
  readonly sessions: FakeSession[]
  readonly replays: FakeReplay[]
  /** every call the mod made through mcp.call */
  readonly calls: Recorded[]
  /** set a slot's state (any word) from now */
  set(runOrSession: string, slot: string, state: string, reason?: string | null, extra?: Partial<SlotControl>): void
  /** forget every run and session, as a server restart does */
  restart(): void
  listCalls(kind?: 'runs' | 'sessions'): Recorded[]
  captureCalls(): Recorded[]
  resizeCalls(): Recorded[]
  scrollCalls(): Recorded[]
  transcriptCalls(): Recorded[]
  replayOpenCalls(): Recorded[]
  replayCloseCalls(): Recorded[]
  cancelCalls(): Recorded[]
  /** every allowance_status call the mod made, on any server */
  allowanceCalls(): Recorded[]
  /** hold every cancel answer until release() */
  holdCancels(): { release(): void }
}

export type SubmitAnswer = { text: string } | { drop: string }

export type Opened = { id: string; title: string | undefined; columns: number | undefined; rows?: number; closeOnEscape?: boolean }

export type Harness = {
  clock: MockClock
  /** every ui.open and ui.close the plugin made */
  opens: Opened[]
  closes: string[]
  /** every ui.panes, ui.open and ui.close the plugin made, in the order they reached the engine */
  uiCalls: ('panes' | 'open' | 'close')[]
  fake: Fake
  debug: string[]
  toasts: string[]
  statuses: (string | undefined)[]
  /** every prompt the engine accepted from the plugin */
  submits: string[]
  /** every prompt the plugin submitted, accepted or dropped */
  attempts: string[]
  /** how prompt.submit answers; a test may replace it (to drop, or to hold the answer) */
  submitAnswer: (text: string) => SubmitAnswer | Promise<SubmitAnswer>
  /** the plugin's last written value per `key` (or `key/id` for a family member) */
  state: Map<string, unknown>
  /** one state.set per write: [key, value] */
  writes: [string, unknown][]
  /** answer ui.panes with these */
  panes: UiPane[]
  /** what ui.panes answers; a test may replace it (to hold or throw) */
  panesAnswer: () => Promise<UiPane[]> | UiPane[]
  /** a state.set whose key this answers true for misses (isSet false: another write beat it), as contention does */
  failWrite: ((key: string) => boolean) | null
  /**
   * The files `$.fs.read` answers under CWD and FAKE_CLAUDE_DIR, by absolute path (a run's
   * `<path>/status.json`, the mod's own log), and every `$.fs.write` there lands here too.
   * Any other path under those folders is missing, so the machine's own disk is never read.
   */
  files: Map<string, string>
  /** every `$.fs.write` under CWD or FAKE_CLAUDE_DIR, in order */
  fileWrites: { path: string; text: string }[]
}

/**
 * A run's own record as claudish writes it at `<path>/status.json`: its run id and one entry
 * per slot under `models`. `states` sets a slot's state (default: what the fake slot shows);
 * `runId` overrides the record's id (a different run that wrote the same path). `activeAt`: when
 * each live slot was last active (default: the run's start, a record that never advances).
 */
export function statusJson(run: FakeRun, states: Record<string, string> = {}, runId: string = run.runId, activeAt: number = run.startedAt): string {
  const models = Object.fromEntries(run.slots.map(s => {
    const state = states[s.slot] ?? s.control.state
    return [s.slot, {
      model: s.model, provider: 'Fake', state,
      tokensIn: 100, tokensOut: 10, toolCalls: 1, turnsCompleted: 1,
      startedAt: iso(run.startedAt), lastActivityAt: iso(isTerminal(state) ? run.startedAt : activeAt),
      ...(isTerminal(state) ? { completedAt: iso(run.startedAt + 1000) } : {}),
    }]
  }))
  return JSON.stringify({ startedAt: iso(run.startedAt), runId, kind: 'run', models })
}

/** What the engine draws of its own at a site the plugin passes on (a stand-in, recognisable by key). */
export const ENGINE_DRAWING = { type: 'Box', props: { key: 'engine-own' }, children: [] }

/**
 * A drawing as the engine's own stand-in compares: Claude Code 2.1.299's kit stamps the plugin that
 * drew an element (`part: { plugin }`), and the stand-in is drawn by this harness's `test` plugin.
 * Only that stamp is removed; any other plugin's stamp (claudish's) stays, so its drawing never equals the stand-in.
 */
export function engineOwn(tree: unknown): unknown {
  if (!tree || typeof tree !== 'object') return tree
  const { part, ...rest } = tree as { part?: { plugin?: unknown } }
  return part !== undefined && part.plugin === 'test' && Object.keys(part).length === 1 ? rest : tree
}

const SLOT_IDS = ['01', '02', '03', '04', '05', '06', '07', '08']

function text(body: unknown, isError = false): McpToolResult {
  return { content: [{ type: 'text', text: typeof body === 'string' ? body : JSON.stringify(body) }], isError }
}

function meta(o: FakeOptions): Json {
  // Keep the historical golden examples unchanged; scroll and transcript are opt-in on live lists.
  const caps = [...CAPABILITIES, 'resize', ...(o.listAllowance ? ['allowance'] : []), ...(o.listScroll ? ['scroll'] : []),
    ...(o.listTranscript ? ['transcript'] : []), ...(o.listReplay ? ['replay'] : [])].filter(c =>
    !(o.declines && c === 'list')
    && !(o.noCapture && (c === 'capture' || c === 'capture_since_seq' || c === 'capture_spans'))
    && !(o.noCancel && c === 'cancel')
    && !(o.noSpans && c === 'capture_spans')
    && !(o.noResize && c === 'resize'))
  return { contract_version: o.version2 ? 2 : 1, capabilities: caps }
}

function absolute(path: unknown): string {
  const p = typeof path === 'string' ? path : 'run'
  const abs = p.startsWith('/') ? p : `${CWD}/${p}`
  return abs.replace(/\/+$/, '')
}

/** The fake claudish world, beneath the plugin. */
export function fakeClaudish(on: On, clock: MockClock, options: FakeOptions = {}): Fake {
  const runs: FakeRun[] = []
  const sessions: FakeSession[] = []
  const calls: Recorded[] = []
  const listCount = { runs: 0, sessions: 0 }
  let allowanceCount = 0
  const sizes = new Map<string, { cols: number; rows: number }>()
  // A scroll repaints even when mock time has not moved. No viewport/depth policy lives in the fake.
  const scrollSeqs = new Map<string, number>()
  const transcriptCounts = new Map<string, number>()
  const replays: FakeReplay[] = []
  const replayOpens = new Map<string, number>()
  const replayCaptures = new Map<string, number>()
  let replaySerial = 0
  let starts = 0
  let gate: Promise<void> | null = null

  const now = () => clock.now()

  function runRow(run: FakeRun): Json {
    const t = now()
    const slots = run.slots.map(s => {
      const row = slotRow({ slot: s.slot, model: s.model, startedAt: run.startedAt, now: t, control: s.control, pane: s.noPane ? null : undefined })
      return options.rowPatch ? options.rowPatch(row) : row
    })
    const settled = run.slots.every(s => isTerminal(s.control.state))
    const finished = settled ? Math.max(...run.slots.map(s => s.control.at)) : null
    return {
      run_id: run.runId,
      path: run.path,
      kind: 'run',
      started_at: iso(run.startedAt),
      finished_at: finished === null ? null : iso(finished),
      state: settled ? 'SETTLED' : 'ACTIVE',
      outcome: settled ? (run.slots.every(s => s.control.state === 'COMPLETED') ? 'ok' : 'partial') : null,
      slots,
    }
  }

  function sessionRow(s: FakeSession): Json {
    const row = slotRow({ slot: s.id, model: s.model, startedAt: s.startedAt, now: now(), control: s.control, pane: s.noPane ? null : undefined })
    const patched = options.rowPatch ? options.rowPatch(row) : row
    return {
      ...patched,
      session_id: s.id,
      started_at: iso(s.startedAt),
      completed_at: isTerminal(s.control.state) ? iso(s.control.at) : null,
      elapsed_seconds: Math.floor((now() - s.startedAt) / 1000),
    }
  }

  function findSlot(key: string, slot: string): { control: SlotControl } | undefined {
    const run = runs.find(r => r.runId === key || r.path === key)
    if (run) return run.slots.find(s => s.slot === slot)
    return sessions.find(s => s.id === key)
  }

  function cancelSlot(target: { control: SlotControl }): { state: string; changed: boolean } {
    if (isTerminal(target.control.state)) return { state: target.control.state, changed: false }
    if (options.cancelNoEffect) return { state: 'CANCELLED', changed: true }
    target.control = { state: 'CANCELLED', reason: 'cancelled', at: now() }
    return { state: 'CANCELLED', changed: true }
  }

  function capture(key: string, startedAt: number, model: string, slot: string, control: SlotControl, noPane: boolean, args: Json): McpToolResult {
    if (noPane || options.noPane?.includes(slot)) return text(neverSpawned())
    const seq = Math.max(seqAt(startedAt, now(), control), scrollSeqs.get(key) ?? 0)
    const final = !options.neverFinal && isTerminal(control.state) && now() - control.at >= REAP_MS
    if (args.since_seq === seq) return text({ unchanged: true, seq, final })
    return text((options.frame ?? frame)({ seq, model, slot, final, spans: args.spans === true }))
  }

  /** Resize replies model the protocol; captured screen content stays under options.frame's control. */
  function resize(key: string, startedAt: number, control: SlotControl, args: Json): Json {
    const cols = Math.max(80, Number(args.cols))
    const rows = Math.max(24, Number(args.rows))
    const before = sizes.get(key) ?? { cols: COLS, rows: ROWS }
    const changed = before.cols !== cols || before.rows !== rows
    sizes.set(key, { cols, rows })
    return { cols, rows, changed, seq: seqAt(startedAt, now(), control) }
  }

  /** The variant the n-th allowance_status call answers on this server. */
  function allowanceVariant(n: number, server: string): AllowanceVariant {
    const v = options.allowance
    if (typeof v === 'function') return v(n, server)
    return v ?? (options.precontract ? 'unknown-tool-error' : 'unavailable')
  }

  // ── the mod's calls ─────────────────────────────────────────────────────────
  on('mcp.call', async ($, e) => {
    const args = (e.args ?? {}) as Json
    calls.push({ server: e.server, tool: e.tool, args, at: now() })
    if (!(SERVERS as readonly string[]).includes(e.server)) return { deny: `unknown server ${e.server}` }

    if (options.viewAnswer) {
      const answer = await options.viewAnswer({ server: e.server, tool: e.tool, args, at: now() })
      if (answer) return 'deny' in answer ? { deny: answer.deny } : { value: text(answer.text, answer.isError === true) }
    }

    if (e.tool === 'allowance_status') {
      await options.beforeAllowance?.()
      if (!(options.allowanceServers ?? SERVERS).includes(e.server)) return { deny: `no MCP server connected as ${e.server}` }
      allowanceCount += 1
      const reply = allowanceReply(allowanceVariant(allowanceCount, e.server), args)
      return 'reject' in reply ? { deny: reply.reject } : { value: text(reply.text, reply.isError) }
    }

    if ((e.tool === 'team' && args.mode === 'list') || e.tool === 'list_sessions') await options.beforeList?.()
    if (e.tool === 'team' && args.mode === 'list') {
      listCount.runs += 1
      const o = options.listAnswer?.(listCount.runs, 'runs')
      if (o) return 'deny' in o ? { deny: o.deny } : { value: text(o.text, o.isError === true) }
      if (options.precontract) return { value: text(PRECONTRACT_LIST_ERROR, true) }
      return { value: text({ ...meta(options), runs: runs.filter(r => !r.hidden).map(runRow) }) }
    }
    if (e.tool === 'list_sessions') {
      listCount.sessions += 1
      const o = options.listAnswer?.(listCount.sessions, 'sessions')
      if (o) return 'deny' in o ? { deny: o.deny } : { value: text(o.text, o.isError === true) }
      const rows = sessions.filter(s => args.include_completed === true || !isTerminal(s.control.state)).map(sessionRow)
      if (options.precontract) return { value: text({ sessions: rows }) }
      return { value: text({ ...meta(options), sessions: rows }) }
    }
    // Replay requests are a separate external namespace, never ordinary session rows.
    if (options.listReplay && !options.precontract) {
      const call: Recorded = { server: e.server, tool: e.tool, args, at: now() }
      if (e.tool === 'replay_session' || (e.tool === 'team' && args.mode === 'replay')) {
        const run = e.tool === 'team' ? runs.find(r => r.runId === args.run_id && r.path === args.path) : undefined
        if (e.tool === 'team' && !run) return { value: text(contractError('unknown_run', 'no such run'), true) }
        const target = run ? run.slots.find(s => s.slot === args.slot) : sessions.find(s => s.id === args.session_id)
        if (!target) return { value: text(contractError(run ? 'unknown_slot' : 'unknown_session', 'not retained'), true) }
        if (!isTerminal(target.control.state)) return { value: text(contractError('replay_unavailable', 'session is still live'), true) }
        const key = JSON.stringify([e.server, run?.runId ?? args.session_id, run ? args.slot : null])
        const n = (replayOpens.get(key) ?? 0) + 1
        replayOpens.set(key, n)
        const override = await options.replayOpenAnswer?.(call, n)
        if (override && 'deny' in override) return { deny: override.deny }
        const id = 'replay-' + (++replaySerial) + '-' + (run?.runId ?? String(args.session_id)) + '-' + String(args.slot ?? '')
        const answer = override ?? { text: JSON.stringify({ replay_id: id, seq: 0 }) }
        // Record resources only for an actual successful allocation, not error-shaped answers.
        if (!answer.isError) {
          let body: unknown
          try { body = JSON.parse(answer.text) } catch { body = null }
          if (body && typeof body === 'object' && 'replay_id' in body && typeof body.replay_id === 'string') {
            replays.push({
              id: body.replay_id, server: e.server, model: target.model,
              slot: run ? String(args.slot) : String(args.session_id),
              seq: 1, cols: Number(args.cols ?? 120), rows: Number(args.rows ?? 30), closed: false,
            })
          }
        }
        return { value: text(answer.text, answer.isError === true) }
      }
      if (e.tool === 'close_replay') {
        const replay = replays.find(r => r.id === args.replay_id && r.server === e.server)
        if (replay) replay.closed = true
        return { value: text({ closed: true }) }
      }
      const replay = replays.find(r => r.id === args.session_id && r.server === e.server)
      if (replay && ['capture_session', 'resize_session', 'scroll_session'].includes(e.tool)) {
        if (replay.closed) return { value: text(contractError('unknown_session', 'replay is closed'), true) }
        if (e.tool === 'capture_session') {
          const n = (replayCaptures.get(replay.id) ?? 0) + 1
          replayCaptures.set(replay.id, n)
          const answer = await options.replayCaptureAnswer?.(call, n)
          if (answer) return 'deny' in answer ? { deny: answer.deny } : { value: text(answer.text, answer.isError === true) }
          if (args.since_seq === replay.seq) return { value: text({ unchanged: true, seq: replay.seq, final: false }) }
          return { value: text({
            seq: replay.seq, cols: replay.cols, rows: replay.rows, final: false, cursor: null,
            lines: Array.from({ length: replay.rows }, (_, i) => i === 0 ? 'REPLAY ' + replay.model + ' seq ' + replay.seq : ''),
          }) }
        }
        if (e.tool === 'resize_session') {
          if (typeof args.cols !== 'number' || !Number.isFinite(args.cols) || args.cols <= 0
            || typeof args.rows !== 'number' || !Number.isFinite(args.rows) || args.rows <= 0) {
            return { value: text(contractError('invalid_args', 'resize requires positive numeric dimensions'), true) }
          }
          const changed = replay.cols !== args.cols || replay.rows !== args.rows
          replay.cols = args.cols
          replay.rows = args.rows
          if (changed) replay.seq += 1
          return { value: text({ cols: replay.cols, rows: replay.rows, changed, seq: replay.seq }) }
        }
        await options.beforeScroll?.(call)
        if (options.denyScroll !== undefined) return { deny: options.denyScroll }
        if (options.scrollError) return { value: text(contractError(options.scrollError, 'scroll refused'), true) }
        const by = Object.prototype.hasOwnProperty.call(args, 'by')
        const to = Object.prototype.hasOwnProperty.call(args, 'to')
        if (by === to || (by && (typeof args.by !== 'number' || !Number.isInteger(args.by)
          || args.by === 0 || Math.abs(args.by) > 200)) || (to && args.to !== 'end')) {
          return { value: text(contractError('invalid_args', 'scroll requires bounded by or to:end'), true) }
        }
        const seq = replay.seq++
        return { value: text({ session_id: replay.id, seq }) }
      }
    }
    if (options.precontract && (e.tool === 'capture_session' || (e.tool === 'team' && args.mode === 'capture'))) {
      return { value: text(e.tool === 'team' ? 'Error: Unknown mode: capture' : precontractUnknownTool(e.tool), true) }
    }
    if ((e.tool === 'team' && args.mode === 'transcript') || e.tool === 'transcript_session') {
      if (options.precontract) return { value: text(e.tool === 'team' ? 'Error: Unknown mode: transcript' : precontractUnknownTool(e.tool), true) }
      const run = e.tool === 'team' ? runs.find(r => r.runId === args.run_id && r.path === args.path) : undefined
      if (e.tool === 'team' && !run) return { value: text(contractError('unknown_run', 'no such run'), true) }
      const target = run ? run.slots.find(s => s.slot === args.slot) : sessions.find(s => s.id === args.session_id)
      if (!target) return { value: text(contractError(run ? 'unknown_slot' : 'unknown_session', 'not retained'), true) }
      const key = JSON.stringify([e.server, e.tool, run?.runId ?? args.session_id, run ? args.slot : null])
      const n = (transcriptCounts.get(key) ?? 0) + 1
      transcriptCounts.set(key, n)
      const override = await options.transcriptAnswer?.({ server: e.server, tool: e.tool, args, at: now() }, n)
      if (override) return 'deny' in override ? { deny: override.deny } : { value: text(override.text, override.isError === true) }
      return { value: text({
        ...(run ? { run_id: run.runId, path: run.path, slot: args.slot } : { session_id: args.session_id }),
        cursor: 'empty', lines: [], more: false, final: isTerminal(target.control.state),
      }) }
    }
    if ((e.tool === 'team' && args.mode === 'cancel') || e.tool === 'cancel_session') {
      if (gate) await gate
      if (options.denyCancel !== undefined) return { deny: options.denyCancel }
      if (options.cancelError) return { value: text(contractError(options.cancelError, 'cancel refused'), true) }
    }
    if (e.tool === 'team' && args.mode === 'cancel') {
      const run = runs.find(r => r.runId === args.run_id && r.path === args.path)
      if (!run) return { value: text(contractError('unknown_run', 'no such run'), true) }
      const targets = typeof args.slot === 'string' ? run.slots.filter(s => s.slot === args.slot) : run.slots
      if (targets.length === 0) return { value: text(contractError('unknown_slot', 'no such slot'), true) }
      const results = targets.map(s => ({ slot: s.slot, ...cancelSlot(s) }))
      return { value: text({ run_id: run.runId, path: run.path, results }) }
    }
    if (e.tool === 'cancel_session') {
      const s = sessions.find(x => x.id === args.session_id)
      if (!s) return { value: text(contractError('unknown_session', 'no such session'), true) }
      return { value: text({ session_id: s.id, ...cancelSlot(s) }) }
    }
    if ((e.tool === 'team' && args.mode === 'resize') || e.tool === 'resize_session') {
      if (options.precontract) return { value: text(e.tool === 'team' ? 'Error: Unknown mode: resize' : precontractUnknownTool(e.tool), true) }
      if (options.resizeError) return { value: text(contractError(options.resizeError, 'resize refused'), true) }
      if (typeof args.cols !== 'number' || !Number.isFinite(args.cols)
        || typeof args.rows !== 'number' || !Number.isFinite(args.rows)) {
        return { value: text(contractError('invalid_args', 'resize requires numeric cols and rows'), true) }
      }
      if (e.tool === 'team') {
        const run = runs.find(r => r.runId === args.run_id && r.path === args.path)
        if (!run) return { value: text(contractError('unknown_run', 'no such run'), true) }
        const s = run.slots.find(x => x.slot === args.slot)
        if (!s) return { value: text(contractError('unknown_slot', 'no such slot'), true) }
        return { value: text({ run_id: run.runId, path: run.path, slot: s.slot,
          ...resize(`${run.runId}/${s.slot}`, run.startedAt, s.control, args) }) }
      }
      const s = sessions.find(x => x.id === args.session_id)
      if (!s) return { value: text(contractError('unknown_session', 'no such session'), true) }
      return { value: text({ session_id: s.id, ...resize(s.id, s.startedAt, s.control, args) }) }
    }
    if ((e.tool === 'team' && args.mode === 'scroll') || e.tool === 'scroll_session') {
      await options.beforeScroll?.({ server: e.server, tool: e.tool, args, at: now() })
      if (options.precontract) return { value: text(e.tool === 'team' ? 'Error: Unknown mode: scroll' : precontractUnknownTool(e.tool), true) }
      if (options.denyScroll !== undefined) return { deny: options.denyScroll }
      if (options.scrollError) return { value: text(contractError(options.scrollError, 'scroll refused'), true) }
      const by = Object.prototype.hasOwnProperty.call(args, 'by')
      const to = Object.prototype.hasOwnProperty.call(args, 'to')
      if (by === to || (by && (typeof args.by !== 'number' || !Number.isInteger(args.by) || args.by === 0 || Math.abs(args.by) > 200))
        || (to && args.to !== 'end')) {
        return { value: text(contractError('invalid_args', 'scroll requires by (nonzero integer, at most 200 rows) or to:end'), true) }
      }
      const run = e.tool === 'team' ? runs.find(r => r.runId === args.run_id && r.path === args.path) : undefined
      if (e.tool === 'team' && !run) return { value: text(contractError('unknown_run', 'no such run'), true) }
      const s = run ? run.slots.find(s => s.slot === args.slot) : sessions.find(s => s.id === args.session_id)
      if (!s) return { value: text(contractError(run ? 'unknown_slot' : 'unknown_session', 'not retained'), true) }
      if (s.noPane || options.noPane?.includes(run ? String(args.slot) : String(args.session_id))
        || s.control.state === 'STARTING' || isTerminal(s.control.state)) {
        return { value: text(contractError('scroll_unavailable', 'pane cannot scroll now'), true) }
      }
      const key = run ? `${run.runId}/${args.slot}` : String(args.session_id)
      const startedAt = run ? run.startedAt : (s as FakeSession).startedAt
      const seq = Math.max(seqAt(startedAt, now(), s.control), scrollSeqs.get(key) ?? 0)
      scrollSeqs.set(key, seq + 1)
      return { value: text(run
        ? { run_id: run.runId, path: run.path, slot: args.slot, seq }
        : { session_id: args.session_id, seq }) }
    }
    if ((e.tool === 'team' && args.mode === 'capture') || e.tool === 'capture_session') {
      if (options.rejectCapture) return { deny: 'capture rejected' }
      if (options.captureGone) return { value: text(contractError(e.tool === 'team' ? 'unknown_run' : 'unknown_session', 'retention over'), true) }
    }
    if (e.tool === 'team' && args.mode === 'capture') {
      const run = runs.find(r => r.runId === args.run_id && r.path === args.path)
      if (!run) return { value: text(contractError('unknown_run', 'no such run'), true) }
      const s = run.slots.find(x => x.slot === args.slot)
      if (!s) return { value: text(contractError('unknown_slot', 'no such slot'), true) }
      return { value: capture(`${run.runId}/${s.slot}`, run.startedAt, s.model, s.slot, s.control, s.noPane, args) }
    }
    if (e.tool === 'capture_session') {
      const s = sessions.find(x => x.id === args.session_id)
      if (!s) return { value: text(contractError('unknown_session', 'no such session'), true) }
      return { value: capture(s.id, s.startedAt, s.model, s.id, s.control, s.noPane, args) }
    }
    return { value: text(contractError('invalid_args', `fake has no ${e.tool} ${String(args.mode ?? '')}`), true) }
  })

  // ── the model's calls (beneath the plugin's tool.call observer) ─────────────
  on('tool.call', async ($, e): Promise<ToolCallResult> => {
    const m = /^mcp__(plugin_claudish_claudish|claudish|[a-z_]+)__([a-z_]+)$/.exec(String(e.tool))
    const verb = m?.[2]
    const args = e as unknown as Json
    await options.beforeModelCall?.(args)
    const answer = (body: unknown, isError = false): ToolCallResult => {
      const t = typeof body === 'string' ? body : JSON.stringify(body)
      return isError ? { isError: true, result: t, text: t } : { result: body, text: t }
    }
    if (verb === 'team' && (args.mode === 'run' || args.mode === 'run-and-judge')) {
      const path = absolute(args.path)
      if (runs.some(r => r.path === path && !r.slots.every(s => isTerminal(s.control.state)))) {
        return answer(`Error: invalid_args: a run at ${path} is still active`, true)
      }
      starts += 1
      const teamSessionId = basename(path)
      const startedAt = now()
      const runId = mintRunId(teamSessionId, startedAt, starts)
      const models = (Array.isArray(args.models) ? args.models : options.models ?? ['gpt-6.1-sol', 'kimi-k3', 'grok-4.6', 'glm-5.3']) as string[]
      const run: FakeRun = {
        runId, path, startedAt, hidden: false,
        slots: models.map((model, i) => ({
          slot: SLOT_IDS[i] ?? String(i + 1).padStart(2, '0'),
          model,
          control: { state: options.startSettled ? 'COMPLETED' : 'RUNNING', reason: null, at: startedAt },
          noPane: false,
          finalFrame: false,
        })),
      }
      runs.push(run)
      const slots = Object.fromEntries(run.slots.map(s => [s.model, s.slot]))
      if (options.precontract) {
        return answer({ started: true, team_session_id: teamSessionId, session_path: path, slots, next: {}, note: '' })
      }
      const row = runRow(run)
      if (options.noRunPath) delete row.path
      return answer({ started: true, run_id: runId, team_session_id: teamSessionId, session_path: path, monitor_record: endRecordOf(runId), slots, run: row, next: {}, note: '' })
    }
    if (verb === 'create_session') {
      starts += 1
      const id = options.sessionId?.(starts) ?? `${(0xa1b2c3d4 + starts).toString(16)}-0000-4000-8000-${String(starts).padStart(12, '0')}`
      const startedAt = now()
      const prompt = typeof args.prompt === 'string' && args.prompt.length > 0
      sessions.push({
        id, model: typeof args.model === 'string' ? args.model : 'haiku-4.5', startedAt, noPane: false,
        control: { state: prompt ? 'RUNNING' : 'AWAITING_INPUT', reason: null, at: startedAt, turnsCompleted: 0, activity: prompt ? undefined : null },
      })
      return options.precontract ? answer({ session_id: id, status: 'starting' }) : answer({ session_id: id, state: 'STARTING' })
    }
    if (verb === 'send_input') {
      const s = sessions.find(x => x.id === args.session_id)
      if (s && !isTerminal(s.control.state)) s.control = { ...s.control, state: 'RUNNING', at: now(), activity: undefined }
      return answer({ session_id: args.session_id, sent: true })
    }
    if (verb === 'team' && args.mode === 'cancel') {
      const run = runs.find(r => r.path === absolute(args.path) && (args.run_id === undefined || r.runId === args.run_id))
      const targets = run ? run.slots.filter(s => args.slot === undefined || s.slot === args.slot) : []
      return answer({ run_id: run?.runId, path: run?.path, results: targets.map(s => ({ slot: s.slot, ...cancelSlot(s) })) })
    }
    if (verb === 'team') {
      const run = [...runs].reverse().find(r => r.path === absolute(args.path))
      return answer(run ? { ...meta(options), run: runRow(run) } : { note: 'no run' })
    }
    if (verb === 'allowance_status') {
      // The model's own call: answered as the mod's is, but not counted among the mod's calls.
      const reply = allowanceReply(allowanceVariant(allowanceCount + 1, m?.[1] === 'claudish' ? 'claudish' : 'plugin:claudish:claudish'), args)
      return 'reject' in reply ? answer(reply.reject, true) : answer(reply.text, reply.isError)
    }
    return answer({ ok: true })
  })

  return {
    options,
    runs,
    sessions,
    replays,
    calls,
    set(key, slot, state, reason = null, extra = {}) {
      const target = findSlot(key, slot)
      if (!target) throw new Error(`fake: no slot ${key}/${slot}`)
      target.control = { ...target.control, ...extra, state, reason, at: now() }
    },
    restart() {
      runs.splice(0, runs.length)
      sessions.splice(0, sessions.length)
      sizes.clear()
      scrollSeqs.clear()
      transcriptCounts.clear()
      replays.splice(0)
      replayOpens.clear()
      replayCaptures.clear()
    },
    listCalls(kind) {
      return calls.filter(c =>
        kind === 'sessions' ? c.tool === 'list_sessions'
          : kind === 'runs' ? c.tool === 'team' && c.args.mode === 'list'
          : c.tool === 'list_sessions' || (c.tool === 'team' && c.args.mode === 'list'))
    },
    captureCalls() {
      return calls.filter(c => c.tool === 'capture_session' || (c.tool === 'team' && c.args.mode === 'capture'))
    },
    resizeCalls() {
      return calls.filter(c => c.tool === 'resize_session' || (c.tool === 'team' && c.args.mode === 'resize'))
    },
    scrollCalls() {
      return calls.filter(c => c.tool === 'scroll_session' || (c.tool === 'team' && c.args.mode === 'scroll'))
    },
    transcriptCalls() {
      return calls.filter(c => c.tool === 'transcript_session' || (c.tool === 'team' && c.args.mode === 'transcript'))
    },
    replayOpenCalls() {
      return calls.filter(c => c.tool === 'replay_session' || (c.tool === 'team' && c.args.mode === 'replay'))
    },
    replayCloseCalls() {
      return calls.filter(c => c.tool === 'close_replay')
    },
    cancelCalls() {
      return calls.filter(c => c.tool === 'cancel_session' || (c.tool === 'team' && c.args.mode === 'cancel'))
    },
    allowanceCalls() {
      return calls.filter(c => c.tool === 'allowance_status')
    },
    holdCancels() {
      let release!: () => void
      gate = new Promise<void>(r => { release = r })
      return { release: () => { gate = null; release() } }
    },
  }
}

/** Everything beneath the plugin a Phase 1 test needs, registered before the first engine call. */
export function harness(on: On, options: FakeOptions = {}): Harness {
  const clock = mock.clock(on, { now: Date.parse(options.now ?? '2026-10-07T00:00:00.000Z') })
  const h: Harness = {
    clock,
    opens: [],
    closes: [],
    uiCalls: [],
    fake: fakeClaudish(on, clock, options),
    debug: [],
    toasts: [],
    statuses: [],
    submits: [],
    attempts: [],
    submitAnswer: text => ({ text }),
    state: new Map(),
    writes: [],
    panes: [],
    panesAnswer: () => h.panes,
    failWrite: null,
    files: new Map(),
    fileWrites: [],
  }
  const faked = (path: string) => path.startsWith(`${CWD}/`) || path.startsWith(`${FAKE_CLAUDE_DIR}/`)
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  // The theme the badges' palette follows (spec §9): pinned here, never read from the machine.
  on('config.list', () => ({
    value: options.theme === undefined ? [] : [{
      key: 'theme', label: 'Theme', kind: 'choice' as const, value: options.theme,
      provider: { plugin: 'engine', tier: 'core' as const }, isLocked: false, // the engine's own panel row
    }],
  }))
  // Claude Code's config folder, pinned: HOME answers FAKE_HOME and CLAUDE_CONFIG_DIR is unset, so
  // the theme files read are options.themeFiles and never the machine's own.
  // A run's status.json and the mod's own files come from h.files; nothing under CWD is real.
  on('fs.read', ($, e, next) => {
    if (!faked(e.path)) return next(e)
    const file = h.files.get(e.path)
    if (file !== undefined) return { value: file }
    if (!e.path.startsWith(`${FAKE_CLAUDE_DIR}/`)) throw new Error(`ENOENT: ${e.path}`)
    const name = e.path.match(/^.*\/themes\/([^/]+)\.json$/)?.[1]
    const text = name === undefined ? undefined : options.themeFiles?.[name]
    if (text === undefined) throw new Error(`ENOENT: ${e.path}`)
    return { value: text }
  })
  on('fs.write', ($, e, next) => {
    if (!faked(e.path)) return next(e)
    h.files.set(e.path, e.text)
    h.fileWrites.push({ path: e.path, text: e.text })
    return { value: undefined }
  })
  on('env.get', ($, e, next) => {
    if (e.name === 'HOME') return { value: FAKE_HOME }
    if (e.name === 'CLAUDE_CONFIG_DIR') return { value: undefined }
    if (e.name === 'CLAUDISH_ACTIVE_MODEL_NAME') return { value: options.activeModel === undefined ? 'cx@gpt-test' : options.activeModel ?? undefined }
    return e.name === 'TERM_THEME' || e.name === 'COLORFGBG' || e.name === 'TMUX_PANE' || e.name === 'HERDR_PANE_ID' || e.name === 'HERDR_ENV'
      ? { value: options.env?.[e.name] }
      : next(e)
  })
  on('session.end', ($, e) => ({ sessionId: e.sessionId }))
  on('ui.log', ($, e) => {
    if (e.to === 'debug') h.debug.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', ($, e) => {
    h.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.status', ($, e) => {
    h.statuses.push(e.text)
    return { value: undefined }
  })
  on('ui.panes', async () => {
    h.uiCalls.push('panes')
    return { value: await h.panesAnswer() }
  })
  // The engine's own drawing, beneath the plugins: what a site shows when the plugin passes.
  on('ui.render', () => ENGINE_DRAWING as never)
  // A surface that shows the pane it opened last; the rest are tabs behind it.
  on('ui.open', ($, e) => {
    h.uiCalls.push('open')
    h.opens.push({ id: e.id, title: e.title, columns: e.columns, rows: e.rows, closeOnEscape: e.closeOnEscape })
    const title = e.title ?? e.id
    const others = h.panes.filter(p => p.id !== e.id).map(p => ({ ...p, isShown: false }))
    h.panes = [...others, { id: e.id, title, isShown: true, isFocused: false, isPlaced: true }]
    return { value: { isPlaced: true as const } }
  })
  on('ui.close', ($, e) => {
    h.uiCalls.push('close')
    h.closes.push(e.id)
    h.panes = h.panes.filter(p => p.id !== e.id)
    return { value: undefined }
  })
  on('prompt.submit', async ($, e) => {
    h.attempts.push(e.text)
    const answer = await h.submitAnswer(e.text)
    if ('text' in answer) h.submits.push(e.text)
    return answer
  })
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', ($, e) => ({ text: e.answer }))
  on('state.set', async ($, e, next) => {
    const key = e.id === undefined ? e.key : `${e.key}/${e.id}`
    if (h.failWrite?.(key)) return { value: { isSet: false, version: 0 } }
    h.state.set(key, e.value)
    h.writes.push([key, e.value])
    return next(e)
  })
  return h
}

/** Starts the session the plugin's hooks run in. */
export async function start($: { session: { start: (e: { cwd: string; surface: 'terminal' | 'desktop'; isInteractive: boolean }) => Promise<unknown> } }, surface: 'terminal' | 'desktop' = 'terminal'): Promise<void> {
  await $.session.start({ cwd: CWD, surface, isInteractive: true })
}
