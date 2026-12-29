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
//   hold "<what>" [--wait [--timeout 90]]
//                             the session holds a shared environment. The name
//                             is the text before the first colon ("dev cloud:
//                             apply" holds "dev cloud"); while a live session of
//                             the same product or family holds that name, the hold is
//                             refused with exit 5. --wait retries every 5 s for
//                             --timeout seconds. A gone session's hold never
//                             refuses.
//   release "<what>"
//   done                      after the final report
//   title "<words>"           name this session's tab or window <ticket>-<words>; the
//                             session keeps the name others address it by. Not for a
//                             child, whose tab is its manager's
//   show [--table]            print the record (or its task table)
//   prune [--days 7]          delete records gone for that long (never one whose
//                             worktree is still on disk), aliases naming no
//                             record, old claims and temp files; each removal is
//                             a line in cleanup.log
//   cleanup [--dry-run] [--json] [--background]
//                             remove what ended sessions left behind: a clean,
//                             merged worktree, its branch and its record, then
//                             prune. Every action is a line in cleanup.log.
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
// The session is CLAUDE_CODE_SESSION_ID. Every verb but register, show, prune
// and cleanup works on the record this session owns. Run one call at a time, never
// in the background: calls that overlap wait for each other on the record's lock,
// and which goes first is chance.
//
// Before a write, the pane this session runs in now is compared with its record,
// and a pane that moved is written there first; a pane that cannot be found
// within 1 s, or that ORCHESTRATOR_MULTIPLEXER names in the outer multiplexer,
// changes nothing.
//
// Output: one JSON line { ok, key, sessionId, rev, record?, herdr } on stdout.
// `herdr` is "reported", "skipped" or "failed: <reason>": after every write the
// owning session publishes its record to the herdr sidebar when this run found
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
//      a table with no rows, a role change, a live session owning the record;
//      title: no ticket in the record, a child, a pane that is not known, the
//      outer multiplexer forced by ORCHESTRATOR_MULTIPLEXER, or a multiplexer
//      that did not rename)
//   2  no session id (CLAUDE_CODE_SESSION_ID unset)
//   3  this session owns no record (run the role skill, or register --role <role>),
//      or another live process holds the record under the same session id
//   4  the write failed; the message names the path. Also when another call kept
//      the record's lock for 5 s ("another call is writing this record"): nothing
//      was changed, run it again. cleanup (not --background): an item FAILED, so
//      something it set out to read or remove was not; the FAILED lines say what
//   5  hold only: a live session of the product or family holds that name. stderr names
//      the holder; the JSON line has ok: false and `held` { name, what, since,
//      by { key, name, role, sessionId } }

import { homedir } from "node:os";
import { dirname } from "node:path";
import {
  type BindResult,
  CLI_LOCK_WAIT_MS,
  DamagedFile,
  type HoldClaim,
  LockBusy,
  type StoreContext,
  type TakeHold,
  bindSession,
  claudeConfigDirOf,
  fillTicket,
  ownPid,
  ownedKey,
  productOf,
  prune,
  pruneNow,
  readIdentity,
  readRecord,
  recordedPlace,
  safeCwd,
  samePlace,
  takeHold,
  updateProgress,
  writableKey,
} from "./lib/record-store.ts";
import {
  type OrchestratorOp,
  type OrchestratorRecord,
  type OrchestratorTask,
  holdName,
  isRole,
  normaliseTicketId,
  parseDepSpec,
  parseTasksTable,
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
    const p = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "ignore" });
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

function writeFailed(err: unknown): never {
  if (err instanceof LockBusy) die(EXIT_WRITE_FAILED, "another call is writing this record; nothing was changed; run it again");
  if (err instanceof DamagedFile) die(EXIT_WRITE_FAILED, err.message);
  const message = err instanceof Error ? err.message : String(err);
  return die(EXIT_WRITE_FAILED, `the state write failed: ${message}`);
}

/**
 * The record this process may write, or exit 3 naming why: the session owns
 * no record, another live process holds it under the same session id, or this
 * process cannot tell whether the live holder is itself.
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
  return die(
    EXIT_NOT_OWNED,
    "this session owns no orchestration record: run its role skill (/orchestrator:triage, /orchestrator:manager or /orchestrator:child), " +
      `or run ${scriptCommand(dirname(import.meta.dir), "scripts/orch-state.ts")} register --role <role>`,
  );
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
  try {
    updateProgress(ctx, key, op, Date.now());
  } catch (err) {
    writeFailed(err);
  }
  const record = readRecord(ctx, key);
  if (op.op === "tasks" && record !== null) tableOut = renderTasksTable(record.tasks);
  emit(result(key, sessionId, record, false, publish(record, place)));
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
  const pruned = prune(ctx, { days, now });
  const log = appendCleanupLog(ctx);
  for (const item of pruneItems(pruned)) log(cleanupLine(now, item.action, item.kind, item.target, item.why));
  emit({ ok: true, pruned });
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

const VERBS = "register tasks dep block unblock hold release done title show prune cleanup";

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
