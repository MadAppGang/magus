#!/usr/bin/env bun
// PostToolUse hook on AskUserQuestion: closes the questions of this session's
// record that the user has just answered, each with its answer, so triage's
// board stops showing them; and stores what the user allows the sessions of a repo
// to do, when that is what was asked.
//
// A question names the asks it settles by the tag it ends with, `[a3]` or
// `[a3, a4]` (`askTag`). Without a tag, an open ask with exactly the question's
// text is meant, and when there is none the question was not one of them. Only
// this session's own asks are closed: a tag led by another session's name,
// `[<session>/a3]`, closes nothing here. A question that was dismissed or has no
// answer leaves its ask open. Only the process the record is bound to closes
// anything, proven under the record's lock.
//
// The question about a repo's powers is the one `grants.ts question` made for this
// session, a manager or triage, and noted: only a call with exactly its questions
// is that question, so a reworded one grants nothing. This is the one place that
// grants anything. An answer that is not made of the options grants nothing, and
// neither does one whose note is damaged or cannot be read, nor a dialog that
// nobody submitted: Claude Code closes one by itself when the user is away, and
// marks that in the response. A question that was not answered leaves the note,
// which expires.
//
// Stdin: the PostToolUse payload { session_id, tool_input, tool_response,
// tool_use_id }, whose response carries { answers }: the question's text to the
// answer, the labels of several choices joined by ", ". Prints on stdout only when
// a question worded as the one about powers granted nothing for another reason than
// its answer: one JSON line whose hookSpecificOutput.additionalContext says so, and why.
// Exits 0 on every path, within a 3 s watchdog. An ask that stays open although it
// was answered is named on stderr with the command that closes it, or with the
// damaged file.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type OrchestratorAsk, askIdsOf, isSessionId, openAskOf } from "../scripts/lib/state-core.ts";
import type { StoreContext } from "../scripts/lib/record-store.ts";
import { stateDir } from "../scripts/lib/window.ts";

const WATCHDOG_MS = 3_000;
/** How long the processes may be asked whose record it is, before the lock and again under it. */
const PROOF_MS = 800;
const NOT_THIS_PROCESS = "the record belongs to another process of this session that still runs, or it could not be told that it is this one's";
const NO_RECORD = "no record of this session was found, or it could not be read";
const PLUGIN_ROOT = join(import.meta.dir, "..");

type Payload = { session_id?: unknown; tool_input?: unknown; tool_response?: unknown; tool_use_id?: unknown };
type Answered = { question: string; answer: string };

/** What the response to a dialog that the user submitted holds. */
const SUBMITTED_KEYS = ["questions", "answers", "annotations"];

/** Whether the response has a field a submitted dialog has not, such as `afkTimeoutMs` for one that closed while the user was away. */
function isUnsubmitted(response: unknown): boolean {
  return typeof response === "object" && response !== null && Object.keys(response).some((key) => !SUBMITTED_KEYS.includes(key));
}

function warn(why: string): void {
  console.error(`orchestrator user-answer: ${why}`);
}

/** The answered questions of a tool response: the question's text and the answer. */
function answersIn(response: unknown): Answered[] {
  const answers = (response as { answers?: unknown } | null)?.answers;
  if (typeof answers !== "object" || answers === null || Array.isArray(answers)) return [];
  return Object.entries(answers).flatMap(([question, answer]) => (typeof answer === "string" && answer.trim() !== "" ? [{ question, answer }] : []));
}

/** The open asks the answered questions settle, each with its answer. */
function closingOf(answered: readonly Answered[], asks: readonly OrchestratorAsk[]): Map<string, string> {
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

/** Tells the session, in its context, that its question about powers granted nothing. */
async function sayNothingGranted(why: string): Promise<void> {
  const { hookContext } = await import("../scripts/lib/panel-brief.ts");
  await Bun.write(Bun.stdout, `${hookContext("PostToolUse", `Nothing was granted: ${why}`)}\n`);
}

function questionsOf(payload: Payload): unknown {
  return (payload.tool_input as { questions?: unknown } | null | undefined)?.questions;
}

/** Whether one question of this call was worded as the one about a repo's powers. */
async function asksForPowers(payload: Payload): Promise<boolean> {
  const { askedRepo } = await import("../scripts/lib/grants-core.ts");
  return askedRepo(questionsOf(payload)) !== null;
}

/**
 * Stores the answer when this call was the question about a repo's powers that the
 * record `key` is asking, and says so when it is worded as that question and is not.
 */
async function keepGrants(ctx: StoreContext, key: string, payload: Payload, answered: readonly Answered[], unsubmitted: boolean): Promise<void> {
  const questions = questionsOf(payload);
  const files = await import("../scripts/lib/grants-file.ts");
  let pending: ReturnType<typeof files.pendingQuestionOf>;
  let unfit: string | null = null;
  try {
    pending = files.pendingQuestionOf(ctx, key, questions);
    if (pending === null) unfit = files.whyNotAsked(ctx, key, questions);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    warn(`an answer about a repo's powers was not stored: ${why}`);
    await sayNothingGranted(`the note of that question could not be read (${why}).`);
    return;
  }
  if (pending === null) {
    if (unfit !== null) await sayNothingGranted(`${unfit}.`);
    return;
  }
  if (unsubmitted) return sayNothingGranted("the question was not submitted.");
  const answer = answered.find(({ question }) => pending.input.questions.some((q) => q.question === question))?.answer;
  if (answer === undefined) return sayNothingGranted("the question came back without an answer.");
  const { HOOK_LOCK_WAIT_MS, LockBusy } = await import("../scripts/lib/record-store.ts");
  try {
    const kept = files.keepAnswer(ctx, pending, {
      answer,
      session: String(payload.session_id),
      toolUseId: typeof payload.tool_use_id === "string" ? payload.tool_use_id : "",
      now: Date.now(),
      waitMs: HOOK_LOCK_WAIT_MS,
    });
    if (kept.kind === "not-options") await sayNothingGranted("that answer was not one of the options.");
    if (kept.kind === "gone") await sayNothingGranted("another session asks this question now.");
  } catch (err) {
    const why = err instanceof LockBusy ? "another call is changing this repo's grants" : err instanceof Error ? err.message : String(err);
    warn(`the answer about ${pending.repo} was not stored: ${why}`);
    await sayNothingGranted(`the answer could not be stored (${why}).`);
  }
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
  const response = oneLayer(payload.tool_response);
  const answered = answersIn(response);
  const unsubmitted = isUnsubmitted(response);
  if (answered.length === 0 && !unsubmitted && !(await asksForPowers(payload))) return;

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
    if (await asksForPowers(payload)) await sayNothingGranted(`${why}.`);
    return;
  }
  const { key } = owned;
  const role = store.readIdentity(ctx, key)?.role;
  if (role === "manager" || role === "triage") {
    await keepGrants(ctx, key, payload, answered, unsubmitted);
  } else if (await asksForPowers(payload)) await sayNothingGranted("only a manager or triage asks this question.");
  // The same call may hold questions of the record too.
  if (answered.length === 0) return;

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
