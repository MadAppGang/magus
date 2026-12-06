#!/usr/bin/env bun
// Opens a ticket window at a repo's main checkout, a tmux window or a herdr
// tab, and types one line into its shell:
//
//   git pull --ff-only && { ! command -v magus … || magus sync || echo …; } && <launch>
//
// <launch> defaults to a Claude Code session in a new worktree named --name:
//
//   CLAUDE_WT_NAME=<name> CLAUDE_WT_COLOUR=<colour> claude -w <name> -n <name> [--model M] [--effort E] '/color <colour>'
//
// --launch, or ORCHESTRATOR_LAUNCH, replaces it with `<launch> <name> <colour> [-- <claude flags>]`.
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
//   bun ticket-window.ts --name <slug> --colour <colour> [--prompt <text>]
//       [--dir <main checkout>] [--session <tmux session>] [--ticket <id>] [--ticket-url <url>]
//       [--also-ticket <id>[,<id>…]]
//       [--model <id>] [--effort <level>] [--launch <command>] [--no-wait] [--dry-run]
//   bun ticket-window.ts --print-line --name <slug> --colour <colour>
//       [--dir <main checkout>] [--ticket <id>] [--ticket-url <url>] [--also-ticket <id>[,<id>…]]
//       [--model <id>] [--effort <level>] [--launch <command>]
//
//   --name        lower-case letters, digits, . _ -; starts with a letter or digit; at most 48 characters
//   --colour      (or --color) red blue green yellow purple orange pink cyan default
//   --ticket      the ticket the session works: '#229', '229', 'owner/repo#229', 'ABC-7' (quote it:
//                 an unquoted # starts a shell comment); a bare number becomes owner/repo#N from
//                 the checkout's origin
//   --ticket-url  the ticket's https URL
//   --also-ticket further tickets a manager works on the same branch, up to 5, comma-separated, each
//                 in the --ticket form; recorded in the claim, so the manager may comment on them too
//   --prompt     typed into Claude Code once it is up, by a detached second stage
//   --dir         a repo's main checkout; defaults to the main checkout of the current directory
//   --session     tmux only: session for the new window; defaults to the current one; created when missing
//   --no-wait     exit 6 at once when another start in the same checkout holds the lock
//   --dry-run     print what would be done, with the commands; opens nothing, takes no lock and
//                 writes no claim (the line shows ORCHESTRATOR_CLAIM='l-dry-run')
//   --print-line  run the checkout checks, write the child's claim and print, as JSON, the line
//                 that starts a child session in another pane: cd '<dir>' && git pull --ff-only
//                 && { magus sync, where magus is installed } && <launch>, with the claim id.
//                 Opens nothing, takes no lock, needs no multiplexer
//
// The multiplexer: ORCHESTRATOR_MULTIPLEXER=tmux|herdr decides when set. Else
// the ticket opens where this session runs (herdr when HERDR_ENV=1 and
// HERDR_PANE_ID are set and that pane hosts this process, else tmux when TMUX
// is set), unless the answer stored by orch-config.ts picks the other one in an
// ambiguous case: herdr inside tmux, or tmux with herdr installed. Under herdr
// the ticket opens in a new tab, without taking the focus: in the caller's
// workspace, or from tmux in HERDR_WORKSPACE_ID, else the focused workspace.
//
// Exit codes:
//   0  opened (or, with --dry-run, would open; with --print-line, printed)
//   1  bad input, not inside tmux or herdr, --session under herdr, a tmux, herdr or git error,
//      no herdr server for a stored herdr choice, or the claim could not be
//      written (nothing is typed or printed then)
//   2  the main checkout is not on its default branch (the worktree would start from it)
//   3  the worktree already exists
//   6  the checkout's lock is busy (--no-wait, or 16 minutes of waiting)
//
// One start at a time per checkout: `git pull`, `magus sync` and the worktree
// creation all touch the same main checkout. A lock directory under the state
// dir (ORCHESTRATOR_STATE_DIR, else ~/.claude/orchestrator) is taken before the
// window opens and released by the second stage once Claude Code is up, or on
// TIMEOUT, GONE, UNTRUSTED or FAILED. The second stage records one outcome per start in
// ticket-window.log in the same directory:
//
//   SENT                          the prompt landed: its head shows above the input box
//   SENT (needed a second Enter)  it landed after one more Enter
//   SENT (retyped once: …)        none of the first copy reached the input box; a second copy was typed
//   NOT_SENT                      the input box did not hold the whole prompt (cleared, Enter never
//                                 pressed), the prompt is over the 600-character inline limit even
//                                 with its brief moved to a file, or the screen never showed it taken;
//                                 never typed again
//   READY                         Claude Code is up; there was no prompt to type
//   TIMEOUT, GONE, UNTRUSTED      Claude Code never came up in the pane, or GONE: the pane closed
//   TIMEOUT (… when the prompt was due)  Claude Code was up but not ready again within 30 s; not typed
//   FAILED                       the multiplexer gave no usable answer for 30 s, a send failed on a
//                                 pane still there, or the stage stopped on an error; nothing more is typed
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
// [--trust-after <text>] [--expect-witness <w>] [--past-start] runs the second
// stage. A refusal to start counts only after the last occurrence of
// --trust-after on screen. With --expect-witness, the pane must still show that
// witness (herdr's terminal id, or tmux `<pane_id>:<pane_pid>`) before every
// input, and an agent must still run in it before the prompt and its Enter;
// otherwise nothing more is sent. --past-start: the session is past its
// start-up, so the colour acknowledgement is not waited for. The prompt is
// typed only into an agent that is ready: at rest (idle or done) for 2 s with
// its input box shown, or reported working for 10 s while three reads over 5 s
// show an empty input box and no "esc to interrupt"; blocked never. A prompt
// over 600 characters is written whole to <state dir>/prompts/delivery-<pane
// key>.<epoch ms>.brief.txt and only its head (the text before " — ") is typed
// with the brief's path. A stage with a prompt holds the pane's delivery lock
// (<state dir>/deliveries/) and keeps a record there of whether it typed. Its
// exit codes: 0 sent or ready, 1 FAILED, 4 TIMEOUT, 5 GONE, 7 UNTRUSTED,
// 8 NOT_SENT, 9 DUPLICATE, 10 CANCELLED.
//
//   bun ticket-window.ts --cancel-deliver <pane>
//
// stops the pane's second stage if it has typed nothing yet, waits for it to
// exit, and answers from its final record, as JSON. Never kill the stage
// instead: a killed process can leave a multiplexer call it started still running.
//   0  nothing was typed (cancelled), or no stage was running (`running: false`)
//   3  the prompt was already typed: do not type it again
//   4  the stage stopped without a result, or did not stop within 45 s: read the pane first
//   1  bad input

import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Multiplexer } from "../hooks/lib/mux-core.ts";
import { HERDR_TIMEOUT_MS } from "./lib/herdr-cli.ts";
import { chooseStartMux } from "./lib/mux-choice.ts";
import { BRIEF_ATTEMPTS, INLINE_PROMPT_LIMIT, briefPathFor, claimBriefPath, inlinePrompt } from "./lib/child-pane-core.ts";
import { type PaneIO, type Result, TMUX_TIMEOUT_MS, herdr, herdrJson, paneIO } from "./lib/mux/io.ts";
import { resolveMux } from "./lib/mux/session.ts";
import {
  CANCEL_WAIT_MS,
  CHECK_RETRY_MS,
  type DeliveryPhase,
  type InputHold,
  POST_TYPE_READ_RETRY_MS,
  type ProgressClock,
  type ReadyState,
  RETRY_PAUSE_MS,
  cancelAnswer,
  deliveryKey,
  deliveryPaths,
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
import {
  type DeliverArgs,
  type PrintLineArgs,
  type StartArgs,
  buildChildLine,
  buildHerdrRun,
  buildHerdrTabCreate,
  buildLaunchLine,
  herdrFocusedWorkspace,
  herdrPaneOfTab,
  lockIsStale,
  lockPathFor,
  mainCheckoutFromCommonDir,
  parseArgs,
  parseHerdrPane,
  parseHerdrTabCreate,
  promptStillInInput,
  screenShowsTrustError,
  stateDir,
} from "./lib/window.ts";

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
/** How long the new shell may take to draw its prompt. */
const SHELL_READY_DEADLINE_MS = 15_000;
/** How long one readiness check waits for the agent to be at rest. */
const READY_POLL_MS = 500;
/** How long a prompt waits for a session that is working to be ready again before it is typed. */
const AT_REST_BEFORE_TYPING_MS = 30_000;
/** One poll of that wait. */
const AT_REST_POLL_MS = 1_000;
/** How many lines of screen and scrollback stage 2 reads. */
const SCREEN_LINES = 200;
const NO_HERDR_SERVER =
  "herdr is your stored choice for new ticket windows, but no herdr server answers. Start herdr, or run orch-config.ts multiplexer --set tmux.";

let heldLock: string | undefined;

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
  "usage: --name <slug> --colour <colour> [--prompt <text>] [--dir <main checkout>] [--session <name>]\n" +
  "       [--ticket <id>] [--ticket-url <url>] [--model <id>] [--effort <level>] [--launch <command>] [--no-wait] [--dry-run]\n" +
  "   or: --print-line --name <slug> --colour <colour> [--dir <main checkout>] [--ticket <id>] [--ticket-url <url>]\n" +
  "       [--model <id>] [--effort <level>] [--launch <command>]\n" +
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
if (!parsed.ok) fail(`${parsed.error}\n${USAGE}`);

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
// shows both the first and the last 40 characters of the typed line. A pane is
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
// a screen that still cannot be read after typing never leads to a second copy.
function deliver({ pane, prompt, lock, mux, trustAfter, expectWitness, pastStart }: DeliverArgs): never {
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
  const files = prompt ? deliveryPaths(state, pane) : null;
  let holdsPane = false;
  let typed = false;
  const record = (phase: DeliveryPhase, outcome: string | null = null): void => {
    if (files === null || !holdsPane) return;
    try {
      writeAtomic(files.state, JSON.stringify({ schema: 1, pane, pid: process.pid, phase, typed, outcome, at: Date.now() }));
    } catch {
      // The record is best effort; without it --cancel-deliver says to read the pane first.
    }
  };
  /** Every exit: the outcome line, the final record, both locks freed. */
  const finish = (code: number, label: string, text: string): never => {
    log(`${pane} ${label}: ${text}`);
    record("ended", label);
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

    const gone = (why: string): never => finish(EXIT_GONE, "GONE", `${why}; not typed: ${prompt}`);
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
    /** The pane check right before an input, retried while it gets no usable answer; nothing is sent meanwhile. */
    const requireWitness = (): void => {
      const until = Date.now() + CHECK_RETRY_MS;
      for (;;) {
        checkCancel();
        const why = paneCheck(true);
        if (why === null) return;
        if (Date.now() >= until) failed(`pane check failed: ${why}`);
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

    if (awaitReady(startedAt + DELIVER_DEADLINE_MS, false) === null) return finish(EXIT_TIMEOUT, "TIMEOUT", `Claude Code never became ready; not typed: ${prompt}`);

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

    // A failed send is never retried: whether any of it reached the pane is
    // unknown, so the stage stops as GONE or FAILED and the prompt is kept.
    // A session that started a turn since it was ready (a hook, a message from
    // another session) would queue the prompt as a message, so it must be ready
    // again right before the text goes, by the same rule, continuing the evidence
    // of the last wait. Returns what `landed` compares against, read after that
    // wait: a turn that ends during it leaves `done` and a changed screen behind,
    // and neither may count as the prompt's own turn.
    const typeOnce = (): { wasDone: boolean; before: string; via: "agent" | "screen" } => {
      const via = awaitReady(Date.now() + AT_REST_BEFORE_TYPING_MS, true, true, AT_REST_POLL_MS);
      if (via === null) return finish(EXIT_TIMEOUT, "TIMEOUT", `the session was not at rest when the prompt was due (${lastWaiting}); not typed: ${line}`);
      const baseline = { wasDone: io.finishedTurn(pane), before: recentScreen(io, pane), via };
      requireWitness();
      record("typing");
      checkCancel();
      const r = io.sendText(pane, line);
      typed = true;
      record("typed");
      sent(r);
      Bun.sleepSync(2000);
      return baseline;
    };
    /** How much of the line the input box shows now; null when the screen could not be read. */
    const holdNow = (): InputHold | null => {
      const s = screenRetrying();
      return s.screen === null ? null : inputHolds(s.screen, line);
    };

    // Enter goes only once the input box shows both ends of the line. A copy
    // none of which reached the box was dropped, and only that is typed once
    // more; a part of one, or a screen that cannot be read, is cleared and never
    // submitted.
    let first = typeOnce();
    let hold = holdNow();
    const retyped = hold === "none";
    if (retyped) {
      first = typeOnce();
      hold = holdNow();
    }
    if (hold !== "whole") {
      if (hold !== "none") {
        requireWitness();
        sent(io.clearInput(pane, line.length));
      }
      const unread = hold === null ? " (the screen could not be read)" : "";
      return finish(EXIT_NOT_SENT, "NOT_SENT", `input box does not hold the whole prompt${unread}; not submitted, not typed again: ${line}`);
    }
    requireWitness();
    sent(io.sendKeys(pane, ["enter"]));

    // A prompt still in the input box gets one more Enter, never another copy.
    // An unreadable screen gets neither.
    Bun.sleepSync(3000);
    const afterEnter = screenRetrying();
    const secondEnter = afterEnter.screen !== null && promptStillInInput(afterEnter.screen, line);
    if (secondEnter) {
      requireWitness();
      sent(io.sendKeys(pane, ["enter"]));
    }

    // Only the screen proves the prompt was taken. With the agent's own state
    // overridden by the screen, that state cannot be a sign of anything.
    if (io.landed(pane, line, first.before, first.wasDone, { screenOnly: first.via === "screen" })) {
      if (retyped) return finish(0, "SENT (retyped once: the first copy was dropped)", line);
      return secondEnter ? finish(0, "SENT (needed a second Enter)", line) : finish(0, "SENT", line);
    }

    // Typing again could run the prompt twice, so a copy that was submitted is never retyped.
    const last = screenRetrying();
    const reason =
      last.screen === null
        ? `the screen could not be read after Enter (${last.error}), so nothing shows Claude Code took the prompt; read the pane before typing it again`
        : promptStillInInput(last.screen, line)
          ? `the prompt is still in the input box after ${secondEnter ? "a second" : "an"} Enter`
          : "Claude Code was not seen taking the prompt: its head does not show above the input box";
    return finish(EXIT_NOT_SENT, "NOT_SENT", `${reason}; not typed again: ${line}`);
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
 * Stops the pane's delivery before it types, and answers only once the stage
 * has exited, from the stage's own final record: a "type it by hand" answer
 * and a copy typed by the stage can never both happen.
 */
function cancelDeliver(pane: string): never {
  const files = deliveryPaths(resolveStateDir(), pane);
  const infoFile = join(files.lock, "info.json");
  const answer = (a: { code: number; view: Record<string, unknown> }): never => {
    console.log(JSON.stringify(a.view, null, 2));
    process.exit(a.code);
  };

  // A lock directory whose info is not written yet belongs to a stage between its two steps.
  let holder = lockInfoPid(readOrNull(infoFile));
  const infoBy = Date.now() + 1_000;
  while (holder === null && existsSync(files.lock) && Date.now() < infoBy) {
    Bun.sleepSync(100);
    holder = lockInfoPid(readOrNull(infoFile));
  }
  if (holder === null || !pidAlive(holder)) return answer(notRunningAnswer(pane, parseDeliveryState(readOrNull(files.state))));
  const stage = holder;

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
  const base = dirArg !== undefined ? resolve(dirArg) : process.cwd();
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

/** The variables in front of the launch: the claim id, and the state dir when one is set here. */
function launchEnv(claimId: string): Array<readonly [string, string]> {
  const env: Array<readonly [string, string]> = [["ORCHESTRATOR_CLAIM", claimId]];
  const state = process.env.ORCHESTRATOR_STATE_DIR;
  if (state) env.push(["ORCHESTRATOR_STATE_DIR", state]);
  return env;
}

function launchSpec(args: StartArgs | PrintLineArgs, claimId: string) {
  return {
    name: args.name,
    colour: args.colour,
    ...(args.model !== undefined ? { model: args.model } : {}),
    ...(args.effort !== undefined ? { effort: args.effort } : {}),
    ...(args.launch !== undefined ? { launch: args.launch } : {}),
    env: launchEnv(claimId),
  };
}

function storeContext(): StoreContext {
  return { stateDir: resolveStateDir(), claudeConfigDir: claudeConfigDirOf(process.env, process.env.HOME || homedir()) };
}

/** The main checkout of the directory this launcher runs in, or null. */
function ownMainCheckout(): string | null {
  const common = run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]);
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
  // Validate the line before a claim exists, so a bad value leaves nothing behind.
  try {
    buildChildLine({ ...launchSpec(args, DRY_RUN_CLAIM), dir });
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
  const claim = writeLaunchClaim(args, "child", dir);
  const line = buildChildLine({ ...launchSpec(args, claim), dir });
  console.log(JSON.stringify({ dir, branch, name: args.name, colour: args.colour, claim, line }, null, 2));
  process.exit(0);
}

// --- stage 1 ----------------------------------------------------------------------

function takeLock(lockPath: string, name: string, noWait: boolean): void {
  mkdirSync(join(lockPath, ".."), { recursive: true });
  const waitUntil = Date.now() + LOCK_WAIT_MS;
  const infoFile = join(lockPath, "info.json");
  for (;;) {
    try {
      mkdirSync(lockPath); // the atomic step
      heldLock = lockPath;
      writeAtomic(infoFile, JSON.stringify({ pid: process.pid, name, since: Date.now() }));
      return;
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
    Bun.sleepSync(2000);
  }
}

/** Where this start opens, and whether the session itself runs in tmux. */
function windowMuxFor(args: StartArgs): { mux: Multiplexer; fromTmux: boolean } {
  const resolved = resolveMux(process.env, { home: process.env.HOME || homedir(), stateDir: resolveStateDir() });
  const start = chooseStartMux({
    session: resolved.session,
    windows: resolved.windows,
    named: args.session !== undefined,
    forced: Boolean(process.env.ORCHESTRATOR_MULTIPLEXER),
  });
  if (!start.ok) fail(start.error);
  return { mux: start.mux, fromTmux: resolved.session.ok && resolved.session.mux === "tmux" };
}

function resolveSession(sessionArg: string | undefined): string {
  if (sessionArg !== undefined) return sessionArg;
  const target = process.env.TMUX_PANE ? ["-t", process.env.TMUX_PANE] : [];
  const current = run(["tmux", "display-message", "-p", ...target, "#{session_name}"], undefined, TMUX_TIMEOUT_MS);
  if (!current.ok || current.out === "") fail(`could not read the current tmux session: ${current.out}`);
  return current.out;
}

/** The workspace of the herdr pane this start runs in: the new tab opens beside it. */
function herdrWorkspace(): string {
  const fromEnv = process.env.HERDR_WORKSPACE_ID;
  if (fromEnv) return fromEnv;
  const self = process.env.HERDR_PANE_ID;
  const answer = herdrJson(self ? ["pane", "get", self] : ["pane", "current"]);
  if (!answer.ok) fail(`could not read the current herdr pane: ${answer.out}`);
  const workspace = parseHerdrPane(answer.out)?.workspaceId;
  if (!workspace) fail(`herdr did not name the current pane's workspace: ${answer.out}`);
  return workspace;
}

/** The workspace for a new tab opened from a tmux session, which has no herdr pane of its own. */
function herdrWorkspaceFromTmux(): string {
  const fromEnv = process.env.HERDR_WORKSPACE_ID;
  if (fromEnv) return fromEnv;
  const answer = herdrJson(["workspace", "list"]);
  if (!answer.ok) fail(NO_HERDR_SERVER);
  const workspace = herdrFocusedWorkspace(answer.out);
  if (workspace === null) fail(`herdr names no focused workspace to open the tab in. Focus one, or run orch-config.ts multiplexer --set tmux: ${answer.out}`);
  return workspace;
}

function tmuxOpenArgv(session: string, hasSession: boolean, name: string, dir: string): string[] {
  // `=name` makes tmux match the session name exactly, never by prefix. `-d` keeps the
  // user's focus where it is: keys they type must not land in the line being typed here.
  return hasSession
    ? ["tmux", "new-window", "-d", "-t", `=${session}:`, "-n", name, "-c", dir, "-P", "-F", "#{pane_id}"]
    : ["tmux", "new-session", "-d", "-s", session, "-n", name, "-c", dir, "-P", "-F", "#{pane_id}"];
}

/** Opens the tab and returns its tab id and pane id. */
function openHerdrTab(argv: string[], fromTmux: boolean): { tabId: string; pane: string } {
  // One call only: repeating a failed create could open a second tab.
  const created = herdr(argv.slice(1));
  if (!created.ok) {
    if (fromTmux && created.errorCode === "server_not_running") fail(NO_HERDR_SERVER);
    fail(`herdr could not open the tab: ${created.timedOut ? `no answer within ${HERDR_TIMEOUT_MS} ms` : created.stderr.trim()}`);
  }
  const tab = parseHerdrTabCreate(created.stdout);
  if (tab === null || tab.tabId === "") fail(`herdr opened a tab but its answer did not name it: ${created.stdout.trim()}`);
  // An empty root pane id names no pane; look the tab's pane up instead.
  if (tab.paneId !== null && tab.paneId !== "") return { tabId: tab.tabId, pane: tab.paneId };
  const panes = herdrJson(["pane", "list"]);
  const pane = panes.ok ? herdrPaneOfTab(panes.out, tab.tabId) : null;
  if (pane === null) fail(`herdr opened tab ${tab.tabId} but no pane of it was found`);
  return { tabId: tab.tabId, pane };
}

function start(args: StartArgs): never {
  const { mux, fromTmux } = windowMuxFor(args);
  const io = paneIO(mux);
  const session = mux === "tmux" ? resolveSession(args.session) : null;
  const dir = resolveCheckout(args.dir);
  const branch = checkCheckout(dir, args.name);

  let line: string;
  try {
    line = buildLaunchLine(launchSpec(args, DRY_RUN_CLAIM));
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
  const state = resolveStateDir();
  const lockPath = lockPathFor(state, dir);
  const logFile = join(state, "ticket-window.log");

  const hasSession = session === null ? true : run(["tmux", "has-session", "-t", `=${session}`], undefined, TMUX_TIMEOUT_MS).ok;
  const openArgv =
    session === null
      ? buildHerdrTabCreate({ dir, name: args.name, workspace: fromTmux ? herdrWorkspaceFromTmux() : herdrWorkspace() })
      : tmuxOpenArgv(session, hasSession, args.name, dir);

  if (args.dryRun) {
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
          session,
          ...(mux === "tmux" ? { window: args.name } : { tab: null }),
          dir,
          branch,
          name: args.name,
          colour: args.colour,
          claim: DRY_RUN_CLAIM,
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
  line = buildLaunchLine(launchSpec(args, claim));

  takeLock(lockPath, args.name, args.noWait);

  let pane: string;
  let tabId: string | null = null;
  if (mux === "tmux") {
    const created = run(openArgv);
    if (!created.ok) fail(`tmux could not open the window: ${created.out}`);
    pane = created.out;
  } else {
    const tab = openHerdrTab(openArgv, fromTmux);
    pane = tab.pane;
    tabId = tab.tabId;
  }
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
    ],
    { stdio: ["ignore", "ignore", "ignore"], detached: true },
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
        ...(mux === "tmux" ? { window: args.name } : { tab: tabId }),
        pane,
        dir,
        sessionCreated: !hasSession,
        claim,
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
