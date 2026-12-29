#!/usr/bin/env bun
// Runs a ticket manager's child sessions as panes beside the manager, in the
// multiplexer the manager runs in: a tmux pane of its window, or a herdr pane of
// its tab. Laid out as main-columns in both: the manager full height on the
// left, the children in columns of two.
//
// Usage: child-pane.ts <command> …
//
//   open --name <slug> --colour <c> [--dir <main checkout>] [--ticket <id>] [--ticket-url <url>]
//        [--model M] [--effort E] [--launch <cmd>] [--past-limit] [--no-wait]
//   wait --pane <p> [--until up|detected|idle|working|blocked|done | --pattern <text> …] [--timeout-ms N]
//   prompt --pane <p> --prompt-file <path|-> [--management-only]
//   send --pane <p> [--text <t> | --text-file <path|->] [--key <name>]
//   trust --pane <p>                     type a plain `claude`, to accept the trust dialog
//   retype --pane <p>                    type the child's launch line again
//   read --pane <p> [--lines N]          print the screen as text
//   list                                 the children, their agent states, the workflow each runs and its step in progress
//   close --pane <p> [--force]
//   layout                               bring children in another tab back, and re-apply the layout
//
// `open`, `close` and `layout` write the registry (<state dir>/panes/<manager
// key>.json) and do every read and write of it under a per-manager lock.
// `prompt` takes that lock only to note that the first prompt was sent, and the
// other commands write nothing there. `open` and `retype` also take the launcher's lock
// on the checkout, first and outside the manager lock, handed to a detached
// process until Claude Code is up. Only the live owner of a manager record may
// run this, inside tmux or herdr.
//
// This session's own pane is the one that runs it now (lib/mux/place.ts), not
// the one its variables name. When it moved, every command first writes the new
// place into this session's record.
//
// An entry counts while any live pane has the witness it had when it was opened
// (herdr's terminal id; tmux `<pane_id>:<pane_pid>`). A child whose pane id
// changed keeps its entry: `open`, `close` and `layout` write the new id into the
// registry and the child's record, the other commands use it without writing,
// and the old id on a command line means the moved child while the registry
// still lists it. The witness is read again right before every input, because
// both multiplexers address input by pane id alone and a server restart reuses
// ids.
//
// Under tmux, the agent in a pane is Claude Code in the foreground with a
// session file tied to the pane by process; until that file exists, the agent
// reads as `starting`, which no wait target but the pane itself reaches.
//
// The first prompt a child gets starts its workflow (/dev:dev, /dev:fix or
// /dev:debug), or the call says --management-only. It is given the sentence that
// names this manager as the one who answers questions, and /dev:dev its depth
// and automation when it names none. Later prompts are typed as they are.
//
// `prompt` types a prompt of up to 600 characters as it is. A longer one is
// written, once, to a file of its own, <state dir>/prompts/<child name>.<epoch
// ms>.brief.txt (named in the answer as "brief"), because Claude Code takes long
// typed input as a paste and runs no slash command from it. What is typed then
// is one line that names the file; for a first prompt, and for one that starts
// with "/", that line is the prompt's head, the text before its first " — ",
// with the brief's path. A later delivery never replaces a brief the child has
// not read yet.
//
// A prompt file under <state dir>/prompts is deleted once Enter was sent (exits
// 0 and 18), and kept after exit 8, which names it as "promptFile". `send --text` and
// `--text-file` refuse text over 600 characters, typing nothing and writing no
// brief: they are for keys and short answers.
//
// The occupant of a child pane is the child when the agent's session id is its
// record's current or a previous one, or when the pane's Claude Code process is
// the record's own (pid and start time), whatever id it reports.
//
// Output: one JSON document on stdout (plain text for a successful `read`); a
// failure is { "error": "<sentence>", … }. `open` says as "grants" whether the user
// has answered what sessions may do in the child's repo ("settled", or "unasked":
// `grants.ts question --dir <repo>` asks), and as "grantsNote" why the child starts
// without the grants of its repo, when it does.
//
// Exit codes:
//   0   done (for open and close, also when the layout was refused or failed with nothing stranded).
//       A layout with status "skipped" moved no pane: the window or tab holds a triage's board (reason
//       "board"), or a board's file could not be read, so that any pane may be one ("board-unreadable")
//   1   bad input, a multiplexer error, the registry could not be read or written, a shell never ready,
//       a claim expired, a registry of the other multiplexer, `wait --until done` under tmux,
//       prompt: a first prompt with no workflow and no --management-only; a first or a slash prompt over
//       600 characters with no "<command> — " head, or a head too long to type;
//       send: text over 600 characters ("nothing was typed").
//       A prompt error that says "nothing was typed" left the pane untouched; any other may follow typing
//   2   open: the checkout is off its default branch
//   3   open: the worktree exists, or a live child already has that name
//   4   wait, prompt: timeout; prompt: nothing was typed. wait: "stillWaiting": true and "waitedMs"; run it again to wait on. A
//       longer --timeout-ms than 110000 is cut to that. wait --until up: status "unbound" when Claude Code is up but has not
//       bound the claim, with "bind": { claimFile, claimAgeMs, record, attempt } and an error that
//       says the same: the session-record hook's reason from its attempt breadcrumb, or that the
//       hook has not run for the claim; after BIND_SUSPECT_MS without a breadcrumb the error names
//       the orchestrator plugin as the likely cause, and the wait may still be repeated
//   5   the pane is gone, or its witness changed; no further input was sent
//   6   a lock stayed busy for 120 s (status "checkout-busy" for the checkout's); nothing was created
//   7   wait --until up, prompt: the checkout is untrusted
//   8   prompt, and send of a text with --key enter to an agent that is neither starting nor blocked:
//       the input box did not hold the whole line and nothing beside it, so Enter was not sent. A
//       beginning of the line, at least 40 characters and alone in the box, is cleared, and no other
//       text. "inInput" false: the box is empty, and the same command may run once more; true: text is
//       left in it, somebody else's, this line behind it, or a part of this line; null: the box could
//       not be read. After true or null press no key and type nothing
//   9   not a manager, or not the record's live owner
//   10  this session runs in neither tmux nor herdr, its own pane is unknown, or a
//       forced ORCHESTRATOR_MULTIPLEXER names a pane not proven to be this session's own
//   11  not a child pane of this manager
//   12  open: 10 children are open and --past-limit was not given
//   13  the pane's state does not allow it; "status" says which (prompt's "unbound" carries the same
//       "bind" facts and error as wait's)
//   14  the layout left a pane outside the tab; layout.error names the command that puts it back
//   15  layout: refused for panes the orchestrator did not open
//   16  prompt: another delivery for that pane is running (outcome "duplicate"); nothing was typed
//   17  prompt: the delivery was stopped by --cancel-deliver (outcome "cancelled"); nothing was typed
//   18  prompt: Enter was sent, and neither the child's transcript nor its screen shows the prompt
//       (outcome "unconfirmed"), or the delivery was stopped at its time limit after it had begun to
//       type; never send it again, read the pane

import { mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type Multiplexer, resolveHerdrBin } from "../hooks/lib/mux-core.ts";
import { boardPanes } from "./lib/board-file.ts";
import { callerPath } from "./lib/caller-cwd.ts";
import { MAX_ENDED, type ChildMove, type ChildPaneCommand, type Occupant, type PaneEntry, type PanesFile, type UnboundClock, BIND_SUSPECT_MS, BRIEF_ATTEMPTS, INLINE_PROMPT_LIMIT, childRunDir, tickUnbound, briefPathFor, claimBriefPath, familyOf, inlinePrompt, occupantOf, parseChildPaneArgs, parsePanesFile, reconcile, serializePanesFile } from "./lib/child-pane-core.ts";
import { type HerdrRunner, failureDetail, herdrRunner } from "./lib/herdr-cli.ts";
import { type AgentSeen, type Family, type LayoutOutcome, type PaneIO, leftInInput, paneIO } from "./lib/mux/io.ts";
import { callerPlace, placeDeps } from "./lib/mux/place.ts";
import { waitForShell } from "./lib/mux/shell.ts";
import type { LivePanes } from "./lib/pane-layout.ts";
import { followMove } from "./lib/place-record.ts";
import { type ReadyState, type RestSample, deliveryPaths, holdForEnter, inputBoxUntyped, parseDeliveryState, readinessStep, stoppedStage } from "./lib/deliver-core.ts";
import {
  type StoreContext,
  aliasKey,
  claimPath,
  claudeConfigDirOf,
  freeLock,
  handLockTo,
  identityPath,
  incarnationLive,
  moveRecord,
  ownPid,
  panesLock,
  readClaimAttempt,
  readIdentity,
  readProgress,
  safeCwd,
  tryLock,
  updateJson,
  writableKey,
  writeAtomic,
} from "./lib/record-store.ts";
import { markTranscript, workflowSeen } from "./lib/transcript.ts";
import { lockPathFor, mainCheckoutFromCommonDir, screenShowsTrustError, stateDir } from "./lib/window.ts";
import { type Workflow, checkPrompt, laterBrief, withDefaults } from "./lib/workflow-prompt.ts";

const EXIT_ERROR = 1;
const EXIT_NAME_TAKEN = 3;
const EXIT_TIMEOUT = 4;
const EXIT_GONE = 5;
const EXIT_LOCK_BUSY = 6;
const EXIT_UNTRUSTED = 7;
const EXIT_NOT_SENT = 8;
const EXIT_NOT_MANAGER = 9;
const EXIT_NO_PANE = 10;
const EXIT_NOT_CHILD = 11;
const EXIT_OVER_LIMIT = 12;
const EXIT_STATE = 13;
const EXIT_STRANDED = 14;
const EXIT_REFUSED = 15;
const EXIT_DUPLICATE = 16;
const EXIT_CANCELLED = 17;
const EXIT_UNCONFIRMED = 18;

const CHILD_LIMIT = 10;
const LOCK_WAIT_MS = 120_000;
const LOCK_POLL_MS = 250;
const PRINT_LINE_TIMEOUT_MS = 60_000;
/** How long `retype` waits for the shell to be back after Claude Code was told to quit. */
const SHELL_BACK_MS = 15_000;
const SHELL_POLL_MS = 250;
const SHELL_SETTLE_MS = 1_500;
const BIND_WAIT_MS = 60_000;
const WORKING_WAIT_MS = 60_000;
const REST_POLL_MS = 500;
/**
 * Longer than the longest run of a delivery: at rest 30 s, the record 20 s, two
 * copies of 110 s each (rest, pane check, sends, screen), and 170 s from the
 * first Enter to the last look at the screen, with room for slow calls.
 */
const DELIVER_TIMEOUT_MS = 480_000;
const SEND_PAUSE_MS = 2_000;
const FAILURES_TO_GIVE_UP = 3;
const SCREEN_LINES = 200;
/** How long finding this session's pane may take. */
const PLACE_BUDGET_MS = 5_000;
/** How long a moved child's new place waits for the lock of its record. */
const MOVE_LOCK_WAIT_MS = 1_000;
/**
 * How long the note of a first prompt waits for the registry: longer than `open`
 * waits for a slow shell, and short enough that one full wait for the child
 * (60 s), the longest delivery and this note end within the 600 s of a Bash call.
 */
const PROMPTED_LOCK_WAIT_MS = 50_000;

const LAUNCHER = join(import.meta.dir, "ticket-window.ts");
const PLUGIN_ROOT = join(import.meta.dir, "..");

/** What a command answers with. `text` replaces the JSON on stdout. */
interface Outcome {
  view: Record<string, unknown>;
  code: number;
  text?: string;
}

/** A failure: its sentence and fields become the JSON document, its code the exit code. */
class CliExit extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly fields: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function warn(message: string): void {
  console.error(`child-pane: ${message}`);
}

// --- locks --------------------------------------------------------------------------------

const heldLocks = new Set<string>();

function releaseLock(path: string): void {
  freeLock(path);
  heldLocks.delete(path);
}

function readTextOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Takes a lock directory, waiting up to `waitMs`. False when it stayed busy. */
function takeLock(lock: string, name: string, waitMs: number): boolean {
  const deadline = Date.now() + waitMs;
  for (;;) {
    let taken: boolean;
    try {
      taken = tryLock(lock, name);
    } catch (err) {
      throw new CliExit(EXIT_ERROR, `cannot create the lock ${lock}: ${String(err)}`);
    }
    if (taken) {
      heldLocks.add(lock);
      return true;
    }
    if (Date.now() >= deadline) return false;
    Bun.sleepSync(LOCK_POLL_MS);
  }
}

// --- who is asking, and where -------------------------------------------------------------

interface Manager {
  ctx: StoreContext;
  home: string;
  key: string;
}

interface Session extends Manager {
  mux: Multiplexer;
  io: PaneIO;
  /** The same herdr `io` talks to; asked directly for what PaneIO has no word for. */
  herdr: HerdrRunner;
  /** This session's own pane. */
  main: string;
}

const NOT_MANAGER = "only a ticket's manager opens child panes; this session is";
const NO_MUX_LEAD = "children open beside this session only inside a multiplexer (tmux or herdr)";

function authorise(): Manager {
  const home = process.env.HOME || homedir();
  const ctx: StoreContext = { stateDir: stateDir(process.env, home), claudeConfigDir: claudeConfigDirOf(process.env, home) };
  const owned = writableKey(ctx, process.env.CLAUDE_CODE_SESSION_ID?.trim() ?? "", ownPid(ctx.claudeConfigDir));
  if (!owned.ok) {
    if (owned.reason === "not-owned") throw new CliExit(EXIT_NOT_MANAGER, `${NOT_MANAGER} not orchestrated`);
    if (owned.reason === "live-owner") throw new CliExit(EXIT_NOT_MANAGER, `${NOT_MANAGER} refused: a second live process on this session (pid ${owned.pid ?? "unknown"})`);
    throw new CliExit(EXIT_NOT_MANAGER, `${NOT_MANAGER} refused: this process cannot name its own Claude Code process`);
  }
  const role = readIdentity(ctx, owned.key)?.role ?? "not orchestrated";
  if (role !== "manager") throw new CliExit(EXIT_NOT_MANAGER, `${NOT_MANAGER} ${role}`);
  return { ctx, home, key: owned.key };
}

/** A path argument as the caller wrote it, made absolute. */
function pathArg(path: string): string {
  return callerPath(path, process.env, safeCwd(process.env, "/"), PLUGIN_ROOT);
}

/** Runs a spawned script in the caller's folder. PWD goes with it: that is where the script reads the folder from. */
function inCallerFolder(): { cwd: string; env: NodeJS.ProcessEnv } {
  const cwd = safeCwd(process.env, process.env.HOME || homedir());
  return { cwd, env: { ...process.env, PWD: cwd } };
}

/**
 * The session's multiplexer and its own pane, from where it runs now. A forced
 * multiplexer whose pane is not proven to be this session's own is refused: it
 * may be the outer of two, and its pane then hosts the inner one. A pane that moved
 * is written into this session's record here, before any lock is taken.
 */
function locate(m: Manager): Session {
  const place = callerPlace(process.env, placeDeps(process.env, { home: m.home, budgetMs: PLACE_BUDGET_MS }));
  if (!place.ok) throw new CliExit(EXIT_NO_PANE, `${NO_MUX_LEAD}; ${place.reason === "none" ? "this session is in neither" : place.error}`);
  if (place.via === "variable") {
    // A forced tmux also ends here when herdr could not be read, so whether herdr sits between is not known.
    const retry = place.mux === "tmux" ? ", or try again if herdr was not answering" : "";
    throw new CliExit(EXIT_NO_PANE, `ORCHESTRATOR_MULTIPLEXER=${place.mux} is set, but ${place.mux} pane ${place.pane} is not proven to be this session's own; unset ORCHESTRATOR_MULTIPLEXER${retry}`);
  }
  followMove(m.ctx, m.key, place, warn);
  const herdr = herdrRunner(resolveHerdrBin(process.env, m.home) ?? "herdr");
  return { ...m, mux: place.mux, io: paneIO(place.mux, { herdr, home: m.home }), herdr, main: place.pane };
}

function takeManagerLock(s: Session): void {
  const lock = join(s.ctx.stateDir, "locks", panesLock(s.key));
  if (!takeLock(lock, "child-pane", LOCK_WAIT_MS)) throw new CliExit(EXIT_LOCK_BUSY, `another child-pane call for this manager still holds ${lock} after 120 s`);
}

// --- the registry and the panes -----------------------------------------------------------

interface PaneState {
  live: LivePanes;
  file: PanesFile;
  children: PaneEntry[];
  gone: PaneEntry[];
  /** Panes that show a triage's board: neither children nor somebody else's. Null when a board's file could not be read, so that any pane may be one. */
  boards: ReadonlySet<string> | null;
  /** The children whose pane id is not the one the file on disk has. */
  moves: ChildMove[];
}

function panesPath(s: Session): string {
  return join(s.ctx.stateDir, "panes", `${s.key}.json`);
}

function readPaneState(s: Session): PaneState {
  const path = panesPath(s);
  let text: string | null;
  try {
    text = readTextOrNull(path);
  } catch (err) {
    throw new CliExit(EXIT_ERROR, `could not read ${path}: ${String(err)}`);
  }
  const parsed = parsePanesFile(text);
  if (text !== null && parsed === null) warn(`registry ${path} did not parse; starting a fresh one`);
  // Judged on the file as read, so children are never reconciled against the
  // other multiplexer's panes. With no children left there is nothing to lose,
  // and the file takes this session's multiplexer.
  if (parsed !== null && parsed.manager === s.key && parsed.mux !== s.mux && parsed.children.length > 0) {
    throw new CliExit(EXIT_ERROR, `the registry lists children opened under ${parsed.mux}, and this session now runs in ${s.mux}; close them from there`);
  }

  const listed = s.io.livePanes();
  if (!listed.ok) throw new CliExit(EXIT_ERROR, `${listed.error}; nothing was changed`);
  const mainWitness = listed.panes.get(s.main);
  if (mainWitness === undefined) throw new CliExit(EXIT_ERROR, `this session's ${s.mux} pane ${s.main} is not live`);
  const { file, live, gone, moves } = reconcile(parsed, listed.panes, s.key, s.main, mainWitness, Date.now(), s.mux);
  return { live: listed.panes, file, children: live, gone, moves, boards: boardsIn(s, listed.panes) };
}

function boardsIn(s: Session, live: LivePanes): PaneState["boards"] {
  try {
    return boardPanes(s.ctx, live);
  } catch (err) {
    warn(`it could not be read which panes hold a triage's board: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function writeRegistry(s: Session, file: PanesFile): void {
  try {
    writeAtomic(panesPath(s), serializePanesFile(file));
  } catch (err) {
    throw new CliExit(EXIT_ERROR, `could not write ${panesPath(s)}: ${String(err)}`);
  }
}

/**
 * Writes the pane each moved child is in now into the child's own record, with
 * the tab and workspace herdr gives for it. The caller holds the registry's
 * lock and has written the registry. A record that cannot be written is left to
 * the child's own next command.
 */
function recordMoves(s: Session, moves: readonly ChildMove[]): void {
  if (moves.length === 0) return;
  const deps = placeDeps(process.env, { home: s.home, budgetMs: PLACE_BUDGET_MS });
  for (const { key, to } of moves) {
    const identity = readIdentity(s.ctx, key);
    if (identity === null) continue;
    const row = deps.herdrPane(to);
    if (row === "absent" || "error" in row) {
      warn(`the new place of ${identity.name ?? key} is not in its record yet: ${row === "absent" ? `${to} is gone` : row.error}`);
      continue;
    }
    try {
      moveRecord(s.ctx, { key, to: { herdr: { pane: row.pane, tab: row.tab, workspace: row.workspace }, mux: identity.mux }, now: Date.now(), waitMs: MOVE_LOCK_WAIT_MS });
    } catch (err) {
      warn(`the new place of ${identity.name ?? key} is not in its record yet: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function requireChild(state: PaneState, named: string): PaneEntry {
  const live = state.children.find((child) => child.pane === named);
  const pane = live === undefined ? (state.moves.find((move) => move.from === named)?.to ?? named) : named;
  const entry = live ?? state.children.find((child) => child.pane === pane);
  if (entry !== undefined) return entry;
  const ended = state.file.ended.findLast((e) => e.pane === pane);
  if (ended !== undefined) throw new CliExit(EXIT_GONE, `${pane} is gone (${ended.name}, ${ended.how})`, { pane });
  throw new CliExit(EXIT_NOT_CHILD, `${pane} is not a child pane of this manager`, { pane });
}

function readChild(s: Session, pane: string): { state: PaneState; entry: PaneEntry } {
  const state = readPaneState(s);
  return { state, entry: requireChild(state, pane) };
}

/** The file's text, null when it does not exist, "" (which never parses) when it cannot be read. */
function readRecordFile(path: string): string | null {
  try {
    return readTextOrNull(path);
  } catch {
    return "";
  }
}

/** The window or tab holding the manager, without the panes in `ignore`, and with a note on slots that could not be read. */
function familyNow(s: Session, live: LivePanes, ignore: ReadonlySet<string> | null): Extract<Family, { ok: true }> {
  const fam = s.io.family(s.main, live, ignore ?? undefined);
  if (!fam.ok) throw new CliExit(EXIT_ERROR, fam.error);
  if (fam.slotsNote !== null) warn(fam.slotsNote);
  return fam;
}

function layOut(s: Session, members: readonly string[], slots: readonly string[], boards: PaneState["boards"]): LayoutOutcome {
  if (boards === null) {
    return { status: "skipped", order: [...members], slots: [...slots], foreign: [], restored: [], stranded: [], error: null, reason: "board-unreadable" };
  }
  const outcome = s.io.layout({ layout: "main-columns", main: s.main, members, slots, ignore: boards });
  if (outcome.status === "refused") {
    const where = s.mux === "tmux" ? "window" : "tab";
    warn(
      `layout left as it is: this ${where} holds panes the orchestrator did not open (${outcome.foreign.join(" ")}). ` +
        `Each child opened meanwhile takes half of the last family pane. Move them to another ${where} or close them, then run child-pane.ts layout.`,
    );
  }
  return outcome;
}

function relayout(s: Session, state: PaneState, children: readonly PaneEntry[]): LayoutOutcome {
  const fam = s.io.family(s.main, state.live, state.boards ?? undefined);
  if (!fam.ok) return { status: "failed", order: [], slots: [], foreign: [], restored: [], stranded: [], error: fam.error };
  if (fam.slotsNote !== null) warn(fam.slotsNote);
  const family = familyOf(fam.order, s.main, children, fam.slots);
  return layOut(s, family.members, family.slots, state.boards);
}

// --- what is in a pane --------------------------------------------------------------------

/** The pane's agent, or none. The pane being gone and an unusable answer both stop the command. */
function agentOrNone(s: Session, pane: string): Extract<AgentSeen, { kind: "agent" | "none" }> {
  const seen = s.io.agent(pane);
  if (seen.kind === "gone") throw new CliExit(EXIT_GONE, `${pane} is gone`, { pane });
  if (seen.kind === "failed") throw new CliExit(EXIT_ERROR, seen.why, { pane });
  return seen;
}

function occupantIn(s: Session, entry: PaneEntry, seen: AgentSeen): Occupant {
  if (seen.kind !== "agent") return "none";
  // An agent the multiplexer sees but cannot name has not bound this claim as far as anyone can tell.
  if (seen.session === null) return "unbound";
  const alias = aliasKey(s.ctx, seen.session);
  const record = readIdentity(s.ctx, entry.claim);
  // A session id the record does not name is still the child when the record's own live process runs in the pane.
  const sameProcess = (): boolean =>
    record !== null && record.pid !== null && record.procStart !== null && incarnationLive(record.pid, record.procStart) && s.io.hosts(entry.pane, record.pid) === true;
  return occupantOf(seen.session, record, alias !== null && alias !== entry.claim, sameProcess);
}

/** What the store shows about a claim that has not bound: the `bind` field of an unbound answer. */
interface BindFacts {
  claimFile: boolean;
  /** How old the claim file is; null when there is none. */
  claimAgeMs: number | null;
  record: boolean;
  /** The SessionStart hook's breadcrumb for this claim; null when the hook never left one. */
  attempt: { sessionId: string; result: string; reason: string; at: number } | null;
}

function bindFacts(s: Session, entry: PaneEntry): BindFacts {
  let claimAgeMs: number | null = null;
  try {
    claimAgeMs = Math.max(0, Date.now() - statSync(claimPath(s.ctx, entry.claim)).mtimeMs);
  } catch {
    // No claim file: claimAgeMs stays null.
  }
  let record = false;
  try {
    record = statSync(identityPath(s.ctx, entry.claim)).isFile();
  } catch {
    // No record.
  }
  return { claimFile: claimAgeMs !== null, claimAgeMs, record, attempt: readClaimAttempt(s.ctx, entry.claim) };
}

/**
 * Why the agent in the pane has not bound this child's claim, and what the
 * store shows about it. The child's SessionStart hook binds it and leaves a
 * breadcrumb of each attempt, and that hook runs only where Claude Code loads
 * the orchestrator plugin. A breadcrumb gives the hook's own reason. Without
 * one the plugin is named, as a hint only, once the unbound clock has run for
 * BIND_SUSPECT_MS: anything less is a slow start as far as anyone can tell, and
 * even then the child may still bind.
 */
function notBound(s: Session, entry: PaneEntry, unboundForMs: number): { message: string; bind: BindFacts } {
  const bind = bindFacts(s, entry);
  const lead = `the agent in ${entry.pane} has not bound this child's claim`;
  const claim = bind.claimAgeMs === null ? "the claim file is missing" : `the claim file is ${Math.round(bind.claimAgeMs / 1_000)} s old`;
  const facts = `${claim}, and ${bind.record ? "a record exists for it" : "no record exists for it"}`;
  if (bind.attempt !== null) {
    const how = bind.attempt.result === "bound" ? `bound it (${bind.attempt.reason})` : `did not bind it: ${bind.attempt.reason}`;
    return { message: `${lead}; ${facts}; the session-record hook ran for session ${bind.attempt.sessionId} and ${how}`, bind };
  }
  if (unboundForMs < BIND_SUSPECT_MS) return { message: `${lead}; ${facts}; the session-record hook has not run for this claim yet`, bind };
  const runDir = childRunDir(entry);
  const where = runDir === null ? `the directory the launch command starts it in (the checkout is ${entry.dir})` : runDir;
  return {
    message:
      `${lead} after ${Math.round(unboundForMs / 1_000)} s up; ${facts}; the session-record hook never ran for this claim ` +
      `(is the orchestrator plugin loaded in ${where}?). It may still bind; if it never does, the likely cause is that Claude Code there ` +
      `does not load the orchestrator plugin, whose SessionStart hook binds the claim: \`claude plugin list\` in ${where} shows whether it is installed there`,
    bind,
  };
}

/** How long the unbound clock has run at `now`; 0 when it is stopped. */
function unboundFor(clock: UnboundClock | null, now: number): number {
  return clock === null ? 0 : now - clock.since;
}

/** One look at the pane, as the unbound clock reads it. */
function bindLook(seen: AgentSeen, occupant: Occupant | null): { session: string | null; status: string; occupant: Occupant | null } {
  return seen.kind === "agent" ? { session: seen.session, status: seen.status ?? "unknown", occupant } : { session: null, status: seen.kind, occupant: null };
}

function stateRefusal(pane: string, status: string, message: string): CliExit {
  return new CliExit(EXIT_STATE, message, { pane, status });
}

function otherAgent(pane: string): CliExit {
  return stateRefusal(pane, "other-agent", `${pane} now runs another agent, not this child`);
}

/** Whether the shell is in the foreground, allowing for a prompt hook that a layout's resize set off a moment ago. */
function shellSettles(s: Session, pane: string): boolean {
  const deadline = Date.now() + SHELL_SETTLE_MS;
  while (s.io.shellForeground(pane) !== true) {
    if (Date.now() >= deadline) return false;
    Bun.sleepSync(SHELL_POLL_MS);
  }
  return true;
}

function witnessLost(pane: string): CliExit {
  return new CliExit(EXIT_GONE, `${pane} closed or now holds another process; nothing more was sent`, { pane });
}

/** Before an input or a close: the pane is still the one opened and, with `needAgent`, an agent still runs in it. */
function requireWitness(s: Session, entry: PaneEntry, needAgent: boolean): void {
  const check = s.io.checkInput(entry.pane, entry.terminal, { needAgent });
  if (check.ok) return;
  if (check.reason === "no-agent") throw stateRefusal(entry.pane, "not-up", `no agent runs in ${entry.pane} any more; nothing more was sent`);
  // No usable answer is not a closed pane: the child may still be there.
  if (check.reason === "failed") throw new CliExit(EXIT_ERROR, `${check.detail}; nothing more was sent`, { pane: entry.pane });
  throw witnessLost(entry.pane);
}

/** Before a wait reports success. Nothing is typed next, so a multiplexer that gave no answer is a failure here, not a lost pane. */
function confirmWitness(s: Session, entry: PaneEntry): void {
  const check = s.io.checkInput(entry.pane, entry.terminal, { needAgent: false });
  if (check.ok) return;
  if (check.reason === "failed") throw new CliExit(EXIT_ERROR, check.detail, { pane: entry.pane });
  throw witnessLost(entry.pane);
}

/**
 * The launcher's stage 2 argv for `entry`, typing `prompt` (none: only wait
 * until Claude Code is up). `lock` is set only at start-up; a prompt comes after
 * it, so it does not wait for the colour acknowledgement.
 */
function deliverArgv(s: Session, entry: PaneEntry, prompt: string, lock?: string): string[] {
  return [
    process.execPath,
    "--env-file=/dev/null",
    "--config=/dev/null",
    LAUNCHER,
    "--deliver-to",
    entry.pane,
    "--mux",
    s.mux,
    "--prompt",
    prompt,
    ...(lock === undefined ? [] : ["--lock", lock]),
    "--claim",
    entry.claim,
    "--trust-after",
    entry.claim,
    "--expect-witness",
    entry.terminal,
    ...(prompt === "" ? [] : ["--past-start"]),
  ];
}

/** Hands the checkout lock to a detached process that holds it until Claude Code is up in the pane. */
function handOverCheckoutLock(s: Session, lock: string, entry: PaneEntry): void {
  const holder = Bun.spawn(deliverArgv(s, entry, "", lock), { ...inCallerFolder(), stdio: ["ignore", "ignore", "ignore"], detached: true });
  holder.unref();
  handLockTo(lock, holder.pid, entry.name);
  heldLocks.delete(lock);
}

/** Types the entry's stored launch line. */
function runStoredLine(s: Session, entry: PaneEntry): { ok: boolean; why: string } {
  const typed = s.io.runLine(entry.pane, entry.line);
  return typed.ok ? { ok: true, why: "" } : { ok: false, why: typed.error };
}

// --- open ---------------------------------------------------------------------------------

function mainCheckoutOf(dirArg: string | undefined): string {
  const base = pathArg(dirArg ?? ".");
  let stdout: string;
  try {
    const p = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: base, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    if (p.exitCode !== 0) throw new CliExit(EXIT_ERROR, `${base} is not inside a git repository: ${p.stderr.toString().trim()}`);
    stdout = p.stdout.toString();
  } catch (err) {
    if (err instanceof CliExit) throw err;
    throw new CliExit(EXIT_ERROR, `could not read the repository of ${base}: ${String(err)}`);
  }
  const checkout = mainCheckoutFromCommonDir(stdout);
  if (checkout === null) throw new CliExit(EXIT_ERROR, `${base} has no main checkout (git common dir: ${stdout.trim()})`);
  return checkout;
}

interface PrintedLine {
  dir: string;
  branch: string;
  claim: string;
  line: string;
  /** Whether the user has answered every offer of the child's repo (grants.ts). */
  grants: "settled" | "unasked";
  /** Why the child starts without the grants of its repo, when it does. */
  grantsNote?: string;
}

function printLine(cmd: Extract<ChildPaneCommand, { cmd: "open" }>): PrintedLine {
  const flag = (name: string, value: string | undefined): string[] => (value === undefined ? [] : [name, value]);
  const argv = [
    "--print-line",
    "--name",
    cmd.name,
    "--colour",
    cmd.colour,
    ...flag("--dir", cmd.dir === undefined ? undefined : pathArg(cmd.dir)),
    ...flag("--ticket", cmd.ticket),
    ...flag("--ticket-url", cmd.ticketUrl),
    ...flag("--model", cmd.model),
    ...flag("--effort", cmd.effort),
    ...flag("--launch", cmd.launch),
  ];
  const p = Bun.spawnSync([process.execPath, "--env-file=/dev/null", "--config=/dev/null", LAUNCHER, ...argv], { ...inCallerFolder(), stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: PRINT_LINE_TIMEOUT_MS });
  if (p.exitedDueToTimeout === true) throw new CliExit(EXIT_ERROR, `ticket-window.ts --print-line did not answer within ${PRINT_LINE_TIMEOUT_MS} ms`);
  if (p.exitCode !== 0) throw new CliExit(p.exitCode ?? EXIT_ERROR, p.stderr.toString().trim().replace(/^ticket-window: /, ""));
  let printed: Partial<PrintedLine> | null = null;
  try {
    printed = JSON.parse(p.stdout.toString()) as Partial<PrintedLine>;
  } catch {
    // Reported just below, with the output that could not be read.
  }
  const { dir, branch, claim, line, grants, grantsNote } = printed ?? {};
  if (typeof dir !== "string" || typeof branch !== "string" || typeof claim !== "string" || typeof line !== "string" || (grants !== "settled" && grants !== "unasked")) {
    throw new CliExit(EXIT_ERROR, `ticket-window.ts --print-line gave no usable answer: ${p.stdout.toString().trim()}`);
  }
  return { dir, branch, claim, line, grants, ...(typeof grantsNote === "string" ? { grantsNote } : {}) };
}

function open(s: Session, cmd: Extract<ChildPaneCommand, { cmd: "open" }>): Outcome {
  // Taken first and outside the manager lock, so waiting for a slow start in
  // one checkout never blocks close or layout.
  const checkoutLock = lockPathFor(s.ctx.stateDir, mainCheckoutOf(cmd.dir));
  if (!takeLock(checkoutLock, cmd.name, cmd.noWait ? 0 : LOCK_WAIT_MS)) {
    throw new CliExit(EXIT_LOCK_BUSY, "another start in this checkout is still running; nothing was created", { status: "checkout-busy" });
  }
  takeManagerLock(s);
  const state = readPaneState(s);
  if (state.children.length >= CHILD_LIMIT && !cmd.pastLimit) {
    throw new CliExit(EXIT_OVER_LIMIT, `${state.children.length} children are open, and the limit is ${CHILD_LIMIT}; --past-limit opens one more`);
  }
  const twin = state.children.find((child) => child.name === cmd.name);
  if (twin !== undefined) throw new CliExit(EXIT_NAME_TAKEN, `a child named ${cmd.name} is already open in ${twin.pane}`, { pane: twin.pane });

  const printed = printLine(cmd);
  const fam = familyNow(s, state.live, state.boards);
  const family = familyOf(fam.order, s.main, state.children, fam.slots);

  // Split from the last family pane, so the order of starts stays the pane order.
  const split = s.io.split(family.lastFamilyPane, { dir: printed.dir, side: "right", share: 0.5 });
  if (!split.ok) throw new CliExit(EXIT_ERROR, split.error);
  const { pane, witness } = split;

  const entry: PaneEntry = { pane, terminal: witness, name: cmd.name, claim: printed.claim, dir: printed.dir, line: printed.line, openedAt: Date.now(), promptedAt: null };
  const children = [...state.children, entry];
  try {
    writeRegistry(s, { ...state.file, children });
  } catch (err) {
    s.io.close(pane);
    throw err;
  }
  recordMoves(s, state.moves);
  const layout = layOut(s, [...family.members, pane], family.slots, state.boards);

  let code = 0;
  let error: string | null = null;
  // A closed or replaced pane is GONE; a multiplexer that gave no usable answer is an error, since the pane may still be there.
  const lost = (): { code: number; error: string } | null => {
    const check = s.io.checkInput(pane, witness, { needAgent: false });
    if (check.ok) return null;
    if (check.reason === "failed") return { code: EXIT_ERROR, error: `${check.detail}; nothing was typed` };
    return { code: EXIT_GONE, error: `${pane} closed or now holds another process; nothing was typed` };
  };
  const shellReady = waitForShell(s.io, pane);
  const lostNow = lost();
  if (lostNow !== null) {
    code = lostNow.code;
    error = lostNow.error;
  } else if (!shellReady) {
    code = EXIT_ERROR;
    error = `${pane}'s shell never became ready; nothing was typed`;
  } else {
    const typed = runStoredLine(s, entry);
    if (!typed.ok) {
      code = EXIT_ERROR;
      error = typed.why;
    }
  }
  const typed = code === 0;
  if (typed) handOverCheckoutLock(s, checkoutLock, entry);

  const promptDir = join(s.ctx.stateDir, "prompts");
  mkdirSync(promptDir, { recursive: true });
  if (typed && layout.stranded.length > 0) code = EXIT_STRANDED;
  return {
    code,
    view: {
      ...(error !== null ? { error } : {}),
      multiplexer: s.mux,
      pane,
      tab: fam.tab,
      main: s.main,
      name: cmd.name,
      colour: cmd.colour,
      dir: printed.dir,
      branch: printed.branch,
      claim: printed.claim,
      grants: printed.grants,
      ...(printed.grantsNote !== undefined ? { grantsNote: printed.grantsNote } : {}),
      typed,
      children: children.length,
      promptDir,
      layout,
    },
  };
}

// --- wait ---------------------------------------------------------------------------------

function timedOut(pane: string, label: Record<string, unknown>, started: number): Outcome {
  return { code: EXIT_TIMEOUT, view: { error: `${pane} did not get there in time`, pane, ...label, reached: false, stillWaiting: true, status: null, waitedMs: Date.now() - started } };
}

function waitForAgent(s: Session, entry: PaneEntry, until: "up" | "detected", timeoutMs: number): Outcome {
  const { pane } = entry;
  const started = Date.now();
  const deadline = started + timeoutMs;
  let failures = 0;
  // Whether the last look found an agent past `starting` that has not bound, and the clock the hint reads.
  let upUnbound = false;
  let clock: UnboundClock | null = null;
  for (;;) {
    const seen = s.io.agent(pane);
    const occupant = seen.kind === "agent" ? occupantIn(s, entry, seen) : null;
    // The agent is named seconds before the child's SessionStart hook binds the claim,
    // so `up` also needs the occupant to be this child. `detected` needs only the agent,
    // and never one still starting: under tmux that is a Claude Code with no session yet.
    if (seen.kind === "agent" && seen.status !== "starting" && (until === "detected" || occupant === "child")) {
      confirmWitness(s, entry);
      return { code: 0, view: { pane, until, reached: true, status: seen.status, waitedMs: Date.now() - started } };
    }
    if (seen.kind === "gone") throw new CliExit(EXIT_GONE, `${pane} is gone`, { pane });
    upUnbound = seen.kind === "agent" && seen.status !== "starting" && occupant === "unbound";
    clock = tickUnbound(clock, bindLook(seen, occupant), Date.now());
    if (seen.kind === "agent") {
      // A record bound to another session, or a session the store knows under another key,
      // never becomes this child; only an unbound agent is still starting.
      if (occupant === "other-agent") throw otherAgent(pane);
      failures = 0;
    } else if (seen.kind === "failed") {
      failures++;
      if (failures >= FAILURES_TO_GIVE_UP) throw new CliExit(EXIT_ERROR, seen.why, { pane });
    } else {
      failures = 0;
      // The claim id is in the typed line, so a refusal above the latest launch does not count.
      const screen = until === "up" ? s.io.read(pane, { lines: SCREEN_LINES, source: "recent" }) : null;
      if (screen?.ok === true && screenShowsTrustError(screen.text, entry.claim)) {
        throw new CliExit(EXIT_UNTRUSTED, "Workspace trust not yet accepted", { pane });
      }
    }
    if (Date.now() >= deadline) {
      const out = timedOut(pane, { until }, started);
      // Still a timeout: a slow child may yet bind, so nothing here stops it.
      if (until === "up" && upUnbound) {
        const unboundMs = unboundFor(clock, Date.now());
        const why = notBound(s, entry, unboundMs);
        out.view = { ...out.view, error: why.message, status: "unbound", unboundMs, bind: why.bind };
      }
      return out;
    }
    Bun.sleepSync(1_000);
  }
}

function wait(s: Session, cmd: Extract<ChildPaneCommand, { cmd: "wait" }>): Outcome {
  const { entry } = readChild(s, cmd.pane);
  const { pane } = entry;
  const { timeoutMs, patterns, until } = cmd;
  if (until === "up" || until === "detected") return waitForAgent(s, entry, until, timeoutMs);
  if (until === "done" && s.mux === "tmux") {
    throw new CliExit(EXIT_ERROR, "done is herdr's state for a turn finished while unfocused; under tmux wait --until idle", { pane });
  }

  const started = Date.now();
  const label: Record<string, unknown> = patterns !== undefined ? { pattern: patterns } : { until };
  const reached = patterns !== undefined ? s.io.waitOutput(pane, patterns, timeoutMs) : s.io.agentWait(pane, [until ?? "idle"], timeoutMs);
  if (reached === "matched" || reached === "reached") {
    confirmWitness(s, entry);
    return { code: 0, view: { pane, ...label, reached: true, status: until ?? null, waitedMs: Date.now() - started } };
  }
  if (reached === "gone") throw new CliExit(EXIT_GONE, `${pane} is gone`, { pane });
  if (reached === "no-agent") throw stateRefusal(pane, "not-up", `no agent runs in ${pane}`);
  if (reached === "timeout") return timedOut(pane, label, started);
  throw new CliExit(EXIT_ERROR, `${s.mux} gave no usable answer while waiting on ${pane}`, { pane });
}

// --- prompt -------------------------------------------------------------------------------

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function readStdin(): string {
  try {
    return readFileSync(0, "utf8");
  } catch (err) {
    throw new CliExit(EXIT_ERROR, `could not read standard input: ${String(err)}`);
  }
}

function readTextFile(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    throw new CliExit(EXIT_ERROR, `could not read ${path}: ${String(err)}`);
  }
}

function insideWorkTree(dir: string): boolean {
  try {
    return Bun.spawnSync(["git", "-C", dir, "rev-parse", "--is-inside-work-tree"], { stdin: "ignore", stdout: "pipe", stderr: "ignore" }).stdout.toString().trim() === "true";
  } catch {
    return false;
  }
}

/** The prompt's text, and the file to delete once it is delivered (only one under the prompts directory). */
function readPrompt(s: Session, source: string): { text: string; owned: string | null } {
  let raw: string;
  let owned: string | null = null;
  if (source === "-") {
    raw = readStdin();
  } else {
    const path = pathArg(source);
    const prompts = canonical(join(s.ctx.stateDir, "prompts"));
    const underPrompts = `${canonical(dirname(path))}/`.startsWith(`${prompts}/`);
    if (!underPrompts && insideWorkTree(dirname(path))) {
      throw new CliExit(EXIT_ERROR, `a prompt file inside a checkout can be committed by mistake; write it to the session scratchpad or to ${join(s.ctx.stateDir, "prompts")}/`);
    }
    raw = readTextFile(path);
    if (underPrompts) owned = path;
  }
  const text = raw.replace(/[\r\n]+$/, "");
  if (text === "") throw new CliExit(EXIT_ERROR, "the prompt is empty");
  if (/[\r\n]/.test(text)) throw new CliExit(EXIT_ERROR, "the prompt must be one line");
  return { text, owned };
}

/** Waits for the child in the pane to be bound and at rest, or refuses. */
function awaitRest(s: Session, entry: PaneEntry): void {
  const { pane } = entry;
  const bindBy = Date.now() + BIND_WAIT_MS;
  let clock: UnboundClock | null = null;
  let seen = agentOrNone(s, pane);
  for (;;) {
    if (seen.kind === "none") throw stateRefusal(pane, "not-up", `no agent runs in ${pane}`);
    const occupant = occupantIn(s, entry, seen);
    if (occupant === "other-agent") throw otherAgent(pane);
    if (seen.status === "blocked") throw stateRefusal(pane, "blocked", `${pane} is waiting on a question or a permission`);
    if (occupant === "child") break;
    const now = Date.now();
    clock = tickUnbound(clock, bindLook(seen, occupant), now);
    if (now >= bindBy) {
      const unboundMs = unboundFor(clock, now);
      const why = notBound(s, entry, unboundMs);
      throw new CliExit(EXIT_STATE, why.message, { pane, status: "unbound", unboundMs, bind: why.bind });
    }
    Bun.sleepSync(1_000);
    seen = agentOrNone(s, pane);
  }
  // Ready by deliver-core's rule, the one the delivery itself applies: at rest
  // for the settle time with the input box shown, or a "working" that the
  // screen overrides. A child starting up is working on its own /color line.
  const restBy = Date.now() + WORKING_WAIT_MS;
  let ready: ReadyState = { restSince: null };
  for (;;) {
    const status = seen.status;
    if (status === "blocked") throw stateRefusal(pane, "blocked", `${pane} is waiting on a question or a permission`);
    const rest: RestSample = status === "idle" || status === "done" ? "at-rest" : status === "working" ? "working" : "not-at-rest";
    const screen = s.io.read(pane, { lines: SCREEN_LINES, source: "recent" });
    if (!screen.ok && screen.gone) throw new CliExit(EXIT_GONE, `${pane} is gone`, { pane });
    const verdict = readinessStep(ready, { at: Date.now(), rest, screen: screen.ok ? screen.text.trim() : null, screenError: screen.ok ? null : screen.error });
    ready = verdict.state;
    if (verdict.ready) return;
    if (Date.now() >= restBy) {
      throw new CliExit(EXIT_TIMEOUT, rest === "working" ? `${pane} is still working` : `${pane} is not ready: ${verdict.waiting}`, { pane, status: status ?? "unknown" });
    }
    if (rest === "working") {
      // The pause between samples is a short wait for rest, so a multiplexer that stops answering is reported as before.
      const rested = s.io.agentWait(pane, ["idle", "done"], REST_POLL_MS);
      if (rested === "gone") throw new CliExit(EXIT_GONE, `${pane} is gone`, { pane });
      if (rested === "no-agent") throw stateRefusal(pane, "not-up", `no agent runs in ${pane}`);
      if (rested === "failed") throw new CliExit(EXIT_ERROR, `${s.mux} gave no usable answer while waiting on ${pane}`, { pane });
    } else {
      Bun.sleepSync(REST_POLL_MS);
    }
    seen = agentOrNone(s, pane);
    // An agent that left while settling is the delivery's to judge: it applies this same rule and
    // reports what the pane shows (a trust refusal, a closed pane) without typing into it.
    if (seen.kind === "none") return;
  }
}

/** The delivery's exit codes. "duplicate" (another delivery holds the pane) and "cancelled" typed nothing. */
const DELIVERY_OUTCOMES: Readonly<Record<number, string>> = {
  0: "sent",
  4: "timeout",
  5: "gone",
  7: "untrusted",
  8: "not-sent",
  9: "duplicate",
  10: "cancelled",
  18: "unconfirmed",
};
/** This command's own exit for a delivery outcome: the delivery's 9 and 10 mean something else here. */
const EXIT_OF_OUTCOME: Readonly<Record<string, number>> = { duplicate: EXIT_DUPLICATE, cancelled: EXIT_CANCELLED, unconfirmed: EXIT_UNCONFIRMED };

/** Writes `text` to `path` only when nothing is there yet; false when the name is taken. */
function createOnce(path: string, text: string): boolean {
  try {
    writeFileSync(path, text, { flag: "wx" });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  }
}

const NOTHING_TYPED = "nothing was typed";

function nothingTyped(message: string): string {
  return message.includes(NOTHING_TYPED) ? message : `${message}; ${NOTHING_TYPED}`;
}

/**
 * Runs a step that comes before anything is typed. An exit 1 from it, or any
 * unexpected failure, says "nothing was typed", which tells the manager that
 * sending the prompt again is safe. Other exit codes pass through as they are.
 */
function beforeTyping<T>(step: () => T): T {
  try {
    return step();
  } catch (err) {
    if (err instanceof CliExit) {
      if (err.code !== EXIT_ERROR) throw err;
      throw new CliExit(EXIT_ERROR, nothingTyped(err.message), err.fields);
    }
    throw new CliExit(EXIT_ERROR, nothingTyped(err instanceof Error ? err.message : String(err)));
  }
}

/** Everything `prompt` settles before the delivery types: the child, the line, and the brief it names. */
function preparePrompt(s: Session, cmd: Extract<ChildPaneCommand, { cmd: "prompt" }>): { entry: PaneEntry; typed: string; owned: string | null; briefPath: string | null } {
  const { entry } = readChild(s, cmd.pane);
  const { pane } = entry;
  const { text: given, owned } = readPrompt(s, cmd.promptFile);
  const first = entry.promptedAt === null;
  let text = given;
  if (first) {
    const allowed = checkPrompt(given, cmd.managementOnly === true);
    if (!allowed.ok) throw new CliExit(EXIT_ERROR, allowed.error, { pane });
    text = withDefaults(given, readIdentity(s.ctx, s.key)?.name ?? process.env.CLAUDE_CODE_SESSION_ID?.trim() ?? "");
  }
  // Which line is typed for the brief at `path`, and what goes into that file.
  const lineFor = (path: string): ReturnType<typeof inlinePrompt> => {
    const later = first ? null : laterBrief(text, path);
    return later === null ? inlinePrompt(text, path) : { ok: true, line: later.typed, brief: later.file };
  };
  // Checked against the longest name this delivery can get, so the line still fits once the file is claimed.
  const checked = lineFor(briefPathFor(s.ctx.stateDir, entry.name, Date.now(), BRIEF_ATTEMPTS));
  if (!checked.ok) throw new CliExit(EXIT_ERROR, checked.error, { pane });
  awaitRest(s, entry);

  // The child reads its brief after the prompt is sent, so the file stays; prune removes it after 24 h.
  let briefPath: string | null = null;
  let typed = checked.line;
  if (checked.brief !== null) {
    const brief = checked.brief;
    try {
      mkdirSync(join(s.ctx.stateDir, "prompts"), { recursive: true });
      briefPath = claimBriefPath(s.ctx.stateDir, entry.name, Date.now(), path => createOnce(path, brief));
    } catch (err) {
      throw new CliExit(EXIT_ERROR, `could not write a brief for ${entry.name}: ${String(err)}`, { pane });
    }
    if (briefPath === null) throw new CliExit(EXIT_ERROR, `every brief name for ${entry.name} was taken`, { pane });
    const inline = lineFor(briefPath);
    if (!inline.ok) throw new CliExit(EXIT_ERROR, inline.error, { pane });
    typed = inline.line;
  }
  return { entry, typed, owned, briefPath };
}

/** Notes in the registry that the child's first prompt was sent. The prompt is out by now, so a failure is told on stderr only. */
function notePrompted(s: Session, entry: PaneEntry): void {
  if (entry.promptedAt !== null) return;
  try {
    updateJson<PanesFile | null>(s.ctx, PROMPTED_LOCK_WAIT_MS, {
      lock: panesLock(s.key),
      path: panesPath(s),
      damaged: "refuse",
      read: (text) => {
        const file = parsePanesFile(text);
        if (file === null && text !== null) throw new Error("not a pane list");
        return file;
      },
      change: (before) => {
        const at = before?.children.findIndex((child) => child.claim === entry.claim && child.promptedAt === null) ?? -1;
        if (before === null || at === -1) return before;
        return { ...before, children: before.children.with(at, { ...(before.children[at] as PaneEntry), promptedAt: Date.now() }) };
      },
    });
  } catch (err) {
    warn(`that ${entry.name} got its first prompt is not noted, so its next one is checked as a first one: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** The record the delivery to this child left, or null when there is none to read. */
function deliveryState(s: Session, entry: PaneEntry): ReturnType<typeof parseDeliveryState> {
  try {
    return parseDeliveryState(readFileSync(deliveryPaths(s.ctx.stateDir, entry.terminal).state, "utf8"));
  } catch {
    return null;
  }
}

function prompt(s: Session, cmd: Extract<ChildPaneCommand, { cmd: "prompt" }>): Outcome {
  const { entry, typed, owned, briefPath } = beforeTyping(() => preparePrompt(s, cmd));
  const { pane } = entry;

  const log = join(s.ctx.stateDir, "ticket-window.log");
  const p = beforeTyping(() => Bun.spawnSync(deliverArgv(s, entry, typed), { ...inCallerFolder(), stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: DELIVER_TIMEOUT_MS }));
  const stopped = p.exitedDueToTimeout === true;
  const state = deliveryState(s, entry);
  // A delivery stopped at the limit gave no answer; what it had typed by then decides.
  const code = stopped ? (stoppedStage(state, p.pid) === "untyped" ? EXIT_TIMEOUT : EXIT_UNCONFIRMED) : (p.exitCode ?? EXIT_ERROR);
  const outcome = DELIVERY_OUTCOMES[code];
  // The delivery may stop after the text went in, so this never says nothing was typed.
  if (outcome === undefined) {
    const why = p.stderr.toString().trim() || `exit ${code}`;
    throw new CliExit(EXIT_ERROR, `delivery failed (${why}), possibly after the prompt was typed: run child-pane read --pane ${pane} before sending it again; the outcome is in ${log}`, { pane });
  }

  const enterSent = outcome === "sent" || outcome === "unconfirmed";
  if (enterSent) notePrompted(s, entry);
  const inInput = outcome === "not-sent" && state?.pid === p.pid ? (state.inInput ?? null) : null;
  // Once Enter was sent the prompt is never typed again; any other outcome keeps the file for a retry.
  // The delivery has happened by now, so a file that will not go is reported beside its result, never instead of it.
  let promptFileKept: string | null = null;
  if (owned !== null && owned !== briefPath && enterSent) {
    try {
      rmSync(owned, { force: true });
    } catch (err) {
      promptFileKept = `${owned}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  const view: Record<string, unknown> = { pane, outcome, inInput, log, ...(briefPath !== null ? { brief: briefPath } : {}), ...(owned !== null && outcome === "not-sent" ? { promptFile: owned } : {}), ...(promptFileKept !== null ? { promptFileKept } : {}) };
  if (outcome === "unconfirmed" && stopped) {
    view.error = `the delivery was stopped after ${DELIVER_TIMEOUT_MS / 1000} s, when the prompt may already have been typed or sent: never send it again; run child-pane read --pane ${pane} and report what it shows`;
  } else if (outcome === "unconfirmed") {
    view.error = `Enter was sent, and neither the child's transcript nor its screen shows the prompt: never send it again; run child-pane read --pane ${pane} and report what it shows`;
  } else if (code !== 0) view.error = `the prompt was not delivered: ${outcome}`;
  return { code: EXIT_OF_OUTCOME[outcome] ?? code, view };
}

// --- send, trust, retype, read, list ------------------------------------------------------

/**
 * Before Enter: the input box holds `text` and nothing beside it, which Enter
 * would submit too. `wasEmpty`: nothing was typed in the box right before the text went.
 */
function requireAlone(s: Session, entry: PaneEntry, text: string, wasEmpty: boolean): void {
  const { pane } = entry;
  requireWitness(s, entry, true);
  const shown = s.io.read(pane, { lines: SCREEN_LINES, source: "recent" });
  if (!shown.ok && shown.gone) throw witnessLost(pane);
  const hold = shown.ok ? holdForEnter(shown.text, text, wasEmpty) : null;
  if (hold === "whole") return;
  const rest = hold === "unseen" ? { left: null } : leftInInput(s.io, pane, text, () => s.io.checkInput(pane, entry.terminal, { needAgent: true }).ok, wasEmpty);
  if ("gone" in rest) throw witnessLost(pane);
  const held = hold === "unseen" ? "the screen shows no input box" : "the input box does not hold the text alone";
  const why = shown.ok ? held : `the screen could not be read (${shown.error})`;
  throw new CliExit(EXIT_NOT_SENT, `${why}, so Enter was not sent`, { pane, typed: text.length, key: null, inInput: rest.left });
}

function send(s: Session, cmd: Extract<ChildPaneCommand, { cmd: "send" }>): Outcome {
  const { entry } = readChild(s, cmd.pane);
  const { pane } = entry;
  // A file or heredoc ends with a newline that would submit the text.
  const text = cmd.textFile === undefined ? cmd.text : (cmd.textFile === "-" ? readStdin() : readTextFile(pathArg(cmd.textFile))).replace(/[\r\n]+$/, "");
  // A newline inside would submit what stands before it.
  if (text !== undefined && /[\r\n]/.test(text)) throw new CliExit(EXIT_ERROR, "the text must be one line", { pane });
  if (text === "") throw new CliExit(EXIT_ERROR, "the text is empty", { pane });
  // Longer typed input reaches Claude Code as a paste; a prompt that long goes through `prompt`, which can move it to a brief.
  if (text !== undefined && text.length > INLINE_PROMPT_LIMIT) {
    throw new CliExit(EXIT_ERROR, `the text is ${text.length} characters, over the ${INLINE_PROMPT_LIMIT} a typed line may have; send a prompt with \`prompt\`; ${NOTHING_TYPED}`, { pane });
  }
  const seen = agentOrNone(s, pane);
  if (occupantIn(s, entry, seen) === "other-agent") throw otherAgent(pane);
  // With no agent the text would reach a shell and run as a command.
  if (text !== undefined && seen.kind === "none") throw stateRefusal(pane, "not-up", `no agent runs in ${pane}; nothing was typed`);
  // Keys alone may go to a pane with no agent: the menu Claude Code leaves on /quit is one.
  const needAgent = seen.kind === "agent";

  const deliver = (what: string, send: () => { ok: true } | { ok: false; gone: boolean; error: string }): void => {
    requireWitness(s, entry, needAgent);
    const sent = send();
    if (sent.ok) return;
    if (sent.gone) throw witnessLost(pane);
    throw new CliExit(EXIT_ERROR, `${what}: ${sent.error}`, { pane });
  };
  const key = cmd.key;
  let wasEmpty = false;
  if (text !== undefined && key === "enter") {
    const before = s.io.read(pane, { lines: SCREEN_LINES, source: "recent" });
    wasEmpty = before.ok && inputBoxUntyped(before.text);
  }
  if (text !== undefined) deliver("text", () => s.io.sendText(pane, text));
  if (key !== undefined) {
    if (text !== undefined) Bun.sleepSync(SEND_PAUSE_MS);
    if (text !== undefined && key === "enter") {
      // A dialog takes its answer without an input box, and one may have opened or closed during the pause.
      const now = s.io.agent(pane);
      const dialog = now.kind === "agent" && (now.status === "blocked" || now.status === "starting");
      if (!dialog) requireAlone(s, entry, text, wasEmpty);
    }
    deliver("key", () => s.io.sendKeys(pane, [key]));
  }
  return { code: 0, view: { pane, typed: text?.length ?? 0, key: key ?? null } };
}

function refuseIfBound(s: Session, entry: PaneEntry): void {
  if (readRecordFile(identityPath(s.ctx, entry.claim)) !== null) {
    throw stateRefusal(entry.pane, "bound", `${entry.pane} has already bound its claim; the child has started`);
  }
}

function trust(s: Session, cmd: Extract<ChildPaneCommand, { cmd: "trust" }>): Outcome {
  const { entry } = readChild(s, cmd.pane);
  const { pane } = entry;
  refuseIfBound(s, entry);
  if (agentOrNone(s, pane).kind !== "none" || !shellSettles(s, pane)) {
    throw stateRefusal(pane, "busy", `${pane} is not at a bare shell prompt`);
  }
  requireWitness(s, entry, false);
  const typed = s.io.runLine(pane, "claude");
  if (!typed.ok) throw new CliExit(EXIT_ERROR, typed.error, { pane, typed: false });
  return { code: 0, view: { pane, typed: true } };
}

function retype(s: Session, cmd: Extract<ChildPaneCommand, { cmd: "retype" }>): Outcome {
  const { entry } = readChild(s, cmd.pane);
  const { pane } = entry;
  refuseIfBound(s, entry);
  if (readRecordFile(claimPath(s.ctx, entry.claim)) === null) throw new CliExit(EXIT_ERROR, "the claim expired; close this pane and open the child again", { pane });

  const checkoutLock = lockPathFor(s.ctx.stateDir, entry.dir);
  if (!takeLock(checkoutLock, entry.name, LOCK_WAIT_MS)) {
    throw new CliExit(EXIT_LOCK_BUSY, "another start in this checkout is still running", { pane, status: "checkout-busy" });
  }
  if (occupantIn(s, entry, agentOrNone(s, pane)) === "other-agent") throw otherAgent(pane);
  // A /quit just sent takes a moment to hand the pane back to the shell.
  const shellBy = Date.now() + SHELL_BACK_MS;
  while (s.io.shellForeground(pane) !== true) {
    if (Date.now() >= shellBy) throw stateRefusal(pane, "busy", `${pane} did not return to its shell`);
    Bun.sleepSync(SHELL_POLL_MS);
  }
  requireWitness(s, entry, false);
  const typed = runStoredLine(s, entry);
  if (!typed.ok) throw new CliExit(EXIT_ERROR, typed.why, { pane, typed: false });
  handOverCheckoutLock(s, checkoutLock, entry);
  return { code: 0, view: { pane, typed: true } };
}

function read(s: Session, cmd: Extract<ChildPaneCommand, { cmd: "read" }>): Outcome {
  const { pane } = readChild(s, cmd.pane).entry;
  const answer = s.io.read(pane, { lines: cmd.lines, source: "recent" });
  if (!answer.ok) {
    if (answer.gone) throw new CliExit(EXIT_GONE, `${pane} is gone`, { pane });
    throw new CliExit(EXIT_ERROR, answer.error, { pane });
  }
  return { code: 0, view: {}, text: answer.text };
}

/** The workflow the child was last asked to run, from its transcript; null when none was, or it cannot be read. */
function workflowOfChild(s: Session, sessionId: string): Workflow | null {
  const { path } = markTranscript(s.ctx.claudeConfigDir, sessionId);
  if (path === null) return null;
  try {
    return workflowSeen(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** The step in progress in the child's own task table; null when it has none. */
function stepOfChild(s: Session, key: string): string | null {
  return readProgress(s.ctx, key).tasks.find((task) => /^in progress\b/i.test(task.state.trim()))?.step ?? null;
}

function list(s: Session): Outcome {
  const state = readPaneState(s);
  const fam = familyNow(s, state.live, state.boards);
  const family = familyOf(fam.order, s.main, state.children, fam.slots);
  const children = state.children.map((entry) => {
    const seen = s.io.agent(entry.pane);
    const record = readIdentity(s.ctx, entry.claim);
    return {
      pane: entry.pane,
      name: entry.name,
      claim: entry.claim,
      dir: entry.dir,
      openedAt: entry.openedAt,
      inTab: fam.order.includes(entry.pane),
      agent: seen.kind === "agent" ? seen.agent : null,
      status: seen.kind === "agent" ? seen.status : null,
      occupant: occupantIn(s, entry, seen),
      workflow: record === null ? null : workflowOfChild(s, record.sessionId),
      step: stepOfChild(s, entry.claim),
    };
  });
  return {
    code: 0,
    view: {
      multiplexer: s.mux,
      main: s.main,
      tab: fam.tab,
      limit: CHILD_LIMIT,
      children,
      gone: state.gone.map((entry) => entry.pane),
      slots: family.slots,
      foreign: family.foreign,
      relayout: state.gone.length > 0,
    },
  };
}

// --- close, layout ------------------------------------------------------------------------

function close(s: Session, cmd: Extract<ChildPaneCommand, { cmd: "close" }>): Outcome {
  takeManagerLock(s);
  const { state, entry } = readChild(s, cmd.pane);
  const { pane } = entry;
  const seen = agentOrNone(s, pane);
  const occupant = occupantIn(s, entry, seen);
  if (occupant === "other-agent") throw otherAgent(pane);
  if (!cmd.force) {
    if (occupant === "unbound") throw stateRefusal(pane, "unbound", `the agent in ${pane} has not bound this child's claim; --force closes it`);
    if (seen.kind === "agent" && seen.status === "working") throw stateRefusal(pane, "working", `${pane} is working; --force closes it`);
    if (seen.kind === "none" && !shellSettles(s, pane)) throw stateRefusal(pane, "busy", `${pane} is running something; --force closes it`);
  }
  requireWitness(s, entry, false);
  const closed = s.io.close(pane);
  if (!closed.ok) {
    if (closed.gone) throw witnessLost(pane);
    throw new CliExit(EXIT_ERROR, closed.error, { pane });
  }

  const children = state.children.filter((child) => child.pane !== pane);
  const ended = [...state.file.ended, { pane, name: entry.name, at: Date.now(), how: "closed" as const }].slice(-MAX_ENDED);
  writeRegistry(s, { ...state.file, children, ended });
  recordMoves(s, state.moves.filter((move) => move.key !== entry.claim));
  const layout = relayout(s, state, children);
  return { code: layout.stranded.length > 0 ? EXIT_STRANDED : 0, view: { closed: pane, children: children.length, layout } };
}

function layoutCode(outcome: LayoutOutcome): number {
  if (outcome.stranded.length > 0) return EXIT_STRANDED;
  if (outcome.status === "refused") return EXIT_REFUSED;
  return outcome.status === "failed" ? EXIT_ERROR : 0;
}

/**
 * Moves every child that lives in another tab back beside this session, after
 * the last pane of the family, and returns the ones that came. One that will
 * not move stays where it is, with a line on stderr. None moves into a tab that
 * is not laid out: one that holds a board, or may hold one, or a foreign pane.
 */
function bringBack(s: Session, state: PaneState): PaneEntry[] {
  const { boards } = state;
  if (s.mux !== "herdr" || boards === null) return [];
  const fam = familyNow(s, state.live, null);
  if (fam.order.some((pane) => boards.has(pane))) return [];
  const away = state.children.filter((entry) => !fam.order.includes(entry.pane));
  if (away.length === 0 || fam.tab === null) return [];
  const family = familyOf(fam.order, s.main, state.children, fam.slots);
  if (family.foreign.length > 0) return [];
  let beside = family.lastFamilyPane;
  const back: PaneEntry[] = [];
  for (const entry of away) {
    const moved = s.herdr(["pane", "move", entry.pane, "--tab", fam.tab, "--target-pane", beside, "--split", "right", "--ratio", "0.5", "--no-focus"]);
    if (!moved.ok) {
      warn(`${entry.name} stays in its own tab: herdr pane move ${entry.pane}: ${failureDetail(moved)}`);
      continue;
    }
    // A pane that comes from another workspace gets a new id with the move.
    const pane = (moved.json as { result?: { move_result?: { pane?: { pane_id?: unknown } } } } | null)?.result?.move_result?.pane?.pane_id;
    beside = typeof pane === "string" ? pane : entry.pane;
    back.push(entry);
  }
  return back;
}

function layout(s: Session): Outcome {
  takeManagerLock(s);
  let state = readPaneState(s);
  writeRegistry(s, state.file);
  recordMoves(s, state.moves);
  const back = bringBack(s, state);
  if (back.length > 0) {
    state = readPaneState(s);
    writeRegistry(s, state.file);
    // A move within the workspace changes the tab and not the pane id, so every one that came back is written.
    const claims = new Set(back.map((entry) => entry.claim));
    recordMoves(s, state.children.filter((entry) => claims.has(entry.claim)).map((entry) => ({ key: entry.claim, from: entry.pane, to: entry.pane })));
  }
  const outcome = relayout(s, state, state.children);
  return { code: layoutCode(outcome), view: { ...outcome, children: state.children.length } };
}

// --- entry --------------------------------------------------------------------------------

function run(argv: readonly string[]): Outcome {
  const parsed = parseChildPaneArgs(argv);
  // The verb is always argv[0]: parseCommand reads it from there, and no flag may come before it.
  const prompting = argv[0] === "prompt";
  if (!parsed.ok) {
    // The usage line stays last.
    const [first = "", ...rest] = parsed.error.split("\n");
    throw new CliExit(EXIT_ERROR, prompting ? [nothingTyped(first), ...rest].join("\n") : parsed.error);
  }
  const s = prompting ? beforeTyping(() => locate(authorise())) : locate(authorise());
  const { command } = parsed;
  switch (command.cmd) {
    case "open":
      return open(s, command);
    case "wait":
      return wait(s, command);
    case "prompt":
      return prompt(s, command);
    case "send":
      return send(s, command);
    case "trust":
      return trust(s, command);
    case "retype":
      return retype(s, command);
    case "read":
      return read(s, command);
    case "list":
      return list(s);
    case "close":
      return close(s, command);
    case "layout":
      return layout(s);
  }
}

let exitCode: number;
try {
  const { view, code, text } = run(process.argv.slice(2));
  if (text !== undefined) process.stdout.write(text);
  else console.log(JSON.stringify(view));
  if (typeof view.error === "string") warn(view.error);
  exitCode = code;
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  const fields = err instanceof CliExit ? err.fields : {};
  console.log(JSON.stringify({ error: message, ...fields }));
  warn(message);
  exitCode = err instanceof CliExit ? err.code : EXIT_ERROR;
} finally {
  for (const lock of [...heldLocks]) releaseLock(lock);
}
process.exit(exitCode);
