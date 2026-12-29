#!/usr/bin/env bun
// Records what an orchestrated session is doing, for the status band and the
// herdr sidebar: its role and ticket, its task table, what it waits on, whether
// it needs the user, what shared environment it holds, and whether it is done.
//
// Usage: orch-state.ts <verb> [flags]
//
//   register --role triage|manager|child [--name N] [--ticket ID] [--ticket-url URL]
//   tasks                     the markdown progress table on stdin (| # | Step | Who | State |)
//   dep add <kind>:<ref> [--note T]      kind: session, pr (full URL), release ("<artifact> <version>")
//   dep done <kind>:<ref>
//   dep drop <kind>:<ref>
//   block "<reason>"          the session needs the user
//   unblock
//   ask open "<question>"     a question for the user, on triage's board until it is
//                             answered: prints { id, tag }. End the question you show
//                             with the tag ("Which region? [a3]"), and its answer closes
//                             it. At most 500 characters. Manager or triage; a child
//                             asks its manager
//   ask close <id> --answer "<text>" [--session <key or name>]
//                             an answer typed in chat, or a question that was dropped.
//                             --session, for triage: a question of another session of
//                             its product, also of one that left only its notes. A name
//                             more than one session goes by closes nothing: give the key
//   ask list [--all]          the open questions of the product, or the closed ones too:
//                             { asks, unreadable }. An ask of another session has the tag
//                             [<session>/a3], which no answer closes by itself; close it
//                             with its key. unreadable names what could not be read:
//                             notes, a record file, the sessions folder
//   filed <job> <ticket> [--url U]
//                             triage: a ticket filed out of what a running job found.
//                             Prints { job, count }
//   release-block add "<text>" [--dir <repo>]
//                             what must be in place before the repo's next production
//                             release: prints { id, repo }. It stands until someone lifts
//                             it, whatever happens to this session. Manager or triage;
//                             --dir is any folder of the repo, by default this session's.
//                             When git does not say in 3 s which repo that is, exit 1
//   release-block lift <id> --why "<text>" [--dir <repo>]
//   release-block list [--dir <repo>]
//                             the open ones, then holds of the repo's sessions that say the
//                             same: { repo, blocks, holds, unreadable }, the last naming
//                             the sessions whose holds, or whose repo, could not be read
//   hold "<what>" [--wait [--timeout 90]]
//                             the session holds a shared environment. The name
//                             is the text before the first colon ("dev cloud:
//                             apply" holds "dev cloud"); while a live session of
//                             the same product or family holds that name, the hold is
//                             refused with exit 5. --wait retries every 5 s for
//                             --timeout seconds. A gone session's hold never
//                             refuses. "<repo> production release" is refused:
//                             that is a release block
//   release "<what>"
//   done                      after the final report
//   title "<words>"           name this session's tab or window <ticket>-<words>; the
//                             session keeps the name others address it by. Not for a
//                             child, whose tab is its manager's
//   show [--table]            print the record (or its task table)
//   prune [--days 7]          delete records gone for that long (never one whose
//                             worktree is still on disk, or whose notes hold an
//                             open question or cannot be read), aliases naming no
//                             record, old claims and temp files; each removal is
//                             a line in cleanup.log. Prints { pruned, kept }, the
//                             second with the key and why of each record, or of
//                             notes without one, that stay for an open question,
//                             and of what could not be looked at
//   cleanup [--dry-run] [--json] [--background]
//                             remove what ended sessions left behind: a clean,
//                             merged worktree, its branch and its record, then
//                             prune. A session with an open question is kept
//                             whole. Every action is a line in cleanup.log.
//                             --dry-run prints WOULD REMOVE / WOULD KEEP and
//                             writes nothing anywhere; a branch only a content
//                             merge could prove is WOULD CHECK, since that
//                             proof writes objects. --json prints the report as
//                             JSON (ok: false when an item FAILED);
//                             --background (started by the SessionStart hook)
//                             prints nothing, runs at most every 15 minutes,
//                             and always exits 0. A run that finds another
//                             cleanup holding the lock does nothing.
//
// The session is CLAUDE_CODE_SESSION_ID. Every verb but register, show, prune,
// cleanup and release-block list works on the record this session owns. Run one call at a time, never
// in the background: calls that overlap wait for each other on the record's lock,
// and which goes first is chance.
//
// Before a write of the progress, the pane this session runs in now is compared with its record,
// and a pane that moved is written there first; a pane that cannot be found
// within 1 s, or that ORCHESTRATOR_MULTIPLEXER names in the outer multiplexer,
// changes nothing.
//
// Output: one JSON line { ok, key, sessionId, rev, record?, herdr } on stdout.
// The ask, filed and release-block verbs print only what they name above.
// `herdr` is "reported", "skipped" or "failed: <reason>": after every write of the
// progress the owning session publishes its record to the herdr sidebar when this run found
// the session's own herdr pane, and a failed or skipped publish never changes
// the exit code.
// `tasks` and `show --table` print the table on stdout and the JSON on stderr;
// `tasks` prints the normalised table on every exit code.
//
// State: ORCHESTRATOR_STATE_DIR, else ~/.claude/orchestrator. Claude Code's
// session files: CLAUDE_CONFIG_DIR, else ~/.claude.
//
// Exit codes:
//   0  done
//   1  bad input (unknown verb or flag, bad kind, a pr ref that is not a full URL,
//      a table with no rows, a role change, a live session owning the record, a
//      verb this role does not have, an id that names nothing open or that another
//      call closed first, a repo git does not name;
//      title: no ticket in the record, a child, a pane that is not known, the
//      outer multiplexer forced by ORCHESTRATOR_MULTIPLEXER, or a multiplexer
//      that did not rename)
//   2  no session id (CLAUDE_CODE_SESSION_ID unset)
//   3  this session owns no record (run the role skill, or register --role <role>),
//      or another live process holds the record under the same session id. Also when
//      the sessions folder or the session's own record is there and cannot be read:
//      the message names the path, nothing was changed, and register refuses too
//   4  the write failed; the message names the path. Also when another call kept
//      the record's lock for 5 s ("another call is writing this record"): nothing
//      was changed, run it again. A damaged notes or release-blocks file is never
//      replaced: the message gives the command that sets it aside. `tasks` exits 4 too
//      when the table was stored and only its history was not. cleanup (not --background): an item FAILED, so
//      something it set out to read or remove was not; the FAILED lines say what
//   5  hold only: a live session of the product or family holds that name. stderr names
//      the holder; the JSON line has ok: false and `held` { name, what, since,
//      by { key, name, role, sessionId } }

import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import {
  type AskClosing,
  type BindResult,
  type BlockLifting,
  CLI_LOCK_WAIT_MS,
  DamagedFile,
  type HoldClaim,
  LockBusy,
  type SessionScan,
  type StoreContext,
  type TakeHold,
  UnreadableRecord,
  bindSession,
  claudeConfigDirOf,
  closeAsk,
  fillTicket,
  identityLive,
  liftReleaseBlock,
  listIdentities,
  maybeSessionLive,
  notesPath,
  ownPid,
  ownedKey,
  productOf,
  prune,
  pruneNow,
  readIdentity,
  readNotes,
  readProgressOrNull,
  readRecord,
  readReleaseBlocks,
  recordedPlace,
  repoKeyOf,
  safeCwd,
  samePlace,
  scanSessions,
  sessionName,
  takeHold,
  updateNotes,
  updateProgress,
  updateReleaseBlocks,
  unreadableRecord,
  updateTasks,
  writableKey,
} from "./lib/record-store.ts";
import {
  type OrchestratorAsk,
  type OrchestratorIdentity,
  type OrchestratorNotes,
  type OrchestratorOp,
  type OrchestratorRecord,
  type OrchestratorTask,
  NOTES_CAPS,
  type OrphanNotes,
  askTag,
  charCount,
  familyRootLookup,
  heldByCurrent,
  holdName,
  inScope,
  isFamilyKey,
  isReleaseHold,
  isRole,
  normaliseTicketId,
  openAskOf,
  orphansFor,
  parentLookup,
  parseDepSpec,
  parseTasksTable,
  releaseHoldText,
  renderTasksTable,
} from "./lib/state-core.ts";
import { parseTicketRef, repoFromRemoteUrl } from "./lib/ticket.ts";
import { appendCleanupLog, cleanupLockPath, pruneItems, runCleanup, systemDeps } from "./lib/cleanup.ts";
import { scriptCommand } from "./lib/command-form.ts";
import { cleanupLine } from "./lib/ended.ts";
import { type HerdrOutcome, publishRecord } from "./lib/herdr-publish.ts";
import { paneIO } from "./lib/mux/io.ts";
import { type CallerPlace, callerPlace, placeDeps } from "./lib/mux/place.ts";
import { followMove } from "./lib/place-record.ts";
import { stateDir } from "./lib/window.ts";

const EXIT_BAD_INPUT = 1;
const EXIT_NO_SESSION = 2;
const EXIT_NOT_OWNED = 3;
const EXIT_WRITE_FAILED = 4;
const EXIT_HELD = 5;

const HOLD_WAIT_DEFAULT_S = 90;
const HOLD_WAIT_POLL_MS = 5_000;
/** How long finding this session's pane may take beside a write. */
const PLACE_BUDGET_MS = 1_000;
/** How long one call of git may take. */
const GIT_TIMEOUT_MS = 3_000;
/** Longest tab or window name `title` gives, as the launcher's own. */
const MAX_TITLE = 48;

/** Same shape the launcher accepts for `--ticket`. */
const TICKET_RE = /^[A-Za-z0-9#][A-Za-z0-9/#._-]{0,79}$/;
const TICKET_URL_RE = /^https:\/\/[^\s'"\\]{1,400}$/;

class CliExit extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function die(code: number, message: string): never {
  throw new CliExit(code, message);
}

/** What `tasks` prints on stdout whatever the exit code, once stdin has been read. */
let tableOut: string | null = null;
/** Where the JSON line goes: stderr for `tasks` and `show --table`. */
let jsonToStderr = false;

function emit(value: Record<string, unknown>): void {
  const line = JSON.stringify(value);
  if (jsonToStderr) console.error(line);
  else console.log(line);
}

// --- arguments ----------------------------------------------------------------------

type Parsed = { positional: string[]; flags: Map<string, string>; booleans: Set<string> };

function parseFlags(argv: readonly string[], valueFlags: readonly string[], booleanFlags: readonly string[] = []): Parsed {
  const positional: string[] = [];
  const flags = new Map<string, string>();
  const booleans = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? "";
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const name = token.slice(2);
    if (valueFlags.includes(name)) {
      const value = argv[i + 1];
      if (value === undefined) die(EXIT_BAD_INPUT, `--${name} needs a value`);
      if (flags.has(name)) die(EXIT_BAD_INPUT, `--${name} given more than once`);
      flags.set(name, value);
      i++;
    } else if (booleanFlags.includes(name)) {
      booleans.add(name);
    } else {
      die(EXIT_BAD_INPUT, `unknown flag ${JSON.stringify(token)}`);
    }
  }
  return { positional, flags, booleans };
}

function exactPositional(parsed: Parsed, count: number, usage: string): string[] {
  if (parsed.positional.length !== count) die(EXIT_BAD_INPUT, `usage: ${usage}`);
  return parsed.positional;
}

// --- environment ----------------------------------------------------------------------

function storeContext(): StoreContext {
  const home = process.env.HOME || homedir();
  try {
    return { stateDir: stateDir(process.env, home), claudeConfigDir: claudeConfigDirOf(process.env, home) };
  } catch (err) {
    return die(EXIT_BAD_INPUT, err instanceof Error ? err.message : String(err));
  }
}

function sessionIdOrExit(): string {
  const id = process.env.CLAUDE_CODE_SESSION_ID?.trim();
  if (!id) die(EXIT_NO_SESSION, "CLAUDE_CODE_SESSION_ID is not set: run this from a Claude Code session");
  return id;
}

function gitOut(args: string[], cwd: string): string | null {
  try {
    const p = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "ignore", timeout: GIT_TIMEOUT_MS, killSignal: "SIGKILL" });
    return p.exitCode === 0 ? p.stdout.toString().trim() : null;
  } catch {
    return null;
  }
}

function originRepoOf(cwd: string): string | null {
  const url = gitOut(["remote", "get-url", "origin"], cwd);
  return url === null ? null : repoFromRemoteUrl(url);
}

function placeNow(): CallerPlace {
  return callerPlace(process.env, placeDeps(process.env, { home: process.env.HOME || homedir(), budgetMs: PLACE_BUDGET_MS }));
}

function warn(message: string): void {
  console.error(`orch-state: ${message}`);
}

/** Exit 3 when the session's record may be there unread: registering then would make a second one. */
function dieUnreadable(err: UnreadableRecord): never {
  die(EXIT_NOT_OWNED, `${err.message}. Do not register: tell the user which path it is, and run this again once it can be read`);
}

function writeFailed(err: unknown): never {
  if (err instanceof UnreadableRecord) dieUnreadable(err);
  if (err instanceof LockBusy) die(EXIT_WRITE_FAILED, "another call is writing this record; nothing was changed; run it again");
  if (err instanceof DamagedFile) die(EXIT_WRITE_FAILED, err.message);
  const message = err instanceof Error ? err.message : String(err);
  return die(EXIT_WRITE_FAILED, `the state write failed: ${message}`);
}

/**
 * The record this process may write, or exit 3 naming why: the session owns
 * no record, what says so could not be read, another live process holds it under
 * the same session id, or this process cannot tell whether the live holder is itself.
 */
function ownedOrExit(ctx: StoreContext, sessionId: string): string {
  const owned = writableKey(ctx, sessionId, ownPid(ctx.claudeConfigDir));
  if (owned.ok) return owned.key;
  if (owned.reason === "unknown-incarnation") {
    die(
      EXIT_NOT_OWNED,
      `record ${owned.key} of session ${sessionId} is held by a live Claude Code process${owned.pid !== null ? ` (pid ${owned.pid})` : ""}, ` +
        "and this command could not find the Claude Code process it runs under among its nearest parent processes, so it cannot tell " +
        "whether that holder is its own session; it writes nothing. Run it directly from the session's Bash tool, not from a nested script or another terminal",
    );
  }
  if (owned.reason === "live-owner") {
    die(
      EXIT_NOT_OWNED,
      `record ${owned.key} belongs to another live process of session ${sessionId}${owned.pid !== null ? ` (pid ${owned.pid})` : ""}; ` +
        "this process resumed the same session while that one runs, so it writes nothing to the record",
    );
  }
  noneOrExit(ctx, sessionId);
  return die(
    EXIT_NOT_OWNED,
    "this session owns no orchestration record: run its role skill (/orchestrator:triage, /orchestrator:manager or /orchestrator:child), " +
      `or run ${scriptCommand(dirname(import.meta.dir), "scripts/orch-state.ts")} register --role <role>`,
  );
}

/** Returns when a session that no record was found for has none; exit 3 when that could not be read. */
function noneOrExit(ctx: StoreContext, sessionId: string): void {
  const unread = unreadableRecord(ctx, sessionId, process.env.ORCHESTRATOR_CLAIM?.trim() || null);
  if (unread !== null) dieUnreadable(unread);
}

function result(key: string | null, sessionId: string, record: OrchestratorRecord | null, withRecord: boolean, herdr: HerdrOutcome = "skipped"): Record<string, unknown> {
  return {
    ok: true,
    key,
    sessionId,
    rev: record?.rev ?? 0,
    ...(withRecord ? { record } : {}),
    herdr,
  };
}

/**
 * Publishes a record this session owns, after a successful write. Only the
 * owner reaches this (register binds it; every other write verb checks
 * ownership first), so a nested session never publishes. Skipped unless the
 * record holds `place`, the one this run proved: a stored pane that was not
 * proven may be another session's by now.
 */
function publish(record: OrchestratorRecord | null, place: CallerPlace): HerdrOutcome {
  if (record === null) return "skipped";
  const proven = recordedPlace(place);
  return proven !== "keep" && samePlace(record, proven) ? publishRecord(record, process.env) : "skipped";
}

// --- verbs ------------------------------------------------------------------------------

function register(argv: readonly string[]): void {
  const parsed = parseFlags(argv, ["role", "name", "ticket", "ticket-url"]);
  exactPositional(parsed, 0, "register --role triage|manager|child [--name N] [--ticket ID] [--ticket-url URL]");
  const role = parsed.flags.get("role");
  if (role === undefined) die(EXIT_BAD_INPUT, "--role is required: triage, manager or child");
  if (!isRole(role)) die(EXIT_BAD_INPUT, `invalid role ${JSON.stringify(role)}; one of: triage manager child`);
  const sessionId = sessionIdOrExit();
  const ctx = storeContext();
  const home = process.env.HOME || homedir();
  const cwd = safeCwd(process.env, home);
  const now = Date.now();

  // A stray argument never fails the skill's line: an unusable ticket or URL is stored as null.
  const ticketArg = parsed.flags.get("ticket")?.trim() ?? "";
  const urlArg = parsed.flags.get("ticket-url")?.trim() ?? "";
  const isTicket = TICKET_RE.test(ticketArg) && parseTicketRef(/^[0-9]+$/.test(ticketArg) ? `#${ticketArg}` : ticketArg, null) !== null;
  const ticketId = isTicket ? normaliseTicketId(ticketArg, originRepoOf(cwd)) : null;
  if (ticketArg !== "" && ticketId === null) console.error(`orch-state: ignoring --ticket ${JSON.stringify(ticketArg)}: not a ticket id`);
  const ticket = ticketId === null ? null : { id: ticketId, url: TICKET_URL_RE.test(urlArg) ? urlArg : null };

  const place = placeNow();
  const to = recordedPlace(place);
  let bound: BindResult;
  try {
    bound = bindSession(ctx, {
      sessionId,
      claimId: process.env.ORCHESTRATOR_CLAIM?.trim() || null,
      cwd,
      herdr: to === "keep" ? to : to.herdr,
      mux: to === "keep" ? to : to.mux,
      now,
      self: ownPid(ctx.claudeConfigDir),
      allowClear: true,
      waitMs: CLI_LOCK_WAIT_MS,
      register: { role, name: parsed.flags.get("name") ?? null, ticket, product: () => productOf(cwd) },
    });
  } catch (err) {
    writeFailed(err);
  }
  if (!bound.ok) {
    if (bound.reason === "live-owner") {
      die(
        EXIT_BAD_INPUT,
        `record ${bound.key} belongs to the live session ${bound.sessionId}${bound.pid !== null ? ` (pid ${bound.pid})` : ""}; ` +
          (role === "triage" ? "one product has one triage" : "a session cannot take a live session's record"),
      );
    }
    if (bound.why === "record-exists") die(EXIT_BAD_INPUT, "this session's record is there but could not be taken: its file cannot be read, or another session kept changing it; nothing was changed");
    die(EXIT_BAD_INPUT, `invalid session id ${JSON.stringify(sessionId)}`);
  }
  if (bound.identity.role !== role) {
    die(EXIT_BAD_INPUT, `this session is already ${bound.identity.role}; a session's role does not change`);
  }
  if (ticket !== null && bound.identity.ticket === null) {
    try {
      fillTicket(ctx, bound.key, ticket, now, CLI_LOCK_WAIT_MS);
    } catch (err) {
      if (err instanceof LockBusy) die(EXIT_WRITE_FAILED, "the session is bound, but another call is writing this record, so its ticket was not set; run it again");
      writeFailed(err);
    }
  }
  const record = readRecord(ctx, bound.key);
  emit({ ...result(bound.key, sessionId, record, true, publish(record, place)), route: bound.route });
}

async function tasks(argv: readonly string[]): Promise<void> {
  jsonToStderr = true;
  const parsed = parseFlags(argv, []);
  exactPositional(parsed, 0, "tasks < table.md");
  const text = await Bun.stdin.text();
  const table: OrchestratorTask[] | null = parseTasksTable(text);
  if (table === null) die(EXIT_BAD_INPUT, "no progress table on stdin: a markdown table with the header | # | Step | Who | State | and at least one row");
  tableOut = renderTasksTable(table);
  writeOp({ op: "tasks", tasks: table });
}

/** Applies a progress operation to the record this session owns and reports it. */
function writeOp(op: OrchestratorOp): void {
  const sessionId = sessionIdOrExit();
  const ctx = storeContext();
  const key = ownedOrExit(ctx, sessionId);
  const place = placeNow();
  followMove(ctx, key, place, warn);
  let notesError: string | null = null;
  try {
    if (op.op === "tasks") ({ notesError } = updateTasks(ctx, key, op.tasks, Date.now(), CLI_LOCK_WAIT_MS));
    else updateProgress(ctx, key, op, Date.now());
  } catch (err) {
    writeFailed(err);
  }
  const record = readRecord(ctx, key);
  if (op.op === "tasks" && record !== null) tableOut = renderTasksTable(record.tasks);
  emit({ ...result(key, sessionId, record, false, publish(record, place)), ...(notesError === null ? {} : { notesError }) });
  if (notesError !== null) die(EXIT_WRITE_FAILED, `the table is stored, but the history missed this change: ${notesError}`);
}

function dep(argv: readonly string[]): void {
  const sub = argv[0];
  const parsed = parseFlags(argv.slice(1), sub === "add" ? ["note"] : []);
  const usage = "dep add <kind>:<ref> [--note T] | dep done <kind>:<ref> | dep drop <kind>:<ref>";
  if (sub !== "add" && sub !== "done" && sub !== "drop") die(EXIT_BAD_INPUT, `usage: ${usage}`);
  const [spec] = exactPositional(parsed, 1, usage);
  const dependency = parseDepSpec(spec ?? "");
  if (!dependency.ok) die(EXIT_BAD_INPUT, dependency.error);
  const { kind, ref } = dependency;
  if (sub === "add") writeOp({ op: "dep-add", kind, ref, note: parsed.flags.get("note") ?? null });
  else if (sub === "done") writeOp({ op: "dep-done", kind, ref });
  else writeOp({ op: "dep-drop", kind, ref });
}

function textVerb(verb: "block" | "release", argv: readonly string[]): void {
  const parsed = parseFlags(argv, []);
  const [text] = exactPositional(parsed, 1, `${verb} "<text>"`);
  const value = (text ?? "").trim();
  if (value === "") die(EXIT_BAD_INPUT, `${verb} needs a non-empty text`);
  if (verb === "block") writeOp({ op: "block", reason: value });
  else writeOp({ op: "release", what: value });
}

function isoSeconds(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function holderLabel(holder: HoldClaim): string {
  return holder.name ?? holder.key;
}

/**
 * Takes a hold on a shared environment for the record this session owns. The
 * hold's name is the text before its first colon; while a live session of the
 * same product or family holds that name, the hold is refused with exit 5 and the holder
 * is named. With --wait, the same attempt repeats every 5 s until it is granted
 * or --timeout seconds (default 90) have passed.
 */
async function holdVerb(argv: readonly string[]): Promise<void> {
  const parsed = parseFlags(argv, ["timeout"], ["wait"]);
  const usage = 'hold "<what>" [--wait [--timeout <seconds>]]';
  const [text] = exactPositional(parsed, 1, usage);
  const what = (text ?? "").trim();
  if (what === "") die(EXIT_BAD_INPUT, "hold needs a non-empty text");
  if (isReleaseHold(what)) {
    die(EXIT_BAD_INPUT, 'a hold ends with its session, so it cannot guard a production release; run release-block add "<what must be in place first>" [--dir <repo>]');
  }
  const wait = parsed.booleans.has("wait");
  const timeoutText = parsed.flags.get("timeout");
  if (timeoutText !== undefined && !wait) die(EXIT_BAD_INPUT, `--timeout needs --wait; usage: ${usage}`);
  const timeoutS = Number(timeoutText ?? HOLD_WAIT_DEFAULT_S);
  if (!/^\d+$/.test(timeoutText ?? String(HOLD_WAIT_DEFAULT_S)) || !Number.isSafeInteger(timeoutS)) {
    die(EXIT_BAD_INPUT, `invalid --timeout ${JSON.stringify(timeoutText)}: whole seconds`);
  }

  const sessionId = sessionIdOrExit();
  const ctx = storeContext();
  const key = ownedOrExit(ctx, sessionId);
  let place = placeNow();
  followMove(ctx, key, place, warn);
  const self = readIdentity(ctx, key);
  if (self === null) die(EXIT_NOT_OWNED, `record ${key} has no readable identity`);
  const name = holdName(what);
  const started = Date.now();

  for (let waited = false; ; waited = true) {
    let taken: TakeHold;
    try {
      taken = takeHold(ctx, self, what, Date.now);
    } catch (err) {
      writeFailed(err);
    }
    if (taken.ok) {
      for (const gone of taken.gone) console.error(`orch-state: note: ${JSON.stringify(name)} is also held by ${holderLabel(gone)}, which is gone`);
      if (waited) {
        // The pane may have moved during the wait.
        place = placeNow();
        followMove(ctx, key, place, warn);
      }
      const record = readRecord(ctx, key);
      emit(result(key, sessionId, record, false, publish(record, place)));
      return;
    }
    const remainingMs = started + timeoutS * 1000 - Date.now();
    if (wait && remainingMs > 0) {
      await Bun.sleep(Math.min(HOLD_WAIT_POLL_MS, remainingMs));
      continue;
    }
    const holder = taken.holder;
    const record = readRecord(ctx, key);
    emit({
      ...result(key, sessionId, record, false),
      ok: false,
      held: { name, what: holder.what, since: holder.since, by: { key: holder.key, name: holder.name, role: holder.role, sessionId: holder.sessionId } },
    });
    die(
      EXIT_HELD,
      `${JSON.stringify(name)} is held by ${holderLabel(holder)} (${holder.role}, record ${holder.key}, session ${holder.sessionId}) ` +
        `since ${isoSeconds(holder.since)}: ${JSON.stringify(holder.what)}. ` +
        (taken.withdrawn ? "That session took it first, so this hold was taken back. " : "Nothing was written. ") +
        "Ask that session by SendMessage, or run hold with --wait" +
        (wait ? `; waited ${timeoutS} s` : ""),
    );
  }
}

/** The record this session may write, and what it is known by. */
function owner(): { ctx: StoreContext; identity: OrchestratorIdentity } {
  const sessionId = sessionIdOrExit();
  const ctx = storeContext();
  const key = ownedOrExit(ctx, sessionId);
  const identity = readIdentity(ctx, key);
  if (identity === null) die(EXIT_NOT_OWNED, `record ${key} has no readable identity`);
  return { ctx, identity };
}

/** A flag's text, trimmed; exit 1 without one. */
function textFlag(parsed: Parsed, name: string, usage: string): string {
  const value = parsed.flags.get(name)?.trim() ?? "";
  if (value === "") die(EXIT_BAD_INPUT, `--${name} is required; usage: ${usage}`);
  return value;
}

/**
 * The sessions in the scope of `self` (its product or its family), itself
 * included, the ended ones of it that left only their notes, and what could not
 * be read. Notes that name no owner are triage's. With `closedToo`, notes with
 * only closed questions count as well.
 */
function inScopeOf(ctx: StoreContext, self: OrchestratorIdentity, closedToo = false): Omit<SessionScan, "identities"> & { sessions: OrchestratorIdentity[] } {
  const { identities, orphans, unreadable, unlisted } = scanSessions(ctx, closedToo);
  const rootOf = familyRootLookup(parentLookup(identities));
  const sessions = identities.filter((other) => inScope(self, other, rootOf));
  const keys = new Set(sessions.map((i) => i.key));
  const near = orphansFor(orphans, new Set([self.product]), keys).filter((o) => o.owner !== null || self.role === "triage");
  return { sessions, orphans: near, unreadable, unlisted };
}

/**
 * The session `key`, found by its own files, for when a folder cannot be listed:
 * one in the scope of `self`, or notes left without a record that are. Null for
 * any other. Notes that are there and cannot be read count: closing says why.
 */
function sessionByKey(ctx: StoreContext, self: OrchestratorIdentity, key: string): { key: string; name: string } | null {
  const rootOf = familyRootLookup((k) => readIdentity(ctx, k)?.parent);
  const near = (identity: OrchestratorIdentity | null): boolean => identity !== null && inScope(self, identity, rootOf);
  const identity = readIdentity(ctx, key);
  if (identity !== null) return near(identity) ? { key, name: sessionName(ctx, identity) } : null;
  const notes = readNotes(ctx, key);
  if (notes === null) return { key, name: key };
  const { owner, asks } = notes;
  const parents = new Set(owner?.parent && near(readIdentity(ctx, owner.parent)) ? [owner.parent] : []);
  if (asks.length === 0 || orphansFor([{ key, owner, asks, unreadable: false }], new Set([self.product]), parents).length === 0) return null;
  return { key, name: owner?.name ?? key };
}

/** What the user knew the ended session by whose notes are all that is left. */
function orphanName(orphan: OrphanNotes): string {
  return orphan.owner?.name ?? orphan.key;
}

const ASK_USAGE = 'ask open "<question>" | ask close <id> --answer "<text>" [--session <key or name>] | ask list [--all]';

function ask(argv: readonly string[]): void {
  const [sub, ...rest] = argv;
  if (sub === "open") return askOpen(rest);
  if (sub === "close") return askClose(rest);
  if (sub === "list") return askList(rest);
  die(EXIT_BAD_INPUT, `usage: ${ASK_USAGE}`);
}

function askOpen(argv: readonly string[]): void {
  const [question] = exactPositional(parseFlags(argv, []), 1, ASK_USAGE);
  const text = (question ?? "").trim();
  if (text === "") die(EXIT_BAD_INPUT, "ask open needs a non-empty question");
  const length = charCount(text);
  if (length > NOTES_CAPS.text) die(EXIT_BAD_INPUT, `the question has ${length} characters, and at most ${NOTES_CAPS.text} are kept: shorten it; nothing was stored`);
  const { ctx, identity } = owner();
  if (identity.role === "child") die(EXIT_BAD_INPUT, "a child has no questions for the user: ask your manager by SendMessage, and it asks the user");
  let notes: OrchestratorNotes;
  try {
    notes = updateNotes(ctx, identity.key, { op: "ask-open", text, where: sessionName(ctx, identity) }, Date.now(), CLI_LOCK_WAIT_MS);
  } catch (err) {
    writeFailed(err);
  }
  const stored = openAskOf(notes.asks, text);
  if (stored === undefined) die(EXIT_WRITE_FAILED, "the question was not stored");
  emit({ id: stored.id, tag: askTag([stored.id]) });
}

/**
 * The session whose question `ask close --session` closes. A key names one
 * session; anything else names every session that goes by it, whatever has
 * become of their questions, and closes nothing when that is more than one, or
 * when a folder that may hold another could not be listed.
 */
function sessionByRef(ctx: StoreContext, self: OrchestratorIdentity, ref: string): { key: string; name: string } {
  const { sessions, orphans, unreadable, unlisted } = inScopeOf(ctx, self, true);
  const all = [
    ...sessions.map((i) => ({ key: i.key, name: sessionName(ctx, i), refs: [i.name, i.ticket?.id] })),
    ...orphans.map((o) => ({ key: o.key, name: orphanName(o), refs: [] })),
  ];
  const exact = all.find((s) => s.key === ref);
  if (exact !== undefined) return exact;
  if (unlisted.length > 0) {
    const byKey = isFamilyKey(ref) ? sessionByKey(ctx, self, ref) : null;
    if (byKey !== null) return byKey;
    die(EXIT_BAD_INPUT, `which sessions go by ${JSON.stringify(ref)} is not known: ${unlisted.join(" and ")} could not be read; nothing was closed; give the session's key`);
  }
  const named = all.filter((s) => s.name === ref || s.refs.includes(ref));
  const [target] = named;
  if (target === undefined) {
    const missed = unreadable.length === 0 ? "" : `, but not everything could be read: ${unreadable.join(", ")}`;
    die(EXIT_BAD_INPUT, `no session of this product goes by ${JSON.stringify(ref)}; ask list names them${missed}`);
  }
  if (named.length > 1) die(EXIT_BAD_INPUT, `${JSON.stringify(ref)} names ${named.length} sessions; nothing was closed; give the key: ${named.map((s) => s.key).join(", ")}`);
  return target;
}

function askClose(argv: readonly string[]): void {
  const parsed = parseFlags(argv, ["answer", "session"]);
  const [idArg] = exactPositional(parsed, 1, ASK_USAGE);
  const tag = (idArg ?? "").replace(/^\[|\]$/g, "").trim();
  const id = tag.slice(tag.lastIndexOf("/") + 1);
  const answer = textFlag(parsed, "answer", ASK_USAGE);
  const ref = parsed.flags.get("session")?.trim();
  if (ref === undefined && id !== tag) die(EXIT_BAD_INPUT, `[${tag}] is a question of another session: ask close ${id} --answer "<text>" --session <its key in ask list>`);
  const { ctx, identity } = owner();
  if (ref !== undefined && identity.role !== "triage") die(EXIT_BAD_INPUT, "only triage closes the question of another session; leave --session out for your own");
  const target = ref === undefined ? { key: identity.key, name: sessionName(ctx, identity) } : sessionByRef(ctx, identity, ref);
  let closing: AskClosing;
  try {
    closing = closeAsk(ctx, target.key, { id, answer }, Date.now(), CLI_LOCK_WAIT_MS);
  } catch (err) {
    writeFailed(err);
  }
  if (closing.result === "unknown") die(EXIT_BAD_INPUT, `${target.name} has no question ${JSON.stringify(id)}; ask list names the open ones`);
  if (closing.result === "closed-before") {
    die(EXIT_BAD_INPUT, `question ${id} of ${target.name} was closed already, with the answer ${JSON.stringify(closing.ask.answer)}; yours was not stored`);
  }
  emit({ id, session: target.name, key: target.key, answer });
}

/**
 * The questions of every session in this one's scope, oldest first, those of
 * ended sessions with nothing left but their notes among them, and what could
 * not be read.
 */
function askList(argv: readonly string[]): void {
  const parsed = parseFlags(argv, [], ["all"]);
  exactPositional(parsed, 0, ASK_USAGE);
  const all = parsed.booleans.has("all");
  const sessionId = sessionIdOrExit();
  const ctx = storeContext();
  const own = ownedKey(ctx, sessionId) ?? ownedOrExit(ctx, sessionId);
  const self = readIdentity(ctx, own);
  if (self === null) die(EXIT_NOT_OWNED, `record ${own} has no readable identity`);
  const { sessions, orphans, unreadable } = inScopeOf(ctx, self);
  const entries = (asks: readonly OrchestratorAsk[], key: string, session: string, isEnded: () => boolean): Record<string, unknown>[] => {
    const shown = asks.filter((a) => all || a.closedAt === null);
    if (shown.length === 0) return [];
    const ended = isEnded();
    return shown.map((a) => ({
      id: a.id,
      tag: askTag([a.id], key === own ? null : session),
      session,
      key,
      text: a.text,
      where: a.where,
      since: a.since,
      ended,
      closedAt: a.closedAt,
      answer: a.answer,
    }));
  };
  const asks = sessions.flatMap((identity) => {
    const notes = readNotes(ctx, identity.key);
    const session = sessionName(ctx, identity);
    if (notes === null) unreadable.push(session);
    return entries(notes?.asks ?? [], identity.key, session, () => !identityLive(ctx, identity));
  });
  for (const orphan of orphans) {
    if (orphan.unreadable) unreadable.push(`the notes of an ended session: ${notesPath(ctx, orphan.key)}`);
    asks.push(...entries(orphan.asks, orphan.key, orphanName(orphan), () => true));
  }
  asks.sort((a, b) => (a.since as number) - (b.since as number));
  emit({ ok: true, asks, unreadable });
}

function filed(argv: readonly string[]): void {
  const usage = "filed <job> <ticket> [--url U]";
  const parsed = parseFlags(argv, ["url"]);
  const [jobArg, ticketArg] = exactPositional(parsed, 2, usage).map((text) => text.trim());
  if (!jobArg || !ticketArg) die(EXIT_BAD_INPUT, `usage: ${usage}`);
  if (!TICKET_RE.test(ticketArg)) die(EXIT_BAD_INPUT, `${JSON.stringify(ticketArg)} is not a ticket id`);
  const url = parsed.flags.get("url")?.trim() ?? null;
  if (url !== null && !TICKET_URL_RE.test(url)) die(EXIT_BAD_INPUT, `--url is the ticket's full https URL, got ${JSON.stringify(url)}`);
  const { ctx, identity } = owner();
  if (identity.role !== "triage") die(EXIT_BAD_INPUT, "only triage files tickets");
  const origin = originRepoOf(identity.cwd);
  const job = normaliseTicketId(jobArg, origin);
  let notes: OrchestratorNotes;
  try {
    notes = updateNotes(ctx, identity.key, { op: "filed", job, ticket: normaliseTicketId(ticketArg, origin), url }, Date.now(), CLI_LOCK_WAIT_MS);
  } catch (err) {
    writeFailed(err);
  }
  emit({ job, count: notes.filed.filter((f) => f.job === job).length });
}

const BLOCK_USAGE = 'release-block add "<text>" [--dir <repo>] | release-block lift <id> --why "<text>" [--dir <repo>] | release-block list [--dir <repo>]';

/**
 * The repo `--dir` is in; without the flag, the one `cwd` is in, the session's
 * folder. Exit 1 when git gives no answer: a block kept under a guess would be
 * missing from the list the release reads.
 */
function blockedRepo(parsed: Parsed, cwd: string): string {
  const dir = parsed.flags.get("dir");
  const here = safeCwd(process.env, process.env.HOME || homedir());
  const found = repoKeyOf(dir === undefined ? cwd : resolve(here, dir), GIT_TIMEOUT_MS);
  if (found.ok) return found.repo;
  return die(EXIT_BAD_INPUT, dir === undefined ? `${found.error}; name the repo with --dir <folder>` : `--dir ${JSON.stringify(dir)}: ${found.error}`);
}

function releaseBlock(argv: readonly string[]): void {
  const [sub, ...rest] = argv;
  if (sub === "add") return blockAdd(rest);
  if (sub === "lift") return blockLift(rest);
  if (sub === "list") return blockList(rest);
  die(EXIT_BAD_INPUT, `usage: ${BLOCK_USAGE}`);
}

/** The manager or triage that sets or lifts a release block; exit 1 for a child. */
function blockOwner(): { ctx: StoreContext; identity: OrchestratorIdentity } {
  const own = owner();
  if (own.identity.role === "child") die(EXIT_BAD_INPUT, "a child sets and lifts no release block: tell your manager by SendMessage");
  return own;
}

/** The triage at the root of this session's family, null when none is. Its key says so, also when its record is gone. */
function triageOf(ctx: StoreContext, identity: OrchestratorIdentity): string | null {
  const root = familyRootLookup(parentLookup(listIdentities(ctx)))(identity.key);
  return root.startsWith("t-") ? root : null;
}

function blockAdd(argv: readonly string[]): void {
  const parsed = parseFlags(argv, ["dir"]);
  const [textArg] = exactPositional(parsed, 1, BLOCK_USAGE);
  const text = (textArg ?? "").trim();
  if (text === "") die(EXIT_BAD_INPUT, "release-block add needs a non-empty text");
  const { ctx, identity } = blockOwner();
  const repo = blockedRepo(parsed, identity.cwd);
  try {
    const { blocks } = updateReleaseBlocks(ctx, repo, { op: "add", text, by: { key: identity.key, name: sessionName(ctx, identity), product: identity.product, triage: triageOf(ctx, identity) } }, Date.now(), CLI_LOCK_WAIT_MS);
    emit({ id: blocks.at(-1)?.id, repo });
  } catch (err) {
    writeFailed(err);
  }
}

function blockLift(argv: readonly string[]): void {
  const parsed = parseFlags(argv, ["why", "dir"]);
  const [idArg] = exactPositional(parsed, 1, BLOCK_USAGE);
  const id = (idArg ?? "").trim();
  const why = textFlag(parsed, "why", BLOCK_USAGE);
  const { ctx, identity } = blockOwner();
  const repo = blockedRepo(parsed, identity.cwd);
  const by = sessionName(ctx, identity);
  let lifting: BlockLifting;
  try {
    lifting = liftReleaseBlock(ctx, repo, { id, by, why }, Date.now(), CLI_LOCK_WAIT_MS);
  } catch (err) {
    writeFailed(err);
  }
  if (lifting.result === "unknown") die(EXIT_BAD_INPUT, `${repo} has no release block ${JSON.stringify(id)}; release-block list names the open ones`);
  if (lifting.result === "lifted-before") {
    const { lifted } = lifting.block;
    die(EXIT_BAD_INPUT, `release block ${id} of ${repo} was lifted already by ${lifted?.by}: ${JSON.stringify(lifted?.why)}; your reason was not stored`);
  }
  emit({ id, repo, lifted: { by, why } });
}

/**
 * The repo's open blocks, then the live holds of its sessions that say the same,
 * and what could not be read. A session is the repo's when its folder is in it; when
 * git does not say, its recorded product may, else the session is named as unread.
 * Needs no record: whoever releases the repo may ask.
 */
function blockList(argv: readonly string[]): void {
  const parsed = parseFlags(argv, ["dir"]);
  exactPositional(parsed, 0, BLOCK_USAGE);
  const ctx = storeContext();
  const key = ownedKey(ctx, process.env.CLAUDE_CODE_SESSION_ID?.trim() ?? "");
  const self = key === null ? null : readIdentity(ctx, key);
  const repo = blockedRepo(parsed, self?.cwd ?? safeCwd(process.env, process.env.HOME || homedir()));
  const { identities, unreadable } = scanSessions(ctx);
  const holds = identities
    .flatMap((identity) => {
      const progress = readProgressOrNull(ctx, identity.key);
      if (progress === null && maybeSessionLive(ctx, identity)) unreadable.push(`the holds of ${sessionName(ctx, identity)}`);
      const held = (progress?.holds ?? []).filter((h) => isReleaseHold(h.what) && heldByCurrent(identity, h));
      if (held.length === 0 || !identityLive(ctx, identity)) return [];
      const name = sessionName(ctx, identity);
      const worksIn = repoKeyOf(identity.cwd, GIT_TIMEOUT_MS);
      if (!worksIn.ok && identity.product !== repo) unreadable.push(`which repo ${name} works in`);
      if ((worksIn.ok ? worksIn.repo : identity.product) !== repo) return [];
      return held.map((h) => ({ since: h.since, text: releaseHoldText(h.what, name) }));
    })
    .sort((a, b) => a.since - b.since);
  try {
    const blocks = readReleaseBlocks(ctx, repo).blocks.filter((b) => b.lifted === null);
    emit({ ok: true, repo, blocks: blocks.map(({ id, text, by, since }) => ({ id, text, by, since })), holds: holds.map((h) => h.text), unreadable });
  } catch (err) {
    writeFailed(err);
  }
}

function bareVerb(verb: "unblock" | "done", argv: readonly string[]): void {
  exactPositional(parseFlags(argv, []), 0, verb);
  writeOp(verb === "done" ? { op: "done" } : { op: "unblock" });
}

/** `<slug>-<words>`: the words lower-cased, letters and digits only, the last ones dropped while the name is too long. Null when no word is left. */
function titleOf(slug: string, text: string): string | null {
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word !== "");
  if (words.length === 0) return null;
  while (words.length > 1 && [slug, ...words].join("-").length > MAX_TITLE) words.pop();
  return [slug, ...words].join("-");
}

/**
 * Names the tab or window of this session's own pane after its ticket and
 * `words`, so the name follows the work. Nothing in the record changes: other
 * sessions address this one by the name it was started with.
 */
function titleVerb(argv: readonly string[]): void {
  const [text] = exactPositional(parseFlags(argv, []), 1, 'title "<words>"');
  const sessionId = sessionIdOrExit();
  const ctx = storeContext();
  const key = ownedOrExit(ctx, sessionId);
  const place = placeNow();
  followMove(ctx, key, place, warn);
  const record = readRecord(ctx, key);
  if (record === null) die(EXIT_NOT_OWNED, `record ${key} has no readable identity`);
  if (record.role === "child") die(EXIT_BAD_INPUT, "a child runs in its manager's tab, which the manager names");
  if (record.ticket === null) die(EXIT_BAD_INPUT, "this session's record has no ticket to name the tab after");
  const slug = parseTicketRef(record.ticket.id, originRepoOf(record.cwd))?.slug ?? null;
  if (slug === null) die(EXIT_BAD_INPUT, `the record's ticket ${JSON.stringify(record.ticket.id)} is not a ticket reference`);
  const title = titleOf(slug, text ?? "");
  if (title === null) die(EXIT_BAD_INPUT, "title needs at least one word of letters or digits");
  if (!place.ok) die(EXIT_BAD_INPUT, `nothing was renamed: ${place.error}`);
  if (place.via === "variable") {
    die(EXIT_BAD_INPUT, `nothing was renamed: ORCHESTRATOR_MULTIPLEXER=${place.mux} forces a ${place.mux === "tmux" ? "window" : "tab"} that is not known to be this session's own`);
  }
  const renamed = paneIO(place.mux, { home: process.env.HOME || homedir() }).rename(place.pane, title);
  if (!renamed.ok) die(EXIT_BAD_INPUT, `nothing was renamed: ${renamed.error}`);
  emit({ ...result(key, sessionId, record, false), title, pane: place.pane });
}

function show(argv: readonly string[]): void {
  const parsed = parseFlags(argv, [], ["table"]);
  exactPositional(parsed, 0, "show [--table]");
  const asTable = parsed.booleans.has("table");
  if (asTable) jsonToStderr = true;
  const sessionId = sessionIdOrExit();
  const ctx = storeContext();
  const key = ownedKey(ctx, sessionId);
  if (key === null) noneOrExit(ctx, sessionId);
  const record = key === null ? null : readRecord(ctx, key);
  if (asTable && record !== null) process.stdout.write(renderTasksTable(record.tasks));
  emit(result(key, sessionId, record, true));
}

function pruneVerb(argv: readonly string[]): void {
  const parsed = parseFlags(argv, ["days"]);
  exactPositional(parsed, 0, "prune [--days 7]");
  const daysText = parsed.flags.get("days") ?? "7";
  const days = Number(daysText);
  if (!/^\d+(\.\d+)?$/.test(daysText) || !Number.isFinite(days)) die(EXIT_BAD_INPUT, `invalid --days ${JSON.stringify(daysText)}`);
  const ctx = storeContext();
  const now = pruneNow(process.env);
  const kept: { key: string; why: string }[] = [];
  const pruned = prune(ctx, { days, now, kept: ({ key }, why) => kept.push({ key, why }) });
  const log = appendCleanupLog(ctx);
  for (const item of pruneItems(pruned)) log(cleanupLine(now, item.action, item.kind, item.target, item.why));
  emit({ ok: true, pruned, kept });
}

/**
 * Removes what ended sessions left behind (see `lib/cleanup.ts`). --dry-run
 * prints what a real run would do and changes nothing. --background is what
 * the SessionStart hook starts: silent, spaced by the stamp, exit 0 always.
 */
function cleanupVerb(argv: readonly string[]): void {
  const parsed = parseFlags(argv, [], ["dry-run", "json", "background"]);
  exactPositional(parsed, 0, "cleanup [--dry-run] [--json] [--background]");
  const dryRun = parsed.booleans.has("dry-run");
  const background = parsed.booleans.has("background");
  if (dryRun && background) die(EXIT_BAD_INPUT, "--background never runs dry: use one of --dry-run and --background");

  if (background) {
    try {
      const home = process.env.HOME || homedir();
      const ctx: StoreContext = { stateDir: stateDir(process.env, home), claudeConfigDir: claudeConfigDirOf(process.env, home) };
      runCleanup(ctx, { dryRun: false, background: true }, systemDeps(ctx, process.env, () => pruneNow(process.env)));
    } catch {
      // Nothing to log to when the state dir itself is unusable; the hook never waits on this process.
    }
    return;
  }

  const ctx = storeContext();
  const report = runCleanup(ctx, { dryRun, background: false }, systemDeps(ctx, process.env, () => pruneNow(process.env)));
  if (report.status === "busy") console.error(`orch-state: another cleanup is running (it holds ${cleanupLockPath(ctx)}); nothing was done`);
  const failed = report.items.filter((item) => item.action === "FAILED").length;
  if (parsed.booleans.has("json")) {
    emit({ ok: failed === 0, status: report.status, dryRun: report.dryRun, items: report.items });
  } else {
    const dryAction = { REMOVED: "WOULD REMOVE", KEPT: "WOULD KEEP", CHECK: "WOULD CHECK", FAILED: "FAILED" } as const;
    for (const item of report.items) console.log(`${dryRun ? dryAction[item.action] : item.action} ${item.kind} ${item.target}: ${item.why}`);
  }
  if (failed > 0) die(EXIT_WRITE_FAILED, `${failed} cleanup ${failed === 1 ? "action" : "actions"} failed; see the FAILED ${failed === 1 ? "line" : "lines"}`);
}

// --- entry --------------------------------------------------------------------------------

const VERBS = "register tasks dep block unblock ask filed release-block hold release done title show prune cleanup";

async function main(argv: readonly string[]): Promise<void> {
  const [verb, ...rest] = argv;
  switch (verb) {
    case "register":
      return register(rest);
    case "tasks":
      return tasks(rest);
    case "dep":
      return dep(rest);
    case "block":
    case "release":
      return textVerb(verb, rest);
    case "ask":
      return ask(rest);
    case "filed":
      return filed(rest);
    case "release-block":
      return releaseBlock(rest);
    case "hold":
      return holdVerb(rest);
    case "unblock":
    case "done":
      return bareVerb(verb, rest);
    case "title":
      return titleVerb(rest);
    case "show":
      return show(rest);
    case "prune":
      return pruneVerb(rest);
    case "cleanup":
      return cleanupVerb(rest);
    default:
      die(EXIT_BAD_INPUT, verb === undefined ? `a verb is required; one of: ${VERBS}` : `unknown verb ${JSON.stringify(verb)}; one of: ${VERBS}`);
  }
}

let exitCode = 0;
try {
  await main(process.argv.slice(2));
} catch (err) {
  if (err instanceof CliExit) {
    console.error(`orch-state: ${err.message}`);
    exitCode = err.code;
  } else {
    console.error(`orch-state: ${err instanceof Error ? err.message : String(err)}`);
    exitCode = EXIT_BAD_INPUT;
  }
}
if (tableOut !== null) process.stdout.write(tableOut);
process.exit(exitCode);
