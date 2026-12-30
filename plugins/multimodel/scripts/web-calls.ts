#!/usr/bin/env bun
/**
 * Count the web calls in a Claude Code transcript, its subagents' calls included.
 *
 * bun web-calls.ts <transcript.jsonl>          search=<n> fetch=<n> shell=<n> empty=<n>
 * bun web-calls.ts --urls <transcript.jsonl>   the URLs that fetch and shell calls opened
 *
 * search: a web search whose result holds a link. fetch: a page fetch that returned text.
 * shell: a Bash call that ran "gh api", "npm view", or curl or wget for a page on another host,
 * and succeeded. empty: any of these that failed, returned nothing usable, or has no result.
 *
 * A URL in a search result was seen, not opened, so --urls leaves it out. A shell call opened
 * the URLs its web commands ask for when each asks for one page and all of them stand in the
 * last part of the call, behind its last ; or line break, with only && and pipes between the
 * commands there. A call reports whether its last part succeeded: a request before that, beside
 * || or &, in a condition, a loop or a substitution may have failed or never run. A variable
 * that was given different values before a request does not say which page it asked for.
 *
 * Exit codes: 0 printed · 2 bad usage, or nothing readable.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

type Kind = "search" | "fetch" | "shell";
type Call = { name: string; kind: Kind; input: Record<string, unknown> };
type Result = { failed: boolean; hasText: boolean; text: string };

const URL_IN_TEXT = /https?:\/\/(?:[^\s"'`<>|;()\\]|\([^\s"'`<>|;()\\]*\))+/g;

/** A simple command that runs curl, wget, "gh api" or "npm view", after the words allowed in front. */
const WEB_COMMAND =
  /(?:^|[\n;&|(`])\s*(?:(?:\w+=[^\s;&|]*|sudo|env|timeout\s+\S+|if|while|until|else|do|then|!|\{|time)\s+)*(?:[\w.~$\/-]*\/)?(curl|wget|gh\s+api|npm\s+view)(?![\w.\/=-])((?:>&|&>|[^\n;&|()`])*)/g;

/** $(...) with one more level of parentheses inside, or backticks. */
const SUBSTITUTION = /\$\(((?:[^()]|\([^()]*\))*)\)|`([^`]*)`/g;
/** An escape, a comment, a substitution, or a quoted string that may itself hold substitutions. */
const DATA = new RegExp(String.raw`\\[^]|(?<=^|\s)#.*|${SUBSTITUTION.source}|'[^']*'|"(?:\\[^]|${SUBSTITUTION.source}|(?!${SUBSTITUTION.source})[^"\\])*"`, "g");

/** $name, or ${name} with what may change its value. */
const VARIABLE = /\$(?:(\w+)|\{(\w+)([^}\s]*)\})/g;
/**
 * The start of a command, as far as it sets variables: a for loop with its words, or assignments
 * and then a program such as export with its arguments. Behind any other program NAME=value is
 * an argument.
 */
const SETTING =
  /(?:[\n;&|()`]|^)\s*(?:(?:if|elif|while|until|else|do|then|!|\{|time|function\s+\S+)\s+)*(for\s+\w+\s+in\b[^\n;]*|(?:\w+\+?=[^\s;&|)]*[ \t]*)*(?:(?:export|local|declare|typeset|readonly)[ \t][^\n;&|)]*)?)/g;
/** A redirection with its target, such as "2> file" or ">&2". */
const REDIRECTION = /(?:(?<!\S)\d+)?(?:&>{1,2}|[<>]+[&|]?)[ \t]*[^\s;&|()<>`]+/g;
/** NAME=value, NAME+=value, or the name and the words of a for loop. */
const SET_VARIABLE = /^for\s+(\w+)\s+in\b([^]*)|(?<!\S)(\w+)(\+?)=(\S*)/g;

/** Stands for text that only running the command would give. */
const UNKNOWN = "\uF8FF";
/** Quoted characters that mean something to the shell or to the patterns here, moved out of their way. */
const hide = (text: string) => text.replace(/[ \t\r\n;&|()<>`"'#\\$]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xe000));
const shown = (text: string) => text.replace(/[\uE000-\uE07F]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xe000));

/**
 * The code of a command that runs, without heredoc bodies and comments: first its own, then that
 * of each substitution. A quoted text stays as one word, its special characters hidden.
 */
function codeOf(command: string): [own: string, ...nested: string[]] {
  const nested: string[] = [];
  const code = command
    .replace(/(?<!<)<<-?\s*(['"]?)([A-Za-z_]\w*)\1(.*)\n[\s\S]*?(?:\n\s*\2(?=\s*(?:\n|$))|$)/g, "$3")
    .replace(DATA, (text) => {
      if (text[0] === "\\") return text === "\\\n" ? " " : hide(text[1]!);
      if (text[0] === "#") return "";
      if (text[0] === "'") return hide(text.slice(1, -1));
      const own = text.replace(SUBSTITUTION, (_, inner = "", ticks = "") => {
        nested.push(...codeOf(inner || ticks));
        return UNKNOWN;
      });
      if (text[0] !== '"') return own;
      // A "$" starts a variable here too, unless it is escaped.
      return own.slice(1, -1).replace(/\\\n/g, "").replace(/\\([$`"\\])|[^$]/g, (c, escaped) => hide(escaped ?? c));
    });
  return [code, ...nested];
}

type Program = "curl" | "wget" | "gh" | "npm";
/** The short options whose value is the next word, when nothing follows the letter. */
const SHORT_WITH_VALUE: Record<Program, string> = {
  curl: "AbcCdDeEFHKmoPQrtTuUwxXyYz",
  wget: "aABDeiIlOoPQRtTUwX",
  gh: "HfFXqtp",
  npm: "",
};
const LONG_WITH_VALUE =
  /^--(?:(?:output|header|data|json|user|request|max-|connect-|cookie|write-out|proxy|referer|cacert|cert|key|resolve|range|upload-file|config|dump-header|directory-prefix|timeout|tries|post-|input|trace|stderr|noproxy|limit-rate|oauth2-bearer|continue-at|domains|accept|reject|registry)[\w-]*|form(?:-string)?|retry(?:-delay|-max-time)?|jq|method|field|raw-field|cache|hostname|template|preview)$/;

function takesValue(program: Program, word: string): boolean {
  if (word.startsWith("--")) return LONG_WITH_VALUE.test(word);
  const letter = [...word].findIndex((c, i) => i > 0 && SHORT_WITH_VALUE[program].includes(c));
  return word[0] === "-" && letter > 0 && letter === word.length - 1;
}

/** The arguments that are no option and no option's value. */
function pagesOf(program: Program, args: string): string[] {
  const pages: string[] = [];
  let isValue = false;
  for (const word of args.replace(/(?:(?<!\S)\d+)?(?:>&|&>|[<>])+\s*\S+/g, " ").split(/\s+/)) {
    const page = word.replace(/^--url=/, "");
    if (!isValue && page !== "" && page[0] !== "-") pages.push(page);
    isValue = !isValue && takesValue(program, word);
  }
  return pages;
}

const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])$/i;

/** Whether a word is a URL, or a bare name with a dot or a port, of another host. */
function isOtherHost(word: string): boolean {
  const m = /^(?:https?:\/\/(?:[^\/@]*@)?(\[[^\]]*\]|[$\uF8FF][^\/:?#]*|[^\/:?#$\uF8FF]+)|([\w-]+(?:\.[\w-]+)+|[\w-]+(?=:\d)|\[::1\]))(?:[:\/?#$\uF8FF]|$)/i.exec(word);
  return m !== null && !LOOPBACK.test(m[1] ?? m[2]!);
}

type Assignment = { at: number; name: string; adds: boolean; words: string[] };

/** Every place in some code that sets a variable: where it stands, and the value or the words of the loop. */
function assignments(code: string): Assignment[] {
  // Blanks in place of the redirections keep every position.
  const bare = code.replace(REDIRECTION, (text) => " ".repeat(text.length));
  return [...bare.matchAll(SETTING)].flatMap(({ 0: all, 1: setting = "", index }) =>
    [...setting.matchAll(SET_VARIABLE)].map((m) => ({
      at: index + all.length - setting.length + m.index,
      name: (m[1] ?? m[3])!,
      adds: m[4] === "+",
      words: (m[2] ?? m[5]!).trim().split(/\s+/),
    })),
  );
}

type WebCommand = { pages: string[]; isCall: boolean; argsAt: number };

/** The web commands in some code: the pages each asks for, whether it is a web call, and where its arguments start. */
function webCommands(code: string): WebCommand[] {
  const sets = assignments(code);
  return [...code.matchAll(WEB_COMMAND)].map(({ 0: call, 1: match, 2: args = "", index }) => {
    const program = match!.split(/\s/)[0] as Program;
    const argsAt = index + call.length - args.length;
    const pages = new Set<string>();
    // One pass for each word of the longest for loop whose variable the arguments use.
    let passes = 1;
    for (let pass = 0; pass < passes; pass++) {
      const expanded = args.replace(VARIABLE, (text, plain, braced, change) => {
        const given = sets.filter((s) => s.at < argsAt && s.name === (plain ?? braced));
        const words = given.findLast((s) => !s.adds)?.words;
        if (!words) return text;
        passes = Math.max(passes, words.length);
        // An earlier other value may be the real one: the last assignment may stand in a branch that never ran.
        const isUnsure = change || given.some((s) => s.adds || s.words.join(" ") !== words.join(" "));
        return words[pass % words.length] + (isUnsure ? UNKNOWN : "");
      });
      for (const page of pagesOf(program, expanded)) pages.add(page);
    }
    const asksForHelp = /(?:^|\s)(?:--help|--version|-h|-V)(?:\s|$)/.test(args);
    return { pages: [...pages], argsAt, isCall: !asksForHelp && (program === "gh" || program === "npm" || [...pages].some(isOtherHost)) };
  });
}

function kindOf(name: string, input: Record<string, unknown>): Kind | null {
  if (name === "WebSearch") return "search";
  if (name === "WebFetch") return "fetch";
  if (name === "Bash") return typeof input.command === "string" && webCommands(codeOf(input.command).join("\n")).some((c) => c.isCall) ? "shell" : null;
  const [mcp, , ...own] = name.split("__");
  if (mcp !== "mcp") return null;
  const tool = own.join("__");
  if (/web_search|firecrawl_search/.test(tool)) return "search";
  if (/web_fetch|firecrawl_scrape/.test(tool)) return "fetch";
  return null;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b) => (typeof b?.text === "string" ? b.text : textOf(b))).join("\n");
  return content == null ? "" : JSON.stringify(content);
}

/** Whether a result holds text to read: an image or an empty page does not. */
function hasText(content: any): boolean {
  if (typeof content === "string") return content.trim() !== "";
  if (Array.isArray(content)) return content.some(hasText);
  return content != null && typeof content === "object" && hasText(content.text ?? content.resource ?? content.content);
}

/** Adds one file's calls and results by call id. False when no line of it is a JSON object. */
function read(path: string, calls: Map<string, Call>, results: Map<string, Result>): boolean {
  let readable = false;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    let record: any;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!record || typeof record !== "object") continue;
    readable = true;
    const blocks = record.message?.content;
    if (!Array.isArray(blocks)) continue;
    for (const block of blocks) {
      if (block?.type === "tool_use" && typeof block.name === "string") {
        const input = block.input ?? {};
        const kind = kindOf(block.name, input);
        if (kind && !calls.has(block.id)) calls.set(block.id, { name: block.name, kind, input });
      } else if (block?.type === "tool_result") {
        // A call made from inside a script tool has an empty block; its output is beside the message.
        const output = record.toolUseResult;
        const content = textOf(block.content) ? block.content : (output?.results ?? output?.result ?? output);
        const known = results.get(block.tool_use_id);
        results.set(block.tool_use_id, {
          // WebFetch reports a 404 page as an ordinary result, with the HTTP status beside it.
          failed: block.is_error === true || output?.code >= 400 || known?.failed === true,
          hasText: hasText(content) || known?.hasText === true,
          text: (known?.text ?? "") + textOf(content),
        });
      }
    }
  }
  return readable;
}

function succeeded({ kind, input }: Call, result: Result | undefined): boolean {
  if (!result || result.failed) return false;
  if (kind === "shell") return true;
  if (kind === "fetch") return result.hasText;
  // WebSearch repeats the query above its links, and a query can hold a URL.
  return result.text.replaceAll(`query: "${input.query}"`, "").match(URL_IN_TEXT) !== null;
}

/**
 * Where the last part of some code starts, when && and pipes alone join its commands, so that a
 * call that succeeded ran each of them. Null when something else joins them.
 */
function lastChainAt(code: string): number | null {
  const kept = code.replace(/[\s;]+$/, "");
  // A line break behind && or a pipe does not end a part.
  const start = ([...kept.matchAll(/;|(?<!(?:&&|\|&?)\s*)\n/g)].at(-1)?.index ?? -1) + 1;
  const part = kept.slice(start);
  if (/(?:^|&&|\|)\s*!\s/.test(part)) return null;
  const rest = part.replace(/>&|&>/g, ">").replace(/&&|(?<!\|)\|&?(?!\|)/g, " ");
  return /[&|()`\uF8FF]/.test(rest) ? null : start;
}

function openedUrls({ kind, input }: Call): string[] {
  if (kind === "search") return [];
  if (kind === "fetch") return [input.url, input.urls].flat().filter((u): u is string => typeof u === "string");
  const [own, ...nested] = codeOf(String(input.command));
  const start = lastChainAt(own);
  if (start === null) return [];
  const asked = webCommands([own, ...nested].join("\n"));
  // Braces and brackets make curl ask for several pages.
  const asksForOne = ({ pages, isCall, argsAt }: WebCommand) =>
    argsAt > start && argsAt <= own.length && isCall && pages.length === 1 && /^https?:\/\/[^${}[\]\uF8FF]+$/i.test(pages[0]!) && isOtherHost(pages[0]!);
  return asked.every(asksForOne) ? [...new Set(asked.map((c) => shown(c.pages[0]!)))] : [];
}

/** Every web call of a transcript and its subagents, with the URLs it opened. Throws when nothing is readable. */
export function webCalls(path: string): (Call & { id: string; ok: boolean; opened: string[] })[] {
  const calls = new Map<string, Call>();
  const results = new Map<string, Result>();
  if (!read(path, calls, results)) throw new Error("no readable line");
  const subagents = join(path.replace(/\.jsonl$/, ""), "subagents");
  if (existsSync(subagents)) {
    for (const f of readdirSync(subagents)) if (f.endsWith(".jsonl")) read(join(subagents, f), calls, results);
  }
  return [...calls].map(([id, call]) => {
    const ok = succeeded(call, results.get(id));
    return { ...call, id, ok, opened: ok ? openedUrls(call) : [] };
  });
}

function main(argv: string[]): number {
  const [path, ...extra] = argv.filter((a) => a !== "--urls");
  if (!path || path.startsWith("--") || extra.length) {
    console.error("usage: web-calls.ts [--urls] <transcript.jsonl>");
    return 2;
  }
  let calls: ReturnType<typeof webCalls>;
  try {
    calls = webCalls(path);
  } catch (e) {
    console.error(`web-calls: ${path}: ${(e as Error).message.split("\n")[0]}`);
    return 2;
  }

  const count = { search: 0, fetch: 0, shell: 0, empty: 0 };
  for (const { kind, ok } of calls) count[ok ? kind : "empty"]++;
  if (argv.includes("--urls")) for (const url of new Set(calls.flatMap((c) => c.opened))) console.log(url);
  else console.log(Object.entries(count).map(([k, n]) => `${k}=${n}`).join(" "));
  return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
