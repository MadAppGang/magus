// What a Claude Code session was asked, read from its transcript
// (`<config dir>/projects/<project>/<session id>.jsonl`). The transcript is the
// proof that a typed prompt arrived; a screen may have scrolled it away.

import { type Stats, closeSync, fstatSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { type Workflow, workflowOf } from "./workflow-prompt.ts";

/** `path` is null while Claude Code has not created the file; every poll looks for it again by configDir and sessionId. `size` is 0 then. */
export type TranscriptMark = { configDir: string; sessionId: string; path: string | null; size: number };
export type TypedTurn = { at: number | null; text: string };

const POLL_MS = 500;
/** Commands that change the session itself and give the model nothing to do. */
const LOCAL_SETTINGS = new Set(["/color", "/rename", "/model", "/effort"]);

/**
 * The session's transcript in whichever project folder holds it, the one
 * written last when several do; null when none does. An entry that cannot be
 * looked into is passed over: this never throws.
 */
function findTranscript(configDir: string, sessionId: string): { path: string; size: number } | null {
  const projects = join(configDir, "projects");
  let folders: string[];
  try {
    folders = readdirSync(projects, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() || entry.isSymbolicLink() ? [entry.name] : []));
  } catch {
    return null;
  }
  let found: { path: string; size: number; mtimeMs: number } | null = null;
  for (const folder of folders) {
    const path = join(projects, folder, `${sessionId}.jsonl`);
    let stat: Stats;
    try {
      stat = statSync(path);
    } catch {
      continue;
    }
    if (stat.isFile() && (found === null || stat.mtimeMs > found.mtimeMs)) found = { path, size: stat.size, mtimeMs: stat.mtimeMs };
  }
  return found;
}

/** Where the session's transcript ends now. Taken before typing, so only what is written after it can show the typed line. */
export function markTranscript(configDir: string, sessionId: string): TranscriptMark {
  const found = findTranscript(configDir, sessionId);
  return { configDir, sessionId, path: found?.path ?? null, size: found?.size ?? 0 };
}

/** The bytes of `path` from `offset` on, as text. Throws when it cannot be read. */
function readFrom(path: string, offset: number): string {
  const fd = openSync(path, "r");
  try {
    const bytes = Buffer.alloc(Math.max(0, fstatSync(fd).size - offset));
    let filled = 0;
    while (filled < bytes.length) {
      const n = readSync(fd, bytes, filled, bytes.length - filled, offset + filled);
      if (n === 0) break;
      filled += n;
    }
    return bytes.toString("utf8", 0, filled);
  } finally {
    closeSync(fd);
  }
}

/**
 * What the raw line of a user's turn holds: the type of a user record, or of a
 * queued prompt. Inside a string these quotes are escaped, so text that only
 * mentions the type does not match.
 */
const TURN_HINT = /"type"\s*:\s*"(?:user|queued_command)"/;
/** The raw line of a tool's result, which is a user record too, and often a long one. */
const TOOL_RESULT_HINT = /"type"\s*:\s*"tool_result"/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The text of a message: a string, or the text blocks of a list. Null for a list that holds a tool result, or none of these. */
function messageText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const blocks = content.filter(isRecord);
  if (blocks.some((block) => block.type === "tool_result")) return null;
  const texts = blocks.flatMap((block) => (block.type === "text" && typeof block.text === "string" ? [block.text] : []));
  return texts.length === 0 ? null : texts.join("\n");
}

/** What was typed: a command's record rebuilt as "/name args", any other text as it is. Null for a local setting and for what a local command printed. */
function typedText(text: string): string | null {
  if (/^\s*<local-command-/.test(text)) return null;
  const name = /^\s*<command-(?:name|message)>/.test(text) ? /<command-name>([\s\S]*?)<\/command-name>/.exec(text)?.[1]?.trim() : undefined;
  if (name === undefined) return LOCAL_SETTINGS.has(text.trim().split(/\s/)[0] ?? "") ? null : text;
  const command = name.startsWith("/") ? name : `/${name}`;
  if (LOCAL_SETTINGS.has(command)) return null;
  const args = /<command-args>([\s\S]*)<\/command-args>/.exec(text)?.[1]?.trim() ?? "";
  return args === "" ? command : `${command} ${args}`;
}

/** The text a transcript record says the user gave, before `typedText` reads it; null for any other record. */
function userText(record: Record<string, unknown>): string | null {
  if (record.isMeta === true || record.isSidechain === true || record.isCompactSummary === true) return null;
  if (record.type === "user") return isRecord(record.message) ? messageText(record.message.content) : null;
  // A prompt that arrived while a turn ran is kept as an attachment of that turn.
  if (record.type !== "attachment" || !isRecord(record.attachment) || record.attachment.type !== "queued_command") return null;
  return messageText(record.attachment.prompt);
}

/**
 * The user's turns, oldest first: no meta record, no sidechain, no tool result,
 * no compaction summary. A prompt queued while Claude Code worked counts. A
 * command reads as "/name args"; a local setting (/color, /rename, /model,
 * /effort) is no turn for the model and is left out. A line that does not
 * parse, such as one still being written, is skipped, and one that cannot be a
 * user's turn is not parsed at all: most of a long transcript is such lines.
 */
export function typedTurns(jsonl: string): TypedTurn[] {
  const turns: TypedTurn[] = [];
  for (const line of jsonl.split("\n")) {
    if (!TURN_HINT.test(line) || TOOL_RESULT_HINT.test(line)) continue;
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(record)) continue;
    const given = userText(record);
    const text = given === null ? null : typedText(given);
    if (text === null) continue;
    const at = typeof record.timestamp === "string" ? Date.parse(record.timestamp) : Number.NaN;
    turns.push({ at: Number.isNaN(at) ? null : at, text });
  }
  return turns;
}

function oneSpaced(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** True when one user turn begins with the whole typed line. Both sides have each run of white space made one space, and are trimmed. */
export function tookLine(turnText: string, typedLine: string): boolean {
  const line = oneSpaced(typedLine);
  return line !== "" && oneSpaced(turnText).startsWith(line);
}

/**
 * Waits until one turn written after `mark` begins with `typedLine`, the line typed
 * into the pane (for a long prompt, the short one that names its brief file).
 * "not-seen": `timeoutMs` passed without it, also when no transcript appeared.
 * "unreadable": the last read of the transcript failed.
 */
export function awaitTaken(mark: TranscriptMark, typedLine: string, o: { timeoutMs: number; pollMs?: number }): "taken" | "not-seen" | "unreadable" {
  const until = Date.now() + o.timeoutMs;
  let path = mark.path;
  for (;;) {
    let outcome: "not-seen" | "unreadable" = "not-seen";
    path ??= findTranscript(mark.configDir, mark.sessionId)?.path ?? null;
    if (path !== null) {
      try {
        if (typedTurns(readFrom(path, mark.size)).some((turn) => tookLine(turn.text, typedLine))) return "taken";
      } catch {
        outcome = "unreadable";
      }
    }
    const left = until - Date.now();
    if (left <= 0) return outcome;
    Bun.sleepSync(Math.min(o.pollMs ?? POLL_MS, left));
  }
}

/** The workflow the session was last asked to run, or null when no turn started one. */
export function workflowSeen(jsonl: string): Workflow | null {
  return typedTurns(jsonl).reduce<Workflow | null>((seen, turn) => workflowOf(turn.text) ?? seen, null);
}
