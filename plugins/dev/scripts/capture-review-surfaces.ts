#!/usr/bin/env bun
/**
 * The single place the dev plugin computes "what should be reviewed".
 *
 * Three sites used to each invent their own range, and all three were wrong in
 * different ways. That divergence is the root cause, so the logic lives here and
 * the markdown files call it rather than restating it.
 *
 * WHY SEPARATE SURFACES: `git diff <commit>` compares the baseline tree to the
 * working-tree ENDPOINT. It does not concatenate baseline→index and
 * index→worktree, so a change that is staged and then reverted in the worktree
 * vanishes from it entirely. Three successive designs shipped a false-empty
 * capture for that reason. Never collapse these back into one range.
 *
 * READ-ONLY BY CONSTRUCTION: nothing here writes to the index. `git add -N` would
 * expose untracked files more cheaply, but it leaves intent-to-add entries that
 * make a later `git stash` fail outright and change what `git commit -a` commits.
 *
 * Usage:
 *   capture-review-surfaces.ts --repo <abs-path> --baseline <sha>   # session mode
 *   capture-review-surfaces.ts --repo <abs-path> [--base <ref>]     # branch mode
 *   ...add --stat for a summary instead of full patches.
 *   ...add --name-only for one path per line across every surface, deduplicated,
 *      with no headers — the machine-readable form a commit step can stage from.
 *   ...add --exclude-from <file> to drop paths from EVERY surface, in every mode.
 *      The file holds one root-relative path per line, exactly as --name-only
 *      prints them (newline-separated, blank lines ignored, no quoting). A path
 *      naming a directory drops everything beneath it. This is how a commit step
 *      subtracts the paths that were already dirty before its session started,
 *      so a commit baseline stops meaning "everything that differs from HEAD".
 *   ...add --path <dir> to keep only what lies in that directory, in EVERY surface
 *      and every mode, untracked files included. Repeat it for several directories.
 *      The value is root-relative. --exclude-from still applies inside it.
 *   ...add --unchanged-since <file> to leave out, in EVERY surface and every mode,
 *      each path whose content is still what the snapshot in <file> recorded and
 *      that no commit since the baseline touched. Each one is named on stderr. A
 *      path edited again since then is captured whole, its earlier edits included.
 *
 *   capture-review-surfaces.ts --repo <abs-path> --snapshot <file>   # snapshot mode
 *      Writes to <file> the state of every path that differs from HEAD, untracked
 *      ones included, and prints nothing on stdout. Take it before the first edit.
 *      The snapshot file itself never counts as a change.
 *
 * --baseline also takes the empty tree (`git hash-object -t tree /dev/null`), which
 * makes everything the repository holds part of the capture.
 *
 * NO SIZE LIMIT: each surface goes from git to a temporary file and from there to
 * stdout in chunks, so a capture is never bounded by a buffer in this process.
 *
 * Exit 0 with empty stdout means "nothing to review" — which callers MUST treat
 * as a reason to emit no verdict, not as a clean review.
 * Exit 2 means an argument was unusable: a value-taking flag (--repo, --baseline,
 * --base, --exclude-from, --path, --snapshot, --unchanged-since) given with no value
 * or an empty one, an --exclude-from file that does not exist, a snapshot that cannot
 * be written, read or understood, a --path outside the repository, or a --base that
 * does not resolve, or a flag this script does not have. An empty
 * `--baseline ""` used to parse as a bare flag and silently select branch mode;
 * the header's "not guessing" promise covers arguments too, so it is fatal.
 * Exit 3 means git itself failed; that is not the same as an empty capture.
 */
import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, posix, relative, resolve } from "node:path";

interface Surface {
  label: string;
  /** Temporary file holding what git printed for this surface. */
  file: string;
}

/** Stdout is written in pieces of this size. */
const CHUNK_BYTES = 1024 * 1024;

/** Above this many untracked files the capture says on stderr that it is slow: each
 *  patch is one `git` process, and so many usually mean an unignored build directory. */
const MANY_UNTRACKED = 200;

/** Paths handed to one `git hash-object` call. */
const HASH_BATCH = 500;

/** Flags that take a value. Present with none, or with an empty string, is an
 *  argument error — not a signal to fall back to a different mode. */
const VALUE_FLAGS = [
  "repo",
  "baseline",
  "base",
  "exclude-from",
  "snapshot",
  "unchanged-since",
] as const;

const KNOWN_FLAGS = new Set<string>([...VALUE_FLAGS, "path", "stat", "name-only"]);

interface Args {
  flags: Record<string, string | boolean>;
  /** Every --path in order; "" stands for one given without a value. */
  paths: string[];
}

function parseArgs(argv: string[]): Args {
  const out: Record<string, string | boolean> = {};
  const paths: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === undefined || !a.startsWith("--")) continue;
    const key = a.slice(2);
    // An unknown flag is a mistyped one, and dropping it could widen the capture.
    if (!KNOWN_FLAGS.has(key)) fatal(`unknown flag '${a}'. Not guessing.`);
    const next = argv[i + 1];
    // `!== undefined`, not truthiness: an empty string is a value that was
    // GIVEN, and main() must see it to reject it. Truthiness turned `--baseline ""`
    // into `--baseline` (true), which then read as "no baseline" → branch mode.
    const value = next !== undefined && !next.startsWith("--") ? next : undefined;
    if (value !== undefined) i++;
    if (key === "path") paths.push(value ?? "");
    else out[key] = value ?? true;
  }
  return { flags: out, paths };
}

function fatal(msg: string): never {
  console.error(`FATAL: ${msg}`);
  process.exit(2);
}

/** Run git in `repo`. Never inherits cwd — a linked worktree must be addressed
 *  explicitly, because callers cannot rely on shell state surviving between
 *  tool calls. `allowFail` covers commands whose non-zero exit is meaningful
 *  (`diff --no-index` exits 1 when it finds differences). */
function git(repo: string, args: string[], allowFail = false, input?: string): string {
  const r = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    input,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.error) {
    console.error(`git ${args.join(" ")}: ${r.error.message}`);
    process.exit(3);
  }
  if (r.status !== 0 && !allowFail) {
    console.error(`git ${args.join(" ")} exited ${r.status}: ${r.stderr?.trim()}`);
    process.exit(3);
  }
  return r.stdout ?? "";
}

let scratchDir: string | undefined;

/** Directory for this run's surface files, removed when the process exits. */
function scratch(): string {
  if (scratchDir === undefined) {
    const dir = mkdtempSync(join(tmpdir(), "review-capture-"));
    process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
    scratchDir = dir;
  }
  return scratchDir;
}

/** Like `git`, with stdout appended to `file` instead of held in memory. */
function gitToFile(repo: string, args: string[], file: string, allowFail = false): void {
  const fd = openSync(file, "a");
  try {
    const r = spawnSync("git", ["-C", repo, ...args], {
      encoding: "utf8",
      stdio: ["ignore", fd, "pipe"],
    });
    if (r.error) {
      console.error(`git ${args.join(" ")}: ${r.error.message}`);
      process.exit(3);
    }
    if (r.status !== 0 && !allowFail) {
      console.error(`git ${args.join(" ")} exited ${r.status}: ${r.stderr?.trim()}`);
      process.exit(3);
    }
  } finally {
    closeSync(fd);
  }
}

function writeOut(chunk: string | Uint8Array): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.write(chunk, (err) => (err ? reject(err) : resolve()));
  });
}

/** Copy `file` to stdout piece by piece, ending with a newline. */
async function copyOut(file: string): Promise<void> {
  const fd = openSync(file, "r");
  try {
    let last = 0;
    for (;;) {
      const buf = new Uint8Array(CHUNK_BYTES);
      const n = readSync(fd, buf, 0, CHUNK_BYTES, null);
      if (n === 0) break;
      last = buf[n - 1] ?? 0;
      await writeOut(buf.subarray(0, n));
    }
    if (last !== 0x0a) await writeOut("\n");
  } finally {
    closeSync(fd);
  }
}

/** Best-effort merge base against the repo's default branch.
 *  Returns null rather than falling back to HEAD~1 — that fallback silently
 *  reviews one commit of a many-commit branch and reports it as the whole
 *  change, which is the original bug. */
function resolveBase(repo: string, explicit?: string): string | null {
  if (explicit) {
    const r = spawnSync("git", ["-C", repo, "merge-base", "HEAD", explicit], {
      encoding: "utf8",
    });
    if (r.status !== 0) {
      // An explicitly requested base is an instruction, not a preference.
      fatal(`base '${explicit}' does not resolve. Not guessing.`);
    }
    return r.stdout.trim();
  }
  for (const cand of [
    "origin/HEAD",
    "origin/main",
    "origin/master",
    "origin/develop",
    "main",
    "master",
  ]) {
    const r = spawnSync("git", ["-C", repo, "merge-base", "HEAD", cand], {
      encoding: "utf8",
    });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  return null;
}

/** The `--path`, `--exclude-from` and `--unchanged-since` lists, applied two ways so every surface agrees:
 *  - `pathspec`: appended after `--` to each `git diff`, as `:(literal)` and
 *    `:(exclude,literal)` magic. `literal` keeps `?`/`*`/`[` in a filename from becoming a glob;
 *    exclude-only pathspecs mean "everything except", and a directory entry
 *    excludes its contents — git's own semantics, so nothing is re-derived here.
 *    `git diff` has no --pathspec-from-file, so the list rides on argv; a
 *    session's dirty set is far below ARG_MAX, and a bigger one fails loudly at
 *    spawn (exit 3) rather than being silently truncated.
 *  - `keep(p)`: the same rule for the untracked listing, which comes from
 *    `ls-files` rather than a diff and so cannot take the pathspec. */
interface PathFilter {
  pathspec: string[];
  keep: (p: string) => boolean;
}

/** A root-relative --path value without `./` and trailing slashes. "" is the root. */
function normalizePath(p: string): string {
  const n = posix.normalize(p).replace(/\/+$/, "");
  if (isAbsolute(p) || n === ".." || n.startsWith("../")) {
    fatal(`--path '${p}' is not a path inside the repository. Not guessing.`);
  }
  return n === "." ? "" : n;
}

/** Whether `p` is `dir` or lies beneath it. */
const isWithin = (p: string, dir: string) => dir === "" || p === dir || p.startsWith(`${dir}/`);

function loadPathFilter(excludeFrom: string | undefined, paths: string[]): PathFilter {
  if (excludeFrom !== undefined && !existsSync(excludeFrom)) {
    fatal(`--exclude-from '${excludeFrom}' does not exist. Not guessing.`);
  }
  const entries =
    excludeFrom === undefined
      ? []
      : readFileSync(excludeFrom, "utf8")
          .split("\n")
          .map((l) => l.replace(/\r$/, ""))
          .filter((l) => l !== "");
  const excluded = [...new Set(entries.map((e) => e.replace(/\/+$/, "")))];
  const only = [...new Set(paths.map(normalizePath))];
  const specs = [
    ...only.map((d) => `:(literal)${d || "."}`),
    ...entries.map((e) => `:(exclude,literal)${e}`),
  ];
  return {
    pathspec: specs.length ? ["--", ...specs] : [],
    keep: (p) =>
      (only.length === 0 || only.some((d) => isWithin(p, d))) &&
      !excluded.some((d) => d !== "" && isWithin(p, d)),
  };
}

/** What one path held: its index entry and its file, each as "<mode> <object id>".
 *  "" means there is none. Ids come from `git hash-object`, with the filters git
 *  applies to the path, so the two compare with each other. */
interface PathState {
  index: string;
  file: string;
}

interface Snapshot {
  version: 1;
  paths: Record<string, PathState>;
}

const splitNul = (s: string) => s.split("\0").filter(Boolean);

/** Whether `ref` names a commit. HEAD of a new repository and a bare tree do not. */
function isCommit(repo: string, ref: string): boolean {
  const r = spawnSync("git", ["-C", repo, "rev-parse", "-q", "--verify", `${ref}^{commit}`]);
  return r.status === 0;
}

/** Every path that differs from HEAD in the index or on disk, untracked ones included. */
function changedPaths(repo: string): string[] {
  const unstaged = splitNul(git(repo, ["diff", "--name-only", "--no-renames", "-z"]));
  return [...new Set([...stagedPaths(repo), ...unstaged, ...untrackedPaths(repo)])];
}

/** The current state of each path. */
function pathStates(repo: string, paths: string[]): Map<string, PathState> {
  const states = new Map(paths.map((p): [string, PathState] => [p, { index: "", file: "" }]));
  for (const entry of splitNul(git(repo, ["ls-files", "-s", "-z"]))) {
    const tab = entry.indexOf("\t");
    const state = states.get(entry.slice(tab + 1));
    const [mode, id, stage] = entry.slice(0, tab).split(" ");
    // A path in conflict has several entries; together they are its state.
    if (state) state.index += `${state.index && " "}${mode} ${id}${stage === "0" ? "" : `@${stage}`}`;
  }
  const regular: string[] = [];
  for (const [p, state] of states) {
    const full = join(repo, p);
    const st = lstatSync(full, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isFile()) {
      state.file = st.mode & 0o100 ? "100755" : "100644";
      regular.push(p);
    } else if (st.isSymbolicLink()) {
      state.file = `120000 ${git(repo, ["hash-object", "--stdin"], false, readlinkSync(full)).trim()}`;
    } else if (st.isDirectory()) {
      // A submodule or a repository inside this one: git records its commit only.
      const r = spawnSync("git", ["-C", full, "rev-parse", "HEAD"], { encoding: "utf8" });
      state.file = `160000 ${(r.stdout ?? "").trim()}`;
    } else {
      state.file = "other";
    }
  }
  for (let i = 0; i < regular.length; i += HASH_BATCH) {
    const batch = regular.slice(i, i + HASH_BATCH);
    const ids = git(repo, ["hash-object", "--", ...batch]).trim().split("\n");
    batch.forEach((p, n) => {
      const state = states.get(p);
      if (state) state.file += ` ${ids[n]}`;
    });
  }
  return states;
}

/** `file` as a root-relative path, or undefined when it lies outside `repo`. */
function insideRepo(repo: string, file: string): string | undefined {
  const real = existsSync(file) ? realpathSync(file) : resolve(file);
  const rel = relative(realpathSync(repo), real);
  return rel.startsWith("..") || isAbsolute(rel) ? undefined : rel;
}

function writeSnapshot(repo: string, file: string): void {
  const own = insideRepo(repo, file);
  const paths = changedPaths(repo).filter((p) => p !== own);
  const snapshot: Snapshot = { version: 1, paths: Object.fromEntries(pathStates(repo, paths)) };
  try {
    writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
  } catch (e) {
    fatal(`--snapshot '${file}' cannot be written: ${(e as Error).message}`);
  }
}

function readSnapshot(file: string): Map<string, PathState> {
  let data: Partial<Snapshot> | null = null;
  try {
    data = JSON.parse(readFileSync(file, "utf8")) as Partial<Snapshot> | null;
  } catch (e) {
    fatal(`--unchanged-since '${file}' cannot be read: ${(e as Error).message}`);
  }
  const paths = data?.version === 1 ? data.paths : undefined;
  const valid =
    typeof paths === "object" &&
    paths !== null &&
    Object.values(paths).every((s) => typeof s?.index === "string" && typeof s.file === "string");
  if (!valid) fatal(`--unchanged-since '${file}' is not a snapshot this script wrote.`);
  return new Map(Object.entries(paths as Record<string, PathState>));
}

/** Paths any commit between `from` and HEAD touched, one undone later included. */
function committedPaths(repo: string, from: string): Set<string> {
  if (!isCommit(repo, "HEAD")) return new Set();
  const names = ["--name-only", "--no-renames", "-z"];
  const out = splitNul(git(repo, ["diff", ...names, from, "HEAD"]));
  if (isCommit(repo, from)) {
    out.push(...splitNul(git(repo, ["log", "--format=", "-m", ...names, `${from}..HEAD`])));
  }
  return new Set(out);
}

/** Paths whose index entry differs from HEAD. */
const stagedPaths = (repo: string) =>
  splitNul(git(repo, ["diff", "--cached", "--name-only", "--no-renames", "-z"]));

/** Paths that still hold what the snapshot recorded. The file must be the same. The
 *  index may have moved, as long as it holds nothing new: staging the recorded file, or
 *  unstaging it, changes no content. */
function unchangedPaths(repo: string, snapshot: Map<string, PathState>, from: string): Set<string> {
  const committed = committedPaths(repo, from);
  const candidates = changedPaths(repo).filter((p) => snapshot.has(p) && !committed.has(p));
  const now = pathStates(repo, candidates);
  const staged = new Set(stagedPaths(repo));
  return new Set(
    candidates.filter((p) => {
      const was = snapshot.get(p);
      const is = now.get(p);
      if (!was || !is || is.file !== was.file) return false;
      return is.index === was.index || is.index === was.file || !staged.has(p);
    }),
  );
}

/** Every untracked, non-ignored path, root-relative. */
function untrackedPaths(repo: string): string[] {
  return splitNul(git(repo, ["ls-files", "-z", "--others", "--exclude-standard"]));
}

/** One `/dev/null`→file patch per untracked, non-ignored path. `--no-index`
 *  touches no index entry, so this stays read-only. It exits 1 when it finds
 *  differences, which is the normal case here. */
function untrackedPatches(repo: string, paths: string[], stat: boolean, file: string): void {
  if (paths.length === 0) return;
  if (stat) return writeFileSync(file, paths.map((p) => `  new file: ${p}\n`).join(""));
  if (paths.length > MANY_UNTRACKED) {
    console.error(`NOTE: ${paths.length} untracked files; their patches take a while.`);
  }
  for (const p of paths) {
    gitToFile(repo, ["diff", "--binary", "--no-index", "--", "/dev/null", p], file, true);
  }
}

/** A commit id shortened to 12 characters; a tag or a branch name as it is. */
const refLabel = (ref: string) => (/^[0-9a-f]{40,64}$/.test(ref) ? ref.slice(0, 12) : ref);

/** Narrow `filter` by the paths unchanged since the snapshot in `file`, and name them. */
function leaveOutUnchanged(repo: string, filter: PathFilter, file: string, from: string): void {
  const keep = filter.keep;
  const unchanged = unchangedPaths(repo, readSnapshot(file), from);
  const own = insideRepo(repo, file);
  // An untracked path reaches a `git diff` only when its deletion is staged; the others stay
  // off the command line, which they could overflow.
  const staged = new Set(stagedPaths(repo));
  const untrackedOnly = new Set(untrackedPaths(repo).filter((p) => !staged.has(p)));
  filter.keep = (p) => p !== own && !unchanged.has(p) && keep(p);
  const specs = [...unchanged].filter((p) => !untrackedOnly.has(p)).map((p) => `:(exclude,literal)${p}`);
  if (specs.length > 0) {
    if (filter.pathspec.length === 0) filter.pathspec.push("--");
    filter.pathspec.push(...specs);
  }
  for (const p of [...unchanged].filter(keep).sort()) {
    console.error(`LEFT OUT, unchanged since the snapshot: ${p}`);
  }
}

async function main() {
  const { flags: args, paths } = parseArgs(process.argv.slice(2));
  for (const flag of VALUE_FLAGS) {
    if (flag in args && (args[flag] === true || args[flag] === "")) {
      fatal(`--${flag} requires a non-empty value. Not guessing.`);
    }
  }
  if (paths.includes("")) fatal("--path requires a non-empty value. Not guessing.");
  const repo = typeof args.repo === "string" ? args.repo : process.cwd();
  const baseline = typeof args.baseline === "string" ? args.baseline : undefined;
  const explicitBase = typeof args.base === "string" ? args.base : undefined;
  const excludeFrom =
    typeof args["exclude-from"] === "string" ? args["exclude-from"] : undefined;
  const stat = args.stat === true;
  const nameOnly = args["name-only"] === true;
  // `--no-renames` in name-only mode lists BOTH sides of a rename: a commit
  // step that stages only the destination leaves the source deletion unstaged.
  // NUL separation keeps unusual filenames intact (no core.quotePath escaping).
  const fmt = nameOnly
    ? ["--name-only", "--no-renames", "-z"]
    : stat
      ? ["--stat"]
      : ["--binary", "--unified=5"];
  if (typeof args.snapshot === "string") return writeSnapshot(repo, args.snapshot);

  const filter = loadPathFilter(excludeFrom, paths);
  // The commit the capture starts from. Without one, branch mode covers uncommitted work.
  const start = baseline ?? resolveBase(repo, explicitBase);
  const since = args["unchanged-since"];
  if (typeof since === "string") leaveOutUnchanged(repo, filter, since, start ?? "HEAD");
  const ps = filter.pathspec;

  const surfaces: Surface[] = [];
  const surfaceFile = () => join(scratch(), `surface-${surfaces.length}`);
  const addDiff = (label: string, range: string[]) => {
    const file = surfaceFile();
    gitToFile(repo, ["diff", ...fmt, ...range, ...ps], file);
    surfaces.push({ label, file });
  };

  if (baseline) {
    // SESSION MODE — everything that changed since this session started.
    addDiff(`committed-since-baseline + staged (baseline ${refLabel(baseline)})`, [
      "--cached",
      baseline,
    ]);
    addDiff("unstaged working tree", []);
  } else {
    // BRANCH MODE — what this branch adds, plus whatever is still uncommitted.
    const base = start;
    const head = git(repo, ["rev-parse", "HEAD"]).trim();
    if (base && base !== head) {
      const count = git(repo, ["rev-list", "--count", `${base}..HEAD`]).trim();
      addDiff(`branch commits vs base ${base.slice(0, 12)} (${count} commits)`, [base, "HEAD"]);
    } else {
      // Not an error, and not silence either: the caller must be told that the
      // committed half of the review is missing, so it cannot claim coverage.
      console.error(
        base
          ? "NOTE: base resolves to HEAD; no branch commits to review."
          : "WARNING: no base branch resolved. Committed branch work is NOT covered.",
      );
    }
    addDiff("staged", ["--cached"]);
    addDiff("unstaged", []);
  }

  const untracked = untrackedPaths(repo).filter(filter.keep);

  if (nameOnly) {
    // One path per line, every surface, deduplicated, nothing else. A path
    // touched in two surfaces (staged and then edited again) appears once.
    // Empty stdout still means "nothing to review".
    const seen = new Set<string>();
    for (const s of surfaces) {
      for (const p of readFileSync(s.file, "utf8").split("\0")) if (p) seen.add(p);
    }
    for (const p of untracked) seen.add(p);
    if (seen.size > 0) await writeOut([...seen].map((p) => `${p}\n`).join(""));
    return;
  }

  const untrackedFile = surfaceFile();
  untrackedPatches(repo, untracked, stat, untrackedFile);
  surfaces.push({ label: "untracked", file: untrackedFile });

  const present = surfaces.filter((s) => existsSync(s.file) && statSync(s.file).size > 0);
  // An empty capture prints nothing at all, so a caller cannot mistake a header
  // for content and emit a verdict over it.
  if (present.length === 0) return;

  for (const s of present) {
    await writeOut(`\n##### SURFACE: ${s.label} #####\n`);
    await copyOut(s.file);
  }
}

await main();
