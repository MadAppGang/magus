// The tick and the capture loop. Takes a Host only.
//
// A tick: is this session in a family (its index entry exists and names a record whose
// sessionId is its own id)? If not, nothing else is read and the next check is 5 s away. If
// so: the modification times of `sessions/`, `progress/` and `notes/`, and only when one of them moved
// or its last listing is RELIST_MS old, that directory's listing and the files in it that are new
// or whose time or size changed; every other record comes from the copy kept since the last read. Then a `ps` snapshot of
// every process when one is due, the session files of the live ones, the merge into rows,
// ROWS. The version of the plugin that is installed now is read every VERSION_CHECK_MS. The
// capture loop reads the shown session's screen into SCREEN once a second while the pane is placed.

import type { OrchestratorRecord, OrchestratorRow } from '../../types'
import { familyRootLookup, isSessionId, parentLookup, parseIdentity, parsePsStarts, psAllArgv } from '../../scripts/lib/state-core'
import {
  ACTIVE_TICK_MS,
  AGE_REFRESH_MS,
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  CAPTURE_MISSES,
  CAPTURE_MS,
  GONE_SCREEN_NOTE,
  LIVE_RECHECK_MS,
  PLAIN_CHECK_MS,
  PLUGIN_VERSION,
  QUIET_TICK_MS,
  RELIST_MS,
  RUN_TIMEOUT_MS,
  SHOW_PANE_ID,
  VERSION_CHECK_MS,
  versionNote,
} from './domain'
import { EMPTY_ROWS, messageOf, type Host, type OrchestratorEnv } from './host'
import { screenNote } from './layout'
import {
  SESSION_FILE_RE,
  aliasPathOf,
  candidatesOf,
  hasIncarnation,
  identityPathOf,
  installedVersionOf,
  isActive,
  keyOfFileName,
  livenessOf,
  mergeRows,
  notesPathOf,
  parseRecords,
  parseSessionFile,
  pathsOf,
  pluginRootPathOf,
  psProblem,
  progressPathOf,
  sameRows,
  trackGone,
  type GoneMemo,
  type Liveness,
  type Paths,
  type RecordFiles,
  type SessionFile,
} from './model'
import { captureArgv, ownMuxOf, type OwnMux } from './mux'
import { sameProcess } from '../../scripts/lib/state-core'

// ── module state: dies with a hot reload; the first hook after it starts the loop again ──

type Phase = 'idle' | 'scheduled' | 'running'
/** gen: the number of the one scheduled tick that may run; an earlier one fires as a no-op. */
const loop: { phase: Phase; rerun: boolean; failures: number; gen: number } = { phase: 'idle', rerun: false, failures: 0, gen: 0 }
/** When this band first saw each record of the family end: what a gone row's fold counts from. */
let goneMemo: GoneMemo = { goneSeen: new Map(), liveSeen: new Set() }
/** The capture loop: its generation (a stop or a restart bumps it) and whether one is pending. */
const capture: { gen: number; live: boolean } = { gen: 0, live: false }
/**
 * The last `ps` snapshot (pid → lstart) and when it was taken, and the incarnations
 * (`pid|procStart`) a snapshot found gone: a process that ended never comes back, and a pid
 * reused by another process carries another start time, so it is another key.
 */
const procs: { snapshot: Map<number, string>; at: number; dead: Set<string> } = { snapshot: new Map(), at: -Infinity, dead: new Set() }
/** What recordCache.dirs holds for a directory with a listed file that could not be read; no directory has this time. */
const FILE_MISSED = -1
/** What it holds for a `notes/` that is there and could not be listed; no directory has this time either. */
const NOT_LISTED = -2
/** What the header says about the installed version, and when that was read. */
const version: { note: string | null; at: number } = { note: null, at: -Infinity }
/**
 * The record files last read, per directory (`sessions/`, `progress/`, `notes/`): the directory's
 * modification time when it was listed (null when it had none, FILE_MISSED when a file listed
 * in it could not be read and NOT_LISTED when the directory itself could not, so it is listed again), when it was listed, each file's time, size and
 * text by name, and the records parsed from them. Every create, rename over and removal in a directory moves
 * its time, and the record store writes only by those, so an unmoved directory holds the files
 * as last read; a listing older than RELIST_MS is taken again anyway, which bounds how long a
 * refused listing or a write in the same timestamp quantum as the stat stays unseen.
 */
type CachedFile = { mtimeMs: number; size: number; text: string }
const recordCache: {
  dirs: Map<string, number | null>
  listedAt: Map<string, number>
  files: Map<string, Map<string, CachedFile>>
  records: OrchestratorRecord[] | null
} = {
  dirs: new Map(),
  listedAt: new Map(),
  files: new Map(),
  records: null,
}
/** The environment does not change under a running process: read once per load. */
let envCache: OrchestratorEnv | null = null

export async function envOf(host: Host): Promise<OrchestratorEnv> {
  envCache ??= await host.env()
  return envCache
}

/** The multiplexer this session runs in, from its own row; none before the first tick. */
export async function ownMux(host: Host): Promise<OwnMux> {
  const { selfKey, rows } = await host.store.rows.read()
  const self = selfKey === null ? undefined : rows.find(r => r.key === selfKey)
  return ownMuxOf(self ?? null, await envOf(host))
}

// ── the loop ──────────────────────────────────────────────────────────────────

function schedule(host: Host, ms: number): void {
  const gen = ++loop.gen
  loop.phase = 'scheduled'
  host.after(ms, () => {
    if (gen === loop.gen) void tick(host)
  })
}

/** Starts the loop when none runs; otherwise does nothing (every render calls it). */
export function ensureLoop(host: Host): void {
  if (loop.phase === 'idle') schedule(host, 0)
}

/** Runs a tick now rather than at the next scheduled one: a press that changes what is drawn. */
export function kick(host: Host): void {
  if (loop.phase === 'running') loop.rerun = true
  else schedule(host, 0)
}

function backoff(): number {
  return Math.min(BACKOFF_BASE_MS * 2 ** (loop.failures - 1), BACKOFF_MAX_MS)
}

/**
 * The key of the record this session owns, or null. While the index entry is missing this is
 * one `exists` and nothing else. Ownership is the record's `sessionId`, never the entry alone.
 */
async function ownedKey(host: Host, paths: Paths, sessionId: string): Promise<string | null> {
  if (!isSessionId(sessionId)) return null
  const alias = aliasPathOf(paths, sessionId)
  if (!(await host.exists(alias))) return null
  const key = (await host.read(alias))?.trim() ?? ''
  const text = key === '' ? null : await host.read(identityPathOf(paths, key))
  const identity = text === null ? null : parseIdentity(text)
  return identity !== null && identity.key === key && identity.sessionId === sessionId ? key : null
}

/**
 * Brings one directory's cached record files up to date; true when they changed. The time is
 * taken before the listing, so a write landing between the two is seen on the next call. The
 * directory is listed when its time moved, when the last listing is RELIST_MS old, or when the
 * clock stepped back past it. A file whose name, time and size match the cache is not read
 * again; one that cannot be read is left out and not cached, and the directory is listed
 * again on the next call. With `unreadable`, a file that is still there is not left out: that
 * text stands for it, and it is read again on the next call; and a directory that is there and
 * cannot be listed keeps the files last read, marked NOT_LISTED. A directory with no time is listed every call while files are known in
 * it; one that is not there yet, like `notes/` before the first note, only as the others are.
 */
async function syncDir(host: Host, dir: string, pathOf: (key: string) => string, now: number, unreadable?: string): Promise<boolean> {
  const m = await host.mtime(dir)
  const cached = recordCache.files.get(dir)
  const listedAt = recordCache.listedAt.get(dir) ?? -Infinity
  const fresh = now - listedAt < RELIST_MS && now >= listedAt
  if (cached !== undefined && (m !== null || cached.size === 0) && recordCache.dirs.get(dir) === m && fresh) return false
  const wasListed = recordCache.dirs.get(dir) !== NOT_LISTED
  const entries = await host.list(dir)
  if (entries === null && unreadable !== undefined) {
    recordCache.files.set(dir, cached ?? new Map())
    recordCache.dirs.set(dir, NOT_LISTED)
    recordCache.listedAt.set(dir, now)
    return wasListed
  }
  const next = new Map<string, CachedFile>()
  let changed = cached === undefined || !wasListed
  let missed = false
  for (const entry of entries ?? []) {
    const key = keyOfFileName(entry.name)
    if (key === null) continue
    const old = cached?.get(key)
    if (old !== undefined && old.mtimeMs === entry.mtimeMs && old.size === entry.size) {
      next.set(key, old)
      continue
    }
    changed = true
    const text = await host.read(pathOf(key))
    if (text !== null) next.set(key, { mtimeMs: entry.mtimeMs, size: entry.size, text })
    else {
      missed = true
      // no file has this time, so the text is never taken for what the file says
      if (unreadable !== undefined && (await host.exists(pathOf(key)))) next.set(key, { mtimeMs: Number.NaN, size: entry.size, text: unreadable })
    }
  }
  if (cached !== undefined && [...cached.keys()].some(k => !next.has(k))) changed = true
  recordCache.files.set(dir, next)
  recordCache.dirs.set(dir, missed ? FILE_MISSED : m)
  recordCache.listedAt.set(dir, now)
  return changed
}

/** Every record, parsed again only when `sessions/`, `progress/` or `notes/` changed since the last call. */
async function readRecords(host: Host, paths: Paths, now: number): Promise<OrchestratorRecord[]> {
  const sessionsDir = `${paths.stateDir}/sessions`
  const progressDir = `${paths.stateDir}/progress`
  const notesDir = `${paths.stateDir}/notes`
  const sessionsChanged = await syncDir(host, sessionsDir, key => identityPathOf(paths, key), now)
  const progressChanged = await syncDir(host, progressDir, key => progressPathOf(paths, key), now)
  // "" never parses: notes that are there and cannot be read are one row's damage, not an absence of questions
  const notesChanged = await syncDir(host, notesDir, key => notesPathOf(paths, key), now, '')
  if (recordCache.records !== null && !sessionsChanged && !progressChanged && !notesChanged) return recordCache.records
  const progress = recordCache.files.get(progressDir)!
  const notes = recordCache.files.get(notesDir)!
  const files = new Map<string, RecordFiles>()
  for (const [key, f] of recordCache.files.get(sessionsDir)!) {
    files.set(key, { identity: f.text, progress: progress.get(key)?.text ?? null, notes: notes.get(key)?.text ?? null })
  }
  const records = parseRecords(files)
  // the questions last read stay, but there may be newer ones that nobody can see
  recordCache.records = recordCache.dirs.get(notesDir) === NOT_LISTED ? records.map(r => ({ ...r, notesUnreadable: true })) : records
  return recordCache.records
}

async function scanSessionFiles(host: Host, paths: Paths): Promise<SessionFile[]> {
  const out: SessionFile[] = []
  for (const entry of (await host.list(paths.sessionsDir)) ?? []) {
    if (!SESSION_FILE_RE.test(entry.name)) continue
    const text = await host.read(`${paths.sessionsDir}/${entry.name}`)
    const file = text === null ? null : parseSessionFile(text)
    if (file !== null) out.push(file)
  }
  return out
}

/**
 * Liveness of every candidate, from a `ps` snapshot of every process: macOS `ps` takes
 * seconds when `-p` names more than one pid, while one `-A` listing takes a fraction of one.
 * The incarnations checked are every recorded (pid, procStart) and, for a record with none,
 * those of the session files carrying its id; one found gone earlier is not checked again.
 * A fresh snapshot is taken when the last is LIVE_RECHECK_MS old, is dated after now (the
 * clock stepped back), or does not confirm some incarnation (a new pid, or no snapshot yet).
 * Then the session file of each live recorded pid is read. `known: false` when `ps` could not
 * run or exited non-zero, and `unreadable` then says why.
 */
async function livenessAll(
  host: Host,
  paths: Paths,
  candidates: readonly OrchestratorRecord[],
  now: number,
): Promise<{ live: Map<string, Liveness>; known: boolean; unreadable: string | null }> {
  const scanned = candidates.some(r => !hasIncarnation(r)) ? await scanSessionFiles(host, paths) : []
  const incarnations: { pid: number; procStart: string | null }[] = []
  for (const r of candidates) {
    if (r.pid !== null && r.procStart !== null) incarnations.push({ pid: r.pid, procStart: r.procStart })
    else for (const f of scanned) if (f.sessionId === r.sessionId) incarnations.push({ pid: f.pid, procStart: f.procStart })
  }
  const toCheck = incarnations.filter(i => !procs.dead.has(`${i.pid}|${i.procStart}`))
  const confirmed = (i: { pid: number; procStart: string | null }) => sameProcess(i.procStart, procs.snapshot.get(i.pid) ?? null)
  let starts = procs.snapshot
  let known = true
  let unreadable: string | null = null
  if (toCheck.length > 0 && (now - procs.at >= LIVE_RECHECK_MS || now < procs.at || !toCheck.every(confirmed))) {
    const r = await host.attempt(psAllArgv(), RUN_TIMEOUT_MS)
    // a successful `ps -A` always exits 0; any other result is no snapshot at all
    unreadable = psProblem(r)
    if ('refused' in r || unreadable !== null) {
      known = false
      starts = new Map()
    } else {
      procs.snapshot = starts = parsePsStarts(r.stdout)
      procs.at = now
      for (const i of toCheck) if (!confirmed(i)) procs.dead.add(`${i.pid}|${i.procStart}`)
    }
  }
  const files = new Map<number, SessionFile>()
  for (const r of candidates) {
    // read only for a pid the snapshot confirms, and adopted only when its own procStart matches
    // the record (livenessOf), so a pid reused since the last snapshot is never adopted
    if (r.pid === null || files.has(r.pid) || !sameProcess(r.procStart, starts.get(r.pid) ?? null)) continue
    const text = await host.read(`${paths.sessionsDir}/${r.pid}.json`)
    const file = text === null ? null : parseSessionFile(text)
    if (file !== null) files.set(r.pid, file)
  }
  const live = new Map<string, Liveness>()
  for (const r of candidates) live.set(r.key, livenessOf(r, starts, files, scanned))
  return { live, known, unreadable }
}

/** The rows of `selfKey`'s family, read now, and why liveness could not be read (null when it was). */
async function familyRows(host: Host, paths: Paths, selfKey: string, now: number): Promise<{ rows: OrchestratorRow[]; unreadable: string | null }> {
  const records = await readRecords(host, paths, now)
  const self = records.find(r => r.key === selfKey)
  if (!self) return { rows: [], unreadable: null }
  // one root lookup for the whole tick, over every record read
  const rootOf = familyRootLookup(parentLookup(records))
  const candidates = candidatesOf(selfKey, records, rootOf)
  const { live, known, unreadable } = await livenessAll(host, paths, candidates, now)
  goneMemo = trackGone(goneMemo, candidates, live, known, now)
  return { rows: mergeRows({ selfKey, records: candidates, live, known, now, rootOf, goneSeen: goneMemo.goneSeen }), unreadable }
}

/** What the header says while this module is older than the installed plugin; read every VERSION_CHECK_MS. */
async function versionNoteNow(host: Host, paths: Paths, now: number): Promise<string | null> {
  if (now - version.at < VERSION_CHECK_MS && now >= version.at) return version.note
  const text = await host.read(pluginRootPathOf(paths))
  version.note = versionNote(PLUGIN_VERSION, text === null ? null : installedVersionOf(text))
  version.at = now
  return version.note
}

/** One tick; then the next is scheduled by what it found. */
export async function tick(host: Host): Promise<void> {
  loop.phase = 'running'
  loop.rerun = false
  let delay = PLAIN_CHECK_MS
  try {
    const paths = pathsOf(await envOf(host))
    const sessionId = await host.sessionId()
    const selfKey = paths === null ? null : await ownedKey(host, paths, sessionId)
    const before = await host.store.rows.read()
    if (paths === null || selfKey === null) {
      if (before.selfKey !== null || before.rows.length > 0) await host.store.rows.update(() => EMPTY_ROWS)
    } else {
      const now = await host.now()
      const { rows, unreadable } = await familyRows(host, paths, selfKey, now)
      const note = await versionNoteNow(host, paths, now)
      await host.store.rows.update(prev =>
        prev.selfKey === selfKey && sameRows(prev.rows, rows) && (prev.unreadable ?? null) === unreadable && (prev.versionNote ?? null) === note && now - prev.at < AGE_REFRESH_MS
          ? prev
          : { at: now, selfKey, rows, unreadable, versionNote: note },
      )
      if (before.selfKey === null) host.invalidate()
      delay = rows.some(isActive) ? ACTIVE_TICK_MS : QUIET_TICK_MS
    }
    loop.failures = 0
  } catch (err) {
    loop.failures += 1
    delay = backoff()
    host.debug(`orchestrator tick failed (${loop.failures}): ${messageOf(err)}`)
  }
  schedule(host, loop.rerun ? 0 : delay)
}

// ── the capture loop ─────────────────────────────────────────────────────────

/** Stops the capture loop: the pane closed, or it shows nothing to capture. */
export function stopCapture(): void {
  capture.gen += 1
  capture.live = false
}

/** Starts the capture loop when none runs (every pane render calls it). */
export function ensureCapture(host: Host): void {
  if (capture.live) return
  captureNow(host)
}

/** Captures now and keeps capturing: a Show press, or a switch to another session. */
export function captureNow(host: Host): void {
  const gen = ++capture.gen
  capture.live = true
  void captureTick(host, gen)
}

function trimScreen(stdout: string): string[] {
  const lines = stdout.replace(/\r/g, '').split('\n')
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop()
  return lines
}

async function captureTick(host: Host, gen: number): Promise<void> {
  if (gen !== capture.gen) return
  let again = false
  try {
    again = await captureOnce(host)
  } catch (err) {
    host.debug(`orchestrator capture failed: ${messageOf(err)}`)
    again = true
  }
  if (gen !== capture.gen) return
  if (again) host.after(CAPTURE_MS, () => void captureTick(host, gen))
  else capture.live = false
}

/** One capture of the shown session; false when there is nothing (more) to capture. */
async function captureOnce(host: Host): Promise<boolean> {
  const show = await host.store.show.read()
  if (!show.open || show.key === null) return false
  if (!(await host.panes()).some(p => p.id === SHOW_PANE_ID && p.isPlaced)) return false
  const row = (await host.store.rows.read()).rows.find(r => r.key === show.key)
  if (!row || row.target === null || screenNote(row, await ownMux(host)) !== null) return false
  const key = row.key
  const screen = await host.store.screen.read()
  if (screen.key === key && screen.error === GONE_SCREEN_NOTE) return false
  const r = await host.run(captureArgv(row.target), RUN_TIMEOUT_MS)
  const now = await host.now()
  if (r !== null && r.exitCode === 0) {
    await host.store.screen.update(() => ({ key, lines: trimScreen(r.stdout), at: now, error: null, misses: 0 }))
    return true
  }
  const written = await host.store.screen.update(s => {
    const misses = (s.key === key ? s.misses : 0) + 1
    return {
      key,
      lines: s.key === key ? s.lines : [],
      at: s.key === key ? s.at : now,
      error: misses >= CAPTURE_MISSES ? GONE_SCREEN_NOTE : null,
      misses,
    }
  })
  return written.error === null
}
