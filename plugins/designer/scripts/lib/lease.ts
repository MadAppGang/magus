/**
 * lease.ts — the Storybook lease records `storybook.ts` keeps, one per project.
 *
 * A record (`designer.storybook/1`) lives at `<cache>/magus/designer/storybook/<projectHash>.json`
 * (`storybookRecordDir()` in `capture-policy.ts`, which reads the same files to decide which
 * Storybook origins are trusted-local). It names the server (`startedBy` designer or foreign, the
 * `serve` pid, the port) and the runs using it, one lease per run directory.
 *
 * Every change to a record happens under `<projectHash>.lock`, an exclusive-create file that a
 * holder older than `LOCK_STALE_MS` is presumed dead and the lock is taken over. Writes go to a
 * temporary file renamed over the record, so a reader never sees half a document.
 *
 * Expiry: a lease whose last renewal (`touchedAt`) is older than the record's `idleMs` has
 * expired. A designer-started server exits itself when no live lease is left; nothing stops a
 * server while another run's lease is live, and nothing ever stops a foreign one.
 *
 * Identity: a designer record carries the server's origin secret, so the record is written
 * user-only (0600). A designer-started server is live only while the server on its port proves
 * it holds that secret (`lib/origin-proof.ts`); no process listing is needed to tell it from a
 * reused pid or another program on the same port.
 */

import { createHash } from "node:crypto";
import { chmodSync, closeSync, existsSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { storybookRecordDir } from "./capture-policy.ts";
import { proveOrigin } from "./origin-proof.ts";
import { SCHEMAS, serialiseDocument, validateDocument, type StorybookLease, type StorybookRecord } from "./schema.ts";

/** A lease not renewed for this long has expired (30 minutes). */
export const DEFAULT_IDLE_MS = 30 * 60 * 1000;
/** A lock file older than this belongs to a holder that died; it is taken over. */
export const LOCK_STALE_MS = 10_000;
/** How long `withRecord` keeps trying to take a held lock before it gives up. */
export const LOCK_WAIT_MS = 15_000;

export class LeaseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LeaseError";
  }
}

/** The 16-hex identity of a project directory (its real path). */
export function projectHash(projectDir: string): string {
  let real: string;
  try {
    real = realpathSync(resolve(projectDir));
  } catch {
    real = resolve(projectDir);
  }
  return createHash("sha256").update(real).digest("hex").slice(0, 16);
}

export function recordPath(projectDir: string, dir: string = storybookRecordDir()): string {
  return join(dir, `${projectHash(projectDir)}.json`);
}

function lockPath(record: string): string {
  return record.replace(/\.json$/, ".lock");
}

export function nowIso(now: number = Date.now()): string {
  return new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function originOf(port: number): string {
  return `http://127.0.0.1:${port}`;
}

/**
 * Seconds since `pid` started and its command line, from `ps`; null when it is not running or
 * `ps` cannot run (a sandbox may deny it). Only ever an extra signal: nothing requires it.
 */
export function processInfo(pid: number): { ageSeconds: number; command: string } | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  let r: ReturnType<typeof Bun.spawnSync>;
  try {
    r = Bun.spawnSync(["ps", "-o", "etime=", "-o", "command=", "-p", String(pid)], { stdout: "pipe", stderr: "ignore" });
  } catch {
    return null;
  }
  const line = new TextDecoder().decode(r.stdout).trim();
  // etime is [[dd-]hh:]mm:ss
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)\s+(.*)$/s.exec(line);
  if (m === null) return null;
  const [, d, h, mm, ss, command] = m;
  const ageSeconds = Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(mm) * 60 + Number(ss);
  return { ageSeconds, command: command as string };
}

/** How long after its record was written a server may take to answer on its port. */
export const STARTUP_WINDOW_MS = 10 * 60 * 1000;
/** How far from a record's `startedAt` the process its pid names may have started, when `ps` can say. */
const RECORDED_START_SLACK_MS = 300_000;

export interface ServerState {
  /**
   * `alive`: `serve` runs and the server on the port proves it holds the record's secret.
   * `starting`: `serve` runs and nothing answers on the port yet, within `STARTUP_WINDOW_MS`
   * of the record. `dead`: anything else; the record no longer describes a working server.
   */
  state: "alive" | "starting" | "dead";
  why: string;
  /** The process that proved the secret, when one did (an orphaned Storybook after `serve` died). */
  answeringPid: number | null;
}

/**
 * The state of a designer-started record's server, decided by who answers on its port: a
 * server holding the record's secret is the one designer started, whatever pid it has, and a
 * reused pid or another program on the port cannot prove it. Spawns no process; `ps`, when it
 * runs, only refines a silent port (a pid that now names another program is not starting).
 */
export async function designerServerState(record: StorybookRecord, now: number = Date.now()): Promise<ServerState> {
  const dead = (why: string, answeringPid: number | null = null): ServerState => ({ state: "dead", why, answeringPid });
  if (record.startedBy !== "designer" || record.pid === null) return dead("not a designer-started server");
  if (record.secret === undefined) return dead("the record carries no origin secret");
  const proof = await proveOrigin(originOf(record.port), record.secret);
  const serveRuns = pidAlive(record.pid);
  if (proof.state === "proven") {
    return serveRuns ? { state: "alive", why: `pid ${proof.pid} proved the record's secret`, answeringPid: proof.pid } : dead(`serve pid ${record.pid} is not running; its Storybook pid ${proof.pid} still answers`, proof.pid);
  }
  if (proof.state === "refuted") return dead(proof.why);
  if (!serveRuns) return dead(`serve pid ${record.pid} is not running and nothing answers at ${originOf(record.port)}`);
  const recorded = Date.parse(record.startedAt);
  if (!Number.isFinite(recorded) || now - recorded > STARTUP_WINDOW_MS) {
    return dead(`nothing has answered at ${originOf(record.port)} within ${STARTUP_WINDOW_MS / 60_000} minutes of the record`);
  }
  const info = processInfo(record.pid);
  if (info !== null && (!/storybook/i.test(info.command) || Math.abs(now - info.ageSeconds * 1000 - recorded) > RECORDED_START_SLACK_MS)) {
    return dead(`pid ${record.pid} is no longer designer's serve process`);
  }
  return { state: "starting", why: `serve pid ${record.pid} runs; nothing answers at ${originOf(record.port)} yet`, answeringPid: null };
}

/** Whether two reads of a record describe the same server (same serve pid and secret). */
export function sameServer(a: StorybookRecord | null, b: StorybookRecord | null): boolean {
  return a !== null && b !== null && a.startedBy === b.startedBy && a.pid === b.pid && a.port === b.port && a.secret === b.secret;
}

/**
 * Origins designer treats as its own live Storybooks: a designer record whose server proves the
 * record's secret, or a `foreign` server (one that identified as this project) it holds a lease on.
 */
export async function designerStorybookOrigins(dir: string = storybookRecordDir(), now: number = Date.now()): Promise<string[]> {
  const origins = new Set<string>();
  for (const f of listRecords(dir)) {
    const r = f.record;
    if (r === null) continue;
    const live = r.startedBy === "designer" ? (await designerServerState(r, now)).state === "alive" : r.leases.length > 0;
    if (live) origins.add(originOf(r.port));
  }
  return [...origins].sort();
}

/** Reads a record; null when absent. A file that is not a valid record is an error, never ignored. */
export function readRecord(path: string): StorybookRecord | null {
  if (!existsSync(path)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new LeaseError(`${path} is not valid JSON: ${(e as Error).message}`, { cause: e });
  }
  const result = validateDocument("storybook", parsed);
  if (!result.ok) throw new LeaseError(`${path}: ${result.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
  return result.value;
}

function writeRecord(path: string, record: StorybookRecord): void {
  const text = serialiseDocument("storybook", record);
  const tmp = `${path}.${process.pid}.tmp`;
  // The record holds the server's origin secret: readable by this user only.
  writeFileSync(tmp, text, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Puts a lock moved aside back at `path`, unless a lock exists there again. */
function restoreLock(moved: string, path: string): void {
  try {
    linkSync(moved, path);
  } catch {
    // A lock exists at path again; its holder owns it.
  }
}

/**
 * Removes the lock at `path` only when it is the file this process created (`fd` is still open
 * on it): the same device and inode. A lock another run created after a takeover is a different
 * file, so it is left in place and never moved, not even briefly.
 */
function releaseLock(path: string, fd: number): void {
  let ours = false;
  try {
    const held = fstatSync(fd);
    const there = statSync(path);
    ours = held.ino === there.ino && held.dev === there.dev;
  } catch {
    return; // no lock left to release
  }
  if (ours) rmSync(path, { force: true });
}

async function takeLock(path: string): Promise<number> {
  const deadline = Date.now() + LOCK_WAIT_MS;
  let delay = 10;
  for (;;) {
    try {
      const fd = openSync(path, "wx");
      writeFileSync(fd, `${process.pid}\n`);
      return fd;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw new LeaseError(`cannot create ${path}: ${(e as Error).message}`, { cause: e });
    }
    try {
      if (Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS) {
        // Rename first: of two runs taking over the same stale lock, only one rename succeeds.
        const stale = `${path}.${process.pid}.${Date.now()}.stale`;
        renameSync(path, stale);
        // Between the stat and the rename another run may have taken over and written a fresh
        // lock; that one is put back (link fails if a lock exists again) instead of discarded.
        if (Date.now() - statSync(stale).mtimeMs <= LOCK_STALE_MS) restoreLock(stale, path);
        rmSync(stale, { force: true });
        continue;
      }
    } catch {
      continue; // released between the open and the stat
    }
    if (Date.now() > deadline) throw new LeaseError(`${path} has been held for ${LOCK_WAIT_MS} ms; another designer run is updating this record`);
    await sleep(delay + Math.random() * delay);
    delay = Math.min(delay * 2, 200);
  }
}

/**
 * Runs `change` on the current record under the lock. It returns the record to write, `null` to
 * delete the record, or `undefined` to leave it as it is. The result of `change` is returned.
 */
export async function withRecord<T>(
  path: string,
  change: (current: StorybookRecord | null) => { next: StorybookRecord | null | undefined; result: T },
): Promise<T> {
  mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
  const lock = lockPath(path);
  const fd = await takeLock(lock);
  try {
    const { next, result } = change(readRecord(path));
    if (next === null) rmSync(path, { force: true });
    else if (next !== undefined) writeRecord(path, next);
    return result;
  } finally {
    // A holder presumed dead may have had its lock taken over; remove only a lock this process holds.
    releaseLock(lock, fd);
    closeSync(fd);
  }
}

export function leaseExpired(lease: StorybookLease, idleMs: number, now: number = Date.now()): boolean {
  return now - Date.parse(lease.touchedAt) > idleMs;
}

export function liveLeases(record: StorybookRecord, now: number = Date.now()): StorybookLease[] {
  return record.leases.filter((l) => !leaseExpired(l, record.idleMs, now));
}

/** The record with `runDir`'s lease added or renewed. */
export function withLease(record: StorybookRecord, runDir: string, sessionId: string | null, now: number = Date.now()): StorybookRecord {
  const runAbs = resolve(runDir);
  const others = record.leases.filter((l) => l.runDir !== runAbs);
  const prior = record.leases.find((l) => l.runDir === runAbs);
  return { ...record, leases: [...others, { runDir: runAbs, sessionId: sessionId ?? prior?.sessionId ?? null, touchedAt: nowIso(now) }] };
}

export function withoutLease(record: StorybookRecord, runDir: string): StorybookRecord {
  const runAbs = resolve(runDir);
  return { ...record, leases: record.leases.filter((l) => l.runDir !== runAbs) };
}

export function newRecord(fields: Omit<StorybookRecord, "schema" | "leases" | "startedAt" | "childPid"> & { startedAt?: string }): StorybookRecord {
  return { schema: SCHEMAS.storybook, startedAt: fields.startedAt ?? nowIso(), childPid: null, ...fields, leases: [] };
}

// ---------------------------------------------------------------------------
// Process trees
// ---------------------------------------------------------------------------

function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function childrenOf(pid: number): number[] {
  const r = Bun.spawnSync(["pgrep", "-P", String(pid)], { stdout: "pipe", stderr: "ignore" });
  return new TextDecoder()
    .decode(r.stdout)
    .split(/\s+/)
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}

/** `pid` and every descendant, deepest first. Process groups are not used (denied in some sandboxes). */
export function processTree(pid: number): number[] {
  const out: number[] = [];
  const walk = (p: number, depth: number) => {
    if (depth > 32) return;
    for (const c of childrenOf(p)) walk(c, depth + 1);
    out.push(p);
  };
  walk(pid, 0);
  return out;
}

/** When `pid` started (ms, to `ps`'s one-second resolution); null when `ps` cannot say. */
function startedAt(pid: number, now: number = Date.now()): number | null {
  const info = processInfo(pid);
  return info === null ? null : now - info.ageSeconds * 1000;
}

/**
 * SIGTERM `pid` and its descendants, then SIGKILL whatever is left after 5 s. Each process's
 * start time is taken before SIGTERM and read again right before SIGKILL; a pid that now names
 * a process started at another time was reused, and is not killed. When `ps` cannot say at the
 * start, there is nothing to compare and the escalation goes ahead as before.
 */
export async function killTree(pid: number): Promise<void> {
  const tree = processTree(pid);
  const identity = new Map(tree.map((p) => [p, startedAt(p)] as const));
  for (const p of tree) {
    try {
      process.kill(p, "SIGTERM");
    } catch {
      // already gone
    }
  }
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && tree.some(pidAlive)) await sleepMs(100);
  for (const p of tree) {
    if (!pidAlive(p)) continue;
    const before = identity.get(p) ?? null;
    if (before !== null) {
      const now = startedAt(p);
      if (now === null || Math.abs(now - before) > 2000) continue;
    }
    try {
      process.kill(p, "SIGKILL");
    } catch {
      // already gone
    }
  }
}

export interface RecordFile {
  path: string;
  record: StorybookRecord | null;
  error: string | null;
}

/** Every record in the directory, unreadable ones included with their error. */
export function listRecords(dir: string = storybookRecordDir()): RecordFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => /^[0-9a-f]{16}\.json$/.test(n))
    .sort()
    .map((n) => {
      const path = join(dir, n);
      try {
        return { path, record: readRecord(path), error: null };
      } catch (e) {
        return { path, record: null, error: (e as Error).message };
      }
    });
}

/** Renews `runDir`'s lease in every record that holds one. Returns the records renewed. */
export async function renewLease(runDir: string, dir: string = storybookRecordDir()): Promise<string[]> {
  const runAbs = resolve(runDir);
  const renewed: string[] = [];
  for (const f of listRecords(dir)) {
    if (f.record === null || !f.record.leases.some((l) => l.runDir === runAbs)) continue;
    await withRecord(f.path, (current) => {
      if (current === null || !current.leases.some((l) => l.runDir === runAbs)) return { next: undefined, result: null };
      renewed.push(f.path);
      return { next: withLease(current, runAbs, null), result: null };
    });
  }
  return renewed;
}

export interface ReapOutcome {
  path: string;
  droppedLeases: string[];
  removed: boolean;
  reason: string | null;
}

/**
 * Drops expired leases, records whose server is `dead` (`designerServerState`), and foreign
 * records that hold no lease. A server still starting is kept. A Storybook left answering after
 * its `serve` died is stopped only when it proved the record's secret, so a pid alone never
 * selects what is killed.
 */
export async function reap(dir: string = storybookRecordDir(), now: number = Date.now()): Promise<ReapOutcome[]> {
  const out: ReapOutcome[] = [];
  const orphans: number[] = [];
  for (const f of listRecords(dir)) {
    if (f.record === null) continue;
    // Probe outside the lock; the verdict applies only if the record still names that server.
    const probed = f.record;
    const probe = probed.startedBy === "designer" ? await designerServerState(probed, now) : null;
    const outcome = await withRecord(f.path, (current): { next: StorybookRecord | null | undefined; result: ReapOutcome } => {
      const empty: ReapOutcome = { path: f.path, droppedLeases: [], removed: false, reason: null };
      if (current === null) return { next: undefined, result: empty };
      const dropped = current.leases.filter((l) => leaseExpired(l, current.idleMs, now)).map((l) => l.runDir);
      const kept = current.leases.filter((l) => !leaseExpired(l, current.idleMs, now));
      if (current.startedBy === "designer" && probe !== null && probe.state === "dead" && sameServer(current, probed)) {
        const orphan = probe.answeringPid;
        if (orphan !== null) orphans.push(orphan);
        const reason = `${probe.why}${orphan !== null ? `; stopped its orphaned Storybook pid ${orphan}` : ""}`;
        return { next: null, result: { ...empty, droppedLeases: current.leases.map((l) => l.runDir), removed: true, reason } };
      }
      if (current.startedBy === "foreign" && kept.length === 0) {
        return { next: null, result: { ...empty, droppedLeases: dropped, removed: true, reason: "foreign server with no live lease" } };
      }
      if (dropped.length === 0) return { next: undefined, result: empty };
      return { next: { ...current, leases: kept }, result: { ...empty, droppedLeases: dropped } };
    });
    if (outcome.removed || outcome.droppedLeases.length > 0) out.push(outcome);
  }
  for (const pid of orphans) await killTree(pid);
  return out;
}
