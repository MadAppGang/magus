// The rows of a family as they are now, for a script: what the band's module
// gathers through its host, read here with Bun's own file and process calls and
// merged by the same functions (hooks/status/model.ts).
//
// One call takes one process table at most. A record file is read again only
// when its time, size or inode changed: every write of the record store creates,
// renames over or removes a file, which moves the folder's time, so a folder whose
// time stands still is not even listed. File times move in steps, so a second
// write within one step keeps the time: one younger than SETTLED_MS when it was
// taken is not trusted, and the next call lists or reads again. A listing older
// than RELIST_MS is taken again anyway.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { LIVE_RECHECK_MS, RELIST_MS, RUN_TIMEOUT_MS } from "../../hooks/status/domain.ts";
import {
  type GoneMemo,
  type Liveness,
  type RecordFiles,
  type SessionFile,
  SESSION_FILE_RE,
  candidatesOf,
  hasIncarnation,
  keyOfFileName,
  livenessOf,
  mergeRows,
  parseRecords,
  parseSessionFile,
  trackGone,
} from "../../hooks/status/model.ts";
import type { OrchestratorRecord, OrchestratorRow } from "../../types/index.d.ts";
import type { StoreContext } from "./record-store.ts";
import { type OrphanNotes, familyRootLookup, orphanNotes, parentLookup, parseIdentity, parsePsStarts, psAllArgv, sameProcess } from "./state-core.ts";

/** What one call leaves for the next: when each session was seen to end, and the last process table with its time. */
export type RowsMemo = { gone: GoneMemo; psAt: number; starts: Map<number, string> };

export type RowsNow = {
  records: OrchestratorRecord[];
  rows: OrchestratorRow[];
  live: ReadonlyMap<string, Liveness>;
  known: boolean;
  orphans: OrphanNotes[];
  /** The keys of the identity files that do not parse. */
  damaged: string[];
  memo: RowsMemo;
};

/** How old a file's time must be before no later write can have the same one. */
const SETTLED_MS = 100;

/** Whether a file time taken just now can be trusted to change with the next write. */
export function isSettled(mtimeMs: number): boolean {
  return Date.now() - mtimeMs >= SETTLED_MS;
}

/** `mtimeMs` is NaN, which equals nothing, when the copy must be taken again on the next call. */
type CachedFile = { mtimeMs: number; size: number; ino: number; text: string };
type Folder = { mtimeMs: number | null; listedAt: number; files: Map<string, CachedFile> };

/**
 * What the record files hold: the records; the notes whose identity file is gone
 * or damaged; and the keys of the identity files that do not parse, whose
 * sessions no record shows.
 */
type ReadFiles = Pick<RowsNow, "records" | "orphans" | "damaged">;

/**
 * Per state folder, the copies of its files and what was made of them. The two
 * are stored as one: copies that are newer than `read` would keep a change out
 * of it for good.
 */
const caches = new Map<string, { notes: Folder; progress: Folder; sessions: Folder; read: ReadFiles }>();

function isMissing(err: unknown): boolean {
  return (err as NodeJS.ErrnoException).code === "ENOENT";
}

/** What `read` gives, or null when the file or folder is not there. Any other failure is thrown: it must not look like nothing. */
function unlessMissing<T>(read: () => T): T | null {
  try {
    return read();
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/** The text of a file that no other file depends on, null when it is not there or cannot be read. */
function textOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * The copies of a folder's record files, brought up to date from `cached`, and
 * whether one changed. The folder's time is taken before the listing, so a write that lands
 * between the two is seen on the next call. A file that is there and cannot be
 * read throws, unless `unreadable` gives the text to take for it; it is then
 * read again on the next call.
 */
function syncFolder(dir: string, now: number, cached: Folder | undefined, unreadable?: string): { folder: Folder; changed: boolean } {
  const mtimeMs = unlessMissing(() => statSync(dir).mtimeMs);
  const settled = mtimeMs === null || isSettled(mtimeMs);
  const fresh = cached !== undefined && now >= cached.listedAt && now - cached.listedAt < RELIST_MS;
  if (cached !== undefined && fresh && cached.mtimeMs === mtimeMs) return { folder: cached, changed: false };
  const files = new Map<string, CachedFile>();
  let changed = cached === undefined;
  let missed = false;
  for (const name of unlessMissing(() => readdirSync(dir)) ?? []) {
    const key = keyOfFileName(name);
    if (key === null) continue;
    const path = join(dir, name);
    const stat = unlessMissing(() => statSync(path));
    if (stat === null) continue;
    const { size, ino } = stat;
    const fileTime = isSettled(stat.mtimeMs) ? stat.mtimeMs : Number.NaN;
    const old = cached?.files.get(key);
    if (old !== undefined && old.mtimeMs === stat.mtimeMs && old.size === size && old.ino === ino) {
      files.set(key, old);
      continue;
    }
    changed = true;
    try {
      files.set(key, { mtimeMs: fileTime, size, ino, text: readFileSync(path, "utf8") });
    } catch (err) {
      if (isMissing(err)) continue;
      if (unreadable === undefined) throw err;
      files.set(key, { mtimeMs: Number.NaN, size, ino, text: unreadable });
      missed = true;
    }
  }
  if (cached !== undefined && [...cached.files.keys()].some((key) => !files.has(key))) changed = true;
  return { folder: { mtimeMs: missed || !settled ? Number.NaN : mtimeMs, listedAt: now, files }, changed };
}

function textsOf(folder: Folder): Map<string, string> {
  return new Map([...folder.files].map(([key, file]) => [key, file.text]));
}

/** What the texts of the three folders hold, each by key. */
function parsedFiles(identities: ReadonlyMap<string, string>, progress: ReadonlyMap<string, string>, notes: ReadonlyMap<string, string>): ReadFiles {
  const files = new Map([...identities].map(([key, identity]): [string, RecordFiles] => [key, { identity, progress: progress.get(key) ?? null, notes: notes.get(key) ?? null }]));
  return {
    records: parseRecords(files),
    orphans: orphanNotes(identities, notes),
    damaged: [...identities].flatMap(([key, text]) => (parseIdentity(text) === null ? [key] : [])).sort(),
  };
}

/** Everything the state folder records of sessions. Throws when the folder or one of its identity or progress files cannot be read. */
function readRecords(ctx: StoreContext, now: number): ReadFiles {
  const last = caches.get(ctx.stateDir);
  // A notes file that cannot be read is one session's damage, as one that does not parse is: "" never parses.
  // The notes come first: a session writes its identity before its notes, so notes seen here without one have lost it.
  const notes = syncFolder(join(ctx.stateDir, "notes"), now, last?.notes, "");
  const progress = syncFolder(join(ctx.stateDir, "progress"), now, last?.progress);
  const sessions = syncFolder(join(ctx.stateDir, "sessions"), now, last?.sessions);
  const changed = notes.changed || progress.changed || sessions.changed;
  const read = last !== undefined && !changed ? last.read : parsedFiles(textsOf(sessions.folder), textsOf(progress.folder), textsOf(notes.folder));
  caches.set(ctx.stateDir, { notes: notes.folder, progress: progress.folder, sessions: sessions.folder, read });
  return read;
}

function sessionFileAt(path: string): SessionFile | null {
  const text = textOrNull(path);
  return text === null ? null : parseSessionFile(text);
}

function scanSessionFiles(dir: string): SessionFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((name) => (SESSION_FILE_RE.test(name) ? (sessionFileAt(join(dir, name)) ?? []) : []));
}

/** Every process with its start time, or null when `ps` could not say. */
function processTable(): Map<number, string> | null {
  try {
    const p = Bun.spawnSync(psAllArgv(), { cwd: "/", stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: RUN_TIMEOUT_MS, killSignal: "SIGKILL" });
    return p.exitCode === 0 ? parsePsStarts(p.stdout.toString()) : null;
  } catch {
    return null;
  }
}

/** Who runs among `records`, as livenessOf decides it from the process table and Claude Code's session files. */
function livenessNow(
  ctx: StoreContext,
  records: readonly OrchestratorRecord[],
  now: number,
  memo: Pick<RowsMemo, "psAt" | "starts">,
): { live: Map<string, Liveness>; known: boolean; psAt: number; starts: Map<number, string> } {
  const dir = join(ctx.claudeConfigDir, "sessions");
  const scanned = records.some((r) => !hasIncarnation(r)) ? scanSessionFiles(dir) : [];
  const incarnations = records.flatMap((r): Pick<SessionFile, "pid" | "procStart">[] =>
    r.pid !== null && r.procStart !== null ? [{ pid: r.pid, procStart: r.procStart }] : scanned.filter((f) => f.sessionId === r.sessionId),
  );
  const confirmed = incarnations.every((i) => sameProcess(i.procStart, memo.starts.get(i.pid) ?? null));
  const due = now < memo.psAt || now - memo.psAt >= LIVE_RECHECK_MS || !confirmed;
  const table = due && incarnations.length > 0 ? processTable() : memo.starts;
  const starts = table ?? new Map<number, string>();
  const files = new Map<number, SessionFile>();
  for (const r of records) {
    if (r.pid === null || files.has(r.pid) || !sameProcess(r.procStart, starts.get(r.pid) ?? null)) continue;
    const file = sessionFileAt(join(dir, `${r.pid}.json`));
    if (file !== null) files.set(r.pid, file);
  }
  return {
    live: new Map(records.map((r) => [r.key, livenessOf(r, starts, files, scanned)] as const)),
    known: table !== null,
    ...(table === null || table === memo.starts ? { psAt: memo.psAt, starts: memo.starts } : { psAt: now, starts: table }),
  };
}

/**
 * The rows of the family `selfKey` sees, and the records of every session in
 * the products and families on them; both are empty when `selfKey` has no
 * record. `live` has the process of each of those records; a record without a
 * row is not an ended session. `known` is false when the process table could not
 * be read: `live` then says nothing, and no row says that a session ended.
 * `orphans` and `damaged` are the whole folder's. Pass the returned memo to the
 * next call. Throws when the state folder cannot be read.
 */
export function rowsNow(
  ctx: StoreContext,
  selfKey: string,
  now: number,
  memo: RowsMemo = { gone: { goneSeen: new Map(), liveSeen: new Set() }, psAt: Number.NEGATIVE_INFINITY, starts: new Map() },
): RowsNow {
  const { records: all, orphans, damaged } = readRecords(ctx, now);
  const rootOf = familyRootLookup(parentLookup(all));
  const records = candidatesOf(selfKey, all, rootOf);
  const { live, known, psAt, starts } = livenessNow(ctx, records, now, memo);
  const gone = trackGone(memo.gone, records, live, known, now);
  const rows = mergeRows({ selfKey, records, live, known, now, rootOf, goneSeen: gone.goneSeen });
  return { records, rows, live, known, orphans, damaged, memo: { gone, psAt, starts } };
}
