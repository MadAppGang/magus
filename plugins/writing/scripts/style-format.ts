/**
 * The strict parser for style files. It touches no file and no network, so any program can use it.
 *
 * A style file is text by somebody else until its reader accepted it. Every reason this parser
 * gives is therefore fixed wording plus a line number: it never repeats what the file says.
 */

/** Kinds of writing that have a style of their own. `general` covers everyday text without one. */
export const TASKS = [
  "landing-page",
  "readme",
  "email",
  "linkedin-post",
  "blog-post",
  "pr-review",
  "docs",
  "comment",
  "general",
] as const;

export type Task = (typeof TASKS)[number];

export const MAX_STYLE_CHARACTERS = 12_000;
export const MAX_VOICE_CHARACTERS = 600;
export const MAX_SAMPLES = 10;

const KEYS = ["name", "task", "title", "based_on"] as const;
type Key = (typeof KEYS)[number];

const HEADINGS = ["Voice", "Rules", "Never", "Samples"] as const;
type Heading = (typeof HEADINGS)[number];

export interface Style {
  name: string;
  task: Task;
  title: string;
  basedOn: string;
  /** Everything after the header, without blank lines at either end. */
  body: string;
}

export type ParseResult = { ok: true; style: Style } | { ok: false; line: number; reason: string };

export function isTask(value: string): value is Task {
  return (TASKS as readonly string[]).includes(value);
}

export function isStyleName(value: string): boolean {
  return /^[a-z][a-z0-9-]{0,39}$/.test(value);
}

/** A style fits its own task, and every task if its own is `general`. */
export function fits(style: Style, task: Task): boolean {
  return style.task === task || style.task === "general";
}

class Malformed extends Error {
  constructor(
    readonly line: number,
    readonly reason: string,
  ) {
    super(reason);
  }
}

// Standard emoji may contain joiners and variation selectors; anywhere else those are hidden text.
const EMOJI = new RegExp("\\p{RGI_Emoji}", "gv");
const HIDDEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\u{FFFD}]|[^\P{Cc}\t]/u;

function checkCharacters(lines: string[]): void {
  for (const [index, line] of lines.entries()) {
    const hidden = HIDDEN.exec(line.replace(EMOJI, ""))?.[0];
    if (hidden !== undefined) {
      const code = (hidden.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
      throw new Malformed(index + 1, `a hidden or invalid character, U+${code}`);
    }
    if (/<!--|-->/.test(line)) throw new Malformed(index + 1, "a markup comment is not allowed");
  }
}

/** A line end counts as one character, LF or CRLF, so the same text always gets the same answer. */
function checkLength(lines: string[]): void {
  if (lines.join("\n").length <= MAX_STYLE_CHARACTERS) return;
  let count = 0;
  const index = lines.findIndex((text) => (count += text.length + 1) > MAX_STYLE_CHARACTERS);
  throw new Malformed(index + 1, `the file is longer than ${MAX_STYLE_CHARACTERS} characters`);
}

/** Reads the header. Returns its values and the index of the first line after it. */
function parseHeader(lines: string[], fileName: string | undefined): { values: Record<Key, string>; next: number } {
  if (lines[0] !== "---") throw new Malformed(1, "the file must start with a line of three dashes");
  const found = new Map<Key, string>();
  let index = 1;
  for (; ; index++) {
    const line = lines[index];
    if (line === undefined) throw new Malformed(lines.length, "the header has no closing line of three dashes");
    if (line === "---") break;
    const number = index + 1;
    const match = /^([a-z_]+): (\S.*)$/.exec(line);
    const key = KEYS.find((known) => known === match?.[1]);
    const value = match?.[2]?.trimEnd();
    if (key === undefined || value === undefined) {
      throw new Malformed(number, `the header takes only "key: value" lines with the keys ${KEYS.join(", ")}`);
    }
    if (found.has(key)) throw new Malformed(number, `the key ${key} is there twice`);
    if (key === "name" && !isStyleName(value)) {
      throw new Malformed(number, "a name takes 1 to 40 small letters, digits and dashes, and starts with a letter");
    }
    if (key === "name" && fileName !== undefined && value !== fileName) {
      throw new Malformed(number, "the name differs from the file name");
    }
    if (key === "task" && !isTask(value)) throw new Malformed(number, `the task must be one of ${TASKS.join(", ")}`);
    found.set(key, value);
  }
  for (const key of KEYS) {
    if (!found.has(key)) throw new Malformed(index + 1, `the header has no ${key}`);
  }
  return { values: Object.fromEntries(found) as Record<Key, string>, next: index + 1 };
}

type NumberedLine = { number: number; text: string };

function checkVoice(lines: NumberedLine[]): void {
  let previous: number | undefined;
  let length = 0;
  for (const { number, text } of lines) {
    if (previous !== undefined && number !== previous + 1) throw new Malformed(number, "Voice takes one paragraph");
    // Lines that open with a mark could imitate another part of the output, so they are refused.
    if (!/^[\p{L}\p{N}"'“‘(]/u.test(text)) throw new Malformed(number, "a line in Voice must start with a word");
    length += text.length + (previous === undefined ? 0 : 1);
    if (length > MAX_VOICE_CHARACTERS) {
      throw new Malformed(number, `Voice is longer than ${MAX_VOICE_CHARACTERS} characters`);
    }
    previous = number;
  }
}

function checkRules(lines: NumberedLine[]): void {
  for (const { number, text } of lines) {
    if (!/^- \S/.test(text)) throw new Malformed(number, 'each line in Rules must start with "- "');
  }
}

function checkNever(lines: NumberedLine[]): void {
  for (const { number, text } of lines) {
    if (!/^- "[^"]+" - \S/.test(text)) {
      throw new Malformed(number, 'each line in Never must look like: - "phrase or pattern" - why');
    }
  }
}

function checkSamples(lines: NumberedLine[]): void {
  let samples = 0;
  let empty: number | undefined;
  for (const { number, text } of lines) {
    if (/^### (good|bad) - \S/.test(text)) {
      if (empty !== undefined) throw new Malformed(empty, "this sample has no text");
      samples++;
      if (samples > MAX_SAMPLES) throw new Malformed(number, `there are more than ${MAX_SAMPLES} samples`);
      empty = number;
    } else if (/^>( |$)/.test(text)) {
      if (samples === 0) throw new Malformed(number, 'a sample needs a line like "### good - why" first');
      if (/^> *\S/.test(text)) empty = undefined;
    } else {
      throw new Malformed(number, 'Samples takes only "### good - why" or "### bad - why" lines and lines that start with "> "');
    }
  }
  if (empty !== undefined) throw new Malformed(empty, "this sample has no text");
}

const CHECKS: Record<Heading, (lines: NumberedLine[]) => void> = {
  Voice: checkVoice,
  Rules: checkRules,
  Never: checkNever,
  Samples: checkSamples,
};

function checkBody(lines: string[], start: number): void {
  let current: { heading: Heading; number: number; lines: NumberedLine[] } | undefined;
  const close = (): void => {
    if (current === undefined) return;
    if (current.lines.length === 0) throw new Malformed(current.number, "this section is empty");
    CHECKS[current.heading](current.lines);
  };
  for (let index = start; index < lines.length; index++) {
    const text = lines[index] ?? "";
    const number = index + 1;
    if (text.trim() === "") continue;
    if (/^##? /.test(text)) {
      close();
      const heading = HEADINGS.find((known) => text === `## ${known}`);
      if (heading === undefined) throw new Malformed(number, `the only headings are ${HEADINGS.map((h) => `## ${h}`).join(", ")}`);
      if (current !== undefined && HEADINGS.indexOf(heading) <= HEADINGS.indexOf(current.heading)) {
        throw new Malformed(number, `headings come once each, in the order ${HEADINGS.join(", ")}`);
      }
      current = { heading, number, lines: [] };
    } else if (current === undefined) {
      throw new Malformed(number, "text before the first heading");
    } else {
      current.lines.push({ number, text });
    }
  }
  if (current === undefined) throw new Malformed(lines.length, "there is no section after the header");
  close();
}

/** Reads one style file. `fileName` is the file's name without its extension, when there is a file. */
export function parseStyle(source: string, fileName?: string): ParseResult {
  const lines = source.split(/\r?\n/);
  try {
    checkLength(lines);
    checkCharacters(lines);
    const { values, next } = parseHeader(lines, fileName);
    checkBody(lines, next);
    return {
      ok: true,
      style: {
        name: values.name,
        task: values.task as Task,
        title: values.title,
        basedOn: values.based_on,
        body: lines.slice(next).join("\n").trim(),
      },
    };
  } catch (error) {
    if (error instanceof Malformed) return { ok: false, line: error.line, reason: error.reason };
    throw error;
  }
}
