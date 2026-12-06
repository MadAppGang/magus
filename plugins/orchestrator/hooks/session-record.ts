#!/usr/bin/env bun
// SessionStart and SessionEnd hook: binds an orchestrated session to its state
// record, keeps the record's process and herdr ids current, tells the session
// its own panel row and the panel's legend, and clears the session's herdr
// title and labels when it ends.
//
// SessionStart (startup, resume, clear): the session binds by one of the
// store's routes. It already owns its record (a refresh), its id names a
// record whose session is gone (resume), ORCHESTRATOR_CLAIM names an unbound
// claim (claim), or a /clear left this very process's record on the old id
// (clear). A nested session that inherited ORCHESTRATOR_CLAIM meets none of
// them and binds nothing. After a bind the record is published to herdr, and
// when the last cleanup is more than 15 minutes old, `orch-state cleanup
// --background` is started detached: it removes what ended sessions left
// behind and prunes old state, outside this hook's watchdog. One `stat` of the
// stamp decides; ORCHESTRATOR_CLEANUP=off starts nothing. Last, the brief
// (scripts/lib/panel-brief.ts) is printed: the legend and the session's own row.
// Whenever ORCHESTRATOR_CLAIM is set, bound or not, the attempt is left in
// claims/<launch id>.attempt: { sessionId, result: "bound"|"unbound", reason,
// at }, the reason being the route it bound by or why it did not, for
// child-pane.ts to explain a claim that stays unbound.
//
// SessionStart (compact): compaction keeps the session id and the process, so
// nothing is bound, published or cleaned up. A session that owns its record
// gets the same brief again, since compaction dropped it from the context.
//
// SessionEnd (any reason but clear, whose SessionStart follows at once): when
// this session owns its record and this process holds it (not a second
// process that resumed the same id while the first runs), the herdr title and
// labels are cleared.
//
// Stdin: { session_id, hook_event_name, source?, reason?, cwd }. SessionStart
// of a session that owns its record prints one JSON line whose
// hookSpecificOutput.additionalContext is the brief; every other path prints
// nothing. Exits 0 on every path, within a 3 s watchdog: a slow herdr publish
// that uses the watchdog up leaves the brief out, never the session blocked.
// Writes only the identity file and the attempt breadcrumb, never the progress file.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { herdrIdsOf } from "../scripts/lib/herdr-meta.ts";
import { clearRecord, publishRecord } from "../scripts/lib/herdr-publish.ts";
import { recordMuxOf, sessionMuxNow } from "../scripts/lib/mux/session.ts";
import {
  type BindResult,
  type ClaimAttempt,
  type StoreContext,
  aliasPath,
  bindSession,
  claudeConfigDirOf,
  ownPid,
  ownedKey,
  readRecord,
  safeCwd,
  writableKey,
  writeClaimAttempt,
} from "../scripts/lib/record-store.ts";
import { maybeSpawnCleanup } from "../scripts/lib/cleanup-spawn.ts";
import { hookContext, sessionStartBrief } from "../scripts/lib/panel-brief.ts";
import { isSessionId } from "../scripts/lib/state-core.ts";
import { stateDir } from "../scripts/lib/window.ts";

const WATCHDOG_MS = 3_000;
/** The orch-state CLI the brief names, beside this plugin's hooks. */
const ORCH_STATE = join(import.meta.dir, "..", "scripts", "orch-state.ts");

type HookPayload = { session_id?: unknown; hook_event_name?: unknown; source?: unknown; reason?: unknown; cwd?: unknown };

function storeContext(env: NodeJS.ProcessEnv): StoreContext {
  const home = env.HOME || homedir();
  return { stateDir: stateDir(env, home), claudeConfigDir: claudeConfigDirOf(env, home) };
}

/** The SessionStart output for the record under `key`, or null when it cannot be read. */
function briefOf(ctx: StoreContext, key: string): string | null {
  const record = readRecord(ctx, key);
  return record === null ? null : hookContext("SessionStart", sessionStartBrief(record, Date.now(), ORCH_STATE));
}

/** Leaves the bind attempt's breadcrumb for the launcher's diagnostics; a failed write is ignored. */
function leaveAttempt(ctx: StoreContext, claimId: string, attempt: ClaimAttempt): void {
  try {
    writeClaimAttempt(ctx, claimId, attempt);
  } catch {
    // The breadcrumb only explains a missing bind; without it the launcher says the hook never ran.
  }
}

/** The text to print on stdout, or null for none. */
function sessionStart(ctx: StoreContext, sessionId: string, payload: HookPayload, env: NodeJS.ProcessEnv): string | null {
  const source = typeof payload.source === "string" ? payload.source : "";
  if (source === "compact") {
    const key = ownedKey(ctx, sessionId);
    return key === null ? null : briefOf(ctx, key);
  }
  const claimId = env.ORCHESTRATOR_CLAIM?.trim() || null;
  // A plain session: no alias to resume, no claim, not a /clear. Nothing to bind.
  if (claimId === null && source !== "clear" && !existsSync(aliasPath(ctx, sessionId))) return null;

  const now = Date.now();
  const home = env.HOME || homedir();
  const session = sessionMuxNow(env, { home, stateDir: ctx.stateDir });
  let bound: BindResult;
  try {
    bound = bindSession(ctx, {
      sessionId,
      claimId,
      cwd: typeof payload.cwd === "string" && payload.cwd !== "" ? payload.cwd : safeCwd(env, home),
      herdr: herdrIdsOf(env, session),
      mux: recordMuxOf(session),
      now,
      self: ownPid(ctx.claudeConfigDir),
      allowClear: source === "clear",
    });
  } catch (err) {
    if (claimId !== null) leaveAttempt(ctx, claimId, { sessionId, result: "unbound", reason: `write-failed: ${err instanceof Error ? err.message : String(err)}`, at: now });
    throw err;
  }
  if (claimId !== null) leaveAttempt(ctx, claimId, { sessionId, result: bound.ok ? "bound" : "unbound", reason: bound.ok ? bound.route : bound.why, at: now });
  if (!bound.ok) return null;

  const record = readRecord(ctx, bound.key);
  if (record !== null) publishRecord(record, env);
  maybeSpawnCleanup(ctx, env);
  return briefOf(ctx, bound.key);
}

function sessionEnd(ctx: StoreContext, sessionId: string, payload: HookPayload, env: NodeJS.ProcessEnv): void {
  if (payload.reason === "clear") return;
  if (!existsSync(aliasPath(ctx, sessionId))) return;
  // Only the process that holds the record clears it: a second process on the same id leaves it alone.
  const owned = writableKey(ctx, sessionId, ownPid(ctx.claudeConfigDir));
  if (!owned.ok) return;
  const record = readRecord(ctx, owned.key);
  if (record !== null) clearRecord(record, env, Date.now());
}

async function main(): Promise<void> {
  const payload = JSON.parse(await Bun.stdin.text()) as HookPayload;
  const sessionId = payload.session_id;
  if (typeof sessionId !== "string" || !isSessionId(sessionId)) return;
  const ctx = storeContext(process.env);
  if (payload.hook_event_name === "SessionStart") {
    const out = sessionStart(ctx, sessionId, payload, process.env);
    if (out !== null) await Bun.write(Bun.stdout, `${out}\n`);
  } else if (payload.hook_event_name === "SessionEnd") sessionEnd(ctx, sessionId, payload, process.env);
}

setTimeout(() => process.exit(0), WATCHDOG_MS);
try {
  await main();
} catch {
  // A record that cannot be written must never block the session.
}
process.exit(0);
