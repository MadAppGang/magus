// The brief a session gets at its start, and the note of which session last got
// it: `<state>/briefs/<key>.json`. The SessionStart hook gives the brief; a
// session whose hook did not get that far gets it with its next prompt, which
// is what the note decides.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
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

/** The role's rules first, then the panel's legend and the session's own row. */
export function startBrief(ctx: StoreContext, record: OrchestratorRecord, now: number, warn: (why: string) => void): string {
  const rules = rulesOf(ctx, record, warn);
  const panel = sessionStartBrief(record, now, ORCH_STATE);
  return rules === null ? panel : `${rules}\n\n${panel}`;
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
