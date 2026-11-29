#!/usr/bin/env bun
/**
 * project.ts — what designer needs to know about, and may do to, the target project.
 *
 * Read-only commands: `detect` (is the project set up, and is its stack one `/designer:ui`
 * supports), `init-plan` (what `/designer:create-style init` would write), `init-config` (the
 * `.claude/designer.json` the layout implies, written only with `--write`), `hints` (companion
 * skills not installed, each shown once per project), `registries` (the approved list against
 * `components.json`), `changed` (files whose hash moved since the run's baseline).
 *
 * Commands that write: `baseline` (into RUN_DIR only), and `add`, which runs the pinned shadcn
 * CLI for approved registries only and records what it wrote in `RUN_DIR/adds.json`. `search`
 * and `view` run the same pinned CLI read-only, on approved registries only. `audit` adds a
 * registry's item into a scratch project and scans the files it wrote against the token rules.
 *
 * Usage:
 *   bun scripts/project.ts detect [--project DIR]
 *   bun scripts/project.ts init-plan [--project DIR]
 *   bun scripts/project.ts init-config [--project DIR] [--write] [--app-root DIR] [--screens GLOB] [--theme FILE]
 *   bun scripts/project.ts hints [--project DIR] [--phase all|theme] [--dry-run]
 *   bun scripts/project.ts registries [--project DIR]
 *   bun scripts/project.ts baseline RUN_DIR [--project DIR] [--planned a.tsx,b.tsx]
 *   bun scripts/project.ts changed RUN_DIR [--project DIR] [--csv]
 *   bun scripts/project.ts add <item>… --run RUN_DIR [--project DIR] [--opt-in] [--dry-run]
 *   bun scripts/project.ts search <query> [--registry @ns]… [--project DIR]
 *   bun scripts/project.ts view <item>… [--project DIR]
 *   bun scripts/project.ts audit <item> --project SCRATCH_DIR --run RUN_DIR [--opt-in] [--record]
 *
 * An item is `name` (the shadcn base registry), `@namespace/name`, or a registry item URL.
 *
 * Output: one JSON document on stdout.
 * Exit codes: 0 done (detect: ready); 1 bad arguments; 2 could not (unreadable input, the CLI
 * failed, not a git checkout where one is needed); 3 refused or not ready (detect: setup
 * missing; add/search/view: an unapproved registry; baseline: a planned file is dirty;
 * audit: the item failed); 4 detect: a stack `/designer:ui` does not support.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

import { PLUGIN_ROOT, loadTypescript, shadcnEntry } from "./lib/deps.ts";
import { nowIso, projectHash, renewLease } from "./lib/lease.ts";
import { REGISTRY_AUDIT_RULES, RULES, T1_REMOVED_BY_CUT } from "./lib/rules.ts";
import { classJudge, projectContext, readAliases, scanAppFile, scanTheme, type ScanFinding } from "./lib/scan.ts";
import {
  SCHEMAS,
  SchemaError,
  readDocument,
  serialiseDocument,
  validateDocument,
  type AddsFile,
  type BaselineFile,
  type CompanionsFile,
  type DesignerConfig,
  type HintsState,
  type RegistriesFile,
  type RegistryEntry,
} from "./lib/schema.ts";

const HELP = `project.ts — the target project: setup, hints, baseline, approved shadcn adds

Usage:
  bun scripts/project.ts detect [--project DIR]
  bun scripts/project.ts init-plan [--project DIR]
  bun scripts/project.ts init-config [--project DIR] [--write] [--app-root DIR] [--screens GLOB] [--theme FILE]
  bun scripts/project.ts hints [--project DIR] [--phase all|theme] [--dry-run]
  bun scripts/project.ts registries [--project DIR]
  bun scripts/project.ts baseline RUN_DIR [--project DIR] [--planned a.tsx,b.tsx]
  bun scripts/project.ts changed RUN_DIR [--project DIR] [--csv]
  bun scripts/project.ts add <item>… --run RUN_DIR [--project DIR] [--opt-in] [--dry-run]
  bun scripts/project.ts search <query> [--registry @ns]… [--project DIR]
  bun scripts/project.ts view <item>… [--project DIR]
  bun scripts/project.ts audit <item> --project SCRATCH_DIR --run RUN_DIR [--opt-in] [--record]

Commands:
  detect      setup and stack check: exit 0 ready, 3 setup missing, 4 unsupported stack
  init-plan   every file /designer:create-style init would create or merge, and whether it exists
  init-config .claude/designer.json derived from the layout (components.json, tsconfig paths, story
              titles, package.json) and validated; prints it and writes nothing without --write.
              --write creates the file, never overwrites one, and exits 3 while a field is
              ambiguous (--app-root, --screens or --theme settles it)
  hints       companion skills not installed, each shown once per project (state in the cache)
  registries  the approved registries, which are enabled here, and any unapproved one in components.json
  baseline    RUN_DIR/baseline/{status.z, diff.patch, hashes.json}; --planned files that are dirty exit 3
  changed     files whose hash differs from RUN_DIR/baseline/hashes.json (the verify scope);
              --csv prints only verify.ts --changed's value: the files comma-separated, or all
  add         the pinned shadcn CLI, approved registries only; provenance into RUN_DIR/adds.json
  search      search approved registries with the pinned CLI
  view        view approved items with the pinned CLI
  audit       add <item> into a scratch project, scan what it wrote against the token rules only
              (literal colours and the theme cut; screen rules do not judge library code); a
              theme value the cut itself removes is recorded and does not fail; --record writes
              the result into data/registries.json, and a failing registry that is on by default
              goes off with the reason (the base registry stays on: every other registry
              installs on top of it)

An item is name (shadcn base), @namespace/name, or a registry item URL.
Exit codes: 0 done; 1 bad arguments; 2 could not; 3 refused or not ready; 4 unsupported stack.
`;

/** An input or the environment stopped the command; nothing was changed. */
class ProjectError extends Error {
  constructor(
    readonly code: string,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ProjectError";
  }
}

function emit(code: number, payload: Record<string, unknown>): number {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  return code;
}

const DATA_DIR = join(PLUGIN_ROOT, "data");
const REGISTRIES_PATH = join(DATA_DIR, "registries.json");
const COMPANIONS_PATH = join(DATA_DIR, "companions.json");

async function read<K extends Parameters<typeof readDocument>[1]>(path: string, kind: K) {
  try {
    return await readDocument(path, kind);
  } catch (e) {
    if (e instanceof SchemaError) throw new ProjectError("INPUT", e.message, { cause: e });
    throw e;
  }
}

function readJson(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch (e) {
    throw new ProjectError("INPUT", `${path} is not valid JSON: ${(e as Error).message}`, { cause: e });
  }
}

async function designerConfig(dir: string): Promise<DesignerConfig | null> {
  const path = join(dir, ".claude", "designer.json");
  return existsSync(path) ? read(path, "config") : null;
}

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

// ---------------------------------------------------------------------------
// detect
// ---------------------------------------------------------------------------

/** Libraries `/designer:ui` refuses: their styling is not Tailwind + cva (D16). */
const UNSUPPORTED_LIBRARIES = ["@mui/material", "@chakra-ui/react", "@mantine/core", "antd", "@fluentui/react-components", "styled-components", "@emotion/styled"];

const REQUIRED_ADDONS = ["@storybook/addon-a11y", "storybook-addon-pseudo-states", "@storybook/addon-coverage"];

interface SetupItem {
  what: string;
  ok: boolean;
  detail: string;
}

function allDeps(pkg: Record<string, unknown> | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ["dependencies", "devDependencies", "peerDependencies"]) {
    const deps = pkg?.[key];
    if (deps !== null && typeof deps === "object") Object.assign(out, deps as Record<string, string>);
  }
  return out;
}

function majorOf(range: string | undefined): number | null {
  const m = range === undefined ? null : /(\d+)/.exec(range);
  return m === null ? null : Number(m[1]);
}

async function detect(dir: string): Promise<number> {
  const pkg = readJson(join(dir, "package.json"));
  const deps = allDeps(pkg);
  const unsupported: string[] = [];
  if (pkg === null) unsupported.push("no package.json");
  if (deps.react === undefined) unsupported.push("not a React project (no react dependency)");
  const tw = majorOf(deps.tailwindcss);
  if (tw === null) unsupported.push("no tailwindcss dependency");
  else if (tw < 4) unsupported.push(`tailwindcss ${deps.tailwindcss}: designer supports Tailwind v4`);
  for (const lib of UNSUPPORTED_LIBRARIES) if (deps[lib] !== undefined) unsupported.push(`${lib} is installed: its styling is not Tailwind + cva variants`);
  if (deps["class-variance-authority"] === undefined) unsupported.push("no class-variance-authority (cva-style variants)");

  const config = await designerConfig(dir).catch((e: unknown) => {
    if (e instanceof ProjectError) return e;
    throw e;
  });
  const items: SetupItem[] = [];
  const add = (what: string, ok: boolean, detail: string) => items.push({ what, ok, detail });
  add("components.json", existsSync(join(dir, "components.json")), "shadcn init");
  add(".claude/designer.json", config !== null && !(config instanceof ProjectError), config instanceof ProjectError ? config.message : config === null ? "missing" : "valid");
  const cfg = config instanceof ProjectError ? null : config;
  const configDir = cfg?.storybook.configDir ?? ".storybook";
  const sbMajor = majorOf(deps.storybook);
  add("storybook", sbMajor !== null && sbMajor >= 10, sbMajor === null ? "storybook is not a dependency" : `storybook ${deps.storybook}${sbMajor < 10 ? " (designer needs 10)" : ""}`);
  const mainPath = [".ts", ".js", ".mjs"].map((e) => join(dir, configDir, `main${e}`)).find(existsSync) ?? null;
  const main = mainPath === null ? "" : readFileSync(mainPath, "utf8");
  add(`${configDir}/main.ts`, mainPath !== null, mainPath === null ? "missing" : toPosix(relative(dir, mainPath)));
  // A fragment merged into an empty file boots nothing: Storybook needs a Vite framework and story globs.
  if (mainPath !== null) {
    const viteFramework = /@storybook\/[a-z-]*vite/.test(main) && /\bframework\b/.test(main);
    add("storybook framework", viteFramework, viteFramework ? "Vite framework set" : /\bframework\b/.test(main) ? "main.ts names a framework that is not a Storybook Vite framework" : "main.ts names no framework; run storybook init");
    add("storybook stories", /\bstories\s*:/.test(main), /\bstories\s*:/.test(main) ? "story globs set" : "main.ts has no stories globs; run storybook init");
  }
  for (const addon of REQUIRED_ADDONS) add(addon, deps[addon] !== undefined && main.includes(addon), deps[addon] === undefined ? "not a dependency" : main.includes(addon) ? "registered" : "not registered in main.ts");
  const tags = join(dir, configDir, "designer-source-tags.ts");
  add("source-tag transform", existsSync(tags) && main.includes("designerSourceTags"), !existsSync(tags) ? `${configDir}/designer-source-tags.ts missing` : main.includes("designerSourceTags") ? "registered in viteFinal" : "not registered in main.ts viteFinal");
  if (cfg !== null) {
    add("theme file", existsSync(join(dir, cfg.theme)), cfg.theme);
    add("links manifest", existsSync(resolve(dir, cfg.links)), cfg.links);
  }

  const missing = items.filter((i) => !i.ok);
  const code = unsupported.length > 0 ? 4 : missing.length > 0 ? 3 : 0;
  return emit(code, {
    status: code === 0 ? "ready" : code === 3 ? "setup-missing" : "unsupported",
    command: "detect",
    project: dir,
    stack: { react: deps.react ?? null, tailwindcss: deps.tailwindcss ?? null, storybook: deps.storybook ?? null, cva: deps["class-variance-authority"] ?? null },
    unsupported,
    setup: items,
    next: code === 0 ? null : code === 3 ? "run /designer:create-style init" : "designer:ui supports React + Tailwind v4 + cva-style libraries; /designer:review still works on any stack",
  });
}

// ---------------------------------------------------------------------------
// init-plan
// ---------------------------------------------------------------------------

interface StorybookMainFragment {
  files: { source: string; target: string }[];
  mainTs: { imports: string[]; addons: unknown[] };
  devDependencies: Record<string, string>;
}

async function initPlan(dir: string): Promise<number> {
  const fragment = JSON.parse(readFileSync(join(DATA_DIR, "project-files", "storybook-main.json"), "utf8")) as StorybookMainFragment;
  const deps = allDeps(readJson(join(dir, "package.json")));
  const config = await designerConfig(dir).catch(() => null);
  const configDir = config?.storybook.configDir ?? ".storybook";
  const plan: { path: string; action: "create" | "merge" | "keep"; why: string }[] = [];
  const planFile = (path: string, why: string, mergeable: boolean) => {
    const exists = existsSync(join(dir, path));
    plan.push({ path, action: exists ? (mergeable ? "merge" : "keep") : "create", why });
  };
  planFile("components.json", "shadcn init; approved registries merged into registries", true);
  planFile(`${configDir}/main.ts`, "Storybook 10 addons (a11y, pseudo-states, coverage on the exempt globs) and the source-tag transform in viteFinal", true);
  for (const f of fragment.files) {
    const target = f.target.replace(/^\.storybook\//, `${configDir}/`);
    const same = existsSync(join(dir, target)) && readFileSync(join(dir, target), "utf8") === readFileSync(join(DATA_DIR, "project-files", f.source), "utf8");
    plan.push({ path: target, action: same ? "keep" : existsSync(join(dir, target)) ? "merge" : "create", why: same ? "identical to designer's copy" : "copied from designer's data/project-files" });
  }
  planFile(".claude/designer.json", "designer project settings", false);
  planFile(".claude/designer-expect.json", "declared desired values (G1), empty to start", false);
  planFile(".claude/design-links.json", "design ids (ds:<kebab>) for every library component", true);
  planFile("eslint.designer.config.mjs", "the rule table as ESLint config (rules.ts --emit eslint)", true);
  const sbVersion = deps.storybook?.replace(/^[^\d]*/, "") ?? null;
  const devDependencies = Object.fromEntries(
    Object.entries(fragment.devDependencies)
      .filter(([name]) => deps[name] === undefined)
      .map(([name, v]) => [name, v === "{{storybook version}}" ? (sbVersion ?? "storybook not installed") : v]),
  );
  return emit(0, { status: "ok", command: "init-plan", project: dir, files: plan, devDependencies, question: "one question listing every file above before any write" });
}

// ---------------------------------------------------------------------------
// init-config
// ---------------------------------------------------------------------------

/** shadcn's own default for `aliases.ui` when `components.json` does not exist yet. */
const SHADCN_DEFAULT_UI_ALIAS = "@/components/ui";
const DEFAULT_SCREENS_TITLE = "Screens";
const DEFAULT_LIBRARY_TITLE = "Library";
const DEFAULT_STORYBOOK_PORT = 6006;
const CONFIG_REL = join(".claude", "designer.json");

interface ConfigOverrides {
  appRoot: string | undefined;
  screens: string | undefined;
  theme: string | undefined;
}

interface DerivedConfig {
  config: DesignerConfig;
  /** Where each field's value came from, in the user's terms. */
  derivedFrom: Record<string, string>;
  /** Fields the layout does not settle; each names the flag that settles it. */
  ambiguous: { field: string; candidates: string[]; flag: string }[];
}

/** A project-relative directory without `./` or a trailing slash; `""` for the project root. */
function cleanDir(p: string): string {
  return toPosix(p).replace(/^\.\/?/, "").replace(/\/+$/, "");
}

function underRoot(root: string, rest: string): string {
  return root === "" ? rest : `${root}/${rest}`;
}

/** An import alias (`@/components/ui`) as a project-relative directory, through tsconfig `paths`. */
function resolveImportAlias(alias: string, aliases: readonly { prefix: string; targets: string[] }[]): string | null {
  for (const a of aliases) {
    if (!alias.startsWith(a.prefix)) continue;
    const target = a.targets[0];
    if (target !== undefined) return cleanDir(`${target}${alias.slice(a.prefix.length)}`);
  }
  return null;
}

/** Story titles in files matching `glob`, project-relative file → title. */
function storyTitles(dir: string, glob: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of new Bun.Glob(glob).scanSync({ cwd: dir, onlyFiles: true })) {
    const rel = toPosix(f);
    if (/(^|\/)(node_modules|storybook-static|dist|\.designer)\//.test(rel)) continue;
    const m = /\btitle:\s*["'`]([^"'`]+)["'`]/.exec(readFileSync(join(dir, rel), "utf8"));
    if (m?.[1] !== undefined) out.set(rel, m[1]);
  }
  return out;
}

/** The most common first title segment, or null when there is none. */
function commonPrefix(titles: Iterable<string>): string | null {
  const counts = new Map<string, number>();
  for (const t of titles) {
    const head = t.split("/")[0]?.trim();
    if (head !== undefined && head !== "") counts.set(head, (counts.get(head) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

/** Derives `.claude/designer.json` from the project's layout; reads only. */
async function deriveConfig(dir: string, over: ConfigOverrides): Promise<DerivedConfig> {
  const from: Record<string, string> = {};
  const ambiguous: DerivedConfig["ambiguous"] = [];
  const pkg = readJson(join(dir, "package.json"));
  const deps = allDeps(pkg);
  const components = readJson(join(dir, "components.json"));
  const aliases = readAliases(await loadTypescript(), dir);

  // The library directory: components.json `aliases.ui`, resolved through tsconfig paths.
  const uiAlias = (components?.aliases as Record<string, unknown> | undefined)?.ui;
  const alias = typeof uiAlias === "string" ? uiAlias : SHADCN_DEFAULT_UI_ALIAS;
  let libraryDir = resolveImportAlias(alias, aliases);
  if (libraryDir === null) {
    const guess = ["src/components/ui", "components/ui"].find((d) => existsSync(join(dir, d)));
    libraryDir = guess ?? "src/components/ui";
    from.exempt = `${alias} matches no tsconfig path; ${guess === undefined ? "assumed" : "found"} ${libraryDir}`;
  } else {
    from.exempt = `${typeof uiAlias === "string" ? "components.json aliases.ui" : "shadcn's default ui alias (no components.json yet)"} ${alias} → ${libraryDir}`;
  }

  // The source root: the `--app-root` flag, else the directory the `@/` alias points at, else src/.
  let root: string;
  if (over.appRoot !== undefined) {
    root = cleanDir(over.appRoot);
    from["app.globs"] = "--app-root";
  } else {
    const aliasRoot = aliases.find((a) => a.prefix === "@/" || a.prefix === "~/")?.targets[0];
    if (aliasRoot !== undefined) {
      root = cleanDir(aliasRoot);
      from["app.globs"] = `tsconfig paths ${aliases.find((a) => a.targets[0] === aliasRoot)?.prefix}* → ${root === "" ? "the project root" : root}`;
    } else {
      const roots = ["src", "app"].filter((d) => existsSync(join(dir, d)));
      root = roots[0] ?? "";
      from["app.globs"] = roots.length === 0 ? "no src/ or app/: the project root" : `the ${root}/ directory`;
      if (roots.length > 1) ambiguous.push({ field: "app.globs", candidates: roots, flag: "--app-root DIR" });
    }
  }

  // Story titles: the library's from stories in the library directory, screens' from the rest.
  const titles = storyTitles(dir, underRoot(root, "**/*.stories.{ts,tsx,js,jsx}"));
  const libraryPrefix = `${libraryDir}/`;
  const libraryTitles = [...titles].filter(([f]) => f.startsWith(libraryPrefix)).map(([, t]) => t);
  const libraryTitle = commonPrefix(libraryTitles) ?? DEFAULT_LIBRARY_TITLE;
  from["storybook.libraryTitle"] = libraryTitles.length > 0 ? `the title of ${libraryTitles.length} library stories` : "designer's default (no library stories yet)";
  const screenStories = [...titles].filter(([f, t]) => !f.startsWith(libraryPrefix) && t.split("/")[0] === DEFAULT_SCREENS_TITLE);
  const screensTitle = DEFAULT_SCREENS_TITLE;
  from["storybook.screensTitle"] = screenStories.length > 0 ? `the title of ${screenStories.length} screen stories` : "designer's default (no screen stories yet)";

  // Screens: the flag, else the directories holding the screen stories, else <root>/screens.
  let screens: string[];
  if (over.screens !== undefined) {
    screens = [over.screens];
    from["app.screens"] = "--screens";
  } else {
    const dirs = [...new Set(screenStories.map(([f]) => f.slice(0, f.lastIndexOf("/"))))].sort();
    if (dirs.length > 0) {
      screens = dirs.map((d) => `${d}/**/*.tsx`);
      from["app.screens"] = `the directories of the ${screensTitle}/… stories`;
      if (dirs.length > 1) ambiguous.push({ field: "app.screens", candidates: screens, flag: "--screens GLOB" });
    } else {
      const d = underRoot(root, "screens");
      screens = [`${d}/**/*.tsx`];
      from["app.screens"] = existsSync(join(dir, d)) ? `the ${d}/ directory` : `${d}/ (new screens go there; it does not exist yet)`;
    }
  }

  // Chart files: every directory named charts under the root.
  const chartDirs = new Set<string>();
  for (const f of new Bun.Glob(underRoot(root, "**/charts/**/*.{ts,tsx,js,jsx}")).scanSync({ cwd: dir, onlyFiles: true })) {
    const rel = toPosix(f);
    if (/(^|\/)node_modules\//.test(rel)) continue;
    const m = /^(.*?\bcharts)\//.exec(rel);
    if (m?.[1] !== undefined) chartDirs.add(m[1]);
  }
  const charts = [...chartDirs].sort().map((d) => `${d}/**`);
  from.charts = charts.length > 0 ? "directories named charts" : "no chart files";

  // The theme: the flag, else components.json tailwind.css, else the one CSS file importing tailwindcss.
  let theme: string;
  const cssField = (components?.tailwind as Record<string, unknown> | undefined)?.css;
  if (over.theme !== undefined) {
    theme = cleanDir(over.theme);
    from.theme = "--theme";
  } else if (typeof cssField === "string" && cssField !== "") {
    theme = cleanDir(cssField);
    from.theme = "components.json tailwind.css";
  } else {
    const candidates = [...new Bun.Glob(underRoot(root, "**/*.css")).scanSync({ cwd: dir, onlyFiles: true })]
      .map(toPosix)
      .filter((f) => !/(^|\/)(node_modules|storybook-static|dist)\//.test(f) && /@import\s+["']tailwindcss["']/.test(readFileSync(join(dir, f), "utf8")))
      .sort();
    theme = candidates[0] ?? underRoot(root, "index.css");
    from.theme = candidates.length === 0 ? `no CSS file imports tailwindcss; assumed ${theme}` : "the CSS file that imports tailwindcss";
    if (candidates.length !== 1) ambiguous.push({ field: "theme", candidates, flag: "--theme FILE" });
  }
  if (!existsSync(join(dir, theme)) && over.theme === undefined && !ambiguous.some((a) => a.field === "theme")) from.theme += " (the file does not exist yet)";

  // Storybook: the port of the project's own `storybook dev` script.
  const scripts = (pkg?.scripts ?? {}) as Record<string, unknown>;
  const portMatch = Object.values(scripts)
    .filter((s): s is string => typeof s === "string")
    .map((s) => /\bstorybook\s+dev\b[^&|;]*?(?:-p|--port)[\s=]+(\d+)/.exec(s)?.[1])
    .find((p) => p !== undefined);
  const port = portMatch === undefined ? DEFAULT_STORYBOOK_PORT : Number(portMatch);
  from["storybook.port"] = portMatch === undefined ? "Storybook's default" : "package.json's storybook dev script";

  // The chat library: the one installed, else the exclusive group's default.
  const group = (await registries()).groups.find((g) => g.configKey === "aiChat");
  const aiChat = deps["@assistant-ui/react"] !== undefined ? "assistant-ui" : ((group?.default ?? "ai-elements") as DesignerConfig["aiChat"]);
  from.aiChat = deps["@assistant-ui/react"] !== undefined ? "@assistant-ui/react is installed" : "the default chat library";

  const config: DesignerConfig = {
    schema: SCHEMAS.config,
    library: "shadcn",
    app: { globs: [underRoot(root, "**/*.tsx"), underRoot(root, "**/*.ts")], screens },
    exempt: [`${libraryDir}/**`],
    charts,
    theme,
    storybook: { configDir: ".storybook", port, screensTitle, libraryTitle },
    links: toPosix(join(".claude", "design-links.json")),
    aiChat,
    stateSelectors: [],
    // Where the shadcn skill's design-system guide puts the showcase page.
    showcase: [deps.next !== undefined ? "app/design-system/**" : underRoot(root, "showcase/**")],
  };
  from.showcase = "the shadcn skill's design-system page location";
  return { config, derivedFrom: from, ambiguous };
}

/** Top-level and nested keys whose values differ between two configs. */
function configDifferences(a: unknown, b: unknown, path = "$"): { path: string; derived: unknown; existing: unknown }[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
  if (!isObj(a) || !isObj(b)) return [{ path, derived: a, existing: b }];
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return keys.flatMap((k) => configDifferences(a[k], b[k], `${path}.${k}`));
}

async function initConfig(dir: string, write: boolean, over: ConfigOverrides): Promise<number> {
  const { config, derivedFrom, ambiguous } = await deriveConfig(dir, over);
  const text = serialiseDocument("config", config); // validates; never writes an invalid file
  const path = join(dir, CONFIG_REL);
  const existingRaw = readJson(path);
  const base = { command: "init-config", project: dir, path, config, derivedFrom, ambiguous };
  if (existingRaw !== null) {
    const valid = validateDocument("config", existingRaw);
    return emit(write ? 3 : 0, {
      status: write ? "refused" : "exists",
      ...base,
      written: false,
      reason: write ? `${CONFIG_REL} already exists; it is the project's own file and is never overwritten` : `${CONFIG_REL} already exists; nothing would be written`,
      existingValid: valid.ok,
      differences: configDifferences(config, existingRaw),
    });
  }
  if (write && ambiguous.length > 0) {
    return emit(3, { status: "ambiguous", ...base, written: false, reason: `the layout leaves ${ambiguous.map((a) => a.field).join(", ")} open; ask the user and pass ${ambiguous.map((a) => a.flag).join(", ")}` });
  }
  if (!write) return emit(0, { status: "dry-run", ...base, written: false, next: "pass --write to create the file" });
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(path, text);
  return emit(0, { status: "ok", ...base, written: true });
}

// ---------------------------------------------------------------------------
// hints
// ---------------------------------------------------------------------------

function hintsPath(env: NodeJS.ProcessEnv = process.env): string {
  const cache = env.XDG_CACHE_HOME !== undefined && env.XDG_CACHE_HOME !== "" ? env.XDG_CACHE_HOME : join(homedir(), ".cache");
  return join(cache, "magus", "designer", "hints.json");
}

function claudeConfigDir(): string {
  const env = process.env.CLAUDE_CONFIG_DIR;
  return env !== undefined && env !== "" ? resolve(env) : join(homedir(), ".claude");
}

function installedPluginIds(): string[] {
  const registry = readJson(join(claudeConfigDir(), "plugins", "installed_plugins.json"));
  const plugins = registry?.plugins;
  return plugins !== null && typeof plugins === "object" ? Object.keys(plugins as object) : [];
}

function skillDirs(companions: CompanionsFile, project: string): string[] {
  return companions.skillDirs.map((d) => (d.startsWith("~/") ? join(homedir(), d.slice(2)) : resolve(project, d)));
}

async function hints(dir: string, phase: "all" | "theme", dryRun: boolean): Promise<number> {
  const companions = await read(COMPANIONS_PATH, "companions");
  const statePath = hintsPath();
  const state: HintsState = existsSync(statePath) ? await read(statePath, "hints") : { schema: SCHEMAS.hints, shown: {} };
  const key = projectHash(dir);
  const shown = { ...(state.shown[key] ?? {}) };
  const plugins = installedPluginIds();
  const dirs = skillDirs(companions, dir);
  const out: { id: string; name: string; purpose: string; install: string[]; conflict: string | null }[] = [];
  const detected: { id: string; where: string }[] = [];
  const alreadyShown: string[] = [];
  for (const c of companions.companions) {
    if (c.phase === "theme" && phase !== "theme") continue;
    const skillHit = c.detect.skills.flatMap((s) => dirs.map((d) => join(d, s, "SKILL.md"))).find(existsSync);
    const pluginHit = plugins.find((p) => c.detect.plugins.some((want) => p === want || (!want.includes("@") && p.startsWith(`${want}@`))));
    if (skillHit !== undefined || pluginHit !== undefined) {
      detected.push({ id: c.id, where: skillHit ?? `plugin ${pluginHit}` });
      continue;
    }
    if (shown[c.id] !== undefined) {
      alreadyShown.push(c.id);
      continue;
    }
    out.push({ id: c.id, name: c.name, purpose: c.purpose, install: c.install, conflict: c.conflict });
    shown[c.id] = nowIso();
  }
  if (!dryRun && out.length > 0) {
    const next: HintsState = { ...state, shown: { ...state.shown, [key]: shown } };
    mkdirSync(join(statePath, ".."), { recursive: true });
    writeFileSync(statePath, serialiseDocument("hints", next));
  }
  return emit(0, { status: "ok", command: "hints", project: dir, phase, hints: out, detected, alreadyShown, recorded: !dryRun && out.length > 0 ? statePath : null });
}

// ---------------------------------------------------------------------------
// Registries and approval
// ---------------------------------------------------------------------------

async function registries(): Promise<RegistriesFile> {
  return read(REGISTRIES_PATH, "registries");
}

function templateRegex(url: string): RegExp {
  const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{name\\\}/g, "[^/?#]+").replace(/\\\{style\\\}/g, "[^/?#]+");
  return new RegExp(`^${escaped}$`);
}

/**
 * The namespace an item of `r` is addressed by: its own, or `@<id>` for a registry the CLI ships
 * itself (no URL, not the base, as AI Elements). A URL-installed registry (tweakcn) has none.
 */
function addressOf(r: RegistryEntry): string | null {
  return r.namespace ?? (r.url === null && r.role !== "base" ? `@${r.id}` : null);
}

/** A registry item as `add` takes it: `name` or `@namespace/name`. */
const ITEM_NAME = /^(@[a-z0-9-]+\/)?[a-z0-9][a-z0-9._-]*$/;

/** The registry an item comes from, or why it has none. */
function registryOf(item: string, file: RegistriesFile): { entry: RegistryEntry } | { error: string } {
  if (/^https?:\/\//.test(item)) {
    const entry = file.registries.find((r) => r.url !== null && templateRegex(r.url).test(item));
    return entry === undefined ? { error: `${item} matches no approved registry URL` } : { entry };
  }
  // A bare or namespaced item name only: anything else (a leading `-`, a path, a GitHub source)
  // would reach the CLI as an option or an unapproved source.
  if (!ITEM_NAME.test(item)) return { error: `${item} is not a registry item name (options, GitHub and path sources are not approved)` };
  const ns = /^(@[a-z0-9-]+)\//.exec(item)?.[1];
  if (ns === undefined || ns === "@shadcn") {
    const base = file.registries.find((r) => r.role === "base");
    return base === undefined ? { error: "no base registry in registries.json" } : { entry: base };
  }
  const entry = file.registries.find((r) => addressOf(r) === ns);
  return entry === undefined ? { error: `${ns} is not an approved registry` } : { entry };
}

interface Approval {
  item: string;
  registry: string | null;
  allowed: boolean;
  reason: string;
}

function approve(item: string, file: RegistriesFile, config: DesignerConfig | null, optIn: boolean): Approval {
  const found = registryOf(item, file);
  if ("error" in found) return { item, registry: null, allowed: false, reason: found.error };
  const r = found.entry;
  // Turned off by a failed token audit: refused even when a group or designer.json chooses it.
  if (r.default === "off" && r.audit?.verifyStatic === "fail") return { item, registry: r.id, allowed: false, reason: `${r.id} is off: ${r.note}` };
  const group = file.groups.find((g) => g.members.includes(r.id));
  if (group !== undefined && group.exclusive) {
    const chosen = group.configKey === "aiChat" ? (config?.aiChat ?? group.default) : group.default;
    if (chosen !== r.id) return { item, registry: r.id, allowed: false, reason: `the ${group.id} library for this project is ${chosen} (designer.json ${group.configKey ?? "default"}); ${r.id} is never used beside it` };
    return { item, registry: r.id, allowed: true, reason: `${r.id} is this project's ${group.id} library` };
  }
  if (r.default === "on") return { item, registry: r.id, allowed: true, reason: `${r.id} is approved and on by default` };
  if (r.default === "opt-in") {
    return optIn
      ? { item, registry: r.id, allowed: true, reason: `${r.id} is opt-in and --opt-in was given${r.snowflake ? "; its items live only in *.snowflake.* files" : ""}` }
      : { item, registry: r.id, allowed: false, reason: `${r.id} is opt-in: pass --opt-in once the user asked for it` };
  }
  return { item, registry: r.id, allowed: false, reason: `${r.id} is off: ${r.note}` };
}

/** The `components.json` registries entry a namespaced item needs, when it is absent. */
function missingRegistryEntry(dir: string, entry: RegistryEntry): { namespace: string; url: string } | null {
  if (entry.namespace === null || entry.url === null) return null;
  const components = readJson(join(dir, "components.json"));
  const regs = (components?.registries ?? {}) as Record<string, unknown>;
  return regs[entry.namespace] === undefined ? { namespace: entry.namespace, url: entry.url } : null;
}

/**
 * Why the source the CLI would actually fetch `entry`'s items from is not the approved one, or
 * null. The CLI resolves a namespace through `components.json`, so approving the name alone
 * would approve whatever endpoint the project maps it to.
 */
function registrySourceMismatch(dir: string, entry: RegistryEntry): string | null {
  const components = readJson(join(dir, "components.json"));
  const regs = (components?.registries ?? {}) as Record<string, unknown>;
  const ns = addressOf(entry) ?? (entry.role === "base" ? "@shadcn" : null);
  if (ns === null) return null;
  const configured = regs[ns];
  if (configured === undefined) return null;
  const url = typeof configured === "string" ? configured : typeof configured === "object" && configured !== null ? (configured as { url?: unknown }).url : undefined;
  if (entry.url === null) return `components.json maps ${ns} to ${JSON.stringify(url ?? configured)}; ${entry.id} is built into the CLI and must not be remapped`;
  if (url !== entry.url) return `components.json maps ${ns} to ${JSON.stringify(url ?? configured)}, not the approved ${entry.url}`;
  return null;
}

async function registriesCommand(dir: string): Promise<number> {
  const file = await registries();
  const config = await designerConfig(dir).catch(() => null);
  const components = readJson(join(dir, "components.json"));
  const configured = Object.keys((components?.registries ?? {}) as Record<string, unknown>);
  const approvedNs = new Set(file.registries.map(addressOf).filter((n): n is string => n !== null));
  const list = file.registries.map((r) => {
    const ns = addressOf(r);
    const a = approve(ns === null ? (r.url ?? "x").replace("{name}", "x").replace("{style}", "x") : `${ns}/x`, file, config, false);
    return { id: r.id, namespace: ns, role: r.role, default: r.default, enabledHere: a.allowed, reason: a.reason, inComponentsJson: r.namespace === null ? null : configured.includes(r.namespace), audit: r.audit };
  });
  const unapproved = configured.filter((ns) => !approvedNs.has(ns));
  return emit(unapproved.length > 0 ? 3 : 0, { status: unapproved.length > 0 ? "unapproved" : "ok", command: "registries", cli: file.cli, registries: list, unapprovedInComponentsJson: unapproved });
}

// ---------------------------------------------------------------------------
// The pinned shadcn CLI
// ---------------------------------------------------------------------------

/** Longest a pinned CLI command may run before it is stopped (10 minutes). */
const CLI_TIMEOUT_MS = 10 * 60 * 1000;

// eslint-disable-next-line no-control-regex
const OVERWRITE_PROMPT = /The file (\S+) already exists\. Would you like to overwrite\?(?:\u001b\[[0-9;]*m|\s)*›/g;

/**
 * Runs the pinned CLI. `add` asks before overwriting each file that already exists, even with
 * `--yes`, and stops writing when stdin closes unanswered; every such question is answered "no"
 * as it appears (a piped batch of answers is read by the first prompt only), so a registry item
 * never replaces a project's own library file. The files kept are returned.
 */
async function runCli(dir: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string; command: string[]; kept: string[] }> {
  const file = await registries();
  const entry = shadcnEntry(file.cli.version);
  const command = [process.execPath, "--no-env-file", entry, ...args];
  const child = Bun.spawn(command, { cwd: dir, stdout: "pipe", stderr: "pipe", stdin: "pipe", env: { ...process.env, CI: "1" } });
  const kept: string[] = [];
  const collect = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
    let text = "";
    const decoder = new TextDecoder();
    let answered = 0;
    for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
      text += decoder.decode(chunk, { stream: true });
      // Only the open question (`›`), not its redraw once answered (`… no`).
      const open = [...text.matchAll(OVERWRITE_PROMPT)];
      for (const m of open.slice(answered)) {
        kept.push(m[1] as string);
        child.stdin.write("n\n");
        child.stdin.flush();
      }
      answered = open.length;
    }
    return text;
  };
  // A CLI stuck on a question nobody answers, or on the network, is stopped rather than awaited forever.
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, CLI_TIMEOUT_MS);
  try {
    const [stdout, stderr, code] = await Promise.all([collect(child.stdout), collect(child.stderr), child.exited]);
    child.stdin.end();
    return { code, stdout, stderr: timedOut ? `${stderr}\nstopped after ${CLI_TIMEOUT_MS / 1000} s without finishing` : stderr, command, kept };
  } finally {
    clearTimeout(timer);
  }
}

/** Files under the project that `add` may write, by content hash. Skips dependencies and build output. */
function projectFiles(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const skip = /^(node_modules|\.git|storybook-static|dist|build|coverage|\.designer|\.claude)$/;
  const walk = (abs: string) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      if (skip.test(e.name)) continue;
      const p = join(abs, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && statSync(p).size < 5 * 1024 * 1024) out.set(toPosix(relative(dir, p)), sha256(readFileSync(p)));
    }
  };
  walk(dir);
  return out;
}

function diffFiles(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  return [...after.entries()].filter(([p, h]) => before.get(p) !== h).map(([p]) => p).sort();
}

interface AddResult {
  approvals: Approval[];
  files: string[];
  cli: { code: number; stdout: string; stderr: string; command: string[]; kept: string[] } | null;
  adds: string | null;
}

async function addItems(dir: string, items: string[], runDir: string, optIn: boolean, dryRun: boolean, auditing = false): Promise<{ code: number; result: AddResult; refusal: string | null }> {
  const file = await registries();
  const config = await designerConfig(dir);
  // An audit installs into a scratch project to judge a listed registry, whatever its default:
  // that is how an off registry earns a passing audit. It still refuses an unlisted source.
  const approvals = items.map((i): Approval => {
    if (!auditing) return approve(i, file, config, optIn);
    const found = registryOf(i, file);
    return "error" in found ? { item: i, registry: null, allowed: false, reason: found.error } : { item: i, registry: found.entry.id, allowed: true, reason: `auditing ${found.entry.id} (default ${found.entry.default})` };
  });
  const refused = approvals.filter((a) => !a.allowed);
  if (refused.length > 0) return { code: 3, result: { approvals, files: [], cli: null, adds: null }, refusal: refused.map((r) => `${r.item}: ${r.reason}`).join("; ") };
  const used = approvals.map((a) => file.registries.find((r) => r.id === a.registry)).filter((r): r is RegistryEntry => r !== undefined);
  const mismatched = [...new Set(used)].map((r) => registrySourceMismatch(dir, r)).filter((m): m is string => m !== null);
  if (mismatched.length > 0) return { code: 3, result: { approvals, files: [], cli: null, adds: null }, refusal: mismatched.join("; ") };
  const missing = used
    .map((r) => missingRegistryEntry(dir, r))
    .filter((m): m is { namespace: string; url: string } => m !== null);
  if (missing.length > 0) {
    const entries = missing.map((m) => `"${m.namespace}": "${m.url}"`).join(", ");
    return { code: 3, result: { approvals, files: [], cli: null, adds: null }, refusal: `components.json registries lacks ${entries}; /designer:create-style init writes the approved entries` };
  }
  const args = ["add", "--yes", "--cwd", dir, "--", ...items];
  if (dryRun) return { code: 0, result: { approvals, files: [], cli: { code: 0, stdout: "", stderr: "", command: ["(dry run)", ...args], kept: [] }, adds: null }, refusal: null };

  const before = projectFiles(dir);
  const cli = await runCli(dir, args);
  const files = diffFiles(before, projectFiles(dir));
  if (cli.code !== 0) return { code: 2, result: { approvals, files, cli, adds: null }, refusal: null };

  const addsPath = join(runDir, "adds.json");
  const current: AddsFile = existsSync(addsPath) ? await read(addsPath, "adds") : { schema: SCHEMAS.adds, entries: [] };
  const at = nowIso();
  const next: AddsFile = {
    ...current,
    entries: [...current.entries, ...approvals.map((a) => ({ item: a.item, registry: a.registry ?? "unknown", cliVersion: file.cli.version, addedAt: at, files }))],
  };
  mkdirSync(runDir, { recursive: true });
  writeFileSync(addsPath, serialiseDocument("adds", next));
  return { code: 0, result: { approvals, files, cli, adds: addsPath }, refusal: null };
}

async function add(dir: string, items: string[], runDir: string, optIn: boolean, dryRun: boolean): Promise<number> {
  await renewLease(runDir);
  const { code, result, refusal } = await addItems(dir, items, runDir, optIn, dryRun);
  if (refusal !== null) return emit(code, { status: "refused", command: "add", reason: refusal, approvals: result.approvals });
  if (code === 2) return emit(2, { status: "error", code: "CLI", message: `shadcn add exited ${result.cli?.code}`, stderr: result.cli?.stderr.slice(-4000), files: result.files });
  return emit(0, { status: "ok", command: "add", dryRun, approvals: result.approvals, files: result.files, kept: result.cli?.kept ?? [], adds: result.adds, cli: result.cli?.command });
}

async function search(dir: string, query: string, namespaces: string[]): Promise<number> {
  const file = await registries();
  const config = await designerConfig(dir).catch(() => null);
  const targets = namespaces.length > 0 ? namespaces : file.registries
        .map(addressOf)
        .filter((ns): ns is string => ns !== null && approve(`${ns}/x`, file, config, false).allowed);
  const refused = targets.map((ns) => approve(`${ns}/x`, file, config, false)).filter((a) => !a.allowed);
  if (refused.length > 0) return emit(3, { status: "refused", command: "search", reason: refused.map((r) => `${r.item.replace(/\/x$/, "")}: ${r.reason}`).join("; ") });
  const cli = await runCli(dir, ["search", ...targets, "--query", query, "--json", "--cwd", dir]);
  if (cli.code !== 0) return emit(2, { status: "error", code: "CLI", message: `shadcn search exited ${cli.code}`, stderr: cli.stderr.slice(-4000) });
  let results: unknown = cli.stdout;
  try {
    results = JSON.parse(cli.stdout);
  } catch {
    // the CLI printed text; pass it through
  }
  return emit(0, { status: "ok", command: "search", registries: targets, query, results });
}

async function view(dir: string, items: string[]): Promise<number> {
  const file = await registries();
  const config = await designerConfig(dir).catch(() => null);
  const refused = items.map((i) => approve(i, file, config, true)).filter((a) => !a.allowed);
  if (refused.length > 0) return emit(3, { status: "refused", command: "view", reason: refused.map((r) => `${r.item}: ${r.reason}`).join("; ") });
  const cli = await runCli(dir, ["view", ...items, "--cwd", dir]);
  if (cli.code !== 0) return emit(2, { status: "error", code: "CLI", message: `shadcn view exited ${cli.code}`, stderr: cli.stderr.slice(-4000) });
  let results: unknown = cli.stdout;
  try {
    results = JSON.parse(cli.stdout);
  } catch {
    // text output
  }
  return emit(0, { status: "ok", command: "view", items, results });
}

// ---------------------------------------------------------------------------
// baseline / changed
// ---------------------------------------------------------------------------

function git(dir: string, args: string[]): { code: number; out: Uint8Array; err: string } {
  const r = Bun.spawnSync(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout, err: new TextDecoder().decode(r.stderr) };
}

function isGitCheckout(dir: string): boolean {
  return git(dir, ["rev-parse", "--is-inside-work-tree"]).code === 0;
}

function gitFiles(dir: string): string[] {
  const r = git(dir, ["ls-files", "-co", "--exclude-standard", "-z"]);
  if (r.code !== 0) throw new ProjectError("GIT", `git ls-files failed: ${r.err.trim()}`);
  return new TextDecoder()
    .decode(r.out)
    .split("\0")
    .filter((p) => p !== "")
    .sort();
}

function hashFiles(dir: string, files: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of files) {
    const abs = join(dir, f);
    if (existsSync(abs) && statSync(abs).isFile()) out[f] = sha256(readFileSync(abs));
  }
  return out;
}

/** Paths in `git status --porcelain=v1 -z` output (the destination of a rename). */
function statusPaths(raw: Uint8Array): string[] {
  const parts = new TextDecoder().decode(raw).split("\0");
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i] as string;
    if (entry.length < 4) continue;
    out.push(entry.slice(3));
    if (entry[0] === "R" || entry[0] === "C") i++; // the source path follows
  }
  return out.sort();
}

async function baseline(dir: string, runDir: string, planned: string[]): Promise<number> {
  await renewLease(runDir);
  if (!isGitCheckout(dir)) return emit(0, { status: "ok", command: "baseline", git: false, changed: "all", note: "not a git checkout: no baseline, verify runs with --changed all" });
  const status = git(dir, ["status", "--porcelain=v1", "-uall", "-z"]);
  if (status.code !== 0) throw new ProjectError("GIT", `git status failed: ${status.err.trim()}`);
  const diff = git(dir, ["diff", "--binary"]);
  if (diff.code !== 0) throw new ProjectError("GIT", `git diff failed: ${diff.err.trim()}`);
  const head = git(dir, ["rev-parse", "HEAD"]);
  const out = join(runDir, "baseline");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "status.z"), status.out);
  writeFileSync(join(out, "diff.patch"), diff.out);
  const dirty = statusPaths(status.out);
  const doc: BaselineFile = {
    schema: SCHEMAS.baseline,
    projectDir: dir,
    takenAt: nowIso(),
    head: head.code === 0 ? new TextDecoder().decode(head.out).trim() : null,
    dirty,
    files: hashFiles(dir, gitFiles(dir)),
  };
  writeFileSync(join(out, "hashes.json"), serialiseDocument("baseline", doc));
  const plannedDirty = planned.filter((p) => dirty.includes(p));
  return emit(plannedDirty.length > 0 ? 3 : 0, {
    status: plannedDirty.length > 0 ? "planned-dirty" : "ok",
    command: "baseline",
    git: true,
    baseline: out,
    head: doc.head,
    files: Object.keys(doc.files).length,
    dirty,
    plannedDirty,
  });
}

/**
 * Files changed since the run's baseline. With `csv`, prints only the value `verify.ts
 * --changed` takes: the comma-separated files, or `all` when there is no baseline or nothing
 * changed (an empty scope would verify nothing).
 */
async function changed(dir: string, runDir: string, csv: boolean): Promise<number> {
  await renewLease(runDir);
  const path = join(runDir, "baseline", "hashes.json");
  const print = (files: string[] | "all"): number => {
    process.stdout.write(`${files === "all" || files.length === 0 ? "all" : files.join(",")}\n`);
    return 0;
  };
  if (!existsSync(path)) return csv ? print("all") : emit(0, { status: "ok", command: "changed", changed: "all", csv: "all", note: "no baseline in this run: the scope is every file" });
  const base = await read(path, "baseline");
  if (resolve(base.projectDir) !== resolve(dir)) throw new ProjectError("INPUT", `${path} is the baseline of ${base.projectDir}, not ${dir}`);
  const now = hashFiles(dir, gitFiles(dir));
  const files = [...new Set([...Object.keys(base.files), ...Object.keys(now)])].filter((f) => base.files[f] !== now[f]).sort();
  return csv ? print(files) : emit(0, { status: "ok", command: "changed", baseline: path, changed: files, csv: files.length === 0 ? "all" : files.join(",") });
}

// ---------------------------------------------------------------------------
// audit
// ---------------------------------------------------------------------------

async function audit(dir: string, item: string, runDir: string, optIn: boolean, recordIt: boolean): Promise<number> {
  const config = await designerConfig(dir);
  if (config === null) throw new ProjectError("INPUT", `${dir}/.claude/designer.json is missing; audit runs in a scratch copy of a set-up project`);
  const { code, result, refusal } = await addItems(dir, [item], runDir, optIn, false, true);
  if (refusal !== null) return emit(code, { status: "refused", command: "audit", item, reason: refusal });
  if (code === 2) return emit(2, { status: "error", code: "CLI", item, message: `shadcn add exited ${result.cli?.code}`, stderr: result.cli?.stderr.slice(-4000) });

  // The audit judges library files as app code: no exemption, chart tokens nowhere.
  const ts = await loadTypescript();
  const auditConfig: DesignerConfig = { ...config, exempt: [], charts: [] };
  const ctx = projectContext(ts, dir, auditConfig);
  if ("error" in ctx) throw new ProjectError("INPUT", ctx.error);
  const judge = classJudge(ctx.themeColours);
  // Registry files are library code: only the token rules judge them, never the screen rules.
  const tokenRules: ReadonlySet<string> = new Set(REGISTRY_AUDIT_RULES);
  const removedByCut: ReadonlySet<string | null> = new Set(T1_REMOVED_BY_CUT);
  const isRemovedByCut = (x: ScanFinding): boolean => x.rule === RULES.T1.id && removedByCut.has(x.code);
  const scanned: string[] = [];
  const findings: ScanFinding[] = [];
  for (const f of result.files) {
    if (/\.[jt]sx?$/.test(f)) {
      scanned.push(f);
      findings.push(...scanAppFile(ts, ctx, judge, f, readFileSync(join(dir, f), "utf8")).findings.filter((x) => tokenRules.has(x.rule)));
    }
  }
  if (result.files.includes(ctx.themeFile)) {
    scanned.push(ctx.themeFile);
    findings.push(...scanTheme(ctx).filter((x) => tokenRules.has(x.rule)));
  }
  const registry = result.approvals[0]?.registry ?? "unknown";
  // Every finding is recorded; one the theme cut removes on install is marked and does not fail.
  const failing = findings.filter((x) => !isRemovedByCut(x));
  const lines = findings.map((x) => `${x.rule} ${x.where} ${x.measured ?? ""}${isRemovedByCut(x) ? " (removed by the theme cut)" : ""}`.trim());
  const entry = { item, date: nowIso().slice(0, 10), verifyStatic: failing.length === 0 ? ("pass" as const) : ("fail" as const), findings: lines };
  let recorded: string | null = null;
  let defaultChanged: string | null = null;
  if (recordIt) {
    const file = await registries();
    const next = {
      ...file,
      registries: file.registries.map((r) => {
        if (r.id !== registry) return r;
        // A failing registry that is on by default goes off, with the reason in its note. The
        // base registry stays on: every other registry installs on top of it.
        if (entry.verifyStatic === "fail" && r.default === "on" && r.role !== "base") {
          defaultChanged = `${r.id}: on → off`;
          const reason = `Off: its token audit failed on ${item} (${entry.date}, ${failing.length} finding${failing.length === 1 ? "" : "s"}); on again only after a passing audit and the user's approval.`;
          return { ...r, default: "off" as const, note: `${reason} ${r.note}`, audit: entry };
        }
        return { ...r, audit: entry };
      }),
    };
    const check = validateDocument("registries", next);
    if (!check.ok) throw new ProjectError("INPUT", `recording the audit would make registries.json invalid: ${check.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
    writeFileSync(REGISTRIES_PATH, `${JSON.stringify(next, null, 2)}\n`);
    recorded = REGISTRIES_PATH;
  }
  return emit(failing.length === 0 ? 0 : 3, { status: entry.verifyStatic, command: "audit", registry, item, files: result.files, kept: result.cli?.kept ?? [], scanned, audit: entry, recorded, defaultChanged });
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
      options: {
        help: { type: "boolean", short: "h" },
        project: { type: "string" },
        run: { type: "string" },
        phase: { type: "string" },
        planned: { type: "string" },
        registry: { type: "string", multiple: true },
        "opt-in": { type: "boolean" },
        "dry-run": { type: "boolean" },
        csv: { type: "boolean" },
        record: { type: "boolean" },
        write: { type: "boolean" },
        "app-root": { type: "string" },
        screens: { type: "string" },
        theme: { type: "string" },
      },
    });
  } catch (e) {
    process.stderr.write(`project.ts: ${(e as Error).message}\n\n${HELP}`);
    return 1;
  }
  const { values: v, positionals } = parsed;
  if (v.help === true) {
    process.stdout.write(HELP);
    return 0;
  }
  const [command, ...rest] = positionals;
  const dir = resolve(v.project ?? process.cwd());
  const usage = (msg: string): number => {
    process.stderr.write(`project.ts: ${msg}\n\n${HELP}`);
    return 1;
  };
  try {
    switch (command) {
      case "detect":
        return await detect(dir);
      case "init-plan":
        return await initPlan(dir);
      case "init-config":
        return await initConfig(dir, v.write === true, { appRoot: v["app-root"], screens: v.screens, theme: v.theme });
      case "hints": {
        const phase = v.phase ?? "all";
        if (phase !== "all" && phase !== "theme") return usage("--phase is all or theme");
        return await hints(dir, phase, v["dry-run"] === true);
      }
      case "registries":
        return await registriesCommand(dir);
      case "baseline": {
        const [run] = rest;
        if (run === undefined) return usage("baseline needs RUN_DIR");
        return await baseline(dir, resolve(run), (v.planned ?? "").split(",").filter((s) => s !== ""));
      }
      case "changed": {
        const [run] = rest;
        if (run === undefined) return usage("changed needs RUN_DIR");
        return await changed(dir, resolve(run), v.csv === true);
      }
      case "add":
        if (rest.length === 0 || v.run === undefined) return usage("add needs at least one item and --run RUN_DIR");
        return await add(dir, rest, resolve(v.run), v["opt-in"] === true, v["dry-run"] === true);
      case "search": {
        const [query] = rest;
        if (query === undefined) return usage("search needs a query");
        return await search(dir, query, v.registry ?? []);
      }
      case "view":
        if (rest.length === 0) return usage("view needs at least one item");
        return await view(dir, rest);
      case "audit": {
        const [item] = rest;
        if (item === undefined || v.run === undefined || v.project === undefined) return usage("audit needs <item>, --project SCRATCH_DIR and --run RUN_DIR");
        return await audit(dir, item, resolve(v.run), v["opt-in"] === true, v.record === true);
      }
      default:
        return usage("choose detect, init-plan, init-config, hints, registries, baseline, changed, add, search, view or audit");
    }
  } catch (e) {
    if (e instanceof ProjectError) return emit(2, { status: "error", code: e.code, message: e.message });
    throw e;
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
