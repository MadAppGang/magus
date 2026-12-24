// THE SECOND ADAPTER: claudish's `allowance_status` (report claudish.allowance.v1) → the mod's
// allowance view, and claudish's own drawing of the forecast panel (`render`) → the panel's lines.
//
// The only module of the mod that names `allowance_status`, its arguments, or a field of its
// answers. It classifies the answer's envelope only through claudish-source.ts's classifyEnvelope,
// so it never re-checks the contract version or the capabilities itself. It calls MCP only through
// the McpCall it was given, holds no state, and decides nothing about display, cadence or
// support: it reports what the server answered.
//
// The whole report is too large for one tool answer (Claude Code saves an oversized result to a
// file and hands the caller a stub), so each ask names the report's `sections` it needs. A partial
// answer says so with a top-level `sections` list; it is decoded as exactly those parts and never
// validated as a whole report. An answer without that list is a whole report, as claudish 14.5.x
// sends whatever it is asked.
//
// Every string it passes on is display-safe: text the mod shows (reason, plan) is sanitized and cut
// to length; a drawn line keeps its spaces, which are the panel's layout (cleanRun).

import type { McpToolResult } from 'claude-code'
import type {
  ClaudishAllowanceAccount,
  ClaudishAllowanceGap,
  ClaudishAllowancePart,
  ClaudishAllowanceRefill,
  ClaudishAllowanceSpan,
  ClaudishAllowanceSwitch,
  ClaudishAllowanceView,
  ClaudishAllowanceWindow,
  ClaudishPanelLine,
} from '../../types'
import { classifyEnvelope, isObject, num, settleCall, short, str, type Json, type McpCall } from './claudish-source'
import { cleanRun } from './domain'
import type { AllowanceAnswer, AllowanceAsk, AllowanceResolution, PanelAnswer, PanelAsk, RunSource } from './run-source'

const TOOL = 'allowance_status'
const CAPABILITY = 'allowance'
/** Announced by a claudish that draws the panel itself (`render`). One without it ignores `render` and answers the whole report. */
const RENDER_CAPABILITY = 'allowance-render'

/** The plan class's display cap (characters). */
const PLAN_MAX = 40

/**
 * The forecast slice's horizon, in hours: the band's ruler reaches 6 days. claudish's default (168)
 * adds a day of trajectory nobody draws; alerts, the safe pace and the lost share do not depend on it.
 */
export const FORECAST_HORIZON_HOURS = 144

/**
 * Each ask's report sections. The refills and the takeovers name accounts by claudish's label and
 * id, so the forecast ask carries the accounts to number them.
 */
const SECTIONS: Readonly<Record<AllowanceAsk, readonly string[]>> = {
  band: ['accounts', 'alerts', 'burn'],
  forecast: ['accounts', 'trajectory'],
}

/** A report section → the part of the view it fills. */
const PART_OF: Readonly<Record<string, ClaudishAllowancePart>> = {
  accounts: 'accounts',
  burn: 'rate',
  alerts: 'gaps',
  trajectory: 'forecast',
}

/** claudish's provider shortcuts for its OpenAI Codex pool, the one pool `allowance_status` reports. */
const CODEX_PREFIXES = ['cx@', 'codex@']

/**
 * Whether this session runs on claudish's Codex pool, from `CLAUDISH_ACTIVE_MODEL_NAME`: claudish
 * sets it to the model spec when it launches Claude Code, so it is unset in a plain Claude Code
 * session. Only an explicit `cx@`/`codex@` spec counts (claudish reads the shortcut in any case):
 * the report describes the Codex pool, which a session on any other route does not spend.
 */
export function isCodexSession(activeModel: string | null | undefined): boolean {
  const spec = (activeModel ?? '').toLowerCase()
  return CODEX_PREFIXES.some(p => spec.startsWith(p))
}

/** One slice's arguments. */
export function allowanceArgs(ask: AllowanceAsk): Record<string, unknown> {
  return ask === 'forecast'
    ? { sections: [...SECTIONS.forecast], horizon_hours: FORECAST_HORIZON_HOURS }
    : { sections: [...SECTIONS[ask]] }
}

/** The panel's drawing's arguments. `sections` never goes with `render`: claudish refuses the two together. */
export function panelArgs(ask: PanelAsk): Record<string, unknown> {
  return { render: { part: 'panel', columns: ask.columns, appearance: ask.appearance, session: ask.session } }
}

/** The widths claudish draws at: it refuses any other. */
const PANEL_COLUMNS_MIN = 20
const PANEL_COLUMNS_MAX = 400

/** The width to ask the panel at, for a pane `n` columns wide. */
export function panelColumns(n: number): number {
  return Math.min(PANEL_COLUMNS_MAX, Math.max(PANEL_COLUMNS_MIN, Math.floor(n)))
}

const STATUSES: ReadonlySet<string> = new Set(['ok', 'insufficient-evidence'])
const EVIDENCE: ReadonlySet<string> = new Set(['none', 'window-only', 'partial', 'full'])
const UNITS: ReadonlySet<string> = new Set(['tok', 'account-fraction'])
/** The one rate unit the view holds: claudish's burn rates and safe pace are in tokens per hour whatever the report's `unit` (which is the pool's). */
const RATE_UNIT = 'tok/h'
/** An alert's levels. */
const LEVELS: ReadonlySet<string> = new Set(['warn', 'critical'])

/**
 * A window key → its span. Account windows are keyed by length (`len:300`, `len:10080`); claudish's
 * golden report keys a reset by its display id (`5h`, `7d`). Any other window is not drawn.
 */
const SPAN_OF: Readonly<Record<string, ClaudishAllowanceSpan>> = {
  'len:300': '5h',
  '5h': '5h',
  'len:10080': 'week',
  '7d': 'week',
}

// ── decoding helpers ──────────────────────────────────────────────────────────

/** An ISO time → epoch ms; null when absent or unparseable. */
function time(v: unknown): number | null {
  if (typeof v !== 'string') return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : null
}

function array(v: unknown): Json[] {
  return Array.isArray(v) ? v.filter(isObject) : []
}

/** Text the mod shows: sanitized and cut; null when nothing display-safe is left. */
function text(v: unknown, max: number): string | null {
  return str(v, max) || null
}

/** A fraction 0..1, or null. */
function fraction(v: unknown): number | null {
  const n = num(v)
  return n !== null && n >= 0 && n <= 1 ? n : null
}

/**
 * An account's profile number: `order + 1` (its place in `account list`, disabled accounts
 * counted, T2), or its 1-based position among the accounts reported when claudish sends no order.
 */
function profileNumber(a: Json, i: number): number {
  const order = num(a.order)
  return order !== null && Number.isInteger(order) && order >= 0 ? order + 1 : i + 1
}

/** Account label or id → its profile number. Matched on the raw string, which is never shown. */
type Numbering = ReadonlyMap<string, number>

function numbering(accounts: unknown): { byLabel: Numbering; byId: Numbering } {
  const byLabel = new Map<string, number>()
  const byId = new Map<string, number>()
  if (Array.isArray(accounts)) {
    accounts.forEach((a, i) => {
      if (!isObject(a)) return
      const n = profileNumber(a, i)
      if (typeof a.label === 'string' && !byLabel.has(a.label)) byLabel.set(a.label, n)
      if (typeof a.id === 'string' && !byId.has(a.id)) byId.set(a.id, n)
    })
  }
  return { byLabel, byId }
}

// ── the report's parts ────────────────────────────────────────────────────────

function windowOf(w: Json): ClaudishAllowanceWindow | null {
  const span = typeof w.key === 'string' ? SPAN_OF[w.key] : undefined
  const used = num(w.usedFraction)
  if (!span || used === null) return null
  return { span, usedFraction: used, observed: w.provenance === 'observed' }
}

/** One account per accounts[] entry, numbered by its profile number; a 5h and a week window at most. */
function accountsOf(raw: unknown): ClaudishAllowanceAccount[] {
  if (!Array.isArray(raw)) return []
  const out: ClaudishAllowanceAccount[] = []
  raw.forEach((a, i) => {
    if (!isObject(a)) return
    const windows: ClaudishAllowanceWindow[] = []
    for (const w of array(a.windows)) {
      const mapped = windowOf(w)
      if (mapped && !windows.some(x => x.span === mapped.span)) windows.push(mapped)
    }
    // T2 `active` and T4 `lostAtReset` are absent from an older claudish's report: null, as before.
    const lost = isObject(a.lostAtReset) ? a.lostAtReset : null
    const lostShare = lost ? fraction(lost.p50) : null
    out.push({
      number: profileNumber(a, i),
      plan: text(a.planClass, PLAN_MAX),
      windows,
      active: typeof a.active === 'boolean' ? a.active : null,
      lostShare,
      lostAt: lost && lostShare !== null ? time(lost.at) : null,
      binding: typeof a.binding === 'string' ? SPAN_OF[a.binding] ?? null : null,
    })
  })
  return out
}

/** The median of a quantile set claudish sends (`{p10…p90}`), or null. */
function median(q: unknown): unknown {
  return isObject(q) ? q.p50 : undefined
}

/** claudish's alerts: its thresholded verdict, the only source of a future gap. One without a known level, a start or a probability is dropped. */
function gapsOf(raw: unknown): ClaudishAllowanceGap[] {
  const out: ClaudishAllowanceGap[] = []
  for (const a of array(raw)) {
    if (typeof a.level !== 'string' || !LEVELS.has(a.level)) continue
    const startAt = num(a.gapStartEpoch) ?? time(median(a.gapStart))
    if (startAt === null || num(a.pGap) === null) continue
    out.push({ startAt, endAt: time(median(a.gapEnd)) })
  }
  return out
}

function refillsOf(raw: unknown, accounts: Numbering): ClaudishAllowanceRefill[] {
  const out: ClaudishAllowanceRefill[] = []
  for (const r of array(raw)) {
    const at = time(r.at)
    if (at === null) continue
    out.push({ at, account: typeof r.account === 'string' ? accounts.get(r.account) ?? null : null })
  }
  return out
}

/** claudish's takeovers (T3), by profile number; null when it does not report them. An unknown account is dropped. */
function switchesOf(raw: unknown, accounts: Numbering): ClaudishAllowanceSwitch[] | null {
  if (!Array.isArray(raw)) return null
  const out: ClaudishAllowanceSwitch[] = []
  for (const s of array(raw)) {
    const account = typeof s.accountId === 'string' ? accounts.get(s.accountId) : undefined
    const [soonest, at, latest] = [time(s.soonest), time(s.usual), time(s.latest)]
    if (account === undefined || soonest === null || at === null || latest === null) continue
    out.push({ account, at, soonest, latest })
  }
  return out
}

/** A report's header (every answer carries it, partial or whole); a string naming what is missing. */
type Header = Pick<ClaudishAllowanceView, 'generatedAt' | 'status' | 'evidence' | 'unit' | 'blockedNow'>

function headerOf(r: Json): Header | string {
  const generatedAt = time(r.generatedAt)
  if (generatedAt === null) return 'report has no generatedAt'
  if (typeof r.status !== 'string' || !STATUSES.has(r.status)) return 'report has no known status'
  if (typeof r.evidence !== 'string' || !EVIDENCE.has(r.evidence)) return 'report has no known evidence'
  if (typeof r.unit !== 'string' || !UNITS.has(r.unit)) return 'report has no known unit'
  if (typeof r.blockedNow !== 'boolean') return 'report has no blockedNow'
  return {
    generatedAt,
    status: r.status as ClaudishAllowanceView['status'],
    evidence: r.evidence as ClaudishAllowanceView['evidence'],
    unit: r.unit as ClaudishAllowanceView['unit'],
    blockedNow: r.blockedNow,
  }
}

/** Each section's shape check: what is missing, or null when it decodes. */
function sectionMissing(r: Json, section: string): string | null {
  switch (section) {
    case 'burn':
    case 'trajectory':
      return isObject(r[section]) ? null : `report has no ${section}`
    case 'accounts':
    case 'alerts':
      return Array.isArray(r[section]) ? null : `report has no ${section} array`
    default:
      return null
  }
}

/**
 * A version 1 report, whole or the named sections of one, → the view and the parts it carries
 * (a part not carried is its empty value, for the poll to fill from the last answer). A string
 * naming what is missing when it does not decode.
 */
function viewOf(r: Json, sections: readonly string[]): { view: ClaudishAllowanceView; parts: ClaudishAllowancePart[] } | string {
  const header = headerOf(r)
  if (typeof header === 'string') return header
  for (const section of sections) {
    const missing = sectionMissing(r, section)
    if (missing !== null) return missing
  }
  const has = (section: string) => sections.includes(section)
  const { byLabel, byId } = numbering(r.accounts)
  // A burn section in any unit but tok/h is dropped (rates null) rather than guessed at.
  const burn = has('burn') && isObject(r.burn) && r.burn.unit === RATE_UNIT ? r.burn : null
  const trajectory = has('trajectory') && isObject(r.trajectory) ? r.trajectory : null
  // trajectory.blocked[] is not read: the ╳ comes only from alerts and blockedNow (the alerts' verdict).
  const view: ClaudishAllowanceView = {
    ...header,
    rate: { short: num(burn?.short), long: num(burn?.long), safe: num(burn?.sustainable) },
    accounts: has('accounts') ? accountsOf(r.accounts) : [],
    gaps: has('alerts') ? gapsOf(r.alerts) : [],
    refills: trajectory ? refillsOf(trajectory.resets, byLabel) : [],
    switches: trajectory ? switchesOf(trajectory.switches, byId) : null,
  }
  const parts = [...new Set(sections.flatMap(s => (PART_OF[s] ? [PART_OF[s]] : [])))]
  return { view, parts }
}

/** The whole report's sections, in the order a whole report is checked. */
const WHOLE: readonly string[] = ['burn', 'trajectory', 'accounts', 'alerts']

// ── the adapter ───────────────────────────────────────────────────────────────

/**
 * One `allowance_status` answer → what it says. An answer listing `sections` is a partial report of
 * exactly those (an unknown name is skipped); without the list it is a whole report.
 */
export function decodeAllowance(result: McpToolResult | Error): AllowanceAnswer {
  const envelope = classifyEnvelope(result, CAPABILITY)
  if (envelope.kind !== 'body') return envelope
  const { body, caps } = envelope
  if (body.allowance === null) return { kind: 'none', reason: short(body.reason ?? '') }
  if (!isObject(body.allowance)) return { kind: 'garbled', reason: 'answer has no allowance report' }
  const listed = body.sections
  if (listed !== undefined && !(Array.isArray(listed) && listed.every(s => typeof s === 'string'))) {
    return { kind: 'garbled', reason: 'answer has a sections field that is not a list of names' }
  }
  const decoded = viewOf(body.allowance, listed ?? WHOLE)
  if (typeof decoded === 'string') return { kind: 'garbled', reason: decoded }
  const report = { kind: 'report' as const, view: decoded.view, draws: caps.includes(RENDER_CAPABILITY) }
  return listed === undefined ? report : { ...report, parts: decoded.parts }
}

// ── the panel's drawing ───────────────────────────────────────────────────────

/** More lines or characters than this is no panel. claudish keeps its answer near 24,000 bytes and about 40 lines. */
const PANEL_LINES_MAX = 200
const PANEL_TEXT_MAX = 24_000

type PanelStyle = Omit<Exclude<ClaudishPanelLine[number], string>, 'text'>

const isHex = (v: unknown): v is `#${string}` => typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v)

/** One entry of `styles`; null when a key the mod reads does not decode. Unknown keys are ignored. */
function panelStyleOf(raw: unknown): PanelStyle | null {
  if (!isObject(raw)) return null
  const { fg, bg, bold } = raw
  if ((fg !== undefined && !isHex(fg)) || (bg !== undefined && !isHex(bg)) || (bold !== undefined && bold !== true)) return null
  return {
    ...(fg !== undefined ? { color: fg } : {}),
    ...(bg !== undefined ? { backgroundColor: bg } : {}),
    ...(bold !== undefined ? { bold } : {}),
  }
}

/** The `rendered` drawing, asked for at `asked` columns → its lines, all of them or (a string naming what is wrong) none: half a card is worse than none. */
function panelLinesOf(rendered: unknown, asked: number): ClaudishPanelLine[] | string {
  if (!isObject(rendered)) return 'answer has no drawing'
  if (rendered.part !== 'panel') return 'drawing is not the panel'
  // The columns may be fewer than asked (claudish narrows a panel too large for one answer), never
  // more: the pane would cut it.
  const columns = num(rendered.columns)
  if (columns === null || columns !== panelColumns(columns)) return 'drawing has no known width'
  if (columns > asked) return 'drawing is wider than asked'
  if (!Array.isArray(rendered.styles)) return 'drawing has no styles'
  const styles: PanelStyle[] = []
  for (const raw of rendered.styles) {
    const style = panelStyleOf(raw)
    if (style === null) return 'drawing has a malformed style'
    styles.push(style)
  }
  const raws = rendered.lines
  if (!Array.isArray(raws) || raws.length === 0 || raws.length > PANEL_LINES_MAX) return 'drawing has no usable list of lines'
  const lines: ClaudishPanelLine[] = []
  let characters = 0
  for (const raw of raws) {
    if (!Array.isArray(raw)) return 'drawing has a malformed line'
    const line: ClaudishPanelLine = []
    for (const part of raw as unknown[]) {
      const [run, index, ...more] = (Array.isArray(part) ? part : [part]) as unknown[]
      if (typeof run !== 'string' || more.length > 0) return 'drawing has a malformed run'
      characters += run.length
      if (!Array.isArray(part)) {
        line.push(cleanRun(run))
        continue
      }
      const style = typeof index === 'number' ? styles[index] : undefined
      if (style === undefined) return 'drawing names a style it does not have'
      line.push({ text: cleanRun(run), ...style })
    }
    lines.push(line)
  }
  return characters > PANEL_TEXT_MAX ? 'drawing is too large' : lines
}

/** One answer to the panel's ask at `asked` columns → claudish's drawing, or why there is none. */
export function decodePanel(result: McpToolResult | Error, asked: number): PanelAnswer {
  const envelope = classifyEnvelope(result, RENDER_CAPABILITY)
  if (envelope.kind !== 'body') return envelope
  const { body } = envelope
  if (body.allowance === null) return { kind: 'none', reason: short(body.reason ?? '') }
  const lines = panelLinesOf(body.rendered, asked)
  return typeof lines === 'string' ? { kind: 'garbled', reason: lines } : { kind: 'drawn', lines }
}

/** The forecast panel as claudish draws it, asked of one server. Only of one whose reports say it draws (`draws`). */
export async function fetchPanel(call: McpCall, server: string, ask: PanelAsk): Promise<PanelAnswer> {
  return decodePanel(await settleCall(call(server, TOOL, panelArgs(ask))), ask.columns)
}

// ── the asks ──────────────────────────────────────────────────────────────────

/** One slice of the allowance report (the band's by default), asked of one server. */
export async function fetchAllowance(call: McpCall, server: string, ask: AllowanceAsk = 'band'): Promise<AllowanceAnswer> {
  return decodeAllowance(await settleCall(call(server, TOOL, allowanceArgs(ask))))
}

/** An answer that came from claudish's contract: the server under that name is claudish, whatever it said. */
function fromContract(answer: AllowanceAnswer): boolean {
  return answer.kind === 'report' || answer.kind === 'none' || answer.kind === 'declines' || answer.kind === 'refused'
}

/**
 * Asks each candidate in order (the band's slice) and keeps the first whose answer came from the
 * contract. When none did: the precontract answer when any candidate answered one (an older
 * claudish is there), else the first answer that could not be read, else the last rejection.
 */
export async function resolveServer(call: McpCall, candidates: readonly string[]): Promise<AllowanceResolution> {
  let precontract: AllowanceAnswer | null = null
  let garbled: AllowanceAnswer | null = null
  let last: AllowanceAnswer = { kind: 'unanswered', reason: 'no claudish server to ask' }
  for (const server of candidates) {
    const answer = await fetchAllowance(call, server)
    if (fromContract(answer)) return { server, answer }
    if (answer.kind === 'precontract' && precontract === null) precontract = answer
    if (answer.kind === 'garbled' && garbled === null) garbled = answer
    last = answer
  }
  return { server: null, answer: precontract ?? garbled ?? last }
}

/** The RunSource's allowance half, over the mod's one MCP closure (register.tsx joins it to the run feeds). */
export function makeAllowanceSource(call: McpCall): Pick<RunSource, 'allowance' | 'drawPanel' | 'resolveAllowance'> {
  return {
    allowance: (server, ask) => fetchAllowance(call, server, ask),
    drawPanel: (server, ask) => fetchPanel(call, server, ask),
    resolveAllowance: candidates => resolveServer(call, candidates),
  }
}
