// Which pane holds a triage's board, and what `open` does with what it finds.
// `<state dir>/boards/<key>.json` names the pane by its witness, the watcher
// that draws in it, and the token that watcher was started with. A pane id alone
// proves nothing: panes move, and a server restart gives an id out again. A
// board pane is only ever typed into by the call that opened it, and closes by
// itself when its watcher ends, so any other pane without a watcher is somebody's.
//
// Only board.ts writes the file, each change read, made and written under the
// lock `board-<key>`. A damaged file reads as none: all it is good for is
// finding the pane again, and `open` then makes a new one.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Multiplexer } from "../../hooks/lib/mux-core.ts";
import type { LivePanes } from "./pane-layout.ts";
import { type ChangeSteps, type StoreContext, updateJson } from "./record-store.ts";
import { isFamilyKey } from "./state-core.ts";

export type BoardFile = {
  schema: 1;
  /** The key of the triage record whose board it is. */
  key: string;
  mux: Multiplexer;
  /** "", as `witness` is, when no watcher runs or comes. */
  pane: string;
  /** What stays the pane's own while it moves (`Witness` in mux/io.ts). */
  witness: string;
  /** New for every watcher that is started; a watcher whose token is not here any more stops. */
  token: string;
  /** The plugin version the watcher was started from. */
  version: string;
  /** The process that draws, once it has proven itself. */
  watcher: { pid: number; procStart: string } | null;
  /** When the token was made; 0 when the watcher is known not to have started. */
  openedAt: number;
};

/** pane: where the live pane with the file's witness is. watcher: it runs in that pane; null when that could not be read. */
export type BoardSeen = { pane: "same-tab" | "other-tab" | "gone"; watcher: boolean | null };

export type BoardAction = "reuse" | "starting" | "replace" | "new" | "unreadable";

/** How long a watcher may take to put itself into the file: the wait for a new pane's shell, and its own start. */
const STARTING_MS = 60_000;

const TOKEN_BYTES = 8;

export function boardPath(ctx: StoreContext, key: string): string {
  return join(ctx.stateDir, "boards", `${key}.json`);
}

/** The name of the lock of a triage's board file. */
export function boardLock(key: string): string {
  return `board-${key}`;
}

/** 16 random hex characters. */
export function newToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(TOKEN_BYTES))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** The board file's text for `key`; null for no file and for one that is damaged. */
export function parseBoardFile(text: string | null, key: string): BoardFile | null {
  if (text === null) return null;
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(o) || o.schema !== 1 || o.key !== key) return null;
  const { mux, pane, witness, token, version, watcher, openedAt } = o;
  if ((mux !== "tmux" && mux !== "herdr") || !isText(token) || !isText(version)) return null;
  if (typeof pane !== "string" || typeof witness !== "string" || (pane === "") !== (witness === "")) return null;
  if (typeof openedAt !== "number" || !Number.isFinite(openedAt)) return null;
  let running: BoardFile["watcher"] = null;
  if (watcher !== null) {
    if (!isObject(watcher) || typeof watcher.pid !== "number" || !Number.isSafeInteger(watcher.pid)) return null;
    if (!isText(watcher.procStart)) return null;
    running = { pid: watcher.pid, procStart: watcher.procStart };
  }
  return { schema: 1, key, mux, pane, witness, token, version, watcher: running, openedAt };
}

/** The board file of `key`, null when there is none or it is damaged. Throws when it is there and cannot be read. */
export function readBoardFile(ctx: StoreContext, key: string): BoardFile | null {
  return parseBoardFile(boardText(ctx, key), key);
}

/** The text of a board file, null when there is none. Any other failure is thrown. */
function boardText(ctx: StoreContext, key: string): string | null {
  try {
    return readFileSync(boardPath(ctx, key), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Changes the board file of `key` under its lock; `change` gets null for no
 * file, and returning what it got writes nothing. Returns what is stored now.
 * Throws `LockBusy` when the lock stays taken for `waitMs`, and when the file
 * cannot be read or written.
 */
export function updateBoardFile(
  ctx: StoreContext,
  key: string,
  waitMs: number,
  change: (before: BoardFile | null) => BoardFile | null,
  steps: ChangeSteps = {},
): BoardFile | null {
  if (!isFamilyKey(key)) throw new Error(`invalid family key ${JSON.stringify(key)}`);
  return updateJson<BoardFile | null>(
    ctx,
    waitMs,
    { lock: boardLock(key), path: boardPath(ctx, key), damaged: "replace", read: (text) => parseBoardFile(text, key), change },
    steps,
  );
}

/** Every new token goes through here: a new token, watcher null, openedAt now. No code writes one without the other two. */
export function withNewToken(file: BoardFile, token: string, version: string, now: number): BoardFile {
  return { ...file, token, version, watcher: null, openedAt: now };
}

/** The file once no watcher runs or comes in its pane: it names no pane, so the next `open` makes one. */
export function withoutPane(file: BoardFile): BoardFile {
  return { ...file, pane: "", witness: "", watcher: null, openedAt: 0 };
}

/**
 * What `open` does with the board it finds; the first case that fits decides.
 *
 * - No file, or no live pane with its witness: "new", a new pane.
 * - A watcher was started less than 60 s ago and has not proven itself yet:
 *   "starting", nothing to do, since another `open` is at work.
 * - It could not be read whether the watcher runs: "unreadable", nothing is
 *   opened or written.
 * - The watcher runs in triage's window or tab, from this plugin version:
 *   "reuse".
 * - It runs elsewhere, or from another version: "replace". It is told to stop,
 *   which closes its pane, and a new one opens.
 * - No watcher: "new". The live pane is somebody's now and stays as it is.
 */
export function boardAction(file: BoardFile | null, seen: BoardSeen | null, version: string, now: number): BoardAction {
  if (file === null || seen === null || seen.pane === "gone") return "new";
  const age = now - file.openedAt;
  if (file.watcher === null && age >= 0 && age < STARTING_MS) return "starting";
  if (seen.watcher === null) return "unreadable";
  if (!seen.watcher) return "new";
  return seen.pane === "same-tab" && file.version === version ? "reuse" : "replace";
}

/** The live pane that has the file's witness, whatever its id is now; null when none has. */
export function boardPaneOf(file: BoardFile, live: LivePanes): string | null {
  if (file.witness === "") return null;
  for (const [pane, witness] of live) if (witness === file.witness) return pane;
  return null;
}

/**
 * Panes that hold a live board: the file's witness matches the live pane.
 * Throws when the folder or a file in it is there and cannot be read, or the
 * file is damaged: any pane may then be a board.
 */
export function boardPanes(ctx: StoreContext, live: LivePanes): ReadonlySet<string> {
  const panes = new Set<string>();
  let names: string[];
  try {
    names = readdirSync(join(ctx.stateDir, "boards"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return panes;
    throw err;
  }
  for (const name of names) {
    const key = name.endsWith(".json") ? name.slice(0, -".json".length) : "";
    if (!isFamilyKey(key)) continue;
    const text = boardText(ctx, key);
    if (text === null) continue;
    const file = parseBoardFile(text, key);
    // A damaged file may be that of any pane.
    if (file === null) throw new Error(`${boardPath(ctx, key)} is damaged. It holds nothing that cannot be made again: remove it, then run board.ts open again`);
    const pane = boardPaneOf(file, live);
    if (pane !== null) panes.add(pane);
  }
  return panes;
}
