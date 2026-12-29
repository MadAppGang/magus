// The files behind what a user lets the sessions of a repo do:
//
//   grants/<hash>.json          what was offered and what was granted, one file per repo
//   grants/<hash>.pending.json  the question one session is asking about that repo now
//   launch-settings/<launch id>.json  the permission rules a session was started with
//
// A repo is keyed by `repoKeyOf`: its main checkout, the same from every worktree. Both
// grants files change only under the lock `grants-<hash>`, which is never held together
// with another. Neither is replaced when it is damaged: what the user answered could
// not be written again, and nobody could tell which session is asking.
//
// No function here grants anything but `keepAnswer`, which only the hook that sees
// the user's answer calls.

import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
  type AskInput,
  type FileOf,
  type GrantId,
  type GrantOffer,
  type Grants,
  type PendingGrant,
  allowedCommands,
  askedRepo,
  grantQuestion,
  labelsIn,
  NONE_LABEL,
  offersFor,
  parseGrants,
  parsePending,
  sameQuestions,
  settingsFor,
  unasked,
  withAnswer,
  withoutGrants,
} from "./grants-core.ts";
import { carriesUnquoted } from "./plugin-chain.ts";
import {
  type ChangeSteps,
  DamagedFile,
  type Incarnation,
  type StoreContext,
  pidAlive,
  processStarts,
  productHash,
  readIdentity,
  sessionName,
  updateJson,
  updateJsonLocked,
  withLock,
  writeAtomic,
} from "./record-store.ts";
import { sameProcess } from "./state-core.ts";

/** How long a question may stand unanswered before another session may ask it. */
export const PENDING_MAX_AGE_MS = 30 * 60_000;

/** The grants of `repo`, a key as `repoKeyOf` gives it. */
export function grantsPath(ctx: StoreContext, repo: string): string {
  return join(ctx.stateDir, "grants", `${productHash(repo)}.json`);
}

/** The question a session is asking about `repo` now. */
export function pendingGrantPath(ctx: StoreContext, repo: string): string {
  return join(ctx.stateDir, "grants", `${productHash(repo)}.pending.json`);
}

/** The name of the lock both files of `repo` change under. */
export function grantsLock(repo: string): string {
  return `grants-${productHash(repo)}`;
}

/** The permission rules the session of the launch id `key` is started with. */
export function launchSettingsPath(stateDir: string, key: string): string {
  return join(stateDir, "launch-settings", `${key}.json`);
}

/** The workbook of a repo, in its main checkout: a worktree's own copy can be changed on its branch. */
export function workbookPath(repo: string): string {
  return join(repo, ".claude", "orchestrator", "workbook.md");
}

/** The text of `path`, null when there is no such file. Throws when it is there and cannot be read. */
function textOrNone(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw err;
  }
}

/** Whether `path`, a file or a folder on the way to it below `root`, is a link to nothing. */
function isDangling(root: string, path: string): boolean {
  if (path === root || existsSync(path)) return false;
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined || isDangling(root, dirname(path));
}

/**
 * The text of the repo's workbook, null when it has none. Throws when it is there and
 * cannot be read; so does a path that is a dangling link or leads through a file.
 */
export function readWorkbook(repo: string): string | null {
  const path = workbookPath(repo);
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
    if (missing && !isDangling(repo, path)) return null;
    const why = missing ? "it, or a folder on the way to it, is a link to nothing" : err instanceof Error ? err.message : String(err);
    throw new Error(`${path} could not be read: ${why}`, { cause: err });
  }
}

/**
 * Finds the files and folders of the checkout `root` that the words of a command name,
 * each by its path from there as the folder above it spells it. What cannot be read
 * counts as a file.
 */
export function filesOf(root: string): FileOf {
  return (word) => {
    const path = resolve(root, word);
    const from = relative(root, path);
    if (from === "" || from === ".." || from.startsWith("../")) return null;
    try {
      const end = statSync(path).isDirectory() ? "/" : "";
      const names = readdirSync(dirname(path));
      const name = basename(path);
      const spelled = names.includes(name) ? name : (names.find((n) => n.toLowerCase() === name.toLowerCase()) ?? name);
      return join(dirname(from), spelled) + end;
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      return code === "ENOENT" || code === "ENOTDIR" ? null : from;
    }
  };
}

/** The grants of `repo`, none when there is no file. Throws `DamagedFile` for one that does not parse, and when it cannot be read. */
export function readGrants(ctx: StoreContext, repo: string): Grants {
  const path = grantsPath(ctx, repo);
  const text = textOrNone(path);
  try {
    return parseGrants(text, repo);
  } catch {
    throw new DamagedFile(path);
  }
}

/** Changes the grants of `repo`, for code that holds their lock. */
function changeGrantsLocked(ctx: StoreContext, repo: string, change: (before: Grants) => Grants, steps: ChangeSteps = {}): Grants {
  return updateJsonLocked(ctx, { lock: grantsLock(repo), path: grantsPath(ctx, repo), damaged: "refuse", read: (text) => parseGrants(text, repo), change }, steps);
}

// --- asking once per repo -----------------------------------------------------------------

/** The session that asks: its record, and the process it runs in. */
export type Asker = Incarnation & { key: string; sessionId: string };

export type GrantClaim = { status: "settled" } | { status: "pending"; by: string } | { status: "ask"; input: AskInput };

/**
 * Whether another session is still asking: its question is young, and its process
 * runs. A process that runs and whose start time could not be read may be the one.
 */
function stillAsking(pending: PendingGrant, now: number): boolean {
  if (now - pending.at >= PENDING_MAX_AGE_MS || !pidAlive(pending.pid)) return false;
  const start = processStarts([pending.pid]).get(pending.pid);
  return pending.procStart === null || start === undefined || sameProcess(pending.procStart, start);
}

/**
 * Decides who asks the user about `repo`, under its lock. settled: every offer of the
 * workbook was answered. pending: another session is asking. ask: this one is, with
 * the input for AskUserQuestion, and its question is noted so that the answer can
 * be matched to it; the same session asking again gets the question again.
 *
 * Throws `LockBusy` after `waitMs`, `DamagedFile` when either file of the repo is
 * damaged, and when one cannot be read or written.
 */
export function claimQuestion(ctx: StoreContext, repo: string, o: { workbook: string | null; self: Asker; now: number; waitMs: number }, steps: ChangeSteps = {}): GrantClaim {
  const { self, now } = o;
  return withLock(ctx, grantsLock(repo), o.waitMs, () => {
    const offers = unasked(offersFor(o.workbook, filesOf(repo)), readGrants(ctx, repo));
    if (offers.length === 0) return { status: "settled" };
    const input = grantQuestion(repo, offers);
    const mine: PendingGrant = { schema: 1, repo, key: self.key, sessionId: self.sessionId, pid: self.pid, procStart: self.procStart, at: now, offers, input };
    const stored = updateJsonLocked<PendingGrant | null>(
      ctx,
      {
        lock: grantsLock(repo),
        path: pendingGrantPath(ctx, repo),
        damaged: "refuse",
        read: (text) => pendingIn(text, repo),
        change: (before) => (before !== null && before.key !== self.key && stillAsking(before, now) ? before : mine),
      },
      steps,
    );
    if (stored === mine || stored === null) return { status: "ask", input };
    const asker = readIdentity(ctx, stored.key);
    return { status: "pending", by: asker === null ? stored.key : sessionName(ctx, asker) };
  });
}

/** The question of `repo` that is asked now, null when there is none. Throws `DamagedFile` for a file that does not parse, and when it cannot be read. */
function readPending(ctx: StoreContext, repo: string): PendingGrant | null {
  const path = pendingGrantPath(ctx, repo);
  const text = textOrNone(path);
  try {
    return pendingIn(text, repo);
  } catch {
    throw new DamagedFile(path);
  }
}

/** Parses the pending question of `repo`, null for no file. Throws for a text that is not one. */
function pendingIn(text: string | null, repo: string): PendingGrant | null {
  const pending = parsePending(text, repo);
  if (text !== null && pending === null) throw new Error(`not the question about ${repo}`);
  return pending;
}

/**
 * The question about a repo that the session `key` is asking with exactly
 * `questions`; null when it is asking none such, or its note cannot be read:
 * `whyNotAsked` then says which.
 */
export function pendingQuestionOf(ctx: StoreContext, key: string, questions: unknown): PendingGrant | null {
  const folder = join(ctx.stateDir, "grants");
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  for (const name of names) {
    if (!name.endsWith(".pending.json")) continue;
    const pending = pendingAt(join(folder, name));
    if (pending !== null && pending.key === key && name === `${productHash(pending.repo)}.pending.json` && sameQuestions(questions, pending.input)) return pending;
  }
  return null;
}

/**
 * Why `questions`, worded as the question about a repo, are not the one the session
 * `key` is asking; null when they are worded otherwise. Throws when the note of that
 * repo is damaged or cannot be read, for then it is not known.
 */
export function whyNotAsked(ctx: StoreContext, key: string, questions: unknown): string | null {
  const repo = askedRepo(questions);
  if (repo === null) return null;
  const noted = readPending(ctx, repo);
  if (noted === null) return `no session is asking about ${repo} now: that question was answered before, or grants.ts never made it`;
  return noted.key === key ? "the question was not shown word for word as grants.ts made it" : "another session asks this question now";
}

/** The pending question in the file `path`, whichever repo it is of; null when it holds none that can be read. */
function pendingAt(path: string): PendingGrant | null {
  try {
    const text = readFileSync(path, "utf8");
    const { repo } = JSON.parse(text) as { repo?: unknown };
    return typeof repo === "string" ? parsePending(text, repo) : null;
  } catch {
    return null;
  }
}

/** granted: the powers the answer gave, none for "None". not-options: the answer was not made of the options. gone: the question is not this session's any more. */
export type KeptAnswer = { kind: "kept"; granted: GrantId[] } | { kind: "not-options" } | { kind: "gone" };

/**
 * Stores the user's answer to `pending` and removes the question, under the repo's
 * lock. The question is read again there: one that another session has replaced
 * meanwhile stays, and its answer is not this one. An answer that is not made of the
 * options grants nothing and settles nothing, so the question may be asked again.
 * Throws as `claimQuestion` does, and never once the answer is stored.
 */
export function keepAnswer(
  ctx: StoreContext,
  pending: PendingGrant,
  o: { answer: string; session: string; toolUseId: string; now: number; waitMs: number },
  steps: ChangeSteps = {},
): KeptAnswer {
  const { repo } = pending;
  const path = pendingGrantPath(ctx, repo);
  return withLock(ctx, grantsLock(repo), o.waitMs, () => {
    const now = readPending(ctx, repo);
    if (now === null || now.key !== pending.key || !sameQuestions(now.input.questions, pending.input)) return { kind: "gone" };
    const chosen = labelsIn(o.answer, [...now.offers.map((offer) => offer.label), NONE_LABEL]);
    if (chosen === null) {
      rmSync(path, { force: true });
      return { kind: "not-options" };
    }
    const mark = { at: o.now, session: o.session, toolUseId: o.toolUseId };
    const { grants } = changeGrantsLocked(ctx, repo, (before) => withAnswer(before, now.offers, chosen, mark), steps);
    try {
      rmSync(path, { force: true });
    } catch {
      // The answer is stored; a note that stays only stands until it expires.
    }
    return { kind: "kept", granted: now.offers.filter((offer) => grants.some((grant) => grant.id === offer.id)).map((offer) => offer.id) };
  });
}

/**
 * Takes back the grants of `ids` in `repo` and returns those that were there. The
 * offer of each counts as answered, so it is not asked again. Throws as
 * `claimQuestion` does.
 */
export function revokeGrants(ctx: StoreContext, repo: string, o: { ids: readonly GrantId[]; now: number; waitMs: number }, steps: ChangeSteps = {}): GrantId[] {
  let removed: GrantId[] = [];
  const change = (before: Grants): Grants => {
    removed = before.grants.filter((grant) => o.ids.includes(grant.id)).map((grant) => grant.id);
    return withoutGrants(before, o.ids, o.now);
  };
  updateJson(ctx, o.waitMs, { lock: grantsLock(repo), path: grantsPath(ctx, repo), damaged: "refuse", read: (text) => parseGrants(text, repo), change }, steps);
  return removed;
}

// --- what a session is started with ---------------------------------------------------------

export type LaunchGrants = {
  /** unasked: an offer of this repo was not answered, or that could not be read. */
  grants: "settled" | "unasked";
  /** What the session's settings file holds and where it goes; null when it gets none. */
  settings: { path: string; text: string } | null;
  /** What the user should know about it: why the session starts without the grants the repo has or may have, or what could not be read. Else null. */
  note: string | null;
};

/**
 * What the grants of `repo` mean for a session started there under the launch id
 * `key`. Reads only; the caller writes the file. A session without its grants meets
 * a permission dialog instead, so nothing here stops a start.
 */
export function launchGrants(ctx: StoreContext, repo: string, key: string, pluginRoot: string): LaunchGrants {
  const lost = (why: string): string => `the session starts without the grants of ${repo}: ${why}`;
  let stored: Grants;
  let offers: GrantOffer[];
  try {
    stored = readGrants(ctx, repo);
  } catch (err) {
    return { grants: "unasked", settings: null, note: lost(err instanceof Error ? err.message : String(err)) };
  }
  let grants: LaunchGrants["grants"] = "unasked";
  let note: string | null = null;
  try {
    offers = offersFor(readWorkbook(repo), filesOf(repo));
    grants = unasked(offers, stored).length === 0 ? "settled" : "unasked";
  } catch (err) {
    note = err instanceof Error ? err.message : String(err);
  }
  if (stored.grants.length === 0) return { grants, settings: null, note };
  const path = launchSettingsPath(ctx.stateDir, key);
  if (!carriesUnquoted(path)) return { grants, settings: null, note: lost(`${JSON.stringify(path)} cannot go in the launch line without quotes`) };
  return { grants, settings: { path, text: `${JSON.stringify(settingsFor(stored, pluginRoot), null, 2)}\n` }, note };
}

/** Writes the settings file `launchGrants` described. Throws when it cannot be written. */
export function writeLaunchSettings(settings: { path: string; text: string }): void {
  writeAtomic(settings.path, settings.text);
}

/** The commands the session of the launch id `key` was started with leave to run; none without a settings file, or with one that cannot be read. */
export function launchedCommands(ctx: StoreContext, key: string): string[] {
  try {
    return allowedCommands(textOrNone(launchSettingsPath(ctx.stateDir, key)) ?? "");
  } catch {
    return [];
  }
}
