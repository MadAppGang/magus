// Every program a Bash line runs itself, for a rule that looks for a program by
// name. Pure. Unlike `shellSegments`, it goes into `$(…)`, backticks and
// `<(…)`, and past the shell words and commands that only run what follows them.
//
// It reads text the shell gives to its own parser, and nothing else: a string in
// quotes, a comment and a heredoc body are text, except a body fed to a shell and
// a substitution in a body the shell expands. A string another program runs, as in
// `bash -c '…'` or `eval`, is not read.

import { type ShellToken, ansiQuoted, basename, commandWordIndex, shellSegments } from "./gh-argv.ts";

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);

/** Shell words a command follows directly. */
const COMMAND_FOLLOWS = new Set(["if", "then", "elif", "else", "while", "until", "do", "{", "!", "coproc"]);

/** Commands that run the command after them: their flags that take the next word, and how many words of their own come before that command. */
const RUNNERS: Readonly<Record<string, { values: ReadonlySet<string>; own: number }>> = {
  time: { values: new Set(["-f", "-o"]), own: 0 },
  nohup: { values: new Set(), own: 0 },
  nice: { values: new Set(["-n", "--adjustment"]), own: 0 },
  caffeinate: { values: new Set(["-t", "-w"]), own: 0 },
  timeout: { values: new Set(["-k", "--kill-after", "-s", "--signal"]), own: 1 },
  // `function f { … }`: the name stands before the body.
  function: { values: new Set(), own: 1 },
};

/** The operator and the delimiter word of a heredoc. */
const HEREDOC_RE = /<<(-?)[ \t]*((?:'[^']*'|"(?:[^"\\]|\\.)*"|\\.|[^\s;&|()<>'"\\])+)/y;

/** How many substitutions deep the reader goes; deeper ones stay text. */
const MAX_LEVEL = 20;

/** The texts read so far, how many substitutions deep the reader stands now, and the heredoc delimiters no line closes, each searched for once. */
type Reading = { texts: string[]; level: number; unclosed: Set<string> };

type Heredoc = { delimiter: string; stripTabs: boolean; quoted: boolean };

/** The words of each command `command` runs, from its program's name on. Never throws on text that is not valid shell. */
export function programsOf(command: string): ShellToken[][] {
  const into: Reading = { texts: [], level: 0, unclosed: new Set() };
  readCommands(command, 0, false, into);
  return into.texts.flatMap((text) => shellSegments(text).map(({ tokens }) => programTokens(tokens))).filter((tokens) => tokens.length > 0);
}

/** A segment from the name of the program it runs on; empty when it runs none. */
function programTokens(tokens: readonly ShellToken[]): ShellToken[] {
  let rest = tokens;
  for (;;) {
    const at = commandWordIndex(rest);
    if (at === -1) return [];
    rest = rest.slice(at);
    const word = basename(rest[0]?.text ?? "");
    const runner = Object.hasOwn(RUNNERS, word) ? RUNNERS[word] : undefined;
    if (runner === undefined && !COMMAND_FOLLOWS.has(word)) return [...rest];
    let i = 1;
    if (runner !== undefined) {
      while (rest[i]?.text.startsWith("-")) i += runner.values.has(rest[i]?.text ?? "") ? 2 : 1;
      i += runner.own;
    }
    rest = rest.slice(i);
  }
}

/**
 * Reads commands from `start` to the end of `src`, or to the `)` that closes
 * the substitution they stand in, and returns the index after it. Adds to `into`
 * what it read, with each substitution replaced by `$()` and added as a text of
 * its own, and with comments and heredoc bodies left out.
 */
function readCommands(src: string, start: number, nested: boolean, into: Reading): number {
  let out = "";
  let depth = 0;
  let inDouble = false;
  let lineStart = 0;
  let pending: Heredoc[] = [];
  let i = start;
  while (i < src.length) {
    const c = src[i] as string;
    if (c === "\\") {
      out += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    const after = readSubstitution(src, i, !inDouble, into);
    if (after !== null) {
      out += "$()";
      i = after;
      continue;
    }
    if (inDouble || c === '"') {
      if (c === '"') inDouble = !inDouble;
      out += c;
      i++;
      continue;
    }
    if (c === "'" || src.startsWith("$'", i)) {
      const close = src.indexOf("'", i + 1);
      const end = c === "$" ? ansiQuoted(src, i).end : close === -1 ? src.length : close + 1;
      out += src.slice(i, end);
      i = end;
      continue;
    }
    if (c === "#" && (out === "" || /[\s;&|()]/.test(out.at(-1) as string))) {
      const eol = src.indexOf("\n", i);
      i = eol === -1 ? src.length : eol;
      continue;
    }
    if (c === ")" && depth === 0 && nested) {
      i++;
      break;
    }
    if (c === "(") depth++;
    if (c === ")") depth = Math.max(0, depth - 1);
    if (src.startsWith("<<<", i)) {
      out += "<<<";
      i += 3;
      continue;
    }
    if (c === "<") {
      HEREDOC_RE.lastIndex = i;
      const heredoc = HEREDOC_RE.exec(src);
      if (heredoc !== null) {
        const word = heredoc[2] as string;
        pending.push({ delimiter: word.replace(/\\(.)|['"]/g, "$1"), stripTabs: heredoc[1] === "-", quoted: /['"\\]/.test(word) });
        out += heredoc[0];
        i += heredoc[0].length;
        continue;
      }
    }
    out += c;
    i++;
    if (c !== "\n") continue;
    if (pending.length > 0) {
      const toShell = shellSegments(out.slice(lineStart)).some(({ tokens }) => SHELLS.has(basename(programTokens(tokens)[0]?.text ?? "")));
      for (const heredoc of pending) i = readBody(src, i, heredoc, toShell, into);
      pending = [];
    }
    lineStart = out.length;
  }
  into.texts.push(out);
  return i;
}

/** Reads a heredoc body that starts at `start`; returns the index after its closing line. One that never closes is not a body, so the text goes on as commands. */
function readBody(src: string, start: number, { delimiter, stripTabs, quoted }: Heredoc, toShell: boolean, into: Reading): number {
  if (into.unclosed.has(delimiter)) return start;
  for (let at = start; at < src.length; ) {
    const eol = src.indexOf("\n", at);
    const lineEnd = eol === -1 ? src.length : eol;
    const line = src.slice(at, lineEnd);
    if ((stripTabs ? line.replace(/^\t+/, "") : line) !== delimiter) {
      at = lineEnd + 1;
      continue;
    }
    const body = src.slice(start, at);
    if (toShell) readCommands(body, 0, false, into);
    else if (!quoted) {
      for (let i = 0; i < body.length; ) i = body[i] === "\\" ? i + 2 : (readSubstitution(body, i, false, into) ?? i + 1);
    }
    return Math.min(lineEnd + 1, src.length);
  }
  into.unclosed.add(delimiter);
  return start;
}

/** Reads the `$(…)` or backtick span at `i`, and with `process` also a `<(…)` or `>(…)`; returns the index after it, or null when none starts there. */
function readSubstitution(src: string, i: number, process: boolean, into: Reading): number | null {
  if (into.level >= MAX_LEVEL) return null;
  into.level++;
  try {
    return readOne(src, i, process, into);
  } finally {
    into.level--;
  }
}

function readOne(src: string, i: number, process: boolean, into: Reading): number | null {
  const c = src[i];
  if (c === "`") {
    let end = i + 1;
    while (end < src.length && src[end] !== "`") end += src[end] === "\\" ? 2 : 1;
    readCommands(src.slice(i + 1, end).replace(/\\([\\`$])/g, "$1"), 0, false, into);
    return end + 1;
  }
  if (src[i + 1] !== "(" || !(c === "$" || (process && (c === "<" || c === ">")))) return null;
  return arithmeticEnd(src, i) ?? readCommands(src, i + 2, true, into);
}

/** The index after a `$((…))` that starts at `i`; null for a `$(` that runs commands. */
function arithmeticEnd(src: string, i: number): number | null {
  if (!src.startsWith("$((", i)) return null;
  let depth = 0;
  for (let at = i + 1; at < src.length; at++) {
    if (src[at] === "(") depth++;
    if (src[at] === ")" && --depth === 0) return src[at - 1] === ")" ? at + 1 : null;
  }
  return null;
}
