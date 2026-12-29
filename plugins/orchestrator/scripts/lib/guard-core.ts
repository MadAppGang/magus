// Pure core of the gatekeeper guard: which ticket a session owns, whether a
// call targets it, and the decision for one PreToolUse call. No IO; never throws.
//
// What it stops, and what it does not: the guard keeps a cooperative model
// that drifts out of its role from reaching the tracker with the ordinary
// forms such a model writes: `gh` in a plain command, a compound line, a
// substitution, a heredoc, a wrapper, a runtime flag, a tracker MCP tool. It
// is not a sandbox against a model deliberately evading it. Command words
// built at runtime (`g=gh; $g …`, `gh iss${U}ue`, `$'\x67h'`, a glob), other
// HTTP clients (curl, wget) and interpreters (`python -c`, `node -e` run on
// its own) that reach the tracker API are out of scope, and are not chased by
// pattern-matching.
//
// Triage is the only gatekeeper. A manager may set its own ticket's state and
// assignee, comment on it and attach links or files, and comment on its Linear
// sub-issues; nothing else on the tracker, and it starts no ticket sessions:
// child-pane.ts opens its children, and the launcher only checks a start
// (`--dry-run`). A child writes nothing to the tracker and starts no sessions.
// A session with no role passes, and so does triage in all of this.
//
// Neither role opens a pane, tab or window with `tmux` or `herdr` itself
// (`openerIn`): it would land outside the layout and the records. A program the
// line runs itself is seen, in a substitution or behind `if` or `timeout` too, but
// not one inside `bash -c`; the rule stops a mistake, not a determined caller. A
// private server is left alone.
//
// Only the user answers a question. A triage or manager may ask one, but not with
// the answers already in it. A child asks none, and enters no plan mode: nobody
// reads its pane, so its manager takes both by message.
//
// Bash is judged by an allow-list, not by recognising every dangerous form. A
// command that could reach the tracker (it names `gh` with `issue`, `label`,
// `api`, `project` or `alias`, or names the launcher) may hold no command or
// process substitution anywhere, an unquoted heredoc body included, and no
// command that runs text it is given (a shell, `eval`, `xargs`, a runtime
// with no script). Each of its segments that names `gh` or the launcher must
// then be one plain command in one of a few explicit forms; the other
// segments (`cd`, `| head`) pass. Heredoc bodies under a quoted delimiter that
// only feed data are not read as commands; when such a body names `gh` or the
// launcher, the line is refused if any segment runs a file or text, since that
// may be the file the body was written to. Any other command passes untouched.
//
// Tracker MCP servers: every write of a server named for Linear, Jira,
// YouTrack, Shortcut, ClickUp or Asana, and the issue, label, project and
// milestone writes of a GitHub, GitLab or Atlassian server. A tracker behind
// any other server name is not seen. A Linear tool is judged by exact name
// lists (tracker-tools.ts), and each kind of write may carry only its own
// fields. Its writes address an issue by UUID, which counts only once a read by
// this session has paired it with a key (tracker-ids.ts).

import {
  type GhSegment,
  type ShellToken,
  basename,
  commandWordIndex,
  commandWords,
  ghSegment,
  hasGroup,
  hasSubstitution,
  isAssignment,
  isRuntimeCodeFlag,
  redirectTargets,
  scanHeredocs,
  shellSegments,
} from "./gh-argv.ts";
import { scriptCommand } from "./command-form.ts";
import { programsOf } from "./shell-programs.ts";
import type { OrchestratorRole, OrchestratorTicket } from "./state-core.ts";
import { parseTicketRef } from "./ticket.ts";
import { type TrackerIds, issueOf } from "./tracker-ids.ts";
import { type LinearClass, isDeleteName, isLinearServer, linearClass } from "./tracker-tools.ts";
import { parseArgs } from "./window.ts";

/**
 * The ticket a session owns, in the form calls are compared against. `also`
 * holds the further tickets its launcher bound to it for the same branch: a
 * call on any of them counts as own. A refusal that says what the session may
 * do names all of them; other reasons name the first.
 */
export type OwnTicket =
  /** `repo` is lower-cased `owner/name`, or null when the ticket names none. */
  | { tracker: "github"; repo: string | null; number: number; label: string; also?: readonly OwnTicket[] }
  /** `key` is upper-cased, e.g. `ABC-7`. */
  | { tracker: "key"; key: string; label: string; also?: readonly OwnTicket[] };

export type GuardInput = {
  /** The owned record's role; null when the session owns no record. */
  role: OrchestratorRole | null;
  own: OwnTicket | null;
  toolName: string;
  toolInput: unknown;
  /** The issue ids this session's reads showed; none when absent or null. */
  learned?: TrackerIds | null;
  /** The socket of the tmux server this session runs in, the first field of `$TMUX`; null or absent outside tmux. */
  ownTmuxSocket?: string | null;
  /** `HERDR_SOCKET_PATH`: the socket of the herdr session this session runs in; null or absent outside herdr. */
  ownHerdrSocket?: string | null;
};

export type GuardDecision = { kind: "allow" } | { kind: "deny"; reason: string };

/** A target a tracker call names. */
export type GuardTarget =
  | { tracker: "github"; repo: string | null; number: number }
  | { tracker: "key"; key: string }
  | { tracker: "uuid"; uuid: string }
  | { tracker: "unknown" };

const ALLOW: GuardDecision = { kind: "allow" };

const GITHUB_ISSUE_URL_RE = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/issues\/([0-9]+)\/?(?:[?#].*)?$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The ticket a record names, ready for comparison. A GitHub id gives the
 * number and, from `owner/repo#N`, the repo; a `#N` takes its repo from a
 * GitHub issue URL with the same number, else none. Any other parseable id is
 * a key. Null for no ticket or an id that does not parse.
 */
export function ownTicketOf(ticket: OrchestratorTicket | null, alsoTickets: readonly OrchestratorTicket[] = []): OwnTicket | null {
  const own = oneTicketOf(ticket);
  if (own === null) return null;
  const also = alsoTickets.map(oneTicketOf).filter((t): t is OwnTicket => t !== null);
  return also.length === 0 ? own : { ...own, also };
}

/** Every ticket `own` stands for: itself, then its `also` tickets. */
function ownTickets(own: OwnTicket): readonly OwnTicket[] {
  return [own, ...(own.also ?? [])];
}

function oneTicketOf(ticket: OrchestratorTicket | null): OwnTicket | null {
  if (ticket === null) return null;
  const ref = parseTicketRef(ticket.id, null);
  if (ref === null) return null;
  if (ref.tracker === "github" && ref.number !== null) {
    let repo = ref.repo;
    if (repo === null && ticket.url !== null) {
      const m = GITHUB_ISSUE_URL_RE.exec(ticket.url.trim());
      if (m !== null && Number(m[3]) === ref.number) repo = `${m[1]}/${m[2]}`;
    }
    return { tracker: "github", repo: repo === null ? null : repo.toLowerCase(), number: ref.number, label: repo === null ? `#${ref.number}` : `${repo}#${ref.number}` };
  }
  const key = ref.id.toUpperCase();
  return { tracker: "key", key, label: key };
}

/** True when `target` is one of the own tickets: same key (case-insensitive), or same GitHub repo and number. */
export function isOwn(own: OwnTicket | null, target: GuardTarget): boolean {
  if (own === null) return false;
  return ownTickets(own).some((t) => {
    if (t.tracker === "key") return target.tracker === "key" && target.key.toUpperCase() === t.key;
    return target.tracker === "github" && t.repo !== null && target.repo !== null && target.repo.toLowerCase() === t.repo && target.number === t.number;
  });
}

// --- reasons ------------------------------------------------------------------------------

const R_LAUNCH =
  "Tickets and ticket sessions belong to triage. Send triage the request by SendMessage, with what you read or ran. " +
  "A child for a part in another repo opens with child-pane.ts open; ticket-window.ts --dry-run checks a start and opens nothing.";
const R_CHILD_LAUNCH = "A child starts no sessions. Send the need to your manager by SendMessage.";
const R_CHILD_PANES = "A child opens no panes and starts no sessions. Send the need to your manager by SendMessage.";
const R_CHILD_PANE_FORM = `Run child-pane.ts as ${scriptCommand("${CLAUDE_PLUGIN_ROOT}", "scripts/child-pane.ts")} <command> …, with no assignment in front and no $(…) or backtick.`;
const R_OPENER =
  "A manager opens a child with child-pane.ts open, and triage opens ticket windows, so that each lands beside its session and is recorded. " +
  "To run a command of your own, use a slot of the terminal plugin, or a private server with its name written out, not in a variable (tmux -L <name>, herdr --session <name>).";
const R_CHILD_TRACKER = "A child never writes to the tracker. Send the finding or ticket need to your manager by SendMessage.";
const R_ANSWERED = "Only the user answers a question. Call it again without answers.";
const R_CHILD_ASKS = "Nobody reads this pane. Send the question to your manager with SendMessage, with the options and your recommendation, and wait for the reply.";
const R_CHILD_PLANS = "Nobody reads this pane, so nobody can approve a plan here. Write the plan to a file, send its path to your manager with SendMessage, and wait for the reply.";

function rScope(own: OwnTicket | null, ending?: string): string {
  // Only a ticket with a key can be a Linear one.
  const subIssues = own !== null && ownTickets(own).some((t) => t.tracker === "key");
  const may =
    own === null
      ? "This session has no ticket recorded: run /orchestrator:manager with the ticket id and URL."
      : own.also === undefined || own.also.length === 0
        ? `This session may set ${own.label}'s state and assignee, comment on it${subIssues ? " and on its Linear sub-issues" : ""}, and attach links or files: progress goes in a comment.`
        : `This session may set the state and assignee of ${ownTickets(own).map((t) => t.label).join(", ")}, comment on them${subIssues ? " and on their Linear sub-issues" : ""}, and attach links or files: progress goes in a comment.`;
  const text =
    "Only triage creates tickets or changes them (title, description, labels, splitting, merging, links, another ticket). " +
    `${may} Send the change to triage by SendMessage, with what you read or ran.`;
  return ending === undefined ? text : `${text} ${ending}`;
}

function rUuid(own: OwnTicket | null): string {
  const address = own === null ? "its key" : own.label;
  return `This guard matches your ticket by its key, not an id. Address your own ticket as ${address}; for any other ticket, send the change to triage by SendMessage.`;
}

/** The denial for a Linear id or key no read has paired with one of the own tickets; `keys` are all their keys. */
function rUnread(keys: readonly string[]): string {
  const entities = keys.map((key) => `{type:"Issue", id:"${key}"}`).join(", ");
  return (
    `This session has not read that id. Read ${keys.join(", ")} on the same server first: RetrieveEntities, entities [${entities}], ` +
    "selecting identifier, parentIssue and subIssues. Then repeat this call. " +
    "If the id belongs to another ticket, send the change to triage by SendMessage."
  );
}

function refused(name: string): string {
  return `Refused: ${name}.`;
}

function passRepo(own: OwnTicket | null): string {
  // The label is `<repo as stored>#N` whenever the ticket names its repo.
  const repo = own !== null && own.tracker === "github" && own.repo !== null ? own.label.slice(0, own.label.lastIndexOf("#")) : "<owner/repo>";
  return `Pass -R ${repo} and set no GH_REPO: a gh write counts as your ticket's only when it names the repo.`;
}

const PR_COMMENT = "For a pull request, use gh pr comment.";

const PLAIN_ONLY =
  "A command that names gh with issue, label, api, project or alias, or names the launcher, runs only as a plain command: " +
  "no $(…), backtick, <(…), >(…) or unquoted heredoc holding them anywhere in the line, no loop, if, { }, ( ), $VAR, eval, sh, xargs, env, time or timeout around it, " +
  "and nothing piped into a shell; cd before it and | head after it are fine.";
const SUBSTITUTION =
  "Refused: $(…), a backtick, <(…) or >(…) in a command that names gh or the launcher; the shell runs it, so it is code, not text. " +
  "For a comment, write the text to a file and pass --body-file <file>, or feed it with --body-file - <<'EOF' (a quoted delimiter keeps the body as text). " +
  "Otherwise run the part that names gh or the launcher as its own call, apart from the substitution.";
const READ_FORMS = "gh issue view|list|status; gh label list|view; gh pr …; gh api <endpoint> as a GET (no -X other than GET, no -f, -F or --input)";
const MENTION_TEXT = "Text that only mentions gh or the launcher, such as a commit message, goes in a heredoc or a file.";

/**
 * The denial for a command that could reach the tracker and is not an allowed
 * form: `why`, who owns the change, and the forms this role may run, with the
 * own ticket's number and repo filled in when the record names them.
 */
function rForms(role: "manager" | "child", own: OwnTicket | null, why: string): string {
  if (role === "child") return `${why} ${R_CHILD_TRACKER} ${PLAIN_ONLY} Allowed: ${READ_FORMS}. ${MENTION_TEXT}`;
  const github = own !== null && own.tracker === "github" && own.repo !== null;
  const n = github ? String(own.number) : "<N>";
  const repo = github ? own.label.slice(0, own.label.lastIndexOf("#")) : "<owner/repo>";
  return (
    `${why} Tickets and ticket sessions belong to triage: send triage the request by SendMessage, with what you read or ran. ${PLAIN_ONLY} ` +
    `Allowed: ${READ_FORMS}; gh issue comment ${n} -R ${repo} --body|--body-file|--attach …; ` +
    `gh issue edit ${n} -R ${repo} --add-assignee|--remove-assignee …; gh issue close|reopen ${n} -R ${repo} [--comment …]; ` +
    `child-pane.ts open to start a child, or ticket-window.ts --dry-run. ${MENTION_TEXT}`
  );
}

function deny(reason: string): GuardDecision {
  return { kind: "deny", reason };
}

// --- Skill and SlashCommand ---------------------------------------------------------------

/** The start-ticket command, by its qualified name or the bare name Claude Code also accepts. */
const START_TICKET = new Set(["orchestrator:start-ticket", "start-ticket"]);

/** The skill or command a Skill/SlashCommand call names, without a leading `/` or arguments. */
function invokedName(toolInput: unknown): string | null {
  if (toolInput === null || typeof toolInput !== "object") return null;
  const input = toolInput as Record<string, unknown>;
  const raw = typeof input.skill === "string" ? input.skill : typeof input.command === "string" ? input.command : null;
  if (raw === null) return null;
  return raw.trim().replace(/^\/+/, "").split(/\s+/)[0] ?? null;
}

// --- Bash ---------------------------------------------------------------------------------

const LAUNCHER = "ticket-window.ts";
/** Opens and drives a manager's child panes; it writes a claim, so it counts as a launcher word. */
const CHILD_PANE = "child-pane.ts";

/** Words that, beside a `gh` word, mean the command could reach the tracker. */
const TRACKER_WORDS = new Set(["issue", "label", "api", "project", "alias"]);

const ISSUE_READS = new Set(["view", "list", "status"]);
const LABEL_READS = new Set(["list", "view"]);
const PROJECT_READS = new Set(["list", "view", "field-list", "item-list"]);

/** A manager's `gh issue` writes on its own ticket, each with the only flags it may carry. */
const MANAGER_ISSUE_WRITES: Readonly<Record<string, ReadonlySet<string>>> = {
  comment: new Set(["--repo", "--body", "--body-file", "--attach"]),
  edit: new Set(["--repo", "--add-assignee", "--remove-assignee"]),
  close: new Set(["--repo", "--comment", "--reason"]),
  reopen: new Set(["--repo", "--comment"]),
};
/** `gh issue close --reason` values that only set state; `duplicate` merges tickets. */
const CLOSE_REASONS = new Set(["completed", "not planned"]);

/** The `gh api` flags a GET may carry; `--method` only as GET. */
const API_GET_FLAGS = new Set(["--method", "--header", "--jq", "--template", "--include", "--paginate", "--slurp", "--hostname", "--silent", "--verbose", "--cache", "--preview"]);

/** Commands that only read or record a word they are given: naming gh or the launcher in them runs neither. */
const MENTION_COMMANDS = new Set(["cat", "head", "tail", "wc", "ls", "stat", "file", "grep", "egrep", "fgrep", "rg", "echo", "printf", "less", "diff", "cmp", "shasum", "sha256sum", "md5", "md5sum"]);
/**
 * Commands that copy or move a file. Naming the launcher in one runs nothing,
 * but a copy under another name would run later unseen, so the destination
 * must keep a name this guard recognises (`keepsGuardedName`).
 */
const COPY_COMMANDS = new Set(["cp", "mv"]);
/** The only flags a copy may carry: none renames, names a target directory or runs anything. */
const COPY_FLAGS = new Set(["-p", "-f", "-n", "-i", "-v"]);
/**
 * `git` subcommands that only record or show text, written right after `git`
 * (so no global `-c`, `-C`, `--exec-path`, `-p`/`--paginate` before them).
 */
const GIT_MENTION_SUBCOMMANDS = new Set(["add", "commit", "status", "diff", "log", "show"]);
/**
 * Flags of a mention command that run another program or reach a configured
 * one: a pager, a preprocessor, a diff driver; under `git`, also `-c`, `-C`
 * and `--config`/`--config-env` in every spelling (a configuration value, one
 * read from the environment, or another repository's configuration).
 */
function runsProgramFlag(word: string, git: boolean): boolean {
  if (/^-O/.test(word) || /^--(open-files-in-pager|pre|ext-diff|textconv|exec|paginate)(=|-|$)/.test(word)) return true;
  // `-c`, `-C` alone or with the value attached (`-ccore.pager=x`), and `--config…` in any spelling (`--config-env=…`).
  return git && (/^-[cC]/.test(word) || /^--config/.test(word));
}
/** A `sed -n` script that only prints lines: `12p`, `1,40p`, `5,$p`. */
const SED_PRINT_RE = /^[0-9]+(,([0-9]+|\$))?p$/;
/** This plugin's own scripts that never reach the tracker or start a session. */
const OWN_SCRIPTS = new Set(["orch-state.ts", "ticket-ref.ts"]);
/** Runtime flags allowed before this plugin's scripts: the ones its skills pass. */
const RUNTIME_PLAIN_FLAG_RE = /^--(env-file|config|cwd)=|^--no-env-file$|^run$/;
/** Of those, the ones whose value may be the next word. */
const RUNTIME_PLAIN_VALUE_FLAGS = new Set(["--env-file", "--config", "--cwd"]);

/** Commands that run text they are given as commands, from an argument or their input. */
const FEEDERS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "eval", "xargs", "source", ".", "parallel", "env", "python", "python3", "perl", "ruby", "deno"]);
/** Shell words that open or continue a loop, a condition or a group. */
const SHELL_KEYWORDS = new Set(["for", "while", "until", "do", "done", "if", "then", "else", "elif", "fi", "case", "esac", "{", "}", "!", "time", "function", "select", "coproc"]);
/** Assignments in front of a command that make it run another program: a pager, an editor, a browser, a preload. */
const PROGRAM_VAR_RE = /PAGER|EDITOR|VISUAL|BROWSER|^BASH_ENV$|^ENV$|^PROMPT_COMMAND$|^LD_|^DYLD_|^NODE_OPTIONS$|^BUN_OPTIONS$/;

type GhOwnership = { own: true } | { own: false; ending: string };

/**
 * Whether a `gh` write segment targets an own ticket. It must name the repo
 * with `-R`/`--repo`, one repo only, that of an own GitHub ticket; it must have
 * at least one ref; and every ref must be an own ticket's number in that repo.
 * A `gh` write with no `-R` is never own: gh resolves the repo from the
 * checkout or `GH_REPO`, which the guard cannot see.
 */
function ghOwnership(own: OwnTicket | null, seg: GhSegment): GhOwnership {
  if (own === null) return { own: false, ending: "" };
  const github = ownTickets(own).filter((t): t is Extract<OwnTicket, { tracker: "github" }> => t.tracker === "github" && t.repo !== null);
  if (github.length === 0) return { own: false, ending: refused(`a GitHub issue, while this session's ticket is ${own.label}`) };
  const repos = (seg.flags.get("--repo") ?? []).map((r) => r.toLowerCase());
  const repo = repos[0];
  if (repo === undefined || repos.some((r) => r !== repo) || !github.some((t) => t.repo === repo)) {
    return { own: false, ending: passRepo(own) };
  }
  if (seg.refs.length === 0) return { own: false, ending: refused("a gh issue write that names no issue") };
  for (const text of seg.refs) {
    const ref = parseTicketRef(text, repo);
    const refRepo = ref?.repo?.toLowerCase() ?? null;
    if (ref === null || ref.tracker !== "github" || !github.some((t) => t.number === ref.number && t.repo === refRepo)) {
      return { own: false, ending: refused(text) };
    }
  }
  return { own: true };
}

function scopeDenial(own: OwnTicket | null, ending: string): GuardDecision {
  return deny(rScope(own, ending === "" ? undefined : ending));
}

/**
 * True when a command (heredoc data already removed) could reach the tracker
 * or start a session: a word names the launcher (`ticket-window`) or is exactly
 * `child-pane.ts`, or a word from `TRACKER_WORDS` stands beside a `gh` word or
 * beside a command word that is a variable, which may hold `gh`.
 */
function reachesTracker(text: string): boolean {
  return wordsReach(commandWords(text), shellSegments(text));
}

/** One segment of a command that reaches the tracker: does this segment itself? */
function segmentReaches(tokens: readonly ShellToken[]): boolean {
  const words = new Set<string>();
  for (const t of tokens) for (const w of commandWords(t.text)) words.add(w);
  return wordsReach(words, [{ tokens: [...tokens] }]);
}

function wordsReach(words: ReadonlySet<string>, segments: readonly { tokens: readonly ShellToken[] }[]): boolean {
  let gh = false;
  let tracker = false;
  for (const w of words) {
    if (namesGuardedScript(w)) return true;
    if (basename(w) === "gh") gh = true;
    if (TRACKER_WORDS.has(w)) tracker = true;
  }
  if (!tracker) return false;
  if (gh) return true;
  return segments.some((s) => {
    const at = commandWordIndex(s.tokens);
    return at !== -1 && s.tokens[at]?.expanded === true;
  });
}

/** True when a script path holds no `$(…)` or backtick; a `$VAR` before its last `/` is allowed. */
function plainPath(token: ShellToken): boolean {
  return !token.expanded || !/\$\(|`/.test(token.text);
}

/** True when a runtime word list before a script holds only the flags this plugin's skills pass. */
function plainRuntimeHead(head: readonly ShellToken[]): boolean {
  for (let i = 1; i < head.length; i++) {
    const t = head[i]?.text ?? "";
    if (RUNTIME_PLAIN_VALUE_FLAGS.has(t)) {
      // The value is the next word; a flag with no word after it before the script takes the script.
      if (i + 1 >= head.length) return false;
      i++;
      continue;
    }
    if (!RUNTIME_PLAIN_FLAG_RE.test(t)) return false;
  }
  return true;
}

/**
 * The words of a runtime head that may hold a `$VAR`: the directory given to
 * `--cwd`, as the next word or after `=`. One that holds a `$(…)` or a
 * backtick is left out, so it still counts as an expansion.
 */
function runtimeValues(head: readonly ShellToken[]): ReadonlySet<ShellToken> {
  const values = new Set<ShellToken>();
  for (let i = 1; i < head.length; i++) {
    const t = head[i]?.text ?? "";
    let value = t.startsWith("--cwd=") ? head[i] : undefined;
    if (RUNTIME_PLAIN_VALUE_FLAGS.has(t)) {
      i++;
      if (t === "--cwd") value = head[i];
    }
    if (value !== undefined && plainPath(value)) values.add(value);
  }
  return values;
}

/** True when a segment whose command word is `child-pane.ts` has the plain form: no assignment in front, only the runtime flags the skills pass, no `$(…)` or backtick. */
function plainChildPane(tokens: readonly ShellToken[], at: number): boolean {
  if (isAssignment(tokens[0]?.text ?? "") || !plainRuntimeHead(tokens.slice(0, at)) || !plainPath(tokens[at] as ShellToken)) return false;
  return !tokens.some((t, i) => i !== at && /\$\(|`/.test(t.text));
}

/**
 * True when one plain command only reads or records the words it names: a
 * reader or `echo` with no flag that runs a program (`rg --pre`, `grep -O`),
 * `sed -n` printing a line range, `bun test` with no flag that loads code,
 * `git add|commit|status|diff|log|show` written right after `git` with no
 * pager, diff-driver or configuration flag, or this plugin's own
 * `orch-state.ts` / `ticket-ref.ts` run with only the runtime flags its
 * skills pass. No assignment may precede it and no word may hold an
 * expansion, except a `$VAR` in the plugin script's path or its `--cwd`.
 */
function isMention(tokens: readonly ShellToken[], at: number, wrapped: boolean): boolean {
  if (isAssignment(tokens[0]?.text ?? "")) return false;
  const word = basename(tokens[at]?.text ?? "");
  if (wrapped) {
    const head = tokens.slice(0, at);
    const values = runtimeValues(head);
    return OWN_SCRIPTS.has(word) && plainRuntimeHead(head) && plainPath(tokens[at] as ShellToken) && tokens.every((t, i) => i === at || values.has(t) || !t.expanded);
  }
  if (at !== 0 || tokens.some((t) => t.expanded)) return false;
  const args = tokens.slice(1).map((t) => t.text);
  if (word === "git") return GIT_MENTION_SUBCOMMANDS.has(args[0] ?? "") && !args.some((a) => runsProgramFlag(a, true));
  if (word === "sed") return args[0] === "-n" && SED_PRINT_RE.test(args[1] ?? "") && !args.slice(2).some((a) => a.startsWith("-"));
  if (word === "bun") return args[0] === "test" && !args.some((a) => a.startsWith("-") && isRuntimeCodeFlag(a));
  if (COPY_COMMANDS.has(word)) return keepsGuardedName(args);
  return MENTION_COMMANDS.has(word) && !args.some((a) => runsProgramFlag(a, false));
}

/** A word this guard recognises as the launcher or child-pane.ts, wherever it later appears. */
function namesGuardedScript(word: string): boolean {
  return word.includes("ticket-window") || basename(word) === CHILD_PANE;
}

/**
 * `cp`/`mv` arguments whose copy keeps a guarded name: only `COPY_FLAGS`, at
 * least one source, and a destination that is itself a guarded name, or a
 * directory written with a trailing `/` (each source keeps its own name there).
 * A destination like `/tmp/x.ts` would let the copy run later under a name
 * nothing here matches, so it is refused.
 */
function keepsGuardedName(args: readonly string[]): boolean {
  const paths: string[] = [];
  for (const a of args) {
    if (a.startsWith("-")) {
      if (!COPY_FLAGS.has(a)) return false;
    } else paths.push(a);
  }
  if (paths.length < 2) return false;
  const dest = paths[paths.length - 1] as string;
  return namesGuardedScript(dest) || dest.endsWith("/");
}

/** `gh api` as a read: GET only, no field, input or method-override header, one endpoint. */
function decideApi(role: "manager" | "child", own: OwnTicket | null, seg: GhSegment): GuardDecision {
  for (const [flag, values] of seg.flags) {
    if (!API_GET_FLAGS.has(flag)) return deny(rForms(role, own, refused(`gh api ${flag}`)));
    const bad = values.find((v) => (flag === "--method" && v.trim().toUpperCase() !== "GET") || (flag === "--header" && /method-override/i.test(v)));
    if (bad !== undefined) return deny(rForms(role, own, refused(`gh api ${flag} ${bad}`)));
  }
  if (seg.verb === null || seg.refs.length > 0) return deny(rForms(role, own, refused("gh api with no endpoint or more than one")));
  return ALLOW;
}

/**
 * One plain `gh` command. Reads pass for both roles: `gh issue view|list|status`,
 * `gh label list|view`, `gh project` reads, every `gh pr` command, and `gh api`
 * as a GET. A manager may also run, on its own ticket and with no assignment in
 * front, `gh issue comment|edit|close|reopen`, each with only the flags
 * `MANAGER_ISSUE_WRITES` lists. Everything else is denied.
 */
function decideGh(role: "manager" | "child", own: OwnTicket | null, seg: GhSegment, assigned: boolean, setsGhRepo: boolean): GuardDecision {
  const { group, verb } = seg;
  if (group === "pr") return ALLOW;
  if (group === "issue" && (verb === null || ISSUE_READS.has(verb))) return ALLOW;
  if (group === "label" && (verb === null || LABEL_READS.has(verb))) return ALLOW;
  if (group === "project" && (verb === null || PROJECT_READS.has(verb))) return ALLOW;
  if (group === "api") return decideApi(role, own, seg);
  const name = `gh ${[group, verb].filter((p) => p !== null).join(" ")}`;
  const allowedFlags = group === "issue" && verb !== null ? MANAGER_ISSUE_WRITES[verb] : undefined;
  if (role === "child" || allowedFlags === undefined) return deny(rForms(role, own, refused(name)));
  if (assigned) return scopeDenial(own, `${refused(`a variable assignment before ${name}`)} ${passRepo(own)}`);
  if (setsGhRepo) return scopeDenial(own, `${refused(`GH_REPO set in the same call as ${name}`)} ${passRepo(own)}`);
  const ownership = ghOwnership(own, seg);
  if (!ownership.own) return scopeDenial(own, ownership.ending);
  for (const flag of seg.flags.keys()) if (!allowedFlags.has(flag)) return scopeDenial(own, refused(flag));
  const reason = (seg.flags.get("--reason") ?? []).find((r) => !CLOSE_REASONS.has(r.trim().toLowerCase()));
  if (reason !== undefined) return scopeDenial(own, refused(`--reason ${reason}`));
  return ALLOW;
}

/**
 * One plain command that could reach the tracker: `gh` with no wrapper and no
 * expansion; the launcher, run directly or by `bun`/`node`, with no
 * assignment in front and no expansion but a `$VAR` in its path or `--cwd`, whose own
 * `parseArgs` reads a `--dry-run` start (manager only); or a
 * command that only mentions them (`isMention`). Anything else is denied.
 */
function decidePlain(role: "manager" | "child", own: OwnTicket | null, tokens: readonly ShellToken[], setsGhRepo: boolean): GuardDecision {
  let k = 0;
  while (k < tokens.length && isAssignment(tokens[k]?.text ?? "")) k++;
  const program = tokens.slice(0, k).find((t) => {
    const name = t.text.slice(0, t.text.indexOf("="));
    const value = t.text.slice(t.text.indexOf("=") + 1);
    return PROGRAM_VAR_RE.test(name) && value !== "" && value !== "cat";
  });
  if (program !== undefined) return deny(rForms(role, own, refused(`${program.text.slice(0, program.text.indexOf("="))}=…, which runs another program`)));
  const at = commandWordIndex(tokens);
  if (at === -1) {
    // Only literal assignments, or a literal `command -v` probe: nothing runs.
    const probe = basename(tokens[k]?.text ?? "") === "command";
    if ((k === tokens.length || probe) && tokens.every((t) => !t.expanded)) return ALLOW;
    return deny(rForms(role, own, refused(`${tokens[k]?.text ?? "an assignment"} with no command word this guard can read`)));
  }
  const head = tokens.slice(k, at);
  const runtime = basename(head[0]?.text ?? "");
  const wrapped = head.length > 0;
  const word = basename(tokens[at]?.text ?? "");
  if (SHELL_KEYWORDS.has(word)) {
    return deny(rForms(role, own, refused("a loop, a condition or a group around a command that names gh or the launcher")));
  }
  if (wrapped && runtime !== "bun" && runtime !== "node") {
    return deny(rForms(role, own, refused(`${basename(head[0]?.text ?? "")} around another command`)));
  }
  if (word === LAUNCHER) {
    if (role === "child") return deny(R_CHILD_LAUNCH);
    if (k > 0) return deny(`${refused("a variable assignment before the launcher")} ${R_LAUNCH}`);
    if (!plainRuntimeHead(head)) return deny(`${refused(`runtime flags other than --env-file, --config, --cwd, --no-env-file or run before the launcher`)} ${R_LAUNCH}`);
    const values = runtimeValues(head);
    const others = tokens.filter((t, i) => i !== at && !values.has(t));
    if (!plainPath(tokens[at] as ShellToken) || others.some((t) => t.expanded)) {
      return deny(`${refused("$(…), a backtick or a variable in a launcher call")} ${R_LAUNCH}`);
    }
    const parsed = parseArgs(
      tokens.slice(at + 1).map((t) => t.text),
      {},
    );
    if (parsed.ok && parsed.args.mode === "start" && parsed.args.dryRun) return ALLOW;
    return deny(R_LAUNCH);
  }
  if (word === "gh" && !wrapped) {
    if (tokens.some((t) => t.expanded)) return deny(rForms(role, own, refused("$(…), a backtick or a variable in a gh command")));
    return decideGh(role, own, ghSegment(tokens.slice(at + 1)), k > 0, setsGhRepo);
  }
  if (word === CHILD_PANE) {
    if (role === "child") return deny(R_CHILD_PANES);
    // The script checks its own caller and arguments, so the subcommand is not read here.
    return plainChildPane(tokens, at) ? ALLOW : deny(R_CHILD_PANE_FORM);
  }
  if (isMention(tokens, at, wrapped)) return ALLOW;
  return deny(rForms(role, own, refused(`${word}, which names gh or the launcher and is not an allowed form`)));
}

/** True when a segment's command word runs text it is given: a shell, `eval`, `xargs`, `env -S`, a runtime with no script. */
function feedsCommands(tokens: readonly ShellToken[], at: number): boolean {
  const word = basename(tokens[at]?.text ?? "");
  if (FEEDERS.has(word)) return true;
  // `bun`/`node` as the command word: inline code, a preload, or a program read from input. `bun test` runs test files.
  return (word === "bun" || word === "node") && !(word === "bun" && tokens[at + 1]?.text === "test");
}

/** Commands that run the command they are given as arguments. */
const WRAPPERS = new Set(["nohup", "timeout", "nice", "time", "stdbuf", "setsid", "sudo", "doas", "watch", "caffeinate", "script", "strace", "dtruss", "ionice", "taskset", "chrt", "unbuffer"]);

/** Commands that cannot write a file unless the shell redirects their output. */
const WRITES_NOTHING = new Set(["cat", "head", "tail", "wc", "ls", "stat", "grep", "egrep", "fgrep", "rg", "echo", "printf"]);

/** True when a segment runs `orch-state.ts`, `ticket-ref.ts` or `child-pane.ts` in the form the skills use. */
function runsOwnScript(tokens: readonly ShellToken[], at: number): boolean {
  const word = basename(tokens[at]?.text ?? "");
  if (word === CHILD_PANE) return plainChildPane(tokens, at);
  const wrapped = at > 0 && !isAssignment(tokens[at - 1]?.text ?? "");
  return wrapped && OWN_SCRIPTS.has(word) && isMention(tokens, at, true);
}

/**
 * True when nothing on the line can have put a heredoc body in a file: every
 * output redirection goes to `/dev/null`, and each segment runs one of this
 * plugin's scripts in the form the skills use, a `cd`, or a literal command
 * from `WRITES_NOTHING`. Any other command, and any segment with no command
 * word, may have written one.
 */
function writesNoFile(text: string, segments: readonly { tokens: readonly ShellToken[] }[]): boolean {
  if (redirectTargets(text).some((target) => target !== "/dev/null")) return false;
  return segments.every(({ tokens }) => {
    const at = commandWordIndex(tokens);
    if (at === -1) return false;
    if (runsOwnScript(tokens, at)) return true;
    const word = tokens[at]?.text ?? "";
    if (word === "cd") return at === 0 && tokens.every((t) => !t.expanded);
    return WRITES_NOTHING.has(word) && isMention(tokens, at, false);
  });
}

/**
 * For a line with a heredoc body that feeds data (`cat > f <<'EOF' … EOF`) and
 * names `gh` or the launcher: the command word of the first segment that runs
 * a file or text, which may be the file that body was just written to; null
 * when no segment does. Such a segment's command word is a shell or another
 * command in `FEEDERS`, `bun` or `node` themselves, a script run by them, a
 * shell keyword, a wrapper, a variable, a path (`./x.sh`, `/tmp/x.sh`), or a
 * bare name the line writes as a file (`cat > job … job`) or names elsewhere
 * as a path's last component (`~/bin/x … x`). This plugin's `orch-state.ts`,
 * `ticket-ref.ts` and `child-pane.ts` count too, unless they run in the form
 * the skills use on a line that can have written no file (`writesNoFile`): a
 * heredoc fed to them is then their input. The written file is not looked for
 * by name, since quotes, braces, globs and variables all reach the same name
 * without spelling it.
 */
function runsWrittenFile(text: string): string | null {
  const written = new Set<string>();
  for (const w of commandWords(text)) if (w.includes("/")) written.add(basename(w));
  for (const target of redirectTargets(text)) written.add(basename(target));
  const segments = shellSegments(text);
  const noFile = writesNoFile(text, segments);
  for (const { tokens } of segments) {
    const at = commandWordIndex(tokens);
    if (at === -1) continue;
    const token = tokens[at] as ShellToken;
    const word = basename(token.text);
    if (word === CHILD_PANE || OWN_SCRIPTS.has(word)) {
      if (noFile) continue;
      return word;
    }
    const wrapped = at > 0 && !isAssignment(tokens[at - 1]?.text ?? "");
    if (wrapped || feedsCommands(tokens, at) || word === "bun" || word === "node") return word;
    if (SHELL_KEYWORDS.has(word) || WRAPPERS.has(word) || token.expanded || token.text.includes("/") || written.has(word)) return word;
  }
  return null;
}

/** The denial for a line that runs `runner` beside a heredoc body naming `gh` or the launcher. */
function writtenFileDenial(role: "manager" | "child", own: OwnTicket | null, runner: string): GuardDecision {
  return deny(rForms(role, own, refused(`${runner}, which runs a file or text, on a line whose heredoc names gh or the launcher`)));
}

/** The herdr commands that open a pane, a tab or a workspace. */
const HERDR_OPENERS = new Set(["tab create", "pane split", "pane move", "agent start", "workspace create", "worktree create", "worktree open"]);
/** The tmux commands that open a pane, a window or a session: the name, its alias, and the shortest start of the name that tmux takes for it. */
const TMUX_OPENERS = [
  ["new-window", "neww", "new-w"],
  ["split-window", "splitw", "sp"],
  ["new-session", "new", "new-s"],
  ["new-pane", "newp", "new-p"],
  ["break-pane", "breakp", "br"],
  ["join-pane", "joinp", "j"],
  ["move-pane", "movep", "move-p"],
] as const;
/** The variable herdr sets to its own binary in every pane, as a command word. */
const HERDR_VARIABLE = /^\$(HERDR_BIN_PATH|\{HERDR_BIN_PATH([^A-Za-z0-9_].*)?\})$/;
/** herdr's global flags that take a value. */
const HERDR_VALUE_FLAGS = new Set(["--session", "--machine", "--remote", "--remote-keybindings"]);

/** The words after a multiplexer's global flags, and the last value given to each flag that takes one. */
type MuxCall = { words: readonly ShellToken[]; flags: ReadonlyMap<string, ShellToken> };

function readHerdrCall(args: readonly ShellToken[]): MuxCall {
  const flags = new Map<string, ShellToken>();
  let i = 0;
  for (; i < args.length; i++) {
    const token = args[i] as ShellToken;
    if (!token.text.startsWith("-")) break;
    const eq = token.text.indexOf("=");
    if (eq !== -1) flags.set(token.text.slice(0, eq), { ...token, text: token.text.slice(eq + 1) });
    else if (HERDR_VALUE_FLAGS.has(token.text)) {
      i++;
      if (args[i] !== undefined) flags.set(token.text, args[i] as ShellToken);
    }
  }
  return { words: args.slice(i), flags };
}

/** tmux's own flags are single letters that may be joined; `c`, `f`, `L`, `S` and `T` take the rest of the word, or the next one. */
function readTmuxCall(args: readonly ShellToken[]): MuxCall {
  const flags = new Map<string, ShellToken>();
  let i = 0;
  for (; i < args.length; i++) {
    const token = args[i] as ShellToken;
    if (!/^-./.test(token.text)) break;
    const at = token.text.search(/[cfLST]/);
    if (at === -1) continue;
    const flag = `-${token.text[at]}`;
    const attached = token.text.slice(at + 1);
    if (attached !== "") flags.set(flag, { ...token, text: attached });
    else {
      i++;
      if (args[i] !== undefined) flags.set(flag, args[i] as ShellToken);
    }
  }
  return { words: args.slice(i), flags };
}

/** The name of each command of a tmux call: a word that is or ends in `;` ends one, unless the `;` is escaped for tmux. */
function tmuxVerbs(words: readonly ShellToken[]): string[] {
  const verbs: string[] = [];
  let first = true;
  for (const { text } of words) {
    const ends = /(^|[^\\]);$/.test(text);
    const word = ends ? text.slice(0, -1) : text;
    if (first && word !== "") {
      verbs.push(word);
      first = false;
    }
    if (ends) first = true;
  }
  return verbs;
}

function opensInTmux(verb: string): boolean {
  return TMUX_OPENERS.some(([name, alias, shortest]) => verb === alias || (name.startsWith(verb) && verb.startsWith(shortest)));
}

/** True when a tmux call names, with a literal value, a server that is neither the default one nor this session's own. */
function onPrivateTmux(flags: MuxCall["flags"], ownSocket: string | null): boolean {
  // tmux reads -S and ignores -L when both are given.
  const path = flags.get("-S");
  if (path !== undefined) return !path.expanded && path.text !== "" && path.text !== ownSocket && !/(^|\/)tmux-\d+\/default$/.test(path.text);
  const name = flags.get("-L");
  if (name === undefined || name.expanded || name.text === "" || name.text === "default") return false;
  return ownSocket === null || name.text !== basename(ownSocket);
}

/** True when a herdr call names, with a literal value, a session that is neither the default one nor this session's own. */
function onPrivateHerdr(flags: MuxCall["flags"], ownSocket: string | null): boolean {
  const name = flags.get("--session");
  if (name === undefined || name.expanded || name.text === "" || name.text === "default") return false;
  // The socket of a named herdr session lies in a folder of that name.
  return name.text !== /\/sessions\/([^/]+)\/[^/]+$/.exec(ownSocket ?? "")?.[1];
}

/**
 * A command of a Bash line that opens a pane, a tab, a window or a session in
 * the user's tmux or herdr, as it is written there ("tmux neww", "herdr tab
 * create"); null when there is none. Only what the line runs itself counts
 * (`programsOf`), so text that names such a command passes. `ownSocket` is the
 * first field of `$TMUX`, `ownHerdrSocket` is `HERDR_SOCKET_PATH`.
 */
export function openerIn(command: string, ownSocket: string | null, ownHerdrSocket: string | null = null): string | null {
  for (const [program, ...args] of programsOf(command)) {
    const mux = program?.expanded === true && HERDR_VARIABLE.test(program.text) ? "herdr" : basename(program?.text ?? "");
    if (mux === "tmux") {
      const { words, flags } = readTmuxCall(args);
      const verb = tmuxVerbs(words).find(opensInTmux);
      if (verb !== undefined && !onPrivateTmux(flags, ownSocket)) return `tmux ${verb}`;
    } else if (mux === "herdr") {
      const { words, flags } = readHerdrCall(args);
      const verb = words
        .slice(0, 2)
        .map((t) => t.text)
        .join(" ");
      if (HERDR_OPENERS.has(verb) && !onPrivateHerdr(flags, ownHerdrSocket)) return `herdr ${verb}`;
    }
  }
  return null;
}

/**
 * A Bash call for a manager or a child. One that opens a pane, tab or window
 * (`openerIn`) is denied first. Heredoc bodies that only feed data are
 * removed next. A command that cannot reach the tracker (`reachesTracker`)
 * even with them passes untouched; one that reaches it only through them is
 * denied when a segment runs a file or text (`runsWrittenFile`), and passes
 * otherwise. One that reaches it without them is denied when it holds a command or process
 * substitution anywhere (an unquoted heredoc body included), when it holds a
 * `( )` group, a function or a `case` pattern (`hasGroup`), when any segment
 * runs text it is given (`feedsCommands`), with more than one segment when a
 * segment's command word is a variable, or, when a removed body also reaches
 * the tracker, when a segment runs a file or text (`runsWrittenFile`). Otherwise
 * every segment that itself names `gh` or the launcher must be a plain command
 * in an allowed form (`decidePlain`); the others (`cd <dir>`, `| head`) pass. A
 * `GH_REPO` word anywhere in the call (`export GH_REPO=…; …`, `…; GH_REPO=…`)
 * makes every manager `gh issue` write in it not the own ticket's.
 */
function decideBash(role: "manager" | "child", own: OwnTicket | null, toolInput: unknown, ownSocket: string | null, ownHerdrSocket: string | null): GuardDecision {
  if (toolInput === null || typeof toolInput !== "object") return ALLOW;
  const command = (toolInput as Record<string, unknown>).command;
  if (typeof command !== "string") return ALLOW;
  const opener = openerIn(command, ownSocket, ownHerdrSocket);
  if (opener !== null) return deny(`${refused(opener)} ${role === "child" ? R_CHILD_PANES : R_OPENER}`);
  const scan = scanHeredocs(command);
  const text = scan.text;
  if (!reachesTracker(text)) {
    if (!reachesTracker(command)) return ALLOW;
    const runner = runsWrittenFile(text);
    return runner === null ? ALLOW : writtenFileDenial(role, own, runner);
  }
  if (scan.substitutingBody || hasSubstitution(text)) return deny(rForms(role, own, SUBSTITUTION));
  if (hasGroup(text)) return deny(rForms(role, own, refused("a ( ) group, a function or a case pattern in a command that names gh or the launcher")));
  const segments = shellSegments(text);
  const setsGhRepo = segments.some(({ tokens }) => tokens.some((t) => /^GH_REPO(=|$)/.test(t.text)));
  for (const { tokens } of segments) {
    const at = commandWordIndex(tokens);
    if (at === -1) continue;
    if (feedsCommands(tokens, at)) {
      return deny(rForms(role, own, refused(`${basename(tokens[at]?.text ?? "")}, which runs text it is given as commands, in a command that names gh or the launcher`)));
    }
    if (segments.length > 1 && tokens[at]?.expanded === true) return deny(rForms(role, own, refused("a variable as a command word")));
  }
  if (reachesTracker(scan.dataBodies)) {
    const runner = runsWrittenFile(text);
    if (runner !== null) return writtenFileDenial(role, own, runner);
  }
  for (const { tokens } of segments) {
    if (segments.length > 1 && !segmentReaches(tokens)) continue;
    const decision = decidePlain(role, own, tokens, setsGhRepo);
    if (decision.kind === "deny") return decision;
  }
  return ALLOW;
}

// --- tracker MCP tools ------------------------------------------------------------------

const COMMENT_TARGET_KEYS = ["issueId", "issue_id", "issue", "number", "issue_number", "issueNumber", "issueIdOrKey", "issueKey"];
const ATTACHMENT_TARGET_KEYS = ["issue", "issueId", "issue_id", "issueIdOrKey", "issueKey"];
const UPDATE_TARGET_KEYS = ["id", "issueId", "issue_id", "issue", "number", "issue_number", "issueNumber", "issueIdOrKey", "issueKey"];
const COMMENT_FOREIGN_PARENTS = ["projectId", "initiativeId", "documentId", "milestoneId", "statusUpdateId"];
const UPDATE_ALLOWED_KEYS = new Set([
  ...UPDATE_TARGET_KEYS,
  "owner",
  "repo",
  "method",
  "state",
  "stateId",
  "status",
  "state_reason",
  "stateReason",
  "assignee",
  "assigneeId",
  "assignees",
  "links",
  "cloudId",
  "transition",
]);
/** GitHub `state_reason` values that only set state; `duplicate` merges tickets. */
const STATE_REASONS = new Set(["completed", "not planned", "reopened"]);

/** `mcp__<server>__<name>` split, or null for any other tool name. */
export function mcpToolParts(toolName: string): { server: string; name: string } | null {
  if (!toolName.startsWith("mcp__")) return null;
  const rest = toolName.slice("mcp__".length);
  const sep = rest.indexOf("__");
  if (sep <= 0) return null;
  return { server: rest.slice(0, sep), name: rest.slice(sep + 2) };
}

/**
 * True for a tracker tool: every tool of a server whose name contains
 * `linear`, `jira`, `youtrack`, `shortcut`, `clickup` or `asana`, and a tool
 * of a server containing `github`, `gitlab` or `atlassian` whose name contains
 * `issue`, `label`, `project`, `milestone` or `jira`.
 */
export function isTrackerTool(server: string, name: string): boolean {
  const s = server.toLowerCase();
  const n = name.toLowerCase();
  if (/linear|jira|youtrack|shortcut|clickup|asana/.test(s)) return true;
  return /github|gitlab|atlassian/.test(s) && /issue|label|project|milestone|jira/.test(n);
}

const READ_VERB = "get|list|search|extract|fetch|find|query|lookup";

/**
 * True for a read: a name starting with a read verb and `_` (`get_issue`) or a
 * capital (`getJiraIssue`), or ending with `_read`.
 */
export function isTrackerRead(name: string): boolean {
  return new RegExp(`^(${READ_VERB})_`, "i").test(name) || new RegExp(`^(${READ_VERB})[A-Z]`).test(name) || name.toLowerCase().endsWith("_read");
}

/** Whether an input key holds a value. */
function present(input: Record<string, unknown>, key: string): boolean {
  const value = input[key];
  return value !== undefined && value !== null && value !== "";
}

/**
 * The target one value of an MCP input names. A number or `#N` is a GitHub
 * issue in the repo the `owner` and `repo` keys name; a ref that names its own
 * repo must agree with them. A UUID is reported as such: only a read can say
 * which key it stands for.
 */
function targetOf(input: Record<string, unknown>, value: unknown): GuardTarget {
  const owner = typeof input.owner === "string" ? input.owner : null;
  const repoName = typeof input.repo === "string" ? input.repo : null;
  const repo = owner !== null && repoName !== null ? `${owner}/${repoName}`.toLowerCase() : null;
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 ? { tracker: "github", repo, number: value } : { tracker: "unknown" };
  if (typeof value !== "string") return { tracker: "unknown" };
  const text = value.trim();
  if (UUID_RE.test(text)) return { tracker: "uuid", uuid: text };
  if (/^#?[1-9][0-9]*$/.test(text)) return { tracker: "github", repo, number: Number(text.replace(/^#/, "")) };
  const ref = parseTicketRef(text, null);
  if (ref === null) return { tracker: "unknown" };
  if (ref.tracker === "github" && ref.number !== null) {
    const named = ref.repo?.toLowerCase() ?? null;
    if (named !== null && repo !== null && named !== repo) return { tracker: "unknown" };
    return { tracker: "github", repo: named ?? repo, number: ref.number };
  }
  return { tracker: "key", key: ref.id };
}

/**
 * Null when every present key of `keys` names an own ticket and at least one
 * is present; otherwise the denial. Each is judged, since the server may act on
 * any of them. `ending` is appended to a scope denial (the pull request hint
 * for a GitHub comment).
 */
function judgeTargets(own: OwnTicket | null, toolName: string, input: Record<string, unknown>, keys: readonly string[], ending = ""): GuardDecision | null {
  const tail = ending === "" ? "" : ` ${ending}`;
  const targets = keys.filter((k) => present(input, k)).map((k) => targetOf(input, input[k]));
  if (targets.length === 0) return scopeDenial(own, `${refused(`${toolName} with no ticket named`)}${tail}`);
  const other = targets.find((target) => !isOwn(own, target));
  if (other === undefined) return null;
  return other.tracker === "uuid" ? deny(rUuid(own)) : scopeDenial(own, `${refused(toolName)}${tail}`);
}

/**
 * A manager's write on a tracker other than Linear. Allowed only in one of
 * these shapes, with its own ticket under every key that names one: a new comment (no `id` or `commentId`, no parent other than the
 * issue or a reply's `parentId`); an attachment, and `prepare_file_upload`,
 * which only uploads the file an attachment then links; an issue update or a
 * workflow transition (`transitionJiraIssue`) whose every key is a target,
 * owner, repo, method, state, transition or assignee key, with a
 * `state_reason` that only sets state (not `duplicate`). Everything else is
 * denied, naming the tool or the first refused key.
 */
function decideManagerMcp(own: OwnTicket | null, toolName: string, name: string, input: Record<string, unknown>): GuardDecision {
  const n = name.toLowerCase();
  const isDelete = isDeleteName(name);

  if (n === "prepare_file_upload") return ALLOW;
  if (n.includes("comment") && !isDelete) {
    if (input.id !== undefined || input.commentId !== undefined) return scopeDenial(own, refused(`${toolName} editing an existing comment`));
    const foreign = COMMENT_FOREIGN_PARENTS.find((k) => present(input, k));
    if (foreign !== undefined) return scopeDenial(own, refused(foreign));
    const prHint = toolName.toLowerCase().includes("github") ? PR_COMMENT : "";
    return judgeTargets(own, toolName, input, COMMENT_TARGET_KEYS, prHint) ?? ALLOW;
  }
  if (n.includes("attachment") && !isDelete) {
    return judgeTargets(own, toolName, input, ATTACHMENT_TARGET_KEYS) ?? ALLOW;
  }
  const hasTarget = UPDATE_TARGET_KEYS.some((k) => present(input, k));
  const isUpdate =
    n === "update_issue" ||
    (n === "save_issue" && hasTarget) ||
    (n === "issue_write" && hasTarget && input.method === "update") ||
    (n.startsWith("transition") && hasTarget);
  if (isUpdate) {
    return judgeTargets(own, toolName, input, UPDATE_TARGET_KEYS) ?? judgeUpdateKeys(own, input) ?? ALLOW;
  }
  return scopeDenial(own, refused(toolName));
}

/** Null when an update's every key only names the ticket or sets its state, assignee or links; otherwise the denial, naming the first key that does more. */
function judgeUpdateKeys(own: OwnTicket | null, input: Record<string, unknown>): GuardDecision | null {
  const bad = Object.keys(input).find((k) => !UPDATE_ALLOWED_KEYS.has(k));
  if (bad !== undefined) return scopeDenial(own, refused(bad));
  const reason = input.state_reason ?? input.stateReason;
  if (present(input, "state_reason") || present(input, "stateReason")) {
    const value = String(reason).trim().toLowerCase().replace(/_/g, " ");
    if (!STATE_REASONS.has(value)) return scopeDenial(own, refused(`state_reason ${String(reason)}`));
  }
  return null;
}

// --- Linear -------------------------------------------------------------------------------

/**
 * What each kind of write on a Linear server may carry: the keys that name its
 * issue, each of which is judged, and the other fields. Any other key is
 * refused by name, so a field that reaches past the own ticket never passes
 * unread. The current tools and the older ones spell some fields differently.
 */
const LINEAR_WRITES: Readonly<Record<Exclude<LinearClass, "read" | "refused">, { targets: readonly string[]; fields: readonly string[] }>> = {
  update: { targets: ["issue", "id"], fields: ["state", "stateId", "assignee", "assigneeId", "links", "shouldSyncSlackThread"] },
  comment: { targets: ["target", "issue", "issueId", "issue_id", "number", "issue_number", "issueNumber"], fields: ["body", "parentId"] },
  attach: { targets: ["issue", "issueId", "issue_id"], fields: ["assetUrl", "title", "subtitle", "url", "filename", "contentType", "base64Content"] },
  upload: { targets: ["issue", "issueId", "issue_id"], fields: ["filename", "contentType", "size", "title", "url"] },
};

/** One write call on a Linear server, and what its target is judged against. */
type LinearCall = { own: OwnTicket | null; learned: TrackerIds | null; server: string; toolName: string; input: Record<string, unknown> };

/** The value under a target key; the current tools wrap an issue's id in an object (`issue: {id}`). */
function unwrapId(value: unknown): unknown {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).id : value;
}

/**
 * Null when `value` names an own ticket, or, with `subIssues`, one of their
 * sub-issues; otherwise the denial. A UUID or key no read has shown, and a
 * sub-issue last seen too long ago, are denied with the read that repairs it.
 */
function judgeLinearTarget(call: LinearCall, value: unknown, subIssues: boolean): GuardDecision | null {
  const { own, learned, server, toolName, input } = call;
  const target = targetOf(input, unwrapId(value));
  if (isOwn(own, target)) return null;
  const claimed = own === null ? [] : ownTickets(own).flatMap((t) => (t.tracker === "key" ? [t.key] : []));
  // With no key of its own to read, the session has no ticket on this tracker.
  if (claimed.length === 0 || (target.tracker !== "uuid" && target.tracker !== "key")) return scopeDenial(own, refused(toolName));
  const id = target.tracker === "uuid" ? target.uuid : target.key;
  const known = learned === null ? null : issueOf(learned, server, id, claimed, Date.now());
  if (known === null || known.relation === "stale") return deny(rUnread(claimed));
  if (known.relation === "own" || subIssues) return null;
  return scopeDenial(own, refused(`${toolName} on the sub-issue ${known.key}, which this session may only comment on`));
}

/** Judges the value under every present key of `keys`, so a second target cannot hide behind the first. Undefined when none is present. */
function judgeLinearTargets(call: LinearCall, keys: readonly string[], subIssues = false): GuardDecision | null | undefined {
  const named = keys.filter((k) => present(call.input, k));
  if (named.length === 0) return undefined;
  for (const key of named) {
    const denial = judgeLinearTarget(call, call.input[key], subIssues);
    if (denial !== null) return denial;
  }
  return null;
}

/** True for a state given as the text `duplicate`, or as an object whose type or name is it, in any case: it merges tickets. */
function isDuplicateState(state: unknown): boolean {
  const { type, name } = state !== null && typeof state === "object" ? (state as Record<string, unknown>) : { type: state, name: undefined };
  return [type, name].some((text) => typeof text === "string" && text.trim().toLowerCase() === "duplicate");
}

/**
 * What a Linear write's own fields rule out before its issue is looked at, as
 * the name to refuse; null when nothing does. A comment's `target` must be an
 * issue: the issue behind a comment's id cannot be seen here. A state given by
 * UUID does not say which state it is, so it passes.
 */
function refusedLinearField(kind: keyof typeof LINEAR_WRITES, toolName: string, input: Record<string, unknown>): string | null {
  if (kind === "comment" && (input.id !== undefined || input.commentId !== undefined)) return `${toolName} editing an existing comment`;
  const { targets, fields } = LINEAR_WRITES[kind];
  const unknown = Object.keys(input).find((k) => !targets.includes(k) && !fields.includes(k));
  if (unknown !== undefined) return unknown;
  if (kind === "comment" && present(input, "target")) {
    const type = typeof input.target === "object" ? (input.target as Record<string, unknown>).type : undefined;
    if (typeof type !== "string" || type.toLowerCase() !== "issue") return `${toolName} with target.type ${String(type)}`;
  }
  if (kind === "update") {
    if (input.shouldSyncSlackThread !== undefined && input.shouldSyncSlackThread !== false) return "shouldSyncSlackThread";
    if (isDuplicateState(input.state) || isDuplicateState(input.stateId)) return "state duplicate, which merges tickets";
  }
  return null;
}

/**
 * A manager's write on a Linear server: a comment on an own ticket or its
 * sub-issue; on an own ticket only, an update of state, assignee and links, or
 * an attachment; and an upload, which attaches nothing, for an own ticket or
 * for none. Each carries only the fields `LINEAR_WRITES` gives its kind. Every
 * other name is denied.
 */
function decideManagerLinear(call: LinearCall, name: string): GuardDecision {
  const { own, toolName, input } = call;
  const kind = linearClass(name);
  if (kind === "read") return ALLOW;
  if (kind === "refused") return scopeDenial(own, refused(toolName));
  const field = refusedLinearField(kind, toolName, input);
  if (field !== null) return scopeDenial(own, refused(field));
  const verdict = judgeLinearTargets(call, LINEAR_WRITES[kind].targets, kind === "comment");
  if (verdict === undefined) return kind === "upload" ? ALLOW : scopeDenial(own, refused(`${toolName} with no ticket named`));
  return verdict ?? ALLOW;
}

function decideMcp(role: "manager" | "child", own: OwnTicket | null, toolName: string, toolInput: unknown, learned: TrackerIds | null): GuardDecision {
  const parts = mcpToolParts(toolName);
  if (parts === null || !isTrackerTool(parts.server, parts.name)) return ALLOW;
  const linear = isLinearServer(parts.server);
  if (linear ? linearClass(parts.name) === "read" : isTrackerRead(parts.name)) return ALLOW;
  if (role === "child") return deny(`${R_CHILD_TRACKER} ${refused(toolName)}`);
  const input = toolInput !== null && typeof toolInput === "object" ? (toolInput as Record<string, unknown>) : {};
  if (linear) return decideManagerLinear({ own, learned, server: parts.server, toolName, input }, parts.name);
  return decideManagerMcp(own, toolName, parts.name, input);
}

/** Whether an AskUserQuestion call already carries answers. */
function hasAnswers(toolInput: unknown): boolean {
  const answers = toolInput !== null && typeof toolInput === "object" ? (toolInput as { answers?: unknown }).answers : undefined;
  if (answers === undefined || answers === null) return false;
  return typeof answers === "object" ? Object.keys(answers).length > 0 : answers !== "";
}

/** The decision for a call that waits for the user: a question, or a plan to approve. Null for any other tool. */
function decideDialog(role: OrchestratorRole, toolName: string, toolInput: unknown): GuardDecision | null {
  if (toolName === "AskUserQuestion") {
    if (role === "child") return deny(R_CHILD_ASKS);
    return hasAnswers(toolInput) ? deny(R_ANSWERED) : ALLOW;
  }
  if (toolName === "EnterPlanMode") return role === "child" ? deny(R_CHILD_PLANS) : ALLOW;
  return null;
}

/**
 * The decision for one PreToolUse call. A session with no role passes, and so does
 * triage, except for a question that carries its own answers (`decideDialog`). A
 * child asks no question and enters no plan mode.
 * For a manager or child: start-ticket through Skill or SlashCommand, by
 * either name, is denied; so is a Bash command that opens a pane, tab or window
 * (`openerIn`); one that could reach the tracker must be one plain command in an allowed form (`decideBash`); tracker MCP writes are
 * denied for a child and allowed for a manager only as a new comment or reply,
 * an attachment or a state and assignee update on its own ticket, or a comment
 * on its Linear sub-issue. Every other call passes.
 */
export function decide(input: GuardInput): GuardDecision {
  const { role, own, toolName, toolInput } = input;
  if (role === null) return ALLOW;
  const dialog = decideDialog(role, toolName, toolInput);
  if (dialog !== null) return dialog;
  if (role === "triage") return ALLOW;
  if (toolName === "Skill" || toolName === "SlashCommand") {
    const name = invokedName(toolInput);
    return name !== null && START_TICKET.has(name) ? deny(R_LAUNCH) : ALLOW;
  }
  if (toolName === "Bash") return decideBash(role, own, toolInput, input.ownTmuxSocket ?? null, input.ownHerdrSocket ?? null);
  if (toolName.startsWith("mcp__")) return decideMcp(role, own, toolName, toolInput, input.learned ?? null);
  return ALLOW;
}
