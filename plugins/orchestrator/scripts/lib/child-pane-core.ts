// Pure core of child-pane.ts: the argument parser, the registry of a manager's
// child panes, and the rules for who is in a window or tab and who runs in a
// pane. No IO: nothing here reads the clock, the environment, the filesystem or
// a multiplexer.

import { join } from "node:path";
import type { Multiplexer } from "../../hooks/lib/mux-core.ts";
import { type LivePanes, isRecord, parseJson } from "./pane-layout.ts";
import { type Colour, parseArgs } from "./window.ts";

export const SEND_KEYS = ["enter", "escape", "up", "down", "left", "right", "tab", "backspace", "space", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;
export type SendKey = (typeof SEND_KEYS)[number];

const WAIT_UNTIL = ["up", "detected", "idle", "working", "blocked", "done"] as const;
export type WaitUntil = (typeof WAIT_UNTIL)[number];

export type ChildPaneCommand =
  | {
      cmd: "open";
      name: string;
      colour: Colour;
      dir?: string;
      ticket?: string;
      ticketUrl?: string;
      model?: string;
      effort?: string;
      launch?: string;
      pastLimit: boolean;
      noWait: boolean;
    }
  | { cmd: "wait"; pane: string; until?: WaitUntil; patterns?: string[]; timeoutMs: number }
  /** `promptFile` "-" reads standard input. `managementOnly`: a first prompt that starts no workflow. */
  | { cmd: "prompt"; pane: string; promptFile: string; managementOnly?: true }
  | { cmd: "send"; pane: string; text?: string; textFile?: string; key?: SendKey }
  | { cmd: "trust"; pane: string }
  | { cmd: "retype"; pane: string }
  | { cmd: "read"; pane: string; lines: number }
  | { cmd: "list" }
  | { cmd: "close"; pane: string; force: boolean }
  | { cmd: "layout" };

export type ChildPaneParse = { ok: true; command: ChildPaneCommand } | { ok: false; error: string };

const USAGE = "usage: child-pane.ts open|wait|prompt|send|trust|retype|read|list|close|layout [flags]; see the script's header";

const DEFAULT_WAIT_MS = 60_000;
const MIN_WAIT_MS = 1_000;
const MAX_WAIT_MS = 110_000;
const DEFAULT_READ_LINES = 60;
const MAX_READ_LINES = 500;

const PANE_RE = /^\S+$/;

type FlagSpec = { values?: readonly string[]; booleans?: readonly string[]; repeats?: readonly string[] };
type Flags = { values: Map<string, string>; booleans: Set<string>; repeats: Map<string, string[]> };

function readFlags(argv: readonly string[], spec: FlagSpec): { ok: true; flags: Flags } | { ok: false; error: string } {
  const flags: Flags = { values: new Map(), booleans: new Set(), repeats: new Map() };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? "";
    if (!token.startsWith("--")) return { ok: false, error: `unexpected argument ${JSON.stringify(token)}` };
    const flag = token.slice(2);
    if (spec.booleans?.includes(flag)) {
      if (flags.booleans.has(flag)) return { ok: false, error: `--${flag} given more than once` };
      flags.booleans.add(flag);
      continue;
    }
    const repeats = spec.repeats?.includes(flag) === true;
    if (!repeats && !spec.values?.includes(flag)) return { ok: false, error: `unknown flag ${JSON.stringify(token)}` };
    const value = argv[i + 1];
    if (value === undefined) return { ok: false, error: `--${flag} needs a value` };
    i++;
    if (repeats) {
      flags.repeats.set(flag, [...(flags.repeats.get(flag) ?? []), value]);
      continue;
    }
    const key = flag === "color" ? "colour" : flag;
    if (flags.values.has(key)) return { ok: false, error: `--${flag} given more than once` };
    flags.values.set(key, value);
  }
  return { ok: true, flags };
}

function paneOf(flags: Flags): { ok: true; pane: string } | { ok: false; error: string } {
  const pane = flags.values.get("pane");
  if (pane === undefined) return { ok: false, error: "--pane is required" };
  if (!PANE_RE.test(pane)) return { ok: false, error: `invalid pane ${JSON.stringify(pane)}` };
  return { ok: true, pane };
}

function intIn(flag: string, text: string, min: number, max: number): { ok: true; value: number } | { ok: false; error: string } {
  const value = /^[0-9]+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? `of at least ${min}` : `from ${min} to ${max}`;
    return { ok: false, error: `invalid --${flag} ${JSON.stringify(text)}: an integer ${range}` };
  }
  return { ok: true, value };
}

// Every field of `open` becomes a flag of `--print-line`, so the launcher's own
// parser judges them and the two cannot accept different values.
function parseOpen(flags: Flags): ChildPaneParse {
  const pairs: [string, string | undefined][] = [
    ["--name", flags.values.get("name")],
    ["--colour", flags.values.get("colour")],
    ["--dir", flags.values.get("dir")],
    ["--ticket", flags.values.get("ticket")],
    ["--ticket-url", flags.values.get("ticket-url")],
    ["--model", flags.values.get("model")],
    ["--effort", flags.values.get("effort")],
    ["--launch", flags.values.get("launch")],
  ];
  const line = parseArgs(["--print-line", ...pairs.flatMap(([flag, value]) => (value === undefined ? [] : [flag, value]))], {});
  if (!line.ok) return line;
  if (line.args.mode !== "print-line") return { ok: false, error: "--print-line was not read" };
  const { mode: _mode, ...fields } = line.args;
  return { ok: true, command: { cmd: "open", ...fields, pastLimit: flags.booleans.has("past-limit"), noWait: flags.booleans.has("no-wait") } };
}

function parseWait(flags: Flags, pane: string): ChildPaneParse {
  const until = flags.values.get("until");
  const patterns = flags.repeats.get("pattern");
  if (until !== undefined && patterns !== undefined) return { ok: false, error: "--until and --pattern cannot be combined" };
  if (until !== undefined && !(WAIT_UNTIL as readonly string[]).includes(until)) {
    return { ok: false, error: `invalid --until ${JSON.stringify(until)}; one of: ${WAIT_UNTIL.join(" ")}` };
  }
  for (const pattern of patterns ?? []) {
    if (pattern === "" || pattern.includes("\n")) return { ok: false, error: `invalid --pattern ${JSON.stringify(pattern)}: non-empty, with no newline` };
  }
  const timeoutText = flags.values.get("timeout-ms");
  let timeoutMs = DEFAULT_WAIT_MS;
  if (timeoutText !== undefined) {
    const parsed = intIn("timeout-ms", timeoutText, MIN_WAIT_MS, Number.MAX_SAFE_INTEGER);
    if (!parsed.ok) return parsed;
    // A longer wait would outlast the Bash tool's own limit, so it is cut and the caller waits again.
    timeoutMs = Math.min(parsed.value, MAX_WAIT_MS);
  }
  if (patterns !== undefined) return { ok: true, command: { cmd: "wait", pane, patterns, timeoutMs } };
  return { ok: true, command: { cmd: "wait", pane, until: (until ?? "up") as WaitUntil, timeoutMs } };
}

function parseSend(flags: Flags, pane: string): ChildPaneParse {
  const text = flags.values.get("text");
  const textFile = flags.values.get("text-file");
  const keyText = flags.values.get("key");
  if (text !== undefined && textFile !== undefined) return { ok: false, error: "--text and --text-file cannot be combined" };
  if (text === undefined && textFile === undefined && keyText === undefined) return { ok: false, error: "send needs --text, --text-file or --key" };
  if (text === "" || textFile === "") return { ok: false, error: `--${text === "" ? "text" : "text-file"} needs a value` };
  const key = keyText?.toLowerCase();
  if (key !== undefined && !(SEND_KEYS as readonly string[]).includes(key)) {
    return { ok: false, error: `invalid --key ${JSON.stringify(keyText)}; one of: ${SEND_KEYS.join(" ")}` };
  }
  return {
    ok: true,
    command: {
      cmd: "send",
      pane,
      ...(text !== undefined ? { text } : {}),
      ...(textFile !== undefined ? { textFile } : {}),
      ...(key !== undefined ? { key: key as SendKey } : {}),
    },
  };
}

const SPECS: Readonly<Record<ChildPaneCommand["cmd"], FlagSpec>> = {
  open: { values: ["name", "colour", "color", "dir", "ticket", "ticket-url", "model", "effort", "launch"], booleans: ["past-limit", "no-wait"] },
  wait: { values: ["pane", "until", "timeout-ms"], repeats: ["pattern"] },
  prompt: { values: ["pane", "prompt-file"], booleans: ["management-only"] },
  send: { values: ["pane", "text", "text-file", "key"] },
  trust: { values: ["pane"] },
  retype: { values: ["pane"] },
  read: { values: ["pane", "lines"] },
  list: {},
  close: { values: ["pane"], booleans: ["force"] },
  layout: {},
};

function isCommandName(word: string): word is ChildPaneCommand["cmd"] {
  return Object.hasOwn(SPECS, word);
}

function parseCommand(argv: readonly string[]): ChildPaneParse {
  const [cmd, ...rest] = argv;
  if (cmd === undefined) return { ok: false, error: "a command is required" };
  if (!isCommandName(cmd)) return { ok: false, error: `unknown command ${JSON.stringify(cmd)}` };
  const read = readFlags(rest, SPECS[cmd]);
  if (!read.ok) return read;
  const { flags } = read;
  if (cmd === "open") return parseOpen(flags);
  if (cmd === "list" || cmd === "layout") return { ok: true, command: { cmd } };
  const named = paneOf(flags);
  if (!named.ok) return named;
  const { pane } = named;
  switch (cmd) {
    case "wait":
      return parseWait(flags, pane);
    case "prompt": {
      const promptFile = flags.values.get("prompt-file");
      if (promptFile === undefined || promptFile === "") return { ok: false, error: "--prompt-file is required" };
      return { ok: true, command: { cmd, pane, promptFile, ...(flags.booleans.has("management-only") ? { managementOnly: true as const } : {}) } };
    }
    case "send":
      return parseSend(flags, pane);
    case "trust":
    case "retype":
      return { ok: true, command: { cmd, pane } };
    case "read": {
      const parsed = intIn("lines", flags.values.get("lines") ?? String(DEFAULT_READ_LINES), 1, MAX_READ_LINES);
      return parsed.ok ? { ok: true, command: { cmd, pane, lines: parsed.value } } : parsed;
    }
    case "close":
      return { ok: true, command: { cmd, pane, force: flags.booleans.has("force") } };
  }
}

/** `argv` is what follows the script path. An error ends with a usage line. Never throws. */
export function parseChildPaneArgs(argv: readonly string[]): ChildPaneParse {
  const parsed = parseCommand(argv);
  return parsed.ok ? parsed : { ok: false, error: `${parsed.error}\n${USAGE}` };
}

// --- the registry -------------------------------------------------------------------------

/**
 * One child pane this manager opened. `terminal` is the witness taken at split
 * time: herdr's terminal id, or under tmux `<pane_id>:<pane_pid>`. `line` is the
 * launch line, kept so it can be typed again.
 */
export interface PaneEntry {
  pane: string;
  terminal: string;
  name: string;
  claim: string;
  dir: string;
  line: string;
  openedAt: number;
  /** When its first prompt was sent; null until then. An entry without the field, from an older version, counts as prompted. */
  promptedAt?: number | null;
}

/** A child that left the registry: closed by `close`, or found gone by a mutating command. */
export interface EndedEntry {
  pane: string;
  name: string;
  at: number;
  how: "closed" | "gone";
}

export interface PanesFile {
  schema: 1;
  manager: string;
  /**
   * The multiplexer the children were opened in. A file without it was written
   * when children opened under herdr only, so it reads as herdr.
   */
  mux: Multiplexer;
  main: string;
  /** The manager pane's witness. */
  mainTerminal: string;
  children: PaneEntry[];
  /** Newest last, at most 20. */
  ended: EndedEntry[];
}

export const MAX_ENDED = 20;

function isPaneEntry(value: unknown): value is PaneEntry {
  if (!isRecord(value)) return false;
  const { pane, terminal, name, claim, dir, line, openedAt, promptedAt } = value;
  return (
    typeof pane === "string" &&
    typeof terminal === "string" &&
    typeof name === "string" &&
    typeof claim === "string" &&
    typeof dir === "string" &&
    typeof line === "string" &&
    typeof openedAt === "number" &&
    Number.isFinite(openedAt) &&
    (promptedAt === undefined || promptedAt === null || Number.isFinite(promptedAt))
  );
}

function isEndedEntry(value: unknown): value is EndedEntry {
  if (!isRecord(value)) return false;
  const { pane, name, at, how } = value;
  return typeof pane === "string" && typeof name === "string" && typeof at === "number" && Number.isFinite(at) && (how === "closed" || how === "gone");
}

/** Null for no text, malformed text, any schema but 1, or a `mux` that names neither multiplexer. Never throws. */
export function parsePanesFile(text: string | null): PanesFile | null {
  if (text === null) return null;
  const data = parseJson(text);
  if (!isRecord(data) || data.schema !== 1) return null;
  const { manager, mux = "herdr", main, mainTerminal, children, ended } = data;
  if (mux !== "tmux" && mux !== "herdr") return null;
  if (typeof manager !== "string" || typeof main !== "string" || typeof mainTerminal !== "string") return null;
  if (!Array.isArray(children) || !children.every(isPaneEntry)) return null;
  if (!Array.isArray(ended) || !ended.every(isEndedEntry)) return null;
  return { schema: 1, manager, mux, main, mainTerminal, children, ended };
}

/** Throws when `mux` is missing, so a write can never drop it. */
export function serializePanesFile(file: PanesFile): string {
  if (file.mux !== "tmux" && file.mux !== "herdr") throw new Error(`a child registry needs mux tmux or herdr, not ${JSON.stringify(file.mux)}`);
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** A child whose pane id changed. `key` is the entry's claim, which is the child's record key. */
export type ChildMove = { key: string; from: string; to: string };

/**
 * Judges each entry by its witness, over every live pane: herdr gives a pane
 * that moves to another workspace a new id, and pane ids repeat after a herdr
 * or tmux server restart, so the id alone neither keeps nor loses a child. An
 * entry whose pane id changed comes back with the new one and is listed in
 * `moves`. One whose witness no live pane has moves to `ended` as gone. A file
 * of another manager counts as no file. The file returned carries `mux`.
 */
export function reconcile(
  file: PanesFile | null,
  live: LivePanes,
  manager: string,
  main: string,
  mainTerminal: string,
  now: number,
  mux: Multiplexer,
): { file: PanesFile; live: PaneEntry[]; gone: PaneEntry[]; moves: ChildMove[] } {
  const known = file !== null && file.manager === manager ? file : null;
  const entries = known?.children ?? [];
  const paneOf = new Map([...live].map(([pane, witness]) => [witness, pane]));
  const alive: PaneEntry[] = [];
  const gone: PaneEntry[] = [];
  const moves: ChildMove[] = [];
  for (const entry of entries) {
    const pane = paneOf.get(entry.terminal);
    if (pane === undefined) {
      gone.push(entry);
      continue;
    }
    alive.push(pane === entry.pane ? entry : { ...entry, pane });
    if (pane !== entry.pane) moves.push({ key: entry.claim, from: entry.pane, to: pane });
  }
  const ended = [...(known?.ended ?? []), ...gone.map((entry): EndedEntry => ({ pane: entry.pane, name: entry.name, at: now, how: "gone" }))].slice(-MAX_ENDED);
  return { file: { schema: 1, manager, mux, main, mainTerminal, children: alive, ended }, live: alive, gone, moves };
}

// --- who is in the tab --------------------------------------------------------------------

/** The array under `field` of a version-1 document; absent counts as empty. Null when the document is anything else. */
function versionedList(text: string, field: string): unknown[] | null {
  const data = parseJson(text);
  if (!isRecord(data) || data.version !== 1) return null;
  const list = data[field] ?? [];
  return Array.isArray(list) ? list : null;
}

/**
 * The terminal slots this manager opened, from tmux-mcp's herdr registry and
 * the layout store beside it. A slot counts when herdr witnesses it (same
 * terminal id), tmux-mcp opened it for an agent (owner "agent"), and its stamp
 * names `main` for the same pane and terminal. Null when there is no registry;
 * an absent layout store means no stamps; "unreadable" when a present file
 * does not parse or is not version 1. Never throws.
 */
export function parseSlotRegistry(registryText: string | null, layoutText: string | null, live: LivePanes, main: string): Set<string> | null | "unreadable" {
  if (registryText === null) return null;
  const panes = versionedList(registryText, "panes");
  const stamps = layoutText === null ? [] : versionedList(layoutText, "agents");
  if (panes === null || stamps === null) return "unreadable";
  const slots = new Set<string>();
  for (const record of panes) {
    if (!isRecord(record) || record.owner !== "agent" || typeof record.pane_id !== "string") continue;
    const { pane_id: pane, terminal_id: terminal } = record;
    if (typeof terminal !== "string" || live.get(pane) !== terminal) continue;
    const stamped = stamps.some((stamp) => isRecord(stamp) && stamp.pane_id === pane && stamp.terminal_id === terminal && stamp.agent_pane_id === main);
    if (stamped) slots.add(pane);
  }
  return slots;
}

/**
 * The pane of one claudish session record, when it is this manager's: the
 * record's own `pane_id` (a file's name proves nothing), with herdr witnessing
 * the same terminal id and `owner_pane_id` naming `main`. Null for any other
 * record; "unreadable" when the text does not parse, is not version 1 or lacks
 * one of the three ids. Never throws.
 */
export function parseSessionPane(text: string, live: LivePanes, main: string): { pane: string } | null | "unreadable" {
  const data = parseJson(text);
  if (!isRecord(data) || data.version !== 1) return "unreadable";
  const { pane_id: pane, terminal_id: terminal, owner_pane_id: owner } = data;
  if (typeof pane !== "string" || typeof terminal !== "string" || typeof owner !== "string") return "unreadable";
  return owner !== "" && owner === main && live.get(pane) === terminal ? { pane } : null;
}

/** Splits a tab's tree-ordered panes into the manager's family and the rest. */
export function familyOf(
  tabPanes: readonly string[],
  main: string,
  children: readonly PaneEntry[],
  slots: ReadonlySet<string>,
): { members: string[]; children: string[]; slots: string[]; foreign: string[]; lastFamilyPane: string } {
  const childPanes = new Set(children.map((entry) => entry.pane));
  const isMember = (pane: string): boolean => pane === main || childPanes.has(pane) || slots.has(pane);
  const members = tabPanes.filter(isMember);
  return {
    members,
    children: tabPanes.filter((pane) => childPanes.has(pane)),
    slots: tabPanes.filter((pane) => slots.has(pane) && !childPanes.has(pane) && pane !== main),
    foreign: tabPanes.filter((pane) => !isMember(pane)),
    lastFamilyPane: members[members.length - 1] ?? main,
  };
}

// --- who runs in a pane -------------------------------------------------------------------

/** Which state a child pane's occupant is in, from `agent get` and the child's record. */
export type Occupant = "child" | "none" | "other-agent" | "unbound";

/**
 * "none" with no agent session. With a record bound to the claim: "child" when
 * the session is the record's current or a previous id, or, for any other id,
 * when `sameProcess()` says the pane's Claude Code process is the record's own
 * (pid and procStart): the child under a session id its record has not caught
 * up with. Else "other-agent". With no record: "other-agent" when the store
 * knows that session under another key, else "unbound" (a Claude Code that has
 * not bound this claim yet, or one started by hand). `sameProcess` is asked
 * only for an id the record does not name.
 */
export function occupantOf(
  agentSession: string | null,
  record: { sessionId: string; previousIds: string[] } | null,
  knownElsewhere: boolean,
  sameProcess: () => boolean = () => false,
): Occupant {
  if (agentSession === null) return "none";
  if (record !== null) {
    if (agentSession === record.sessionId || record.previousIds.includes(agentSession)) return "child";
    return sameProcess() ? "child" : "other-agent";
  }
  return knownElsewhere ? "other-agent" : "unbound";
}

/**
 * How long an agent may stay unbound, while it counts as having had its chance
 * to bind, before the error adds a hint naming a missing orchestrator plugin.
 * The binding hook stops after 5 s, so 45 s is nine times that; it stays under
 * prompt's 60 s bind window so both wait and prompt can give the hint. The hint
 * never stops a wait: a slow start can still bind after it.
 */
export const BIND_SUSPECT_MS = 45_000;

/** Since when one named session has been up and unbound. */
export interface UnboundClock {
  session: string;
  since: number;
}

/**
 * Advances the unbound clock by one look at the pane. It runs only while the
 * agent is named by session, past `starting`, not `blocked` (a dialog or a
 * question holds the start up) and unbound; any other look stops it, and a new
 * session id starts it again.
 */
export function tickUnbound(
  clock: UnboundClock | null,
  look: { session: string | null; status: string; occupant: Occupant | null },
  now: number,
): UnboundClock | null {
  if (look.session === null || look.status === "starting" || look.status === "blocked" || look.occupant !== "unbound") return null;
  if (clock !== null && clock.session === look.session) return clock;
  return { session: look.session, since: now };
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The directory the child's Claude Code runs in: for the default launch,
 * `claude -w <name>` in the checkout, its worktree `<dir>/.claude/worktrees/<name>`.
 * Null for a launch command, which chooses its own directory.
 */
export function childRunDir(entry: Pick<PaneEntry, "dir" | "name" | "line">): string | null {
  const name = escapeRegex(entry.name);
  const defaultLaunch = new RegExp(`(?:^|\\s)CLAUDE_WT_NAME=${name} CLAUDE_WT_COLOUR=\\S+ claude -w ${name} -n ${name}(?:\\s|$)`);
  return defaultLaunch.test(entry.line) ? join(entry.dir, ".claude", "worktrees", entry.name) : null;
}

/** True when the pane's shell itself is in the foreground: at least one foreground pid, and all of them the shell's. */
export function shellInForeground(procs: { shellPid: number; foregroundPids: number[] }): boolean {
  return procs.foregroundPids.length > 0 && procs.foregroundPids.every((pid) => pid === procs.shellPid);
}

/** The escaped Rust-regex alternation for literal patterns. */
export function alternationRegex(patterns: readonly string[]): string {
  return patterns.map((pattern) => pattern.replace(/[.()[\]*+?|\\^${}]/g, "\\$&")).join("|");
}

/** The agent `herdr agent get` reports. Null when the answer carries no named agent. */
export function parseAgentInfo(answer: unknown): { agent: string; session: string | null; status: string | null } | null {
  if (!isRecord(answer) || !isRecord(answer.result) || !isRecord(answer.result.agent)) return null;
  const info = answer.result.agent;
  if (typeof info.agent !== "string" || info.agent === "") return null;
  const value = isRecord(info.agent_session) ? info.agent_session.value : null;
  return {
    agent: info.agent,
    session: typeof value === "string" && value !== "" ? value : null,
    status: typeof info.agent_status === "string" && info.agent_status !== "" ? info.agent_status : null,
  };
}

/**
 * Claude Code takes typed input of more than 800 characters as a paste, and a
 * message that starts inside a paste never runs as a slash command. The margin
 * keeps a typed line clear of that limit if it moves a little.
 */
export const INLINE_PROMPT_LIMIT = 600;

/** How many names `claimBriefPath` tries for one delivery before it gives up. */
export const BRIEF_ATTEMPTS = 100;

/**
 * Where a prompt too long to type is written for the child to read:
 * `<state dir>/prompts/<name>.<epoch ms>.brief.txt`, with `-<attempt>` after
 * the time when an earlier attempt's name was taken. Each delivery gets its own
 * file, so a brief the child has not read yet is never replaced.
 */
export function briefPathFor(stateDir: string, name: string, at: number, attempt = 0): string {
  return join(stateDir, "prompts", `${name}.${attempt === 0 ? at : `${at}-${attempt}`}.brief.txt`);
}

/**
 * The first brief path for this delivery that `create` made. `create` must make
 * the file only when nothing is there and say whether it did, so two deliveries
 * can never share a file. Null when every attempt was taken.
 */
export function claimBriefPath(stateDir: string, name: string, at: number, create: (path: string) => boolean, attempts = BRIEF_ATTEMPTS): string | null {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const path = briefPathFor(stateDir, name, at, attempt);
    if (create(path)) return path;
  }
  return null;
}

/**
 * The line to type for `text`. A prompt within `limit` is typed as it is. A
 * longer one goes whole into the brief at `briefPath`, and the line keeps the
 * prompt's head (the text before its first " — ", the command and its
 * arguments) and names the brief. Refused when there is no head, or the line
 * would still be over `limit`.
 */
export function inlinePrompt(text: string, briefPath: string, limit = INLINE_PROMPT_LIMIT): { ok: true; line: string; brief: string | null } | { ok: false; error: string } {
  if (text.length <= limit) return { ok: true, line: text, brief: null };
  const paste = `the prompt is ${text.length} characters; Claude Code takes more than 800 typed characters as a paste and runs no slash command from it`;
  const cut = text.indexOf(" — ");
  if (cut <= 0) return { ok: false, error: `${paste}. Start it with the command and its arguments, then " — " and the brief, so the brief can go to a file` };
  const line = `${text.slice(0, cut)} — Your brief is in ${briefPath}; read it before anything else.`;
  if (line.length > limit) return { ok: false, error: `${paste}, and with the brief moved to a file the line is still ${line.length} characters, over ${limit}. Shorten the text before " — "` };
  return { ok: true, line, brief: text };
}
