// Pure: what the hooks tell a session about the orchestrator panel. The legend of the
// panel's states, the session's own row as the panel draws it, the SessionStart brief, the
// UserPromptSubmit reminder while the session's record is blocked, and the hook JSON that
// carries them. No IO, no clock: `now` and the orch-state path arrive as arguments.

import { basename, dirname } from "node:path";
import { scriptCommand } from "./command-form.ts";
import { CHILD_BLOCKED, type OrchestratorRecord, progressOf } from "./state-core.ts";

/** The legend, one line per state the panel can show. */
export const PANEL_LEGEND = [
  "The orchestrator panel shows the user one row per session of this family, this one included: the status band above the prompt, its Show panel, and under herdr the sidebar. Its states:",
  "- working: a turn is running.",
  "- idle: at rest, with nothing recorded to wait on.",
  "- waiting: on a dependency the session recorded with orch-state dep add.",
  '- needs you: the session ran orch-state block "<reason>", and the row shows that reason; or Claude Code is showing the user a permission or question dialog. Under herdr the sidebar also says needs you whenever herdr sees such a dialog.',
  "- blocked, or waiting: a child's row, when the child ran orch-state block or shows a dialog. The row of its manager then says needs you, with the child's name and reason.",
  "- done: the session ran orch-state done.",
  "- gone: its process ended. That is not a failure.",
  "- unknown: the panel could not read whether the session runs.",
  "Rows that are done or gone fold into one closing line after a few minutes, unless they hold a shared environment, or are done and still blocked.",
].join("\n");

/** Recorded reasons are cut to this many characters before quoting. */
const REASON_MAX = 300;

/** An age as the band formats it: `12s`, `3m`, `2h`, `4d`. */
function ageText(since: number, now: number): string {
  const s = Math.max(0, Math.floor((now - since) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

/** `14:02 UTC, 12m ago`; empty for null. Ages as the band formats them (s, m, h, d). */
export function sinceText(since: number | null, now: number): string {
  if (since === null || !Number.isFinite(since)) return "";
  const d = new Date(since);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm} UTC, ${ageText(since, now)} ago`;
}

/** A recorded reason as one line: cut, then JSON-quoted, so quotes and newlines stay escaped. */
function quoted(reason: string): string {
  const chars = [...reason];
  return JSON.stringify(chars.length > REASON_MAX ? chars.slice(0, REASON_MAX).join("") : reason);
}

/**
 * What the row names the session by: the ticket id, else the name, else the key. A name led by
 * the lower-cased ticket id and `-` reads `<ticket id> <rest of the name>`, as the band labels it.
 */
function subjectOf(record: OrchestratorRecord): string {
  const id = record.ticket?.id ?? "";
  const name = record.name;
  if (id !== "" && name !== null) {
    const lead = `${id.toLowerCase()}-`;
    if (name.startsWith(lead) && name.length > lead.length) return `${id} ${name.slice(lead.length)}`;
  }
  return id !== "" ? id : (name ?? record.key);
}

type OwnState = { word: "needs you" | typeof CHILD_BLOCKED | "done" | "waiting" | "active"; since: number | null };

/**
 * The word the session's own row carries, from its record alone: needs you (blocked; a child
 * is blocked, with its manager), done, waiting (an open dependency), else active. The hook
 * runs in the live session, so it cannot be gone; it cannot tell working from idle, which the
 * band shows.
 */
function ownState(record: OrchestratorRecord): OwnState {
  if (record.blocked !== null && record.state !== "done") return { word: record.role === "child" ? CHILD_BLOCKED : "needs you", since: record.blocked.since };
  if (record.state === "done") return { word: "done", since: record.doneAt };
  const open = record.deps.find((d) => d.doneAt === null);
  if (open !== undefined) return { word: "waiting", since: open.since };
  return { word: "active", since: null };
}

/** `needs you since 14:02 UTC, 12m ago. Tasks 3/7 done. Waits on: … Holds: …` */
function rowState(record: OrchestratorRecord, now: number): string {
  const state = ownState(record);
  const since = sinceText(state.since, now);
  const parts = [since === "" ? `${state.word}.` : `${state.word} since ${since}.`];
  const progress = progressOf(record.tasks);
  if (progress !== null) parts.push(`Tasks ${progress.done}/${progress.total} done.`);
  const open = record.deps.filter((d) => d.doneAt === null);
  if (open.length > 0) parts.push(`Waits on: ${open.map((d) => `${d.kind} ${d.ref}`).join("; ")}.`);
  if (record.holds.length > 0) parts.push(`Holds: ${record.holds.map((h) => h.what).join(", ")}.`);
  return parts.join(" ");
}

/** The command that clears the session's blocked mark. `orchState` is the script's path, `<plugin folder>/scripts/orch-state.ts`. */
function unblockCommand(orchState: string): string {
  const scripts = dirname(orchState);
  return `${scriptCommand(dirname(scripts), `${basename(scripts)}/${basename(orchState)}`)} unblock`;
}

/**
 * The session's own row as the panel draws it, from its record alone (the hook runs in the
 * live session, so liveness is known): role, subject, the word (`needs you`, for a child
 * `blocked, with its manager`; `done`, `waiting`, else `active`), since, tasks done/total,
 * open dependencies, holds.
 */
export function ownEntry(record: OrchestratorRecord, now: number): string {
  return `the ${record.role} row ${JSON.stringify(subjectOf(record))} (record ${record.key}): ${rowState(record, now)}`;
}

/** SessionStart additionalContext: header line, PANEL_LEGEND, ownEntry, and the blocked line when blocked. */
export function sessionStartBrief(record: OrchestratorRecord, now: number, orchState: string): string {
  const lines = [
    `Orchestrator panel: this session is the ${record.role} row ${JSON.stringify(subjectOf(record))} (record ${record.key}).`,
    PANEL_LEGEND,
    `This session's row now: ${rowState(record, now)}`,
  ];
  if (record.blocked !== null && record.state !== "done") {
    lines.push(
      `It shows ${ownState(record).word} because this session ran orch-state block with the reason: ${quoted(record.blocked.reason)}. When ${record.role === "child" ? "your manager or the user" : "the user"} asks what you need, answer from that reason. Once it is answered or no longer applies, run: ${unblockCommand(orchState)}`,
    );
  }
  return lines.join("\n");
}

/** UserPromptSubmit additionalContext while `record.blocked` is set; null otherwise. */
export function needsYouReminder(record: OrchestratorRecord, now: number, orchState: string): string | null {
  if (record.blocked === null) return null;
  const since = sinceText(record.blocked.since, now);
  const when = since === "" ? "" : ` since ${since}`;
  return `Orchestrator panel: this session's row shows "${record.role === "child" ? CHILD_BLOCKED : "needs you"}"${when}, with the reason this session recorded: ${quoted(record.blocked.reason)}. If this prompt answers it, or it no longer applies, run: ${unblockCommand(orchState)}`;
}

/** `{"hookSpecificOutput":{"hookEventName":event,"additionalContext":text}}` */
export function hookContext(event: "SessionStart" | "UserPromptSubmit" | "PostToolUse", text: string): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
}
