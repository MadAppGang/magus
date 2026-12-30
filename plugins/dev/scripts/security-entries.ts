#!/usr/bin/env bun
/**
 * Lists, checks and approves the security decisions of a branch. The file is
 * <common git folder>/magus/security/<branch>.md: every worktree of the repo sees the same
 * one, and it outlives them. Its format is in lib/security-entries.ts.
 *
 *   path                                 where the file is
 *   init                                 creates it when it is missing, then lists
 *   list                                 the entries
 *   check                                the entries, for a gate
 *   approve --id S1=<digest> [--id …]    approves exactly these texts
 *
 * The current branch, or --branch <name>. One JSON object on stdout:
 * {"path"} for path, {"path","none","entries"} for the others, and "error" with what is
 * wrong for every exit but 0 and 3.
 *
 * Exit codes:
 *   0  done; for check: no entry, or every entry is approved
 *   1  a repo that git cannot read, no branch, a bad argument, or something at the path that
 *      cannot be read as entries: a folder, a link that leads nowhere, a damaged file
 *   2  there is no file, and nothing else in its place
 *   3  check: an entry is not approved
 *   4  approve: a text no longer has the digest that was given, an id is unknown, or the
 *      file changed while approve ran; nothing was written
 *   5  every verb: no repo at all: neither this folder nor one above it has a .git or is
 *      itself the folder of a repo. A repo that git refuses to read is exit 1.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { parseSecurity, type SecurityEntry } from "./lib/security-entries.ts";

const EXIT_FAILED = 1;
const EXIT_NO_FILE = 2;
const EXIT_NOT_APPROVED = 3;
const EXIT_STALE = 4;
const EXIT_NO_REPO = 5;

const BRANCH_PREFIX = "refs/heads/";

const VERBS = ["path", "init", "list", "check", "approve"] as const;
type Verb = (typeof VERBS)[number];

type Listing = { path: string; none: boolean; entries: SecurityEntry[] };

/** An exit other than 0 and 3: its code, and what the JSON says. */
class Stop extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly fields: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function git(...args: string[]): string | null {
  const r = spawnSync("git", args, { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Whether something is there, a broken link included. */
function exists(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

/** Whether neither this folder nor one above it has a .git or is a bare repo. */
function noRepoAnywhere(): boolean {
  if (process.env.GIT_DIR !== undefined) return false;
  for (let at = process.cwd(); ; at = dirname(at)) {
    if (exists(join(at, ".git"))) return false;
    // The three names by which git itself knows the folder of a repo.
    if (["HEAD", "objects", "refs"].every((name) => exists(join(at, name)))) return false;
    if (dirname(at) === at) return true;
  }
}

/** The folder that all worktrees of the repo share. */
function commonDir(): string {
  const r = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
  const dir = r.status === 0 ? r.stdout.trim() : "";
  if (dir !== "") return dir;
  // Git fails the same way for a repo it cannot read, and that is not "no repo".
  if (noRepoAnywhere()) throw new Stop(EXIT_NO_REPO, "this folder is in no git repo");
  const why = r.error?.message ?? r.stderr.trim().split("\n")[0];
  throw new Stop(EXIT_FAILED, `there is a repo here, but git cannot read it: ${why || "it gave no reason"}`);
}

function errnoOf(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException).code;
}

function branchOf(named: string | undefined): string {
  if (named === undefined) {
    // The full name: git's short one becomes "heads/<name>" when a tag has the same name.
    const ref = git("symbolic-ref", "-q", "HEAD");
    if (!ref?.startsWith(BRANCH_PREFIX)) throw new Stop(EXIT_FAILED, "no branch is checked out here; name one with --branch");
    return ref.slice(BRANCH_PREFIX.length);
  }
  // Git's own rule for names also keeps ".." out of the path.
  if (git("check-ref-format", `${BRANCH_PREFIX}${named}`) === null) throw new Stop(EXIT_FAILED, `${JSON.stringify(named)} is not a branch name`);
  return named;
}

/**
 * True when nothing is at the path. The first thing on the way up that exists must then be
 * a real folder: a link that leads nowhere is not a missing file, neither here nor above.
 */
function nothingAt(path: string): boolean {
  let at = path;
  while (lstatSync(at, { throwIfNoEntry: false }) === undefined) at = dirname(at);
  return at !== path && statSync(at, { throwIfNoEntry: false })?.isDirectory() === true;
}

function readListing(path: string): Listing & { bytes: Buffer } {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (err) {
    if (errnoOf(err) !== "ENOENT") throw err;
    if (nothingAt(path)) throw new Stop(EXIT_NO_FILE, "there is no file for this branch", { path });
    throw new Stop(EXIT_FAILED, "the file cannot be read: a link on its path leads nowhere", { path });
  }
  const parsed = parseSecurity(bytes.toString("utf8"));
  if (!parsed.ok) throw new Stop(EXIT_FAILED, parsed.error, { path });
  return { path, none: parsed.none, entries: parsed.entries, bytes };
}

function listing(path: string): Listing {
  const { none, entries } = readListing(path);
  return { path, none, entries };
}

function init(path: string, branch: string): void {
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(path, `# Security decisions: ${branch}\n\nNo security decisions\n`, { flag: "wx" });
  } catch (err) {
    if (errnoOf(err) !== "EEXIST") throw err;
  }
}

/** The pairs of --id, as [id, digest]. */
function pairsOf(ids: readonly string[]): [string, string][] {
  if (ids.length === 0) throw new Stop(EXIT_FAILED, "approve needs --id <id>=<digest>");
  return ids.map((pair) => {
    const [, id, digest] = /^([^=]+)=([0-9a-f]{12})$/.exec(pair) ?? [];
    if (id === undefined || digest === undefined) throw new Stop(EXIT_FAILED, `${JSON.stringify(pair)} is not <id>=<digest>, with a digest of 12 hex characters`);
    return [id, digest];
  });
}

/** The text with the Status line of each named entry set to its approval. */
function withApprovals(text: string, digests: ReadonlyMap<string, string>): string {
  let digest: string | undefined;
  return text
    .split("\n")
    .map((line) => {
      if (line.startsWith("## ")) digest = digests.get(/^## (S\d+):/.exec(line)?.[1] ?? "");
      return digest !== undefined && line.startsWith("Status:") ? `Status: approved ${digest}` : line;
    })
    .join("\n");
}

/** Whether the file still holds these bytes. */
function stillHolds(path: string, bytes: Buffer): boolean {
  try {
    return readFileSync(path).equals(bytes);
  } catch {
    return false;
  }
}

function approve(path: string, ids: readonly string[]): void {
  const pairs = pairsOf(ids);
  const { entries, bytes } = readListing(path);
  const stale = pairs.flatMap(([id, digest]) => {
    const entry = entries.find((e) => e.id === id);
    if (entry === undefined) return [{ id, why: "unknown" }];
    return entry.digest === digest ? [] : [{ id, why: "changed", title: entry.title, digest: entry.digest }];
  });
  if (stale.length > 0) {
    const named = stale.map((s) => (s.why === "unknown" ? `${s.id} is not in the file` : `the text of ${s.id} does not have the digest given`));
    throw new Stop(EXIT_STALE, `${named.join("; ")}; nothing was written`, { path, stale });
  }
  const temp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, withApprovals(bytes.toString("utf8"), new Map(pairs)));
    // Another session may have written an entry since the first read; it must not be lost.
    if (!stillHolds(path, bytes)) throw new Stop(EXIT_STALE, "the file changed while it was being approved; nothing was written", { path, stale: [] });
    renameSync(temp, path);
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
}

/** Runs one verb; returns what to print and the exit code. */
function run(argv: string[]): { out: Record<string, unknown>; code: number } {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { branch: { type: "string" }, id: { type: "string", multiple: true, default: [] } },
  });
  const verb = VERBS.find((v) => v === positionals[0]) as Verb | undefined;
  if (verb === undefined || positionals.length !== 1) throw new Stop(EXIT_FAILED, `name one of ${VERBS.join(", ")}`);
  if (verb !== "approve" && values.id.length > 0) throw new Stop(EXIT_FAILED, "--id belongs to approve");

  const common = commonDir();
  const branch = branchOf(values.branch);
  const path = join(common, "magus", "security", `${branch}.md`);

  if (verb === "path") return { out: { path }, code: 0 };
  try {
    if (verb === "init") init(path, branch);
    if (verb === "approve") approve(path, values.id);
    const listed = listing(path);
    const waiting = verb === "check" && listed.entries.some((e) => e.state !== "approved");
    return { out: listed, code: waiting ? EXIT_NOT_APPROVED : 0 };
  } catch (err) {
    // From here on the path is known, so every error names it.
    if (err instanceof Stop) throw new Stop(err.code, err.message, { path, ...err.fields });
    throw new Stop(EXIT_FAILED, err instanceof Error ? err.message : String(err), { path });
  }
}

let result: { out: Record<string, unknown>; code: number };
try {
  result = run(process.argv.slice(2));
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  result = err instanceof Stop
    ? { out: { ...err.fields, error: message }, code: err.code }
    : { out: { error: message }, code: EXIT_FAILED };
}
console.log(JSON.stringify(result.out, null, 2));
process.exitCode = result.code;
