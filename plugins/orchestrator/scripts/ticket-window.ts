#!/usr/bin/env bun
// Opens a ticket window at a repo's main checkout, a tmux window or a herdr
// tab, and types one line into its shell:
//
//   git pull --ff-only && { ! command -v magus … || magus sync || echo …; } && <launch>
//
// <launch> defaults to a Claude Code session in a new worktree named --name:
//
//   CLAUDE_WT_NAME=<name> CLAUDE_WT_COLOUR=<colour> claude -w <name> -n <name> --plugin-dir <dir> … [--settings <file>] [--model M] [--effort E] '/color <colour>'
//
// The --plugin-dir folders are this plugin and everything it depends on, so the
// session has them whatever its repo installs. The --settings file,
// <state dir>/launch-settings/<claim>.json, lets the session run the routine
// commands the user has granted for the repo of the checkout (grants.ts) without a
// permission dialog; without a grant there is none. When that file cannot be used,
// the session starts without it and `grantsNote` in the output says why. --launch, or ORCHESTRATOR_LAUNCH, replaces the
// default with `<launch> <name> <colour> -- <claude flags>`.
//
// Either launch is preceded by `ORCHESTRATOR_CLAIM='l-<id>'` (and
// `ORCHESTRATOR_STATE_DIR='<dir>'` when that is set here). Before the line is
// typed or printed, a claim is written to <state dir>/claims/l-<id>.json naming
// the new session's role (manager for a window, child for --print-line), name,
// ticket, parent (this session's own record, if it has one) and the launcher's
// product (the bound record names the repo of its own working directory). The
// first Claude Code session that starts with that id binds itself to the claim;
// a nested session that inherits the variable finds it taken and binds nothing.
//
// Usage:
//   ticket-window.ts --name <slug> --colour <colour> --prompt <text>
//       [--dir <main checkout>] [--session <tmux session>] [--ticket <id>] [--ticket-url <url>]
//       [--also-ticket <id>[,<id>…]] [--ticket-text-file <file>] [--management-only]
//       [--model <id>] [--effort <level>] [--launch <command>] [--no-wait] [--dry-run]
//
//   --name        lower-case letters, digits, . _ -; starts with a letter or digit; at most 48 characters
//   --colour      (or --color) red blue green yellow purple orange pink cyan default; it comes from
//                 the ticket's kind label, so without one the start is refused
//   --ticket      the ticket the session works: '#229', '229', 'owner/repo#229', 'ABC-7' (quote it:
//                 an unquoted # starts a shell comment); a bare number becomes owner/repo#N from
//                 the checkout's origin
//   --ticket-url  the ticket's https URL
//   --also-ticket further tickets a manager works on the same branch, up to 5, comma-separated, each
//                 in the --ticket form; recorded in the claim, so the manager may comment on them too
//   --ticket-text-file  the ticket's text in the tracker; copied to <state dir>/briefs/<claim>.md,
//                 which the session's brief names
//   --prompt      typed into Claude Code once it is up, by a detached second stage; starts with
//                 /dev:dev, /dev:fix or /dev:debug
//   --management-only  the session runs no workflow, so any prompt, or none, is accepted
//   --dir         a repo's main checkout; defaults to the main checkout of the current directory
//   --session     tmux only: session for the new window; defaults to the current one; one named here is created when missing
//   --no-wait     exit 6 at once when another start in the same checkout holds the lock
//   --dry-run     print what would be done, with the commands; opens nothing, takes no lock and
//                 writes no claim (the line shows ORCHESTRATOR_CLAIM='l-dry-run')
//
// The multiplexer: ORCHESTRATOR_MULTIPLEXER=tmux|herdr decides when set. Else
// the ticket opens where this session runs, found by the pane that hosts this
// process (lib/mux/place.ts), unless the answer stored by orch-config.ts picks
// the other one in an ambiguous case: herdr inside tmux, or tmux with herdr
// installed. The window opens in the caller's own tmux session and the tab in
// the caller's own herdr workspace, without taking the focus. A place that is
// not known is refused, never guessed: the focused workspace may be another
// project's. A tmux caller has no herdr workspace, so there a stored choice of
// herdr is refused too. `via` in the output says how the place was found.
//
// Exit codes:
//   0  opened (or, with --dry-run, would open)
//   1  bad input, no colour, a prompt that starts with no workflow, an unreadable
//      --ticket-text-file, a plugin of the launch line that is missing or whose path needs
//      quotes, not inside tmux or herdr, --session under herdr, a tmux, herdr or git error, or the
//      claim could not be written (nothing is typed then)
//   2  the main checkout is not on its default branch (the worktree would start from it)
//   3  the worktree already exists. This and 2 are checked again once the checkout's lock is held
//   6  the checkout's lock is busy (--no-wait, or 16 minutes of waiting)
//  11  which pane this runs in is not known, so neither is where to open. Read again after waiting
//      for the checkout's lock
//
// A start that opened nothing leaves no claim, no settings file and no copy of the ticket's text.
//
// One start at a time per checkout: `git pull`, `magus sync` and the worktree
// creation all touch the same main checkout. A lock directory under the state
// dir (ORCHESTRATOR_STATE_DIR, else ~/.claude/orchestrator) is taken before the
// window opens and released by the second stage once Claude Code is up, or on
// TIMEOUT, GONE, UNTRUSTED or FAILED. The second stage records one outcome per start in
// ticket-window.log in the same directory:
//
//   SENT                          the session's transcript holds the prompt
//   SENT (screen only)            only the screen shows it taken: its head is above the input box
//   SENT (needed a second Enter)  it landed after one more Enter; "screen only; …" where that holds too
//   SENT (retyped once: …)        none of the first copy reached the input box; a second copy was typed
//   NOT_SENT                      Enter was never pressed: the input box did not hold the whole prompt and
//                                 nothing beside it, or the first copy never reached it and the session was
//                                 not ready for a second one within 30 s. A beginning of the prompt, at
//                                 least 40 characters and alone in the box, is cleared; any other text
//                                 there is left alone, also the prompt behind a person's draft. Also when
//                                 no input box was on the screen after typing, which gets no key. Also a
//                                 prompt over the 600-character inline limit even with its brief moved to a file
//   UNCONFIRMED                   Enter was pressed, and neither the transcript nor the screen shows
//                                 the prompt taken: read the pane, never type it again
//   READY                         Claude Code is up; there was no prompt to type
//   TIMEOUT, GONE, UNTRUSTED      Claude Code never came up in the pane, or GONE: the pane closed, or
//                                 another session ran in it for 30 s
//   TIMEOUT (… when the prompt was due)  Claude Code was up but not ready again within 30 s; not typed
//   FAILED                       the multiplexer gave no usable answer for 30 s, a send failed on a
//                                 pane still there, the stage could not note that it begins to type, or
//                                 it stopped on an error; nothing more is typed
//   DUPLICATE                    another delivery with a prompt for the same pane is running; not typed
//   CANCELLED                    stopped by --cancel-deliver before anything was typed
//
// Before the outcome, the stage logs `STARTED (pid N)` as its first act, then a
// `WAITING <s>s: <why>` line 10 s in and every 30 s after, while it waits. A
// pane with no STARTED line never had a second stage.
//
// The line is typed into an interactive shell, as a person would, so a launch
// command defined as a shell function in the user's rc file works too.
//
// Internal: --deliver-to <pane> --mux tmux|herdr --prompt <text> [--lock <dir>]
// [--trust-after <text>] [--expect-witness <w>] [--claim <id>] [--past-start] runs
// the second stage. A refusal to start counts only after the last occurrence of
// --trust-after on screen. With --expect-witness, the pane must still show that
// witness (herdr's terminal id, or tmux `<pane_id>:<pane_pid>`) before every
// input, and an agent must still run in it before the prompt and its Enter;
// otherwise nothing more is sent. --past-start: the session is past its
// start-up, so it has 30 s to be ready, not 15 minutes, and the colour
// acknowledgement is not waited for. --claim: the id the
// session was launched with; the record bound to it names the session, whose
// transcript then shows whether the prompt was taken. With no such record within
// 20 s the prompt is typed all the same and only the screen judges. Before the
// prompt and each Enter, a session id the multiplexer reports for the pane must
// be that record's current or a previous one. The prompt is
// typed only into an agent that is ready: at rest (idle or done) for 2 s with
// its input box shown, or reported working for 10 s while three reads over 5 s
// show an empty input box and no "esc to interrupt"; blocked never. A prompt
// over 600 characters is written whole to <state dir>/prompts/delivery-<pane
// key>.<epoch ms>.brief.txt and only its head (the text before " — ") is typed
// with the brief's path. A stage with a prompt holds the pane's delivery lock
// (<state dir>/deliveries/, named by the witness, which stays when the pane
// moves; by the pane id without one) and keeps a record there of whether it
// typed and, after NOT_SENT, whether text is left in the input box. Its
// exit codes: 0 sent or ready, 1 FAILED, 4 TIMEOUT, 5 GONE, 7 UNTRUSTED,
// 8 NOT_SENT, 9 DUPLICATE, 10 CANCELLED, 18 UNCONFIRMED.
//
// Internal: --print-line, with the flags of a start that name the session, is
// how child-pane.ts gets a child's line. It runs the checkout checks, writes the
// child's claim and prints, as JSON, cd '<dir>' && git pull --ff-only &&
// { magus sync, where magus is installed } && <launch>, with the claim id, and as
// `grants` whether the user has answered every offer of that repo ("settled") or
// not ("unasked"). It opens nothing, takes no lock and needs no multiplexer.
//
//   ticket-window.ts --cancel-deliver <pane>
//
// stops the pane's second stage if it has typed nothing yet (found by the
// pane's witness, also after the pane moved), waits for it to
// exit, and answers from its final record, as JSON. Never kill the stage
// instead: a killed process can leave a multiplexer call it started still running.
//   0  nothing was typed
//   3  the prompt was already typed: do not type it again
//   4  the stage stopped without a result, or did not stop within 45 s: read the pane first
//   1  bad input
// With no stage running (`running: false`) the pane's last record gives the answer. Without one, 0
// when the pane's witness was read, else 4: the pane may have another id than when it was typed into.

import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { HERDR_TIMEOUT_MS } from "./lib/herdr-cli.ts";
import { callerCwd, callerPath } from "./lib/caller-cwd.ts";
import { type LaunchGrants, launchGrants, launchSettingsPath, writeLaunchSettings } from "./lib/grants-file.ts";
import { chooseStartMux } from "./lib/mux-choice.ts";
import { BRIEF_ATTEMPTS, INLINE_PROMPT_LIMIT, briefPathFor, claimBriefPath, inlinePrompt } from "./lib/child-pane-core.ts";
import { type PaneIO, type Result, TMUX_TIMEOUT_MS, herdr, herdrJson, leftInInput, paneIO } from "./lib/mux/io.ts";
import { type CallerPlace, callerPlace, placeDeps } from "./lib/mux/place.ts";
import { resolveMux } from "./lib/mux/session.ts";
import { pluginChain } from "./lib/plugin-chain.ts";
import {
  CANCEL_WAIT_MS,
  CHECK_RETRY_MS,
  type DeliveryPhase,
  type InputHold,
  POST_TYPE_READ_RETRY_MS,
  type ProgressClock,
  type ReadyState,
  RETRY_PAUSE_MS,
  UNSEEN_BOX_WAIT_MS,
  cancelAnswer,
  deliveryKey,
  deliveryPaths,
  holdForEnter,
  inputBoxUntyped,
  inputHolds,
  lockInfoPid,
  notRunningAnswer,
  parseCancelMarker,
  parseDeliveryState,
  progressDue,
  readinessStep,
  restSampleOf,
} from "./lib/deliver-core.ts";
import {
  type StoreContext,
  awaitLockHandOver,
  claimPath,
  claudeConfigDirOf,
  freeLock,
  handLockTo,
  ownedKey,
  pidAlive,
  readIdentity,
  tryLock,
  writeAtomic,
  writeClaim,
} from "./lib/record-store.ts";
import { type OrchestratorClaim, isSessionId, launchKey, normaliseTicketId } from "./lib/state-core.ts";
import { childTicket, repoFromRemoteUrl } from "./lib/ticket.ts";
import { type TranscriptMark, awaitTaken, markTranscript } from "./lib/transcript.ts";
import {
  type DeliverArgs,
  NO_KIND_LABEL,
  type PrintLineArgs,
  type StartArgs,
  buildChildLine,
  buildHerdrRun,
  buildHerdrTabCreate,
  buildLaunchLine,
  herdrPaneOfTab,
  lockIsStale,
  lockPathFor,
  mainCheckoutFromCommonDir,
  parseArgs,
  parseHerdrTabCreate,
  screenShowsTrustError,
  stateDir,
} from "./lib/window.ts";
import { checkPrompt } from "./lib/workflow-prompt.ts";

const EXIT_BAD_INPUT = 1;
const EXIT_OFF_DEFAULT_BRANCH = 2;
const EXIT_WORKTREE_EXISTS = 3;
const EXIT_TIMEOUT = 4;
const EXIT_GONE = 5;
const EXIT_LOCK_BUSY = 6;
const EXIT_UNTRUSTED = 7;
const EXIT_NOT_SENT = 8;
const EXIT_DUPLICATE = 9;
const EXIT_CANCELLED = 10;
/** Which pane the caller runs in is not known, so neither is where to open. */
const EXIT_NO_PLACE = 11;
/** Enter was sent, and nothing shows that Claude Code took the prompt. */
const EXIT_UNCONFIRMED = 18;
/** The second stage's FAILED: the multiplexer gave no usable answer, or a send failed on a pane still there. */
const EXIT_FAILED = 1;

/** The claim id a `--dry-run` line shows; no claim file carries it. */
const DRY_RUN_CLAIM = "l-dry-run";

/** How long a start waits for another start in the same checkout. */
const LOCK_WAIT_MS = 16 * 60_000;
/** How long stage 2 waits to be named in the lock before leaving the lock alone. */
const LOCK_HAND_OVER_WAIT_MS = 2_000;
/** How long the second stage waits for Claude Code: git pull, magus sync and boot; magus may ask a question. */
const DELIVER_DEADLINE_MS = 15 * 60_000;
/** How long the new shell may take to draw its prompt; on a loaded machine that is well over 15 s. */
const SHELL_READY_DEADLINE_MS = 45_000;
/** How long one readiness check waits for the agent to be at rest. */
const READY_POLL_MS = 500;
/** How long a prompt waits for a session that is working to be ready again before it is typed. */
const AT_REST_BEFORE_TYPING_MS = 30_000;
/** One poll of that wait. */
const AT_REST_POLL_MS = 1_000;
/** How long the second stage waits for the record that names the pane's session. */
const SESSION_ID_WAIT_MS = 20_000;
/** How long the transcript may take to show a submitted prompt before the screen judges. */
const TAKEN_WAIT_MS = 20_000;
/** How long it may take before the input box is looked at again after Enter. */
const AFTER_ENTER_MS = 3_000;
/** How long finding the caller's own pane may take. */
const PLACE_BUDGET_MS = 5_000;
/** How many lines of screen and scrollback stage 2 reads. */
const SCREEN_LINES = 200;
const HERDR_FROM_TMUX =
  "herdr is your stored choice for new ticket windows, but this session runs in tmux, so no herdr workspace is its own; nothing was opened. " +
  "Start the ticket from a herdr tab, or run orch-config.ts multiplexer --set tmux.";

const PLUGIN_ROOT = dirname(import.meta.dir);
/** The folder this was called from, which under `bun --cwd` is not the process's own. */
const CALLER_CWD = callerCwd(process.env, process.cwd(), PLUGIN_ROOT);

let heldLock: string | undefined;
/** Takes back what this start wrote for a session, while no window or tab is open for it. */
let dropClaim: (() => void) | undefined;

function releaseLock(path: string | undefined): void {
  if (!path) return;
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    // Already gone, or not ours to remove: either way nothing is left to release.
  }
}

function fail(msg: string, code = EXIT_BAD_INPUT): never {
  console.error(`ticket-window: ${msg}`);
  dropClaim?.();
  releaseLock(heldLock);
  process.exit(code);
}

/** One command. With `timeoutMs`, a command that runs longer is stopped and reads as failed. */
function run(cmd: string[], cwd?: string, timeoutMs?: number): { ok: boolean; out: string } {
  try {
    const p = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe", ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }) });
    if (p.exitedDueToTimeout === true) return { ok: false, out: `${cmd[0]} did not answer within ${timeoutMs} ms` };
    const out = (p.stdout.toString() + p.stderr.toString()).trim();
    return { ok: p.exitCode === 0, out };
  } catch (err) {
    // A missing binary (tmux, herdr or git not installed) throws instead of exiting non-zero.
    return { ok: false, out: err instanceof Error ? err.message : String(err) };
  }
}

function resolveStateDir(): string {
  try {
    return stateDir(process.env, process.env.HOME || homedir());
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

/** The pane's recent screen with wrapped lines joined; "" when it cannot be read. */
function recentScreen(io: PaneIO, pane: string): string {
  const r = io.read(pane, { lines: SCREEN_LINES, source: "recent" });
  return r.ok ? r.text.trim() : "";
}

// --- entry --------------------------------------------------------------------

const USAGE =
  "usage: --name <slug> --colour <colour> --prompt <text> [--management-only] [--dir <main checkout>] [--session <name>]\n" +
  "       [--ticket <id>] [--ticket-url <url>] [--also-ticket <id>[,<id>…]] [--ticket-text-file <file>]\n" +
  "       [--model <id>] [--effort <level>] [--launch <command>] [--no-wait] [--dry-run]\n" +
  "   or: --cancel-deliver <pane>";

const argv = process.argv.slice(2);
if (argv.includes("--cancel-deliver")) {
  const pane = argv[1];
  if (argv.length !== 2 || argv[0] !== "--cancel-deliver" || pane === undefined || pane.trim() === "" || pane.startsWith("--")) {
    fail(`--cancel-deliver takes exactly one pane and no other flag\n${USAGE}`);
  }
  cancelDeliver(pane);
}

const parsed = parseArgs(argv, process.env);
if (!parsed.ok) fail(parsed.error === NO_KIND_LABEL ? parsed.error : `${parsed.error}\n${USAGE}`);

switch (parsed.args.mode) {
  case "deliver":
    deliver(parsed.args);
    break;
  case "print-line":
    printLine(parsed.args);
    break;
  case "start":
    start(parsed.args);
    break;
}

// --- stage 2 ----------------------------------------------------------------------

// Waits for the Claude Code that the typed line starts in the pane, then types
// the prompt and submits it. Text and Enter in one send reads as an
// unsubmitted paste, so Enter goes alone after 2 s, and only once the input box
// begins with the first and ends with the last 40 characters of the typed line,
// or, when a low pane hides its first rows, was empty before and holds the
// line's end under as many hidden rows as the rest of the line takes. A pane is
// ready by deliver-core's rule: the multiplexer has seen Claude Code at rest in
// it for 2 s without a break and the screen shows its input box (herdr's
// detector says idle or done; under tmux, a session file tied to the pane says
// idle, so a Claude Code still booting or at the trust dialog is never typed
// into), or a "working" that does not end is overridden by the screen. The
// screen never has to stay still, so a status band or a clock in a status line
// cannot hold the prompt back. A `claude -w` that refuses an untrusted checkout
// exits at once; that is logged as UNTRUSTED and the lock is released straight away.
//
// A read or a pane check that gets no usable answer is retried: before typing
// until the pane check has failed for 30 s in a row, after typing for 30 s, and
// a screen that still cannot be read after typing, or shows no input box, never
// leads to a second copy.
function deliver({ pane, prompt, lock, mux, trustAfter, expectWitness, claim, pastStart }: DeliverArgs): never {
  const startedAt = Date.now();
  const io = paneIO(mux);
  const state = resolveStateDir();
  const logFile = join(state, "ticket-window.log");
  const log = (msg: string): void => {
    try {
      appendFileSync(logFile, `${new Date().toISOString()} ${msg}\n`);
    } catch {
      // Logging is best effort: the detached stage has no one else to tell.
    }
  };
  log(`${pane} STARTED (pid ${process.pid}): waiting for Claude Code`);

  // Released once: after that the path may name the next start's lock. Only a
  // lock that names this stage is removed, which also keeps the starter's
  // hand-off from landing on a lock taken after this one was freed.
  let heldByThisStage = lock;
  const freeCheckoutLock = (): void => {
    if (heldByThisStage !== undefined && awaitLockHandOver(heldByThisStage, LOCK_HAND_OVER_WAIT_MS)) releaseLock(heldByThisStage);
    heldByThisStage = undefined;
  };

  // A stage with a prompt is the only one that may type into the pane, and
  // records what it did for --cancel-deliver. A stage without one types nothing.
  const files = prompt ? deliveryPaths(state, expectWitness ?? pane) : null;
  let holdsPane = false;
  let typed = false;
  /** Writes the record; false when it could not be written. */
  const record = (phase: DeliveryPhase, outcome: string | null = null, inInput?: boolean | null): boolean => {
    if (files === null || !holdsPane) return true;
    try {
      writeAtomic(files.state, JSON.stringify({ schema: 1, pane, pid: process.pid, phase, typed, outcome, inInput, at: Date.now() }));
      return true;
    } catch {
      return false;
    }
  };
  /** Every exit: the outcome line, the final record, both locks freed. */
  const finish = (code: number, label: string, text: string, inInput?: boolean | null): never => {
    log(`${pane} ${label}: ${text}`);
    record("ended", label, inInput);
    freeCheckoutLock();
    if (files !== null && holdsPane) {
      try {
        freeLock(files.lock);
      } catch {
        // A lock left behind names a dead pid, so the next stage takes it over.
      }
    }
    process.exit(code);
  };

  try {
    return deliverIn();
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    return finish(EXIT_FAILED, "FAILED", `the second stage stopped on an error: ${why}; nothing more typed: ${prompt}`);
  }

  function deliverIn(): never {
    if (files !== null) {
      if (!tryLock(files.lock, `deliver ${pane}`)) {
        const holder = lockInfoPid(readOrNull(join(files.lock, "info.json")));
        return finish(EXIT_DUPLICATE, "DUPLICATE", `another delivery for this pane is running (pid ${holder ?? "unknown"}); not typed: ${prompt}`);
      }
      holdsPane = true;
      record("waiting");
    }

    // What is typed: the prompt itself within the inline limit; a longer one goes
    // whole into a brief file, and its head and the brief's path are typed.
    let line = prompt;
    if (prompt.length > INLINE_PROMPT_LIMIT) {
      const name = `delivery-${deliveryKey(pane)}`;
      const at = Date.now();
      const tooLong = (why: string): never =>
        finish(EXIT_NOT_SENT, "NOT_SENT", `${why}; a typed prompt may be at most ${INLINE_PROMPT_LIMIT} characters, so nothing was typed: ${prompt}`);
      const checked = inlinePrompt(prompt, briefPathFor(state, name, at, BRIEF_ATTEMPTS));
      if (!checked.ok) return tooLong(checked.error);
      let briefPath: string | null;
      try {
        mkdirSync(join(state, "prompts"), { recursive: true });
        briefPath = claimBriefPath(state, name, at, (path) => createOnce(path, prompt));
      } catch (err) {
        return finish(EXIT_FAILED, "FAILED", `could not write the brief: ${err instanceof Error ? err.message : String(err)}; nothing typed: ${prompt}`);
      }
      if (briefPath === null) return finish(EXIT_FAILED, "FAILED", `every brief name for ${pane} was taken; nothing typed: ${prompt}`);
      const inline = inlinePrompt(prompt, briefPath);
      if (!inline.ok) return tooLong(inline.error);
      line = inline.line;
      log(`${pane} BRIEF: the prompt is ${prompt.length} characters, over ${INLINE_PROMPT_LIMIT}; written whole to ${briefPath}`);
    }

    /** True when the pane is still the one this stage was started for and shows that claude -w refused to start. */
    const showsRefusal = (): boolean => {
      if (expectWitness !== undefined && !io.checkInput(pane, expectWitness, { needAgent: false }).ok) return false;
      const r = io.read(pane, { lines: SCREEN_LINES, source: "recent" });
      return r.ok && screenShowsTrustError(r.text, trustAfter);
    };
    const gone = (why: string): never => {
      // A refused start runs for a moment, so Claude Code can be seen in the pane and leave before the screen is read again.
      if (!typed && showsRefusal()) return untrusted();
      return finish(EXIT_GONE, "GONE", `${why}; ${typed ? "nothing more typed" : "not typed"}: ${prompt}`);
    };
    // A multiplexer that gave no usable answer is not a closed pane: the pane may
    // still be there, so this is logged as a failure and the prompt is kept.
    const failed = (why: string): never => finish(EXIT_FAILED, "FAILED", `${why}; nothing more typed: ${prompt}`);
    const untrusted = (): never => {
      freeCheckoutLock();
      const dir = io.cwd(pane) ?? "the checkout";
      return finish(
        EXIT_UNTRUSTED,
        "UNTRUSTED",
        `Claude Code has not been trusted in ${dir}, so claude -w refused to start. ` +
          `Run \`claude\` once in ${dir}, accept the trust dialog, then start again; not typed: ${prompt}`,
      );
    };
    /** Obeys a cancel marker naming this stage, until the prompt's text has gone out. */
    const checkCancel = (): void => {
      if (files === null || typed) return;
      if (parseCancelMarker(readOrNull(files.cancel)) !== process.pid) return;
      finish(EXIT_CANCELLED, "CANCELLED", `stopped by --cancel-deliver before anything was typed; not typed: ${prompt}`);
    };

    const progress: ProgressClock = { startedAt, lastAt: null };
    const progressLine = (waiting: string): void => {
      const now = Date.now();
      if (!progressDue(progress, now)) return;
      progress.lastAt = now;
      log(`${pane} WAITING ${Math.round((now - startedAt) / 1000)}s: ${waiting}`);
    };

    /**
     * The pane is still the one this stage was started for: null when it is, or
     * why the multiplexer gave no usable answer. A closed or replaced pane is GONE.
     * Both multiplexers address input by pane id alone and a server restart
     * reuses ids, so the witness is read again right before each input.
     */
    const paneCheck = (needAgent: boolean): string | null => {
      if (expectWitness !== undefined) {
        const check = io.checkInput(pane, expectWitness, { needAgent });
        if (check.ok) return null;
        if (check.reason === "failed") return `${mux} gave no usable answer for the pane: ${check.detail}`;
        return gone(check.detail);
      }
      // Without a witness to check, a pane counts as closed only when the pane list no longer has it.
      if (needAgent || io.witness(pane) !== null) return null;
      const live = io.livePanes();
      if (live.ok && !live.panes.has(pane)) gone("the pane closed before Claude Code was ready");
      return live.ok ? `${mux} named ${pane} in its pane list but gave no witness for it` : live.error;
    };
    /** Whether the multiplexer reports a session in the pane that is not the one bound to this stage's claim. */
    const otherSession = (): boolean => {
      if (claim === undefined) return false;
      const seen = io.agent(pane);
      if (seen.kind !== "agent" || seen.session === null) return false;
      const bound = readIdentity(store, claim);
      return bound !== null && seen.session !== bound.sessionId && !bound.previousIds.includes(seen.session);
    };
    /**
     * The checks right before an input, retried while the pane check gets no
     * usable answer or the pane shows another session; nothing is sent
     * meanwhile. A /clear changes the session's id before its record follows, so
     * only an id that stays unknown to the record is another session.
     */
    const requireWitness = (): void => {
      const until = Date.now() + CHECK_RETRY_MS;
      for (;;) {
        checkCancel();
        const why = paneCheck(true);
        if (why === null && !otherSession()) return;
        if (Date.now() >= until) {
          if (why === null) gone("another session runs in the pane");
          failed(`pane check failed: ${why}`);
        }
        Bun.sleepSync(RETRY_PAUSE_MS);
      }
    };
    /** The recent screen after typing, retried while unreadable; null with the last error when it never could be read. */
    const screenRetrying = (): { screen: string } | { screen: null; error: string } => {
      const until = Date.now() + POST_TYPE_READ_RETRY_MS;
      for (;;) {
        const r = io.read(pane, { lines: SCREEN_LINES, source: "recent" });
        if (r.ok) return { screen: r.text.trim() };
        if (r.gone) gone(r.error);
        if (Date.now() >= until) return { screen: null, error: r.error };
        Bun.sleepSync(RETRY_PAUSE_MS);
      }
    };
    /** A send that failed stops the stage, so nothing reports SENT for text that never went. */
    const sent = (r: Result): void => {
      if (r.ok) return;
      if (r.gone) gone(r.error);
      failed(r.error);
    };

    // The readiness evidence, kept from one wait to the next where a wait continues the last.
    let ready: ReadyState = { restSince: null };
    /** Whether the input box was seen with nothing typed in it right before the last text went. */
    let boxWasEmpty = false;

    /**
     * Waits until the agent is ready by deliver-core's rule, or until `until`:
     * "agent" when it has been at rest for the settle time with its input box
     * shown, "screen" when the screen overrode a "working" that did not end,
     * null when `until` passed first. `lastWaiting` then says why. A pane check
     * with no usable answer is retried until it has failed for CHECK_RETRY_MS in
     * a row; an unreadable screen only delays readiness. Once an agent has been
     * seen in the pane, a pane with no agent means Claude Code exited: GONE.
     * `continues`: the evidence the previous wait gathered still counts.
     */
    let lastWaiting = "";
    const awaitReady = (until: number, agentSeenBefore: boolean, continues = false, pollMs = READY_POLL_MS): "agent" | "screen" | null => {
      if (!continues) ready = { restSince: null };
      let agentSeen = agentSeenBefore;
      let checkFailingSince: number | null = null;
      for (;;) {
        if (Date.now() > until) return null;
        checkCancel();
        let waiting: string;
        const why = paneCheck(false);
        if (why !== null) {
          const now = Date.now();
          checkFailingSince ??= now;
          if (now - checkFailingSince >= CHECK_RETRY_MS) failed(`pane check failed: ${why}`);
          waiting = `pane check failed: ${why}`;
        } else {
          checkFailingSince = null;
          const r = io.read(pane, { lines: SCREEN_LINES, source: "recent" });
          if (!r.ok && r.gone) gone(r.error);
          const screen = r.ok ? r.text.trim() : null;
          if (screen !== null && screenShowsTrustError(screen, trustAfter)) untrusted();
          const outcome = io.agentWait(pane, ["idle", "done"], pollMs);
          if (outcome === "gone") return gone("the pane closed before Claude Code was ready");
          if (outcome === "no-agent" && agentSeen) return gone("Claude Code no longer runs in the pane");
          if (outcome === "reached" || outcome === "timeout") agentSeen = true;
          // Not at rest: which state it is in decides whether the screen may override it.
          const seen = outcome === "timeout" ? io.agent(pane) : null;
          if (seen?.kind === "gone") return gone("the pane closed before Claude Code was ready");
          const status = seen === null ? undefined : seen.kind === "agent" ? seen.status : null;
          const verdict = readinessStep(ready, { at: Date.now(), rest: restSampleOf(outcome, status), screen, screenError: r.ok ? null : r.error });
          ready = verdict.state;
          if (verdict.ready) return verdict.via;
          waiting = verdict.waiting;
        }
        lastWaiting = waiting;
        progressLine(waiting);
        Bun.sleepSync(500);
      }
    };

    // A session past its start-up was at rest when it was given to this stage, so it gets the short wait.
    if (awaitReady(startedAt + (pastStart === true ? AT_REST_BEFORE_TYPING_MS : DELIVER_DEADLINE_MS), false) === null) return finish(EXIT_TIMEOUT, "TIMEOUT", `Claude Code never became ready; not typed: ${prompt}`);

    // Everything the typed line does is finished: the next start in this checkout may go.
    freeCheckoutLock();
    if (!prompt) return finish(0, "READY", "Claude Code is up; no prompt to type");

    // The launch types `/color <colour>` into the same TUI right after it starts.
    // A prompt typed while that runs is dropped with nothing on screen, so the
    // first delivery into a new pane waits for its acknowledgement (capped, in
    // case none comes), then for the agent to be ready again after that turn
    // (capped too: typeOnce still waits right before the text goes). A session
    // past its start-up has long acknowledged it, and the line may have scrolled away.
    if (pastStart !== true) {
      const colourBy = Date.now() + 30_000;
      while (Date.now() < colourBy) {
        checkCancel();
        const r = io.read(pane, { lines: SCREEN_LINES, source: "recent" });
        if (!r.ok && r.gone) gone(r.error);
        if (r.ok && r.text.includes("Session color set")) break;
        progressLine("waiting for the colour acknowledgement");
        Bun.sleepSync(500);
      }
      awaitReady(colourBy + 10_000, true);
    }

    const store = storeContext();
    /** The session bound to this start's claim; null without a claim, or when no record names one in time. */
    const boundSession = (): string | null => {
      if (claim === undefined) return null;
      const until = Date.now() + SESSION_ID_WAIT_MS;
      for (;;) {
        const id = readIdentity(store, claim)?.sessionId ?? null;
        if (id !== null || Date.now() >= until) return id;
        checkCancel();
        progressLine("waiting for the session's record");
        Bun.sleepSync(READY_POLL_MS);
        // Nobody watched the session meanwhile, so what it showed before no longer counts.
        ready = { restSince: null };
      }
    };
    const sessionId = boundSession();

    /** Whether text is left in the input box; what is left of this line alone is cleared first. */
    const leftNow = (): boolean | null => {
      const r = leftInInput(io, pane, line, () => paneCheck(true) === null, boxWasEmpty);
      return "gone" in r ? gone(r.gone) : r.left;
    };

    // A failed send is never retried: whether any of it reached the pane is
    // unknown, so the stage stops as GONE or FAILED and the prompt is kept.
    // A session that started a turn since it was ready (a hook, a message from
    // another session) would queue the prompt as a message, so it must be ready
    // again right before the text goes, by the same rule, continuing the evidence
    // of the last wait. Returns what `landed` compares against, read after that
    // wait: a turn that ends during it leaves `done` and a changed screen behind,
    // and neither may count as the prompt's own turn. `mark` is where the
    // session's transcript ended just before the text went.
    const typeOnce = (): { wasDone: boolean; before: string; via: "agent" | "screen"; mark: TranscriptMark | null } => {
      const via = awaitReady(Date.now() + AT_REST_BEFORE_TYPING_MS, true, true, AT_REST_POLL_MS);
      if (via === null && typed) {
        const why = `the first copy never reached the input box, and the session was not at rest for a second one (${lastWaiting})`;
        return finish(EXIT_NOT_SENT, "NOT_SENT", `${why}; not submitted, not typed again: ${line}`, leftNow());
      }
      if (via === null) return finish(EXIT_TIMEOUT, "TIMEOUT", `the session was not at rest when the prompt was due (${lastWaiting}); not typed: ${line}`);
      const wasDone = io.finishedTurn(pane);
      requireWitness();
      // Read after the pane check, which can retry for a while: a person may type meanwhile.
      const before = recentScreen(io, pane);
      boxWasEmpty = inputBoxUntyped(before);
      // Without this note a stage stopped at its caller's time limit reads as one that typed nothing.
      if (!record("typing")) return finish(EXIT_FAILED, "FAILED", `could not note that typing begins; ${typed ? "nothing more typed" : "nothing typed"}: ${line}`);
      checkCancel();
      const mark = sessionId === null ? null : markTranscript(store.claudeConfigDir, sessionId);
      const r = io.sendText(pane, line);
      typed = true;
      record("typed");
      sent(r);
      Bun.sleepSync(2000);
      return { wasDone, before, via, mark };
    };
    /** How much of the line the input box shows now; null when the screen could not be read. */
    const holdNow = (): InputHold | null => {
      const s = screenRetrying();
      return s.screen === null ? null : holdForEnter(s.screen, line, boxWasEmpty);
    };
    /** The same right after typing, looked at again for a moment while the screen shows no input box. */
    const holdAfterTyping = (): InputHold | null => {
      const until = Date.now() + UNSEEN_BOX_WAIT_MS;
      for (;;) {
        const hold = holdNow();
        if (hold !== "unseen" || Date.now() >= until) return hold;
        Bun.sleepSync(RETRY_PAUSE_MS);
      }
    };

    // Enter goes only once the input box holds the line and nothing beside it. A copy
    // none of which reached the box was dropped, and only that is typed once
    // more; a part of one is never submitted, and neither is a line typed when
    // the screen cannot be read or shows no input box.
    let first = typeOnce();
    let hold = holdAfterTyping();
    const retyped = hold === "none";
    if (retyped) {
      first = typeOnce();
      hold = holdAfterTyping();
    }
    if (hold === "unseen") {
      return finish(EXIT_NOT_SENT, "NOT_SENT", `no input box was on the screen after typing; not submitted, not typed again: ${line}`, null);
    }
    if (hold !== "whole") {
      const unread = hold === null ? " (the screen could not be read)" : "";
      return finish(EXIT_NOT_SENT, "NOT_SENT", `input box does not hold the whole prompt${unread}; not submitted, not typed again: ${line}`, leftNow());
    }
    requireWitness();
    sent(io.sendKeys(pane, ["enter"]));

    // The transcript proves the prompt was taken, so it is asked first: a dialog
    // on screen by now may be one the prompt opened, and another Enter would
    // answer it. A line that is still in the input box gets one more Enter,
    // never another copy; an unreadable screen or a blocked agent gets neither.
    const { mark } = first;
    const takenWithin = (timeoutMs: number): boolean => mark !== null && awaitTaken(mark, line, { timeoutMs }) === "taken";
    if (mark === null) Bun.sleepSync(AFTER_ENTER_MS);
    let inTranscript = takenWithin(AFTER_ENTER_MS);
    let secondEnter = false;
    if (!inTranscript) {
      if (holdNow() === "whole") {
        requireWitness();
        const seen = io.agent(pane);
        secondEnter = seen.kind === "agent" && seen.status !== "blocked";
        if (secondEnter) sent(io.sendKeys(pane, ["enter"]));
      }
      inTranscript = takenWithin(TAKEN_WAIT_MS);
    }

    // Without that proof the screen judges. With the agent's own state overridden
    // by the screen, that state cannot be a sign of anything.
    if (inTranscript || io.landed(pane, line, first.before, first.wasDone, { screenOnly: first.via === "screen" })) {
      const notes = inTranscript ? [] : ["screen only"];
      if (retyped) notes.push("retyped once: the first copy was dropped");
      else if (secondEnter) notes.push("needed a second Enter");
      return finish(0, notes.length === 0 ? "SENT" : `SENT (${notes.join("; ")})`, line);
    }

    // Typing again could run the prompt twice, so a copy that was submitted is never retyped.
    const last = screenRetrying();
    const reason =
      last.screen === null
        ? `the screen could not be read after Enter (${last.error}), so nothing shows Claude Code took the prompt; read the pane before typing it again`
        : inputHolds(last.screen, line) === "whole"
          ? `the prompt is still in the input box after ${secondEnter ? "a second" : "an"} Enter`
          : "Claude Code was not seen taking the prompt: its head does not show above the input box";
    return finish(EXIT_UNCONFIRMED, "UNCONFIRMED", `${reason}; not typed again: ${line}`);
  }
}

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

/** A file's text, or null when it cannot be read. */
function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

// --- --cancel-deliver ---------------------------------------------------------------

/**
 * The files a delivery to `pane` may have, in the order to look: by the pane's
 * witness, then by its id, for a stage that was given no witness. A pane with
 * no witness to be had, such as one whose id changed, is looked up by the id
 * its stage recorded.
 */
function deliveriesTo(pane: string): { witnessRead: boolean; deliveries: ReturnType<typeof deliveryPaths>[] } {
  const state = resolveStateDir();
  const byId = deliveryPaths(state, pane);
  const witness = paneIO(pane.startsWith("%") ? "tmux" : "herdr").witness(pane);
  if (witness !== null) return { witnessRead: true, deliveries: [deliveryPaths(state, witness), byId] };
  const dir = dirname(byId.state);
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".json"));
  } catch {
    // No delivery has run yet.
  }
  const recorded = names.flatMap((name) => {
    const base = join(dir, name.slice(0, -".json".length));
    const files = { lock: `${base}.lock`, cancel: `${base}.cancel`, state: `${base}.json` };
    return files.state !== byId.state && parseDeliveryState(readOrNull(files.state))?.pane === pane ? [files] : [];
  });
  return { witnessRead: false, deliveries: [byId, ...recorded] };
}

/**
 * Stops the pane's delivery before it types, and answers only once the stage
 * has exited, from the stage's own final record: a "type it by hand" answer
 * and a copy typed by the stage can never both happen.
 */
function cancelDeliver(pane: string): never {
  const answer = (a: { code: number; view: Record<string, unknown> }): never => {
    console.log(JSON.stringify(a.view, null, 2));
    process.exit(a.code);
  };

  /** The live stage that holds `lock`, or null. */
  const holderOf = (lock: string): number | null => {
    const infoFile = join(lock, "info.json");
    // A lock directory whose info is not written yet belongs to a stage between its two steps.
    let holder = lockInfoPid(readOrNull(infoFile));
    const infoBy = Date.now() + 1_000;
    while (holder === null && existsSync(lock) && Date.now() < infoBy) {
      Bun.sleepSync(100);
      holder = lockInfoPid(readOrNull(infoFile));
    }
    return holder !== null && pidAlive(holder) ? holder : null;
  };
  const { witnessRead, deliveries } = deliveriesTo(pane);
  const running = deliveries.flatMap((files) => {
    const holder = holderOf(files.lock);
    return holder === null ? [] : [{ files, stage: holder }];
  })[0];
  if (running === undefined) {
    const records = deliveries.map((files) => parseDeliveryState(readOrNull(files.state))).filter((record) => record !== null);
    return answer(notRunningAnswer(pane, records.toSorted((a, b) => b.at - a.at)[0] ?? null, witnessRead));
  }
  const { files, stage } = running;
  const infoFile = join(files.lock, "info.json");

  try {
    writeAtomic(files.cancel, String(stage));
  } catch (err) {
    fail(`could not ask the delivery to stop: ${err instanceof Error ? err.message : String(err)}`);
  }
  const stopped = (): boolean => lockInfoPid(readOrNull(infoFile)) !== stage || !pidAlive(stage);
  const waitBy = Date.now() + CANCEL_WAIT_MS;
  while (!stopped() && Date.now() < waitBy) Bun.sleepSync(250);

  const done = stopped();
  const final = parseDeliveryState(readOrNull(files.state));
  rmSync(files.cancel, { force: true });
  return answer(cancelAnswer(pane, stage, final, done));
}

// --- checkout checks -------------------------------------------------------------

function sameDir(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

function resolveCheckout(dirArg: string | undefined): string {
  const base = dirArg !== undefined ? callerPath(dirArg, process.env, process.cwd(), PLUGIN_ROOT) : CALLER_CWD;
  if (!existsSync(base)) fail(`${base} does not exist`);
  const common = run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], base);
  if (!common.ok) fail(`${base} is not inside a git repository: ${common.out}`);
  const checkout = mainCheckoutFromCommonDir(common.out);
  if (checkout === null) fail(`${base} has no main checkout (git common dir: ${common.out})`);
  if (dirArg !== undefined && !sameDir(checkout, base)) {
    fail(`${base} is not a main checkout; the main checkout of that repo is ${checkout}. Pass --dir ${checkout}`);
  }
  return checkout;
}

/**
 * The guards every start shares. Exits 2 when the checkout is off its default
 * branch and 3 when the worktree already exists; returns the branch otherwise.
 */
function checkCheckout(dir: string, name: string): string {
  // `claude -w` builds the worktree from the main checkout's HEAD. A main
  // checkout parked on a feature branch would silently base the work on it.
  const head = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], dir);
  if (!head.ok) fail(`cannot read the branch of ${dir}: ${head.out}`);
  const branch = head.out;
  const originHead = run(["git", "symbolic-ref", "--short", "refs/remotes/origin/HEAD"], dir);
  const defaultBranch = originHead.ok ? originHead.out.replace(/^origin\//, "") : "main";
  if (branch !== defaultBranch) {
    fail(
      `${dir} is on "${branch}", not "${defaultBranch}". The worktree would start from "${branch}". ` +
        `Switch that checkout to ${defaultBranch} first, or pass --dir to another checkout.`,
      EXIT_OFF_DEFAULT_BRANCH,
    );
  }
  const worktree = join(dir, ".claude", "worktrees", name);
  if (existsSync(worktree)) fail(`worktree ${worktree} already exists; resume it in its own window instead`, EXIT_WORKTREE_EXISTS);
  return branch;
}

/** The plugin folders the launch line loads. Exits 1 when one is missing or cannot be typed without quotes. */
function launchPlugins(): string[] {
  const chain = pluginChain(PLUGIN_ROOT);
  if (!chain.ok) fail(`${chain.error}; nothing was opened`);
  return chain.dirs;
}

/** The variables in front of the launch: the claim id, and the state dir when one is set here. */
function launchEnv(claimId: string): Array<readonly [string, string]> {
  const env: Array<readonly [string, string]> = [["ORCHESTRATOR_CLAIM", claimId]];
  const state = process.env.ORCHESTRATOR_STATE_DIR;
  if (state) env.push(["ORCHESTRATOR_STATE_DIR", state]);
  return env;
}

/**
 * The grants of the checkout `dir` for the session of `claim`, its settings file
 * written. One that cannot be written costs the session its grants, not its start.
 */
function giveGrants(dir: string, claim: string): LaunchGrants {
  const given = launchGrants(storeContext(), dir, claim, PLUGIN_ROOT);
  if (given.settings === null) return given;
  try {
    writeLaunchSettings(given.settings);
    return given;
  } catch (err) {
    return { ...given, settings: null, note: `the session starts without the grants of ${dir}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** What a start prints about the grants: nothing unless the user should know something. */
function grantsNote({ note }: LaunchGrants): { grantsNote?: string } {
  return note === null ? {} : { grantsNote: note };
}

function launchSpec(args: StartArgs | PrintLineArgs, claimId: string, pluginDirs: readonly string[], granted: LaunchGrants) {
  return {
    name: args.name,
    colour: args.colour,
    ...(args.model !== undefined ? { model: args.model } : {}),
    ...(args.effort !== undefined ? { effort: args.effort } : {}),
    ...(args.launch !== undefined ? { launch: args.launch } : {}),
    pluginDirs,
    ...(granted.settings !== null ? { settingsFile: granted.settings.path } : {}),
    env: launchEnv(claimId),
  };
}

function storeContext(): StoreContext {
  return { stateDir: resolveStateDir(), claudeConfigDir: claudeConfigDirOf(process.env, process.env.HOME || homedir()) };
}

/** The main checkout of the directory this launcher was called from, or null. */
function ownMainCheckout(): string | null {
  const common = run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], CALLER_CWD);
  return common.ok ? mainCheckoutFromCommonDir(common.out) : null;
}

/**
 * Writes the claim the launched session binds to and returns its id. The parent
 * is this session's own record, if it owns one; the product is that record's,
 * else this launcher's own main checkout. The bound record does not keep that
 * product: it takes the repo its own working directory is in. A child launched
 * by a manager that
 * owns a ticket carries that ticket (`childTicket`); a `--ticket` naming
 * another one exits 1. Any other launch normalises its ticket id against the
 * origin of `lineDir`, the checkout the line runs in. Exits 1 when the claim
 * cannot be written, before anything is typed or printed.
 */
function writeLaunchClaim(args: StartArgs | PrintLineArgs, role: OrchestratorClaim["role"], lineDir: string): string {
  const ctx = storeContext();
  const key = launchKey(randomUUID());
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID?.trim() ?? "";
  const parent = isSessionId(sessionId) ? ownedKey(ctx, sessionId) : null;
  const parentIdentity = parent !== null ? readIdentity(ctx, parent) : null;
  const product = parentIdentity?.product ?? ownMainCheckout() ?? lineDir;
  let ticket: OrchestratorClaim["ticket"] = null;
  let alsoTickets: OrchestratorClaim["alsoTickets"] = [];
  if (role === "child" && parentIdentity?.role === "manager" && parentIdentity.ticket !== null) {
    const inherited = childTicket(args.ticket ?? null, parentIdentity.ticket);
    if (!inherited.ok) fail(inherited.error);
    ticket = inherited.ticket;
  } else if (args.ticket !== undefined) {
    const origin = run(["git", "remote", "get-url", "origin"], lineDir);
    const originRepo = origin.ok ? repoFromRemoteUrl(origin.out) : null;
    ticket = { id: normaliseTicketId(args.ticket, originRepo), url: args.ticketUrl ?? null };
    // A child never writes to the tracker, so only a manager keeps the further tickets.
    if (role === "manager") alsoTickets = (args.alsoTickets ?? []).map((id) => ({ id: normaliseTicketId(id, originRepo), url: null }));
  }
  const claim: OrchestratorClaim = { schema: 1, key, role, name: args.name, ticket, alsoTickets, parent, product, createdAt: Date.now() };
  try {
    writeClaim(ctx, claim);
  } catch (err) {
    fail(`could not write the launch claim: ${err instanceof Error ? err.message : String(err)}`);
  }
  return key;
}

// --- --print-line -------------------------------------------------------------------

function printLine(args: PrintLineArgs): never {
  const dir = resolveCheckout(args.dir);
  const branch = checkCheckout(dir, args.name);
  const pluginDirs = launchPlugins();
  // Validate the line before a claim exists, so a bad value leaves nothing behind.
  try {
    buildChildLine({ ...launchSpec(args, DRY_RUN_CLAIM, pluginDirs, launchGrants(storeContext(), dir, DRY_RUN_CLAIM, PLUGIN_ROOT)), dir });
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
  const claim = writeLaunchClaim(args, "child", dir);
  const granted = giveGrants(dir, claim);
  const line = buildChildLine({ ...launchSpec(args, claim, pluginDirs, granted), dir });
  console.log(JSON.stringify({ dir, branch, name: args.name, colour: args.colour, claim, grants: granted.grants, ...grantsNote(granted), line }, null, 2));
  process.exit(0);
}

// --- stage 1 ----------------------------------------------------------------------

/** Takes the checkout's lock, or exits 6. True when another start held it, so this one had to wait. */
function takeLock(lockPath: string, name: string, noWait: boolean): boolean {
  mkdirSync(join(lockPath, ".."), { recursive: true });
  const waitUntil = Date.now() + LOCK_WAIT_MS;
  const infoFile = join(lockPath, "info.json");
  let waited = false;
  for (;;) {
    try {
      mkdirSync(lockPath); // the atomic step
      heldLock = lockPath;
      writeAtomic(infoFile, JSON.stringify({ pid: process.pid, name, since: Date.now() }));
      return waited;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") fail(`cannot create the lock ${lockPath}: ${String(err)}`);
    }
    let infoText: string | null;
    try {
      infoText = readFileSync(infoFile, "utf8");
    } catch (err) {
      infoText = (err as NodeJS.ErrnoException).code === "ENOENT" ? null : "";
    }
    let lockMtimeMs: number | null;
    try {
      lockMtimeMs = statSync(lockPath).mtimeMs;
    } catch {
      lockMtimeMs = null;
    }
    if (lockIsStale({ infoText, lockMtimeMs, now: Date.now(), pidAlive })) {
      releaseLock(lockPath); // stale: take it over on the next turn
      continue;
    }
    if (noWait) fail(`another start in this checkout is still running; try again in a minute (lock ${lockPath})`, EXIT_LOCK_BUSY);
    if (Date.now() > waitUntil) fail(`waited 16 minutes for the previous start in this checkout to finish (lock ${lockPath})`, EXIT_LOCK_BUSY);
    waited = true;
    Bun.sleepSync(2000);
  }
}

type Via = Extract<CallerPlace, { ok: true }>["via"];
/**
 * Where the ticket opens. `via`: how the caller's own place was found; null
 * when `--session` named the target instead. Under tmux `target` matches one
 * session exactly, by its id or as `=name`, and `session` is its name.
 */
type OpenAt = { mux: "herdr"; workspace: string; via: Via } | { mux: "tmux"; session: string; target: string; via: Via | null };

/** The session with tmux's id `id` as a target; the id stands in for a name that cannot be read. */
function inSession(id: string, via: Via): OpenAt {
  const named = run(["tmux", "display-message", "-p", "-t", `${id}:`, "#{session_name}"], undefined, TMUX_TIMEOUT_MS);
  return { mux: "tmux", session: named.ok && named.out !== "" ? named.out : id, target: id, via };
}

type Refusal = { ok: false; error: string; code: number };

function refusal(error: string, code = EXIT_BAD_INPUT): Refusal {
  return { ok: false, error, code };
}

/** Where this start opens. Refused with 11 when that rests on the caller's own place and the place is not known. */
function openAt(args: StartArgs): { ok: true; at: OpenAt } | Refusal {
  const home = process.env.HOME || homedir();
  const deps = placeDeps(process.env, { home, budgetMs: PLACE_BUDGET_MS });
  const place = callerPlace(process.env, deps);
  // --session names the target itself, so only a start without it needs the caller's place.
  if (!place.ok && place.reason !== "none" && args.session === undefined) return refusal(`${place.error}; nothing was opened`, EXIT_NO_PLACE);
  const resolved = resolveMux(process.env, place, { home, stateDir: resolveStateDir() });
  const start = chooseStartMux({
    session: resolved.session,
    windows: resolved.windows,
    named: args.session !== undefined,
    forced: Boolean(process.env.ORCHESTRATOR_MULTIPLEXER),
  });
  if (!start.ok) return refusal(start.error);
  if (args.session !== undefined) return { ok: true, at: { mux: "tmux", session: args.session, target: `=${args.session}`, via: null } };
  if (!place.ok) return refusal(place.error);
  if (start.mux === "herdr") {
    return place.mux === "herdr" ? { ok: true, at: { mux: "herdr", workspace: place.workspace, via: place.via } } : refusal(HERDR_FROM_TMUX, EXIT_NO_PLACE);
  }
  if (place.mux === "tmux") return { ok: true, at: inSession(place.session, place.via) };
  // This session runs in herdr inside tmux and the stored choice is tmux: the
  // window opens in the outer tmux, in the session `$TMUX` names when the pane's
  // window is linked into several.
  const rows = deps.tmuxRows(process.env.TMUX_PANE ?? "");
  const outer = "error" in rows ? undefined : rows.length === 1 ? rows[0] : rows.find((row) => row.session === `$${process.env.TMUX?.split(",")[2]}`);
  if (outer === undefined) {
    const why = "error" in rows ? ` (${rows.error})` : "";
    return refusal(`tmux is your stored choice for new ticket windows, but the tmux session around this herdr was not found${why}; nothing was opened`, EXIT_NO_PLACE);
  }
  return { ok: true, at: inSession(outer.session, "variable") };
}

function tmuxOpenArgv({ session, target }: { session: string; target: string }, hasSession: boolean, name: string, dir: string): string[] {
  // `-d` keeps the user's focus where it is: keys they type must not land in the line being typed here.
  return hasSession
    ? ["tmux", "new-window", "-d", "-t", `${target}:`, "-n", name, "-c", dir, "-P", "-F", "#{pane_id}"]
    : ["tmux", "new-session", "-d", "-s", session, "-n", name, "-c", dir, "-P", "-F", "#{pane_id}"];
}

type OpenPlan = { at: OpenAt; hasSession: boolean; openArgv: string[] };

/** The command that opens the ticket at the place `found`, or why it cannot. Only a session that --session names may be created. */
function planOpen(args: StartArgs, dir: string, found: ReturnType<typeof openAt>): ({ ok: true } & OpenPlan) | Refusal {
  if (!found.ok) return found;
  const { at } = found;
  if (at.mux === "herdr") return { ok: true, at, hasSession: true, openArgv: buildHerdrTabCreate({ dir, name: args.name, workspace: at.workspace }) };
  const has = run(["tmux", "has-session", "-t", at.target], undefined, TMUX_TIMEOUT_MS);
  if (!has.ok && args.session === undefined) {
    return refusal(`tmux did not confirm this session's own tmux session ${at.session}${has.out === "" ? "" : ` (${has.out})`}; nothing was opened`);
  }
  return { ok: true, at, hasSession: has.ok, openArgv: tmuxOpenArgv(at, has.ok, args.name, dir) };
}

/** Opens the tab and returns its tab id and pane id. */
function openHerdrTab(argv: string[]): { tabId: string; pane: string } {
  // One call only: repeating a failed create could open a second tab.
  const created = herdr(argv.slice(1));
  if (!created.ok) fail(`herdr could not open the tab: ${created.timedOut ? `no answer within ${HERDR_TIMEOUT_MS} ms` : created.stderr.trim()}`);
  const tab = parseHerdrTabCreate(created.stdout);
  if (tab === null || tab.tabId === "") fail(`herdr opened a tab but its answer did not name it: ${created.stdout.trim()}`);
  // An empty root pane id names no pane; look the tab's pane up instead.
  if (tab.paneId !== null && tab.paneId !== "") return { tabId: tab.tabId, pane: tab.paneId };
  const panes = herdrJson(["pane", "list"]);
  const pane = panes.ok ? herdrPaneOfTab(panes.out, tab.tabId) : null;
  if (pane === null) fail(`herdr opened tab ${tab.tabId} but no pane of it was found`);
  return { tabId: tab.tabId, pane };
}

/** The text of the file --ticket-text-file names, or null without the flag. Exits 1 when it cannot be read. */
function readTicketText(args: StartArgs): string | null {
  if (args.ticketTextFile === undefined) return null;
  const path = callerPath(args.ticketTextFile, process.env, process.cwd(), PLUGIN_ROOT);
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    fail(`cannot read --ticket-text-file ${path}: ${err instanceof Error ? err.message : String(err)}; nothing was opened`);
  }
}

function start(args: StartArgs): never {
  const prompt = checkPrompt(args.prompt, args.managementOnly === true);
  if (!prompt.ok) fail(`${prompt.error}; nothing was opened`);
  const ticketText = readTicketText(args);
  const pluginDirs = launchPlugins();
  const found = openAt(args);
  if (!found.ok) fail(found.error, found.code);
  const dir = resolveCheckout(args.dir);
  const branch = checkCheckout(dir, args.name);

  let granted = launchGrants(storeContext(), dir, DRY_RUN_CLAIM, PLUGIN_ROOT);
  let line: string;
  try {
    line = buildLaunchLine(launchSpec(args, DRY_RUN_CLAIM, pluginDirs, granted));
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
  const state = resolveStateDir();
  const lockPath = lockPathFor(state, dir);
  const logFile = join(state, "ticket-window.log");

  let plan = planOpen(args, dir, found);
  if (!plan.ok) fail(plan.error, plan.code);

  if (args.dryRun) {
    const { at, openArgv } = plan;
    const { mux } = at;
    const typeArgv =
      mux === "tmux"
        ? [
            ["tmux", "send-keys", "-t", "<pane>", "-l", line],
            ["tmux", "send-keys", "-t", "<pane>", "Enter"],
          ]
        : [buildHerdrRun("<pane>", line)];
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          multiplexer: mux,
          session: at.mux === "tmux" ? at.session : null,
          workspace: at.mux === "herdr" ? at.workspace : null,
          via: at.via,
          ...(mux === "tmux" ? { window: args.name } : { tab: null }),
          dir,
          branch,
          name: args.name,
          colour: args.colour,
          claim: DRY_RUN_CLAIM,
          ...grantsNote(granted),
          line,
          prompt: args.prompt || null,
          lock: lockPath,
          log: logFile,
          commands: [openArgv, ...typeArgv],
        },
        null,
        2,
      ),
    );
    process.exit(0);
  }

  // The claim exists before the line is typed; the line carries its id.
  const claim = writeLaunchClaim(args, "manager", dir);
  granted = giveGrants(dir, claim);
  line = buildLaunchLine(launchSpec(args, claim, pluginDirs, granted));
  const briefPath = join(state, "briefs", `${claim}.md`);
  const written = [claimPath(storeContext(), claim), launchSettingsPath(state, claim), briefPath];
  dropClaim = () => {
    for (const path of written) {
      try {
        rmSync(path, { force: true });
      } catch {
        // The caller is reporting why the start failed; this must not replace it.
      }
    }
  };
  if (ticketText !== null) {
    try {
      writeAtomic(briefPath, ticketText);
    } catch (err) {
      fail(`could not keep the ticket's text: ${err instanceof Error ? err.message : String(err)}; nothing was opened`);
    }
  }

  const waited = takeLock(lockPath, args.name, args.noWait);
  // Another start may have ended between the first check and the lock, also when
  // the lock was free, and left the same worktree or another branch.
  checkCheckout(dir, args.name);
  // The wait can last minutes, in which this session's pane may have moved or closed.
  if (waited && args.session === undefined) {
    plan = planOpen(args, dir, openAt(args));
    if (!plan.ok) {
      const nothing = plan.error.includes("nothing was opened") ? "" : "; nothing was opened";
      fail(`after waiting for the checkout's lock: ${plan.error}${nothing}`, EXIT_NO_PLACE);
    }
  }
  const { at, hasSession, openArgv } = plan;
  const { mux, via } = at;
  const io = paneIO(mux);
  const session = at.mux === "tmux" ? at.session : null;
  const workspace = at.mux === "herdr" ? at.workspace : null;

  let pane: string;
  let tabId: string | null = null;
  if (mux === "tmux") {
    const created = run(openArgv);
    if (!created.ok) fail(`tmux could not open the window: ${created.out}`);
    pane = created.out;
  } else {
    const tab = openHerdrTab(openArgv);
    pane = tab.pane;
    tabId = tab.tabId;
  }
  dropClaim = undefined;
  const where = mux === "tmux" ? `${session}, pane ${pane}` : `herdr tab ${tabId}, pane ${pane}`;

  // Stage 2 never runs without knowing which witness this pane shows.
  const witness = io.witness(pane);
  if (witness === null) fail(`window opened (${where}) but ${mux} did not name the pane's witness; nothing was typed`);

  // Wait for the shell to be ready before typing. A login shell queries the
  // terminal (OSC 11 / DA) while it starts, and those reads eat typeahead: the
  // text survives but its Enter does not. Ready = the screen is non-empty and
  // unchanged for 700 ms, i.e. the prompt is drawn.
  let last = "";
  let stableSince = 0;
  const deadline = Date.now() + SHELL_READY_DEADLINE_MS;
  for (;;) {
    const visible = io.read(pane, { lines: 0, source: "visible" });
    const screen = visible.ok ? visible.text.trim() : "";
    const now = Date.now();
    if (screen !== last) {
      last = screen;
      stableSince = now;
    } else if (screen !== "" && now - stableSince >= 700) {
      break;
    }
    if (now > deadline) fail(`window opened (${where}) but its shell never became ready; nothing was typed`);
    Bun.sleepSync(100);
  }

  const typed = io.runLine(pane, line);
  if (!typed.ok) fail(`window opened (${where}) but typing the command failed: ${typed.error}`);

  // Stage 2, detached: type the prompt once Claude Code is up.
  const child = Bun.spawn(
    [
      process.execPath,
      "--env-file=/dev/null",
      "--config=/dev/null",
      import.meta.path,
      "--deliver-to",
      pane,
      "--mux",
      mux,
      "--prompt",
      args.prompt,
      "--lock",
      lockPath,
      "--expect-witness",
      witness,
      "--claim",
      claim,
    ],
    { stdio: ["ignore", "ignore", "ignore"], detached: true, cwd: CALLER_CWD, env: { ...process.env, PWD: CALLER_CWD } },
  );
  child.unref();
  // From here the lock belongs to stage 2; its pid is what a waiting start checks.
  handLockTo(lockPath, child.pid, args.name);
  heldLock = undefined;

  console.log(
    JSON.stringify(
      {
        multiplexer: mux,
        session,
        workspace,
        via,
        ...(mux === "tmux" ? { window: args.name } : { tab: tabId }),
        pane,
        dir,
        sessionCreated: !hasSession,
        claim,
        ...grantsNote(granted),
        typed: line,
        prompt: args.prompt || null,
        log: logFile,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}
