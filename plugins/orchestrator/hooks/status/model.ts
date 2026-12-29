// Pure: records, Claude Code's session files and process liveness merged into the rows the
// band and the panel draw. The tree rule (which sessions a session sees), read-time pruning,
// orphan adoption, status, since, waits and the row's jump target. No IO, no clock: every
// fact arrives as an argument, so a spec can pin each decision.

import type {
  OrchestratorNeed,
  OrchestratorRecord,
  OrchestratorRow,
  OrchestratorRowDep,
  OrchestratorStatus,
  OrchestratorTarget,
  OrchestratorWaiter,
} from '../../types'
import { ancestorsOf, familyRootLookup, inScope, isFamilyKey, parentLookup, parseRecord, progressOf, resolveDeps, sameProcess, type SessionTargetState } from '../../scripts/lib/state-core'
import { DIALOG_OPEN, NOTES_UNREADABLE, STALE_RECORD_MS } from './domain'
import { targetOf } from './mux'

/** What the mod keeps of `<config dir>/sessions/<pid>.json`. Missing fields read as null. */
export type SessionFile = {
  pid: number
  sessionId: string | null
  procStart: string | null
  status: string | null
  waitingFor: string | null
  name: string | null
  cwd: string | null
  tmux: string | null
  statusUpdatedAt: number | null
  updatedAt: number | null
}

/** Where the mod reads: the orchestrator state dir and Claude Code's session files. */
export type Paths = { stateDir: string; sessionsDir: string }

/**
 * The state dir is `ORCHESTRATOR_STATE_DIR` when it is absolute, else `<home>/.claude/orchestrator`
 * (a relative override is ignored, not resolved against whatever the cwd happens to be);
 * the session files live in `<CLAUDE_CONFIG_DIR or home/.claude>/sessions`. Null without an
 * absolute home or state dir to stand on.
 */
export function pathsOf(env: { home?: string; claudeConfigDir?: string; stateDir?: string }): Paths | null {
  const home = env.home && env.home.startsWith('/') ? env.home.replace(/\/+$/, '') : null
  const fromEnv = env.stateDir?.trim()
  const stateDir = fromEnv && fromEnv.startsWith('/')
    ? fromEnv.replace(/\/+$/, '') || '/'
    : home === null ? null : `${home}/.claude/orchestrator`
  const config = env.claudeConfigDir?.trim() || (home === null ? null : `${home}/.claude`)
  if (stateDir === null || config === null) return null
  return { stateDir, sessionsDir: `${config.replace(/\/+$/, '')}/sessions` }
}

export function aliasPathOf(paths: Paths, sessionId: string): string {
  return `${paths.stateDir}/by-session/${sessionId}`
}

export function identityPathOf(paths: Paths, key: string): string {
  return `${paths.stateDir}/sessions/${key}.json`
}

export function progressPathOf(paths: Paths, key: string): string {
  return `${paths.stateDir}/progress/${key}.json`
}

export function notesPathOf(paths: Paths, key: string): string {
  return `${paths.stateDir}/notes/${key}.json`
}

/** Where the newest installed copy of this plugin is noted, with its version. */
export function pluginRootPathOf(paths: Paths): string {
  return `${paths.stateDir}/plugin-root.json`
}

/** The version that note names, or null when it names none. Never throws. */
export function installedVersionOf(text: string): string | null {
  try {
    return str((JSON.parse(text) as { version?: unknown } | null)?.version)
  } catch {
    return null
  }
}

/** A record file's key from its name in `sessions/`: `<key>.json`, never a `*.tmp` leftover. */
export function keyOfFileName(name: string): string | null {
  if (!name.endsWith('.json')) return null
  const key = name.slice(0, -'.json'.length)
  return isFamilyKey(key) ? key : null
}

/** A session file listing keeps only these names (the directory also holds `*.key` files). */
export const SESSION_FILE_RE = /^\d+\.json$/

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** One session file's text, or null when it is not JSON or carries no numeric pid. Never throws. */
export function parseSessionFile(text: string): SessionFile | null {
  let o: unknown
  try {
    o = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof o !== 'object' || o === null) return null
  const r = o as Record<string, unknown>
  const pid = num(r.pid)
  if (pid === null || !Number.isInteger(pid) || pid <= 0) return null
  return {
    pid,
    sessionId: str(r.sessionId),
    procStart: str(r.procStart),
    status: str(r.status),
    waitingFor: str(r.waitingFor),
    name: str(r.name),
    cwd: str(r.cwd),
    tmux: str(r.tmux),
    statusUpdatedAt: num(r.statusUpdatedAt),
    updatedAt: num(r.updatedAt),
  }
}

/** The files of one key, read raw: the identity's text, and the progress and notes files' (null when missing, "" for notes that are there and cannot be read). */
export type RecordFiles = { identity: string; progress: string | null; notes: string | null }

/** Parses every key's files; a bad identity file drops the key. */
export function parseRecords(files: ReadonlyMap<string, RecordFiles>): OrchestratorRecord[] {
  const out: OrchestratorRecord[] = []
  for (const [key, f] of files) {
    const record = parseRecord(f.identity, f.progress, f.notes)
    if (record !== null && record.key === key) out.push(record as OrchestratorRecord)
  }
  return out
}

// ── the tree rule ──────────────────────────────────────────────────────────────

/** One drawn position: a key and how deep it sits in the drawn tree. */
export type TreeEntry = { key: string; depth: number; adopted: boolean }

function childrenOf(records: readonly OrchestratorRecord[]): Map<string, OrchestratorRecord[]> {
  const byParent = new Map<string, OrchestratorRecord[]>()
  for (const r of records) {
    if (r.parent === null) continue
    const list = byParent.get(r.parent) ?? []
    list.push(r)
    byParent.set(r.parent, list)
  }
  for (const list of byParent.values()) list.sort((a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key))
  return byParent
}

/**
 * The orphans a triage lists: records whose role is not triage, whose `parent` is null or
 * names a key with no record in `records`, and that are of the triage's product or, by
 * `rootOf`, of its family. `rootOf` may know records `records` leaves out (the band hides
 * old ones), so a session in another repo whose launcher is hidden is still adopted.
 * Sorted by creation.
 */
export function orphansOf(
  triage: OrchestratorRecord,
  records: readonly OrchestratorRecord[],
  rootOf: (key: string) => string = familyRootLookup(parentLookup(records)),
): OrchestratorRecord[] {
  const keys = new Set(records.map(r => r.key))
  const family = rootOf(triage.key)
  return records
    .filter(r => r.role !== 'triage' && r.key !== triage.key && (r.parent === null || !keys.has(r.parent)))
    .filter(r => r.product === triage.product || rootOf(r.key) === family)
    .sort((a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key))
}

/**
 * The drawn tree of `selfKey`: its ancestors (the parent chain upward, top first), itself,
 * then every descendant depth first. A triage also lists its orphans (`orphansOf`), marked
 * adopted, each with its descendants. Siblings never appear. A key appears once; a parent
 * cycle stops the walk. Empty when `selfKey` has no record.
 */
export function familyTree(
  selfKey: string,
  records: readonly OrchestratorRecord[],
  rootOf: (key: string) => string = familyRootLookup(parentLookup(records)),
): TreeEntry[] {
  const byKey = new Map(records.map(r => [r.key, r] as const))
  const self = byKey.get(selfKey)
  if (!self) return []
  const ancestors: OrchestratorRecord[] = []
  const seen = new Set<string>([selfKey])
  for (let p = self.parent; p !== null; ) {
    const r = byKey.get(p)
    if (!r || seen.has(r.key)) break
    seen.add(r.key)
    ancestors.unshift(r)
    p = r.parent
  }
  const out: TreeEntry[] = ancestors.map((r, i) => ({ key: r.key, depth: i, adopted: false }))
  const kids = childrenOf(records)
  const walk = (r: OrchestratorRecord, depth: number, adopted: boolean) => {
    out.push({ key: r.key, depth, adopted })
    for (const c of kids.get(r.key) ?? []) {
      if (seen.has(c.key)) continue
      seen.add(c.key)
      walk(c, depth + 1, false)
    }
  }
  walk(self, ancestors.length, false)
  if (self.role === 'triage') {
    for (const o of orphansOf(self, records, rootOf)) {
      if (seen.has(o.key)) continue
      seen.add(o.key)
      walk(o, ancestors.length + 1, true)
    }
  }
  return out
}

/**
 * The records a band tick reads liveness for: `selfKey`'s drawn tree and every record in
 * the scope (`inScope`) of a drawn member. That covers each drawn row's dependency targets,
 * resolved in that row's own scope, and every session that can wait on a drawn row, since
 * scope is symmetric. Empty when `selfKey` has no record.
 */
export function candidatesOf(
  selfKey: string,
  records: readonly OrchestratorRecord[],
  rootOf: (key: string) => string = familyRootLookup(parentLookup(records)),
): OrchestratorRecord[] {
  const tree = new Set(familyTree(selfKey, records, rootOf).map(e => e.key))
  const members = records.filter(r => tree.has(r.key))
  const products = new Set(members.map(r => r.product))
  const roots = new Set(members.map(r => rootOf(r.key)))
  return records.filter(r => tree.has(r.key) || products.has(r.product) || roots.has(rootOf(r.key)))
}

/** The keys `familyTree` draws, in its order. */
export function visibleKeys(selfKey: string, records: readonly OrchestratorRecord[]): string[] {
  return familyTree(selfKey, records).map(e => e.key)
}

// ── liveness ───────────────────────────────────────────────────────────────────

/** A record's process as the tick found it: live or not, and the session file adopted for it. */
export type Liveness = { live: boolean; file: SessionFile | null }

/**
 * The pids one `ps` call must cover: every recorded incarnation's pid, and for a record with
 * none, the pid of each scanned session file carrying its session id.
 */
export function pidsToCheck(records: readonly OrchestratorRecord[], scanned: readonly SessionFile[]): number[] {
  const pids = new Set<number>()
  for (const r of records) {
    if (r.pid !== null && r.procStart !== null) pids.add(r.pid)
    else for (const f of scanned) if (f.sessionId === r.sessionId) pids.add(f.pid)
  }
  return [...pids].sort((a, b) => a - b)
}

/** True when the record names an incarnation (`pid` and `procStart`) to check. */
export function hasIncarnation(r: OrchestratorRecord): boolean {
  return r.pid !== null && r.procStart !== null
}

/**
 * Liveness by the recorded incarnation, never by a session file: the recorded pid must be in
 * `starts` (pid → `ps` lstart) with the recorded start time. Only then is `files.get(pid)`
 * adopted, and only when its own `procStart` matches the record's too. A record with no
 * incarnation is matched to a scanned file whose `sessionId` equals its own, live when that
 * file's pid passes the same check.
 */
export function livenessOf(
  r: OrchestratorRecord,
  starts: ReadonlyMap<number, string>,
  files: ReadonlyMap<number, SessionFile>,
  scanned: readonly SessionFile[],
): Liveness {
  if (r.pid !== null && r.procStart !== null) {
    const live = sameProcess(r.procStart, starts.get(r.pid) ?? null)
    if (!live) return { live: false, file: null }
    const f = files.get(r.pid)
    return { live: true, file: f && f.pid === r.pid && sameProcess(r.procStart, f.procStart) ? f : null }
  }
  for (const f of scanned) {
    if (f.sessionId !== r.sessionId) continue
    if (sameProcess(f.procStart, starts.get(f.pid) ?? null)) return { live: true, file: f }
  }
  return { live: false, file: null }
}

const PROBLEM_MAX = 60

const CONTROL_RE = /[\u0000-\u001f\u007f]/g

/**
 * The first non-empty line of `text`, control characters turned to spaces and runs of space
 * collapsed, cut to PROBLEM_MAX characters (code points, so a surrogate pair is never split).
 * `dropDigits` also removes every run of digits.
 */
function firstLine(text: string, dropDigits = false): string {
  const raw = text.split(/\r?\n/).find(l => l.trim() !== '') ?? ''
  const plain = (dropDigits ? raw.replace(/\d+/g, '') : raw).replace(CONTROL_RE, ' ').replace(/\s+/g, ' ').trim()
  const chars = [...plain]
  return chars.length > PROBLEM_MAX ? `${chars.slice(0, PROBLEM_MAX - 1).join('')}…` : plain
}

/**
 * Why a `ps` run gave no snapshot, short: `ps refused (<the error's first line>)` when it could
 * not start, `ps exited <code> (<stderr's first line>)` when it exited non-zero; null when it
 * succeeded. A refusal's message loses its digit runs (pids, timings), so a refusal that
 * repeats reads the same and the rows are not rewritten for it.
 */
export function psProblem(r: { exitCode: number; stderr: string } | { refused: string }): string | null {
  if ('refused' in r) {
    const why = firstLine(r.refused, true)
    return why === '' ? 'ps refused' : `ps refused (${why})`
  }
  if (r.exitCode === 0) return null
  const why = firstLine(r.stderr)
  return why === '' ? `ps exited ${r.exitCode}` : `ps exited ${r.exitCode} (${why})`
}

/** A record skipped at read time: its session is gone and it was not updated for 24 h. */
export function isStale(r: OrchestratorRecord, live: boolean, now: number): boolean {
  return !live && now - r.updatedAt > STALE_RECORD_MS
}

// ── status ─────────────────────────────────────────────────────────────────────

/** Claude Code's session status, mapped: busy and shell work, waiting waits, anything else is idle. */
export function sessionActivity(status: string | null): 'working' | 'waiting' | 'idle' {
  if (status === 'busy' || status === 'shell') return 'working'
  if (status === 'waiting') return 'waiting'
  return 'idle'
}

export type StatusView = { status: OrchestratorStatus; needsYou: boolean; since: number | null; waits: string | null }

/** `<kind> <ref>` of a dependency, as `waits` shows it. */
export function depLabel(d: { kind: string; ref: string }): string {
  return `${d.kind} ${d.ref}`
}

/**
 * The status of one record, first match wins: done and not live; not live (gone); done;
 * Claude Code waiting on the user; blocked; busy or shell (working); an open dependency
 * (waiting, not needing the user); idle. `known: false` (liveness unreadable) gives `unknown`
 * where liveness would decide. A child never needs the user itself: its dialog or its block is
 * for the session that answers for it (`needOf`, `mergeRows`).
 */
export function statusOf(r: OrchestratorRecord, live: Liveness, deps: readonly OrchestratorRowDep[], known = true): StatusView {
  const file = live.file
  const needsYou = r.role !== 'child'
  if (!known) {
    if (r.state === 'done') return { status: 'done', needsYou: false, since: r.doneAt, waits: null }
    if (r.blocked) return { status: 'blocked', needsYou, since: r.blocked.since, waits: r.blocked.reason }
    return { status: 'unknown', needsYou: false, since: null, waits: null }
  }
  if (!live.live && r.state === 'done') return { status: 'done', needsYou: false, since: r.doneAt, waits: null }
  if (!live.live) return { status: 'gone', needsYou: false, since: file?.updatedAt ?? r.updatedAt, waits: null }
  if (r.state === 'done') return { status: 'done', needsYou: false, since: r.doneAt, waits: null }
  const activity = sessionActivity(file?.status ?? null)
  if (activity === 'waiting') return { status: 'waiting', needsYou, since: file?.statusUpdatedAt ?? null, waits: file?.waitingFor ?? null }
  if (r.blocked) return { status: 'blocked', needsYou, since: r.blocked.since, waits: r.blocked.reason }
  if (activity === 'working') return { status: 'working', needsYou: false, since: file?.statusUpdatedAt ?? null, waits: null }
  const open = deps.find(d => d.open)
  if (open) return { status: 'waiting', needsYou: false, since: open.since, waits: depLabel(open) }
  return { status: 'idle', needsYou: false, since: file?.statusUpdatedAt ?? null, waits: null }
}

/** What the user has to do for this one session, whatever its role: its open dialog, else its block; null when nothing. */
function needOf(r: OrchestratorRecord, live: Liveness, known: boolean): { text: string; since: number | null } | null {
  if (r.state === 'done' || (known && !live.live)) return null
  if (known && sessionActivity(live.file?.status ?? null) === 'waiting') return { text: live.file?.waitingFor ?? DIALOG_OPEN, since: live.file?.statusUpdatedAt ?? null }
  return r.blocked === null ? null : { text: r.blocked.reason, since: r.blocked.since }
}

/** The needs of a row as its `waits` names them: the first, a child's led by its name, and how many more; null without one. */
function needsText(needs: readonly OrchestratorNeed[]): string | null {
  const first = needs[0]
  if (first === undefined) return null
  const text = first.from === 'child' ? `${first.who}: ${first.text}` : first.text
  return needs.length > 1 ? `${text} +${needs.length - 1}` : text
}

/**
 * A session dependency's targets as `self` sees them: every record in its scope (its
 * product or its family, `inScope`) whose key or name is `ref`.
 */
export function sessionResolver(
  self: Pick<OrchestratorRecord, 'key' | 'product'>,
  records: readonly OrchestratorRecord[],
  liveOf: (key: string) => boolean,
  rootOf: (key: string) => string = familyRootLookup(parentLookup(records)),
): (ref: string) => SessionTargetState[] {
  return ref =>
    records
      .filter(r => (r.key === ref || r.name === ref) && inScope(self, r, rootOf))
      .map(r => (r.state === 'done' ? 'done' : liveOf(r.key) ? 'live' : 'gone'))
}

// ── labels ─────────────────────────────────────────────────────────────────────

/**
 * A row's label: name ?? ticket id ?? key. A name led by the lower-cased ticket id and `-`
 * reads `<ticket id> <rest of the name>`, and `labelTicket` names the id it leads with.
 */
export function ticketLabel(
  name: string | null,
  ticket: { id: string } | null,
  key: string,
): { label: string; labelTicket: string | null } {
  if (name !== null && ticket !== null && ticket.id !== '') {
    const lead = `${ticket.id.toLowerCase()}-`
    if (name.startsWith(lead) && name.length > lead.length) return { label: `${ticket.id} ${name.slice(lead.length)}`, labelTicket: ticket.id }
  }
  return { label: name ?? ticket?.id ?? key, labelTicket: null }
}

/**
 * The one record a session dependency's ref names (key or name, in `self`'s scope), as
 * `sessionResolver` matches it; null when none or more than one does.
 */
function sessionTarget(
  self: Pick<OrchestratorRecord, 'key' | 'product'>,
  records: readonly OrchestratorRecord[],
  rootOf: (key: string) => string,
  ref: string,
): OrchestratorRecord | null {
  const matches = records.filter(r => (r.key === ref || r.name === ref) && inScope(self, r, rootOf))
  return matches.length === 1 ? matches[0]! : null
}

// ── rows ───────────────────────────────────────────────────────────────────────

export type MergeInput = {
  selfKey: string
  /** every parsed record in the state dir */
  records: readonly OrchestratorRecord[]
  /** liveness by key; a key missing reads as not live */
  live: ReadonlyMap<string, Liveness>
  /** false when the session files or `ps` could not be read at all */
  known: boolean
  now: number
  /**
   * The tick's family roots (`familyRootLookup`) over every record read, so the walks run
   * once per tick and a record skipped here for age still links its family. Built from
   * `records` when absent.
   */
  rootOf?: (key: string) => string
  /** When the band first saw each record end (`trackGone`); a gone row missing here has no finishedAt */
  goneSeen?: ReadonlyMap<string, number>
}

/** When this band first saw each record end. */
export type GoneMemo = { goneSeen: Map<string, number>; liveSeen: Set<string> }

/**
 * For each record with readable liveness (a key in `live`): live → in liveSeen, out of
 * goneSeen. Not live and not in goneSeen → goneSeen gets `now` when it was in liveSeen (this
 * band saw it end), else `record.updatedAt` (it ended before this band started; its last write
 * is the best bound). `known: false` changes nothing. Keys of records no longer read are
 * dropped. Returns a new memo; `prev` is not changed.
 */
export function trackGone(
  prev: GoneMemo,
  records: readonly OrchestratorRecord[],
  live: ReadonlyMap<string, Liveness>,
  known: boolean,
  now: number,
): GoneMemo {
  const read = new Set(records.map(r => r.key))
  const goneSeen = new Map([...prev.goneSeen].filter(([k]) => read.has(k)))
  const liveSeen = new Set([...prev.liveSeen].filter(k => read.has(k)))
  if (!known) return { goneSeen, liveSeen }
  for (const r of records) {
    const l = live.get(r.key)
    if (l === undefined) continue
    if (l.live) {
      liveSeen.add(r.key)
      goneSeen.delete(r.key)
    } else if (!goneSeen.has(r.key)) {
      goneSeen.set(r.key, liveSeen.has(r.key) ? now : r.updatedAt)
    }
  }
  return { goneSeen, liveSeen }
}

/**
 * When a row finished, for folding: a gone row when the band first saw it end, also with a
 * block left in its record, which nobody can answer any more; a done row at its record's
 * doneAt, unless it is still blocked; null for anything else, and while its notes cannot be
 * read: a question may be open in them, so the row that says so stays.
 */
function finishedAtOf(r: OrchestratorRecord, status: OrchestratorStatus, goneSeen: ReadonlyMap<string, number> | undefined): number | null {
  if (r.notesUnreadable) return null
  if (status === 'gone') return goneSeen?.get(r.key) ?? null
  return status === 'done' && r.blocked === null ? r.doneAt : null
}

/**
 * The rows of `selfKey`'s family, in tree order. Records gone for more than 24 h are skipped
 * (never self). Each record's session dependencies resolve against the non-skipped records
 * in that record's own scope (its product or its family, `inScope`), before the tree rule
 * picks the rows; each row also lists the unfinished, not gone sessions, drawn or not, whose
 * open session dependency names it in their scope.
 *
 * What a child needs is on the row of the session that answers for it, after that session's
 * own need: the nearest live session above the child, else the live triage of its product.
 * Where neither is drawn, the child's own row keeps it, because no other row shows it.
 */
export function mergeRows(input: MergeInput): OrchestratorRow[] {
  const { selfKey, now, known } = input
  const liveOf = (key: string) => input.live.get(key)?.live ?? false
  const kept = input.records.filter(r => r.key === selfKey || !known || !isStale(r, liveOf(r.key), now))
  const self = kept.find(r => r.key === selfKey)
  if (!self) return []
  const byKey = new Map(kept.map(r => [r.key, r] as const))
  const rootOf = input.rootOf ?? familyRootLookup(parentLookup(input.records))
  const resolvers = new Map<string, (ref: string) => SessionTargetState[]>()
  const resolverOf = (r: OrchestratorRecord) => {
    let resolve = resolvers.get(r.key)
    if (resolve === undefined) resolvers.set(r.key, (resolve = sessionResolver(r, kept, liveOf, rootOf)))
    return resolve
  }
  const nameOf = (r: OrchestratorRecord) => input.live.get(r.key)?.file?.name ?? r.name
  const labelOf = (r: OrchestratorRecord) => ticketLabel(nameOf(r), r.ticket, r.key)
  const depsOf = (r: OrchestratorRecord): OrchestratorRowDep[] =>
    (resolveDeps(r, resolverOf(r)) as OrchestratorRowDep[]).map(d => {
      const to = d.kind === 'session' ? sessionTarget(r, kept, rootOf, d.ref) : null
      return { ...d, label: to === null ? null : labelOf(to).label }
    })
  // the reverse edges: every unfinished, not gone session with an open session dependency
  // that names a record in its own scope, in record order
  const waiters = new Map<string, OrchestratorWaiter[]>()
  for (const w of kept) {
    // a gone session waits on nobody; with liveness unreadable, nobody is known gone
    if (w.state === 'done' || (known && !liveOf(w.key))) continue
    for (const d of resolveDeps(w, resolverOf(w))) {
      if (d.kind !== 'session' || !d.open) continue
      const to = sessionTarget(w, kept, rootOf, d.ref)
      if (to === null || to.key === w.key) continue
      const list = waiters.get(to.key) ?? []
      if (!list.some(x => x.key === w.key)) list.push({ key: w.key, label: labelOf(w).label, role: w.role })
      waiters.set(to.key, list)
    }
  }
  const tree = familyTree(selfKey, kept, rootOf)
  const drawn = new Set(tree.map(e => e.key))
  const parentOf = parentLookup(kept)
  // with liveness unreadable, a session that did not finish counts as there
  const answers = (r: OrchestratorRecord | undefined): r is OrchestratorRecord => r !== undefined && (known ? liveOf(r.key) : r.state !== 'done')
  const answererOf = (child: OrchestratorRecord) =>
    ancestorsOf(child.key, parentOf).map(k => byKey.get(k)).find(answers) ??
    kept.find(r => r.role === 'triage' && r.product === child.product && answers(r))
  type NeedAt = { need: OrchestratorNeed; since: number | null }
  const needsOn = new Map<string, NeedAt[]>()
  const put = (key: string, at: NeedAt) => needsOn.set(key, [...(needsOn.get(key) ?? []), at])
  // the sessions that answer for themselves first, so that each row's own need leads its list
  const children = kept.filter(r => r.role === 'child').sort((a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key))
  for (const r of [...kept.filter(r => r.role !== 'child'), ...children]) {
    const need = needOf(r, input.live.get(r.key) ?? { live: false, file: null }, known)
    if (need === null) continue
    const to = r.role === 'child' ? answererOf(r)?.key : undefined
    const from = to !== undefined && drawn.has(to) ? 'child' : 'self'
    put(from === 'child' ? to! : r.key, { need: { from, who: labelOf(r).label, text: need.text }, since: need.since })
  }
  return tree.flatMap(entry => {
    const r = byKey.get(entry.key)
    if (!r) return []
    const live = input.live.get(r.key) ?? { live: false, file: null }
    const deps = depsOf(r)
    const view = statusOf(r, live, deps, known)
    const needed = needsOn.get(r.key) ?? []
    const needs = needed.map(n => n.need)
    // a child's own reason stays on its row beside the note, though another row carries the need
    const reason = needsText(needs) ?? (view.status === 'blocked' ? view.waits : null)
    const waits = [reason, r.notesUnreadable ? NOTES_UNREADABLE : null].filter(t => t !== null).join(' · ')
    const name = nameOf(r)
    const { label, labelTicket } = labelOf(r)
    const target: OrchestratorTarget | null = targetOf(r, live.file)
    const row: OrchestratorRow = {
      key: r.key,
      sessionId: r.sessionId,
      depth: entry.depth,
      role: r.role,
      name,
      label,
      labelTicket,
      ticket: r.ticket,
      status: view.status,
      since: needed.length > 0 ? needed[0]!.since : view.since,
      needs,
      needsYou: needs.length > 0,
      waits: waits === '' ? view.waits : waits,
      progress: progressOf(r.tasks),
      tasks: r.tasks,
      deps: [...deps].sort((a, b) => Number(b.open) - Number(a.open) || a.since - b.since),
      holds: r.holds,
      isSelf: r.key === selfKey,
      adopted: entry.adopted,
      target,
      mux: r.mux,
      waitedOnBy: waiters.get(r.key) ?? [],
      ended: known && !live.live,
      finishedAt: finishedAtOf(r, view.status, input.goneSeen),
    }
    return [row]
  })
}

/** True when a row is still in motion: neither done nor gone. */
export function isActive(row: OrchestratorRow): boolean {
  return row.status !== 'done' && row.status !== 'gone'
}

/** True when two row lists draw the same. */
export function sameRows(a: readonly OrchestratorRow[], b: readonly OrchestratorRow[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
