#!/usr/bin/env bun
// UserPromptSubmit hook: gives a session its start brief when the SessionStart
// hook did not, binding a session with a launch claim that has no record yet
// first, and, while the session's record is blocked, tells it on every
// prompt that its panel row shows "needs you" (a child's: blocked, with its
// manager), with the reason it recorded and
// the command that clears the mark once the user has answered.
//
// The brief is given when briefs/<key>.json is missing or names another session:
// the SessionStart hook removes that note before it binds and writes it after it
// printed the brief. This hook writes the note too, once it has printed the
// brief. A session killed between the two gets the brief twice.
//
// A bind that failed at the start is tried again while ORCHESTRATOR_CLAIM is set
// and the session owns no record, so that its role, its brief and the guard are
// there before the turn. It writes the record and the attempt's breadcrumb; the
// place is left to the next orch-state call. A bind that fails again prints the
// `orch-state.ts register` command, unless another live session holds the record.
//
// Stdin: { session_id, hook_event_name, prompt, cwd }. A session that owns no
// record and has no claim costs one read of its alias and prints nothing. A
// record that is not blocked and whose brief was given prints nothing either. Otherwise prints one JSON line whose
// hookSpecificOutput.additionalContext is the brief, the reminder, or both.
// Exits 0 on every path, within a 2 s watchdog.

import { homedir } from "node:os";
import { bindFromHook, claimIdOf } from "../scripts/lib/hook-bind.ts";
import { hookContext, needsYouReminder } from "../scripts/lib/panel-brief.ts";
import { BIND_LOCK_WAIT_MS, type StoreContext, claudeConfigDirOf, ownedKey, readRecord } from "../scripts/lib/record-store.ts";
import { ORCH_STATE, briefGiven, noteBrief, startBrief } from "../scripts/lib/start-brief.ts";
import { stateDir } from "../scripts/lib/window.ts";

const WATCHDOG_MS = 2_000;
/** When a bind has to be over, from the start of the hook: loading the modules counts too. */
const BIND_BY_MS = 1_200;

function warn(why: string): void {
  console.error(`orchestrator needs-you: ${why}`);
}

async function print(text: string): Promise<void> {
  await Bun.write(Bun.stdout, `${hookContext("UserPromptSubmit", text)}\n`);
}

async function main(): Promise<void> {
  const payload = JSON.parse(await Bun.stdin.text()) as { session_id?: unknown; cwd?: unknown };
  const sessionId = payload.session_id;
  if (typeof sessionId !== "string") return;
  const home = process.env.HOME || homedir();
  const ctx: StoreContext = { stateDir: stateDir(process.env, home), claudeConfigDir: claudeConfigDirOf(process.env, home) };
  // ownedKey refuses an id that is not a valid session id before it touches a path
  let key = ownedKey(ctx, sessionId);
  if (key === null) {
    if (claimIdOf(process.env) === null) return;
    const waitMs = Math.max(0, Math.min(BIND_LOCK_WAIT_MS, BIND_BY_MS - performance.now()));
    const bound = bindFromHook(ctx, { sessionId, cwd: payload.cwd, env: process.env, allowClear: true, waitMs, warn });
    if (bound.key === null) {
      if (bound.notice !== null) await print(bound.notice);
      return;
    }
    key = bound.key;
  }
  const record = readRecord(ctx, key);
  if (record === null) return;
  const now = Date.now();
  const missing = !briefGiven(ctx, key, sessionId);
  const brief = missing ? startBrief(ctx, record, now, warn, claimIdOf(process.env) === key) : null;
  const text = [brief, needsYouReminder(record, now, ORCH_STATE)].filter((part) => part !== null).join("\n\n");
  if (text === "") return;
  await print(text);
  if (missing) noteBrief(ctx, key, sessionId, now);
}

setTimeout(() => process.exit(0), WATCHDOG_MS);
try {
  await main();
} catch {
  // A record that cannot be read must never block the prompt.
}
process.exit(0);
