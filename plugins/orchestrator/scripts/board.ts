#!/usr/bin/env bun
// A triage's board: a short pane below the triage session that keeps every
// question for the user in sight, with the session to answer it in, above the
// release blocks, the open tasks of every manager and what moved last. All of
// it comes from the records orch-state writes; the board stores nothing of its
// own but which pane it is in.
//
// Usage: board.ts <command> …
//
//   open                            the board pane of this triage: used again when its board runs there, else a new one
//   show [--columns N] [--rows N]   print the board once
//   watch --key K --token T         what `open` types into the pane: draw the board every 5 s
//
// `open` and `show` run in the live triage session of the product. One triage
// has one board. Its file, <state dir>/boards/<triage key>.json, names the pane
// by its witness (herdr's terminal id; tmux `<pane_id>:<pane_pid>`), the token
// its watcher was started with, and the watcher's process. The decision, the
// split and the write are one step under the lock `board-<key>`, so two calls
// never open two panes.
//
// `open` types only into the pane it has just opened, and closes no other. The
// line it types replaces the pane's shell with the watcher, so the pane closes
// by itself when the watcher ends. A board that must go elsewhere, or that an
// older plugin version draws, is told to stop by a new token in the file. Any
// other pane with no watcher in it is taken for the user's, and named in left.
//
// `watch` is never told a pane: it proves that the live pane with the file's
// witness hosts its own process, and that the file has its token, before it
// writes itself in. It asks the multiplexer nothing after that. It ends when
// the file holds another token, or the triage record is gone or done. What it
// cannot read is named in the board's first line, above the last picture.
//
// Output: `open` prints one JSON line { action, multiplexer, pane, closed,
// left, watching?, next?, error? }. action is "reuse", "starting" (another `open` is at work),
// "replace" (the board that ran was stopped, and a new one opened) or "new";
// pane is the board's, null when none runs or comes; closed is the pane that
// closed for a "replace"; left lists { pane, why } for each pane that stays open
// without a board; watching is true when the board is proven to draw, for which
// one that was just started gets 8 s, and next says what to do when it is false. A failure is { "error": "<sentence>", left? }. `show` prints
// the board as text.
//
// State: ORCHESTRATOR_STATE_DIR, else ~/.claude/orchestrator. Claude Code's
// session files: CLAUDE_CONFIG_DIR, else ~/.claude.
//
// Exit codes:
//   0   done; for watch, it had to stop
//   1   bad input; it could not be read which panes there are or whether the board runs (nothing was
//       opened); no pane could be split off; the new pane's shell never became ready, so nothing was
//       typed: run open again; the state could not be read
//   3   this session is not the live triage of its product
//   4   the board file could not be locked or written; a pane opened for it was closed again, or is in left
//   10  this session runs in neither tmux nor herdr, or its own pane is not known or not proven

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type BoardLine, type BoardModel, SESSIONS_UNREADABLE, boardModel, renderBoard } from "./lib/board-core.ts";
import { type BoardFile, type BoardSeen, boardAction, boardPaneOf, newToken, readBoardFile, updateBoardFile, withNewToken, withoutPane } from "./lib/board-file.ts";
import { scriptCommand } from "./lib/command-form.ts";
import { type PaneIO, paneIO } from "./lib/mux/io.ts";
import { callerPlace, placeDeps } from "./lib/mux/place.ts";
import { SHELL_READY_MS, waitForShell } from "./lib/mux/shell.ts";
import type { LivePanes } from "./lib/pane-layout.ts";
import { followMove } from "./lib/place-record.ts";
import {
  CLI_LOCK_WAIT_MS,
  LockBusy,
  type StoreContext,
  claudeConfigDirOf,
  ownPid,
  processStarts,
  readIdentity,
  releaseBlocksPath,
  repoKeyOf,
  safeCwd,
  writableKey,
} from "./lib/record-store.ts";
import { type RowsMemo, isSettled, rowsNow } from "./lib/rows-now.ts";
import { type ReleaseBlocks, parseReleaseBlocks, sameProcess } from "./lib/state-core.ts";
import { stateDir } from "./lib/window.ts";

const EXIT_ERROR = 1;
const EXIT_NOT_TRIAGE = 3;
const EXIT_NOT_STORED = 4;
const EXIT_NO_PANE = 10;

/** The part of triage's room the board takes. */
const BOARD_SHARE = 0.28;
const REDRAW_MS = 5_000;
/** How long the pane of a board that was told to stop may take to close: its watcher looks at every redraw. */
const PANE_CLOSE_MS = 8_000;
const PANE_POLL_MS = 250;
/** How long `open` waits for a watcher that was just started to prove itself. */
const WATCHING_WAIT_MS = 8_000;
/** How long a pane opened a moment ago may take to show its shell in front, before it is closed again. */
const UNDO_WAIT_MS = 3_000;
/** How long finding this session's pane may take. */
const PLACE_BUDGET_MS = 5_000;
/** How long, and how often, a new watcher tries to prove itself while the panes cannot be read. */
const PROOF_WAIT_MS = 10_000;
const PROOF_POLL_MS = 1_000;
/** How long all of one redraw's git calls may take, and how long a folder git gave no answer for is left alone. */
const REPO_BUDGET_MS = 3_000;
const REPO_RETRY_MS = 60_000;
/** The size `show` draws for when nothing gives one. */
const SHOW_SIZE = { columns: 120, rows: 40 };

const PLUGIN_ROOT = join(import.meta.dir, "..");

/** A pane that stays open and holds no board. */
type LeftPane = { pane: string; why: string };

class CliExit extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly left: readonly LeftPane[] = [],
  ) {
    super(message);
  }
}

function warn(message: string): void {
  console.error(`board: ${message}`);
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// --- arguments and state --------------------------------------------------------------

function flagsOf(argv: readonly string[], names: readonly string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const name = (argv[i] ?? "").replace(/^--/, "");
    const value = argv[i + 1];
    if (!argv[i]?.startsWith("--") || !names.includes(name)) throw new CliExit(EXIT_ERROR, `unknown argument ${JSON.stringify(argv[i])}`);
    if (value === undefined) throw new CliExit(EXIT_ERROR, `--${name} needs a value`);
    if (flags.has(name)) throw new CliExit(EXIT_ERROR, `--${name} given more than once`);
    flags.set(name, value);
  }
  return flags;
}

function cellsArg(flags: ReadonlyMap<string, string>, name: string): number | null {
  const value = flags.get(name);
  if (value === undefined) return null;
  if (!/^[1-9][0-9]{0,4}$/.test(value)) throw new CliExit(EXIT_ERROR, `--${name} takes a number from 1 to 99999`);
  return Number(value);
}

function homeNow(): string {
  return process.env.HOME || homedir();
}

function storeContext(): StoreContext {
  return { stateDir: stateDir(process.env, homeNow()), claudeConfigDir: claudeConfigDirOf(process.env, homeNow()) };
}

/** The key of the triage record this process may write. Anything else is exit 3. */
function triageKeyOf(ctx: StoreContext): string {
  const owned = writableKey(ctx, process.env.CLAUDE_CODE_SESSION_ID?.trim() ?? "", ownPid(ctx.claudeConfigDir));
  const refused = (why: string): CliExit => new CliExit(EXIT_NOT_TRIAGE, `only the live triage session of a product has a board; ${why}`);
  if (!owned.ok) {
    if (owned.reason === "not-owned") throw refused("this session owns no orchestration record");
    if (owned.reason === "live-owner") throw refused(`another live process holds this session's record${owned.pid === null ? "" : ` (pid ${owned.pid})`}`);
    throw refused("this command could not find the Claude Code process it runs under. Run it directly from the session's Bash tool");
  }
  const role = readIdentity(ctx, owned.key)?.role;
  if (role !== "triage") throw refused(`this session is a ${role ?? "session with no readable record"}`);
  return owned.key;
}

function pluginVersion(): string {
  const manifest = JSON.parse(readFileSync(join(PLUGIN_ROOT, ".claude-plugin", "plugin.json"), "utf8")) as { version?: unknown };
  if (typeof manifest.version !== "string" || manifest.version === "") throw new CliExit(EXIT_ERROR, "the plugin's manifest names no version");
  return manifest.version;
}

// --- open -----------------------------------------------------------------------------

type OpenPane = { pane: string; witness: string };

/** Whether process `pid` runs and started at `procStart`; null when its start time could not be read. */
function processRuns(pid: number, procStart: string): boolean | null {
  const start = processStarts([pid]).get(pid);
  if (start !== undefined) return sameProcess(procStart, start);
  try {
    // Signal 0 only asks whether the process is there.
    process.kill(pid, 0);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ESRCH") return false;
  }
  return null;
}

/** Whether the watcher the file names still draws in `pane`; null when that could not be read. */
function watcherRuns(io: PaneIO, file: BoardFile, pane: string): boolean | null {
  if (file.watcher === null) return false;
  const runs = processRuns(file.watcher.pid, file.watcher.procStart);
  return runs === true ? io.hosts(pane, file.watcher.pid) : runs;
}

function seenOf(io: PaneIO, file: BoardFile, pane: string | null, main: string, live: LivePanes): BoardSeen {
  if (pane === null) return { pane: "gone", watcher: false };
  const fam = io.family(main, live);
  if (!fam.ok) throw new CliExit(EXIT_ERROR, `${fam.error}; nothing was opened`);
  return { pane: fam.order.includes(pane) ? "same-tab" : "other-tab", watcher: watcherRuns(io, file, pane) };
}

/** Closes a pane this call opened, once its own shell is proven to be in front. Returns why it stays, null when it is gone. */
function undoSplit(io: PaneIO, opened: OpenPane): string | null {
  const deadline = Date.now() + UNDO_WAIT_MS;
  for (;;) {
    const check = io.checkInput(opened.pane, opened.witness, { needAgent: false });
    if (!check.ok) return check.reason === "gone" ? null : check.detail;
    const shell = io.shellForeground(opened.pane);
    if (shell === true) {
      const closed = io.close(opened.pane);
      return closed.ok || closed.gone ? null : closed.error;
    }
    if (Date.now() >= deadline) return shell === null ? "it could not be read what runs in it" : "something runs in it";
    Bun.sleepSync(PANE_POLL_MS);
  }
}

/**
 * Changes the board file as one step under its lock. `split` opens the new
 * board pane below this session. When the file cannot be written after that, the
 * pane is closed again, or named as left.
 */
function changeBoard(ctx: StoreContext, io: PaneIO, main: string, key: string, change: (before: BoardFile | null, split: () => OpenPane) => BoardFile | null): void {
  const opened: OpenPane[] = [];
  const split = (): OpenPane => {
    const r = io.split(main, { dir: safeCwd(process.env, homeNow()), side: "down", share: BOARD_SHARE });
    if (!r.ok) throw new CliExit(EXIT_ERROR, r.error);
    const pane = { pane: r.pane, witness: r.witness };
    opened.push(pane);
    return pane;
  };
  try {
    updateBoardFile(ctx, key, CLI_LOCK_WAIT_MS, (before) => change(before, split));
  } catch (err) {
    if (err instanceof CliExit) throw err;
    if (err instanceof LockBusy) throw new CliExit(EXIT_NOT_STORED, "another call is opening this board; no pane was opened; run it again");
    const left = opened.flatMap((pane) => {
      const why = undoSplit(io, pane);
      return why === null ? [] : [{ pane: pane.pane, why }];
    });
    throw new CliExit(EXIT_NOT_STORED, `the board file could not be read or written: ${messageOf(err)}`, left);
  }
}

type Found =
  | { action: "reuse"; file: BoardFile }
  | { action: "starting"; file: BoardFile }
  /** The file has a new token, which tells the watcher in `old` to stop. */
  | { action: "replace"; file: BoardFile; old: OpenPane }
  /** `file` names a pane opened now. `old` is live, and no board runs in it. */
  | { action: "new"; file: BoardFile; old: string | null };

/** Looks at the board there is, decides, and does the first step of it, all under the board's lock. */
function findOrOpen(ctx: StoreContext, io: PaneIO, main: string, key: string, version: string): Found {
  let found: Found | null = null;
  changeBoard(ctx, io, main, key, (before, split) => {
    const listed = io.livePanes();
    if (!listed.ok) throw new CliExit(EXIT_ERROR, `${listed.error}; nothing was opened`);
    const pane = before === null || before.mux !== io.mux ? null : boardPaneOf(before, listed.panes);
    const action = boardAction(before, before === null ? null : seenOf(io, before, pane, main, listed.panes), version, Date.now());
    if (action === "unreadable") throw new CliExit(EXIT_ERROR, `it could not be read whether the board in ${pane} still runs; nothing was opened`);
    let next: Found;
    if (action === "new" || before === null || pane === null) {
      next = { action: "new", file: { schema: 1, key, mux: io.mux, ...split(), token: newToken(), version, watcher: null, openedAt: Date.now() }, old: pane };
    } else if (action === "replace") {
      next = { action, file: withNewToken({ ...before, pane }, newToken(), version, Date.now()), old: { pane, witness: before.witness } };
    } else {
      next = { action, file: before.pane === pane ? before : { ...before, pane } };
    }
    found = next;
    return next.file;
  });
  if (found === null) throw new Error("the board was not looked for");
  return found;
}

/** Waits until the pane of a board that was told to stop has closed; "unread" when that could not be read to the end. */
function waitForClose(io: PaneIO, old: OpenPane): "closed" | "open" | "unread" {
  const deadline = Date.now() + PANE_CLOSE_MS;
  for (;;) {
    const listed = io.livePanes();
    if (listed.ok && ![...listed.panes.values()].includes(old.witness)) return "closed";
    if (Date.now() >= deadline) return listed.ok ? "open" : "unread";
    Bun.sleepSync(PANE_POLL_MS);
  }
}

/** Opens the new board of a "replace". Null when another call did it meanwhile: that one saw the old pane close first. */
function openAgain(ctx: StoreContext, io: PaneIO, main: string, told: BoardFile, version: string): BoardFile | null {
  let next: BoardFile | null = null;
  changeBoard(ctx, io, main, told.key, (now, split) => {
    if (now !== null && now.token !== told.token) return now;
    next = { ...withNewToken(told, newToken(), version, Date.now()), ...split(), openedAt: Date.now() };
    return next;
  });
  return next;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * The line typed into the pane. It puts the watcher in the shell's place, so the
 * pane closes when the watcher ends and no prompt is left behind. The pane's
 * shell does not have this session's variables, so the folders they name go
 * with it.
 */
function watchLine(file: BoardFile): string {
  const env = ["ORCHESTRATOR_STATE_DIR", "CLAUDE_CONFIG_DIR"].flatMap((name) => {
    const value = process.env[name];
    return value ? [`${name}=${shellQuote(value)} `] : [];
  });
  return `exec env ${env.join("")}${scriptCommand(PLUGIN_ROOT, "scripts/board.ts")} watch --key ${file.key} --token ${file.token}`;
}

/** Types the watch line into the pane this call opened, once its shell is ready. Returns why it was not typed, null when it was. */
function startWatcher(ctx: StoreContext, io: PaneIO, file: BoardFile, { pane, witness }: OpenPane): string | null {
  const ready = waitForShell(io, pane, SHELL_READY_MS);
  try {
    if (readBoardFile(ctx, file.key)?.token !== file.token) return "the board file was changed meanwhile";
  } catch (err) {
    return `the board file could not be read: ${messageOf(err)}`;
  }
  const check = io.checkInput(pane, witness, { needAgent: false });
  if (!check.ok) return check.detail;
  if (!ready) return "its shell did not become ready";
  const typed = io.runLine(pane, watchLine(file));
  return typed.ok ? null : typed.error;
}

/** Notes that no watcher comes for this token, so that the next `open` neither waits for one nor names its pane. */
function noteNoWatcher(ctx: StoreContext, file: BoardFile): void {
  try {
    updateBoardFile(ctx, file.key, CLI_LOCK_WAIT_MS, (now) => (now === null || now.token !== file.token || now.watcher !== null ? now : withoutPane(now)));
  } catch (err) {
    warn(`the board file still says that a watcher starts: ${messageOf(err)}`);
  }
}

/** Whether the watcher of this token is in the board file and draws in its pane, waiting up to WATCHING_WAIT_MS for it. */
function watcherCame(ctx: StoreContext, io: PaneIO, { key, token }: BoardFile): boolean {
  const deadline = Date.now() + WATCHING_WAIT_MS;
  for (;;) {
    try {
      const now = readBoardFile(ctx, key);
      if (now?.token !== token) return false;
      const runs = now.watcher === null ? null : watcherRuns(io, now, now.pane);
      if (runs !== null) return runs;
    } catch {
      // Not readable now: asked again like a watcher that is not there yet.
    }
    if (Date.now() >= deadline) return false;
    Bun.sleepSync(PANE_POLL_MS);
  }
}

function open(): { code: number; view: Record<string, unknown> } {
  const ctx = storeContext();
  const key = triageKeyOf(ctx);
  const place = callerPlace(process.env, placeDeps(process.env, { home: homeNow(), budgetMs: PLACE_BUDGET_MS }));
  if (!place.ok) throw new CliExit(EXIT_NO_PANE, `the board opens below this session inside a multiplexer (tmux or herdr); ${place.reason === "none" ? "this session is in neither" : place.error}`);
  if (place.via === "variable") throw new CliExit(EXIT_NO_PANE, `ORCHESTRATOR_MULTIPLEXER=${place.mux} is set, but ${place.mux} pane ${place.pane} is not proven to be this session's own`);
  followMove(ctx, key, place, warn);

  const io = paneIO(place.mux, { home: homeNow() });
  const version = pluginVersion();
  const found = findOrOpen(ctx, io, place.pane, key, version);
  const left: LeftPane[] = [];
  let closed: string | null = null;
  const view = (action: string, pane: string | null): Record<string, unknown> => ({ action, multiplexer: io.mux, pane, closed, left });
  const running = (action: string, pane: string | null, watching: boolean): { code: number; view: Record<string, unknown> } => ({
    code: 0,
    view: { ...view(action, pane), watching, ...(watching ? {} : { next: `no board is proven to run in ${pane ?? "a pane"} yet: read that pane, then run open again` }) },
  });
  if (found.action === "reuse") return running(found.action, found.file.pane, true);
  if (found.action === "starting") return running(found.action, found.file.pane, watcherCame(ctx, io, found.file));

  let file: BoardFile | null = found.file;
  if (found.action === "new") {
    if (found.old !== null) left.push({ pane: found.old, why: "no board runs in it any more, and something of yours may" });
  } else {
    const ended = waitForClose(io, found.old);
    if (ended === "closed") closed = found.old.pane;
    else left.push({ pane: found.old.pane, why: "its board was told to stop and has not ended yet; the pane closes by itself when it does" });
    try {
      if (ended === "unread") throw new CliExit(EXIT_ERROR, "it could not be read which panes there are; no new board was opened");
      file = openAgain(ctx, io, place.pane, found.file, version);
    } catch (err) {
      noteNoWatcher(ctx, found.file);
      if (err instanceof CliExit) throw new CliExit(err.code, `${err.message}. The board in ${found.old.pane} was told to stop: run open again`, [...left, ...err.left]);
      throw err;
    }
    if (file === null) {
      const other = readBoardFile(ctx, key);
      return running("starting", other?.pane || null, other !== null && watcherCame(ctx, io, other));
    }
  }

  const { pane, witness } = file;
  const why = startWatcher(ctx, io, file, { pane, witness });
  if (why === null) return running(found.action, pane, watcherCame(ctx, io, file));
  noteNoWatcher(ctx, file);
  if (io.checkInput(pane, witness, { needAgent: false }).ok) left.push({ pane, why });
  return { code: EXIT_ERROR, view: { error: `no board was started in ${pane}: ${why}. Run open again`, ...view(found.action, null) } };
}

// --- what the board shows ---------------------------------------------------------------

type BlocksRead = { stamp: string; blocks: ReleaseBlocks | null };

/** What a watcher keeps between two redraws: the release blocks by file name, the repo of each folder, and when git last gave none for a folder. */
type BoardMemo = { rows: RowsMemo | undefined; blocks: Map<string, BlocksRead>; repoOf: Map<string, string>; repoFailedAt: Map<string, number> };

function newMemo(): BoardMemo {
  return { rows: undefined, blocks: new Map(), repoOf: new Map(), repoFailedAt: new Map() };
}

/**
 * The repo session `r` works in: the one its folder is in, asked of git once, or
 * its recorded product when that folder is gone. Null when it could not be
 * learned by `deadline`: a folder git gave no answer for is asked again REPO_RETRY_MS later,
 * so that slow folders do not hold up every redraw.
 */
function repoOf({ cwd, product }: { cwd: string; product: string }, memo: BoardMemo, deadline: number): string | null {
  const known = memo.repoOf.get(cwd);
  if (known !== undefined) return known;
  const now = Date.now();
  const failedAt = memo.repoFailedAt.get(cwd);
  if (now >= deadline || (failedAt !== undefined && now >= failedAt && now - failedAt < REPO_RETRY_MS)) return null;
  // The worktree of an ended session may be removed.
  if (isGone(cwd)) {
    memo.repoOf.set(cwd, product);
    return product;
  }
  const found = repoKeyOf(cwd, deadline - now);
  if (found.ok) memo.repoOf.set(cwd, found.repo);
  else memo.repoFailedAt.set(cwd, Date.now());
  return found.ok ? found.repo : null;
}

/** True only when the folder is proven not to be there. */
function isGone(folder: string): boolean {
  try {
    return statSync(folder, { throwIfNoEntry: false }) === undefined;
  } catch {
    return false;
  }
}

function parseBlocks(text: string): ReleaseBlocks | null {
  try {
    const { repo } = JSON.parse(text) as { repo?: unknown };
    return typeof repo === "string" ? parseReleaseBlocks(text, repo) : null;
  } catch {
    return null;
  }
}

/**
 * The release blocks of every repo, and what could not be read of them. A file
 * is read again only when it changed. `repos` are the ones the board's sessions
 * work in: a file that does not parse is named by its repo when it is one of them.
 */
function allBlocks(ctx: StoreContext, repos: ReadonlySet<string>, memo: BoardMemo): { blocks: ReleaseBlocks[]; unreadable: string[] } {
  const dir = join(ctx.stateDir, "release-blocks");
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".json"));
  } catch (err) {
    return { blocks: [], unreadable: (err as NodeJS.ErrnoException).code === "ENOENT" ? [] : ["the release blocks"] };
  }
  const blocks: ReleaseBlocks[] = [];
  const unreadable: string[] = [];
  for (const name of names) {
    const path = join(dir, name);
    let read: BlocksRead | null = null;
    try {
      const stat = statSync(path);
      const settled = isSettled(stat.mtimeMs);
      const stamp = `${stat.mtimeMs}|${stat.size}|${stat.ino}`;
      const last = memo.blocks.get(name);
      read = last?.stamp === stamp ? last : { stamp, blocks: parseBlocks(readFileSync(path, "utf8")) };
      if (settled) memo.blocks.set(name, read);
      else memo.blocks.delete(name);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
    }
    if (read !== null && read.blocks !== null) blocks.push(read.blocks);
    else unreadable.push(`release blocks of ${[...repos].find((repo) => releaseBlocksPath(ctx, repo) === path) ?? `an unknown repo (${name})`}`);
  }
  return { blocks, unreadable };
}

/** The board of triage `key` as the state files have it now; null when that record is gone or done. Throws when the state folder cannot be read. */
function readBoard(ctx: StoreContext, key: string, memo: BoardMemo): { model: BoardModel; known: boolean } | null {
  const { memo: rowsMemo, records: read, rows, live, known, orphans, damaged } = rowsNow(ctx, key, Date.now(), memo.rows);
  memo.rows = rowsMemo;
  const triage = read.find((r) => r.key === key);
  // A damaged record is there, so it must not end the board.
  if (triage === undefined && damaged.includes(key)) throw new Error(`the record ${key} does not parse`);
  if (triage === undefined || triage.state === "done") return null;

  const onBoard = new Set([key, ...rows.map((row) => row.key)]);
  const deadline = Date.now() + REPO_BUDGET_MS;
  const repos = new Set<string>();
  const nowhere = new Set<string>();
  // A worktree may lie outside its repo's folder, so git names the repo of each.
  const records = read.map((r) => {
    if (!onBoard.has(r.key)) return r;
    const repo = repoOf(r, memo, deadline);
    if (repo === null) nowhere.add(r.cwd);
    repos.add(r.product).add(repo ?? r.product);
    return { ...r, cwd: repo ?? r.product };
  });
  const { blocks, unreadable } = allBlocks(ctx, repos, memo);
  const model = boardModel({ triageKey: key, records, rows, blocks, live, known, orphans, damaged });
  return { model: { ...model, unreadable: [...model.unreadable, ...unreadable, ...[...nowhere].map((cwd) => `which repo ${cwd} is in`)] }, known };
}

const TONES: Readonly<Record<BoardLine["tone"], string>> = { title: "\x1b[1m", ask: "\x1b[33m", warn: "\x1b[31m", plain: "", dim: "\x1b[2m" };

function painted(line: BoardLine): string {
  const tone = process.stdout.isTTY && !process.env.NO_COLOR ? TONES[line.tone] : "";
  return tone === "" ? line.text : `${tone}${line.text}\x1b[0m`;
}

/** The size of the terminal, null when the output goes to none. */
function terminalSize(): { columns: number; rows: number } | null {
  const { columns, rows } = process.stdout;
  return process.stdout.isTTY && columns > 0 && rows > 0 ? { columns, rows } : null;
}

function show(argv: readonly string[]): string {
  const flags = flagsOf(argv, ["columns", "rows"]);
  const size = terminalSize() ?? SHOW_SIZE;
  const wanted = { columns: cellsArg(flags, "columns") ?? size.columns, rows: cellsArg(flags, "rows") ?? size.rows };
  const ctx = storeContext();
  const board = readBoard(ctx, triageKeyOf(ctx), newMemo());
  if (board === null) throw new CliExit(EXIT_NOT_TRIAGE, "this triage's record is gone or done");
  return renderBoard(board.model, wanted, Date.now()).map((line) => `${painted(line)}\n`).join("");
}

// --- watch ----------------------------------------------------------------------------

/**
 * Writes this process into the board file as its watcher, once the file has
 * `token` and the pane with its witness hosts this process. False when one of
 * the two is not so, or could not be read for PROOF_WAIT_MS.
 */
async function becomeWatcher(ctx: StoreContext, key: string, token: string): Promise<boolean> {
  const deadline = Date.now() + PROOF_WAIT_MS;
  for (;;) {
    let mine: boolean | null = null;
    // Without its start time a watcher could not be told from a later process with the same pid.
    const procStart = processStarts([process.pid]).get(process.pid);
    try {
      updateBoardFile(ctx, key, CLI_LOCK_WAIT_MS, (file) => {
        if (file === null || file.token !== token) {
          mine = false;
          return file;
        }
        const io = paneIO(file.mux, { home: homeNow() });
        const listed = io.livePanes();
        if (!listed.ok) return file;
        const pane = boardPaneOf(file, listed.panes);
        if (procStart === undefined) return file;
        mine = pane === null ? false : io.hosts(pane, process.pid);
        return mine === true && pane !== null ? { ...file, pane, watcher: { pid: process.pid, procStart } } : file;
      });
    } catch (err) {
      // Busy or not writable now: tried again like a pane list that cannot be read.
      mine = null;
      if (Date.now() >= deadline) warn(messageOf(err));
    }
    if (mine !== null) return mine;
    if (Date.now() >= deadline) return false;
    await Bun.sleep(PROOF_POLL_MS);
  }
}

const NOTHING_READ: BoardModel = { asks: [], releaseBlocks: [], groups: [], moves: [], unreadable: [] };

/** Draws over what is there, line by line: a cleared screen would flicker at every redraw. */
function draw(model: BoardModel): void {
  const lines = renderBoard(model, terminalSize() ?? SHOW_SIZE, Date.now());
  // Each line is erased before it is written: erasing after a full line would take its last cell.
  process.stdout.write(`\x1b[?25l\x1b[H${lines.map((line) => `\x1b[2K${painted(line)}`).join("\r\n")}${lines.length < (terminalSize() ?? SHOW_SIZE).rows ? "\r\n\x1b[J" : ""}`);
}

/** Gives the terminal back to the shell and ends, with exit 0: every way a watcher stops is one it was meant to. */
function endWatch(): never {
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  process.stdout.write("\x1b[0m\x1b[?25h\r\n");
  process.exit(0);
}

async function watch(argv: readonly string[]): Promise<void> {
  const flags = flagsOf(argv, ["key", "token"]);
  const key = flags.get("key");
  const token = flags.get("token");
  if (key === undefined || token === undefined) throw new CliExit(EXIT_ERROR, "watch needs --key and --token; open types it");
  const ctx = storeContext();
  if (!(await becomeWatcher(ctx, key, token))) return;

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, endWatch);
  process.stdout.on("error", () => process.exit(0));
  // Keys pressed here are dropped: left unread, the shell would run them when the board ends. Ctrl-C ends it.
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.on("data", (keys: Buffer) => {
      if (keys.includes(3)) endWatch();
    });
  }

  const memo = newMemo();
  let last = NOTHING_READ;
  let shown = NOTHING_READ;
  process.stdout.on("resize", () => draw(shown));
  const keepLast = (what: string): BoardModel => ({ ...last, unreadable: [what, ...last.unreadable.filter((other) => other !== what)] });
  for (;;) {
    try {
      if (readBoardFile(ctx, key)?.token !== token) endWatch();
      const board = readBoard(ctx, key, memo);
      if (board === null) endWatch();
      if (board.known || last === NOTHING_READ) shown = board.model;
      else shown = keepLast(SESSIONS_UNREADABLE);
      if (board.known) last = board.model;
    } catch {
      shown = keepLast("the state folder");
    }
    draw(shown);
    await Bun.sleep(REDRAW_MS);
  }
}

// --- entry ----------------------------------------------------------------------------

const USAGE = "usage: board.ts open | show [--columns N] [--rows N] | watch --key K --token T";

async function run(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case "open": {
      flagsOf(rest, []);
      const { code, view } = open();
      console.log(JSON.stringify(view));
      if (typeof view.error === "string") warn(view.error);
      return code;
    }
    case "show":
      process.stdout.write(show(rest));
      return 0;
    case "watch":
      await watch(rest);
      return 0;
    default:
      throw new CliExit(EXIT_ERROR, USAGE);
  }
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (err) {
  console.log(JSON.stringify({ error: messageOf(err), ...(err instanceof CliExit && err.left.length > 0 ? { left: err.left } : {}) }));
  warn(messageOf(err));
  process.exitCode = err instanceof CliExit ? err.code : EXIT_ERROR;
}
