#!/usr/bin/env bun
/**
 * sync-shadcn-skill.ts — the vendored shadcn skill under `skills/shadcn/`: upstream's files plus
 * designer's overrides, recorded in `skills/shadcn/SOURCE.json`.
 *
 * Upstream is `shadcn-ui/ui`, path `skills/shadcn/`, MIT. The copy carries upstream's text with
 * six overrides, each applied by this script and named in SOURCE.json:
 *   description     a description within this repo's 250-character ceiling, with a "Use when" clause
 *   pinned-cli      every `shadcn@latest` becomes `shadcn@<data/registries.json cli.version>`
 *   no-load-command the load-time ``!`npx shadcn@latest info --json` `` block becomes a sentence
 *                   naming the same command, so loading the skill runs nothing
 *   invocable       `user-invocable: false` removed: the skill is listed and preloaded anyway
 *   color-pair-tokens ColorPair's swatch takes its tokens as CSS custom properties read by a
 *                   `.color-pair-swatch` class in preview-states.css, so the copied helper sets
 *                   no appearance through an inline style (designer's rule S1)
 *   color-pair-snippet design-system-page.md's inline preview-states snippet carries that class too,
 *                   and its helpers table says ColorPair needs it, so a pasted snippet still
 *                   paints the swatch the contrast ratio is computed against
 * Files the skill does not read as instructions (`evals/`, `agents/`, images) are not vendored.
 *
 * Modes:
 *   --check                   offline: every vendored file matches SOURCE.json's sha256, nothing is
 *                             missing or extra, the overrides hold (description length, no
 *                             `@latest`, no load-time command), and SOURCE.json's CLI version is
 *                             registries.json's. Release gates run this.
 *   --upstream [--ref R]      fetch upstream at R (default the default branch), apply the overrides,
 *                             and report every file that differs from the copy. Writes nothing.
 *   (no mode) [--ref R | --from DIR]
 *                             re-sync: fetch upstream at R, or read a local checkout of
 *                             shadcn-ui/ui at DIR, apply the overrides, write `skills/shadcn/` and
 *                             SOURCE.json.
 *
 * Output: one JSON document on stdout. Exit codes: 0 in sync / written; 1 bad arguments;
 * 2 could not (network, unreadable input); 3 drift, a failed check, or an override that no
 * longer applies to upstream's text.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

const HELP = `sync-shadcn-skill.ts — the vendored shadcn skill (skills/shadcn) against upstream

Usage:
  bun scripts/sync-shadcn-skill.ts --check
      Offline. The vendored files match SOURCE.json, nothing is missing or extra, and the
      overrides hold. Release gates run this.
  bun scripts/sync-shadcn-skill.ts --upstream [--ref REF]
      Fetch upstream at REF (default: the default branch), apply the overrides, report every
      file that differs from the vendored copy. Writes nothing.
  bun scripts/sync-shadcn-skill.ts [--ref REF | --from DIR]
      Re-sync from upstream at REF, or from a local checkout of shadcn-ui/ui at DIR, and write
      skills/shadcn/ and SOURCE.json.
  bun scripts/sync-shadcn-skill.ts --help

Exit codes: 0 in sync or written; 1 bad arguments; 2 could not; 3 drift, a failed check, or an
override that no longer applies.
`;

export const UPSTREAM = { repo: "shadcn-ui/ui", path: "skills/shadcn", license: "MIT" } as const;
export const SOURCE_SCHEMA = "designer.vendored-skill/1";
export const MAX_DESCRIPTION = 250;

const PLUGIN_ROOT = resolve(import.meta.dir, "..");
const SKILL_DIR = join(PLUGIN_ROOT, "skills", "shadcn");
const SOURCE_PATH = join(SKILL_DIR, "SOURCE.json");
const REGISTRIES_PATH = join(PLUGIN_ROOT, "data", "registries.json");

export const DESCRIPTION =
  "Adds, searches, styles and composes shadcn/ui components and registry items with the pinned shadcn CLI. Use when a project has components.json, or the user mentions shadcn, a registry, a preset or building a design system.";

/** The load-time block upstream's SKILL.md opens with, and what replaces it. */
const LOAD_COMMAND_BLOCK =
  /```json\n!`npx shadcn@latest info --json`\n```\n\nThe JSON above contains the project config and installed components\./;
const LOAD_COMMAND_REPLACEMENT = "Run `npx shadcn@latest info --json` for the project config and installed components.";

export const OVERRIDES = [
  { id: "description", what: "frontmatter description replaced: within the 250-character ceiling, with a Use when clause" },
  { id: "pinned-cli", what: "every shadcn@latest replaced by shadcn@<data/registries.json cli.version>, in allowed-tools and every vendored file" },
  { id: "no-load-command", what: "the load-time !`npx shadcn@latest info --json` block replaced by a sentence naming the command, so loading the skill runs nothing" },
  { id: "invocable", what: "user-invocable: false removed: the skill is listed and preloaded by designer:ui, so hiding it from the / menu saves nothing" },
  {
    id: "color-pair-tokens",
    what: "ColorPair's swatch passes its two tokens as CSS custom properties (--pair-background, --pair-foreground) and reads them through a .color-pair-swatch class appended to preview-states.css, instead of setting background-color and color in an inline style; toRgb's #fff backdrop default removed (both callers pass one)",
  },
  {
    id: "color-pair-snippet",
    what: "design-system-page.md's inline preview-states.css snippet gains the .color-pair-swatch rule, and its helpers table row for color-pair.tsx says ColorPair needs that rule",
  },
] as const;

/** ColorPair's inline appearance style, as upstream writes it, and its token-only replacement. */
const COLOR_PAIR_STYLE =
  /        style=\{\{\n          backgroundColor: `var\(--\$\{background\}\)`,\n          color: `var\(--\$\{foreground\}\)`,\n        \}\}\n        className="flex h-24 items-end justify-between p-4"/;
const COLOR_PAIR_STYLE_REPLACEMENT =
  '        style={{ "--pair-background": `var(--${background})`, "--pair-foreground": `var(--${foreground})` } as React.CSSProperties}\n        className="color-pair-swatch flex h-24 items-end justify-between p-4"';
const COLOR_PAIR_BACKDROP = 'function toRgb(color: string, backdrop = "#fff") {';
const COLOR_PAIR_BACKDROP_REPLACEMENT = "function toRgb(color: string, backdrop: string) {";
const COLOR_PAIR_CLASS = `
/* ColorPair's swatch: the two tokens arrive as custom properties, so no inline style sets appearance. */
@layer components {
  .color-pair-swatch {
    background-color: var(--pair-background);
    color: var(--pair-foreground);
  }
}
`;

/** design-system-page.md's inline copy of preview-states.css, and its helpers table row for ColorPair. */
const PAGE_SNIPPET_END = '@custom-variant active (&:active, &[data-preview~="active"]);\n```';
const PAGE_SNIPPET_END_REPLACEMENT = `@custom-variant active (&:active, &[data-preview~="active"]);\n${COLOR_PAIR_CLASS.trimEnd()}\n\`\`\``;
const PAGE_COLOR_PAIR_ROW = /^\| `color-pair\.tsx` +\| `ColorPair`: surface \+ foreground with live contrast ratio and WCAG level\. +\|$/m;
const PAGE_COLOR_PAIR_ROW_REPLACEMENT =
  "| `color-pair.tsx`     | `ColorPair`: surface + foreground with live contrast ratio and WCAG level. Needs the `.color-pair-swatch` rule from `preview-states.css`; without it the swatch is transparent. |";

export interface SourceRecord {
  schema: typeof SOURCE_SCHEMA;
  repo: string;
  path: string;
  commit: string;
  syncedAt: string;
  license: string;
  cliVersion: string;
  overrides: { id: string; what: string }[];
  /** sha256 of the vendored SKILL.md. */
  bodySha256: string;
  /** Every vendored file (relative to skills/shadcn): upstream's sha256 and the vendored file's. */
  files: Record<string, { upstreamSha256: string; sha256: string }>;
}

class SyncError extends Error {
  constructor(
    readonly exitCode: 1 | 2 | 3,
    message: string,
  ) {
    super(message);
  }
}

function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Upstream files the skill reads as instructions or copies into a project. */
export function isVendored(rel: string): boolean {
  if (rel.startsWith("evals/") || rel.startsWith("agents/")) return false;
  if (/\.(png|jpe?g|gif|webp|ico)$/i.test(rel)) return false;
  return true;
}

function isText(rel: string): boolean {
  return /\.(md|mdx|txt|json|css|tsx?|jsx?|mjs|cjs|ya?ml)$/i.test(rel);
}

export function pinnedCliVersion(): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(REGISTRIES_PATH, "utf8"));
  } catch (err) {
    throw new SyncError(2, `cannot read ${REGISTRIES_PATH}: ${(err as Error).message}`);
  }
  const version = (parsed as { cli?: { version?: unknown } }).cli?.version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new SyncError(2, `${REGISTRIES_PATH} has no exact cli.version`);
  }
  return version;
}

/** Replace the frontmatter `description:` line (a single-line value, as upstream writes it). */
function replaceDescription(text: string): string {
  const end = text.startsWith("---\n") ? text.indexOf("\n---", 4) : -1;
  if (end < 0) throw new SyncError(3, "override description: SKILL.md has no frontmatter");
  const front = text.slice(0, end);
  if (!/^description: .*$/m.test(front)) throw new SyncError(3, "override description: no single-line description in the frontmatter");
  return front.replace(/^description: .*$/m, `description: ${DESCRIPTION}`) + text.slice(end);
}

/** Upstream text → vendored text. Throws (exit 3) when an override no longer finds its target. */
export function applyOverrides(rel: string, text: string, cliVersion: string): string {
  let out = text;
  if (rel === "SKILL.md") {
    out = replaceDescription(out);
    out = out.replace(/^user-invocable: false\n/m, "");
    if (!LOAD_COMMAND_BLOCK.test(out)) throw new SyncError(3, "override no-load-command: upstream's load-time info block changed; update LOAD_COMMAND_BLOCK");
    out = out.replace(LOAD_COMMAND_BLOCK, LOAD_COMMAND_REPLACEMENT);
  }
  if (rel === "assets/showcase/color-pair.tsx") {
    if (!COLOR_PAIR_STYLE.test(out) || !out.includes(COLOR_PAIR_BACKDROP)) throw new SyncError(3, "override color-pair-tokens: upstream's ColorPair swatch style or toRgb signature changed; update COLOR_PAIR_STYLE");
    out = out.replace(COLOR_PAIR_STYLE, COLOR_PAIR_STYLE_REPLACEMENT).replace(COLOR_PAIR_BACKDROP, COLOR_PAIR_BACKDROP_REPLACEMENT);
  }
  if (rel === "assets/showcase/preview-states.css") out = `${out.replace(/\n*$/, "\n")}${COLOR_PAIR_CLASS}`;
  if (rel === "design-system-page.md") {
    if (!out.includes(PAGE_SNIPPET_END) || !PAGE_COLOR_PAIR_ROW.test(out)) throw new SyncError(3, "override color-pair-snippet: upstream's preview-states snippet or ColorPair helpers row changed; update PAGE_SNIPPET_END or PAGE_COLOR_PAIR_ROW");
    out = out.replace(PAGE_SNIPPET_END, PAGE_SNIPPET_END_REPLACEMENT).replace(PAGE_COLOR_PAIR_ROW, PAGE_COLOR_PAIR_ROW_REPLACEMENT);
  }
  return out.replaceAll("shadcn@latest", `shadcn@${cliVersion}`);
}

/** The override invariants a vendored tree must hold, whatever upstream says. */
export function overrideProblems(files: Map<string, Uint8Array>): string[] {
  const problems: string[] = [];
  const skill = files.get("SKILL.md");
  if (skill === undefined) return ["SKILL.md is missing"];
  const text = new TextDecoder().decode(skill);
  const description = /^description: (.*)$/m.exec(text)?.[1] ?? "";
  if (description.length === 0) problems.push("SKILL.md has no description");
  if (description.length > MAX_DESCRIPTION) problems.push(`SKILL.md description is ${description.length} characters (ceiling ${MAX_DESCRIPTION})`);
  if (!/\buse when\b/i.test(description)) problems.push("SKILL.md description has no Use when clause");
  if (/^user-invocable: false$/m.test(text)) problems.push("SKILL.md is hidden from the / menu (user-invocable: false)");
  const colorPair = files.get("assets/showcase/color-pair.tsx");
  if (colorPair !== undefined && /\bstyle=\{\{[^}]*\b(?:backgroundColor|color):/.test(new TextDecoder().decode(colorPair))) problems.push("assets/showcase/color-pair.tsx sets appearance in an inline style");
  const states = files.get("assets/showcase/preview-states.css");
  if (colorPair !== undefined && (states === undefined || !new TextDecoder().decode(states).includes(".color-pair-swatch"))) problems.push("assets/showcase/preview-states.css lacks the .color-pair-swatch class ColorPair reads");
  const page = files.get("design-system-page.md");
  if (colorPair !== undefined && page !== undefined) {
    const pageText = new TextDecoder().decode(page);
    if (!pageText.includes(".color-pair-swatch {")) problems.push("design-system-page.md's inline preview-states snippet lacks the .color-pair-swatch rule ColorPair reads");
    if (!/`ColorPair`.*Needs the `\.color-pair-swatch` rule/.test(pageText)) problems.push("design-system-page.md's helpers table does not say ColorPair needs the .color-pair-swatch rule");
  }
  for (const [rel, bytes] of files) {
    if (!isText(rel)) continue;
    const body = new TextDecoder().decode(bytes);
    if (body.includes("@latest")) problems.push(`${rel} names an unpinned @latest`);
    const loadLine = body.split("\n").findIndex((line) => /^\s*!`/.test(line));
    if (loadLine >= 0) problems.push(`${rel}:${loadLine + 1} runs a command when the skill loads`);
  }
  return problems;
}

function listTree(dir: string, base = dir): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listTree(path, base) : [relative(base, path).split("\\").join("/")];
  });
}

function vendoredFiles(): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const rel of listTree(SKILL_DIR).sort()) {
    if (rel === "SOURCE.json") continue;
    out.set(rel, readFileSync(join(SKILL_DIR, rel)));
  }
  return out;
}

function readSource(): SourceRecord {
  if (!existsSync(SOURCE_PATH)) throw new SyncError(3, `${SOURCE_PATH} is missing; re-sync`);
  try {
    const doc = JSON.parse(readFileSync(SOURCE_PATH, "utf8")) as SourceRecord;
    if (doc.schema !== SOURCE_SCHEMA) throw new Error(`schema is ${String(doc.schema)}, expected ${SOURCE_SCHEMA}`);
    return doc;
  } catch (err) {
    throw new SyncError(3, `${SOURCE_PATH} is not a valid record: ${(err as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// Upstream
// ---------------------------------------------------------------------------

interface Upstream {
  commit: string;
  license: string;
  files: Map<string, Uint8Array>;
}

function apiHeaders(): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "designer-sync-shadcn-skill" };
  const token = process.env.GITHUB_TOKEN;
  if (token !== undefined && token !== "") headers.authorization = `Bearer ${token}`;
  return headers;
}

async function getJson(url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { headers: apiHeaders(), signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new SyncError(2, `GET ${url} failed: ${(err as Error).message}`);
  }
  if (!res.ok) throw new SyncError(2, `GET ${url} answered ${res.status}`);
  return res.json();
}

async function getBytes(url: string): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { "user-agent": "designer-sync-shadcn-skill" }, signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new SyncError(2, `GET ${url} failed: ${(err as Error).message}`);
  }
  if (!res.ok) throw new SyncError(2, `GET ${url} answered ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function licenseName(text: string): string {
  if (/^\s*MIT License/m.test(text)) return "MIT";
  throw new SyncError(3, `upstream's licence is no longer MIT; re-check before vendoring (first line: ${text.split("\n")[0]})`);
}

async function fetchUpstream(ref: string | undefined): Promise<Upstream> {
  const api = `https://api.github.com/repos/${UPSTREAM.repo}`;
  const head = ref ?? ((await getJson(api)) as { default_branch?: string }).default_branch ?? "main";
  const commit = ((await getJson(`${api}/commits/${encodeURIComponent(head)}`)) as { sha?: string }).sha;
  if (typeof commit !== "string") throw new SyncError(2, `could not resolve ${head} to a commit`);
  const files = new Map<string, Uint8Array>();
  const walk = async (dir: string): Promise<void> => {
    const entries = (await getJson(`${api}/contents/${dir}?ref=${commit}`)) as { type: string; path: string; download_url: string | null }[];
    for (const e of entries) {
      const rel = e.path.slice(UPSTREAM.path.length + 1);
      if (e.type === "dir") {
        if (isVendored(`${rel}/`)) await walk(e.path);
      } else if (e.type === "file" && e.download_url !== null && isVendored(rel)) {
        files.set(rel, await getBytes(e.download_url));
      }
    }
  };
  await walk(UPSTREAM.path);
  const license = new TextDecoder().decode(await getBytes(`https://raw.githubusercontent.com/${UPSTREAM.repo}/${commit}/LICENSE.md`));
  licenseName(license);
  files.set("LICENSE.md", new TextEncoder().encode(license));
  return { commit, license: "MIT", files };
}

function readCheckout(dir: string): Upstream {
  const root = resolve(dir);
  const skill = join(root, UPSTREAM.path);
  if (!existsSync(join(skill, "SKILL.md"))) throw new SyncError(2, `${skill}/SKILL.md not found; --from takes a checkout of ${UPSTREAM.repo}`);
  const git = Bun.spawnSync(["git", "-C", root, "rev-parse", "HEAD"]);
  if (git.exitCode !== 0) throw new SyncError(2, `${root} is not a git checkout: ${git.stderr.toString().trim()}`);
  const dirty = Bun.spawnSync(["git", "-C", root, "status", "--porcelain", "--", UPSTREAM.path]);
  if (dirty.stdout.toString().trim() !== "") throw new SyncError(3, `${skill} has local changes; vendor only a committed tree`);
  const files = new Map<string, Uint8Array>();
  for (const rel of listTree(skill).sort()) if (isVendored(rel)) files.set(rel, readFileSync(join(skill, rel)));
  // Read from the commit, not the working tree: a sparse checkout of the skill has no root files.
  const shown = Bun.spawnSync(["git", "-C", root, "show", "HEAD:LICENSE.md"]);
  if (shown.exitCode !== 0) throw new SyncError(2, `${root} has no LICENSE.md at HEAD: ${shown.stderr.toString().trim()}`);
  const license = shown.stdout.toString();
  licenseName(license);
  files.set("LICENSE.md", new TextEncoder().encode(license));
  return { commit: git.stdout.toString().trim(), license: "MIT", files };
}

/** Upstream files with the overrides applied, and the record describing them. */
function vendor(up: Upstream, cliVersion: string): { files: Map<string, Uint8Array>; record: SourceRecord } {
  const files = new Map<string, Uint8Array>();
  const recorded: SourceRecord["files"] = {};
  for (const [rel, bytes] of [...up.files].sort(([a], [b]) => a.localeCompare(b))) {
    const out = isText(rel) ? new TextEncoder().encode(applyOverrides(rel, new TextDecoder().decode(bytes), cliVersion)) : bytes;
    files.set(rel, out);
    recorded[rel] = { upstreamSha256: sha256(bytes), sha256: sha256(out) };
  }
  const skill = files.get("SKILL.md");
  if (skill === undefined) throw new SyncError(3, "upstream has no SKILL.md");
  const problems = overrideProblems(files);
  if (problems.length > 0) throw new SyncError(3, `the overrides do not hold on upstream ${up.commit}: ${problems.join("; ")}`);
  return {
    files,
    record: {
      schema: SOURCE_SCHEMA,
      repo: UPSTREAM.repo,
      path: UPSTREAM.path,
      commit: up.commit,
      syncedAt: new Date().toISOString(),
      license: up.license,
      cliVersion,
      overrides: OVERRIDES.map((o) => ({ ...o })),
      bodySha256: sha256(skill),
      files: recorded,
    },
  };
}

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

function emit(code: number, doc: Record<string, unknown>): number {
  process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
  return code;
}

export function checkVendored(): { problems: string[]; record: SourceRecord } {
  const record = readSource();
  const files = vendoredFiles();
  const problems: string[] = [];
  for (const [rel, want] of Object.entries(record.files)) {
    const have = files.get(rel);
    if (have === undefined) problems.push(`${rel} is missing`);
    else if (sha256(have) !== want.sha256) problems.push(`${rel} differs from SOURCE.json (edited by hand? re-sync instead)`);
  }
  for (const rel of files.keys()) if (record.files[rel] === undefined) problems.push(`${rel} is not in SOURCE.json`);
  const skill = files.get("SKILL.md");
  if (skill !== undefined && sha256(skill) !== record.bodySha256) problems.push("SKILL.md does not match bodySha256");
  problems.push(...overrideProblems(files));
  const cli = pinnedCliVersion();
  if (record.cliVersion !== cli) problems.push(`vendored for shadcn ${record.cliVersion}, but registries.json pins ${cli}; re-sync`);
  return { problems, record };
}

function check(): number {
  const { problems, record } = checkVendored();
  return emit(problems.length > 0 ? 3 : 0, {
    status: problems.length > 0 ? "failed" : "ok",
    command: "check",
    commit: record.commit,
    cliVersion: record.cliVersion,
    files: Object.keys(record.files).length,
    problems,
  });
}

async function upstreamDrift(ref: string | undefined): Promise<number> {
  const { record } = checkVendored();
  const up = await fetchUpstream(ref);
  const next = vendor(up, pinnedCliVersion());
  const have = vendoredFiles();
  const changed: string[] = [];
  for (const [rel, bytes] of next.files) {
    const current = have.get(rel);
    if (current === undefined) changed.push(`${rel} (new upstream)`);
    else if (sha256(current) !== sha256(bytes)) changed.push(rel);
  }
  for (const rel of have.keys()) if (!next.files.has(rel)) changed.push(`${rel} (gone upstream)`);
  return emit(changed.length > 0 ? 3 : 0, {
    status: changed.length > 0 ? "drift" : "ok",
    command: "upstream",
    vendoredCommit: record.commit,
    upstreamCommit: up.commit,
    changed,
    fix: changed.length > 0 ? "bun scripts/sync-shadcn-skill.ts --ref <commit>, then review the diff" : null,
  });
}

async function sync(ref: string | undefined, from: string | undefined): Promise<number> {
  const up = from !== undefined ? readCheckout(from) : await fetchUpstream(ref);
  const next = vendor(up, pinnedCliVersion());
  const before = listTree(SKILL_DIR).filter((rel) => rel !== "SOURCE.json");
  const removed = before.filter((rel) => !next.files.has(rel));
  for (const rel of removed) rmSync(join(SKILL_DIR, rel));
  for (const [rel, bytes] of next.files) {
    const path = join(SKILL_DIR, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  writeFileSync(SOURCE_PATH, `${JSON.stringify(next.record, null, 2)}\n`);
  return emit(0, {
    status: "ok",
    command: "sync",
    commit: next.record.commit,
    cliVersion: next.record.cliVersion,
    files: [...next.files.keys()],
    removed,
    source: SOURCE_PATH,
  });
}

async function main(argv: string[]): Promise<number> {
  let values: { check?: boolean; upstream?: boolean; ref?: string; from?: string; help?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { check: { type: "boolean" }, upstream: { type: "boolean" }, ref: { type: "string" }, from: { type: "string" }, help: { type: "boolean" } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n\n${HELP}`);
    return 1;
  }
  if (values.help === true) {
    process.stdout.write(HELP);
    return 0;
  }
  const modes = [values.check, values.upstream].filter((v) => v === true).length;
  if (modes > 1 || (values.check === true && (values.ref !== undefined || values.from !== undefined)) || (values.ref !== undefined && values.from !== undefined) || (values.upstream === true && values.from !== undefined)) {
    process.stderr.write(`choose one of --check, --upstream [--ref], or a re-sync with --ref or --from\n\n${HELP}`);
    return 1;
  }
  try {
    if (values.check === true) return check();
    if (values.upstream === true) return await upstreamDrift(values.ref);
    return await sync(values.ref, values.from);
  } catch (err) {
    if (err instanceof SyncError) return emit(err.exitCode, { status: "error", message: err.message });
    throw err;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
