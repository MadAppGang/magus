// The one IO module that writes orchestration state. The SessionStart hook,
// the `orch-state` CLI and the launcher all go through it.
//
// Layout under the state dir:
//
//   sessions/<key>.json      identity: written only by bindSession (hook, register)
//   progress/<key>.json      progress: written only by updateProgress (the owner's CLI verbs)
//   by-session/<sessionId>   the key, one line: an alias that finds a record, never ownership
//   claims/<launch id>.json  a launch claim: written once by the launcher, deleted only by prune
//   claims/<launch id>.attempt  the last bind attempt under that claim: the SessionStart hook's breadcrumb
//
// Each file has one writer, and no session writes another session's files,
// except the attempt breadcrumb, which any session started under the claim replaces.
// Every write goes to `<file>.<pid>.<rand>.tmp` and is renamed over the file,
// so a reader always sees a whole file. A file that must be created exactly
// once (a claim's record, a triage key) is published with `linkSync`, which
// fails when the file exists. No lock guards a record's files; lock
// directories (`tryLock`) serialise only a hold on one name and the cleanup.
//
// Ownership: a record is owned by the session whose id equals its identity's
// `sessionId`. Liveness is by the recorded incarnation (pid + procStart),
// checked with `ps`, never by a session file alone. Binding never takes a
// record from a live session other than the caller's own process.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { worktreeRootOf } from "./ended.ts";
import { lockIsStale, mainCheckoutFromCommonDir } from "./window.ts";
import {
  type OrchestratorBindFacts,
  type OrchestratorHold,
  type OrchestratorClaim,
  type OrchestratorHerdr,
  type OrchestratorIdentity,
  type OrchestratorMux,
  type OrchestratorOp,
  type OrchestratorProgress,
  type OrchestratorRecord,
  type OrchestratorRole,
  type OrchestratorTicket,
  ancestorsOf,
  applyOp,
  familyRootLookup,
  heldByCurrent,
  holdName,
  inScope,
  isFamilyKey,
  isSessionId,
  mergeRecord,
  parentLookup,
  parseClaim,
  parseIdentity,
  parseProgress,
  parsePsStarts,
  psArgv,
  rebindIdentity,
  recordFromClaim,
  sameProcess,
  sessionKey,
  triageKey,
} from "./state-core.ts";

/** Where the store reads and writes. */
export type StoreContext = {
  /** The orchestrator state dir (`stateDir(env, home)` from window.ts). */
  stateDir: string;
  /** Claude Code's config dir: `CLAUDE_CONFIG_DIR`, else `<home>/.claude`. */
  claudeConfigDir: string;
};

/** A process Claude Code runs a session in, as its session file records it. */
export type Incarnation = { pid: number; procStart: string | null };

const CLAIM_MAX_AGE_MS = 24 * 3_600_000;
const PROMPT_MAX_AGE_MS = 24 * 3_600_000;
const TMP_MAX_AGE_MS = 3_600_000;
const OWN_PID_MAX_STEPS = 4;
const LOCK_HAND_OVER_POLL_MS = 25;

/** Claude Code's config dir: `CLAUDE_CONFIG_DIR` when set and non-empty, else `<home>/.claude`. */
export function claudeConfigDirOf(env: Readonly<Record<string, string | undefined>>, home: string): string {
  const fromEnv = env.CLAUDE_CONFIG_DIR?.trim();
  return fromEnv ? fromEnv : join(home, ".claude");
}

export function identityPath(ctx: StoreContext, key: string): string {
  return join(ctx.stateDir, "sessions", `${key}.json`);
}

export function progressPath(ctx: StoreContext, key: string): string {
  return join(ctx.stateDir, "progress", `${key}.json`);
}

export function aliasPath(ctx: StoreContext, sessionId: string): string {
  return join(ctx.stateDir, "by-session", sessionId);
}

export function claimPath(ctx: StoreContext, launchId: string): string {
  return join(ctx.stateDir, "claims", `${launchId}.json`);
}

/** `claims/<launch id>.attempt`: what the last SessionStart under this claim did. */
export function attemptPath(ctx: StoreContext, launchId: string): string {
  return join(ctx.stateDir, "claims", `${launchId}.attempt`);
}

// --- files ------------------------------------------------------------------------

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function tempPathFor(path: string): string {
  return `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
}

/** Replaces `path` through a temp file beside it, in a directory that must exist. Throws on failure. */
function replaceFile(path: string, text: string): void {
  const temp = tempPathFor(path);
  try {
    writeFileSync(temp, text);
    renameSync(temp, path);
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
}

/** Writes `text` to a temp file beside `path` and renames it over `path`. Throws on failure. */
export function writeAtomic(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  replaceFile(path, text);
}

/** The pid a lock directory names; null when its `info.json` is missing, half-written or names none. */
function lockHolderPid(lock: string): number | null {
  const text = readText(join(lock, "info.json"));
  if (text === null) return null;
  try {
    const { pid } = JSON.parse(text) as { pid?: unknown };
    return typeof pid === "number" ? pid : null;
  } catch {
    return null;
  }
}

/**
 * Names `holder` in a lock directory this process is handing to a process it
 * just started. The holder frees the lock only once it is named here
 * (`awaitLockHandOver`), so while this runs no later start can hold the lock,
 * and the file is replaced whole. A lock that names another process, or is
 * unreadable or gone, is left as it is. Throws on a failure other than the
 * lock being gone.
 */
export function handLockTo(lock: string, holder: number, name: string): void {
  if (lockHolderPid(lock) !== process.pid) return;
  try {
    replaceFile(join(lock, "info.json"), JSON.stringify({ pid: holder, name, since: Date.now() }));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

/**
 * For the process a lock is handed to: waits up to `waitMs` until the lock
 * names this process, and says whether it does. False means the lock is not
 * this process's to free: the hand-off never finished, and the lock goes stale
 * with the process it names, or a later start holds it.
 */
export function awaitLockHandOver(lock: string, waitMs: number): boolean {
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (lockHolderPid(lock) === process.pid) return true;
    if (Date.now() >= deadline) return false;
    Bun.sleepSync(LOCK_HAND_OVER_POLL_MS);
  }
}

/** A takeover directory older than this belongs to a taker that died mid-takeover. */
const TAKEOVER_STALE_MS = 60_000;

function lockIsDead(lock: string): boolean {
  return lockIsStale({ infoText: readText(join(lock, "info.json")), lockMtimeMs: mtimeMs(lock), now: Date.now(), pidAlive });
}

/** Creates `dir` (the atomic step); false when it exists. Throws on any other failure. */
function mkdirExclusive(dir: string): boolean {
  try {
    mkdirSync(dir);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  }
}

/**
 * Takes a lock directory without waiting, naming this process in its
 * `info.json`. A lock whose holder is gone (`lockIsStale`) is taken over; the
 * takeover is a check followed by a replace, so it runs under a second
 * directory, `<lock>.takeover`, which one taker at a time holds: two takers
 * of one dead lock never both win. False when the lock is busy.
 * `steps.beforeTakeover` runs once the lock was judged dead, for tests.
 */
export function tryLock(lock: string, name: string, steps: { beforeTakeover?: () => void } = {}): boolean {
  mkdirSync(dirname(lock), { recursive: true });
  const take = (): boolean => {
    if (!mkdirExclusive(lock)) return false;
    writeAtomic(join(lock, "info.json"), JSON.stringify({ pid: process.pid, name, since: Date.now() }));
    return true;
  };
  if (take()) return true;
  if (!lockIsDead(lock)) return false;
  const takeover = `${lock}.takeover`;
  if (!mkdirExclusive(takeover)) {
    const m = mtimeMs(takeover);
    if (m !== null && Date.now() - m < TAKEOVER_STALE_MS) return false;
    rmSync(takeover, { recursive: true, force: true });
    if (!mkdirExclusive(takeover)) return false;
  }
  try {
    steps.beforeTakeover?.();
    // Judged again under the takeover: another taker may have replaced it in between.
    if (!lockIsDead(lock)) return false;
    rmSync(lock, { recursive: true, force: true });
    return take();
  } finally {
    rmSync(takeover, { recursive: true, force: true });
  }
}

/**
 * Frees a lock this process holds: only when its `info.json` names this
 * process. A lock that names another process, or whose `info.json` is not
 * written yet (another taker between its `mkdir` and its write), is left alone.
 */
export function freeLock(lock: string): void {
  if (lockHolderPid(lock) !== process.pid) return;
  rmSync(lock, { recursive: true, force: true });
}

/**
 * Publishes `text` at `path` only when nothing is there: a temp file is
 * hard-linked to `path`, which fails when `path` exists. True when this call
 * created the file; false when it already existed. Throws on any other failure.
 */
function createExclusive(path: string, text: string): boolean {
  mkdirSync(join(path, ".."), { recursive: true });
  const temp = tempPathFor(path);
  writeFileSync(temp, text);
  try {
    linkSync(temp, path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  } finally {
    rmSync(temp, { force: true });
  }
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

// --- reads ------------------------------------------------------------------------

export function readIdentity(ctx: StoreContext, key: string): OrchestratorIdentity | null {
  if (!isFamilyKey(key)) return null;
  const text = readText(identityPath(ctx, key));
  return text === null ? null : parseIdentity(text);
}

export function readProgress(ctx: StoreContext, key: string): OrchestratorProgress {
  return parseProgress(isFamilyKey(key) ? readText(progressPath(ctx, key)) : null, key);
}

/** Both files of `key` merged into the read view, or null when the identity file is missing or bad. */
export function readRecord(ctx: StoreContext, key: string): OrchestratorRecord | null {
  const identity = readIdentity(ctx, key);
  return identity === null ? null : mergeRecord(identity, readProgress(ctx, key));
}

/** The key `by-session/<sessionId>` names, or null. An alias alone never grants ownership. */
export function aliasKey(ctx: StoreContext, sessionId: string): string | null {
  if (!isSessionId(sessionId)) return null;
  const text = readText(aliasPath(ctx, sessionId));
  if (text === null) return null;
  const key = text.trim();
  return isFamilyKey(key) ? key : null;
}

/** The key of the record this session owns: its alias names a record whose `sessionId` is this id. */
export function ownedKey(ctx: StoreContext, sessionId: string): string | null {
  const key = aliasKey(ctx, sessionId);
  if (key === null) return null;
  return readIdentity(ctx, key)?.sessionId === sessionId ? key : null;
}

export type WriteOwnership =
  | { ok: true; key: string }
  | { ok: false; reason: "not-owned" }
  | { ok: false; reason: "live-owner"; key: string; pid: number | null }
  | { ok: false; reason: "unknown-incarnation"; key: string; pid: number | null };

/**
 * The record this process may write as `sessionId`: one it owns (`ownedKey`)
 * whose recorded incarnation is this process, or is not live. A second
 * process resuming the same session id while the first is live was refused
 * at bind, and stays refused here: `live-owner`, so its progress writes and
 * session-end cleanup never touch the first one's record. When this process
 * cannot name its own Claude Code process (`self` null) and the recorded one
 * is live, that live process may be this one or another: `unknown-incarnation`,
 * and nothing is written.
 */
export function writableKey(ctx: StoreContext, sessionId: string, self: Incarnation | null): WriteOwnership {
  const key = ownedKey(ctx, sessionId);
  const identity = key === null ? null : readIdentity(ctx, key);
  if (key === null || identity === null) return { ok: false, reason: "not-owned" };
  if (mayTakeOver(ctx, identity, self)) return { ok: true, key };
  if (self === null) return { ok: false, reason: "unknown-incarnation", key, pid: identity.pid };
  return { ok: false, reason: "live-owner", key, pid: identity.pid };
}

/** The current directory; when it no longer exists (a removed worktree), `PWD`, else `home`. */
export function safeCwd(env: Readonly<Record<string, string | undefined>>, home: string): string {
  try {
    return process.cwd();
  } catch {
    return env.PWD || home;
  }
}

export function readClaim(ctx: StoreContext, launchId: string): OrchestratorClaim | null {
  if (!isFamilyKey(launchId) || !launchId.startsWith("l-")) return null;
  const text = readText(claimPath(ctx, launchId));
  const claim = text === null ? null : parseClaim(text);
  return claim?.key === launchId ? claim : null;
}

/**
 * A breadcrumb the SessionStart hook leaves for each bind attempt under a
 * claim: the session, "bound" or "unbound", and the route it bound by or why
 * it did not (`BindMiss`).
 */
export type ClaimAttempt = { sessionId: string; result: "bound" | "unbound"; reason: string; at: number };

/** Records a bind attempt under `launchId`, replacing the last one. Throws on an invalid id or a failed write. */
export function writeClaimAttempt(ctx: StoreContext, launchId: string, attempt: ClaimAttempt): void {
  if (!isFamilyKey(launchId) || !launchId.startsWith("l-")) throw new Error(`invalid launch id ${JSON.stringify(launchId)}`);
  writeAtomic(attemptPath(ctx, launchId), json(attempt));
}

/** The last bind attempt under `launchId`, or null when there is none or it does not parse. */
export function readClaimAttempt(ctx: StoreContext, launchId: string): ClaimAttempt | null {
  if (!isFamilyKey(launchId) || !launchId.startsWith("l-")) return null;
  const text = readText(attemptPath(ctx, launchId));
  if (text === null) return null;
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    if (typeof o.sessionId !== "string" || (o.result !== "bound" && o.result !== "unbound") || typeof o.reason !== "string" || typeof o.at !== "number") return null;
    return { sessionId: o.sessionId, result: o.result, reason: o.reason, at: o.at };
  } catch {
    return null;
  }
}

/** Every identity in the state dir, unparseable files skipped. */
export function listIdentities(ctx: StoreContext): OrchestratorIdentity[] {
  let names: string[];
  try {
    names = readdirSync(join(ctx.stateDir, "sessions"));
  } catch {
    return [];
  }
  const out: OrchestratorIdentity[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const identity = readIdentity(ctx, name.slice(0, -".json".length));
    if (identity !== null) out.push(identity);
  }
  return out;
}

// --- processes --------------------------------------------------------------------

function spawnText(argv: string[]): string | null {
  try {
    const p = Bun.spawnSync(argv, { stdout: "pipe", stderr: "ignore" });
    return p.exitCode === 0 ? p.stdout.toString() : null;
  } catch {
    return null;
  }
}

/** Whether a process with this pid exists, including one that belongs to another user. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** `ps` start times of the given pids that are running; a pid that is not running is absent. */
export function processStarts(pids: readonly number[]): Map<number, string> {
  if (pids.length === 0) return new Map();
  const text = spawnText(psArgv(pids));
  return text === null ? new Map() : parsePsStarts(text);
}

/** True when `pid` runs and started when `procStart` says. */
export function incarnationLive(pid: number, procStart: string | null): boolean {
  if (procStart === null) return false;
  return sameProcess(procStart, processStarts([pid]).get(pid) ?? null);
}

function readSessionFile(path: string): { pid: number; sessionId: string | null; procStart: string | null } | null {
  const text = readText(path);
  if (text === null) return null;
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    if (typeof o.pid !== "number") return null;
    return {
      pid: o.pid,
      sessionId: typeof o.sessionId === "string" ? o.sessionId : null,
      procStart: typeof o.procStart === "string" ? o.procStart : null,
    };
  } catch {
    return null;
  }
}

/**
 * Whether the session bound to `identity` is live. With a recorded incarnation,
 * the recorded pid must be running with the recorded start time. Without one,
 * Claude Code's session files are searched for one whose `sessionId` is the
 * identity's, and that file's pid and start time must pass the same check; the
 * file of `exceptPid`, when given, is skipped.
 */
export function identityLive(ctx: StoreContext, identity: OrchestratorIdentity, exceptPid: number | null = null): boolean {
  if (identity.pid !== null && identity.procStart !== null) return incarnationLive(identity.pid, identity.procStart);
  const dir = join(ctx.claudeConfigDir, "sessions");
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return false;
  }
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    const file = readSessionFile(join(dir, name));
    if (file === null || file.pid === exceptPid) continue;
    if (file.sessionId === identity.sessionId && incarnationLive(file.pid, file.procStart)) return true;
  }
  return false;
}

/**
 * `identityLive` answered from one `ps` snapshot (`parsePsStarts` of
 * `psAllArgv`) instead of a `ps` call per record. A pid absent from the
 * snapshot is not running.
 */
export function identityLiveIn(ctx: StoreContext, identity: OrchestratorIdentity, starts: ReadonlyMap<number, string>): boolean {
  if (identity.pid !== null && identity.procStart !== null) return sameProcess(identity.procStart, starts.get(identity.pid) ?? null);
  const dir = join(ctx.claudeConfigDir, "sessions");
  for (const name of listDir(dir)) {
    if (!/^\d+\.json$/.test(name)) continue;
    const file = readSessionFile(join(dir, name));
    if (file !== null && file.sessionId === identity.sessionId && sameProcess(file.procStart, starts.get(file.pid) ?? null)) return true;
  }
  return false;
}

function parentPid(pid: number): number | null {
  const text = spawnText(["ps", "-o", "ppid=", "-p", String(pid)]);
  const n = text === null ? Number.NaN : Number(text.trim());
  return Number.isInteger(n) && n > 1 ? n : null;
}

/**
 * The Claude Code process this process runs under: walking up from the parent
 * process, at most four steps, the first ancestor that has
 * `<claude config dir>/sessions/<pid>.json`, with the `procStart` that file
 * records. Null when none is found. No environment variable is read: a value
 * can be inherited by a process it does not describe, and the walk cannot.
 */
export function ownPid(claudeConfigDir: string): Incarnation | null {
  let pid: number | null = process.ppid;
  for (let step = 0; step < OWN_PID_MAX_STEPS && pid !== null && pid > 1; step++) {
    const file = readSessionFile(join(claudeConfigDir, "sessions", `${pid}.json`));
    if (file !== null && file.pid === pid) return { pid, procStart: file.procStart };
    pid = parentPid(pid);
  }
  return null;
}

/** True when the identity's recorded incarnation is `self`. */
function isSelf(identity: OrchestratorIdentity, self: Incarnation | null): boolean {
  return self !== null && identity.pid === self.pid && sameProcess(identity.procStart, self.procStart);
}

// --- product ----------------------------------------------------------------------

/**
 * The product a session in `cwd` works on: the main checkout of the repository
 * git finds there (`git rev-parse --git-common-dir`), else `cwd` itself. The
 * one derivation of `product`, for a claim bind and for `register` alike, so a
 * worktree anywhere, a subdirectory and a symlinked path of one repository all
 * name the same product. Git answers with the real path.
 */
export function productOf(cwd: string): string {
  try {
    const p = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, stdout: "pipe", stderr: "ignore" });
    const main = p.exitCode === 0 ? mainCheckoutFromCommonDir(p.stdout.toString()) : null;
    if (main !== null) return main;
  } catch {
    // not a directory git can run in
  }
  return cwd;
}

// --- writes -----------------------------------------------------------------------

/** Writes the alias `by-session/<sessionId>` → `key` unless it already names that key. */
function writeAlias(ctx: StoreContext, sessionId: string, key: string): void {
  if (aliasKey(ctx, sessionId) === key) return;
  writeAtomic(aliasPath(ctx, sessionId), `${key}\n`);
}

/**
 * Applies `op` to the progress file of `key` and writes it (temp + rename).
 * Only the owning session's CLI calls this; the caller checks ownership.
 * Returns the written progress. Throws when the write fails.
 */
export function updateProgress(ctx: StoreContext, key: string, op: OrchestratorOp, now: number): OrchestratorProgress {
  if (!isFamilyKey(key)) throw new Error(`invalid family key ${JSON.stringify(key)}`);
  const next = applyOp(readProgress(ctx, key), op, now);
  writeAtomic(progressPath(ctx, key), json(next));
  return next;
}

/** Writes a launch claim. Each launch id is fresh, so the file is written once. Throws on failure. */
export function writeClaim(ctx: StoreContext, claim: OrchestratorClaim): string {
  if (!isFamilyKey(claim.key) || !claim.key.startsWith("l-")) throw new Error(`invalid launch id ${JSON.stringify(claim.key)}`);
  const path = claimPath(ctx, claim.key);
  if (!createExclusive(path, json(claim))) throw new Error(`claim ${path} already exists`);
  return path;
}

/** sha256 of a product path, hex. */
export function productHash(product: string): string {
  return createHash("sha256").update(product).digest("hex");
}

/** What a session brings to `bindSession`. */
export type BindInput = {
  sessionId: string;
  /** `ORCHESTRATOR_CLAIM`, or null. */
  claimId: string | null;
  cwd: string;
  herdr: OrchestratorHerdr | null;
  mux: OrchestratorMux | null;
  now: number;
  /** The caller's Claude Code process (`ownPid`), or null when the walk found none. */
  self: Incarnation | null;
  /** Whether the `clear` route may run: a SessionStart with source `clear`, or `register`. */
  allowClear: boolean;
  /** Present for `register`: enables the `new` route. */
  register?: {
    role: OrchestratorRole;
    name: string | null;
    ticket: OrchestratorTicket | null;
    /** The main checkout the session runs in, computed only when a new record needs it. */
    product: () => string;
  };
};

export type BindRoute = "owned" | "resume" | "claim" | "clear" | "new";

/**
 * Why a session bound nothing. With a claim given, the claim's own reason:
 * `claim-missing` (no claim file), `claim-unreadable` (a file that does not
 * parse as this claim), `record-exists` (its record exists and could not be
 * taken), `owner-live` (its record is held by another live process). Without
 * one, `no-claim-env`. `bad-session-id` for an id that is not a session id;
 * `owner-live` too when the session's own record is held by another live process.
 */
export type BindMiss = "no-claim-env" | "claim-unreadable" | "claim-missing" | "record-exists" | "bad-session-id" | "owner-live";

export type BindResult =
  | { ok: true; key: string; route: BindRoute; identity: OrchestratorIdentity }
  | { ok: false; reason: "unbound"; why: BindMiss }
  | { ok: false; reason: "live-owner"; key: string; sessionId: string; pid: number | null; why: "owner-live" };

function bindFacts(input: BindInput): OrchestratorBindFacts {
  return {
    sessionId: input.sessionId,
    cwd: input.cwd,
    pid: input.self?.pid ?? null,
    procStart: input.self?.procStart ?? null,
    herdr: input.herdr,
    mux: input.mux,
    now: input.now,
  };
}

/**
 * May this caller rebind `identity`? Only when its recorded incarnation is the
 * caller's own process, or no other process holding it is live. This holds
 * for the session's own id too: a second process resuming the same id never
 * takes a live first one's record.
 */
function mayTakeOver(ctx: StoreContext, identity: OrchestratorIdentity, self: Incarnation | null): boolean {
  return isSelf(identity, self) || !identityLive(ctx, identity, self?.pid ?? null);
}

function rebind(ctx: StoreContext, identity: OrchestratorIdentity, input: BindInput, route: BindRoute): BindResult {
  const next = rebindIdentity(identity, bindFacts(input));
  writeAtomic(identityPath(ctx, identity.key), json(next));
  writeAlias(ctx, input.sessionId, identity.key);
  return { ok: true, key: identity.key, route, identity: next };
}

/** Creates `identity` when its file does not exist yet. Null when another session created it first. */
function create(ctx: StoreContext, identity: OrchestratorIdentity, input: BindInput, route: BindRoute): BindResult | null {
  if (!createExclusive(identityPath(ctx, identity.key), json(identity))) return null;
  writeAlias(ctx, input.sessionId, identity.key);
  return { ok: true, key: identity.key, route, identity };
}

function newIdentity(key: string, input: BindInput, reg: NonNullable<BindInput["register"]>, product: string): OrchestratorIdentity {
  return {
    schema: 1,
    key,
    sessionId: input.sessionId,
    previousIds: [],
    role: reg.role,
    name: reg.name,
    ticket: reg.ticket,
    alsoTickets: [],
    parent: null,
    product,
    cwd: input.cwd,
    pid: input.self?.pid ?? null,
    procStart: input.self?.procStart ?? null,
    herdr: input.herdr,
    mux: input.mux,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

/**
 * Binds a session to a record, or refreshes the one it owns. The routes, tried
 * in order:
 *
 * - **owned**: the record already carries this session id → refresh cwd, pid,
 *   procStart and herdr ids when the recorded incarnation is this process or
 *   is not live; while another process holding it is live, `live-owner` and
 *   nothing is written.
 * - **resume**: `by-session/<id>` names a record bound to another id → rebind
 *   it when that incarnation is not live (or is this process); otherwise the
 *   session stays unbound (`live-owner`).
 * - **claim**: `claimId` names a claim and `sessions/<launch id>.json` does not
 *   exist → create it from the claim with `linkSync`, so exactly one session
 *   wins. Its product is the repo of its cwd (`productOf`, as `register`
 *   derives it), not the claim's. The claim file stays; `prune` deletes it.
 *   When that record exists and carries another session id, the same session
 *   came back under a new id (a /clear, a restart in the same pane): rebind it,
 *   the new id becoming `sessionId` and the old one joining `previousIds`, on
 *   any SessionStart source, provided the record's incarnation is this process,
 *   or is recorded and no longer runs while this caller knows its own process.
 *   A nested session that inherited the variable meets a live other process
 *   and binds nothing; a session racing another for a fresh claim cannot prove
 *   the winner gone and binds nothing either.
 * - **clear** (when `allowClear`): no alias for this id, and a record whose
 *   recorded incarnation is this process → rebind it.
 * - **new** (`register` only): triage → `t-<hash(product)>`, created, or
 *   rebound when its owner is not live, else `live-owner`; manager or child →
 *   `s-<session id>`. A triage that takes the key from another session id, or
 *   creates it over a progress file left behind, starts with no progress: the
 *   previous triage's blocks, holds, dependencies and tasks are deleted.
 *
 * When nothing binds, `why` says why (`BindMiss`). Throws when a write fails.
 */
export function bindSession(ctx: StoreContext, input: BindInput): BindResult {
  if (!isSessionId(input.sessionId)) return { ok: false, reason: "unbound", why: "bad-session-id" };

  const alias = aliasKey(ctx, input.sessionId);
  if (alias !== null) {
    const identity = readIdentity(ctx, alias);
    if (identity !== null) {
      if (mayTakeOver(ctx, identity, input.self)) return rebind(ctx, identity, input, identity.sessionId === input.sessionId ? "owned" : "resume");
      return { ok: false, reason: "live-owner", key: identity.key, sessionId: identity.sessionId, pid: identity.pid, why: "owner-live" };
    }
  }

  let why: BindMiss = "no-claim-env";
  if (input.claimId !== null) {
    const claimed = bindClaim(ctx, input, input.claimId);
    if (claimed.ok) return claimed;
    why = claimed.why;
  }

  if (input.allowClear && alias === null && input.self !== null) {
    const mine = listIdentities(ctx).find((identity) => isSelf(identity, input.self));
    if (mine !== undefined) return rebind(ctx, mine, input, "clear");
  }

  const reg = input.register;
  if (reg === undefined) return { ok: false, reason: "unbound", why };

  const product = reg.product();
  const triage = reg.role === "triage";
  const key = triage ? triageKey(productHash(product)) : sessionKey(input.sessionId);
  // Two attempts: a racing session may create the key between the read and the create.
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = readIdentity(ctx, key);
    if (existing === null) {
      const created = create(ctx, newIdentity(key, input, reg, product), input, "new");
      if (created === null) continue;
      if (triage) remove(progressPath(ctx, key));
      return created;
    }
    if (!mayTakeOver(ctx, existing, input.self)) return { ok: false, reason: "live-owner", key, sessionId: existing.sessionId, pid: existing.pid, why: "owner-live" };
    if (triage && existing.sessionId !== input.sessionId) remove(progressPath(ctx, key));
    return rebind(ctx, existing, input, "new");
  }
  return { ok: false, reason: "unbound", why: "record-exists" };
}

/** The claim route of `bindSession`: the record created or rebound, or why neither happened. */
function bindClaim(ctx: StoreContext, input: BindInput, claimId: string): BindResult | { ok: false; why: BindMiss } {
  const claim = readClaim(ctx, claimId);
  if (claim === null) return { ok: false, why: isFamilyKey(claimId) && existsSync(claimPath(ctx, claimId)) ? "claim-unreadable" : "claim-missing" };
  if (!existsSync(identityPath(ctx, claim.key))) {
    const created = create(ctx, recordFromClaim(claim, bindFacts(input), productOf(input.cwd)), input, "claim");
    if (created !== null) return created;
  }
  const identity = readIdentity(ctx, claim.key);
  if (identity === null) return { ok: false, why: "record-exists" };
  if (isSelf(identity, input.self)) return rebind(ctx, identity, input, identity.sessionId === input.sessionId ? "owned" : "claim");
  if (identityLive(ctx, identity, input.self?.pid ?? null)) return { ok: false, why: "owner-live" };
  // Taking the record needs proof that its holder has gone: a recorded incarnation that no longer runs,
  // seen by a caller that knows its own. Without it, two fresh sessions racing for one claim could both win.
  if (input.self === null || identity.pid === null || identity.procStart === null) return { ok: false, why: "record-exists" };
  return rebind(ctx, identity, input, identity.sessionId === input.sessionId ? "owned" : "claim");
}

/**
 * Sets the ticket of an identity the caller owns, only while it is null. The
 * identity file has one writer per session (bind, then this, sequentially).
 */
export function fillTicket(ctx: StoreContext, identity: OrchestratorIdentity, ticket: OrchestratorTicket, now: number): OrchestratorIdentity {
  if (identity.ticket !== null) return identity;
  const next: OrchestratorIdentity = { ...identity, ticket, updatedAt: Math.max(now, identity.updatedAt + 1) };
  writeAtomic(identityPath(ctx, identity.key), json(next));
  return next;
}

// --- holds ------------------------------------------------------------------------

/** Another session's hold on a name: its record and its earliest entry under that name. */
export type HoldClaim = { key: string; name: string | null; role: OrchestratorRole; sessionId: string; what: string; since: number };

/**
 * The other records in `self`'s scope (its product or its family, `inScope`)
 * that hold `name` (`holdName`), one claim each, split by whether the hold is live: the record's session is live and
 * the hold was taken by the process it runs in now (`heldByCurrent`). A hold
 * an earlier process of a resumed session took is `gone` until that session
 * takes it again. Liveness is asked only of the records that hold the name.
 */
export function liveHolders(ctx: StoreContext, self: OrchestratorIdentity, name: string): { live: HoldClaim[]; gone: HoldClaim[] } {
  const live: HoldClaim[] = [];
  const gone: HoldClaim[] = [];
  const earliestOf = (holds: OrchestratorHold[]) => holds.reduce<OrchestratorHold | null>((a, h) => (a === null || h.since < a.since ? h : a), null);
  const identities = listIdentities(ctx);
  const rootOf = familyRootLookup(parentLookup(identities));
  for (const identity of identities) {
    if (identity.key === self.key || !inScope(self, identity, rootOf)) continue;
    const named = readProgress(ctx, identity.key).holds.filter((hold) => holdName(hold.what) === name);
    if (named.length === 0) continue;
    const claimOf = (hold: OrchestratorHold): HoldClaim => ({ key: identity.key, name: identity.name, role: identity.role, sessionId: identity.sessionId, what: hold.what, since: hold.since });
    const current = earliestOf(named.filter((hold) => heldByCurrent(identity, hold)));
    if (current !== null && identityLive(ctx, identity)) live.push(claimOf(current));
    else gone.push(claimOf(earliestOf(named) as OrchestratorHold));
  }
  return { live: live.sort(holdOrder), gone: gone.sort(holdOrder) };
}

/**
 * Where `takeHold` serialises the holds of one name. One lock per name across
 * products: scopes overlap (a family spans products), so no narrower key
 * serialises every pair of takers that can conflict.
 */
export function holdLockPath(ctx: StoreContext, name: string): string {
  return join(ctx.stateDir, "locks", `hold-${createHash("sha256").update(name).digest("hex").slice(0, 24)}`);
}

const HOLD_LOCK_WAIT_MS = 5_000;
const HOLD_LOCK_POLL_MS = 25;

/** Earlier `since` first; equal `since` by key. The first claim of a name wins it. */
function holdOrder(a: { since: number; key: string }, b: { since: number; key: string }): number {
  return a.since - b.since || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/** On a refusal, `withdrawn` says the entry was written and then taken back at the verify. */
export type TakeHold = { ok: true; progress: OrchestratorProgress; gone: HoldClaim[] } | { ok: false; holder: HoldClaim; withdrawn: boolean };

/**
 * Points between the steps of `takeHold`, for driving an interleaving in
 * tests, and how long to wait for the name's lock (default 5 s).
 */
export type TakeHoldSteps = { afterCheck?: () => void; beforeVerify?: () => void; lockWaitMs?: number };

/**
 * Adds the hold `what` to `self`'s own progress unless a live session in its
 * scope (`liveHolders`) holds its name. No other session's file is written:
 *
 * 1. A text `self`'s current process already holds is a no-op: nothing is
 *    checked or written. The same text taken by an earlier process of a
 *    resumed session is taken again, through the steps below.
 * 2. Take the lock of the name (`holdLockPath`), waiting up to
 *    `steps.lockWaitMs`; every taker of the name runs steps 3 to 5 under it,
 *    one at a time.
 * 3. Check: a live holder of the name refuses, and nothing is written.
 * 4. Write the hold to `self`'s own progress with `self`'s incarnation,
 *    stamped with `clock()`.
 * 5. Verify: read the others again. When a live holder now sorts before the
 *    new entry by `(since, key)`, `self` withdraws its entry from its own file
 *    and is refused, naming that holder.
 *
 * The verify is a second guard behind the lock, for a taker that bypassed it.
 * Holders that are not live never refuse; they come back in `gone`. Throws
 * when a write fails, or when the lock stays busy for the whole wait.
 */
export function takeHold(ctx: StoreContext, self: OrchestratorIdentity, what: string, clock: () => number, steps: TakeHoldSteps = {}): TakeHold {
  const own = readProgress(ctx, self.key);
  if (own.holds.some((h) => h.what === what && heldByCurrent(self, h))) return { ok: true, progress: own, gone: [] };
  const name = holdName(what);

  const lock = holdLockPath(ctx, name);
  const deadline = Date.now() + (steps.lockWaitMs ?? HOLD_LOCK_WAIT_MS);
  while (!tryLock(lock, `hold ${self.key}`)) {
    if (Date.now() >= deadline) throw new Error(`another session is taking a hold on ${JSON.stringify(name)} (it holds ${lock}); try again`);
    Bun.sleepSync(HOLD_LOCK_POLL_MS);
  }
  try {
    const checked = liveHolders(ctx, self, name);
    const first = checked.live[0];
    if (first !== undefined) return { ok: false, holder: first, withdrawn: false };
    steps.afterCheck?.();

    const incarnation = self.pid === null ? {} : { pid: self.pid, procStart: self.procStart };
    const written = updateProgress(ctx, self.key, { op: "hold", what, ...incarnation }, clock());
    const mine = written.holds.find((h) => h.what === what);
    steps.beforeVerify?.();

    const winner = liveHolders(ctx, self, name).live[0];
    if (mine !== undefined && winner !== undefined && holdOrder(winner, { since: mine.since, key: self.key }) < 0) {
      updateProgress(ctx, self.key, { op: "release", what }, clock());
      return { ok: false, holder: winner, withdrawn: true };
    }
    return { ok: true, progress: written, gone: checked.gone };
  } finally {
    freeLock(lock);
  }
}

// --- prune ------------------------------------------------------------------------

/**
 * What `prune` removed, by name, sorted: record keys, alias session ids, claim
 * launch ids, temp files as `<dir>/<name>`, pane registry keys and prompt file
 * names.
 */
export type PruneResult = { records: string[]; aliases: string[]; claims: string[]; temps: string[]; panes: string[]; prompts: string[] };

function mtimeMs(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

function remove(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch {
    return false;
  }
}

function listDir(path: string): string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

/**
 * The clock that `prune` compares stored dates against: epoch milliseconds from
 * ORCHESTRATOR_PRUNE_NOW when it holds digits only and is a safe integer,
 * otherwise the real clock. A process that runs under testdata sets it, so that
 * records stamped with fixed dates do not age out as the calendar moves on.
 */
export function pruneNow(env: NodeJS.ProcessEnv): number {
  const text = env.ORCHESTRATOR_PRUNE_NOW?.trim() ?? "";
  const ms = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  return Number.isSafeInteger(ms) ? ms : Date.now();
}

/**
 * Deletes what no live session needs:
 *
 * - records (both files) whose session is not live and that were not updated
 *   for `days` days, except a record whose worktree
 *   (`<main>/.claude/worktrees/<name>`, at or above its cwd) is still on disk,
 *   one `opts.keep` names, and one on the parent chain of a live session: a
 *   session can be resumed in its worktree for as long as both exist, so its
 *   record goes only with or after the worktree;
 * - aliases naming a record deleted in this run, and aliases older than 1 h
 *   naming a key that has no identity file (bind writes the identity before
 *   the alias, so such an alias is never a bind in progress);
 * - claims older than 24 h;
 * - child pane registries whose session record is gone;
 * - prompt files older than 24 h;
 * - `*.tmp` leftovers older than 1 h.
 *
 * A record whose session is live is never deleted, whatever its age. Liveness
 * is `opts.live` when given, else `identityLive`.
 *
 * With `opts.dryRun` it decides the same way and returns what it would delete,
 * deleting nothing. A record it would delete counts as already gone, so the
 * aliases and pane registry that go with it are reported too.
 */
export function prune(
  ctx: StoreContext,
  opts: {
    days: number;
    now: number;
    live?: (identity: OrchestratorIdentity) => boolean;
    keep?: (identity: OrchestratorIdentity) => boolean;
    dryRun?: boolean;
  },
): PruneResult {
  const result: PruneResult = { records: [], aliases: [], claims: [], temps: [], panes: [], prompts: [] };
  const cutoff = opts.now - opts.days * 86_400_000;
  const live = opts.live ?? ((identity: OrchestratorIdentity) => identityLive(ctx, identity));
  const drop = (path: string): boolean => opts.dryRun === true || remove(path);
  const worktreeOnDisk = (identity: OrchestratorIdentity): boolean => {
    const root = worktreeRootOf(identity.cwd);
    return root !== null && existsSync(root);
  };

  const identities = listIdentities(ctx);
  const candidates = identities.filter((identity) => {
    const updatedAt = Math.max(identity.updatedAt, readProgress(ctx, identity.key).updatedAt);
    return !(updatedAt >= cutoff || worktreeOnDisk(identity) || opts.keep?.(identity) === true || live(identity));
  });
  // A record on the parent chain of a live session stays: a session in another repo reaches
  // its family (holds, dependencies, the band) only through that chain.
  const onLiveChain = new Set<string>();
  if (candidates.length > 0) {
    const parentOf = parentLookup(identities);
    const candidateKeys = new Set(candidates.map((identity) => identity.key));
    for (const identity of identities) {
      if (candidateKeys.has(identity.key) || !live(identity)) continue;
      for (const key of ancestorsOf(identity.key, parentOf)) onLiveChain.add(key);
    }
  }

  for (const identity of candidates) {
    if (onLiveChain.has(identity.key)) continue;
    // A record whose identity file cannot be removed is still there: not reported, and its aliases stay.
    if (!drop(identityPath(ctx, identity.key))) continue;
    drop(progressPath(ctx, identity.key));
    result.records.push(identity.key);
  }

  const gone = new Set(result.records);
  const hasRecord = (key: string): boolean => !gone.has(key) && existsSync(identityPath(ctx, key));
  const aliasDir = join(ctx.stateDir, "by-session");
  for (const name of listDir(aliasDir)) {
    if (name.endsWith(".tmp")) continue;
    const path = join(aliasDir, name);
    const key = readText(path)?.trim() ?? "";
    const m = mtimeMs(path);
    const orphan = !(isFamilyKey(key) && hasRecord(key)) && m !== null && opts.now - m > TMP_MAX_AGE_MS;
    if ((gone.has(key) || orphan) && drop(path)) result.aliases.push(name);
  }

  const claimDir = join(ctx.stateDir, "claims");
  for (const name of listDir(claimDir)) {
    // A bind breadcrumb goes after as long as a claim, unreported: it says nothing once its claim is gone.
    if (name.endsWith(".attempt")) {
      const m = mtimeMs(join(claimDir, name));
      if (m !== null && opts.now - m > CLAIM_MAX_AGE_MS) drop(join(claimDir, name));
      continue;
    }
    if (!name.endsWith(".json")) continue;
    const path = join(claimDir, name);
    const text = readText(path);
    const claim = text === null ? null : parseClaim(text);
    const created = claim?.createdAt ?? mtimeMs(path);
    if (created !== null && opts.now - created > CLAIM_MAX_AGE_MS && drop(path)) result.claims.push(name.slice(0, -".json".length));
  }

  const panesDir = join(ctx.stateDir, "panes");
  for (const name of listDir(panesDir)) {
    if (!name.endsWith(".json")) continue;
    const key = name.slice(0, -".json".length);
    if (!hasRecord(key) && drop(join(panesDir, name))) result.panes.push(key);
  }

  const promptDir = join(ctx.stateDir, "prompts");
  for (const name of listDir(promptDir)) {
    const path = join(promptDir, name);
    const m = mtimeMs(path);
    if (m !== null && opts.now - m > PROMPT_MAX_AGE_MS && drop(path)) result.prompts.push(name);
  }

  for (const sub of ["sessions", "progress", "by-session", "claims", "panes"]) {
    const dir = join(ctx.stateDir, sub);
    for (const name of listDir(dir)) {
      if (!name.endsWith(".tmp")) continue;
      const path = join(dir, name);
      const m = mtimeMs(path);
      if (m !== null && opts.now - m > TMP_MAX_AGE_MS && drop(path)) result.temps.push(`${sub}/${name}`);
    }
  }
  for (const list of Object.values(result)) list.sort();
  return result;
}
