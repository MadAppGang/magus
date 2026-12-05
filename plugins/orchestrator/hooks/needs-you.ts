#!/usr/bin/env bun
// UserPromptSubmit hook: while this session's record is blocked, tells the
// session on every prompt that its panel row shows "needs you", with the reason
// it recorded and the command that clears the mark once the user has answered.
//
// Stdin: { session_id, hook_event_name, prompt, cwd }. A session that owns no
// record costs one read of its alias and prints nothing; so does a record that
// is not blocked. Otherwise prints one JSON line whose
// hookSpecificOutput.additionalContext is the reminder. Never writes. Exits 0
// on every path, within a 2 s watchdog.

import { homedir } from "node:os";
import { join } from "node:path";
import { hookContext, needsYouReminder } from "../scripts/lib/panel-brief.ts";
import { type StoreContext, claudeConfigDirOf, ownedKey, readRecord } from "../scripts/lib/record-store.ts";
import { stateDir } from "../scripts/lib/window.ts";

const WATCHDOG_MS = 2_000;
/** The orch-state CLI the reminder names, beside this plugin's hooks. */
const ORCH_STATE = join(import.meta.dir, "..", "scripts", "orch-state.ts");

async function main(): Promise<string | null> {
  const payload = JSON.parse(await Bun.stdin.text()) as { session_id?: unknown };
  const sessionId = payload.session_id;
  if (typeof sessionId !== "string") return null;
  const home = process.env.HOME || homedir();
  const ctx: StoreContext = { stateDir: stateDir(process.env, home), claudeConfigDir: claudeConfigDirOf(process.env, home) };
  // ownedKey refuses an id that is not a valid session id before it touches a path
  const key = ownedKey(ctx, sessionId);
  if (key === null) return null;
  const record = readRecord(ctx, key);
  if (record === null) return null;
  const text = needsYouReminder(record, Date.now(), ORCH_STATE);
  return text === null ? null : hookContext("UserPromptSubmit", text);
}

setTimeout(() => process.exit(0), WATCHDOG_MS);
try {
  const out = await main();
  if (out !== null) await Bun.write(Bun.stdout, `${out}\n`);
} catch {
  // A record that cannot be read must never block the prompt.
}
process.exit(0);
