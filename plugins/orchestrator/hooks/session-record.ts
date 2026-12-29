#!/usr/bin/env bun
// SessionStart and SessionEnd hook: binds an orchestrated session to its state
// record, gives the session its brief (its role's rules, its own panel row and
// the panel's legend), keeps the record's process and place current, and clears
// the session's herdr title and labels when it ends.
//
// SessionStart, on every source, does these in this order. Each has its own end,
// counted from the start of the hook, so that a slow multiplexer costs the
// session its place for now, never its record or its brief:
//
//   bind      by 1.2 s   the session's record, by one of the store's routes: it owns the
//                        record already (a refresh, a compaction), its id names a record
//                        whose session is gone (resume), ORCHESTRATOR_CLAIM names an unbound
//                        claim (claim), or a /clear left this very process's record on the old
//                        id (clear). A nested session that inherited ORCHESTRATOR_CLAIM meets
//                        none of them and binds nothing. The stored place is kept as it is
//   brief     at once    printed and flushed, then noted in briefs/<key>.json
//   cleanup   at once    when the last cleanup is more than 15 minutes old, `orch-state cleanup
//                        --background` is started detached: it removes what ended sessions left
//                        behind and prunes old state. One `stat` of the stamp decides;
//                        ORCHESTRATOR_CLEANUP=off starts nothing. This plugin's folder is noted
//                        in plugin-root.json
//   place     by 2.7 s   the pane this session runs in now, written into its record. A place
//                        that could not be read, or that ORCHESTRATOR_MULTIPLEXER moved to
//                        the outer multiplexer, leaves the stored one
//   publish   by 2.9 s   the record's title and labels to its herdr pane; left to the next
//                        orch-state write when this run did not write the place, or when less
//                        than 200 ms is left
//
// Whenever ORCHESTRATOR_CLAIM is set, bound or not, the attempt is left in
// claims/<launch id>.attempt: { sessionId, result: "bound"|"unbound", reason,
// at }, the reason being the route it bound by or why it did not, for
// child-pane.ts to explain a claim that stays unbound.
//
// SessionEnd (any reason but clear, whose SessionStart follows at once): when
// this session owns its record and this process holds it (not a second
// process that resumed the same id while the first runs), the herdr title and
// labels are cleared.
//
// Stdin: { session_id, hook_event_name, source?, reason?, cwd }. SessionStart
// of a session it binds prints one JSON line whose
// hookSpecificOutput.additionalContext is the brief. When the record of a
// session that owns one could not be written (another process kept it locked, or
// the write failed), nothing is printed and the brief's note is gone, so
// needs-you.ts gives the brief with the next prompt. A session that had a record
// to bind, owns none and could not bind it, a missing or unreadable claim
// included, is told the `orch-state.ts register` command that gives it its role:
// until it is bound, the guard takes it for a session with no role. With a
// claim, needs-you.ts also tries the bind again with the next prompt. Every
// other path prints nothing. Exits 0 on every path, within a 3 s watchdog.
// Writes the identity, the brief's note, the attempt breadcrumb and
// plugin-root.json, never the progress file.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clearRecord, publishRecord } from "../scripts/lib/herdr-publish.ts";
import { callerPlace, placeDeps } from "../scripts/lib/mux/place.ts";
import {
  BIND_LOCK_WAIT_MS,
  type StoreContext,
  aliasPath,
  claudeConfigDirOf,
  moveRecord,
  notePluginRoot,
  ownPid,
  ownedKey,
  readRecord,
  recordedPlace,
  writableKey,
} from "../scripts/lib/record-store.ts";
import { maybeSpawnCleanup } from "../scripts/lib/cleanup-spawn.ts";
import { bindFromHook, claimIdOf } from "../scripts/lib/hook-bind.ts";
import { hookContext } from "../scripts/lib/panel-brief.ts";
import { forgetBrief, noteBrief, startBrief } from "../scripts/lib/start-brief.ts";
import { isSessionId } from "../scripts/lib/state-core.ts";
import { stateDir } from "../scripts/lib/window.ts";

const WATCHDOG_MS = 3_000;
/** When this process started, in whole milliseconds as a spawn's timeout needs them: loading the modules counts too. */
const STARTED_AT = Math.floor(Date.now() - performance.now());
/** When each step has to be over, from the start of the hook. */
const BIND_BY_MS = 1_200;
const PLACE_BY_MS = 2_500;
const PUBLISH_BY_MS = 2_900;
const PLACE_MAX_MS = 1_200;
/** How long the short writes after the brief wait for their lock. */
const LATE_LOCK_WAIT_MS = 200;
const PUBLISH_MIN_MS = 200;
const PLUGIN_ROOT = join(import.meta.dir, "..");

type HookPayload = { session_id?: unknown; hook_event_name?: unknown; source?: unknown; reason?: unknown; cwd?: unknown };

function storeContext(env: NodeJS.ProcessEnv): StoreContext {
  const home = env.HOME || homedir();
  return { stateDir: stateDir(env, home), claudeConfigDir: claudeConfigDirOf(env, home) };
}

/** The time left until `byMs` after the hook's start. */
function leftUntil(byMs: number): number {
  return Math.max(0, STARTED_AT + byMs - Date.now());
}

function warn(message: string): void {
  console.error(`orchestrator session-record: ${message}`);
}

/** Prints one hook answer, and returns once it has been written. */
async function print(text: string): Promise<void> {
  await Bun.write(Bun.stdout, `${hookContext("SessionStart", text)}\n`);
}

/** Runs a step whose failure costs the session nothing but that step. */
function attempt(what: string, step: () => void): void {
  try {
    step();
  } catch (err) {
    warn(`${what}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** The key of the record this session is bound to now, or null; prints what a session that stays unbound has to know. */
async function bind(ctx: StoreContext, sessionId: string, payload: HookPayload, env: NodeJS.ProcessEnv): Promise<string | null> {
  const source = typeof payload.source === "string" ? payload.source : "";
  // A plain session: no alias to resume, no claim, not a /clear. Nothing to bind.
  if (claimIdOf(env) === null && source !== "clear" && !existsSync(aliasPath(ctx, sessionId))) return null;

  const owned = ownedKey(ctx, sessionId);
  // The note says the brief is in the context, and this start may have dropped it from there.
  if (owned !== null) attempt("the brief's note stays", () => forgetBrief(ctx, owned));
  const bound = bindFromHook(ctx, {
    sessionId,
    cwd: payload.cwd,
    env,
    allowClear: source === "clear",
    waitMs: Math.min(BIND_LOCK_WAIT_MS, leftUntil(BIND_BY_MS)),
    warn,
  });
  if (bound.key === null && bound.notice !== null) await print(bound.notice);
  return bound.key;
}

async function giveBrief(ctx: StoreContext, key: string, sessionId: string, launched: boolean): Promise<void> {
  const record = readRecord(ctx, key);
  if (record === null) return;
  await print(startBrief(ctx, record, Date.now(), warn, launched));
  attempt("the brief is not noted", () => noteBrief(ctx, key, sessionId, Date.now()));
}

function ownVersion(): string {
  const manifest = JSON.parse(readFileSync(join(PLUGIN_ROOT, ".claude-plugin", "plugin.json"), "utf8")) as { version?: unknown };
  return typeof manifest.version === "string" ? manifest.version : "";
}

async function sessionStart(ctx: StoreContext, sessionId: string, payload: HookPayload, env: NodeJS.ProcessEnv): Promise<void> {
  const key = await bind(ctx, sessionId, payload, env);
  if (key === null) return;
  // The launch line carries the claim and the settings together, and a resumed session has another line.
  await giveBrief(ctx, key, sessionId, payload.source !== "resume" && claimIdOf(env) === key);

  maybeSpawnCleanup(ctx, env);
  attempt("the plugin's folder is not noted", () => void notePluginRoot(ctx, { root: PLUGIN_ROOT, version: ownVersion(), waitMs: LATE_LOCK_WAIT_MS }));

  let placed = false;
  attempt("the session's place was not written", () => {
    const budgetMs = Math.min(PLACE_MAX_MS, leftUntil(PLACE_BY_MS));
    const place = callerPlace(env, placeDeps(env, { home: env.HOME || homedir(), budgetMs }));
    const to = recordedPlace(place);
    if (to !== "keep") {
      moveRecord(ctx, { key, to, now: Date.now(), waitMs: LATE_LOCK_WAIT_MS });
      placed = true;
    } else if (!place.ok) warn(place.error);
  });
  // The stored pane may be another session's by now.
  if (!placed) return;

  const record = readRecord(ctx, key);
  const leftMs = leftUntil(PUBLISH_BY_MS);
  if (record !== null && leftMs >= PUBLISH_MIN_MS) publishRecord(record, env, leftMs);
}

function sessionEnd(ctx: StoreContext, sessionId: string, payload: HookPayload, env: NodeJS.ProcessEnv): void {
  if (payload.reason === "clear") return;
  if (!existsSync(aliasPath(ctx, sessionId))) return;
  // Only the process that holds the record clears it: a second process on the same id leaves it alone.
  const deadline = STARTED_AT + BIND_BY_MS;
  const owned = writableKey(ctx, sessionId, ownPid(ctx.claudeConfigDir, deadline), deadline);
  if (!owned.ok) return;
  const record = readRecord(ctx, owned.key);
  if (record !== null) clearRecord(record, env, Date.now());
}

async function main(): Promise<void> {
  const payload = JSON.parse(await Bun.stdin.text()) as HookPayload;
  const sessionId = payload.session_id;
  if (typeof sessionId !== "string" || !isSessionId(sessionId)) return;
  const ctx = storeContext(process.env);
  if (payload.hook_event_name === "SessionStart") await sessionStart(ctx, sessionId, payload, process.env);
  else if (payload.hook_event_name === "SessionEnd") sessionEnd(ctx, sessionId, payload, process.env);
}

setTimeout(() => process.exit(0), WATCHDOG_MS);
try {
  await main();
} catch {
  // A record that cannot be written must never block the session.
}
process.exit(0);
