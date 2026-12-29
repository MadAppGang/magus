// What a user lets the sessions of a repo do without a permission dialog: which
// powers there are, when each is offered, the question that asks for them, what
// an answer means, and the permission rules a grant becomes. Pure: the callers
// read the files, git and gh.
//
// Three powers, each carried out only by scripts/routine.ts, which checks its
// conditions again on every run:
//
//   push        always offered
//   merge-own   offered when the workbook says that merging deploys no production
//   deploy-dev  offered when the workbook has all four lines of a dev deploy, and they pass `devDeploy`
//
// The workbook's lines stand in its "## Merge rule" section, outside code blocks:
//
//   - Merging deploys production: yes | no
//   - Release branch: `<name>` | none
//   - Dev deploy command: `<command>`
//   - Dev deploy target: `<target>`
//   - Dev deploy check: `<command that prints where the deploy goes>`
//   - Dev deploy files: `<path>, <path>`

import { scriptCommand } from "./command-form.ts";

export type GrantId = "push" | "merge-own" | "deploy-dev";

/** The proof of a dev deploy. All four or nothing; null for the other two powers. */
export type DeployLines = { command: string; target: string; check: string; files: string[] };

/** The four lines as they are run: the words of the command and of the check. */
export type DevDeploy = DeployLines & { words: string[]; checkWords: string[] };

export type GrantOffer = { id: GrantId; label: string; description: string; deploy: DeployLines | null };

export type Grants = {
  schema: 1;
  /** The repo as `repoKeyOf` names it. */
  repo: string;
  /** Every offer ever answered, granted or not, so that it is not asked again. */
  offered: { id: GrantId; deploy: DeployLines | null; at: number }[];
  grants: { id: GrantId; deploy: DeployLines | null; at: number; session: string; toolUseId: string }[];
};

/** The input of one AskUserQuestion call. */
export type AskInput = {
  questions: { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }[];
};

/** The question about a repo's powers that one session is asking now. */
export type PendingGrant = {
  schema: 1;
  repo: string;
  key: string;
  sessionId: string;
  pid: number;
  procStart: string | null;
  at: number;
  offers: GrantOffer[];
  input: AskInput;
};

const GRANT_IDS: readonly GrantId[] = ["push", "merge-own", "deploy-dev"];

/** The option that grants nothing. */
export const NONE_LABEL = "None";

/** The workbook's lines, as `mergeRuleValue` takes their names. */
export const WORKBOOK_LINES = {
  mergeDeploys: "Merging deploys production",
  releaseBranch: "Release branch",
  deployCommand: "Dev deploy command",
  deployTarget: "Dev deploy target",
  deployCheck: "Dev deploy check",
  deployFiles: "Dev deploy files",
} as const;

/** The script that carries the powers out, below the plugin folder. */
export const ROUTINE_SCRIPT = "scripts/routine.ts";

const PRODUCTION_WORDS = ["prod", "production", "live"];
const RELEASE_BRANCH_WORDS = [...PRODUCTION_WORDS, "release"];
const PLAIN_WORD_RE = /^[A-Za-z0-9_@%+=:,./-]+$/;
/** What git allows in no branch name, plus the marks of a list or a sentence, and a name that leads with its remote. */
const NOT_A_BRANCH_RE = /[\s~^:?*[\\`()"'<>|,;\p{Cc}]|\.\.|@\{|\/\/|^[-/]|(?:^|\/)\.|[/.]$|\.lock(?:\/|$)|^_.*_$|^(?:origin|refs|remotes)\//u;
/** Programs that run another command, which the workbook's line would then only hide. */
const WRAPPERS = ["sh", "bash", "zsh", "dash", "ksh", "csh", "tcsh", "fish", "busybox", "env", "command", "exec", "eval", "xargs", "sudo", "doas", "su", "nohup", "setsid", "time", "timeout", "nice", "ssh"];
const INTERPRETER_RE = /^(?:node|nodejs|bun|deno|tsx|ts-node|python[\d.]*|ruby|perl|php|lua|osascript)$/;
/** Programs that fetch the code they run. */
const FETCHERS = ["npx", "pnpx", "bunx"];

/** A task runner: the form of its arguments, which leaves no room for an option of its own; the files its tasks may stand in, and those that configure it. */
type Runner = { form: RegExp; usage: string; own: readonly string[]; config: readonly string[] };
const packageRunner = (...config: string[]): Runner => ({
  form: /^run(?: [^-]\S*)+(?: --(?: .*)?)?$/, usage: 'run <script> …", with no word that begins with "-" before a "--', own: ["package.json"], config,
});
const taskRunner = (...own: string[]): Runner => ({
  form: /^[^-= ][^= ]*(?: (?:[A-Za-z_]\w*=\S*|[^-= ][^= ]*))*$/, usage: '<target> NAME=value …", with no word that begins with "-', own, config: [],
});
const MAKE = taskRunner("Makefile", "makefile", "GNUmakefile");
const TASK = taskRunner("Taskfile.yml", "taskfile.yml", "Taskfile.yaml", "taskfile.yaml", "Taskfile.dist.yml", "taskfile.dist.yml", "Taskfile.dist.yaml", "taskfile.dist.yaml");
const RUNNERS = new Map<string, Runner>([
  ["npm", packageRunner(".npmrc")],
  ["pnpm", packageRunner(".npmrc", ".pnpmfile.cjs", "pnpm-workspace.yaml")],
  ["yarn", packageRunner(".yarnrc", ".yarnrc.yml")],
  ["bun", packageRunner("bunfig.toml")],
  ["make", MAKE],
  ["gmake", MAKE],
  // just takes "infra/deploy" for a recipe of the justfile in infra.
  ["just", { ...taskRunner("justfile", "Justfile", ".justfile"), form: /^[^-=/ ][^=/ ]*(?: [^-/ ][^/ ]*)*$/, usage: '<recipe> …", with no word that begins with "-" or holds a "/' }],
  ["task", TASK],
  ["go-task", TASK],
]);

// --- the workbook -------------------------------------------------------------------

/** `text` without the one pair of backticks around it. */
function unquoted(text: string): string {
  const trimmed = text.trim();
  return /^`[^`]*`$/.test(trimmed) ? trimmed.slice(1, -1).trim() : trimmed;
}

/**
 * The lines of the workbook that stand in no fenced code block, each with whether it
 * is in the "## Merge rule" section. problem: which lines those are is not certain,
 * since another heading names a merge rule or a code block has no end.
 */
function workbookLines(workbook: string | null): { lines: { line: string; inside: boolean }[] } | { problem: string } {
  const lines: { line: string; inside: boolean }[] = [];
  let inside = false;
  let fence: { marks: string; line: string } | null = null;
  for (const line of (workbook ?? "").split(/\r?\n/)) {
    const [, item = "", marks = "", info = ""] = /^\s*((?:(?:[-*+]|\d+[.)])\s+)*)(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    // A line of "-" or "=" makes a heading of the text above it.
    const above = lines.at(-1)?.line ?? "";
    const heading = /^\s{0,3}(?:-+|=+)\s*$/.test(line) && !/^\s*(?:[-*+]\s|\d+[.)]\s|[#>|])/.test(above) ? above : /^\s{0,3}#/.test(line) ? line : "";
    if (fence !== null) {
      if (item === "" && marks.startsWith(fence.marks) && info.trim() === "") fence = null;
    } else if (marks !== "" && !(marks.startsWith("`") && info.includes("`"))) fence = { marks, line };
    else if (/(?<!\p{L})merge[\s_-]+rules?(?!\p{L})/iu.test(heading) && !/^##\s+Merge rule\s*$/.test(heading)) return { problem: `the heading ${JSON.stringify(heading.trim())} is not written as "## Merge rule"` };
    else {
      if (/^#{1,2}\s/.test(line)) inside = /^##\s+Merge rule\s*$/.test(line);
      lines.push({ line, inside });
    }
  }
  return fence === null ? { lines } : { problem: `the code block that begins with ${JSON.stringify(fence.line.trim())} has no end` };
}

/** value: what the line says, null when there is no such line. problem: the workbook names `name` in a way that says nothing for certain. */
export type WorkbookLine = { value: string | null } | { problem: string };

/**
 * The value of the "- <name>: <value>" line inside "## Merge rule", the backticks
 * around it removed. A second line and an empty one are a problem, never "no line".
 * So is, anywhere in the workbook, a line that begins with `name` and is not that one
 * (another section, bullet or case, bold, a table, the plural), and in the section an
 * item that has more words before the name.
 */
export function workbookLine(workbook: string | null, name: string): WorkbookLine {
  const read = workbookLines(workbook);
  if ("problem" in read) return read;
  const words = name.split(" ").join("[\\s_-]+");
  const begins = new RegExp(`^[^\\p{L}]*${words}(?:e?s)?(?![\\p{L}\\p{N}])`, "iu");
  const inItem = new RegExp(`^\\s*(?:[-*+]|\\d+[.)])\\s[^:]*[^\\p{L}\\p{N}:]${words}(?:e?s)?[^\\p{L}\\p{N}:]*:`, "iu");
  let value: string | null = null;
  for (const { line, inside } of read.lines) {
    const item = /^\s*-\s+([^:]+):(.*)$/.exec(line);
    const canonical = item?.[1]?.trim() === name;
    if (inside && canonical) {
      if (value !== null) return { problem: `there is more than one "${name}" line, the second is ${JSON.stringify(line.trim())}` };
      value = unquoted(item[2] ?? "");
      if (value === "") return { problem: `the line ${JSON.stringify(line.trim())} has no value` };
    } else if (begins.test(line) || (inside && inItem.test(line))) {
      return { problem: `the line ${JSON.stringify(line.trim())} ${canonical ? 'does not stand in "## Merge rule"' : `is not written as "- ${name}: <value>"`}` };
    }
  }
  return { value };
}

/** The value `workbookLine` finds; null too when it finds a problem. */
export function mergeRuleValue(workbook: string | null, name: string): string | null {
  const line = workbookLine(workbook, name);
  return "value" in line ? line.value : null;
}

/** The words of `text`: its runs of letters, in lower case. */
function letterWords(text: string): string[] {
  return text.toLowerCase().split(/[^a-z]+/).filter((word) => word !== "");
}

function namesAnyOf(text: string, words: readonly string[]): boolean {
  return letterWords(text).some((word) => words.includes(word));
}

/**
 * The words of a plain command, else null. Plain: one line, words split by single
 * spaces, each of letters, digits and `_@%+=:,./-` only, and no `=` in the first.
 * So it holds no quotes, variables, globs, pipes, redirects or assignments, and
 * running its words without a shell does what the line says.
 */
export function plainCommand(text: string): string[] | null {
  const words = text.split(" ");
  if (!words.every((word) => PLAIN_WORD_RE.test(word))) return null;
  return words[0]?.includes("=") === true ? null : words;
}

/** A path below the repo's root, written without `.` or `..`; a folder may end in `/`. */
function isRepoPath(path: string): boolean {
  const parts = path.replace(/\/$/, "").split("/");
  return parts.every((part) => part !== "" && part !== "." && part !== "..");
}

/** What a deploy's four lines say, null for each that says nothing. */
type RawDeploy = { command: string | null; target: string | null; check: string | null; files: string | null };

/** The path from the repo's root of the file or folder there that a word names, a folder's with a "/" at its end; null when it names none. */
export type FileOf = (word: string) => string | null;

const NO_FILES: FileOf = () => null;

/** What in a word of a command may be a path: the word, the values in it, and what is glued to a one-letter option. */
function pathsIn(word: string): string[] {
  const parts = [word, ...word.split(/[=,]/)];
  return [...parts, ...parts.flatMap((part) => /^-[A-Za-z](.+)$/.exec(part)?.[1] ?? [])].filter((part) => part !== "");
}

/** Whether a word names an absolute path, or has a `..` that ends a part of one; `a..b` is none. */
function leavesRepo(word: string): boolean {
  return pathsIn(word).some((path) => path.startsWith("/")) || /\.\.(?![\w.-])/.test(word);
}

function programOf(words: readonly string[]): string {
  return (words[0]?.split("/").at(-1) ?? "").toLowerCase();
}

/** The files at the repo's root that may configure the task runners a dev deploy starts, there or not. */
export function runnerConfig({ words, checkWords }: DevDeploy): string[] {
  return [...new Set([words, checkWords].flatMap((line) => RUNNERS.get(programOf(line))?.config ?? []))];
}

/** Why `words`, a plain command, may not be the `what` of a dev deploy that compares `files`; null when they may. */
function commandProblem(what: string, words: readonly string[], files: readonly string[], fileOf: FileOf): string | null {
  const [program = "", first = ""] = words;
  const name = programOf(words);
  const leaving = words.find(leavesRepo);
  if (leaving !== undefined) return `${what} names a path outside the repo or an absolute one: ${leaving}`;
  if (WRAPPERS.includes(name)) return `${what} runs another command through ${name}: name that command itself`;
  if (FETCHERS.includes(name)) return `${what} may fetch the code it runs: ${name}`;
  // bun runs a task as "bun run" only.
  const runner = name === "bun" && first !== "run" ? undefined : RUNNERS.get(name);
  if (runner !== undefined) {
    if (!runner.form.test(words.slice(1).join(" "))) return `${what} has to be "${name} ${runner.usage}"`;
  } else if (INTERPRETER_RE.test(name)) {
    const isScript = !first.startsWith("-") && /[./]/.test(first) && fileOf(first)?.endsWith("/") === false;
    if (!isScript) return `${what} has to name a script file of the repo right after ${name}, not ${JSON.stringify(first)}: "${name} <file> …", the file with a "/" or a "." in it`;
  } else if (fileOf(program) === null) {
    const glued = words.find((word) => /^-[^-=][^=]*\//.test(word));
    if (glued !== undefined) return `${what} has a path glued to an option, which has to be a word of its own: ${glued}`;
  }

  const listed = (path: string): boolean => files.some((file) => path === file || path.startsWith(`${file.replace(/\/$/, "")}/`));
  const unlisted = (path: string): string => `${what} uses ${path}, which is not in "${WORKBOOK_LINES.deployFiles}"`;
  const own = runner?.own ?? [];
  for (const path of [...own, ...words.flatMap(pathsIn)]) {
    const used = fileOf(path);
    if (used !== null && !listed(used)) return unlisted(used);
  }
  return runner === undefined || own.some(listed) ? null : unlisted(`the ${own[0]} of ${name}`);
}

/** The dev deploy the four lines describe, or why they describe none. */
function readDevDeploy(lines: RawDeploy, fileOf: FileOf): { deploy: DevDeploy } | { why: string } {
  const { command, target, check } = lines;
  if (command === null || target === null || check === null || lines.files === null || target === "") return { why: "not all four dev deploy lines are given" };
  const words = plainCommand(command);
  const checkWords = plainCommand(check);
  if (words === null || checkWords === null) return { why: `the ${words === null ? "command" : "check"} is no plain command` };
  if (!words.slice(1).some((word) => word === target || word.endsWith(`=${target}`))) return { why: `the target ${JSON.stringify(target)} is no argument of the command` };
  if (namesAnyOf(command, PRODUCTION_WORDS) || namesAnyOf(target, PRODUCTION_WORDS)) return { why: "the command or the target names production" };
  const files = lines.files.split(",").map(unquoted);
  if (!files.every(isRepoPath)) return { why: "a listed file is no path below the repo's root" };
  const why = commandProblem("the command", words, files, fileOf) ?? commandProblem("the check", checkWords, files, fileOf);
  return why === null ? { deploy: { command, target, check, files, words, checkWords } } : { why };
}

/**
 * The dev deploy the four lines describe. Null unless all four are given, the
 * command and the check are plain, the target is an argument of the command (a
 * word after the first that equals it or ends with `=<target>`), the files are one
 * or more paths below the repo's root, and neither the command nor the target
 * names production. The files are split on commas.
 *
 * Null too when the command or the check could do more than the listed files say: a
 * task runner or an interpreter in another form than its one allowed, a shell or a
 * wrapper, a program that may fetch the code it runs, a path that is absolute, has
 * `..` or is glued to an option, and a file or folder of the repo that a word names,
 * or a task runner's own at the root, that is not listed.
 */
export function devDeploy(lines: RawDeploy, fileOf: FileOf = NO_FILES): DevDeploy | null {
  const read = readDevDeploy(lines, fileOf);
  return "deploy" in read ? read.deploy : null;
}

/** The names of the four lines of a dev deploy. */
export const DEPLOY_LINES = [WORKBOOK_LINES.deployCommand, WORKBOOK_LINES.deployTarget, WORKBOOK_LINES.deployCheck, WORKBOOK_LINES.deployFiles];

/** The dev deploy a workbook's text describes, or why it describes none. */
export function devDeployOf(workbook: string | null, fileOf: FileOf = NO_FILES): { deploy: DevDeploy } | { why: string } {
  for (const name of DEPLOY_LINES) {
    const line = workbookLine(workbook, name);
    if ("problem" in line) return { why: line.problem };
    if (line.value === null) return { why: `there is no "${name}" line` };
  }
  const [command = null, target = null, check = null, files = null] = DEPLOY_LINES.map((name) => mergeRuleValue(workbook, name));
  return readDevDeploy({ command, target, check, files }, fileOf);
}

/** Whether two sets of deploy lines are the same in every line. */
export function sameDeploy(a: DeployLines | null, b: DeployLines | null): boolean {
  if (a === null || b === null) return a === b;
  return a.command === b.command && a.target === b.target && a.check === b.check && a.files.length === b.files.length && a.files.every((file, i) => file === b.files[i]);
}

/**
 * Why `branch` may not be pushed, or null when it may. Refused are the default
 * branch and the workbook's release branch; `releaseBranch` is that line's value, and
 * "none" adds no branch. With no line (null) every branch whose name holds prod,
 * production, live or release as a word is refused too, since any of them may be
 * the release branch. A value that is no branch name says nothing about which
 * branch is meant, so every push is refused then.
 */
export function pushRefusal(branch: string, defaultBranch: string, releaseBranch: string | null): string | null {
  if (branch === defaultBranch) return `${branch} is the default branch`;
  if (releaseBranch === null) {
    return namesAnyOf(branch, RELEASE_BRANCH_WORDS)
      ? `${branch} may be a release branch by its name, and the workbook has no "${WORKBOOK_LINES.releaseBranch}" line that says otherwise`
      : null;
  }
  if (isNoBranch(releaseBranch)) return null;
  if (NOT_A_BRANCH_RE.test(releaseBranch)) {
    return `the workbook's "${WORKBOOK_LINES.releaseBranch}" line names no one branch: ${JSON.stringify(releaseBranch)}`;
  }
  return branch === releaseBranch ? `${branch} is the workbook's release branch` : null;
}

/** Whether a "Release branch" value says that the repo has none. */
export function isNoBranch(releaseBranch: string): boolean {
  return releaseBranch.toLowerCase() === "none";
}

// --- the question ---------------------------------------------------------------------

/** What can be granted in a repo with this workbook (null: the repo has none) and these files. */
export function offersFor(workbook: string | null, fileOf: FileOf = NO_FILES): GrantOffer[] {
  const offers: GrantOffer[] = [
    {
      id: "push",
      label: "Push a branch",
      description: "Pushes the branch that is checked out in the session's folder to the same name on origin. Never the default branch or the release branch, and never with force.",
      deploy: null,
    },
  ];
  if (mergeRuleValue(workbook, WORKBOOK_LINES.mergeDeploys) === "no") {
    offers.push({
      id: "merge-own",
      label: "Merge its own green PR",
      description: "Merges the pull request of the branch that is checked out in the session's folder into the default branch, when every check has passed, nobody asked for changes and you approved the branch's security decisions.",
      deploy: null,
    });
  }
  const read = devDeployOf(workbook, fileOf);
  if ("deploy" in read) {
    const { command, target, check, files } = read.deploy;
    offers.push({
      id: "deploy-dev",
      label: "Deploy to dev",
      description: `Runs: ${command}. Deploys to: ${target}. Checked first with: ${check}. Refused when one of these is not as on the default branch: ${files.join(", ")}.`,
      deploy: { command, target, check, files },
    });
  }
  return offers;
}

/** The powers the workbook has lines for and that are not offered all the same, each with the reason. */
export function notOffered(workbook: string | null, fileOf: FileOf = NO_FILES): { id: GrantId; why: string }[] {
  const found: { id: GrantId; why: string }[] = [];
  const merge = workbookLine(workbook, WORKBOOK_LINES.mergeDeploys);
  if ("problem" in merge) found.push({ id: "merge-own", why: merge.problem });
  else if (merge.value !== null && merge.value !== "no" && merge.value !== "yes") {
    found.push({ id: "merge-own", why: `the "${WORKBOOK_LINES.mergeDeploys}" line says ${JSON.stringify(merge.value)}, neither yes nor no` });
  }
  const read = devDeployOf(workbook, fileOf);
  const named = DEPLOY_LINES.map((name) => workbookLine(workbook, name)).some((line) => "problem" in line || line.value !== null);
  if ("why" in read && named) found.push({ id: "deploy-dev", why: read.why });
  return found;
}

/** The offers whose id and deploy lines are not yet among those answered. */
export function unasked(offers: readonly GrantOffer[], grants: Grants | null): GrantOffer[] {
  return offers.filter((offer) => !(grants?.offered ?? []).some((o) => o.id === offer.id && sameDeploy(o.deploy, offer.deploy)));
}

const QUESTION_HEAD = "What may the sessions started in ";
const QUESTION_TAIL = " from now on do without asking you each time?";

/** The question that offers `offers` for `repo`, to be passed to AskUserQuestion as it is. */
export function grantQuestion(repo: string, offers: readonly GrantOffer[]): AskInput {
  return {
    questions: [
      {
        question: `${QUESTION_HEAD}${repo}${QUESTION_TAIL}`,
        header: "Permissions",
        multiSelect: true,
        options: [
          ...offers.map(({ label, description }) => ({ label, description })),
          { label: NONE_LABEL, description: "Nothing is allowed ahead of time: Claude Code asks you as it does now." },
        ],
      },
    ],
  };
}

/** The repo that one of `questions`, as a tool call holds them, asks about in the words of `grantQuestion`; null when none does. */
export function askedRepo(questions: unknown): string | null {
  const texts = (Array.isArray(questions) ? (questions as unknown[]) : []).map((asked) => (isObject(asked) && typeof asked.question === "string" ? asked.question : ""));
  return texts.find((text) => text.startsWith(QUESTION_HEAD) && text.endsWith(QUESTION_TAIL))?.slice(QUESTION_HEAD.length, -QUESTION_TAIL.length) || null;
}

/** Whether `questions`, as a tool call holds them, are exactly those of `input`: no word, option or field more or less. */
export function sameQuestions(questions: unknown, input: AskInput): boolean {
  return canonical(questions) === canonical(input.questions);
}

/** `value` as JSON with the keys of every object in order, so that only the content is compared. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  ) ?? "";
}

/** Reads an answer as labels joined by ", ", each once. Null when any part is not one of `labels`. */
export function labelsIn(answer: string, labels: readonly string[]): string[] | null {
  const parts = answer.split(",").map((part) => part.trim());
  return parts.every((part) => labels.includes(part)) ? [...new Set(parts)] : null;
}

/** Who answered, and when: what a grant keeps of the answer it comes from. */
export type AnswerMark = { at: number; session: string; toolUseId: string };

/**
 * `before` with `offers` answered: each counts as asked, and those whose label is in
 * `chosen` are granted, unless "None" is chosen too. The answer replaces what was
 * granted under the same id.
 */
export function withAnswer(before: Grants, offers: readonly GrantOffer[], chosen: readonly string[], mark: AnswerMark): Grants {
  const answered = new Set(offers.map((offer) => offer.id));
  const { at, session, toolUseId } = mark;
  const granted = chosen.includes(NONE_LABEL) ? [] : offers.filter((offer) => chosen.includes(offer.label));
  return {
    ...before,
    offered: [...before.offered, ...unasked(offers, before).map(({ id, deploy }) => ({ id, deploy, at }))],
    grants: [
      ...before.grants.filter((grant) => !answered.has(grant.id)),
      ...granted.map(({ id, deploy }) => ({ id, deploy, at, session, toolUseId })),
    ],
  };
}

/** `before` without the grants of `ids`, each of which counts as asked; `before` itself when it has none of them. */
export function withoutGrants(before: Grants, ids: readonly GrantId[], at: number): Grants {
  const gone = before.grants.filter((grant) => ids.includes(grant.id));
  if (gone.length === 0) return before;
  const asked = gone.filter((grant) => !before.offered.some((o) => o.id === grant.id && sameDeploy(o.deploy, grant.deploy)));
  return {
    ...before,
    offered: [...before.offered, ...asked.map(({ id, deploy }) => ({ id, deploy, at }))],
    grants: before.grants.filter((grant) => !gone.includes(grant)),
  };
}

// --- what a grant allows ---------------------------------------------------------------

/** The one command that uses the power `id`, as a session has to write it. */
export function routineCommand(pluginRoot: string, id: GrantId): string {
  return `${scriptCommand(pluginRoot, ROUTINE_SCRIPT)} ${id}`;
}

/** The settings a session is started with: one exact Bash rule per grant, with no wildcard. */
export function settingsFor(g: Grants, pluginRoot: string): { permissions: { allow: string[] } } {
  const granted = GRANT_IDS.filter((id) => g.grants.some((grant) => grant.id === id));
  return { permissions: { allow: granted.map((id) => `Bash(${routineCommand(pluginRoot, id)})`) } };
}

/** The commands the settings text of `settingsFor` allows; empty for a text that is not one. */
export function allowedCommands(settings: string): string[] {
  let allow: unknown;
  try {
    allow = (JSON.parse(settings) as { permissions?: { allow?: unknown } } | null)?.permissions?.allow;
  } catch {
    return [];
  }
  if (!Array.isArray(allow)) return [];
  return allow.flatMap((rule) => (typeof rule === "string" ? (/^Bash\((.+)\)$/.exec(rule)?.[1] ?? []) : []));
}

// --- parsing ------------------------------------------------------------------------------

type Obj = Record<string, unknown>;

function isObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isGrantId(value: unknown): value is GrantId {
  return typeof value === "string" && (GRANT_IDS as readonly string[]).includes(value);
}

/** Whether `value` is the deploy field that goes with `id`: the four lines for a dev deploy, null for the others. */
function isDeployOf(id: GrantId, value: unknown): value is DeployLines | null {
  if (id !== "deploy-dev") return value === null;
  if (!isObject(value) || !Array.isArray(value.files)) return false;
  return [value.command, value.target, value.check, ...value.files].every((line) => typeof line === "string") && value.files.length > 0;
}

function isEntry(value: unknown): value is Grants["offered"][number] {
  return isObject(value) && isGrantId(value.id) && isDeployOf(value.id, value.deploy) && typeof value.at === "number" && Number.isFinite(value.at);
}

function isGrant(value: unknown): value is Grants["grants"][number] {
  return isEntry(value) && typeof (value as Obj).session === "string" && typeof (value as Obj).toolUseId === "string";
}

/** Parses the grants of `repo`. A missing file (null) has none. Throws on a text that is not this repo's grants, whole. */
export function parseGrants(text: string | null, repo: string): Grants {
  if (text === null) return { schema: 1, repo, offered: [], grants: [] };
  const o: unknown = JSON.parse(text);
  if (!isObject(o) || o.schema !== 1 || o.repo !== repo) throw new Error(`not the grants of ${repo}`);
  const { offered, grants } = o;
  if (!Array.isArray(offered) || !offered.every(isEntry) || !Array.isArray(grants) || !grants.every(isGrant)) throw new Error(`the grants of ${repo} have an entry that is none`);
  return { schema: 1, repo, offered, grants };
}

function isOffer(value: unknown): value is GrantOffer {
  return isObject(value) && isGrantId(value.id) && isDeployOf(value.id, value.deploy) && typeof value.label === "string" && typeof value.description === "string";
}

/** Parses the pending question of `repo`. Null for no file (null) and for a text that is not one. */
export function parsePending(text: string | null, repo: string): PendingGrant | null {
  if (text === null) return null;
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(o) || o.schema !== 1 || o.repo !== repo) return null;
  const { key, sessionId, pid, procStart, at, offers, input } = o;
  if (typeof key !== "string" || typeof sessionId !== "string" || typeof pid !== "number" || typeof at !== "number") return null;
  if (procStart !== null && typeof procStart !== "string") return null;
  if (!Array.isArray(offers) || !offers.every(isOffer) || !isObject(input) || !Array.isArray(input.questions)) return null;
  return { schema: 1, repo, key, sessionId, pid, procStart, at, offers, input: input as AskInput };
}
