/**
 * deps.ts — the only importer of third-party packages in designer's scripts.
 *
 * Packages are loaded with `await import()` behind typed loaders, from the first dependency
 * location that holds every locked production package at its locked version:
 *
 *   1. `plugin-root` — `<plugin root>/node_modules`, populated by Claude Code's own plugin install.
 *   2. `plugin-data` — `${CLAUDE_PLUGIN_DATA}/deps/<lockSha>/node_modules`, populated by
 *      `doctor.ts --fix` when the plugin-root install is missing or incomplete.
 *
 * Chromium is accepted only at the exact revision the accepted `playwright-core` names in its
 * `browsers.json`, under `${CLAUDE_PLUGIN_DATA}/ms-playwright`.
 *
 * A loader that finds nothing usable writes the fix command to stderr and exits 2: a script
 * that cannot load its dependencies has measured nothing.
 *
 * `${CLAUDE_PLUGIN_DATA}` is substituted into command and agent text by Claude Code, but it is
 * not an environment variable inside the Bash tool. The data directory is therefore read from
 * the `CLAUDE_PLUGIN_DATA` environment variable when a caller sets it, and otherwise derived
 * from the plugin root when that root sits in Claude Code's plugin cache
 * (`<plugins>/cache/<marketplace>/<plugin>/<version>` → `<plugins>/data/<plugin>-<marketplace>`).
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/** The plugin root: this file is `<root>/scripts/lib/deps.ts`. */
export const PLUGIN_ROOT = resolve(import.meta.dir, "..", "..");

export const DOCTOR_SCRIPT = join(PLUGIN_ROOT, "scripts", "doctor.ts");

/** The command every "missing" message names. */
export function fixCommand(): string {
  return `bun "${DOCTOR_SCRIPT}" --fix`;
}

// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------

export type LocationName = "plugin-root" | "plugin-data";

export interface DependencyLocation {
  name: LocationName;
  /** The directory holding `node_modules`. */
  dir: string;
}

export interface PackageProblem {
  name: string;
  /** Locked version. */
  want: string;
  /** Installed version, or null when absent. */
  have: string | null;
}

export interface LocationReport extends DependencyLocation {
  ok: boolean;
  problems: PackageProblem[];
}

/**
 * The plugin data directory, or null when neither the environment nor the install layout
 * names one (a source checkout run without `CLAUDE_PLUGIN_DATA`).
 */
export function pluginDataDir(env: NodeJS.ProcessEnv = process.env, root: string = PLUGIN_ROOT): string | null {
  const fromEnv = env.CLAUDE_PLUGIN_DATA;
  if (fromEnv !== undefined && fromEnv.trim() !== "") return resolve(fromEnv);
  return derivedDataDir(root);
}

/** `<plugins>/cache/<marketplace>/<plugin>/<version>` → `<plugins>/data/<plugin>-<marketplace>`. */
export function derivedDataDir(root: string): string | null {
  const version = resolve(root);
  const plugin = dirname(version);
  const marketplace = dirname(plugin);
  const cache = dirname(marketplace);
  if (basename(cache) !== "cache") return null;
  const name = `${basename(plugin)}-${basename(marketplace)}`.replace(/[^A-Za-z0-9._-]/g, "-");
  return join(dirname(cache), "data", name);
}

/** First 16 hex characters of the sha256 of the plugin's `bun.lock`. */
export function lockSha(root: string = PLUGIN_ROOT): string {
  return createHash("sha256").update(readFileSync(join(root, "bun.lock"))).digest("hex").slice(0, 16);
}

/** Every location that may hold the packages, in acceptance order. */
export function dependencyLocations(root: string = PLUGIN_ROOT, dataDir: string | null = pluginDataDir()): DependencyLocation[] {
  const out: DependencyLocation[] = [{ name: "plugin-root", dir: root }];
  if (dataDir !== null) out.push({ name: "plugin-data", dir: join(dataDir, "deps", lockSha(root)) });
  return out;
}

// ---------------------------------------------------------------------------
// bun.lock: the locked production closure
// ---------------------------------------------------------------------------

interface LockMeta {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

interface LockFile {
  workspaces: Record<string, { dependencies?: Record<string, string> }>;
  packages: Record<string, unknown[]>;
}

export interface LockedPackage {
  /** The bun.lock key: `name`, or `parent/name` for a nested install. */
  key: string;
  name: string;
  version: string;
  /** `node_modules`-relative install directory, e.g. `a/node_modules/b`. */
  installPath: string;
}

function readLock(root: string): LockFile {
  const text = readFileSync(join(root, "bun.lock"), "utf8");
  const parsed = Bun.JSONC.parse(text) as LockFile;
  if (parsed === null || typeof parsed !== "object" || typeof parsed.packages !== "object" || typeof parsed.workspaces !== "object") {
    throw new Error(`${join(root, "bun.lock")} is not a bun text lockfile`);
  }
  return parsed;
}

function splitIdent(ident: string): { name: string; version: string } {
  const at = ident.lastIndexOf("@");
  if (at <= 0) throw new Error(`unexpected bun.lock package id ${ident}`);
  return { name: ident.slice(0, at), version: ident.slice(at + 1) };
}

/** Split a bun.lock key into its chain of package names (`@s/a/b` → `@s/a`, `b`). */
function keyChain(key: string): string[] {
  const parts = key.split("/");
  const chain: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] as string;
    if (part.startsWith("@") && i + 1 < parts.length) {
      chain.push(`${part}/${parts[i + 1] as string}`);
      i++;
    } else {
      chain.push(part);
    }
  }
  return chain;
}

/**
 * The packages a production install must contain: the root workspace's `dependencies` and
 * everything they reach through `dependencies`. Optional dependencies are platform packages
 * (sharp's per-OS builds); an install skips the ones for other platforms, so they are not
 * part of the required set.
 */
export function lockedProductionPackages(root: string = PLUGIN_ROOT): LockedPackage[] {
  const lock = readLock(root);
  const rootWorkspace = lock.workspaces[""];
  if (rootWorkspace === undefined) throw new Error("bun.lock has no root workspace");
  const seen = new Map<string, LockedPackage>();

  const resolveKey = (from: string | null, dep: string): string | null => {
    // A nested install wins over a hoisted one: look from the requiring package upwards.
    let scope = from;
    while (scope !== null) {
      const candidate = `${scope}/${dep}`;
      if (lock.packages[candidate] !== undefined) return candidate;
      const chain = keyChain(scope);
      chain.pop();
      scope = chain.length > 0 ? chain.join("/") : null;
    }
    return lock.packages[dep] !== undefined ? dep : null;
  };

  const visit = (key: string): void => {
    if (seen.has(key)) return;
    const entry = lock.packages[key];
    if (!Array.isArray(entry) || typeof entry[0] !== "string") throw new Error(`bun.lock entry ${key} is malformed`);
    const { name, version } = splitIdent(entry[0]);
    const installPath = keyChain(key).join("/node_modules/");
    seen.set(key, { key, name, version, installPath });
    const meta = (entry.find((x) => x !== null && typeof x === "object" && !Array.isArray(x)) ?? {}) as LockMeta;
    for (const dep of Object.keys(meta.dependencies ?? {})) {
      const depKey = resolveKey(key, dep);
      if (depKey === null) throw new Error(`bun.lock: ${key} depends on ${dep}, which is not locked`);
      visit(depKey);
    }
  };

  for (const dep of Object.keys(rootWorkspace.dependencies ?? {})) {
    const key = resolveKey(null, dep);
    if (key === null) throw new Error(`bun.lock does not lock the dependency ${dep}`);
    visit(key);
  }
  return [...seen.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function installedVersion(dir: string, installPath: string): string | null {
  const manifest = join(dir, "node_modules", installPath, "package.json");
  if (!existsSync(manifest)) return null;
  try {
    const parsed = JSON.parse(readFileSync(manifest, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : null;
  } catch {
    return null;
  }
}

/** Whether `location` holds every locked production package at its locked version. */
export function inspectLocation(location: DependencyLocation, root: string = PLUGIN_ROOT): LocationReport {
  const problems: PackageProblem[] = [];
  for (const pkg of lockedProductionPackages(root)) {
    const have = installedVersion(location.dir, pkg.installPath);
    if (have !== pkg.version) problems.push({ name: pkg.installPath, want: pkg.version, have });
  }
  return { ...location, ok: problems.length === 0, problems };
}

export function inspectLocations(root: string = PLUGIN_ROOT, dataDir: string | null = pluginDataDir()): LocationReport[] {
  return dependencyLocations(root, dataDir).map((l) => inspectLocation(l, root));
}

let acceptedCache: DependencyLocation | null | undefined;

/** The first location every locked package is present in, or null. Cached per process. */
export function acceptedLocation(): DependencyLocation | null {
  if (acceptedCache === undefined) {
    const ok = inspectLocations().find((l) => l.ok);
    acceptedCache = ok === undefined ? null : { name: ok.name, dir: ok.dir };
  }
  return acceptedCache;
}

// ---------------------------------------------------------------------------
// Chromium
// ---------------------------------------------------------------------------

export interface ChromiumStatus {
  /** The revision the accepted `playwright-core` pins, or null when it cannot be read. */
  revision: string | null;
  /** `${CLAUDE_PLUGIN_DATA}/ms-playwright`, or null without a data directory. */
  browsersPath: string | null;
  /** The headless-shell directory checked. */
  path: string | null;
  installed: boolean;
}

/** `chromium-headless-shell`'s revision from `playwright-core/browsers.json` in `locationDir`. */
export function pinnedChromiumRevision(locationDir: string): string | null {
  const file = join(locationDir, "node_modules", "playwright-core", "browsers.json");
  if (!existsSync(file)) return null;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { browsers?: { name?: string; revision?: string }[] };
  const browsers = parsed.browsers ?? [];
  const shell = browsers.find((b) => b.name === "chromium-headless-shell") ?? browsers.find((b) => b.name === "chromium");
  return typeof shell?.revision === "string" ? shell.revision : null;
}

export function browsersPath(dataDir: string | null = pluginDataDir()): string | null {
  return dataDir === null ? null : join(dataDir, "ms-playwright");
}

export function chromiumStatus(location: DependencyLocation | null, dataDir: string | null = pluginDataDir()): ChromiumStatus {
  const revision = location === null ? null : pinnedChromiumRevision(location.dir);
  const bp = browsersPath(dataDir);
  if (revision === null || bp === null) return { revision, browsersPath: bp, path: null, installed: false };
  const path = join(bp, `chromium_headless_shell-${revision}`);
  return { revision, browsersPath: bp, path, installed: existsSync(join(path, "INSTALLATION_COMPLETE")) };
}

// ---------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------

function exitMissing(what: string): never {
  process.stderr.write(`designer: ${what}. Run: ${fixCommand()}\n`);
  process.exit(2);
}

async function importFrom<T>(pkg: string): Promise<T> {
  const location = acceptedLocation();
  if (location === null) exitMissing(`dependencies missing (${pkg})`);
  let resolved: string;
  try {
    resolved = Bun.resolveSync(pkg, location.dir);
  } catch {
    exitMissing(`dependency ${pkg} does not resolve from ${location.dir}`);
  }
  return (await import(resolved)) as T;
}

/** sharp's default export: the `sharp(input)` constructor function. */
export type SharpModule = typeof import("sharp").default;
export type PlaywrightModule = typeof import("playwright-core");
export type PngjsModule = typeof import("pngjs");
export type Pixelmatch = (
  img1: Uint8Array | Uint8ClampedArray,
  img2: Uint8Array | Uint8ClampedArray,
  output: Uint8Array | Uint8ClampedArray | null,
  width: number,
  height: number,
  options?: { threshold?: number; includeAA?: boolean; alpha?: number; diffColor?: [number, number, number] },
) => number;

function defaultExport<T>(mod: unknown): T {
  const withDefault = mod as { default?: unknown };
  return (withDefault.default ?? mod) as T;
}

export async function loadSharp(): Promise<SharpModule> {
  return defaultExport<SharpModule>(await importFrom<unknown>("sharp"));
}

export async function loadPngjs(): Promise<PngjsModule> {
  return importFrom<PngjsModule>("pngjs");
}

export async function loadPixelmatch(): Promise<Pixelmatch> {
  return defaultExport<Pixelmatch>(await importFrom<unknown>("pixelmatch"));
}

/**
 * `playwright-core`, with `PLAYWRIGHT_BROWSERS_PATH` pointed at the plugin data directory and
 * the pinned Chromium revision present. Exits 2 naming `doctor.ts --fix` otherwise.
 */
export async function loadPlaywright(): Promise<PlaywrightModule> {
  const location = acceptedLocation();
  if (location === null) exitMissing("dependencies missing (playwright-core)");
  const chromium = chromiumStatus(location);
  if (chromium.browsersPath === null) exitMissing("no plugin data directory (CLAUDE_PLUGIN_DATA is not set), so Chromium has no install location");
  if (!chromium.installed) exitMissing(`Chromium ${chromium.revision ?? "(unknown revision)"} is not installed under ${chromium.browsersPath}`);
  process.env.PLAYWRIGHT_BROWSERS_PATH = chromium.browsersPath;
  return importFrom<PlaywrightModule>("playwright-core");
}

// ---------------------------------------------------------------------------
// OCR (optional): tesseract.js and its English language data
// ---------------------------------------------------------------------------

export type TesseractModule = typeof import("tesseract.js");

/**
 * The pinned English LSTM model. `doctor.ts --fix` downloads it once into the plugin data
 * directory and checks this hash; OCR then loads it from disk with no network step, because
 * tesseract.js otherwise fetches it from a CDN on first use.
 */
export const OCR_LANGUAGE = {
  lang: "eng",
  file: "eng.traineddata.gz",
  url: "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz",
  sha256: "45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91",
  bytes: 2952873,
} as const;

export interface OcrStatus {
  /** tesseract.js resolves from the accepted dependency location (an optional dependency). */
  package: boolean;
  /** `<data>/ocr`, or null without a data directory. */
  langPath: string | null;
  /** The language file is present with the pinned hash. */
  language: boolean;
  available: boolean;
  /** Why OCR is unavailable; null when it is available. */
  reason: string | null;
}

export function ocrLangPath(dataDir: string | null = pluginDataDir()): string | null {
  return dataDir === null ? null : join(dataDir, "ocr");
}

/** Whether the language file at `langPath` is the pinned one. Hashes the file (about 3 MB). */
export function ocrLanguagePresent(langPath: string | null): boolean {
  if (langPath === null) return false;
  const file = join(langPath, OCR_LANGUAGE.file);
  if (!existsSync(file)) return false;
  return createHash("sha256").update(readFileSync(file)).digest("hex") === OCR_LANGUAGE.sha256;
}

function tesseractResolves(location: DependencyLocation | null): boolean {
  if (location === null) return false;
  try {
    Bun.resolveSync("tesseract.js", location.dir);
    return true;
  } catch {
    return false;
  }
}

export function ocrStatus(location: DependencyLocation | null = acceptedLocation(), dataDir: string | null = pluginDataDir()): OcrStatus {
  const pkg = tesseractResolves(location);
  const langPath = ocrLangPath(dataDir);
  const language = ocrLanguagePresent(langPath);
  let reason: string | null = null;
  if (!pkg) reason = "tesseract.js is not installed (an optional dependency)";
  else if (langPath === null) reason = "no plugin data directory (CLAUDE_PLUGIN_DATA is not set) to hold the OCR language data";
  else if (!language) reason = `the OCR language data is not installed under ${langPath}`;
  return { package: pkg, langPath, language, available: reason === null, reason };
}

/**
 * tesseract.js, or null when OCR is unavailable (OCR is optional: a caller reports "text not
 * scored" rather than exiting). Never triggers a download: the caller passes `langPath` from
 * `ocrStatus()` with `cacheMethod: "none"`.
 */
export async function loadTesseract(): Promise<{ module: TesseractModule; langPath: string } | { module: null; reason: string }> {
  const location = acceptedLocation();
  const status = ocrStatus(location);
  if (!status.available || location === null || status.langPath === null) return { module: null, reason: status.reason ?? "dependencies missing" };
  const mod = defaultExport<TesseractModule>(await import(Bun.resolveSync("tesseract.js", location.dir)));
  return { module: mod, langPath: status.langPath };
}

/** The TypeScript compiler API: `verify.ts` parses library components, stories and app code with it. */
export type TypescriptModule = typeof import("typescript");

export async function loadTypescript(): Promise<TypescriptModule> {
  return defaultExport<TypescriptModule>(await importFrom<unknown>("typescript"));
}

/**
 * The pinned shadcn CLI's entry file (`shadcn/dist/index.js`) in the accepted location, run as
 * `process.execPath <entry> …`: the `.bin` link's shebang needs `node`, and only `bun` is
 * declared. Exits 2 naming `doctor.ts --fix` when it is missing or not at `version`.
 */
export function shadcnEntry(version: string): string {
  const location = acceptedLocation();
  if (location === null) exitMissing("dependencies missing (shadcn)");
  const pkg = join(location.dir, "node_modules", "shadcn", "package.json");
  if (!existsSync(pkg)) exitMissing(`shadcn is not installed in ${location.dir}`);
  const meta = JSON.parse(readFileSync(pkg, "utf8")) as { version?: string; bin?: string | Record<string, string> };
  if (meta.version !== version) exitMissing(`shadcn ${meta.version ?? "(unknown)"} is installed, the pinned CLI is ${version}`);
  const bin = typeof meta.bin === "string" ? meta.bin : (meta.bin?.shadcn ?? "./dist/index.js");
  const entry = join(dirname(pkg), bin);
  if (!existsSync(entry)) exitMissing(`shadcn's entry ${entry} is missing`);
  return entry;
}

/**
 * The production UMD builds of `react` and `react-dom` in the accepted location, keyed by file
 * name (`react.production.min.js`, `react-dom.production.min.js`). A Design System build ships
 * them in `components/lib`, and `design-link.ts --render` loads them offline. Exits 2 naming
 * `doctor.ts --fix` when either is missing or not at `version`.
 */
export function reactUmdFiles(version: string): Record<string, string> {
  const location = acceptedLocation();
  if (location === null) exitMissing("dependencies missing (react, react-dom)");
  const out: Record<string, string> = {};
  for (const name of ["react", "react-dom"]) {
    const pkg = join(location.dir, "node_modules", name, "package.json");
    if (!existsSync(pkg)) exitMissing(`${name} is not installed in ${location.dir}`);
    const have = (JSON.parse(readFileSync(pkg, "utf8")) as { version?: string }).version;
    if (have !== version) exitMissing(`${name} ${have ?? "(unknown)"} is installed, the Design System loads ${version}`);
    const file = `${name}.production.min.js`;
    const path = join(dirname(pkg), "umd", file);
    if (!existsSync(path)) exitMissing(`${name}'s UMD build ${path} is missing`);
    out[file] = path;
  }
  return out;
}

/** axe-core's browser source, injected into a page to run an audit there. */
export async function loadAxeSource(): Promise<string> {
  const mod = defaultExport<{ source?: unknown }>(await importFrom<unknown>("axe-core"));
  if (typeof mod.source !== "string") exitMissing("axe-core does not expose its browser source");
  return mod.source;
}
