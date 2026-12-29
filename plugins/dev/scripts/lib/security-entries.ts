// The security decisions of a branch: what was chosen about sign-in, permissions,
// secrets, exposed data or a trust boundary, and which of it the user has
// approved. Pure: the caller reads the file.
//
//   # Security decisions: <branch>
//
//   ## S1: <decision>
//   Where: <file or contract>
//   Choice: <what>
//   Risk: <what it exposes>
//   Alternative: <what>
//   Status: draft
//
// With nothing to decide, the line "No security decisions" stands under the
// title instead, so that "nothing to approve" and "nobody looked" are told apart.
// Nothing else may stand before the first entry: an entry whose heading is not
// understood would otherwise be passed over.
// A field may go on over several lines.
//
// The status is "draft" or "approved <digest>". The digest is over the entry's
// text without its Status line, so an approval holds only for the words that were
// approved.

import { createHash } from "node:crypto";

export type SecurityEntry = {
  /** S1, S2, … */
  id: string;
  title: string;
  /** The entry without its Status line, as the digest reads it. */
  text: string;
  /** The digest of the text as it is now. */
  digest: string;
  /** changed: it was approved, and its text is not the approved one any more. */
  state: "approved" | "changed" | "draft";
};

/** none: the file says that there is nothing to decide. */
export type SecurityFile = { ok: true; none: boolean; entries: SecurityEntry[] } | { ok: false; error: string };

const NONE_LINE = "No security decisions";
const TITLE_RE = /^# Security decisions(:.*)?$/;
const HEADING_RE = /^## (S\d+): *(\S.*)$/;
const FIELDS = ["Where", "Choice", "Risk", "Alternative", "Status"] as const;
const APPROVED_RE = /^approved ([0-9a-f]{12})$/;

/** The first 12 hex characters of the sha256 of `text`. */
function digestOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

/** The values the lines "<name>: <value>" give. */
function valuesOf(lines: readonly string[], name: string): string[] {
  return lines.filter((line) => line.startsWith(`${name}:`)).map((line) => line.slice(name.length + 1).trim());
}

/** One entry from its lines, each trimmed at its end, the heading first; a string says what is wrong with it. */
function entryOf(lines: readonly string[]): SecurityEntry | string {
  const heading = HEADING_RE.exec(lines[0] ?? "");
  const id = heading?.[1];
  const title = heading?.[2];
  if (id === undefined || title === undefined) return `${JSON.stringify(lines[0] ?? "")} is not "## S<number>: <decision>"`;
  for (const field of FIELDS) {
    const values = valuesOf(lines, field);
    if (values.length > 1) return `${id} has more than one ${field} line`;
    if (values.length === 0 || values[0] === "") return `${id} has no ${field}`;
  }
  const text = lines.filter((line) => !line.startsWith("Status:")).join("\n").trimEnd();
  const digest = digestOf(text);
  const status = valuesOf(lines, "Status")[0] ?? "";
  if (status === "draft") return { id, title, text, digest, state: "draft" };
  const approved = APPROVED_RE.exec(status)?.[1];
  if (approved === undefined) return `the Status of ${id} is ${JSON.stringify(status)}, neither "draft" nor "approved <digest>"`;
  return { id, title, text, digest, state: approved === digest ? "approved" : "changed" };
}

/** Why the lines before the first entry are not a title, empty lines and the "No security decisions" line, each at most once; null when they are. */
function headProblem(head: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const [i, line] of head.entries()) {
    if (line === "") continue;
    const kind = line === NONE_LINE ? `"${NONE_LINE}"` : TITLE_RE.test(line) ? "the title" : null;
    if (kind === null) return `line ${i + 1} is neither the title, an entry nor "${NONE_LINE}": ${JSON.stringify(line)}`;
    if (seen.has(kind)) return `line ${i + 1} repeats ${kind}`;
    seen.add(kind);
  }
  return null;
}

/**
 * Reads the file's text. Not ok, with the reason, for a text with neither an entry
 * nor the "No security decisions" line or with both, any other text before the
 * first entry, a repeated id, an entry that lacks a field
 * or has one twice, and a status that is neither form.
 */
export function parseSecurity(text: string): SecurityFile {
  const lines = text.split("\n").map((line) => line.trimEnd());
  const starts = lines.flatMap((line, i) => (line.startsWith("## ") ? [i] : []));
  const problem = headProblem(lines.slice(0, starts[0]));
  if (problem !== null) return { ok: false, error: problem };
  const none = lines.indexOf(NONE_LINE);
  if (starts.length === 0) {
    return none !== -1 ? { ok: true, none: true, entries: [] } : { ok: false, error: `there is neither an entry nor the line "${NONE_LINE}"` };
  }
  if (none !== -1) return { ok: false, error: `line ${none + 1} says "${NONE_LINE}", and there is an entry` };
  const entries: SecurityEntry[] = [];
  for (const [n, from] of starts.entries()) {
    const entry = entryOf(lines.slice(from, starts[n + 1]));
    if (typeof entry === "string") return { ok: false, error: entry };
    if (entries.some((e) => e.id === entry.id)) return { ok: false, error: `${entry.id} is there twice` };
    entries.push(entry);
  }
  return { ok: true, none: false, entries };
}
