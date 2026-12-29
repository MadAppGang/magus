#!/usr/bin/env bun
// PostToolUse hook on AskUserQuestion: closes the questions of this session's
// record that the user has just answered, each with its answer, so triage's
// board stops showing them.
//
// A question names the asks it settles by the tag it ends with, `[a3]` or
// `[a3, a4]` (`askTag`). Without a tag, an open ask with exactly the question's
// text is meant, and when there is none the question was not one of them. Only
// this session's own asks are closed: a tag led by another session's name,
// `[<session>/a3]`, closes nothing here. A question that was dismissed or has no
// answer leaves its ask open. Only the process the record is bound to closes
// anything, proven under the record's lock.
//
// Stdin: the PostToolUse payload { session_id, tool_response }, whose response
// carries { answers }: the question's text to the answer, the labels of several
// choices joined by ", ". Prints nothing on stdout. Exits 0 on every path,
// within a 3 s watchdog. An ask that stays open although it was answered is
// named on stderr with the command that closes it, or with the damaged file.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type OrchestratorAsk, askIdsOf, isSessionId, openAskOf } from "../scripts/lib/state-core.ts";
import { stateDir } from "../scripts/lib/window.ts";

const WATCHDOG_MS = 3_000;
/** How long the processes may be asked whose record it is, before the lock and again under it. */
const PROOF_MS = 800;
const NOT_THIS_PROCESS = "the record belongs to another running process of this session, or it could not be told that it is this one's";
const NO_RECORD = "no record of this session was found, or it could not be read";
const PLUGIN_ROOT = join(import.meta.dir, "..");

type Payload = { session_id?: unknown; tool_response?: unknown };

function warn(why: string): void {
  console.error(`orchestrator user-answer: ${why}`);
}

/** The answered questions of a tool response: the question's text and the answer. */
function answersIn(response: unknown): { question: string; answer: string }[] {
  const answers = (response as { answers?: unknown } | null)?.answers;
  if (typeof answers !== "object" || answers === null || Array.isArray(answers)) return [];
  return Object.entries(answers).flatMap(([question, answer]) => (typeof answer === "string" && answer.trim() !== "" ? [{ question, answer }] : []));
}

/** The open asks the answered questions settle, each with its answer. */
function closingOf(answered: readonly { question: string; answer: string }[], asks: readonly OrchestratorAsk[]): Map<string, string> {
  const closing = new Map<string, string>();
  for (const { question, answer } of answered) {
    const ids = askIdsOf(question);
    if (ids === null) {
      const same = openAskOf(asks, question.trim());
      if (same !== undefined) closing.set(same.id, answer);
      continue;
    }
    for (const id of ids) {
      if (asks.some((a) => a.id === id && a.closedAt === null)) closing.set(id, answer);
      else warn(`the question names ${id}, which is no open question of this session`);
    }
  }
  return closing;
}

/**
 * Names each question that stays open although it was answered, with the command
 * that closes it. `foreign` is the key of a record that is not this process's.
 */
async function warnOpen(open: ReadonlyMap<string, string>, why: string, foreign: string | null = null): Promise<void> {
  const { scriptCommand, shellQuoted } = await import("../scripts/lib/command-form.ts");
  const command = scriptCommand(PLUGIN_ROOT, "scripts/orch-state.ts");
  const who = foreign === null ? "close it with" : "triage closes it with this command, or the session that owns the record without --session";
  const session = foreign === null ? "" : ` --session ${foreign}`;
  for (const [id, answer] of open) warn(`${id} stays open (${why}); ${who}: ${command} ask close ${id}${session} --answer ${shellQuoted(answer)}`);
}

async function main(): Promise<void> {
  const payload = JSON.parse(await Bun.stdin.text()) as Payload;
  const sessionId = payload.session_id;
  if (typeof sessionId !== "string" || !isSessionId(sessionId)) return;

  const home = process.env.HOME || homedir();
  const dir = stateDir(process.env, home);
  // Fast path: a session that was never bound has no alias. One stat, no further imports.
  if (!existsSync(join(dir, "by-session", sessionId))) return;

  const { oneLayer } = await import("../scripts/lib/tracker-ids.ts");
  const answered = answersIn(oneLayer(payload.tool_response));
  if (answered.length === 0) return;

  const store = await import("../scripts/lib/record-store.ts");
  const ctx = { stateDir: dir, claudeConfigDir: store.claudeConfigDirOf(process.env, home) };
  // A process that resumed a session another one still runs has the same session id, so the
  // id alone does not make the record this one's: the proof every writer of it gives does.
  const deadline = Date.now() + PROOF_MS;
  const self = store.ownPid(ctx.claudeConfigDir, deadline);
  const owned = store.writableKey(ctx, sessionId, self, deadline);
  if (!owned.ok) {
    const tagged = new Map(answered.flatMap(({ question, answer }) => (askIdsOf(question) ?? []).map((id) => [id, answer] as const)));
    const why = owned.reason === "not-owned" ? NO_RECORD : NOT_THIS_PROCESS;
    const key = owned.reason === "not-owned" ? store.aliasKey(ctx, sessionId) : owned.key;
    if (tagged.size > 0 && key !== null) await warnOpen(tagged, why, key);
    else if (tagged.size > 0) warn(`${[...tagged.keys()].join(", ")} stays open: which record it belongs to could not be read`);
    else if (owned.reason !== "not-owned") warn(`the answers were not kept: ${why}`);
    return;
  }
  const { key } = owned;

  const now = Date.now();
  const left = new Map<string, string>();
  let foreign: string | null = null;
  try {
    store.withLock(ctx, store.recordLock(key), store.HOOK_LOCK_WAIT_MS, () => {
      const still = store.writableKey(ctx, sessionId, self, Date.now() + PROOF_MS);
      if (!still.ok || still.key !== key) {
        foreign = key;
        throw new Error(NOT_THIS_PROCESS);
      }
      const notes = store.readNotes(ctx, key);
      if (notes === null) throw new store.DamagedFile(store.notesPath(ctx, key));
      for (const [id, answer] of closingOf(answered, notes.asks)) left.set(id, answer);
      for (const [id, answer] of [...left]) {
        store.updateNotesLocked(ctx, key, { op: "ask-close", id, answer }, now);
        left.delete(id);
      }
    });
  } catch (err) {
    if (err instanceof store.DamagedFile) {
      warn(err.message);
      return;
    }
    const why = err instanceof store.LockBusy ? "another call is writing this record" : err instanceof Error ? err.message : String(err);
    // The lock was never held: which asks the answers close is read without it, for the message alone.
    const open = left.size > 0 ? left : closingOf(answered, store.readNotes(ctx, key)?.asks ?? []);
    await warnOpen(open, why, foreign);
  }
}

setTimeout(() => process.exit(0), WATCHDOG_MS);
try {
  await main();
} catch (err) {
  warn(`the answers were not kept: ${err instanceof Error ? err.message : String(err)}`);
}
process.exit(0);
