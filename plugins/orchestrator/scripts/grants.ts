#!/usr/bin/env bun
// What a user lets the sessions of a repo do without a permission dialog: asks
// once per repo, shows what was granted, and takes it back. No command here
// grants anything: only the user's answer to the question does, through the hook
// hooks/user-answer.ts.
//
// Usage: grants.ts <command> [--dir <repo>]
//
//   question          who asks the user about this repo's powers, if anybody has to. A manager runs it
//                     for its own repo at its start, and for a child's repo before it opens the child
//   show              the offers of the repo's workbook, the grants and the exact command of each
//   revoke <id>|all   take a grant back: push, merge-own, deploy-dev. routine.ts reads the grants on
//                     every run, so this holds at once, also for sessions that run now
//
//   --dir    any folder of the repo, a worktree too; by default the folder this is called from
//
// The offers come from the workbook in the repo's main checkout,
// .claude/orchestrator/workbook.md, "## Merge rule" (scripts/lib/grants-core.ts has
// the lines). With no workbook only the push is offered.
//
// Output: one JSON line on stdout.
//   question  { "status": "settled" }, every offer was answered
//             { "status": "pending", "by": <name> }, that session is asking now: ask nothing
//             { "status": "ask", "input": … }: pass input to AskUserQuestion unchanged. The question is
//             this session's for 30 minutes, or until its process ends
//   show      { repo, offers: [{ id, label, description, answered }], grants: [{ id, command, deploy, at }] }
//   revoke    { repo, revoked: [<id>, …] }
// question and show also have notOffered: [{ id, why }] when the workbook has lines for a power that
// is not offered: a line in another form, or a dev deploy whose command, check or files are refused.
// A failure is one line on stderr.
//
// State: ORCHESTRATOR_STATE_DIR, else ~/.claude/orchestrator, in grants/.
//
// Exit codes:
//   0  done
//   1  bad input; a folder whose repo git does not name; a workbook that cannot be read. question, when
//      an offer is open: this session is a child, owns no record, or another process holds it. revoke:
//      that was not granted
//   4  another call held the repo's grants for 5 s, or the grants file, or for question the note of who is
//      asking, is damaged or could not be read or written: nothing was changed. A damaged file is never replaced: the message gives the command that
//      sets it aside

import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { type GrantId, isGrantId, notOffered, offersFor, routineCommand, unasked } from "./lib/grants-core.ts";
import { type Asker, claimQuestion, filesOf, readGrants, readWorkbook, revokeGrants } from "./lib/grants-file.ts";
import { CLI_LOCK_WAIT_MS, LockBusy, type StoreContext, claudeConfigDirOf, ownPid, readIdentity, repoKeyOf, safeCwd, writableKey } from "./lib/record-store.ts";
import { stateDir } from "./lib/window.ts";

const EXIT_ERROR = 1;
const EXIT_NOT_STORED = 4;

const USAGE = "usage: grants.ts question [--dir <repo>] | show [--dir <repo>] | revoke push|merge-own|deploy-dev|all [--dir <repo>]";
const ALL: readonly GrantId[] = ["push", "merge-own", "deploy-dev"];
const PLUGIN_ROOT = join(import.meta.dir, "..");
const GIT_TIMEOUT_MS = 3_000;

class CliExit extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function die(code: number, message: string): never {
  throw new CliExit(code, message);
}

type Command = { cmd: "question" | "show" } | { cmd: "revoke"; ids: readonly GrantId[] };

function parseCommand(argv: readonly string[]): { command: Command; dir: string | null } {
  const words: string[] = [];
  let dir: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? "";
    if (token === "--dir") {
      const value = argv[++i];
      if (value === undefined || value === "" || dir !== null) die(EXIT_ERROR, value ? "--dir given more than once" : "--dir needs a value");
      dir = value;
    } else if (token.startsWith("--")) die(EXIT_ERROR, `unknown flag ${JSON.stringify(token)}; ${USAGE}`);
    else words.push(token);
  }
  const [cmd, id, ...rest] = words;
  if ((cmd === "question" || cmd === "show") && id === undefined) return { command: { cmd }, dir };
  if (cmd === "revoke" && rest.length === 0) {
    if (id === "all") return { command: { cmd, ids: ALL }, dir };
    if (isGrantId(id)) return { command: { cmd, ids: [id] }, dir };
  }
  return die(EXIT_ERROR, USAGE);
}

function storeContext(): StoreContext {
  const home = process.env.HOME || homedir();
  return { stateDir: stateDir(process.env, home), claudeConfigDir: claudeConfigDirOf(process.env, home) };
}

function repoOf(dir: string | null): string {
  const here = safeCwd(process.env, process.env.HOME || homedir());
  const found = repoKeyOf(dir === null ? here : resolve(here, dir), GIT_TIMEOUT_MS);
  return found.ok ? found.repo : die(EXIT_ERROR, found.error);
}

/** This session as the one that asks. Only the live owner of a manager or triage record may: the answer is matched to that record. */
function asker(ctx: StoreContext): Asker {
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID?.trim() ?? "";
  if (sessionId === "") die(EXIT_ERROR, "CLAUDE_CODE_SESSION_ID is not set: run this from a Claude Code session");
  const self = ownPid(ctx.claudeConfigDir);
  const owned = writableKey(ctx, sessionId, self);
  if (!owned.ok) {
    const why = owned.reason === "not-owned" ? "this session owns no record" : `another live process of this session (pid ${owned.pid ?? "unknown"}) holds its record`;
    die(EXIT_ERROR, `${why}, so an answer could not be matched to it; nothing is asked`);
  }
  const identity = readIdentity(ctx, owned.key);
  if (identity === null) die(EXIT_ERROR, `record ${owned.key} has no readable identity`);
  if (identity.role === "child") die(EXIT_ERROR, "a child asks the user nothing: its manager asks for this repo before it opens the child");
  const { pid, procStart } = self ?? identity;
  if (pid === null) die(EXIT_ERROR, "the Claude Code process of this session was not found, so nobody could tell how long its question stands; nothing is asked");
  return { key: owned.key, sessionId, pid, procStart };
}

/** The powers the workbook has lines for and that are not offered, as a field of the output; no field when there is none. */
function refusedOffers(repo: string, workbook: string | null): Record<string, unknown> {
  const found = notOffered(workbook, filesOf(repo));
  return found.length === 0 ? {} : { notOffered: found };
}

function question(ctx: StoreContext, repo: string): Record<string, unknown> {
  const workbook = workbookOf(repo);
  const more = refusedOffers(repo, workbook);
  // Nothing to ask, so it does not matter who would.
  if (stored(() => unasked(offersFor(workbook, filesOf(repo)), readGrants(ctx, repo))).length === 0) return { status: "settled", ...more };
  const self = asker(ctx);
  return { ...stored(() => claimQuestion(ctx, repo, { workbook, self, now: Date.now(), waitMs: CLI_LOCK_WAIT_MS })), ...more };
}

function show(ctx: StoreContext, repo: string): Record<string, unknown> {
  const workbook = workbookOf(repo);
  const offers = offersFor(workbook, filesOf(repo));
  const grants = stored(() => readGrants(ctx, repo));
  const open = unasked(offers, grants);
  return {
    repo,
    offers: offers.map((offer) => ({ id: offer.id, label: offer.label, description: offer.description, answered: !open.includes(offer) })),
    grants: grants.grants.map(({ id, deploy, at }) => ({ id, command: routineCommand(PLUGIN_ROOT, id), deploy, at })),
    ...refusedOffers(repo, workbook),
  };
}

function revoke(ctx: StoreContext, repo: string, ids: readonly GrantId[]): Record<string, unknown> {
  const revoked = stored(() => revokeGrants(ctx, repo, { ids, now: Date.now(), waitMs: CLI_LOCK_WAIT_MS }));
  if (revoked.length === 0) die(EXIT_ERROR, `${ids.length === 1 ? ids[0] : "nothing"} is ${ids.length === 1 ? "not " : ""}granted for ${repo}; nothing was changed`);
  return { repo, revoked };
}

function workbookOf(repo: string): string | null {
  try {
    return readWorkbook(repo);
  } catch (err) {
    return die(EXIT_ERROR, err instanceof Error ? err.message : String(err));
  }
}

/** Runs a read or a change of the grants; exit 4 with the reason when it fails. */
function stored<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof LockBusy) return die(EXIT_NOT_STORED, `another call is changing this repo's grants; nothing was changed; run it again (${err.message})`);
    return die(EXIT_NOT_STORED, err instanceof Error ? err.message : String(err));
  }
}

function main(argv: readonly string[]): Record<string, unknown> {
  const { command, dir } = parseCommand(argv);
  const ctx = storeContext();
  const repo = repoOf(dir);
  switch (command.cmd) {
    case "question":
      return question(ctx, repo);
    case "show":
      return show(ctx, repo);
    case "revoke":
      return revoke(ctx, repo, command.ids);
  }
}

let exitCode = 0;
try {
  console.log(JSON.stringify(main(process.argv.slice(2))));
} catch (err) {
  console.error(`grants: ${err instanceof Error ? err.message : String(err)}`);
  exitCode = err instanceof CliExit ? err.code : EXIT_ERROR;
}
process.exit(exitCode);
