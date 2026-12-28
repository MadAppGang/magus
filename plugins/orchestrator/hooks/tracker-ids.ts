#!/usr/bin/env bun
// PostToolUse hook on Linear MCP tools: keeps the issue ids a manager's read
// showed, so the guard can tell which ticket a later write means. The write
// tools take an issue's UUID, the record names its tickets by key, and only a
// tracker read shows both. What is kept, and for how long, is decided in
// scripts/lib/tracker-ids.ts; it goes to tracker-ids/<record key>.json, under
// the server part of the tool's name, which is what the guard looks it up by.
//
// Only the tools that answer with the server's own issue records are learned
// from (`showsIssues`). Any other answer may be text somebody wrote, a file
// shaped like an issue for one, and would teach a false id.
//
// The role and the tickets come only from the record this session owns, as in
// guard.ts. Every other session, a child and triage included, writes nothing.
//
// Stdin: the PostToolUse payload { session_id, tool_name, tool_response }.
// Prints nothing on stdout. Exits 0 on every path, within a 3 s watchdog. A
// write that is skipped (another process holds the record's lock for 1 s) or
// fails is named on stderr: the guard then refuses a write by that id and says
// which read repairs it.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isSessionId } from "../scripts/lib/state-core.ts";
import { stateDir } from "../scripts/lib/window.ts";

const WATCHDOG_MS = 3_000;

type Payload = { session_id?: unknown; tool_name?: unknown; tool_response?: unknown };

async function main(): Promise<void> {
  const payload = JSON.parse(await Bun.stdin.text()) as Payload;
  const sessionId = payload.session_id;
  const toolName = payload.tool_name;
  if (typeof sessionId !== "string" || !isSessionId(sessionId) || typeof toolName !== "string") return;

  const home = process.env.HOME || homedir();
  const dir = stateDir(process.env, home);
  // Fast path: a session that was never bound has no alias. One stat, no further imports.
  if (!existsSync(join(dir, "by-session", sessionId))) return;

  const store = await import("../scripts/lib/record-store.ts");
  const ctx = { stateDir: dir, claudeConfigDir: store.claudeConfigDirOf(process.env, home) };
  const key = store.ownedKey(ctx, sessionId);
  const identity = key === null ? null : store.readIdentity(ctx, key);
  if (key === null || identity?.role !== "manager") return;

  const { mcpToolParts, ownTicketOf } = await import("../scripts/lib/guard-core.ts");
  const { isLinearServer, showsIssues } = await import("../scripts/lib/tracker-tools.ts");
  const { issuesIn, learn, parseTrackerIds, trackerIdsPath } = await import("../scripts/lib/tracker-ids.ts");
  const parts = mcpToolParts(toolName);
  if (parts === null || !isLinearServer(parts.server) || !showsIssues(parts.name)) return;
  const own = ownTicketOf(identity.ticket, identity.alsoTickets);
  const claimed = own === null ? [] : [own, ...(own.also ?? [])].flatMap((ticket) => (ticket.tracker === "key" ? [ticket.key] : []));
  const found = claimed.length === 0 ? [] : issuesIn(payload.tool_response, parts.name);
  if (found.length === 0) return;

  const now = Date.now();
  store.updateJson(ctx, store.HOOK_LOCK_WAIT_MS, {
    lock: store.recordLock(key),
    path: trackerIdsPath(ctx, key),
    damaged: "replace",
    read: (text) => parseTrackerIds(text, key),
    change: (ids) => learn(ids, parts.server, found, claimed, now),
  });
}

setTimeout(() => process.exit(0), WATCHDOG_MS);
try {
  await main();
} catch (err) {
  console.error(`orchestrator tracker-ids: the ids of this read were not kept: ${err instanceof Error ? err.message : String(err)}`);
}
process.exit(0);
