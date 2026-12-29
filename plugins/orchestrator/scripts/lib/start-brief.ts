// The brief a session gets at its start, and the note of which session last got
// it: `<state>/briefs/<key>.json`. The SessionStart hook gives the brief; a
// session whose hook did not get that far gets it with its next prompt, which
// is what the note decides.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { launchedCommands } from "./grants-file.ts";
import { sessionStartBrief } from "./panel-brief.ts";
import { type StoreContext, writeAtomic } from "./record-store.ts";
import { roleBrief } from "./role-brief.ts";
import type { OrchestratorRecord } from "./state-core.ts";

const PLUGIN_ROOT = join(import.meta.dir, "..", "..");
/** The orch-state CLI the brief names. */
export const ORCH_STATE = join(PLUGIN_ROOT, "scripts", "orch-state.ts");

export function briefNotePath(ctx: StoreContext, key: string): string {
  return join(ctx.stateDir, "briefs", `${key}.json`);
}

/** The ticket's text as the launcher was given it, for the session started under the launch id `key`. */
export function ticketTextPath(ctx: StoreContext, key: string): string {
  return join(ctx.stateDir, "briefs", `${key}.md`);
}

/** The rules of the record's role, or null for triage, whose rules come with its skill. */
function rulesOf(ctx: StoreContext, record: OrchestratorRecord, warn: (why: string) => void): string | null {
  const { role } = record;
  if (role === "triage") return null;
  const skill = join(PLUGIN_ROOT, "skills", role, "SKILL.md");
  const ticketText = ticketTextPath(ctx, record.key);
  try {
    // The skill loader fills this variable in; a brief is text the session copies its commands from.
    const text = readFileSync(skill, "utf8").replaceAll("${CLAUDE_PLUGIN_ROOT}", PLUGIN_ROOT);
    return roleBrief(role, text, {
      skill,
      levels: join(PLUGIN_ROOT, "references", "three-levels.md"),
      ticketText: existsSync(ticketText) ? ticketText : null,
    });
  } catch (err) {
    warn(`the brief carries no role rules: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** The routine commands the settings this session was launched with allow, word for word; null when they allow none. */
function allowedOf(ctx: StoreContext, record: OrchestratorRecord): string | null {
  const commands = launchedCommands(ctx, record.key);
  if (commands.length === 0) return null;
  return [
    "This session's settings allow these commands with no permission dialog, each exactly as written here, alone in its Bash call and run from this session's worktree:",
    ...commands,
    "Give each of these Bash calls a timeout of 600000 ms: a push may run the repo's own checks first, and a deploy takes its time.",
    "Each checks its own conditions and exits 1 with the reason when one does not hold. Exit 3 means that the power is not granted now: it never was, it was taken back, or the grants could not be read. Then push or merge with the ordinary command, which meets the permission checks, and ask the user before a deploy. Any other form of the same action meets the ordinary permission checks.",
  ].join("\n");
}

/**
 * The role's rules first, then the commands its settings allow, then the panel's legend
 * and the session's own row. `launched` is false for a process that is not the one the
 * launcher started for this record: it did not load those settings, so they are left out.
 */
export function startBrief(ctx: StoreContext, record: OrchestratorRecord, now: number, warn: (why: string) => void, launched = true): string {
  const rules = rulesOf(ctx, record, warn);
  const panel = sessionStartBrief(record, now, ORCH_STATE);
  return [rules, launched ? allowedOf(ctx, record) : null, panel].filter((part) => part !== null).join("\n\n");
}

/** Whether the brief of the record `key` was last given to `sessionId`. */
export function briefGiven(ctx: StoreContext, key: string, sessionId: string): boolean {
  try {
    const note = JSON.parse(readFileSync(briefNotePath(ctx, key), "utf8")) as { schema?: unknown; key?: unknown; session?: unknown } | null;
    return note?.schema === 1 && note.key === key && note.session === sessionId;
  } catch {
    return false;
  }
}

export function noteBrief(ctx: StoreContext, key: string, sessionId: string, at: number): void {
  writeAtomic(briefNotePath(ctx, key), `${JSON.stringify({ schema: 1, key, session: sessionId, at })}\n`);
}

export function forgetBrief(ctx: StoreContext, key: string): void {
  rmSync(briefNotePath(ctx, key), { force: true });
}
