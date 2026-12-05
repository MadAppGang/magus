/**
 * exclude.ts — keeps the files setup creates in a main checkout out of its `git status`.
 *
 * Run from a linked worktree, setup writes into the main checkout: its untracked
 * `.claude/settings.local.json`, and the engine's index directory. Nothing guarantees git
 * ignores either there. A repository's `.gitignore` may name neither, Claude Code puts
 * `settings.local.json` in a global excludes file only when it creates the file itself, and
 * an index directory carrying its own `.gitignore` can still show: codegraph's ends in
 * `!.gitignore`, which keeps that file, and so the directory, visible.
 *
 * So for each path git does not already ignore, one anchored line goes into the
 * repository's own `info/exclude`. That file is untracked and per repository; it lives in
 * the COMMON git directory, which every worktree of the repository reads, so the one line
 * covers the main checkout and all its worktrees. No tracked file is touched. Each path
 * segment is glob-escaped, so a directory named `[app]` matches itself and nothing else. A
 * path holding a line break cannot be one exclude line, so it gets none and a note.
 *
 * The file is someone's rules, so its existing bytes are never rewritten: the missing lines
 * are appended in one O_APPEND write, after a newline when the last line lacks one. Whether
 * a line is present is decided on raw byte lines, so a file in any encoding is matched
 * without being decoded. One that exists but cannot be read, or is not a regular file, is
 * left alone. Appending needs no lock: two runs at once can each append the same line, a
 * harmless duplicate, but neither can drop a line the other wrote.
 *
 * Writing a line is not proof: a `.gitignore` negation outranks `info/exclude`. So git is
 * asked again afterwards, and only the paths it now ignores are reported as kept out.
 *
 * Never throws: setup's write already succeeded, and a failure here costs only a dirty
 * `git status`, so it comes back as a note for the caller's `details`.
 */

import { isAbsolute, join, resolve } from "node:path";

import type { SetupIo } from "./io";
import type { Outcome } from "./report";

const GIT_TIMEOUT_MS = 15_000;

export interface ExcludeResult {
  /** The lines appended that git now honours, e.g. `/.codegraph/`; empty when none. */
  added: string[];
  /** The exclude file, when lines were added. */
  file?: string;
  /** What is still visible and why, when something should have been kept out and was not. */
  note?: string;
}

interface Wanted {
  rel: string;
  line: string;
}

/**
 * Appends `/<path>` (with a trailing `/` for a directory) to `<common git dir>/info/exclude`
 * for every repo-relative `paths` entry git does not ignore in `mainRoot`.
 */
export async function excludeFromMain(io: SetupIo, mainRoot: string, paths: readonly string[]): Promise<ExcludeResult> {
  try {
    const wanted: Wanted[] = [];
    const unknown: string[] = [];
    const broken: string[] = [];
    for (const raw of paths) {
      const rel = raw.replace(/^\/+|\/+$/g, "");
      if (rel === "") continue;
      if (/[\r\n]/.test(rel)) {
        broken.push(JSON.stringify(rel));
        continue;
      }
      const asked = await ignored(io, mainRoot, rel);
      if (asked === "yes") continue;
      if (asked === "unknown") {
        unknown.push(rel);
        continue;
      }
      wanted.push({ rel, line: patternFor(rel, io.lstatKind(join(mainRoot, rel)) === "directory") });
    }
    const early = withNote(
      { added: [] },
      broken.length === 0
        ? undefined
        : `${broken.join(", ")} ${broken.length === 1 ? "holds" : "hold"} a line break, which no exclude line can match; ${showOrShows(broken)} in git status in ${mainRoot}.`,
      unknown.length === 0
        ? undefined
        : `Git could not say whether it ignores ${unknown.join(", ")} in ${mainRoot}; ${showOrShows(unknown)} in its git status.`,
    ).note;
    if (wanted.length === 0) return withNote({ added: [] }, early);

    const rels = wanted.map((w) => w.rel).join(", ");
    const common = await io.run(["git", "-C", mainRoot, "rev-parse", "--git-common-dir"], {
      timeoutMs: GIT_TIMEOUT_MS,
    });
    const dir = common.exitCode === 0 ? common.stdout.trim() : "";
    if (dir === "") {
      return withNote({ added: [] }, `Could not find the git directory of ${mainRoot}; ${rels} may show in its git status.`, early);
    }
    const infoDir = join(isAbsolute(dir) ? dir : resolve(mainRoot, dir), "info");
    const file = join(infoDir, "exclude");

    io.mkdirp(infoDir);
    const written = appendLines(io, file, wanted.map((w) => w.line));
    if ("note" in written) return withNote({ added: [] }, `${written.note}, so ${rels} may show in git status.`, early);

    // Ask again: a rule that outranks the exclude file may have won.
    const visible: string[] = [];
    const added: string[] = [];
    for (const w of wanted) {
      if ((await ignored(io, mainRoot, w.rel)) === "yes") {
        if (written.appended.includes(w.line)) added.push(w.line);
      } else {
        visible.push(w.rel);
      }
    }
    const visibleNote =
      visible.length === 0
        ? undefined
        : `${visible.join(", ")} ${visible.length === 1 ? "still shows" : "still show"} in git status in ${mainRoot}: a rule in the repository overrides ${file}.`;
    return withNote({ added, ...(added.length > 0 ? { file } : {}) }, visibleNote, early);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { added: [], note: `Could not update git's exclude file for ${mainRoot} (${reason}); setup's files may show in its git status.` };
  }
}

/** `git check-ignore` for one repo-relative path: exit 0 ignored, 1 not, anything else unknown. */
async function ignored(io: SetupIo, mainRoot: string, rel: string): Promise<"yes" | "no" | "unknown"> {
  // No trailing slash on the question: git then stats the path itself, and a directory's
  // own ignore file is not mistaken for an ignore of the directory.
  const asked = await io.run(["git", "-C", mainRoot, "check-ignore", "-q", "--", rel], {
    timeoutMs: GIT_TIMEOUT_MS,
  });
  return asked.exitCode === 0 ? "yes" : asked.exitCode === 1 ? "no" : "unknown";
}

/** The anchored exclude line for `rel`, with gitignore's glob characters escaped. */
function patternFor(rel: string, isDir: boolean): string {
  const escaped = rel.replace(/[\\*?[\]]/g, "\\$&").replace(/ +$/, (spaces) => "\\ ".repeat(spaces.length));
  return `/${escaped}${isDir ? "/" : ""}`;
}

/** Appends the `lines` not already in `file`; refuses a file it cannot read whole. */
function appendLines(io: SetupIo, file: string, lines: readonly string[]): { appended: string[] } | { note: string } {
  const kind = io.lstatKind(file);
  if (kind !== "missing" && kind !== "file") return { note: `${file} is not a regular file; left it alone` };
  const existing = kind === "missing" ? new Uint8Array() : io.readBytes(file);
  if (existing === undefined) return { note: `Could not read ${file}; left it alone` };

  const present = byteLines(existing);
  const appended = lines.filter((line, i) => lines.indexOf(line) === i && !present.has(byteKey(Buffer.from(line, "utf8"))));
  if (appended.length === 0) return { appended };

  const glue = existing.length === 0 || existing[existing.length - 1] === 0x0a ? "" : "\n";
  io.appendFile(file, `${glue}${appended.join("\n")}\n`);
  return { appended };
}

/** The lines of `bytes` split on LF, a trailing CR dropped, each as an exact byte key. */
function byteLines(bytes: Uint8Array): Set<string> {
  const lines = new Set<string>();
  let start = 0;
  for (let i = 0; i <= bytes.length; i++) {
    if (i < bytes.length && bytes[i] !== 0x0a) continue;
    const end = i > start && bytes[i - 1] === 0x0d ? i - 1 : i;
    lines.add(byteKey(bytes.subarray(start, end)));
    start = i + 1;
  }
  return lines;
}

/** One char per byte (latin1), so two keys are equal exactly when the bytes are. */
function byteKey(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
}

function showOrShows(paths: readonly string[]): string {
  return paths.length === 1 ? "it may show" : "they may show";
}

function withNote(result: ExcludeResult, ...notes: (string | undefined)[]): ExcludeResult {
  const text = notes.filter((n): n is string => n !== undefined).join(" ");
  return text === "" ? result : { ...result, note: text };
}

/** The `details` lines for a result: what was kept out, then what was not. */
export function excludeDetails(result: ExcludeResult): string[] {
  const lines: string[] = [];
  if (result.added.length > 0 && result.file !== undefined) {
    lines.push(`Kept out of git status through ${result.file}: ${result.added.join(", ")}`);
  }
  if (result.note !== undefined) lines.push(result.note);
  return lines;
}

/** `outcome` with `data.excluded` and the detail lines added, when the result has either. */
export function withExcluded(outcome: Outcome, result: ExcludeResult): Outcome {
  const details = excludeDetails(result);
  if (result.added.length === 0 && details.length === 0) return outcome;
  return {
    ...outcome,
    ...(result.added.length > 0 ? { data: { ...(outcome.data ?? {}), excluded: result.added } } : {}),
    ...(details.length === 0 ? {} : { details: [...(outcome.details ?? []), ...details] }),
  };
}
