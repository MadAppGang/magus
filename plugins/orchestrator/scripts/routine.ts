#!/usr/bin/env bun
// The routine powers a user may grant the sessions of a repo, each one plain
// command with no arguments: that is what a session's settings allow, word for
// word. So every condition is checked in here, again on each run, and nothing a
// session passes can widen what happens.
//
// Usage: routine.ts push | merge-own | deploy-dev
//
// The repo is that of the folder this is called from, and its grants, its
// workbook and its default branch are read from the main checkout, never from the
// session's worktree. grants.ts shows the grants and takes them back.
//
//   push        pushes the current branch to the same name on origin, never with force. Refused for the
//               default branch, for the workbook's release branch, and, when the workbook has no "Release
//               branch" line, for a branch whose name holds prod, production, live or release. Refused
//               too when origin is pushed to in another repository than it is fetched from, or at several addresses
//   merge-own   merges the open pull request of the current branch with a merge commit, for exactly the
//               commit checked here. Refused unless the workbook says "Merging deploys production: no" and
//               has a "Release branch" line; the branch's security decisions are on file, each approved as
//               it now reads; the pull request comes from this repo and not from a fork, its head is this
//               commit, its base the default branch and not the release branch; it is no draft, nobody asks
//               for changes, at least one check passed and none failed or is still running, and GitHub
//               would merge it at once. Its repository is the one origin's address names. The merge happens
//               at that moment or not at all, never through a merge queue. Done only when GitHub then says
//               that it is merged
//   deploy-dev  runs the workbook's dev deploy command from the root of the caller's worktree, without a
//               shell. Refused unless the workbook's four lines are those that were granted, none of the
//               listed files, nor a configuration file of the task runner, differs from the default branch, and the
//               check command, run first in the same way for at most 60 s, exits 0 and prints the target and
//               nothing else
//
// The default branch is the one origin names now. Directly before the push, the merge or the deploy
// the grant and the workbook's lines are read again; for the merge the security decisions too, and
// for the deploy the files. What cannot be read is a refusal, never taken for "nothing is wrong".
//
// Output: one JSON line on stdout for what was done. The deploy command's own
// output comes before it. A refusal or a failure is one line on stderr.
//
// Exit codes:
//   0  done
//   1  refused: a condition does not hold or could not be read; nothing was done
//   2  git, gh or the deploy command failed, or origin does not name its default branch; for merge-own also
//      an origin that is no repository on GitHub, and a merge that GitHub refused or that is not known to be done
//   3  not granted for this repo, taken back, or its grants could not be read; a damaged grants file is named with
//      the command that sets it aside. The message says what to do instead

import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEPLOY_LINES, type DeployLines, type DevDeploy, type FileOf, type GrantId, WORKBOOK_LINES, devDeployOf, isGrantId, isNoBranch, pushRefusal, runnerConfig, sameDeploy, workbookLine } from "./lib/grants-core.ts";
import { filesOf, readGrants, readWorkbook, workbookPath } from "./lib/grants-file.ts";
import { type GithubRepo, type PullRequest, githubRepo, isPullRequestOf, parsePullRequest, pullRequestRefusal, pullRequestState, repositoryAt } from "./lib/pr-core.ts";
import { type StoreContext, claudeConfigDirOf, repoKeyOf, safeCwd } from "./lib/record-store.ts";
import { parseSecurity } from "./lib/security-entries.ts";
import { stateDir } from "./lib/window.ts";

const EXIT_REFUSED = 1;
const EXIT_FAILED = 2;
const EXIT_NOT_GRANTED = 3;

const USAGE = "usage: routine.ts push | merge-own | deploy-dev";
const GIT_TIMEOUT_MS = 15_000;
/** A call that reaches origin or GitHub; signing in may ask the user for a touch. */
const NETWORK_TIMEOUT_MS = 60_000;
const CHECK_TIMEOUT_MS = 60_000;
const PR_FIELDS = "number,url,state,isDraft,isCrossRepository,headRefName,headRefOid,baseRefName,reviewDecision,latestReviews,statusCheckRollup,mergeStateStatus";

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

function refuse(message: string): never {
  return die(EXIT_REFUSED, message);
}

// --- git and gh --------------------------------------------------------------------------

/** These would make git or gh work on another repo than the caller's folder is in. */
const REDIRECTING = ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_NAMESPACE", "GH_REPO"];

function toolEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" };
  for (const name of REDIRECTING) delete env[name];
  return env;
}

/** code is null when the program could not be run or was stopped at the limit; said is what it told, on one line. */
type Ran = { code: number | null; out: string; said: string };

function run(argv: string[], cwd: string, timeout?: number): Ran {
  const name = argv.slice(0, 2).join(" ");
  try {
    const p = Bun.spawnSync(argv, { cwd, env: toolEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe", ...(timeout === undefined ? {} : { timeout, killSignal: "SIGKILL" as const }) });
    const said = p.stderr.toString().trim().replace(/\s*\n\s*/g, "; ");
    if (p.exitedDueToTimeout === true) return { code: null, out: "", said: `${name} gave no answer within ${(timeout ?? 0) / 1000} s` };
    return { code: p.exitCode, out: p.stdout.toString(), said: said === "" ? `${name} ended with exit ${p.exitCode}` : said };
  } catch (err) {
    return { code: null, out: "", said: `${name} could not be run: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function git(args: readonly string[], cwd: string, timeout = GIT_TIMEOUT_MS): Ran {
  return run(["git", ...args], cwd, timeout);
}

/** What git answers, on one line; exit 2 when it fails. */
function gitAnswer(args: readonly string[], cwd: string, what: string): string {
  const { code, out, said } = git(args, cwd);
  const answer = out.trim();
  return code === 0 && answer !== "" ? answer : die(EXIT_FAILED, `${what} could not be read: ${said}`);
}

/**
 * Where this was called: the repo's main checkout, and the root of the worktree the
 * caller is in. `grant` reads the grant as it is now, and ends with exit 3 without one.
 */
type Here = { repo: string; root: string; grant: () => { deploy: DeployLines | null } };

/** The branch the worktree is on; a detached HEAD is refused, since it has no name to push to. */
function currentBranch(root: string): string {
  const { code, out, said } = git(["symbolic-ref", "--quiet", "--short", "HEAD"], root);
  const branch = out.trim();
  if (code === 0 && branch !== "") return branch;
  return code === 1 ? refuse(`${root} is on no branch; nothing was done`) : die(EXIT_FAILED, `the branch of ${root} could not be read: ${said}`);
}

/** The repo's default branch as origin names it now. Exit 2 when origin gives no answer or names none: a clone's own note of it may be old. */
function defaultBranch(root: string): string {
  const { code, out, said } = git(["ls-remote", "--symref", "origin", "HEAD"], root, NETWORK_TIMEOUT_MS);
  if (code !== 0) die(EXIT_FAILED, `the default branch of origin could not be read: ${said}`);
  return /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(out)?.[1] ?? die(EXIT_FAILED, "origin does not say which branch is its default one; nothing was done");
}

// --- the workbook ---------------------------------------------------------------------------

function workbookOf(repo: string): string | null {
  try {
    return readWorkbook(repo);
  } catch (err) {
    return refuse(`${err instanceof Error ? err.message : String(err)}; nothing was done`);
  }
}

/** What the workbook's line `name` says, null without the line. Refused when it is there and does not say one thing for certain. */
function lineOf(repo: string, workbook: string | null, name: string): string | null {
  const line = workbookLine(workbook, name);
  return "value" in line ? line.value : refuse(`${workbookPath(repo)}: ${line.problem}; nothing was done`);
}

/** Refuses when one of the workbook's lines `names` no longer says what it said in `before`. */
function checkWorkbook(repo: string, before: string | null, names: readonly string[]): void {
  const now = workbookOf(repo);
  const changed = names.find((name) => !Bun.deepEquals(workbookLine(now, name), workbookLine(before, name)));
  if (changed !== undefined) refuse(`the workbook changed while this ran: the "${changed}" line of ${workbookPath(repo)}; nothing was done`);
}

// --- push -------------------------------------------------------------------------------------

function originAddress(root: string, ...which: string[]): string {
  return gitAnswer(["remote", "get-url", ...which, "origin"], root, "the address of origin");
}

/** Refuses unless a push to origin goes to the one repository it is fetched from: the checks here ask that one. */
function checkPushAddress(root: string): void {
  const pushed = originAddress(root, "--push", "--all").split("\n");
  if (pushed.length !== 1) refuse(`origin has ${pushed.length} push addresses; nothing was pushed`);
  // An address without a host is a folder, whatever its name looks like.
  const [to, from] = [...pushed, originAddress(root)].map((address) => {
    const at = repositoryAt(address);
    return at === null ? `folder ${address}` : `host ${at}`;
  });
  if (to !== from) refuse("origin is pushed to in another repository than it is fetched from; nothing was pushed");
}

function push({ repo, root, grant }: Here): Record<string, unknown> {
  const branch = currentBranch(root);
  const workbook = workbookOf(repo);
  const releaseBranch = lineOf(repo, workbook, WORKBOOK_LINES.releaseBranch);
  const why = pushRefusal(branch, defaultBranch(root), releaseBranch);
  if (why !== null) refuse(`${why}; nothing was pushed`);
  checkPushAddress(root);
  checkWorkbook(repo, workbook, [WORKBOOK_LINES.releaseBranch]);
  grant();
  const ref = `refs/heads/${branch}`;
  // No time limit: a pre-push hook may run the repo's tests.
  const pushed = run(["git", "push", "--no-follow-tags", "--recurse-submodules=no", "origin", `${ref}:${ref}`], root);
  if (pushed.code !== 0) die(EXIT_FAILED, `git push failed: ${pushed.said}`);
  return { ok: true, did: "push", branch, commit: gitAnswer(["rev-parse", ref], root, "the pushed commit") };
}

// --- merge-own ----------------------------------------------------------------------------------

/** Refuses unless the branch's security decisions are on file and each is approved as it reads now. */
function checkSecurity(root: string, branch: string): void {
  const common = gitAnswer(["rev-parse", "--path-format=absolute", "--git-common-dir"], root, "the git folder of this repo");
  const path = join(common, "magus", "security", `${branch}.md`);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
    return refuse(`${missing ? `the security decisions of ${branch} are not on file: there is no ${path}` : `${path} could not be read: ${err instanceof Error ? err.message : String(err)}`}; nothing was merged`);
  }
  const parsed = parseSecurity(text);
  if (!parsed.ok) refuse(`${path} cannot be parsed: ${parsed.error}; nothing was merged`);
  const open = parsed.entries.filter((entry) => entry.state !== "approved");
  if (open.length > 0) {
    const named = open.map((entry) => `${entry.id} (${entry.title}) ${entry.state === "draft" ? "is not approved" : "changed after it was approved"}`);
    refuse(`${named.join(", ")} in ${path}; nothing was merged`);
  }
}

/** The repository that origin's address names. Every call of gh names it, so that gh chooses none itself. */
function originRepo(root: string): GithubRepo {
  return githubRepo(originAddress(root)) ?? die(EXIT_FAILED, "the address of origin names no repository on GitHub (host, owner and repo); nothing was merged");
}

function viewPullRequest(root: string, { host, path }: GithubRepo, which: string, fields: string): Ran {
  return run(["gh", "pr", "view", which, "--repo", `${host}/${path}`, "--json", fields], root, NETWORK_TIMEOUT_MS);
}

function pullRequestOf(root: string, on: GithubRepo, branch: string): PullRequest {
  const seen = viewPullRequest(root, on, branch, PR_FIELDS);
  if (seen.code !== 0) die(EXIT_FAILED, `the pull request of ${branch} could not be read: ${seen.said}`);
  const read = parsePullRequest(seen.out);
  if (!read.ok) return refuse(`the pull request of ${branch} could not be read: ${read.error}; nothing was merged`);
  if (!isPullRequestOf(read.pr.url, on)) refuse(`gh gave a pull request that is not of ${on.host}/${on.path}: ${shown(read.pr.url)}; nothing was merged`);
  return read.pr;
}

/** Exit 2 unless GitHub says that the pull request is merged, whatever the call that merges it, `merged`, ended with. */
function checkMerged(root: string, on: GithubRepo, pr: PullRequest, merged: Ran): void {
  const seen = viewPullRequest(root, on, String(pr.number), "state");
  const state = seen.code === 0 ? pullRequestState(seen.out) : null;
  if (state === "MERGED") return;
  const took = merged.code === 0 ? "GitHub took the merge" : `gh reported an error (${merged.said})`;
  if (state === null) die(EXIT_FAILED, `${took}, and whether ${pr.url} is merged is not known${seen.code === 0 ? "" : `: ${seen.said}`}. Look at its page before you go on`);
  if (state === "CLOSED") die(EXIT_FAILED, `${pr.url} is closed and not merged: somebody closed it meanwhile. Look at its page before you go on`);
  if (merged.code !== 0) die(EXIT_FAILED, `GitHub did not merge ${pr.url}: ${merged.said}`);
  die(EXIT_FAILED, `${took}, and ${pr.url} is still open. Look at its page before you go on`);
}

function mergeOwn({ repo, root, grant }: Here): Record<string, unknown> {
  const workbook = workbookOf(repo);
  const deploys = lineOf(repo, workbook, WORKBOOK_LINES.mergeDeploys);
  if (deploys !== "no") {
    refuse(`the "${WORKBOOK_LINES.mergeDeploys}" line of ${workbookPath(repo)} is ${deploys === null ? "missing" : JSON.stringify(deploys)}, not "no"; nothing was merged`);
  }
  const releaseBranch = lineOf(repo, workbook, WORKBOOK_LINES.releaseBranch);
  if (releaseBranch === null) refuse(`${workbookPath(repo)} has no "${WORKBOOK_LINES.releaseBranch}" line; nothing was merged`);
  const branch = currentBranch(root);
  const base = defaultBranch(root);
  // The rule that says where a push may not go says the same of what may be merged into.
  if (!isNoBranch(releaseBranch)) {
    const why = pushRefusal(base, "", releaseBranch);
    if (why !== null) refuse(`${why}; nothing was merged`);
  }
  const head = gitAnswer(["rev-parse", "HEAD"], root, "this commit");
  checkSecurity(root, branch);
  const on = originRepo(root);
  const pr = pullRequestOf(root, on, branch);
  const why = pullRequestRefusal(pr, { branch, head, base });
  if (why !== null) refuse(`${pr.url}: ${why}; nothing was merged`);
  // The answers above took their time, and each of these may have changed meanwhile.
  checkSecurity(root, branch);
  checkWorkbook(repo, workbook, [WORKBOOK_LINES.mergeDeploys, WORKBOOK_LINES.releaseBranch]);
  grant();
  // This call merges now or fails. `gh pr merge` would hand the pull request to a merge queue, which merges it later, unchecked.
  // No time limit: stopped halfway, nobody could tell whether it was merged.
  const merged = run(["gh", "api", "--hostname", on.host, "--method", "PUT", `repos/${on.path}/pulls/${pr.number}/merge`, "-f", "merge_method=merge", "-f", `sha=${head}`], root);
  checkMerged(root, on, pr, merged);
  const error = merged.code === 0 ? {} : { note: `GitHub says it is merged, although gh reported an error: ${merged.said}` };
  return { ok: true, did: "merge-own", pr: pr.url, base, commit: head, ...error };
}

// --- deploy-dev -----------------------------------------------------------------------------------

/** Refuses when a listed file is not the default branch's: a branch must not change what "deploy" means. */
function checkFiles(root: string, base: string, files: readonly string[]): void {
  const literal = "--literal-pathspecs";
  for (const file of files) {
    const path = file.replace(/\/$/, "");
    const there = git(["cat-file", "-e", `refs/heads/${base}:${path}`], root);
    if (there.code !== 0) refuse(`${file} was not found on ${base}: ${there.said}; nothing was deployed`);
    const same = git([literal, "diff", "--quiet", "--no-ext-diff", `refs/heads/${base}`, "--", path], root);
    if (same.code === 1) refuse(`${file} is not as on ${base}; nothing was deployed`);
    if (same.code !== 0) refuse(`whether ${file} is as on ${base} could not be read: ${same.said}; nothing was deployed`);
    // git takes a file with one of these marks for unchanged without looking at it.
    const marked = git([literal, "ls-files", "-v", "--", path], root);
    if (marked.code !== 0) refuse(`the marks of ${file} in the index could not be read: ${marked.said}; nothing was deployed`);
    const hidden = marked.out.split("\n").find((line) => /^[a-zS] /.test(line));
    if (hidden !== undefined) refuse(`${hidden.slice(2)} is marked assume-unchanged or skip-worktree, so whether it is as on ${base} is not known; nothing was deployed`);
    const others = git([literal, "ls-files", "--others", "--", path], root);
    if (others.code !== 0) refuse(`the untracked files in ${file} could not be read: ${others.said}; nothing was deployed`);
    const [extra] = others.out.split("\n");
    if (extra) refuse(`${extra} is not on ${base}; nothing was deployed`);
  }
}

/** Those of `paths` that are there on either side: in the worktree or on the default branch. */
function thereOf(root: string, base: string, paths: readonly string[]): string[] {
  return paths.filter((path) => {
    const onBase = git(["ls-tree", "--name-only", `refs/heads/${base}`, "--", path], root);
    if (onBase.code !== 0) refuse(`whether ${path} is on ${base} could not be read: ${onBase.said}; nothing was deployed`);
    return onBase.out !== "" || lstatSync(join(root, path), { throwIfNoEntry: false }) !== undefined;
  });
}

/** The environment of the check and of the deploy: the caller's own, in the folder they run in. */
function deployEnv(root: string): Record<string, string | undefined> {
  return { ...process.env, PWD: root };
}

/** What a program printed, for a message: on one line, without control characters, cut at 200 characters. */
function shown(text: string): string {
  const line = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
  return line === "" ? "nothing" : JSON.stringify([...line].slice(0, 200).join(""));
}

/** Runs the check for at most 60 s and refuses unless it exits 0 and prints the target, and nothing else. */
async function checkTarget(root: string, check: string, words: string[], target: string): Promise<void> {
  const failed = (why: string): never => refuse(`the check "${check}" ${why}; nothing was deployed`);
  let p: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try {
    p = Bun.spawn(words, { cwd: root, env: deployEnv(root), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  } catch (err) {
    return failed(`could not be run: ${err instanceof Error ? err.message : String(err)}`);
  }
  // A program the check started may keep its output open after it was stopped, so the wait has its own end.
  const ran = await Promise.race([Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()]), Bun.sleep(CHECK_TIMEOUT_MS)]);
  if (ran === undefined) {
    p.kill("SIGKILL");
    return failed(`did not end within ${CHECK_TIMEOUT_MS / 1000} s`);
  }
  const [code, out, err] = ran;
  if (code !== 0) failed(`ended with exit ${code} and printed ${shown(out.trim() === "" ? err : out)}`);
  if (out.trim() !== target) failed(`has to print the target and nothing else: expected ${JSON.stringify(target)}, got ${shown(out)}`);
}

async function deployDev({ repo, root, grant }: Here): Promise<Record<string, unknown>> {
  const inMain = filesOf(repo);
  const inWorktree = filesOf(root);
  const workbook = workbookOf(repo);
  const fileOf: FileOf = (word) => inWorktree(word) ?? inMain(word);
  const deployNow = (): DevDeploy => {
    const read = devDeployOf(workbook, fileOf);
    return "deploy" in read ? read.deploy : refuse(`${workbookPath(repo)} describes no dev deploy that can be run: ${read.why}; nothing was deployed`);
  };
  const deploy = deployNow();
  const { command, target, check, files, words, checkWords } = deploy;
  const checkGrant = (): void => {
    if (!sameDeploy({ command, target, check, files }, grant().deploy)) refuse(`the dev deploy lines of ${workbookPath(repo)} are not those that were granted; nothing was deployed`);
  };
  checkGrant();
  const base = defaultBranch(root);
  const compare = (): void => checkFiles(root, base, [...files, ...thereOf(root, base, runnerConfig(deploy))]);
  compare();
  await checkTarget(root, check, checkWords, target);
  // The check ran for a while, and may have written files itself, also one that the command would now use.
  deployNow();
  compare();
  checkWorkbook(repo, workbook, DEPLOY_LINES);
  checkGrant();
  let code: number;
  try {
    code = await Bun.spawn(words, { cwd: root, env: deployEnv(root), stdin: "ignore", stdout: "inherit", stderr: "inherit" }).exited;
  } catch (err) {
    return die(EXIT_FAILED, `"${command}" could not be run: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (code !== 0) die(EXIT_FAILED, `"${command}" ended with exit ${code}`);
  return { ok: true, did: "deploy-dev", command, target };
}

// --- entry -------------------------------------------------------------------------------------------

/** What a session does without the power. */
const INSTEAD: Record<GrantId, string> = {
  push: "use the ordinary git push, which meets the permission checks",
  "merge-own": "use the ordinary gh pr merge, which meets the permission checks",
  "deploy-dev": "ask the user before you deploy",
};

/** The grant of `id` for the repo; exit 3 without one, and when that cannot be read. */
function grantOf(ctx: StoreContext, repo: string, id: GrantId): { deploy: DeployLines | null } {
  try {
    const grant = readGrants(ctx, repo).grants.find((g) => g.id === id);
    if (grant !== undefined) return grant;
  } catch (err) {
    return die(EXIT_NOT_GRANTED, `the grants of ${repo} could not be read, so ${id} is not granted (${INSTEAD[id]}): ${err instanceof Error ? err.message : String(err)}`);
  }
  return die(EXIT_NOT_GRANTED, `${id} is not granted for ${repo}, or was taken back: ${INSTEAD[id]}`);
}

async function main(argv: readonly string[]): Promise<Record<string, unknown>> {
  const [id, ...rest] = argv;
  if (!isGrantId(id) || rest.length > 0) refuse(USAGE);
  const home = process.env.HOME || homedir();
  const ctx: StoreContext = { stateDir: stateDir(process.env, home), claudeConfigDir: claudeConfigDirOf(process.env, home) };
  const cwd = safeCwd(process.env, home);
  const found = repoKeyOf(cwd, GIT_TIMEOUT_MS);
  if (!found.ok) die(EXIT_FAILED, found.error);
  const { repo } = found;
  const grant = (): { deploy: DeployLines | null } => grantOf(ctx, repo, id);
  grant();
  const here: Here = { repo, grant, root: gitAnswer(["rev-parse", "--show-toplevel"], cwd, "the worktree of this folder") };
  switch (id) {
    case "push":
      return push(here);
    case "merge-own":
      return mergeOwn(here);
    case "deploy-dev":
      return deployDev(here);
  }
}

let exitCode = 0;
try {
  console.log(JSON.stringify(await main(process.argv.slice(2))));
} catch (err) {
  console.error(`routine: ${err instanceof Error ? err.message : String(err)}`);
  exitCode = err instanceof CliExit ? err.code : EXIT_FAILED;
}
process.exit(exitCode);
