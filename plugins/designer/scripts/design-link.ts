#!/usr/bin/env bun
/**
 * design-link.ts — the project's side of the Claude Design link, on files only.
 *
 * It builds the native Design System file tree from a project, and reads a Design System tree
 * the commands fetched back. It never publishes or reads an artifact itself: every Artifact
 * call stays in the commands, which hand this script directories on disk.
 *
 *   ids        `assign`, `retire`, `validate` over `.claude/design-links.json`; a retired id is
 *              never handed out again (`assign` takes the next free `-N`; an explicit retired
 *              `--id` is refused).
 *   build      `build --project DIR --out DIR` writes `OUT/project/` (tokens.json from the theme
 *              and the rule scales, one `components/<Name>/preview.html` per linked component
 *              rendering its CSF stories, `components/bundle.js` = the components and their
 *              stories files bundled as one IIFE, `components/bundle.css` = Tailwind over the
 *              library with colours left to tokens.css, `components/lib` = the plugin's pinned
 *              React and ReactDOM UMD builds, READMEs, `design-system.json`) and
 *              `OUT/payload.json` (`designer.payload/1`: every file's sha256 and content type).
 *   check      the Design System type's format rules over a tree.
 *   snapshot   tokens (and, with `--render`, every story instance's computed properties) of a
 *              tree, as `designer.snapshot/1`.
 *   parse      a read-back tree against a snapshot or the published tree → `designer.changes/1`.
 *              The page's own normalisations land in `ignored`, never in a change.
 *   rebase     a second read against the first and the apply record → `designer.rebase/1`.
 *   prepublish refuses a publish unless `verify.json` is this iteration's annotated PASS and no
 *              file verification reads changed after it measured; it also refuses a payload
 *              that lacks a value the apply record applied, a payload whose files moved since
 *              `build`, or a read whose version moved since `parse`. Remote edits the apply
 *              record did not apply are listed as `reverted` (the publish overwrites them with
 *              the project's values) and never refuse it. Report: `designer.prepublish/1`.
 *   record     after a publish: the payload's snapshot into `.claude/design-snapshots/` (the
 *              current and the previous one kept), the artifact into the links manifest.
 *   artboard   one component of a tree as a standalone HTML page plus its `.source.json`
 *              sidecar (origin claude-design, trust offline), for capture and compare.
 *   paths      the local destination of each remote Design System path, decided before the
 *              commands write it; refuses a path that could land outside the read directory.
 *
 * A tree is a directory holding `project/` (as the Artifact tool's files) or the `project/`
 * directory itself.
 *
 * Output: one JSON document on stdout. Exit codes: 0 done; 1 bad arguments; 2 could not
 * (unreadable input, the bundler or browser failed); 3 refused (format rules broken,
 * prepublish failed, a retired id, an invalid manifest).
 */

import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import type { BunPlugin } from "bun";

import { openCaptureSession } from "./lib/browser.ts";
import { isLoopbackHost } from "./lib/capture-policy.ts";
import { loadTypescript, reactUmdFiles } from "./lib/deps.ts";
import {
  allRemote,
  buildTokens,
  checkFiles,
  checkTokens,
  compileTokensCss,
  diffValues,
  fileSha,
  findConflicts,
  flattenTokens,
  keyString,
  payloadSha,
  rebaseChanges,
  resolveComponentValue,
  resolveTokenChange,
  splitComponentChanges,
  systemFiles,
  type ComponentValue,
  type DsTokens,
  type FlatTokens,
  type TokenValue,
} from "./lib/design-system.ts";
import { nowIso } from "./lib/lease.ts";
import { PROPERTIES, type Property } from "./lib/measure-contract.ts";
import { projectContext, readAliases } from "./lib/scan.ts";
import {
  SCHEMAS,
  SchemaError,
  readDocument,
  serialiseDocument,
  validateDocument,
  type ApplyFile,
  type ChangeEntry,
  type ChangeKey,
  type ChangesFile,
  type ComponentKey,
  type DesignSnapshot,
  type DesignSystemLink,
  type LinkedComponent,
  type LinksManifest,
  type PayloadManifest,
  type PrepublishReport,
  type RebaseFile,
  type RevertedEdit,
  type RevertedOrigin,
  type SourceSidecar,
} from "./lib/schema.ts";
import { parseStoriesFile, type StoriesFile } from "./lib/stories.ts";
import { filesChangedSince, projectSnapshot, readSeal, snapshotDiff, staleReasons } from "./lib/verify-current.ts";

const HELP = `design-link.ts — build and read Claude Design "Design System" files (files on disk only)

Usage:
  bun scripts/design-link.ts assign --project DIR --name Name --file src/… --story-title T [--id ds:x]
  bun scripts/design-link.ts retire <ds:id> --project DIR --reason TEXT
  bun scripts/design-link.ts validate --project DIR
  bun scripts/design-link.ts build --project DIR --out DIR [--namespace NS] [--title T]
                                   [--editing code|design]
  bun scripts/design-link.ts check <tree>
  bun scripts/design-link.ts snapshot <tree> --out FILE [--render]
  bun scripts/design-link.ts parse <read tree> --baseline <snapshot.json|tree> --out FILE
                                   [--local <built tree>] [--render]
  bun scripts/design-link.ts rebase --first changes.json --second changes.json [--apply apply.json …] --out FILE
  bun scripts/design-link.ts prepublish <built tree> --verify verify.json --iteration N [--run RUN_DIR]
                                   [--changes FILE [--apply FILE …] [--read <fresh read tree>]] [--out FILE]
  bun scripts/design-link.ts record <built tree> --project DIR --url URL [--version V] [--render]
  bun scripts/design-link.ts artboard <tree> <Component> --out FILE.html [--url URL]
  bun scripts/design-link.ts paths --read-dir DIR -- <path> [<path> …]

paths runs before a remote Design System file is written locally: it prints the destination
under DIR/project/ for each path, and exits 3 listing every path it refuses (absolute, a ".."
or "." segment, a segment starting with "-", a backslash, an unusual character, or a
destination outside DIR through a symlink). The paths follow "--"; without it, or with an
option after a path, it exits 3 and approves nothing. Write only to the destinations it prints.

prepublish runs before every publish, the first one included. It refuses unless verify.json is
this iteration's annotated PASS under the current rules and run (--run defaults to the directory
holding verify.json) and no file verification reads changed after it measured; then, with
--changes, it checks the applied values and, with --read, the artifact version.
Every remote edit in --changes that --apply does not record as applied is listed in
"reverted": this publish overwrites it with the project's value. That never refuses. The
report (designer.prepublish/1) goes to stdout and, with --out, to FILE.

--apply repeats, once per round of pull and apply, in round order (rebase and prepublish
alike). A later record's entry for a key replaces an earlier one, so an edit applied in any
round stays applied unless a later round skipped it.

A tree is a directory holding project/ or the project/ directory itself. --render captures each
preview offline (no network: React comes from components/lib or the plugin's pinned copy).

Exit codes: 0 done; 1 bad arguments; 2 could not; 3 refused.
`;

class LinkError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exit: 2 | 3 = 2,
  ) {
    super(message);
    this.name = "LinkError";
  }
}

function emit(code: number, payload: Record<string, unknown>): number {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  return code;
}

async function read<K extends Parameters<typeof readDocument>[1]>(path: string, kind: K) {
  try {
    return await readDocument(path, kind);
  } catch (e) {
    if (e instanceof SchemaError) throw new LinkError("INPUT", e.message);
    throw e;
  }
}

function write<K extends Parameters<typeof serialiseDocument>[0]>(path: string, kind: K, doc: Parameters<typeof serialiseDocument<K>>[1]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, serialiseDocument(kind, doc));
}

function toPosix(p: string): string {
  return p.split("\\").join("/");
}

/** The `project/` directory of a tree. */
function projectOf(tree: string): string {
  const abs = resolve(tree);
  if (existsSync(join(abs, "project", "tokens.json"))) return join(abs, "project");
  if (existsSync(join(abs, "tokens.json"))) return abs;
  throw new LinkError("INPUT", `${tree} holds neither project/tokens.json nor tokens.json`);
}

function readTokens(projectDir: string): DsTokens {
  try {
    return JSON.parse(readFileSync(join(projectDir, "tokens.json"), "utf8")) as DsTokens;
  } catch (e) {
    throw new LinkError("INPUT", `${join(projectDir, "tokens.json")}: ${(e as Error).message}`);
  }
}

/** The identity of a tree: sha256 over its sorted `project/<path> sha256` lines. */
function treeSha(projectDir: string): string {
  return payloadSha(systemFiles(projectDir).map((p) => ({ path: `project/${p}`, sha256: fileSha(join(projectDir, p)) })));
}

function namespaceOf(projectDir: string): string | null {
  const index = join(projectDir, "design-system.json");
  if (existsSync(index)) {
    const ns = (JSON.parse(readFileSync(index, "utf8")) as { namespace?: unknown }).namespace;
    if (typeof ns === "string") return ns;
  }
  const bundle = join(projectDir, "components", "bundle.js");
  if (!existsSync(bundle)) return null;
  const header = /^\/\* @ds-bundle: (\{.*\}) \*\//.exec(readFileSync(bundle, "utf8").split("\n")[0] ?? "");
  return header === null ? null : ((JSON.parse(header[1] as string) as { namespace?: string }).namespace ?? null);
}

// ---------------------------------------------------------------------------
// The project: config and links manifest
// ---------------------------------------------------------------------------

async function linksPathOf(dir: string): Promise<string> {
  const configPath = join(dir, ".claude", "designer.json");
  if (!existsSync(configPath)) throw new LinkError("INPUT", `${configPath} is missing; run /designer:create-style init`);
  const config = await read(configPath, "config");
  return resolve(dir, config.links);
}

async function readLinks(dir: string): Promise<{ path: string; links: LinksManifest }> {
  const path = await linksPathOf(dir);
  const links: LinksManifest = existsSync(path) ? await read(path, "links") : { schema: SCHEMAS.links, artifact: null, components: [], screens: [], retired: [] };
  return { path, links };
}

function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
}

function usedIds(links: LinksManifest): Set<string> {
  return new Set([...links.components.map((c) => c.id), ...links.screens.map((s) => s.id), ...links.retired.map((r) => r.id)]);
}

async function assign(dir: string, name: string, file: string, storyTitle: string, explicit: string | undefined): Promise<number> {
  const { path, links } = await readLinks(dir);
  const retired = links.retired.find((r) => r.id === explicit);
  if (retired !== undefined) return emit(3, { status: "refused", command: "assign", id: explicit, reason: `${explicit} was retired at ${retired.retiredAt} (${retired.reason}); a retired id is never reused` });
  const used = usedIds(links);
  if (explicit !== undefined && used.has(explicit)) return emit(3, { status: "refused", command: "assign", id: explicit, reason: `${explicit} is already in use` });
  const existing = links.components.find((c) => c.file === file);
  if (existing !== undefined && explicit === undefined) return emit(0, { status: "ok", command: "assign", id: existing.id, existing: true });
  let id = explicit ?? `ds:${kebab(name)}`;
  const base = id;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  const entry: LinkedComponent = { id, name, file, storyTitle, stories: [], claudeDesign: null };
  const next: LinksManifest = { ...links, components: [...links.components, entry] };
  write(path, "links", next);
  return emit(0, { status: "ok", command: "assign", id, skipped: id === base ? [] : [...used].filter((u) => u === base || u.startsWith(`${base}-`)), links: path });
}

async function retire(dir: string, id: string, reason: string): Promise<number> {
  const { path, links } = await readLinks(dir);
  if (links.retired.some((r) => r.id === id)) return emit(0, { status: "ok", command: "retire", id, already: true });
  const inComponents = links.components.some((c) => c.id === id);
  const inScreens = links.screens.some((s) => s.id === id);
  if (!inComponents && !inScreens) return emit(3, { status: "refused", command: "retire", id, reason: `${id} is not in ${path}` });
  const next: LinksManifest = {
    ...links,
    components: links.components.filter((c) => c.id !== id),
    screens: links.screens.filter((s) => s.id !== id),
    retired: [...links.retired, { id, retiredAt: nowIso(), reason }],
  };
  write(path, "links", next);
  return emit(0, { status: "ok", command: "retire", id, links: path });
}

async function validate(dir: string): Promise<number> {
  const path = await linksPathOf(dir);
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  const result = validateDocument("links", raw);
  if (!result.ok) return emit(3, { status: "invalid", command: "validate", links: path, issues: result.issues });
  const links = raw as LinksManifest;
  const missing = links.components.filter((c) => !existsSync(join(dir, c.file))).map((c) => `${c.id}: ${c.file} does not exist`);
  return emit(missing.length > 0 ? 3 : 0, { status: missing.length > 0 ? "invalid" : "ok", command: "validate", links: path, components: links.components.length, retired: links.retired.length, issues: missing });
}

// ---------------------------------------------------------------------------
// build
// ---------------------------------------------------------------------------

const REACT_VERSION = "18.3.1";
const LIBRARIES = [
  { name: "react", version: REACT_VERSION, global: "React", file: "components/lib/react.production.min.js" },
  { name: "react-dom", version: REACT_VERSION, global: "ReactDOM", file: "components/lib/react-dom.production.min.js" },
];

/** React reaches the bundle through `window.React`/`window.ReactDOM`, as the Design System loads them. */
const reactGlobals: BunPlugin = {
  name: "designer-react-globals",
  setup(build) {
    build.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, (args) => ({ path: args.path, namespace: "designer-react" }));
    build.onLoad({ filter: /.*/, namespace: "designer-react" }, (args) => {
      if (args.path === "react/jsx-runtime" || args.path === "react/jsx-dev-runtime") {
        return {
          loader: "js",
          contents: `var R = window.React;
function jsx(t, p, k) { return R.createElement(t, k === undefined ? p : Object.assign({}, p, { key: k })); }
module.exports = { Fragment: R.Fragment, jsx: jsx, jsxs: jsx, jsxDEV: jsx };`,
        };
      }
      if (args.path.startsWith("react-dom")) return { loader: "js", contents: "module.exports = window.ReactDOM;" };
      return { loader: "js", contents: "module.exports = window.React;" };
    });
  },
};

/** Storybook's runtime modules, stubbed: a stories file imports them for types, `fn()` and `play`. */
const storybookStubs: BunPlugin = {
  name: "designer-storybook-stubs",
  setup(build) {
    build.onResolve({ filter: /^(@storybook\/|storybook(\/|$))/ }, (args) => ({ path: args.path, namespace: "designer-storybook" }));
    build.onLoad({ filter: /.*/, namespace: "designer-storybook" }, () => ({
      loader: "js",
      contents: `function noop() {}
function fn() { var f = function () {}; f.mockName = function () { return f; }; f.mockImplementation = function () { return f; }; f.mockReturnValue = function () { return f; }; return f; }
var expect = new Proxy(function () { return expect; }, { get: function () { return expect; }, apply: function () { return expect; } });
module.exports = { fn: fn, expect: expect, userEvent: {}, within: function () { return {}; }, waitFor: noop, action: function () { return noop; }, definePreview: function (x) { return x; } };`,
    }));
  },
};

interface BuildComponent {
  link: LinkedComponent;
  folder: string;
  stories: StoriesFile;
  storiesPath: string;
  rendered: { id: string; exportName: string }[];
  skipped: { id: string; reason: string }[];
}

function listFilesUnder(dir: string, root: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) listFilesUnder(p, root, out);
    else out.push(toPosix(relative(root, p)));
  }
  return out;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function previewHtml(namespace: string, c: BuildComponent): string {
  const height = Math.min(640, 72 + 56 * Math.ceil(c.rendered.length / 4));
  const list = JSON.stringify(c.rendered.map((r) => [r.id, r.exportName]));
  return `<!-- @dsCard group="Components" height=${height} subtitle="${c.link.id}" -->
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(c.link.name)} — preview</title></head>
<body>
<div id="root" data-ds-id="${c.link.id}" class="flex flex-wrap items-start gap-4 p-4"></div>
<script>
  var N = window[${JSON.stringify(namespace)}], h = React.createElement;
  var S = N.__stories[${JSON.stringify(c.folder)}], meta = S["default"] || {};
  var out = ${list}.map(function (s, i) {
    var st = S[s[1]] || {};
    if (typeof st === "function") st = { render: st };
    var args = Object.assign({}, meta.args || {}, st.args || {});
    var render = st.render || meta.render || function (a) { return h(meta.component, a); };
    var el;
    try { el = render(args, { args: args, id: s[0], parameters: {} }); } catch (e) { el = h("pre", null, String(e)); }
    return h("div", { key: s[0], "data-ds-story": s[0], "data-ds-instance": String(i + 1) }, el);
  });
  ReactDOM.createRoot(document.getElementById("root")).render(h(React.Fragment, null, out));
</script>
</body>
</html>
`;
}

function componentReadme(c: BuildComponent): string {
  const lines = [
    `# ${c.link.name}`,
    "",
    `Design id \`${c.link.id}\`, defined in \`${c.link.file}\`, workshopped in Storybook as \`${c.link.storyTitle}\`.`,
    "",
    "## Stories in the preview",
    "",
    ...c.rendered.map((r) => `- \`${r.id}\``),
  ];
  if (c.skipped.length > 0) lines.push("", "## Stories only in Storybook", "", ...c.skipped.map((s) => `- \`${s.id}\`: ${s.reason}`));
  lines.push("", "Change the component in the project, not here: this folder is rebuilt from the code.", "");
  return lines.join("\n");
}

function rootReadme(title: string, namespace: string, components: readonly BuildComponent[], themeFile: string): string {
  return [
    `# ${title}`,
    "",
    `Built from the project's code: the theme in \`${themeFile}\` and the component library's Storybook stories.`,
    "",
    "## Consuming this system",
    "",
    `Load tokens.css, \`components/bundle.css\`, React and ReactDOM ${REACT_VERSION}, then \`components/bundle.js\`; the components are on \`window.${namespace}\`.`,
    "",
    "| Component | Design id | Source |",
    "|---|---|---|",
    ...components.map((c) => `| ${c.folder} | \`${c.link.id}\` | \`${c.link.file}\` |`),
    "",
    "## Editing",
    "",
    "Token values edited here are read back into the theme; a component change that matches a token applies to the library. Every other change is shown as a question first.",
    "",
  ].join("\n");
}

/** Removes the theme's colour declarations from `:root` and `.dark`: tokens.css carries the colours. */
function stripColours(css: string, colours: ReadonlySet<string>): string {
  return css.replace(/(^|[\s}])(:root|\.dark)\s*\{([^}]*)\}/g, (_m, lead: string, sel: string, body: string) => {
    const kept = body
      .split(";")
      .filter((d) => {
        const name = /--([A-Za-z0-9_-]+)\s*:/.exec(d)?.[1];
        return name === undefined || !colours.has(name);
      })
      .join(";");
    return `${lead}${sel} {${kept}}`;
  });
}

function gitHead(dir: string): string | null {
  const r = Bun.spawnSync(["git", "-C", dir, "rev-parse", "HEAD"], { stdout: "pipe", stderr: "ignore" });
  return r.exitCode === 0 ? new TextDecoder().decode(r.stdout).trim() : null;
}

function contentType(path: string): PayloadManifest["files"][number]["contentType"] {
  if (path.endsWith(".d.ts")) return "text/plain";
  if (path.endsWith(".json")) return "application/json";
  if (path.endsWith(".md")) return "text/markdown";
  if (path.endsWith(".html")) return "text/html";
  if (path.endsWith(".js")) return "text/javascript";
  if (path.endsWith(".css")) return "text/css";
  return "text/plain";
}

/** Whether `out/payload.json` is a payload manifest a build of `dir` wrote. */
function builtHere(out: string, dir: string): boolean {
  const path = join(out, "payload.json");
  if (!existsSync(path)) return false;
  try {
    const doc = JSON.parse(readFileSync(path, "utf8")) as { schema?: unknown; projectDir?: unknown };
    return doc.schema === SCHEMAS.payload && typeof doc.projectDir === "string" && resolve(doc.projectDir) === resolve(dir);
  } catch {
    return false;
  }
}

async function build(dir: string, out: string, opts:{ namespace: string; title: string | undefined; editing: "code" | "design" }): Promise<number> {
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(opts.namespace)) throw new LinkError("ARGS", `--namespace ${opts.namespace} is not a JS identifier`, 3);
  const configPath = join(dir, ".claude", "designer.json");
  if (!existsSync(configPath)) throw new LinkError("INPUT", `${configPath} is missing; run /designer:create-style init`);
  const config = await read(configPath, "config");
  // Hashed before the sources are read; compared again after bundling, so the manifest names
  // exactly the revision this payload was built from.
  const sourceFiles = projectSnapshot(dir, config);
  const { links } = await readLinks(dir);
  const ts = await loadTypescript();
  const ctx = projectContext(ts, dir, config);
  if ("error" in ctx) throw new LinkError("INPUT", ctx.error);

  // Each linked library component, its stories file, and the stories the preview can render.
  const storiesPaths = listFilesUnder(dir, dir).filter((p) => /\.stories\.[jt]sx?$/.test(p));
  const parsed = storiesPaths.map((p) => {
    const text = readFileSync(join(dir, p), "utf8");
    return { file: parseStoriesFile(ts, { dir, aliases: readAliases(ts, dir) }, p, text), text };
  });
  const components: BuildComponent[] = [];
  const unbuilt: { id: string; reason: string }[] = [];
  for (const link of links.components) {
    const found = parsed.find((s) => s.file.title === link.storyTitle);
    if (found === undefined) {
      unbuilt.push({ id: link.id, reason: `no stories file titled ${link.storyTitle}` });
      continue;
    }
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(link.name)) {
      unbuilt.push({ id: link.id, reason: `${link.name} is not a JS identifier, so it cannot name a component folder` });
      continue;
    }
    const lines = found.text.split("\n");
    const decls = found.file.stories;
    const rendered: BuildComponent["rendered"] = [];
    const skipped: BuildComponent["skipped"] = [];
    decls.forEach((s, i) => {
      const body = lines.slice(s.line - 1, (decls[i + 1]?.line ?? lines.length + 1) - 1).join("\n");
      if (s.pseudo.length > 0) skipped.push({ id: s.id, reason: `pseudo-state story (${s.pseudo.join(", ")}): the preview cannot force a pseudo-class` });
      else if (/\bplay\s*[:(]/.test(body)) skipped.push({ id: s.id, reason: "has a play function" });
      else rendered.push({ id: s.id, exportName: s.exportName });
    });
    components.push({ link, folder: link.name, stories: found.file, storiesPath: found.file.file, rendered, skipped });
  }
  if (components.length === 0) throw new LinkError("INPUT", `no linked component has a stories file (${unbuilt.map((u) => u.reason).join("; ")})`, 3);

  const projectOut = join(out, "project");
  // Only a tree an earlier build wrote is replaced: build writes `payload.json` beside it, naming
  // this project. Any other `project/` directory is the user's.
  if (existsSync(projectOut) && readdirSync(projectOut).length > 0 && !builtHere(out, dir)) {
    throw new LinkError("ARGS", `${projectOut} exists and is not a Design System tree an earlier build of this project wrote; choose another --out`, 3);
  }
  rmSync(projectOut, { recursive: true, force: true });
  mkdirSync(join(projectOut, "components"), { recursive: true });

  // tokens.json, with the link from each folder to its ds id.
  const link: DesignSystemLink = {
    schema: SCHEMAS.link,
    components: Object.fromEntries(components.map((c) => [c.folder, { id: c.link.id, file: c.link.file, stories: c.rendered.map((r) => r.id) }])),
  };
  const date = nowIso();
  const title = opts.title ?? (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: string }).name ?? basename(dir);
  const { tokens, dropped } = buildTokens({
    title,
    themeCss: ctx.themeCss,
    themeFile: ctx.themeFile,
    link,
    componentFiles: Object.fromEntries(components.map((c) => [c.folder, c.link.file])),
    source: { repo: basename(dir), ref: gitHead(dir) },
    date,
  });
  writeFileSync(join(projectOut, "tokens.json"), `${JSON.stringify(tokens, null, 2)}\n`);

  // Previews and READMEs.
  for (const c of components) {
    const folder = join(projectOut, "components", c.folder);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "preview.html"), previewHtml(opts.namespace, c));
    writeFileSync(join(folder, "README.md"), componentReadme(c));
  }
  writeFileSync(join(projectOut, "README.md"), rootReadme(title, opts.namespace, components, ctx.themeFile));

  // bundle.js: the components and their stories files, one IIFE on window.<namespace>.
  const work = mkdtempSync(join(tmpdir(), "designer-ds-build-"));
  try {
    const entry = join(work, "entry.ts");
    const imports: string[] = [];
    const assigns: string[] = [];
    components.forEach((c, i) => {
      imports.push(`import * as C${i} from ${JSON.stringify(join(dir, c.link.file))};`);
      imports.push(`import * as S${i} from ${JSON.stringify(join(dir, c.storiesPath))};`);
      assigns.push(`take(C${i}); stories[${JSON.stringify(c.folder)}] = S${i};`);
    });
    writeFileSync(
      entry,
      `${imports.join("\n")}
const ns: Record<string, unknown> = {};
const stories: Record<string, unknown> = {};
function take(m: Record<string, unknown>) { for (const k of Object.keys(m)) if (/^[A-Z]/.test(k)) ns[k] = m[k]; }
${assigns.join("\n")}
ns.__stories = stories;
const w = window as unknown as Record<string, Record<string, unknown> | undefined>;
w[${JSON.stringify(opts.namespace)}] = Object.assign(w[${JSON.stringify(opts.namespace)}] ?? {}, ns);
`,
    );
    const tsconfig = join(dir, "tsconfig.json");
    const result = await Bun.build({
      entrypoints: [entry],
      format: "iife",
      minify: true,
      target: "browser",
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [reactGlobals, storybookStubs],
      ...(existsSync(tsconfig) ? { tsconfig } : {}),
    });
    if (!result.success) throw new LinkError("BUNDLE", result.logs.map((l) => String(l)).join("\n").slice(0, 4000));
    let js = await (result.outputs[0] as Blob).text();
    // A consumer inlines the bundle in a <script>: neutralise what would end or escape it.
    js = js.replace(/<\/script/gi, "<\\/script").replaceAll("<!--", "\\x3C!--");
    const header = `/* @ds-bundle: ${JSON.stringify({ format: 4, namespace: opts.namespace, components: components.map((c) => ({ name: c.folder })) })} */`;
    writeFileSync(join(projectOut, "components", "bundle.js"), `${header}\n${js.trim()}\n`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  // bundle.css: the project's Tailwind over the library, the stories and the previews; colours stay in tokens.css.
  const colourNames = new Set(tokens.color.tokens.map((t) => t.name));
  const twNode = (await import(Bun.resolveSync("@tailwindcss/node", dir))) as {
    compile: (css: string, o: { base: string; onDependency: (p: string) => void }) => Promise<{ build: (candidates: string[]) => string }>;
    optimize: (css: string, o: { minify: boolean }) => { code: string };
  };
  const oxide = (await import(Bun.resolveSync("@tailwindcss/oxide", dir))) as { Scanner: new (o: object) => { scanFiles: (f: { content: string; extension: string }[]) => string[] } };
  const sources = [
    ...components.flatMap((c) => [c.link.file, c.storiesPath]).map((p) => ({ content: readFileSync(join(dir, p), "utf8"), extension: p.split(".").pop() ?? "tsx" })),
    ...components.map((c) => ({ content: readFileSync(join(projectOut, "components", c.folder, "preview.html"), "utf8"), extension: "html" })),
  ];
  const candidates = new oxide.Scanner({}).scanFiles(sources);
  const compiler = await twNode.compile(stripColours(ctx.themeCss, colourNames), { base: join(dir, dirname(ctx.themeFile)), onDependency: () => {} });
  const css = twNode.optimize(compiler.build(candidates), { minify: false }).code.replace(/<\/style/gi, "<\\/style");
  writeFileSync(join(projectOut, "components", "bundle.css"), css);

  // React for the previews: the plugin's own pinned UMD builds, so the tree renders offline.
  const umd = reactUmdFiles(REACT_VERSION);
  mkdirSync(join(projectOut, "components", "lib"), { recursive: true });
  for (const lib of LIBRARIES) {
    const src = umd[basename(lib.file)];
    if (src === undefined) throw new LinkError("RUNTIME", `no pinned UMD build for ${lib.name}`);
    cpSync(src, join(projectOut, lib.file));
  }

  writeFileSync(
    join(projectOut, "design-system.json"),
    `${JSON.stringify(
      {
        v: 3,
        layout: "files",
        createdOnFiles: { v: 1, at: date },
        title,
        namespace: opts.namespace,
        editing: opts.editing,
        libraries: LIBRARIES,
        sections: {},
        groups: [],
        assetGroups: {},
        blobs: {},
        docs: { readme: "project/README.md", sections: [] },
        lastChange: { by: "designer", at: date, via: "designer design-link build", note: `Built from ${basename(dir)}${tokens.meta.ref === null ? "" : ` at ${String(tokens.meta.ref).slice(0, 12)}`}` },
      },
      null,
      2,
    )}\n`,
  );

  // The format rules, then the payload manifest.
  const errors = [...checkTokens(tokens), ...checkFiles(projectOut, opts.namespace)];
  const files = systemFiles(projectOut).map((p) => {
    const abs = join(projectOut, p);
    return { path: `project/${p}`, bytes: statSync(abs).size, sha256: fileSha(abs), contentType: contentType(p) };
  });
  const movedWhileBuilding = snapshotDiff(sourceFiles, projectSnapshot(dir, config));
  if (movedWhileBuilding.length > 0) throw new LinkError("CHANGED_WHILE_BUILDING", `${movedWhileBuilding.join(", ")} changed while the payload was built; build again once edits stop`, 3);
  const manifest: PayloadManifest = { schema: SCHEMAS.payload, builtAt: date, projectDir: dir, payloadSha256: payloadSha(files), editing: opts.editing, namespace: opts.namespace, files, sourceFiles };
  write(join(out, "payload.json"), "payload", manifest);
  const bytes = files.reduce((n, f) => n + f.bytes, 0);
  return emit(errors.length > 0 ? 3 : 0, {
    status: errors.length > 0 ? "format-errors" : "ok",
    command: "build",
    out: projectOut,
    payload: join(out, "payload.json"),
    payloadSha256: manifest.payloadSha256,
    files: files.length,
    bytes,
    calls: Math.max(1, Math.ceil(bytes / (16 * 1024 * 1024))),
    components: components.map((c) => ({ folder: c.folder, id: c.link.id, stories: c.rendered.length, skipped: c.skipped })),
    unbuilt,
    dropped,
    notes: [],
    errors,
  });
}

// ---------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------

function check(tree: string): number {
  const projectDir = projectOf(tree);
  const errors = [...checkTokens(readTokens(projectDir)), ...checkFiles(projectDir, namespaceOf(projectDir))];
  return emit(errors.length > 0 ? 3 : 0, { status: errors.length > 0 ? "format-errors" : "ok", command: "check", tree: projectDir, files: systemFiles(projectDir).length, errors });
}

// ---------------------------------------------------------------------------
// Rendering previews offline
// ---------------------------------------------------------------------------

/** Properties recorded per story instance: what a design edit changes. */
const RENDER_PROPERTIES: readonly Property[] = PROPERTIES.filter((p) =>
  [
    "color",
    "background-color",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "gap",
    "border-top-width",
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-right-radius",
    "border-bottom-left-radius",
    "font-size",
    "font-weight",
    "line-height",
    "box-shadow",
  ].includes(p),
);

/** A component folder name, as `build` writes them and a read-back tree may hold. */
const COMPONENT_FOLDER = /^[A-Za-z0-9_$-]+$/;

/** A library file a tree may declare: a plain `.js` file directly under `components/lib/`. */
const LIBRARY_FILE = /^components\/lib\/[A-Za-z0-9._-]+\.js$/;

/**
 * `rel` inside `projectDir` as a regular file, symlinks resolved; null when it does not exist.
 * A path resolving outside the tree is an input error: a read-back tree is remote content, so
 * its paths decide nothing outside it.
 */
function containedFile(projectDir: string, rel: string): string | null {
  if (rel.includes("\0") || isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) throw new LinkError("INPUT", `${rel} is not a path inside the tree`);
  const root = realpathSync(projectDir);
  const abs = join(root, rel);
  if (!existsSync(abs)) return null;
  const real = realpathSync(abs);
  const back = relative(root, real);
  if (back === "" || back.startsWith("..") || isAbsolute(back)) throw new LinkError("INPUT", `${rel} resolves outside the tree`);
  if (!statSync(real).isFile()) throw new LinkError("INPUT", `${rel} is not a regular file`);
  return real;
}

/** One segment of a path a Design System may hold: no separators, no `.` or `..`. */
const TREE_SEGMENT = /^[A-Za-z0-9_$@+=,~ .-]+$/;

/**
 * The local destination of each remote Design System path, decided before any byte is written.
 * A path is accepted only as plain relative segments under `project/`; its destination must stay
 * under `<readDir>/project/` once every existing ancestor's symlinks are resolved, and must not
 * itself be a symlink. Anything else is refused, never rewritten into an accepted path.
 */
function readDestinations(readDir: string, paths: readonly string[]): { approved: { path: string; dest: string }[]; refused: { path: string; reason: string }[] } {
  const approved: { path: string; dest: string }[] = [];
  const refused: { path: string; reason: string }[] = [];
  mkdirSync(join(readDir, "project"), { recursive: true });
  const root = realpathSync(join(readDir, "project"));
  for (const path of paths) {
    const rel = path.replace(/^project\//, "");
    const segments = rel.split("/");
    if (rel === "" || rel.includes("\0") || rel.includes("\\") || isAbsolute(rel)) {
      refused.push({ path, reason: "not a relative path" });
      continue;
    }
    const bad = segments.find((s) => s === "." || s === ".." || s.startsWith("-") || !TREE_SEGMENT.test(s));
    if (bad !== undefined) {
      refused.push({ path, reason: `segment ${JSON.stringify(bad)} is not a plain file or folder name` });
      continue;
    }
    const dest = join(root, ...segments);
    let ancestor = dirname(dest);
    // The nearest ancestor that is on disk, a dangling symlink included: existsSync would step
    // over one, and a later write through it would land wherever it points.
    const onDisk = (p: string): boolean => {
      try {
        lstatSync(p);
        return true;
      } catch {
        return false;
      }
    };
    while (!onDisk(ancestor)) ancestor = dirname(ancestor);
    let real: string;
    try {
      real = realpathSync(ancestor);
    } catch {
      refused.push({ path, reason: "a dangling symlink is on the path" });
      continue;
    }
    const back = relative(root, real);
    if (back.startsWith("..") || isAbsolute(back)) {
      refused.push({ path, reason: "resolves outside the read directory" });
      continue;
    }
    // lstat, not existsSync: existsSync follows the link and reports a dangling one as absent.
    let destIsLink = false;
    try {
      destIsLink = lstatSync(dest).isSymbolicLink();
    } catch {
      destIsLink = false; // nothing there yet
    }
    if (destIsLink) {
      refused.push({ path, reason: "the destination is a symlink" });
      continue;
    }
    approved.push({ path, dest });
  }
  return { approved, refused };
}

/**
 * The remote paths reach `paths` as argv, so a path shaped like an option must never be read as
 * one: every option comes before `--`, and every path after it, where the parser reads no
 * options. A missing `--`, or a path before it, is refused before any directory is touched.
 */
function pathsArgvProblem(tokens: readonly { kind: string; index: number }[]): string | null {
  const terminator = tokens.find((t) => t.kind === "option-terminator");
  if (terminator === undefined) return "the paths must follow --";
  // The first positional is the subcommand; any other one before `--` is a path read as argv
  // alongside the options, where a later option could still change what the paths mean.
  const positionals = tokens.filter((t) => t.kind === "positional");
  if (positionals.some((t) => t !== positionals[0] && t.index < terminator.index)) return "a path comes before --";
  return null;
}

function paths(readDir: string, list: readonly string[]): number {
  const { approved, refused } = readDestinations(resolve(readDir), list);
  if (refused.length > 0) return emit(3, { status: "refused", command: "paths", approved, refused });
  return emit(0, { status: "ok", command: "paths", approved });
}

/**
 * One preview as a standalone page: tokens.css, bundle.css, the libraries and bundle.js inlined
 * into its head. A library is read from `components/lib/` inside the tree, or from the plugin's
 * pinned copy when the tree lacks it and names the pinned version.
 */
function standalonePage(projectDir: string, component: string, tokens: DsTokens): string {
  if (!COMPONENT_FOLDER.test(component)) throw new LinkError("INPUT", `${component} is not a component folder name`);
  const preview = containedFile(projectDir, join("components", component, "preview.html"));
  if (preview === null) throw new LinkError("INPUT", `${join(projectDir, "components", component, "preview.html")} does not exist`);
  const html = readFileSync(preview, "utf8");
  const indexFile = containedFile(projectDir, "design-system.json");
  const index = indexFile === null ? {} : (JSON.parse(readFileSync(indexFile, "utf8")) as { libraries?: unknown });
  const declared = Array.isArray(index.libraries) ? (index.libraries as { file?: unknown; version?: unknown }[]) : LIBRARIES;
  const pinned = new Map(LIBRARIES.map((l) => [l.file, l]));
  let umd: Record<string, string> | null = null;
  const libs = declared.map((l) => {
    if (typeof l.file !== "string" || !LIBRARY_FILE.test(l.file)) throw new LinkError("INPUT", `design-system.json names library file ${JSON.stringify(l.file)}; only a .js file under components/lib/ is read`);
    const inTree = containedFile(projectDir, l.file);
    if (inTree !== null) return inTree;
    const known = pinned.get(l.file);
    if (known === undefined || l.version !== known.version) throw new LinkError("INPUT", `rendering offline needs ${l.file}, which the tree lacks, and the plugin has no copy of that version`);
    umd ??= reactUmdFiles(REACT_VERSION);
    const copy = umd[basename(known.file)];
    if (copy === undefined || !existsSync(copy)) throw new LinkError("INPUT", `rendering offline needs ${l.file}, and the plugin's copy is missing; run doctor.ts --fix`);
    return copy;
  });
  const bundleJs = containedFile(projectDir, join("components", "bundle.js"));
  if (bundleJs === null) throw new LinkError("INPUT", `${join(projectDir, "components", "bundle.js")} does not exist; read components/bundle.js from the Design System first`);
  const bundleCss = containedFile(projectDir, join("components", "bundle.css"));
  const css = `${compileTokensCss(tokens)}\n${bundleCss === null ? "" : readFileSync(bundleCss, "utf8")}`.replace(/<\/style/gi, "<\\/style");
  const scripts = [...libs.map((f) => readFileSync(f, "utf8")), readFileSync(bundleJs, "utf8")]
    .map((s) => `<script>${s.replace(/<\/script/gi, "<\\/script")}</script>`)
    .join("\n");
  const inject = `<style>${css}</style>\n${scripts}\n`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}\n${inject}`) : `${inject}${html}`;
}

function componentFolders(projectDir: string): string[] {
  const dir = join(projectDir, "components");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, "preview.html")) && e.name !== "Cover")
    .map((e) => e.name)
    .sort();
}

/**
 * Every story instance's recorded properties, rendering the tree's previews against `tokens`
 * (the baseline's tokens when reading back, so a token edit is reported once, as a token).
 */
async function renderComponents(projectDir: string, tokens: DsTokens): Promise<ComponentValue[]> {
  const work = mkdtempSync(join(tmpdir(), "designer-ds-render-"));
  const out: ComponentValue[] = [];
  try {
    for (const folder of componentFolders(projectDir)) {
      const path = join(work, `${folder}.html`);
      writeFileSync(path, standalonePage(projectDir, folder, tokens));
      const url = pathToFileURL(path);
      const session = await openCaptureSession(
        { trust: "offline", input: { kind: "html", path, url }, contract: { viewport: { width: 1280, height: 800 }, dpr: 1, colorScheme: "light", reducedMotion: "reduce" } },
        isLoopbackHost,
      );
      try {
        await session.page.goto(url.href, { waitUntil: "load" });
        await session.page.waitForSelector("[data-ds-story]", { timeout: 5000 }).catch(() => {});
        const rows = (await session.page.evaluate((props: string[]) => {
          const rowsOut: { dsId: string; story: string; instance: number; values: Record<string, string> }[] = [];
          for (const w of Array.from(document.querySelectorAll("[data-ds-story]"))) {
            const el = w.firstElementChild;
            if (el === null) continue;
            const cs = getComputedStyle(el);
            const values: Record<string, string> = {};
            for (const p of props) values[p] = cs.getPropertyValue(p);
            rowsOut.push({
              dsId: w.closest("[data-ds-id]")?.getAttribute("data-ds-id") ?? "",
              story: w.getAttribute("data-ds-story") ?? "",
              instance: Number(w.getAttribute("data-ds-instance") ?? "0"),
              values,
            });
          }
          return rowsOut;
        }, [...RENDER_PROPERTIES])) as { dsId: string; story: string; instance: number; values: Record<string, string> }[];
        for (const r of rows) {
          if (r.dsId === "" || r.story === "") continue;
          for (const p of RENDER_PROPERTIES) out.push({ key: { kind: "component", dsId: r.dsId, story: r.story, instance: r.instance, property: p }, value: r.values[p] ?? "" });
        }
      } finally {
        await session.close();
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return out;
}

function byKey<T extends { key: Parameters<typeof keyString>[0] }>(list: readonly T[]): Map<string, T> {
  return new Map(list.map((v) => [keyString(v.key), v]));
}

// ---------------------------------------------------------------------------
// snapshot / parse
// ---------------------------------------------------------------------------

async function snapshotOf(projectDir: string, render: boolean): Promise<DesignSnapshot> {
  const tokens = readTokens(projectDir);
  const flat = flattenTokens(tokens);
  return {
    schema: SCHEMAS.snapshot,
    publishedSha256: treeSha(projectDir),
    takenAt: nowIso(),
    tokens: [...flat.values.values()].map((v) => ({ key: v.key, value: v.value })),
    components: render ? (await renderComponents(projectDir, tokens)).map((v) => ({ key: v.key, value: v.value })) : [],
    files: fileDigests(projectDir),
  };
}

/** Path under `project/` → sha256 of every Design System file in the tree. */
function fileDigests(projectDir: string): Record<string, string> {
  return Object.fromEntries(systemFiles(projectDir).map((p) => [p, fileSha(join(projectDir, p))]));
}

async function snapshot(tree: string, outPath: string, render: boolean): Promise<number> {
  const snap = await snapshotOf(projectOf(tree), render);
  write(outPath, "snapshot", snap);
  return emit(0, { status: "ok", command: "snapshot", out: outPath, publishedSha256: snap.publishedSha256, tokens: snap.tokens.length, components: snap.components.length });
}

/** The baseline: a snapshot file, or a tree (snapshotted now). Its tokens document when it is a tree. */
async function baselineOf(path: string, render: boolean): Promise<{ snap: DesignSnapshot; tokens: DsTokens | null }> {
  if (statSync(path).isFile()) return { snap: await read(path, "snapshot"), tokens: null };
  const projectDir = projectOf(path);
  return { snap: await snapshotOf(projectDir, render), tokens: readTokens(projectDir) };
}

/** A DsTokens document carrying a snapshot's token values, for rendering against the baseline's tokens. */
function tokensFromSnapshot(snap: DesignSnapshot, like: DsTokens): DsTokens {
  const values = byKey(snap.tokens);
  const copy = JSON.parse(JSON.stringify(like)) as DsTokens;
  for (const c of copy.color.tokens) {
    const themed: Record<string, string> = {};
    for (const th of copy.color.themes) {
      const v = values.get(keyString({ kind: "token", group: "color", name: c.name, theme: th.id, field: null }));
      if (v !== undefined) themed[th.id] = v.value;
    }
    if (Object.keys(themed).length > 0) c.value = themed;
  }
  return copy;
}

function tokenEntries(base: ReadonlyMap<string, TokenValue>, next: FlatTokens): ChangeEntry[] {
  return diffValues(base, next.values).map((d) => ({ ...d, resolved: resolveTokenChange(d.key, d.before, d.after) }));
}

interface Classified {
  remote: ChangeEntry[];
  screenOnly: ChangeEntry[];
  unknown: ChangeEntry[];
}

function classify(tokenChanges: readonly ChangeEntry[], componentDiffs: { key: ComponentKey; before: string | null; after: string | null }[], read: ReadonlyMap<string, ComponentValue>, flat: FlatTokens): Classified {
  const out: Classified = { remote: [], screenOnly: [], unknown: [] };
  for (const t of tokenChanges) (t.resolved === null ? out.unknown : out.remote).push(t);
  const { componentLevel, screenOnly } = splitComponentChanges(componentDiffs, read);
  for (const c of componentLevel) {
    const resolved = c.after === null ? null : resolveComponentValue(c.key.property, c.after, flat, "light");
    (resolved === null ? out.unknown : out.remote).push({ ...c, resolved });
  }
  for (const c of screenOnly) out.screenOnly.push({ ...c, resolved: c.after === null ? null : resolveComponentValue(c.key.property, c.after, flat, "light") });
  return out;
}

/** Files of a read that differ from the baseline tree but carry no design value. */
function ignoredFiles(readDir: string, baseDir: string | null): { path: string; reason: string }[] {
  if (baseDir === null) return [];
  const out: { path: string; reason: string }[] = [];
  const base = new Set(systemFiles(baseDir));
  for (const p of systemFiles(readDir)) {
    const changed = !base.has(p) || fileSha(join(readDir, p)) !== fileSha(join(baseDir, p));
    if (!changed) continue;
    if (p.endsWith("README.md")) out.push({ path: p, reason: "README regenerated by the page (generated sections)" });
    else if (p === "design-system.json") out.push({ path: p, reason: "index rewritten by the page" });
  }
  return out;
}

/**
 * Files of a read that were added, changed or deleted against the baseline's file digests, other
 * than the ones read whole: tokens.json is read as tokens, and READMEs and the index are the
 * page's own rewrites. A changed component file is listed even when the rendered diff measured
 * a property of that component: one file can carry a measured radius edit and an unmeasured
 * label edit, and a measured property says nothing about the rest of the file.
 */
function unreadFiles(readDir: string, baseFiles: Readonly<Record<string, string>>): string[] {
  const changed = snapshotDiff(baseFiles, fileDigests(readDir));
  return changed.filter((p) => !(p === "tokens.json" || p.endsWith("README.md") || p === "design-system.json"));
}

async function parse(readTree: string, baselinePath: string, outPath: string, localTree: string | undefined, render: boolean): Promise<number> {
  const readDir = projectOf(readTree);
  const { snap, tokens: baseTokensDoc } = await baselineOf(resolve(baselinePath), render);
  const baseDir = statSync(resolve(baselinePath)).isDirectory() ? projectOf(baselinePath) : null;
  const baseTokens = byKey(snap.tokens);
  const baseComponents = byKey(snap.components);

  const readTokensDoc = readTokens(readDir);
  const readFlat = flattenTokens(readTokensDoc, "tokens.json");
  const remoteTokens = tokenEntries(baseTokens, readFlat);
  let remoteComponents: { key: ComponentKey; before: string | null; after: string | null }[] = [];
  let readRendered = new Map<string, ComponentValue>();
  if (render) {
    if (snap.components.length === 0) throw new LinkError("INPUT", "the baseline snapshot has no rendered components; snapshot it with --render");
    // Render the read's previews against the baseline's tokens: a token edit is a token change only.
    const against = tokensFromSnapshot(snap, baseTokensDoc ?? readTokensDoc);
    readRendered = byKey(await renderComponents(readDir, against));
    remoteComponents = diffValues(baseComponents, readRendered);
  }
  const remote = classify(remoteTokens, remoteComponents, readRendered, readFlat);

  let local: ChangeEntry[] = [];
  if (localTree !== undefined) {
    const localDir = projectOf(localTree);
    const localTokensDoc = readTokens(localDir);
    const localFlat = flattenTokens(localTokensDoc);
    local = tokenEntries(baseTokens, localFlat);
    if (render) {
      const localRendered = byKey(await renderComponents(localDir, tokensFromSnapshot(snap, baseTokensDoc ?? localTokensDoc)));
      local.push(...diffValues(baseComponents, localRendered).map((d) => ({ ...d, resolved: d.after === null ? null : resolveComponentValue(d.key.property, d.after, localFlat, "light") })));
    }
  }
  const conflicts = findConflicts([...remote.remote, ...remote.screenOnly, ...remote.unknown], local);
  const conflictKeys = new Set(conflicts.map((c) => keyString(c.key)));
  const notConflicting = (e: ChangeEntry) => !conflictKeys.has(keyString(e.key));

  const changes: ChangesFile = {
    schema: SCHEMAS.changes,
    artifactVersion: treeSha(readDir),
    baseline: snap.publishedSha256,
    readAt: nowIso(),
    remote: remote.remote.filter(notConflicting),
    local: local.filter(notConflicting),
    conflicts,
    screenOnly: remote.screenOnly.filter(notConflicting),
    unknown: remote.unknown.filter(notConflicting),
    ignored: [...readFlat.notes, ...ignoredFiles(readDir, baseDir)],
  };
  write(outPath, "changes", changes);
  const unread = unreadFiles(readDir, baseDir === null ? snap.files : fileDigests(baseDir));
  return emit(0, {
    status: "ok",
    command: "parse",
    out: outPath,
    artifactVersion: changes.artifactVersion,
    baseline: changes.baseline,
    counts: { remote: changes.remote.length, local: changes.local.length, conflicts: conflicts.length, screenOnly: changes.screenOnly.length, unknown: changes.unknown.length, ignored: changes.ignored.length },
    remote: changes.remote.map((e) => ({ key: keyString(e.key), before: e.before, after: e.after })),
    unread,
    notes: unread.length > 0 ? ["files changed on the page; only the measured values under remote were interpreted, and a publish overwrites every other edit in them"] : [],
  });
}

// ---------------------------------------------------------------------------
// rebase / prepublish / record
// ---------------------------------------------------------------------------

/**
 * The apply records of every round, merged in the order given. A later record's entry for a key
 * replaces an earlier one, so a key applied in any round stays applied unless a later round
 * skipped it.
 */
async function readApplies(paths: readonly string[]): Promise<ApplyFile["entries"]> {
  return [...(await readApplyDecisions(paths)).values()];
}

/** An apply entry with the remote value it accepted; `undefined` when its source cannot be read. */
type ApplyDecision = ApplyFile["entries"][number] & { value: string | null | undefined };

/**
 * The merged apply entries, each tied to the remote value its round accepted: the value the
 * key had in the changes or rebase file the apply record names. A later remote edit to the
 * same key then reads as a different value, not as already applied.
 */
async function readApplyDecisions(paths: readonly string[]): Promise<Map<string, ApplyDecision>> {
  const merged = new Map<string, ApplyDecision>();
  for (const p of paths) {
    const doc = await read(p, "apply");
    const values = await acceptedValues(isAbsolute(doc.changes) ? doc.changes : resolve(dirname(p), doc.changes));
    for (const e of doc.entries) {
      const k = keyString(e.key);
      merged.set(k, { ...e, value: values === null ? undefined : values.has(k) ? values.get(k) : undefined });
    }
  }
  return merged;
}

/** Key → remote value of a `designer.changes/1` or `designer.rebase/1` file; null when unreadable. */
async function acceptedValues(path: string): Promise<Map<string, string | null> | null> {
  let schema: unknown;
  try {
    schema = (JSON.parse(readFileSync(path, "utf8")) as { schema?: unknown }).schema;
  } catch {
    return null;
  }
  const out = new Map<string, string | null>();
  if (schema === SCHEMAS.changes) {
    const c = await read(path, "changes");
    for (const e of allRemote(c)) out.set(keyString(e.key), e.after);
    for (const x of c.conflicts) out.set(keyString(x.key), x.remote);
  } else if (schema === SCHEMAS.rebase) {
    const r = await read(path, "rebase");
    for (const e of [...r.newRemote, ...r.unchanged]) out.set(keyString(e.key), e.after);
    for (const x of r.conflicts) out.set(keyString(x.key), x.remote);
  } else {
    return null;
  }
  return out;
}

async function rebase(firstPath: string, secondPath: string, applyPaths: readonly string[], outPath: string): Promise<number> {
  const first = await read(firstPath, "changes");
  const second = await read(secondPath, "changes");
  if (first.baseline !== second.baseline) throw new LinkError("INPUT", `the two reads have different baselines (${first.baseline.slice(0, 12)} and ${second.baseline.slice(0, 12)}); parse both against the same snapshot`, 3);
  const r = rebaseChanges(first, second, await readApplies(applyPaths));
  const doc: RebaseFile = { schema: SCHEMAS.rebase, first: resolve(firstPath), second: resolve(secondPath), ...r };
  write(outPath, "rebase", doc);
  return emit(0, { status: "ok", command: "rebase", out: outPath, counts: { newRemote: r.newRemote.length, conflicts: r.conflicts.length, unchanged: r.unchanged.length } });
}

interface PrepublishInputs {
  changes: string | undefined;
  /** Every round's apply record, in round order. */
  apply: readonly string[];
  read: string | undefined;
  verify: string;
  iteration: string;
  /** The run directory the verification belongs to; default the directory holding `verify`. */
  run: string;
  /** Also write the `designer.prepublish/1` report here. */
  out: string | undefined;
}

async function prepublish(builtTree: string, opts: PrepublishInputs): Promise<number> {
  const out = resolve(builtTree);
  const projectDir = projectOf(out);
  const manifestPath = existsSync(join(out, "payload.json")) ? join(out, "payload.json") : join(dirname(projectDir), "payload.json");
  if (!existsSync(manifestPath)) throw new LinkError("INPUT", `${manifestPath} is missing; prepublish checks a build output`);
  const manifest = await read(manifestPath, "payload");
  const changes = opts.changes === undefined ? null : await read(opts.changes, "changes");
  const failures: string[] = [];

  // 0. Verification passed for this iteration, and the project tree has not moved since.
  const verifyDoc = await read(opts.verify, "verify");
  for (const r of staleReasons(verifyDoc, opts.iteration, opts.run, opts.verify)) failures.push(`verify.json: ${r}`);
  if (verifyDoc.verdict !== "PASS") failures.push(`verify.json: verdict ${verifyDoc.verdict}; only a passing verification publishes`);
  const config = await read(join(manifest.projectDir, ".claude", "designer.json"), "config");
  const moved = filesChangedSince(manifest.projectDir, config, opts.verify);
  for (const f of moved) failures.push(`${f} changed after verification measured (${verifyDoc.measuredAt}); verify again`);
  // The payload was built from the revision verification measured, not an earlier or later one.
  const seal = readSeal(opts.verify);
  if (typeof seal !== "string") {
    if (resolve(seal.projectDir) !== resolve(manifest.projectDir)) failures.push(`payload.json was built from ${manifest.projectDir}, verification measured ${seal.projectDir}`);
    for (const f of snapshotDiff(seal.files, manifest.sourceFiles)) failures.push(`${f} differs between the payload's build and what verification measured; build again`);
  }

  // 1. The payload is the one built: no file moved since.
  const now = new Map(systemFiles(projectDir).map((p) => [`project/${p}`, fileSha(join(projectDir, p))]));
  for (const f of manifest.files) if (now.get(f.path) !== f.sha256) failures.push(`${f.path} changed since build`);
  for (const p of now.keys()) if (!manifest.files.some((f) => f.path === p)) failures.push(`${p} is not in payload.json`);

  // 2. Every applied token value is in the payload.
  const flat = flattenTokens(readTokens(projectDir));
  const remoteByKey = byKey(changes === null ? [] : [...changes.remote, ...changes.screenOnly, ...changes.unknown]);
  const applyEntries = await readApplies(opts.apply);
  const applied = applyEntries.filter((e) => e.outcome === "applied");
  const unchecked: string[] = [];
  for (const a of applied) {
    const k = keyString(a.key);
    if (a.key.kind !== "token") {
      unchecked.push(k);
      continue;
    }
    const want = remoteByKey.get(k)?.after ?? null;
    const have = flat.values.get(k)?.value ?? null;
    if (want !== null && have !== want) failures.push(`applied ${k} = ${want}, but the payload has ${have ?? "no value"}`);
  }

  // 3. The artifact is still at the version the changes were read from.
  let currentVersion: string | null = null;
  if (opts.read !== undefined) {
    if (changes === null) throw new LinkError("INPUT", "--read compares against the read --changes came from; pass --changes too");
    currentVersion = treeSha(projectOf(opts.read));
    if (currentVersion !== changes.artifactVersion) failures.push(`the artifact moved since the read: ${changes.artifactVersion.slice(0, 12)} → ${currentVersion.slice(0, 12)}; read again, parse, and rebase`);
  }

  // 4. Remote edits the project did not take: this publish overwrites them. Listed, never refused.
  const reverted = changes === null ? [] : revertedEdits(changes, await readApplyDecisions(opts.apply), flat);

  const report: PrepublishReport = {
    schema: SCHEMAS.prepublish,
    status: failures.length > 0 ? "refused" : "ok",
    payloadSha256: manifest.payloadSha256,
    verify: { file: resolve(opts.verify), iteration: verifyDoc.iteration, verdict: verifyDoc.verdict, measuredAt: verifyDoc.measuredAt, changedSince: moved },
    applied: applied.length,
    versionChecked: currentVersion !== null,
    failures,
    unchecked: unchecked.length > 0 ? { keys: unchecked, why: "component values are checked by snapshot --render after the publish" } : null,
    reverted,
  };
  // Validated before it is printed or written, so the command never reads a malformed report.
  const text = serialiseDocument("prepublish", report);
  if (opts.out !== undefined) {
    mkdirSync(dirname(opts.out), { recursive: true });
    writeFileSync(opts.out, text);
  }
  process.stdout.write(text);
  return failures.length > 0 ? 3 : 0;
}

/**
 * Every remote-side entry of a read (remote, conflicts, screen-only, unknown) with no `applied`
 * apply entry for the value the read now shows. An entry applied in an earlier round at another
 * value is listed: the page changed it again and this publish overwrites that edit. A token
 * whose payload value already equals the remote one is not overwritten, so it is not listed.
 */
function revertedEdits(changes: ChangesFile, decisions: ReadonlyMap<string, ApplyDecision>, flat: FlatTokens): RevertedEdit[] {
  const candidates: { origin: RevertedOrigin; key: ChangeKey; remote: string | null }[] = [
    ...changes.remote.map((e) => ({ origin: "remote" as const, key: e.key, remote: e.after })),
    ...changes.conflicts.map((c) => ({ origin: "conflicts" as const, key: c.key, remote: c.remote })),
    ...changes.screenOnly.map((e) => ({ origin: "screenOnly" as const, key: e.key, remote: e.after })),
    ...changes.unknown.map((e) => ({ origin: "unknown" as const, key: e.key, remote: e.after })),
  ];
  const out: RevertedEdit[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const id = keyString(c.key);
    if (seen.has(id)) continue;
    seen.add(id);
    const decision = decisions.get(id);
    const appliedHere = decision?.outcome === "applied" && (decision.value === undefined || decision.value === c.remote);
    if (appliedHere) continue;
    const published = c.key.kind === "token" ? (flat.values.get(id)?.value ?? null) : null;
    if (c.key.kind === "token" && published !== null && published === c.remote) continue;
    const reason =
      decision === undefined
        ? "not applied: no entry in the apply record"
        : decision.outcome === "applied"
          ? `applied at ${decision.value ?? "no value"} in an earlier round; the page changed it again`
          : `skipped: ${decision.reason ?? "no reason given"}`;
    out.push({ key: c.key, id, origin: c.origin, remote: c.remote, published, reason });
  }
  return out;
}

const SNAPSHOT_DIR = join(".claude", "design-snapshots");

async function record(builtTree: string, dir: string, url: string, version: string | undefined, render: boolean): Promise<number> {
  const projectDir = projectOf(builtTree);
  const manifestPath = join(dirname(projectDir), "payload.json");
  const manifest = existsSync(manifestPath) ? await read(manifestPath, "payload") : null;
  const snap = await snapshotOf(projectDir, render);
  if (manifest !== null && manifest.payloadSha256 !== snap.publishedSha256) throw new LinkError("INPUT", `${projectDir} is not the payload in ${manifestPath} (files changed since build)`, 3);
  const { path: linksPath, links } = await readLinks(dir);
  const snapDir = join(dir, SNAPSHOT_DIR);
  const snapRel = toPosix(join(SNAPSHOT_DIR, `${snap.publishedSha256}.json`));
  write(join(dir, snapRel), "snapshot", snap);
  const previous = links.artifact?.snapshot !== undefined && links.artifact?.snapshot !== null && links.artifact.snapshot !== snapRel ? links.artifact.snapshot : (links.artifact?.previousSnapshot ?? null);
  const keep = new Set([basename(snapRel), ...(previous === null ? [] : [basename(previous)])]);
  const removed: string[] = [];
  for (const f of readdirSync(snapDir)) {
    if (f.endsWith(".json") && !keep.has(f)) {
      rmSync(join(snapDir, f));
      removed.push(f);
    }
  }
  const tokens = readTokens(projectDir);
  const folders: DesignSystemLink["components"] = tokens.meta.designer?.components ?? {};
  const at = nowIso();
  const next: LinksManifest = {
    ...links,
    artifact: {
      url,
      kind: "design-system",
      editing: manifest?.editing ?? "code",
      publishedAt: at,
      publishedSha256: snap.publishedSha256,
      artifactVersion: version ?? null,
      snapshot: snapRel,
      previousSnapshot: previous,
    },
    components: links.components.map((c) => {
      const folder = Object.entries(folders).find(([, v]) => v.id === c.id)?.[0];
      return folder === undefined ? c : { ...c, claudeDesign: { folder: `components/${folder}`, lastSeen: at } };
    }),
  };
  write(linksPath, "links", next);
  return emit(0, { status: "ok", command: "record", snapshot: snapRel, previousSnapshot: previous, removed, kept: [...keep], links: linksPath, components: snap.components.length });
}

// ---------------------------------------------------------------------------
// artboard
// ---------------------------------------------------------------------------

function artboard(tree: string, component: string, outPath: string, url: string | undefined): number {
  const projectDir = projectOf(tree);
  const html = standalonePage(projectDir, component, readTokens(projectDir));
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, html);
  const sidecar: SourceSidecar = { schema: SCHEMAS.source, origin: "claude-design", artifactUrl: url ?? null, artboard: `components/${component}/preview.html`, trust: "offline" };
  const sidecarFile = join(dirname(outPath), `${basename(outPath).replace(/\.html?$/, "")}.source.json`);
  write(sidecarFile, "source", sidecar);
  return emit(0, { status: "ok", command: "artboard", out: outPath, sidecar: sidecarFile, bytes: Buffer.byteLength(html) });
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      tokens: true,
      options: {
        help: { type: "boolean", short: "h" },
        project: { type: "string" },
        out: { type: "string" },
        name: { type: "string" },
        file: { type: "string" },
        "story-title": { type: "string" },
        id: { type: "string" },
        reason: { type: "string" },
        namespace: { type: "string" },
        title: { type: "string" },
        editing: { type: "string" },
        render: { type: "boolean" },
        baseline: { type: "string" },
        local: { type: "string" },
        first: { type: "string" },
        second: { type: "string" },
        apply: { type: "string", multiple: true },
        changes: { type: "string" },
        read: { type: "string" },
        url: { type: "string" },
        version: { type: "string" },
        verify: { type: "string" },
        iteration: { type: "string" },
        run: { type: "string" },
        "read-dir": { type: "string" },
      },
    });
  } catch (e) {
    process.stderr.write(`design-link.ts: ${(e as Error).message}\n\n${HELP}`);
    return 1;
  }
  const { values: v, positionals } = parsed;
  if (v.help === true) {
    process.stdout.write(HELP);
    return 0;
  }
  const usage = (msg: string): number => {
    process.stderr.write(`design-link.ts: ${msg}\n\n${HELP}`);
    return 1;
  };
  const [command, ...rest] = positionals;
  const dir = resolve(v.project ?? process.cwd());
  const render = v.render === true;
  try {
    switch (command) {
      case "assign":
        if (v.name === undefined || v.file === undefined || v["story-title"] === undefined) return usage("assign needs --name, --file and --story-title");
        return await assign(dir, v.name, v.file, v["story-title"], v.id);
      case "retire":
        if (rest[0] === undefined || v.reason === undefined) return usage("retire needs <ds:id> and --reason");
        return await retire(dir, rest[0], v.reason);
      case "validate":
        return await validate(dir);
      case "build": {
        if (v.out === undefined || v.project === undefined) return usage("build needs --project and --out");
        const editing = v.editing ?? "code";
        if (editing !== "code" && editing !== "design") return usage("--editing is code or design");
        return await build(dir, resolve(v.out), { namespace: v.namespace ?? "DesignSystem", title: v.title, editing });
      }
      case "check":
        if (rest[0] === undefined) return usage("check needs <tree>");
        return check(rest[0]);
      case "snapshot":
        if (rest[0] === undefined || v.out === undefined) return usage("snapshot needs <tree> and --out");
        return await snapshot(rest[0], resolve(v.out), render);
      case "parse":
        if (rest[0] === undefined || v.baseline === undefined || v.out === undefined) return usage("parse needs <read tree>, --baseline and --out");
        return await parse(rest[0], v.baseline, resolve(v.out), v.local, render);
      case "rebase":
        if (v.first === undefined || v.second === undefined || v.out === undefined) return usage("rebase needs --first, --second and --out");
        return await rebase(v.first, v.second, v.apply ?? [], resolve(v.out));
      case "prepublish": {
        if (rest[0] === undefined || v.verify === undefined || v.iteration === undefined) return usage("prepublish needs <built tree>, --verify and --iteration");
        if (!/^\d+-[0-9a-f]{8}$/.test(v.iteration)) return usage("--iteration is the round's nonce <n>-<8 hex>");
        const verifyPath = resolve(v.verify);
        return await prepublish(rest[0], { changes: v.changes, apply: v.apply ?? [], read: v.read, verify: verifyPath, iteration: v.iteration, run: resolve(v.run ?? dirname(verifyPath)), out: v.out === undefined ? undefined : resolve(v.out) });
      }
      case "record":
        if (rest[0] === undefined || v.project === undefined || v.url === undefined) return usage("record needs <built tree>, --project and --url");
        return await record(rest[0], dir, v.url, v.version, render);
      case "artboard":
        if (rest[0] === undefined || rest[1] === undefined || v.out === undefined) return usage("artboard needs <tree>, <Component> and --out");
        return artboard(rest[0], rest[1], resolve(v.out), v.url);
      case "paths": {
        if (v["read-dir"] === undefined || rest.length === 0) return usage("paths needs --read-dir, then -- and at least one <path>");
        const problem = pathsArgvProblem(parsed.tokens ?? []);
        if (problem !== null) return emit(3, { status: "refused", command: "paths", approved: [], refused: [{ path: null, reason: problem }] });
        return paths(v["read-dir"], rest);
      }
      default:
        return usage("choose assign, retire, validate, build, check, snapshot, parse, rebase, prepublish, record, artboard or paths");
    }
  } catch (e) {
    if (e instanceof LinkError) return emit(e.exit, { status: "error", code: e.code, message: e.message });
    throw e;
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}

