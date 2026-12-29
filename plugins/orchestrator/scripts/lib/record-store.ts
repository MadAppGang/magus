// The one IO module that writes orchestration state. The SessionStart hook,
// the `orch-state` CLI and the launcher all go through it.
//
// Layout under the state dir:
//
//   sessions/<key>.json      identity: written by bindSession (hook, register), fillTicket (register)
//                            and moveRecord (a pane found at another place); removed by prune and by cleanup's removeRecord, which
//                            moves it aside first and puts back one that changed meanwhile
//   progress/<key>.json      progress: written only by updateProgress (the owner's CLI verbs)
//   notes/<key>.json         questions, moves and filed tickets: written by updateNotes (the owner's CLI
//                            verbs, the user-answer hook, and triage closing a question of its product)
//                            and updateTasks; never replaced when damaged
//   release-blocks/<hash>.json  what a repo's production release waits for: written by updateReleaseBlocks
//   grants/<hash>.json       what the sessions of a repo may do without a permission dialog, and beside it the
//                            question about that which one session is asking now: grants-file.ts
//   launch-settings/<launch id>.json  the permission rules a session was started with: written by the
//                            launcher, read once by Claude Code, removed by prune
//   tracker-ids/<key>.json   the tracker ids this session has read: written by the tracker-ids hook
//   briefs/<key>.json        the session the start brief of this record was last given to
//   briefs/<launch id>.md    the ticket's text as the launcher was given it
//   plugin-root.json         where the newest installed version of this plugin is
//   by-session/<sessionId>   the key, one line: an alias that finds a record, never ownership
//   claims/<launch id>.json  a launch claim: written once by the launcher, deleted only by prune
//   claims/<launch id>.attempt  the last bind attempt under that claim: a hook's breadcrumb
//
// No session writes another session's files, except the attempt breadcrumb,
// which any session started under the claim replaces, a triage that takes over
// the record of one that has ended, triage closing another session's question,
// and the place of a moved child: its manager writes that into the child's
// identity, and the child into the manager's list. The release blocks of a repo
// belong to no session.
// Every write goes to `<file>.<pid>.<rand>.tmp` and is renamed over the file,
// so a reader always sees a whole file and needs no lock. A file that must be
// created exactly once (a claim's record, a triage key) is published with
// `linkSync`, which fails when the file exists.
//
// A whole file is not enough for a writer: two that read the same text each
// lose the other's change. So every change to the files of one record (identity,
// progress, notes, tracker ids) is read, made and written under the lock
// `locks/rec-<key>` (`withLock`, `updateJson`). A public function takes the lock;
// its `…Locked` form is for code that already holds it, since a lock is never
// taken twice by one process. `hold-*` and `panes-*` are taken before `rec-*`,
// never after it. `grants-*` is never held together with another.
//
// Ownership: a record is owned by the session whose id equals its identity's
// `sessionId`. Liveness is by the recorded incarnation (pid + procStart),
// checked with `ps`, never by a session file alone. Binding never takes a
// record from a live session other than the caller's own process.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { callerCwd } from "./caller-cwd.ts";
import { type PanesFile, parsePanesFile } from "./child-pane-core.ts";
import { worktreeRootOf } from "./ended.ts";
import { shellQuoted } from "./command-form.ts";
import type { CallerPlace } from "./mux/place.ts";
import { lockIsStale, mainCheckoutFromCommonDir } from "./window.ts";
import {
  type NotesOwner,
  type OrchestratorAsk,
  type OrchestratorBindFacts,
  type OrchestratorHold,
  type OrchestratorClaim,
  type OrchestratorHerdr,
  type OrchestratorIdentity,
  type OrchestratorMux,
  type OrchestratorNotes,
  type OrchestratorNotesOp,
  type OrchestratorOp,
  type OrchestratorProgress,
  type OrchestratorRecord,
  type OrchestratorRole,
  type OrchestratorTask,
  type OrchestratorTicket,
  type OrphanNotes,
  type ReleaseBlock,
  type ReleaseBlockOp,
  type ReleaseBlocks,
  ancestorsOf,
  applyNotes,
  applyOp,
  applyReleaseBlock,
  carryNotes,
  familyRootLookup,
  heldByCurrent,
  holdName,
  inScope,
  isFamilyKey,
  isProgressOf,
  isSessionId,
  mergeRecord,
  movesBetween,
  orphanNotes,
  parentLookup,
  parseClaim,
  parseIdentity,
  parseNotes,
  parseProgress,
  parsePsStarts,
  parseReleaseBlocks,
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
const DELIVERY_MAX_AGE_MS = 24 * 3_600_000;
const TICKET_TEXT_MAX_AGE_MS = 24 * 3_600_000;
const LAUNCH_SETTINGS_MAX_AGE_MS = 24 * 3_600_000;
const TMP_MAX_AGE_MS = 3_600_000;
const OWN_PID_MAX_STEPS = 4;
const LOCK_HAND_OVER_POLL_MS = 25;
const LOCK_POLL_MS = 25;
/** How long a command waits for a lock before it gives up, having changed nothing. */
export const CLI_LOCK_WAIT_MS = 5_000;
/** The same for a hook, which has to end well inside its own time limit. */
export const HOOK_LOCK_WAIT_MS = 1_000;
/** The same for the SessionStart hook's bind, which leaves time for the rest of its steps. */
export const BIND_LOCK_WAIT_MS = 1_000;

/** This plugin's own folder. */
const PLUGIN_ROOT = join(import.meta.dir, "..", "..");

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

export function notesPath(ctx: StoreContext, key: string): string {
  return join(ctx.stateDir, "notes", `${key}.json`);
}

/** The release blocks of `repo`, a key as `repoKeyOf` gives it. */
export function releaseBlocksPath(ctx: StoreContext, repo: string): string {
  return join(ctx.stateDir, "release-blocks", `${repoHash(repo)}.json`);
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

/** The locks this process holds, by path: entered by `tryLock`, left by `freeLock` and `handLockTo`. */
const heldLocks = new Set<string>();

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
  if (lockHolderPid(lock) === process.pid) {
    try {
      replaceFile(join(lock, "info.json"), JSON.stringify({ pid: holder, name, since: Date.now() }));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  heldLocks.delete(lock);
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

/** `free` when the directory is not there: a lock just freed must not be taken for one whose holder died. */
function lockState(lock: string): "free" | "dead" | "busy" {
  const infoText = readText(join(lock, "info.json"));
  const lockMtimeMs = mtimeMs(lock);
  if (lockMtimeMs === null) return "free";
  return lockIsStale({ infoText, lockMtimeMs, now: Date.now(), pidAlive }) ? "dead" : "busy";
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
    try {
      writeAtomic(join(lock, "info.json"), JSON.stringify({ pid: process.pid, name, since: Date.now() }));
    } catch (err) {
      rmSync(lock, { recursive: true, force: true });
      throw err;
    }
    heldLocks.add(lock);
    return true;
  };
  if (take()) return true;
  const state = lockState(lock);
  if (state === "free") return take();
  if (state === "busy") return false;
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
    const again = lockState(lock);
    if (again === "busy") return false;
    if (again === "dead") rmSync(lock, { recursive: true, force: true });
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
  heldLocks.delete(lock);
  if (lockHolderPid(lock) !== process.pid) return;
  rmSync(lock, { recursive: true, force: true });
}

// --- locked read-change-write -------------------------------------------------------

/** Another process kept the lock for the whole wait. Nothing was read or written under it. */
export class LockBusy extends Error {
  override name = "LockBusy";
}

/** The file is there and cannot be parsed, and its rule is "refuse": nothing was written. */
export class DamagedFile extends Error {
  override name = "DamagedFile";
  constructor(readonly path: string) {
    super(`${path} is damaged; nothing was changed. ${repairOf(path)}`);
  }
}

/**
 * How to get past a file that is there and does not parse. The copy is named after
 * the file's own time, so the text is the same each time and no earlier copy is in the way.
 */
function repairOf(path: string): string {
  const aside = `${path}.damaged.${Math.floor(mtimeMs(path) ?? Date.now())}`;
  return `Repair it, or set it aside: mv -n ${shellQuoted(path)} ${shellQuoted(aside)}`;
}

/** A file or folder that says which record a session has is there and cannot be read, so whether it has one is not known. Nothing was written. */
export class UnreadableRecord extends Error {
  override name = "UnreadableRecord";
  constructor(
    readonly path: string,
    /** The system's reason, or null for a text that does not parse. */
    readonly why: string | null,
  ) {
    super(
      `${path} is there but could not be read (${why ?? "it does not parse"}), so whether this session has a record is not known; nothing was changed` +
        (why === null ? `. ${repairOf(path)}` : ""),
    );
  }
}

/** The name of the lock every change to the files of the record `key` runs under. */
export function recordLock(key: string): string {
  return `rec-${key}`;
}

/** The name of the lock of a repo's release blocks. */
export function releaseBlocksLock(repo: string): string {
  return `blocks-${repoHash(repo)}`;
}

/** The name of the lock of a manager's child pane registry. */
export function panesLock(key: string): string {
  return `panes-${key}`;
}

function lockPathOf(ctx: StoreContext, name: string): string {
  return join(ctx.stateDir, "locks", name);
}

/**
 * Runs `fn` while holding `<state>/locks/<name>`, and frees the lock whatever
 * `fn` does. `fn` is synchronous: the lock is gone once it returns. Waits up to
 * `waitMs` (0: one try), then throws `LockBusy`, having run nothing.
 *
 * Not re-entrant: when this process already holds that name it throws at once,
 * since waiting for itself could only end in `LockBusy`.
 */
export function withLock<T>(ctx: StoreContext, name: string, waitMs: number, fn: () => T): T {
  const lock = lockPathOf(ctx, name);
  if (heldLocks.has(lock)) throw new Error(`nested lock ${name}`);
  const deadline = Date.now() + waitMs;
  while (!tryLock(lock, name)) {
    if (Date.now() >= deadline) throw new LockBusy(`${lock} is held by another process; waited ${waitMs} ms`);
    Bun.sleepSync(LOCK_POLL_MS);
  }
  try {
    return fn();
  } finally {
    freeLock(lock);
  }
}

/** One shared JSON file: its lock, its place, and how its text is read and changed. */
export type JsonFile<T> = {
  /** The lock's name, as `withLock` takes it. */
  lock: string;
  path: string;
  /**
   * What to do with a file `read` throws on. "replace": it reads as
   * `read(null)`, and just before the write the damaged file is renamed to
   * `<path>.damaged.<epoch ms>`. "refuse": throws `DamagedFile`, writing nothing.
   */
  damaged: "replace" | "refuse";
  /** Parses the text, null for no file. Throws when the text is not this file's. */
  read(text: string | null): T;
  /** The new value; returning `before` itself means there is nothing to write. */
  change(before: T): T;
};

/** Points between the steps of a locked change, for driving an interleaving in tests. */
export type ChangeSteps = { afterRead?: () => void };

/** Takes `f.lock` for up to `waitMs`, then does what `updateJsonLocked` does. */
export function updateJson<T>(ctx: StoreContext, waitMs: number, f: JsonFile<T>, steps: ChangeSteps = {}): T {
  return withLock(ctx, f.lock, waitMs, () => updateJsonLocked(ctx, f, steps));
}

/**
 * Reads the file, changes it and writes it whole, for code that already holds
 * `f.lock`; throws when this process does not. Returns the value now stored.
 * A file that is there and cannot be read is never taken for a missing one: the
 * read's error is thrown and nothing is written.
 */
export function updateJsonLocked<T>(ctx: StoreContext, f: JsonFile<T>, steps: ChangeSteps = {}): T {
  if (!heldLocks.has(lockPathOf(ctx, f.lock))) throw new Error(`lock ${f.lock} is not held`);
  const text = textOrMissing(f.path);
  let before: T;
  let setAside = false;
  try {
    before = f.read(text);
  } catch (err) {
    if (text === null) throw err;
    if (f.damaged === "refuse") throw new DamagedFile(f.path);
    before = f.read(null);
    setAside = true;
  }
  steps.afterRead?.();
  const next = f.change(before);
  if (next === before) return before;
  if (setAside) renameSync(f.path, `${f.path}.damaged.${Date.now()}`);
  writeAtomic(f.path, json(next));
  return next;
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

/** Whether two reads of an identity gave the same record, field for field. */
export function sameIdentity(a: OrchestratorIdentity | null, b: OrchestratorIdentity): boolean {
  return a !== null && JSON.stringify(a) === JSON.stringify(b);
}

/** The progress of `key`, empty when there is none; null when the file is there and cannot be read or parsed. */
export function readProgressOrNull(ctx: StoreContext, key: string): OrchestratorProgress | null {
  try {
    return progressToChange(isFamilyKey(key) ? textOrMissing(progressPath(ctx, key)) : null, key);
  } catch {
    return null;
  }
}

export function readProgress(ctx: StoreContext, key: string): OrchestratorProgress {
  return parseProgress(isFamilyKey(key) ? readText(progressPath(ctx, key)) : null, key);
}

/** The text of `path`, null when there is no such file. Throws when it is there and cannot be read. */
function textOrMissing(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** The notes of `key`, empty when there are none; null when the file is there and cannot be read or parsed. */
export function readNotes(ctx: StoreContext, key: string): OrchestratorNotes | null {
  try {
    return parseNotes(isFamilyKey(key) ? textOrMissing(notesPath(ctx, key)) : null, key);
  } catch {
    return null;
  }
}

/**
 * Why the record of an ended session has to stay for its notes: a question in
 * them is open, which only triage can still close, or they cannot be read, so
 * nobody knows. Null when they hold nothing back.
 */
export function openNotesReason(ctx: StoreContext, key: string): string | null {
  const notes = readNotes(ctx, key);
  if (notes === null) return `its notes could not be read: ${notesPath(ctx, key)}`;
  const ids = notes.asks.filter((ask) => ask.closedAt === null).map((ask) => ask.id);
  if (ids.length === 0) return null;
  if (ids.length === 1) return `its question ${ids[0]} is open; triage closes it with: ask close ${ids[0]} --answer "<text>" --session ${key}`;
  return `its questions ${ids.join(", ")} are open; triage closes each with: ask close <id> --answer "<text>" --session ${key}`;
}

/** The release blocks of `repo`. Throws `DamagedFile` for a file that does not parse, and when it cannot be read. */
export function readReleaseBlocks(ctx: StoreContext, repo: string): ReleaseBlocks {
  const path = releaseBlocksPath(ctx, repo);
  const text = textOrMissing(path);
  try {
    return parseReleaseBlocks(text, repo);
  } catch {
    throw new DamagedFile(path);
  }
}

/** The files of `key` merged into the read view, or null when the identity file is missing or bad. */
export function readRecord(ctx: StoreContext, key: string): OrchestratorRecord | null {
  const identity = readIdentity(ctx, key);
  return identity === null ? null : mergeRecord(identity, readProgressOrNull(ctx, key), readNotes(ctx, key));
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
export function writableKey(ctx: StoreContext, sessionId: string, self: Incarnation | null, deadline?: number): WriteOwnership {
  const key = ownedKey(ctx, sessionId);
  const identity = key === null ? null : readIdentity(ctx, key);
  if (key === null || identity === null) return { ok: false, reason: "not-owned" };
  if (mayTakeOver(ctx, identity, self, deadline)) return { ok: true, key };
  if (self === null) return { ok: false, reason: "unknown-incarnation", key, pid: identity.pid };
  return { ok: false, reason: "live-owner", key, pid: identity.pid };
}

/** The caller's directory (`callerCwd`); when the current one no longer exists (a removed worktree), `PWD`, else `home`. */
export function safeCwd(env: Readonly<Record<string, string | undefined>>, home: string): string {
  try {
    return callerCwd(env, process.cwd(), PLUGIN_ROOT);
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
 * A breadcrumb the SessionStart and UserPromptSubmit hooks leave for each bind
 * attempt under a claim: the session, "bound" or "unbound", and the route it bound by or why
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

/** What is on disk of every session, and what of it could not be read, in words that name the file or folder. */
export type SessionScan = {
  identities: OrchestratorIdentity[];
  orphans: OrphanNotes[];
  unreadable: string[];
  /** Those of `unreadable` that are a folder nobody could list. */
  unlisted: string[];
};

/**
 * Every identity, the notes that have none (`orphanNotes`), and what could not
 * be read, so that an empty list is never the only answer when it was not
 * known. While one of the two folders cannot be listed there are no `orphans`:
 * whose identity is gone is not known then. With `closedToo`, notes with only
 * closed questions are among the `orphans`.
 */
export function scanSessions(ctx: StoreContext, closedToo = false): SessionScan {
  const unreadable: string[] = [];
  const unlisted: string[] = [];
  const textsIn = (sub: "sessions" | "notes"): Map<string, string> | null => {
    const dir = join(ctx.stateDir, sub);
    const texts = new Map<string, string>();
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return texts;
      unlisted.push(`the ${sub} folder ${dir}`);
      return null;
    }
    for (const name of names) {
      const key = name.endsWith(".json") ? name.slice(0, -".json".length) : "";
      if (!isFamilyKey(key)) continue;
      try {
        const text = textOrMissing(join(dir, name));
        if (text !== null) texts.set(key, text);
      } catch {
        texts.set(key, "");
      }
    }
    return texts;
  };
  // The notes first: a session that binds in between has its identity in the second listing.
  const notes = textsIn("notes");
  const sessions = textsIn("sessions");
  unreadable.push(...unlisted);
  const identities: OrchestratorIdentity[] = [];
  for (const [key, text] of sessions ?? []) {
    const identity = parseIdentity(text);
    if (identity !== null) identities.push(identity);
    else unreadable.push(`the record file ${identityPath(ctx, key)}`);
  }
  return { identities, orphans: notes === null || sessions === null ? [] : orphanNotes(sessions, notes, closedToo), unreadable, unlisted };
}

/** Whether `path` is there. Only the system's own "no such file" says it is not: any other failure is `problem`, and counts as there. */
export function presenceOf(path: string): { there: boolean; problem: string | null } {
  try {
    statSync(path);
    return { there: true, problem: null };
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    return code === "ENOENT" ? { there: false, problem: null } : { there: true, problem: code ?? String(err) };
  }
}

/** Why the text at `path` is no answer, as an error to throw; null when there is no such file, or `fits` accepts what it says. */
function unreadableAt(path: string, fits: (text: string) => boolean): UnreadableRecord | null {
  try {
    const text = textOrMissing(path);
    return text === null || fits(text) ? null : new UnreadableRecord(path, null);
  } catch (err) {
    return new UnreadableRecord(path, (err as NodeJS.ErrnoException).code ?? String(err));
  }
}

function unreadableIdentity(ctx: StoreContext, key: string): UnreadableRecord | null {
  return unreadableAt(identityPath(ctx, key), (text) => parseIdentity(text) !== null);
}

function unreadableSessions(ctx: StoreContext): UnreadableRecord | null {
  const dir = join(ctx.stateDir, "sessions");
  const why = listProblem(dir);
  return why === null ? null : new UnreadableRecord(dir, why);
}

/**
 * What keeps it unknown whether the session `sessionId` has a record, for a
 * caller that found none: the sessions folder, its entry in `by-session`, or the
 * record that entry or its launch claim `claimId` names. Null when all of them
 * were read or are not there, so that it has none.
 */
export function unreadableRecord(ctx: StoreContext, sessionId: string, claimId: string | null): UnreadableRecord | null {
  const folder = unreadableSessions(ctx) ?? unreadableAt(aliasPath(ctx, sessionId), () => true);
  if (folder !== null) return folder;
  for (const key of [aliasKey(ctx, sessionId), claimId]) {
    const file = key === null || !isFamilyKey(key) ? null : unreadableIdentity(ctx, key);
    if (file !== null) return file;
  }
  return null;
}

// --- processes --------------------------------------------------------------------

/** The longest one call of `ps` or `git` may run, however much time the caller has. */
const CALL_MAX_MS = 1_000;
/** What git gets for a session's product even when no time is left: a record keeps the product it was made with. */
const PRODUCT_MIN_MS = 500;

/** What `argv` prints; null when it fails, or is not done by `deadline` (epoch ms) or within a second. With no time left it is not started. */
function spawnText(argv: string[], deadline: number, cwd?: string): string | null {
  const ms = Math.floor(Math.min(CALL_MAX_MS, deadline - Date.now()));
  if (ms <= 0) return null;
  try {
    const p = Bun.spawnSync(argv, { stdout: "pipe", stderr: "ignore", timeout: ms, killSignal: "SIGKILL", ...(cwd === undefined ? {} : { cwd }) });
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
export function processStarts(pids: readonly number[], deadline = Number.POSITIVE_INFINITY): Map<number, string> {
  if (pids.length === 0) return new Map();
  const text = spawnText(psArgv(pids), deadline);
  return text === null ? new Map() : parsePsStarts(text);
}

/** True when `pid` runs and started when `procStart` says. */
export function incarnationLive(pid: number, procStart: string | null): boolean {
  if (procStart === null) return false;
  return sameProcess(procStart, processStarts([pid]).get(pid) ?? null);
}

/** False only when that process has certainly gone: a pid that runs, and whose start time `ps` did not give, may still be it. */
function maybeLive(pid: number, procStart: string | null, deadline: number): boolean {
  if (procStart === null || !pidAlive(pid)) return false;
  const start = processStarts([pid], deadline).get(pid);
  return start === undefined || sameProcess(procStart, start);
}

function readSessionFile(path: string): { pid: number; sessionId: string | null; procStart: string | null; name: string | null } | null {
  const text = readText(path);
  if (text === null) return null;
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    if (typeof o.pid !== "number") return null;
    return {
      pid: o.pid,
      sessionId: typeof o.sessionId === "string" ? o.sessionId : null,
      procStart: typeof o.procStart === "string" ? o.procStart : null,
      name: typeof o.name === "string" && o.name !== "" ? o.name : null,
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
 * file of `exceptPid`, when given, is skipped. A running process whose start
 * time could not be read by `deadline` (epoch ms) counts as live, so that a slow
 * `ps` never gives a live session's record away.
 */
export function identityLive(ctx: StoreContext, identity: OrchestratorIdentity, exceptPid: number | null = null, deadline = Number.POSITIVE_INFINITY): boolean {
  if (identity.pid !== null && identity.procStart !== null) return maybeLive(identity.pid, identity.procStart, deadline);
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
    if (file.sessionId === identity.sessionId && maybeLive(file.pid, file.procStart, deadline)) return true;
  }
  return false;
}

/** `identityLive`, true also when it cannot be told: the record names no process, and the session files cannot be listed. */
export function maybeSessionLive(ctx: StoreContext, identity: OrchestratorIdentity): boolean {
  if (identityLive(ctx, identity)) return true;
  return (identity.pid === null || identity.procStart === null) && listProblem(join(ctx.claudeConfigDir, "sessions")) !== null;
}

/**
 * What the user knows the session by, as the band labels it: the name Claude
 * Code shows for its process now, else the one it was started with, else its
 * ticket. A triage started without a name is `triage`; the key comes last.
 */
export function sessionName(ctx: StoreContext, identity: OrchestratorIdentity): string {
  const file = identity.pid === null ? null : readSessionFile(join(ctx.claudeConfigDir, "sessions", `${identity.pid}.json`));
  const shown = file !== null && file.pid === identity.pid && sameProcess(identity.procStart, file.procStart) ? file.name : null;
  return shown ?? identity.name ?? identity.ticket?.id ?? (identity.role === "triage" ? "triage" : identity.key);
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

function parentPid(pid: number, deadline: number): number | null {
  const text = spawnText(["ps", "-o", "ppid=", "-p", String(pid)], deadline);
  const n = text === null ? Number.NaN : Number(text.trim());
  return Number.isInteger(n) && n > 1 ? n : null;
}

/**
 * The Claude Code process this process runs under: walking up from the parent
 * process, at most four steps, the first ancestor that has
 * `<claude config dir>/sessions/<pid>.json`, with the `procStart` that file
 * records. Null when none is found by `deadline` (epoch ms). No environment variable is read: a value
 * can be inherited by a process it does not describe, and the walk cannot.
 */
export function ownPid(claudeConfigDir: string, deadline = Number.POSITIVE_INFINITY): Incarnation | null {
  let pid: number | null = process.ppid;
  for (let step = 0; step < OWN_PID_MAX_STEPS && pid !== null && pid > 1; step++) {
    const file = readSessionFile(join(claudeConfigDir, "sessions", `${pid}.json`));
    if (file !== null && file.pid === pid) return { pid, procStart: file.procStart };
    pid = parentPid(pid, deadline);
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
 * name the same product. Git answers with the real path; one that has not
 * answered by `deadline` (epoch ms) or within a second counts as finding none.
 */
export function productOf(cwd: string, deadline = Number.POSITIVE_INFINITY): string {
  const dir = spawnText(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], deadline, cwd);
  return (dir === null ? null : mainCheckoutFromCommonDir(dir)) ?? cwd;
}

/** Git's words for a folder outside every repository. A checkout whose own link is broken is told in others, and is no answer. */
const NO_REPO_RE = /not a git repository \(or any/;

/**
 * The key release blocks of a repo are kept under. Every folder of a checkout, a
 * worktree or a submodule gives the same one: the main checkout, or the git
 * common dir itself when it is no `<checkout>/.git`. A folder git knows no repo
 * of is its own real path.
 *
 * Unlike `productOf` it never guesses: when git gave no answer within
 * `timeoutMs`, or `folder` is none, `error` says so, and the caller knows no repo.
 */
export function repoKeyOf(folder: string, timeoutMs: number): { ok: true; repo: string } | { ok: false; error: string } {
  let real: string;
  try {
    if (!statSync(folder).isDirectory()) return { ok: false, error: `${folder} is not a folder` };
    real = realpathSync(folder);
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    return { ok: false, error: code === "ENOENT" || code === "ENOTDIR" ? `there is no folder ${folder}` : `${folder} could not be read (${code ?? String(err)})` };
  }
  // Either of the two variables would answer for its repo whatever the folder is.
  const { GIT_DIR: _dir, GIT_COMMON_DIR: _common, ...env } = process.env;
  let ran: { exitCode: number | null; stdout: Buffer; stderr: Buffer };
  try {
    ran = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: real,
      env: { ...env, LC_ALL: "C" },
      stdout: "pipe",
      stderr: "pipe",
      timeout: Math.max(1, Math.floor(timeoutMs)),
      killSignal: "SIGKILL",
    });
  } catch (err) {
    return { ok: false, error: `git could not be run in ${folder}: ${err instanceof Error ? err.message : String(err)}` };
  }
  const common = ran.stdout.toString().trim().replace(/(?<=.)\/+$/, "");
  if (ran.exitCode === 0 && common.startsWith("/")) return { ok: true, repo: mainCheckoutFromCommonDir(common) ?? common };
  const said = ran.stderr.toString().trim();
  if (NO_REPO_RE.test(said)) return { ok: true, repo: real };
  if (ran.exitCode === null) return { ok: false, error: `git did not say within ${timeoutMs} ms which repo ${folder} is in` };
  return { ok: false, error: `git could not say which repo ${folder} is in: ${said.split("\n")[0] || `exit ${ran.exitCode}`}` };
}

// --- writes -----------------------------------------------------------------------

/** Writes the alias `by-session/<sessionId>` → `key` unless it already names that key. */
function writeAlias(ctx: StoreContext, sessionId: string, key: string): void {
  if (aliasKey(ctx, sessionId) === key) return;
  writeAtomic(aliasPath(ctx, sessionId), `${key}\n`);
}

/**
 * Removes the alias `by-session/<sessionId>` while it names `key`, and says
 * whether it did. Holding the lock of `key` is not enough to check and unlink
 * it: the session may be binding to another record, whose lock is a different
 * one, and write its alias in between. So the file is first moved aside, to a
 * `.tmp` name `prune` sweeps, and the moved file is read: one that names
 * another key is linked back, unless a newer alias has taken the place. A
 * failure to move or delete it, other than its being gone, goes to `onError`.
 */
export function removeAlias(ctx: StoreContext, sessionId: string, key: string, onError: (err: unknown) => void = () => {}): boolean {
  const path = aliasPath(ctx, sessionId);
  const names = (file: string): boolean => (readText(file)?.trim() ?? "") === key;
  if (!names(path)) return false;
  const aside = tempPathFor(path);
  try {
    renameSync(path, aside);
    if (names(aside)) {
      rmSync(aside, { force: true });
      return true;
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") onError(err);
    return false;
  }
  try {
    linkSync(aside, path);
  } catch {
    // The session wrote its alias again meanwhile: that one is newer.
  }
  rmSync(aside, { force: true });
  return false;
}

/** `parseProgress` for who must not take a damaged file for an empty one: throws on a text that is not a progress file of `key`. */
function progressToChange(text: string | null, key: string): OrchestratorProgress {
  if (text !== null && !isProgressOf(text, key)) throw new Error(`not a progress file of ${key}`);
  return parseProgress(text, key);
}

/**
 * Applies `op` to the progress file of `key` under the record's lock and
 * writes it (temp + rename). Only the owning session's CLI calls this; the
 * caller checks ownership. A damaged file is set aside and replaced. Returns
 * the written progress. Throws `LockBusy` when another writer keeps the lock
 * for 5 s, and when the write fails.
 */
export function updateProgress(ctx: StoreContext, key: string, op: OrchestratorOp, now: number, steps: ChangeSteps = {}): OrchestratorProgress {
  if (!isFamilyKey(key)) throw new Error(`invalid family key ${JSON.stringify(key)}`);
  return withLock(ctx, recordLock(key), CLI_LOCK_WAIT_MS, () => updateProgressLocked(ctx, key, op, now, steps));
}

/** `updateProgress` for code that already holds the record's lock. */
export function updateProgressLocked(ctx: StoreContext, key: string, op: OrchestratorOp, now: number, steps: ChangeSteps = {}): OrchestratorProgress {
  if (!isFamilyKey(key)) throw new Error(`invalid family key ${JSON.stringify(key)}`);
  return updateJsonLocked(
    ctx,
    {
      lock: recordLock(key),
      path: progressPath(ctx, key),
      damaged: "replace",
      read: (text) => progressToChange(text, key),
      change: (before) => applyOp(before, op, now),
    },
    steps,
  );
}

/** Whose notes those of `identity` are, as a later reader without the identity file needs it. */
function notesOwner(ctx: StoreContext, identity: OrchestratorIdentity): NotesOwner {
  const name = sessionName(ctx, identity);
  return { name: name === identity.key ? null : name, product: identity.product, parent: identity.parent };
}

/** The notes of `key` as a file to change. Each write names their owner anew, from the identity while there is one. */
function notesFile(ctx: StoreContext, key: string, change: (before: OrchestratorNotes) => OrchestratorNotes): JsonFile<OrchestratorNotes> {
  if (!isFamilyKey(key)) throw new Error(`invalid family key ${JSON.stringify(key)}`);
  const changeOwned = (before: OrchestratorNotes): OrchestratorNotes => {
    const next = change(before);
    const identity = next === before ? null : readIdentity(ctx, key);
    return identity === null ? next : { ...next, owner: notesOwner(ctx, identity) };
  };
  return { lock: recordLock(key), path: notesPath(ctx, key), damaged: "refuse", read: (text) => parseNotes(text, key), change: changeOwned };
}

/**
 * Applies `op` to the notes of `key` under the record's lock. Returns the notes
 * now stored. Throws `LockBusy` when another writer keeps the lock for
 * `waitMs`, `DamagedFile` for a file that does not parse, which stays as it is,
 * and when the write fails.
 */
export function updateNotes(ctx: StoreContext, key: string, op: OrchestratorNotesOp, now: number, waitMs: number, steps: ChangeSteps = {}): OrchestratorNotes {
  return updateJson(ctx, waitMs, notesFile(ctx, key, (before) => applyNotes(before, op, now)), steps);
}

/** What closing a question did; `ask` is the one found under the lock, so in `closed-before` it carries the answer given first. */
export type AskClosing = { result: "closed" | "closed-before"; ask: OrchestratorAsk } | { result: "unknown" };

/** Closes the question `o.id` of `key` when it is open, and says what the locked change found. Throws as `updateNotes` does. */
export function closeAsk(ctx: StoreContext, key: string, o: { id: string; answer: string }, now: number, waitMs: number, steps: ChangeSteps = {}): AskClosing {
  let found: OrchestratorAsk | undefined;
  const change = (before: OrchestratorNotes): OrchestratorNotes => {
    found = before.asks.find((a) => a.id === o.id);
    return applyNotes(before, { op: "ask-close", ...o }, now);
  };
  updateJson(ctx, waitMs, notesFile(ctx, key, change), steps);
  return found === undefined ? { result: "unknown" } : { result: found.closedAt === null ? "closed" : "closed-before", ask: found };
}

/** `updateNotes` for code that already holds the record's lock. */
export function updateNotesLocked(ctx: StoreContext, key: string, op: OrchestratorNotesOp, now: number, steps: ChangeSteps = {}): OrchestratorNotes {
  return updateJsonLocked(ctx, notesFile(ctx, key, (before) => applyNotes(before, op, now)), steps);
}

/**
 * Stores a task table, and in the notes what moved since the one before it.
 * Both under one hold of the record's lock, so no other table comes between.
 * The table counts for itself: when only the notes could not be written, it is
 * stored, and `notesError` says why its moves are missing. Throws as
 * `updateProgress` does, having stored nothing.
 */
export function updateTasks(
  ctx: StoreContext,
  key: string,
  tasks: readonly OrchestratorTask[],
  now: number,
  waitMs: number,
): { progress: OrchestratorProgress; notesError: string | null } {
  if (!isFamilyKey(key)) throw new Error(`invalid family key ${JSON.stringify(key)}`);
  return withLock(ctx, recordLock(key), waitMs, () => {
    const before = readProgress(ctx, key).tasks;
    const progress = updateProgressLocked(ctx, key, { op: "tasks", tasks }, now);
    try {
      updateNotesLocked(ctx, key, { op: "moves", moves: movesBetween(before, progress.tasks, now) }, now);
      return { progress, notesError: null };
    } catch (err) {
      return { progress, notesError: err instanceof Error ? err.message : String(err) };
    }
  });
}

/**
 * Leaves of an ended triage's notes what the next one goes on with
 * (`carryNotes`), under the record's lock the caller holds. The takeover does
 * not depend on it: notes that are damaged or cannot be written stay as they
 * are, and stderr says so.
 */
function carryNotesLocked(ctx: StoreContext, key: string): void {
  try {
    updateJsonLocked(ctx, notesFile(ctx, key, (before) => (before.rev === 0 ? before : carryNotes(before))));
  } catch (err) {
    console.error(`orchestrator: the open questions of the triage before this one were not taken over: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function blocksFile(ctx: StoreContext, repo: string, change: (before: ReleaseBlocks) => ReleaseBlocks): JsonFile<ReleaseBlocks> {
  return { lock: releaseBlocksLock(repo), path: releaseBlocksPath(ctx, repo), damaged: "refuse", read: (text) => parseReleaseBlocks(text, repo), change };
}

/**
 * Applies `op` to the release blocks of `repo`, a key as `repoKeyOf` gives it.
 * Returns the blocks now stored. Throws as `updateNotes` does.
 */
export function updateReleaseBlocks(ctx: StoreContext, repo: string, op: ReleaseBlockOp, now: number, waitMs: number, steps: ChangeSteps = {}): ReleaseBlocks {
  return updateJson(ctx, waitMs, blocksFile(ctx, repo, (before) => applyReleaseBlock(before, op, now)), steps);
}

/** What lifting a release block did; `block` is the one found under the lock, so in `lifted-before` it carries who lifted it first. */
export type BlockLifting = { result: "lifted" | "lifted-before"; block: ReleaseBlock } | { result: "unknown" };

/** Lifts the block `o.id` of `repo` when it is open, and says what the locked change found. Throws as `updateNotes` does. */
export function liftReleaseBlock(ctx: StoreContext, repo: string, o: { id: string; by: string; why: string }, now: number, waitMs: number, steps: ChangeSteps = {}): BlockLifting {
  let found: ReleaseBlock | undefined;
  const change = (before: ReleaseBlocks): ReleaseBlocks => {
    found = before.blocks.find((b) => b.id === o.id);
    return applyReleaseBlock(before, { op: "lift", ...o }, now);
  };
  updateJson(ctx, waitMs, blocksFile(ctx, repo, change), steps);
  return found === undefined ? { result: "unknown" } : { result: found.lifted === null ? "lifted" : "lifted-before", block: found };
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

/** What a repo's files and locks are named by. */
function repoHash(repo: string): string {
  return productHash(repo).slice(0, 24);
}

/** What a session brings to `bindSession`. */
export type BindInput = {
  sessionId: string;
  /** `ORCHESTRATOR_CLAIM`, or null. */
  claimId: string | null;
  cwd: string;
  /** "keep": a rebind leaves what the record stores, and a new record gets null. */
  herdr: OrchestratorHerdr | null | "keep";
  mux: OrchestratorMux | null | "keep";
  now: number;
  /** The caller's Claude Code process (`ownPid`), or null when the walk found none. */
  self: Incarnation | null;
  /** Whether the `clear` route may run: a SessionStart with source `clear`, a prompt of a session that is still unbound, or `register`. */
  allowClear: boolean;
  /** How long the bind may take before it stops waiting for the record's lock, counted from its start; 5 s when not given. */
  waitMs?: number;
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

/** `stored`: the place the record has now, null for a new one. */
function bindFacts(input: BindInput, stored: RecordedPlace | null): OrchestratorBindFacts {
  return {
    sessionId: input.sessionId,
    cwd: input.cwd,
    pid: input.self?.pid ?? null,
    procStart: input.self?.procStart ?? null,
    herdr: input.herdr === "keep" ? (stored?.herdr ?? null) : input.herdr,
    mux: input.mux === "keep" ? (stored?.mux ?? null) : input.mux,
    now: input.now,
  };
}

/**
 * May this caller rebind `identity`? Only when its recorded incarnation is the
 * caller's own process, or no other process holding it is live. This holds
 * for the session's own id too: a second process resuming the same id never
 * takes a live first one's record.
 */
function mayTakeOver(ctx: StoreContext, identity: OrchestratorIdentity, self: Incarnation | null, deadline?: number): boolean {
  return isSelf(identity, self) || !identityLive(ctx, identity, self?.pid ?? null, deadline);
}

function rebind(ctx: StoreContext, identity: OrchestratorIdentity, input: BindInput, route: BindRoute): BindResult {
  const next = rebindIdentity(identity, bindFacts(input, identity));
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
    herdr: input.herdr === "keep" ? null : input.herdr,
    mux: input.mux === "keep" ? null : input.mux,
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
 *   creates it over files left behind, starts with no progress: the previous
 *   triage's blocks, holds, dependencies and tasks are deleted. Its open
 *   questions and filed tickets are taken over.
 *
 * The route is chosen with no lock, which names the record. That record's lock
 * is then taken and the choice made again from what is on disk under it: the
 * identity, the alias, a taken-over progress and its notes are written only when the same
 * record still comes out. Otherwise the lock is freed and the whole choice is
 * made once more; a second miss is `record-exists`. The product, which git is
 * asked for, is read in the first look, so git does not run under the lock.
 *
 * When nothing binds, `why` says why (`BindMiss`). Throws `UnreadableRecord`,
 * having written nothing, when the session may have a record that cannot be read:
 * a route that makes a new one would give it a second. Throws when a write fails,
 * and `LockBusy` when the record's lock is still busy `input.waitMs` after the
 * start. What the looks take counts too, and `git` and `ps` get no more than is
 * left, `git` 500 ms at least; with nothing left, the lock is still tried once.
 */
export function bindSession(ctx: StoreContext, input: BindInput): BindResult {
  const deadline = Date.now() + (input.waitMs ?? CLI_LOCK_WAIT_MS);
  if (!isSessionId(input.sessionId)) return { ok: false, reason: "unbound", why: "bad-session-id" };

  // Each is read once: git answers the same for both looks, and the second one runs under the lock.
  let claimed: string | null = null;
  let registered: string | null = null;
  const products: BindProducts = {
    claim: () => (claimed ??= productOf(input.cwd, Math.max(deadline, Date.now() + PRODUCT_MIN_MS))),
    register: (reg) => (registered ??= reg.product()),
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    const choice = chooseBind(ctx, input, products, deadline);
    if (!("write" in choice)) return choice;
    const bound = withLock(ctx, recordLock(choice.key), Math.max(0, deadline - Date.now()), () => {
      const again = chooseBind(ctx, input, products, deadline);
      return "write" in again && again.key === choice.key ? again.write() : null;
    });
    if (bound !== null) return bound;
  }
  return { ok: false, reason: "unbound", why: "record-exists" };
}

/** A record a session may bind to, and the write that does it, to run only under that record's lock. Null: another session created it first. */
type BindPlan = { key: string; write: () => BindResult | null };

/** The product of a record made from a claim, and of one `register` makes. */
type BindProducts = { claim: () => string; register: (reg: NonNullable<BindInput["register"]>) => string };

/** Which record `input` binds to by the routes of `bindSession`, or why it binds to none. Writes nothing. */
function chooseBind(ctx: StoreContext, input: BindInput, products: BindProducts, deadline: number): BindPlan | BindResult {
  const alias = aliasKey(ctx, input.sessionId);
  if (alias !== null) {
    const identity = readIdentity(ctx, alias);
    if (identity !== null) {
      if (!mayTakeOver(ctx, identity, input.self, deadline)) return liveOwner(identity);
      return { key: alias, write: () => rebind(ctx, identity, input, identity.sessionId === input.sessionId ? "owned" : "resume") };
    }
  }
  const hidden = alias === null ? unreadableAt(aliasPath(ctx, input.sessionId), () => true) : unreadableIdentity(ctx, alias);
  if (hidden !== null) throw hidden;
  if (input.register !== undefined) {
    const folder = unreadableSessions(ctx);
    if (folder !== null) throw folder;
  }

  let why: BindMiss = "no-claim-env";
  if (input.claimId !== null) {
    const claimed = chooseClaim(ctx, input, input.claimId, products.claim, deadline);
    if ("write" in claimed) return claimed;
    why = claimed.why;
  }
  // The claimed record is this session's own: `new` must not make another beside it.
  if (input.register !== undefined && input.claimId !== null && why === "record-exists") {
    const claimed = unreadableIdentity(ctx, input.claimId);
    if (claimed !== null) throw claimed;
  }

  if (input.allowClear && alias === null && input.self !== null) {
    const folder = unreadableSessions(ctx);
    if (folder !== null) throw folder;
    const mine = listIdentities(ctx).find((identity) => isSelf(identity, input.self));
    if (mine !== undefined) return { key: mine.key, write: () => rebind(ctx, mine, input, "clear") };
  }

  const reg = input.register;
  if (reg === undefined) return { ok: false, reason: "unbound", why };

  const product = products.register(reg);
  const triage = reg.role === "triage";
  const key = triage ? triageKey(productHash(product)) : sessionKey(input.sessionId);
  const existing = readIdentity(ctx, key);
  if (existing === null) {
    const unread = unreadableIdentity(ctx, key);
    if (unread !== null) throw unread;
    return {
      key,
      write: () => {
        const created = create(ctx, newIdentity(key, input, reg, product), input, "new");
        if (created !== null && triage) startAfresh(ctx, key);
        return created;
      },
    };
  }
  if (!mayTakeOver(ctx, existing, input.self, deadline)) return liveOwner(existing);
  return {
    key,
    write: () => {
      if (triage && existing.sessionId !== input.sessionId) startAfresh(ctx, key);
      return rebind(ctx, existing, input, "new");
    },
  };
}

/** Clears what an earlier triage left under `key`, except what the next one goes on with. The caller holds the record's lock. */
function startAfresh(ctx: StoreContext, key: string): void {
  carryNotesLocked(ctx, key);
  remove(progressPath(ctx, key));
}

function liveOwner(identity: OrchestratorIdentity): BindResult {
  return { ok: false, reason: "live-owner", key: identity.key, sessionId: identity.sessionId, pid: identity.pid, why: "owner-live" };
}

/** The claim route of `bindSession`: the record to create or rebind, or why there is neither. */
function chooseClaim(ctx: StoreContext, input: BindInput, claimId: string, productNow: () => string, deadline: number): BindPlan | { why: BindMiss } {
  const claim = readClaim(ctx, claimId);
  if (claim === null) return { why: isFamilyKey(claimId) && existsSync(claimPath(ctx, claimId)) ? "claim-unreadable" : "claim-missing" };
  // Read even when the record exists: it may be gone by the second look, which runs under the lock.
  const product = productNow();
  if (!existsSync(identityPath(ctx, claim.key))) {
    return { key: claim.key, write: () => create(ctx, recordFromClaim(claim, bindFacts(input, null), product), input, "claim") };
  }
  const identity = readIdentity(ctx, claim.key);
  if (identity === null) return { why: "record-exists" };
  const take: BindPlan = { key: claim.key, write: () => rebind(ctx, identity, input, identity.sessionId === input.sessionId ? "owned" : "claim") };
  if (isSelf(identity, input.self)) return take;
  if (identityLive(ctx, identity, input.self?.pid ?? null, deadline)) return { why: "owner-live" };
  // Taking the record needs proof that its holder has gone: a recorded incarnation that no longer runs,
  // seen by a caller that knows its own. Without it, two fresh sessions racing for one claim could both win.
  if (input.self === null || identity.pid === null || identity.procStart === null) return { why: "record-exists" };
  return take;
}

/**
 * Sets the ticket of the record `key`, which the caller owns, only while it is
 * null. The identity is read under the record's lock, so a bind that ran since
 * the caller last read it keeps what it wrote. Returns the stored identity.
 * Throws `LockBusy` when the lock stays busy for `waitMs`, when the record has
 * no readable identity, and when the write fails.
 */
export function fillTicket(ctx: StoreContext, key: string, ticket: OrchestratorTicket, now: number, waitMs: number, steps: ChangeSteps = {}): OrchestratorIdentity {
  if (!isFamilyKey(key)) throw new Error(`invalid family key ${JSON.stringify(key)}`);
  return withLock(ctx, recordLock(key), waitMs, () => {
    const identity = readIdentity(ctx, key);
    if (identity === null) throw new Error(`${identityPath(ctx, key)} is missing or cannot be read as an identity`);
    steps.afterRead?.();
    if (identity.ticket !== null) return identity;
    const next: OrchestratorIdentity = { ...identity, ticket, updatedAt: Math.max(now, identity.updatedAt + 1) };
    writeAtomic(identityPath(ctx, key), json(next));
    return next;
  });
}

// --- where a session runs ------------------------------------------------------------

/** What an identity stores of a place. */
export type RecordedPlace = { herdr: OrchestratorHerdr | null; mux: OrchestratorMux | null };

/**
 * What an identity stores of `place`. Outside both multiplexers both are null.
 * A place that is unknown or could not be read is "keep": what is stored may
 * still be right, so it is not replaced. So is a pane of the outer multiplexer
 * that ORCHESTRATOR_MULTIPLEXER forced: this session does not run in it itself.
 */
export function recordedPlace(place: CallerPlace): RecordedPlace | "keep" {
  if (!place.ok) return place.reason === "none" ? { herdr: null, mux: null } : "keep";
  if (place.via === "variable") return "keep";
  return {
    herdr: place.mux === "herdr" ? { pane: place.pane, tab: place.tab, workspace: place.workspace } : null,
    mux: { kind: place.mux, nesting: place.nesting },
  };
}

/** Whether two stored places are the same. */
export function samePlace(a: RecordedPlace, b: RecordedPlace): boolean {
  return (
    a.herdr?.pane === b.herdr?.pane &&
    a.herdr?.tab === b.herdr?.tab &&
    a.herdr?.workspace === b.herdr?.workspace &&
    a.mux?.kind === b.mux?.kind &&
    a.mux?.nesting === b.mux?.nesting
  );
}

/**
 * Writes `to` into the identity `key`, read under its lock, so a bind or a
 * `fillTicket` that ran meanwhile keeps what it wrote. False when the record is
 * there already, or is gone. Throws `LockBusy` when the lock stays busy for
 * `waitMs`, and when the write fails.
 */
export function moveRecord(ctx: StoreContext, o: { key: string; to: RecordedPlace; now: number; waitMs: number }): boolean {
  if (!isFamilyKey(o.key)) throw new Error(`invalid family key ${JSON.stringify(o.key)}`);
  return withLock(ctx, recordLock(o.key), o.waitMs, () => {
    const identity = readIdentity(ctx, o.key);
    if (identity === null || samePlace(identity, o.to)) return false;
    const next: OrchestratorIdentity = { ...identity, herdr: o.to.herdr, mux: o.to.mux, updatedAt: Math.max(o.now, identity.updatedAt + 1) };
    writeAtomic(identityPath(ctx, o.key), json(next));
    return true;
  });
}

/**
 * Writes `pane` into the entry of the child `key` in the pane list of the
 * manager `parent`, when the entry's witness is `witness`. False when no entry
 * matches, or it names that pane already. Throws `LockBusy` when the list's
 * lock stays busy for `waitMs`, and `DamagedFile` for a list that does not parse.
 */
export function moveRegistryEntry(ctx: StoreContext, o: { parent: string; key: string; witness: string; pane: string; now: number; waitMs: number }): boolean {
  if (!isFamilyKey(o.parent)) throw new Error(`invalid family key ${JSON.stringify(o.parent)}`);
  let moved = false;
  updateJson<PanesFile | null>(ctx, o.waitMs, {
    lock: panesLock(o.parent),
    path: join(ctx.stateDir, "panes", `${o.parent}.json`),
    damaged: "refuse",
    read: (text) => {
      const file = parsePanesFile(text);
      if (file === null && text !== null) throw new Error("not a pane list");
      return file;
    },
    change: (before) => {
      if (before === null) return before;
      const at = before.children.findIndex((entry) => entry.claim === o.key && entry.terminal === o.witness);
      const entry = before.children[at];
      if (entry === undefined || entry.pane === o.pane) return before;
      moved = true;
      return { ...before, children: before.children.with(at, { ...entry, pane: o.pane }) };
    },
  });
  return moved;
}

// --- where this plugin is ----------------------------------------------------------

type PluginRoot = { schema: 1; root: string; version: string };

const VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;

export function pluginRootPath(ctx: StoreContext): string {
  return join(ctx.stateDir, "plugin-root.json");
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Notes `root` as the folder of this plugin, for a session whose own version's
 * folder has been removed. Only a folder in Claude Code's plugin cache is noted,
 * and never over a newer version, which is judged under the lock. Returns
 * whether it was written. Throws `LockBusy` after `waitMs`.
 */
export function notePluginRoot(ctx: StoreContext, o: { root: string; version: string; waitMs: number }): boolean {
  const cache = realPath(join(ctx.claudeConfigDir, "plugins", "cache")) + sep;
  if (!realPath(o.root).startsWith(cache) || !VERSION_RE.test(o.version)) return false;
  let written = false;
  updateJson<PluginRoot | null>(ctx, o.waitMs, {
    lock: "plugin-root",
    path: pluginRootPath(ctx),
    damaged: "replace",
    read: (text) => {
      if (text === null) return null;
      const stored = JSON.parse(text) as Partial<PluginRoot> | null;
      if (stored?.schema !== 1 || typeof stored.root !== "string" || typeof stored.version !== "string" || !VERSION_RE.test(stored.version)) throw new Error("not a plugin root");
      return { schema: 1, root: stored.root, version: stored.version };
    },
    change: (before) => {
      if (before !== null && (Bun.semver.order(o.version, before.version) < 0 || (before.root === o.root && before.version === o.version))) return before;
      written = true;
      return { schema: 1, root: o.root, version: o.version };
    },
  });
  return written;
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
 * when a write fails, or when the name's lock or the record's stays busy for
 * the whole wait.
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
      try {
        updateProgress(ctx, self.key, { op: "release", what }, clock());
      } catch (err) {
        if (!(err instanceof LockBusy)) throw err;
        throw new Error(`${JSON.stringify(what)} was written, but ${winner.name ?? winner.key} took the name first and the entry could not be taken back (${err.message}); run release ${JSON.stringify(what)}`);
      }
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
 * launch ids, temp files as `<dir>/<name>`, pane registry keys, prompt file
 * names, and sidecars as `<dir>/<name>`: files kept beside a record that is
 * gone, and old delivery and launch settings files.
 */
export type PruneResult = { records: string[]; aliases: string[]; claims: string[]; temps: string[]; panes: string[]; prompts: string[]; sidecars: string[] };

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

/** Removes an old delivery file. A lock directory goes only by being taken first, so one in use stays. */
function removeDelivery(path: string): boolean {
  if (remove(path)) return true;
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory() || !tryLock(path, "prune")) return false;
  freeLock(path);
  return true;
}

function listDir(path: string): string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

/** Why the folder `path` cannot be listed; null when it can, or is not there. */
function listProblem(path: string): string | null {
  try {
    readdirSync(path);
    return null;
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    return code === "ENOENT" ? null : (code ?? String(err));
  }
}

/** The name of a record file that was set aside: `<key>.json.damaged`, or with a time after it as `repairOf` gives it. */
const SET_ASIDE_RE = /^(.+)\.json\.damaged(?:\.\d+)?$/;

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
 * - records (every file of them) whose session is not live and that were not updated
 *   for `days` days, except a record whose worktree
 *   (`<main>/.claude/worktrees/<name>`, at or above its cwd) is still on disk,
 *   one `opts.keep` names, and one on the parent chain of a live session: a
 *   session can be resumed in its worktree for as long as both exist, so its
 *   record goes only with or after the worktree. One whose notes hold an open
 *   question or cannot be read stays too (`openNotesReason`); `opts.kept` is
 *   told of each record that stays for that alone;
 * - notes whose record is gone, unless they hold an open question or cannot be
 *   read: `opts.kept` is told of those, by their key;
 * - aliases naming a record deleted in this run and not bound again since, and
 *   aliases older than 1 h naming a key that has no identity file (bind writes
 *   the identity before the alias, so such an alias is never a bind in progress);
 * - claims older than 24 h;
 * - child pane registries whose session record is gone;
 * - files kept per record whose session record is gone: tracker ids, a progress
 *   file left behind, the file of its board and that file's lock,
 *   damaged copies of these and of notes, and the note of its start brief;
 * - a ticket's text whose session record is gone, once it is older than 24 h: it
 *   is written before the session it is for has a record;
 * - prompt files, delivery files and launch settings older than 24 h: Claude Code
 *   reads the settings once, as it starts;
 * - `*.tmp` leftovers older than 1 h.
 *
 * A record whose session is live is never deleted, whatever its age. Liveness
 * is `opts.live` when given, else `identityLive`. It is asked once more under
 * the record's lock, right before the deletion, through `opts.liveNow` when
 * given: a caller whose `live` answers from a snapshot passes a fresh reading.
 *
 * Each deletion of a record, an alias, a pane registry or a file kept beside a
 * record runs under the lock that file is written under, tried once: a record
 * another process is writing stays, as does one that changed since this call
 * read it. Whether a record is there is read from disk each time, and again
 * under the lock, since a session may bind it anew while this runs. An alias
 * that names another record by the time it goes stays (`removeAlias`).
 *
 * A record counts as gone only when the system says there is no such file. When
 * the sessions folder or a record's file could not be looked at, `opts.kept` is
 * told so, and nothing that goes with a missing record is deleted for it. It is
 * told too of a record's file that could not be read or parsed, which stays, and
 * of a copy of one that was set aside: while it is there it may be repaired and
 * put back, so its key's files stay as well.
 *
 * With `opts.dryRun` it decides the same way and returns what it would delete,
 * deleting nothing. A record it would delete counts as already gone, so the
 * aliases, pane registry and sidecars that go with it are reported too. It
 * takes no lock, since a lock is a file too.
 */
export function prune(
  ctx: StoreContext,
  opts: {
    days: number;
    now: number;
    live?: (identity: OrchestratorIdentity) => boolean;
    liveNow?: (identity: OrchestratorIdentity) => boolean;
    keep?: (identity: OrchestratorIdentity) => boolean;
    /** `identity` is null for a key whose record is gone, or could not be looked at. */
    kept?: (record: { key: string; identity: OrchestratorIdentity | null }, why: string) => void;
    dryRun?: boolean;
  },
): PruneResult {
  const result: PruneResult = { records: [], aliases: [], claims: [], temps: [], panes: [], prompts: [], sidecars: [] };
  const cutoff = opts.now - opts.days * 86_400_000;
  const live = opts.live ?? ((identity: OrchestratorIdentity) => identityLive(ctx, identity));
  const liveNow = opts.liveNow ?? live;
  const drop = (path: string): boolean => opts.dryRun === true || remove(path);
  /** `fn` under the lock `name`; false, having run nothing, while another process holds it. */
  const underLock = (name: string, fn: () => boolean): boolean => {
    if (opts.dryRun === true) return true;
    try {
      return withLock(ctx, name, 0, fn);
    } catch (err) {
      if (err instanceof LockBusy) return false;
      throw err;
    }
  };
  const worktreeOnDisk = (identity: OrchestratorIdentity): boolean => {
    const root = worktreeRootOf(identity.cwd);
    return root !== null && presenceOf(root).there;
  };

  const sessionsDir = join(ctx.stateDir, "sessions");
  /** The set-aside copies of records, by key, as the folder has them now. */
  const copiesNow = (): Map<string, string[]> => {
    const copies = new Map<string, string[]>();
    for (const name of listDir(sessionsDir).sort()) {
      const key = SET_ASIDE_RE.exec(name)?.[1];
      if (key !== undefined && isFamilyKey(key)) copies.set(key, [...(copies.get(key) ?? []), join(sessionsDir, name)]);
    }
    return copies;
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
    if (onLiveChain.has(identity.key) || copiesNow().has(identity.key)) continue;
    const { key } = identity;
    const open = openNotesReason(ctx, key);
    if (open !== null) {
      opts.kept?.({ key, identity }, open);
      continue;
    }
    const removed = underLock(recordLock(key), () => {
      if (!sameIdentity(readIdentity(ctx, key), identity) || readProgress(ctx, key).updatedAt >= cutoff || openNotesReason(ctx, key) !== null || liveNow(identity)) return false;
      // A record whose identity file cannot be removed is still there: not reported, and its aliases stay.
      if (!remove(identityPath(ctx, key))) return false;
      remove(progressPath(ctx, key));
      remove(notesPath(ctx, key));
      return true;
    });
    if (removed) result.records.push(key);
  }

  const taken = new Set(result.records);
  const sessionsProblem = listProblem(sessionsDir);
  if (sessionsProblem !== null) {
    opts.kept?.({ key: "sessions", identity: null }, `the folder ${sessionsDir} could not be read (${sessionsProblem}), so nothing that goes with a missing record was removed`);
  }
  const unknown = new Set<string>();
  /** Why each key stays, in one text: `opts.kept` hears of a key once. */
  const stays = new Map([...copiesNow()].map(([key, paths]) => [key, `a copy of its record was set aside, so its files stay until that is put back or deleted: ${paths.join(", ")}`]));
  for (const name of listDir(sessionsDir)) {
    const key = name.endsWith(".json") ? name.slice(0, -".json".length) : "";
    const unread = isFamilyKey(key) ? unreadableAt(join(sessionsDir, name), (text) => parseIdentity(text) !== null) : null;
    if (unread === null) continue;
    unknown.add(key);
    const why = unread.why === null ? `its record is damaged. ${repairOf(unread.path)}` : `its record could not be read (${unread.why}): ${unread.path}`;
    stays.set(key, [why, ...(stays.has(key) ? [stays.get(key)] : [])].join("; "));
  }
  for (const [key, why] of stays) opts.kept?.({ key, identity: null }, why);
  /** Whether the record is on disk now, or may be. In a dry run, one it would have deleted counts as gone. */
  const hasRecord = (key: string): boolean => {
    if (sessionsProblem !== null) return true;
    if (opts.dryRun === true && taken.has(key)) return false;
    const { there, problem } = presenceOf(identityPath(ctx, key));
    if (problem !== null && !unknown.has(key)) {
      unknown.add(key);
      opts.kept?.({ key, identity: null }, `whether its record is there could not be read (${problem}): ${identityPath(ctx, key)}`);
    }
    return there || copiesNow().has(key);
  };
  const aliasDir = join(ctx.stateDir, "by-session");
  for (const name of listDir(aliasDir)) {
    if (name.endsWith(".tmp")) continue;
    const path = join(aliasDir, name);
    const key = readText(path)?.trim() ?? "";
    const m = mtimeMs(path);
    const old = m !== null && opts.now - m > TMP_MAX_AGE_MS;
    if (!isFamilyKey(key)) {
      // It names no record, so there is no lock to take.
      if (old && (opts.dryRun === true || removeAlias(ctx, name, key))) result.aliases.push(name);
      continue;
    }
    if (hasRecord(key) || !(taken.has(key) || old)) continue;
    if (underLock(recordLock(key), () => !hasRecord(key) && removeAlias(ctx, name, key))) result.aliases.push(name);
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
    if (!hasRecord(key) && underLock(panesLock(key), () => !hasRecord(key) && remove(join(panesDir, name)))) result.panes.push(key);
  }

  // The lock of a board (`boardLock` in board-file.ts) outlives a process that was killed in it.
  const boardLockPrefix = "board-";
  for (const name of listDir(join(ctx.stateDir, "locks"))) {
    const key = name.startsWith(boardLockPrefix) ? name.slice(boardLockPrefix.length) : "";
    if (!isFamilyKey(key) || hasRecord(key)) continue;
    const lock = lockPathOf(ctx, name);
    if (opts.dryRun === true ? lockState(lock) === "busy" : !tryLock(lock, "prune")) continue;
    if (opts.dryRun !== true) freeLock(lock);
    result.sidecars.push(`locks/${name}`);
  }

  for (const sub of ["progress", "notes", "tracker-ids", "briefs", "boards"]) {
    for (const name of listDir(join(ctx.stateDir, sub))) {
      const key = /^(.+?)\.json(?:\.damaged(?:\.\d+)?)?$/.exec(name)?.[1];
      if (key === undefined || !isFamilyKey(key) || hasRecord(key)) continue;
      // A real run deleted it with its record above; a dry run still sees it.
      if (opts.dryRun === true && (sub === "progress" || sub === "notes") && name === `${key}.json` && taken.has(key)) continue;
      const holdsBack = (): string | null => (sub === "notes" && name === `${key}.json` ? openNotesReason(ctx, key) : null);
      const open = holdsBack();
      if (open !== null) {
        opts.kept?.({ key, identity: null }, `its identity file is gone, but ${open}`);
        continue;
      }
      const lock = sub === "boards" ? `${boardLockPrefix}${key}` : recordLock(key);
      if (underLock(lock, () => !hasRecord(key) && holdsBack() === null && remove(join(ctx.stateDir, sub, name)))) result.sidecars.push(`${sub}/${name}`);
    }
  }

  const briefDir = join(ctx.stateDir, "briefs");
  for (const name of listDir(briefDir)) {
    if (!name.endsWith(".md") || hasRecord(name.slice(0, -".md".length))) continue;
    const m = mtimeMs(join(briefDir, name));
    if (m !== null && opts.now - m > TICKET_TEXT_MAX_AGE_MS && drop(join(briefDir, name))) result.sidecars.push(`briefs/${name}`);
  }

  const deliveryDir = join(ctx.stateDir, "deliveries");
  for (const name of listDir(deliveryDir)) {
    const path = join(deliveryDir, name);
    const m = mtimeMs(path);
    if (m !== null && opts.now - m > DELIVERY_MAX_AGE_MS && (opts.dryRun === true || removeDelivery(path))) result.sidecars.push(`deliveries/${name}`);
  }

  const settingsDir = join(ctx.stateDir, "launch-settings");
  for (const name of listDir(settingsDir)) {
    if (!name.endsWith(".json")) continue;
    const path = join(settingsDir, name);
    const m = mtimeMs(path);
    if (m !== null && opts.now - m > LAUNCH_SETTINGS_MAX_AGE_MS && drop(path)) result.sidecars.push(`launch-settings/${name}`);
  }

  const promptDir = join(ctx.stateDir, "prompts");
  for (const name of listDir(promptDir)) {
    const path = join(promptDir, name);
    const m = mtimeMs(path);
    if (m !== null && opts.now - m > PROMPT_MAX_AGE_MS && drop(path)) result.prompts.push(name);
  }

  for (const sub of ["sessions", "progress", "notes", "release-blocks", "by-session", "claims", "panes", "tracker-ids", "briefs", "boards", "grants", "launch-settings"]) {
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
