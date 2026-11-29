#!/usr/bin/env bun
/**
 * doctor.ts — reports, and on request installs, what designer's scripts need at runtime.
 *
 * `--check` reports which dependency location is accepted and whether the pinned Chromium is
 * present (see `lib/deps.ts` for the order). `--fix` installs only what is missing, and only
 * inside the plugin data directory:
 *
 *   - packages: `package.json` and `bun.lock` are copied into `<data>/deps/<lockSha>/`, then
 *     `bun install --frozen-lockfile --production --ignore-scripts` runs there, with Bun's
 *     package cache at `<data>/bun-cache`;
 *   - Chromium: the accepted `playwright-core`'s own CLI installs the headless shell into
 *     `<data>/ms-playwright`, with its download directory a fresh `<data>/tmp-*` per run;
 *   - OCR language data (optional): when `tesseract.js` is installed, the pinned English model
 *     is downloaded into `<data>/ocr` and checked against its sha256. OCR is optional, so its
 *     absence never makes the report fail; `ocr` says whether `reference.ts` can read text.
 *
 * The plugin root (a versioned install that is replaced on every update) is never written.
 * Running `--fix` when everything is present changes nothing.
 *
 * Usage:
 *   bun scripts/doctor.ts --check     JSON report
 *   bun scripts/doctor.ts --fix       install what is missing, then the JSON report
 *   bun scripts/doctor.ts --help
 *
 * The data directory comes from `CLAUDE_PLUGIN_DATA`, or from the install layout when the
 * plugin runs from Claude Code's plugin cache.
 *
 * Exit codes: 0 everything present; 1 bad arguments; 2 something missing (after `--fix`:
 * something could not be installed).
 */

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  OCR_LANGUAGE,
  PLUGIN_ROOT,
  chromiumStatus,
  fixCommand,
  inspectLocations,
  lockSha,
  ocrStatus,
  pluginDataDir,
  type ChromiumStatus,
  type DependencyLocation,
  type LocationReport,
  type OcrStatus,
} from "./lib/deps.ts";
import { chromiumSandboxStatus, type SandboxStatus } from "./lib/browser.ts";

export interface DoctorReport {
  ok: boolean;
  pluginRoot: string;
  dataDir: string | null;
  acceptedFrom: DependencyLocation["name"] | null;
  locations: LocationReport[];
  chromium: ChromiumStatus;
  /** Optional: whether `reference.ts` can OCR a PNG. Never affects `ok`. */
  ocr: OcrStatus;
  /**
   * Whether this host lets Chromium start its sandbox, which untrusted and offline captures
   * require; `fix` names the change when it does not. Never affects `ok`: Storybook captures
   * run without it.
   */
  sandbox: SandboxStatus;
  /** The command that installs what is missing; null when nothing is. */
  fix: string | null;
  /** What `--fix` did in this run (empty for `--check`). */
  actions: string[];
}

function report(actions: string[]): DoctorReport {
  const dataDir = pluginDataDir();
  const locations = inspectLocations(PLUGIN_ROOT, dataDir);
  const accepted = locations.find((l) => l.ok) ?? null;
  const chromium = chromiumStatus(accepted, dataDir);
  const ok = accepted !== null && chromium.installed;
  return {
    ok,
    pluginRoot: PLUGIN_ROOT,
    dataDir,
    acceptedFrom: accepted?.name ?? null,
    locations,
    chromium,
    ocr: ocrStatus(accepted, dataDir),
    sandbox: chromiumSandboxStatus(),
    fix: ok ? null : fixCommand(),
    actions,
  };
}

async function run(cmd: string[], env: Record<string, string>): Promise<void> {
  process.stderr.write(`doctor: ${cmd.join(" ")}\n`);
  // The child's stdout goes to stderr: stdout carries only the JSON report.
  const child = Bun.spawn(cmd, { env: { ...process.env, ...env }, stdout: "pipe", stderr: "inherit", stdin: "ignore" });
  const reader = child.stdout.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    process.stderr.write(value);
  }
  const code = await child.exited;
  if (code !== 0) throw new Error(`${cmd.join(" ")} exited ${code}`);
}

/** Downloads the pinned OCR language file into `langPath`, refusing any other bytes. */
async function installOcrLanguage(langPath: string): Promise<string> {
  process.stderr.write(`doctor: GET ${OCR_LANGUAGE.url}\n`);
  const response = await fetch(OCR_LANGUAGE.url, { redirect: "follow", signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${OCR_LANGUAGE.url} answered ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== OCR_LANGUAGE.sha256) throw new Error(`${OCR_LANGUAGE.url} sha256 ${sha}, expected ${OCR_LANGUAGE.sha256}`);
  mkdirSync(langPath, { recursive: true });
  const target = join(langPath, OCR_LANGUAGE.file);
  const partial = `${target}.${process.pid}.${Date.now()}.partial`;
  writeFileSync(partial, bytes);
  renameSync(partial, target);
  return `installed OCR language data (${OCR_LANGUAGE.lang}, ${bytes.length} bytes) into ${langPath}`;
}

async function fix(): Promise<{ actions: string[]; error: string | null }> {
  const actions: string[] = [];
  const dataDir = pluginDataDir();
  if (dataDir === null) {
    return { actions, error: "no plugin data directory: set CLAUDE_PLUGIN_DATA to the plugin's data directory" };
  }
  // A temporary directory of this run's own: two concurrent --fix runs must not delete each other's.
  mkdirSync(dataDir, { recursive: true });
  const env = { BUN_INSTALL_CACHE_DIR: join(dataDir, "bun-cache"), TMPDIR: mkdtempSync(join(dataDir, "tmp-")) };
  try {
    let accepted = inspectLocations(PLUGIN_ROOT, dataDir).find((l) => l.ok) ?? null;
    if (accepted === null) {
      const target = join(dataDir, "deps", lockSha());
      mkdirSync(target, { recursive: true });
      mkdirSync(env.TMPDIR, { recursive: true });
      copyFileSync(join(PLUGIN_ROOT, "package.json"), join(target, "package.json"));
      copyFileSync(join(PLUGIN_ROOT, "bun.lock"), join(target, "bun.lock"));
      await run([process.execPath, "install", "--frozen-lockfile", "--production", "--ignore-scripts", "--no-save", "--cwd", target], env);
      actions.push(`installed packages into ${target}`);
      accepted = inspectLocations(PLUGIN_ROOT, dataDir).find((l) => l.ok) ?? null;
      if (accepted === null) return { actions, error: `packages still incomplete in ${target} after install` };
    }

    const chromium = chromiumStatus(accepted, dataDir);
    if (!chromium.installed) {
      if (chromium.browsersPath === null || chromium.revision === null) {
        return { actions, error: "cannot read the pinned Chromium revision from playwright-core" };
      }
      const cli = join(accepted.dir, "node_modules", "playwright-core", "cli.js");
      if (!existsSync(cli)) return { actions, error: `playwright-core CLI missing at ${cli}` };
      mkdirSync(env.TMPDIR, { recursive: true });
      await run([process.execPath, cli, "install", "--only-shell", "chromium"], { ...env, PLAYWRIGHT_BROWSERS_PATH: chromium.browsersPath });
      actions.push(`installed Chromium headless shell ${chromium.revision} into ${chromium.browsersPath}`);
    }

    const ocr = ocrStatus(accepted, dataDir);
    if (ocr.package && !ocr.language && ocr.langPath !== null) {
      // Optional: a failed download is reported and leaves OCR off; it does not fail --fix.
      try {
        actions.push(await installOcrLanguage(ocr.langPath));
      } catch (e) {
        process.stderr.write(`doctor: OCR language data not installed (OCR stays off): ${(e as Error).message}\n`);
      }
    }
  } catch (e) {
    return { actions, error: (e as Error).message };
  } finally {
    rmSync(env.TMPDIR, { recursive: true, force: true });
  }
  return { actions, error: null };
}

const HELP = `doctor.ts — designer's runtime dependencies (npm packages, Chromium, optional OCR data)

Usage:
  bun scripts/doctor.ts --check     JSON report: accepted dependency location, Chromium revision, OCR
  bun scripts/doctor.ts --fix       install what is missing into the plugin data directory, then report
                                    (OCR language data too, when tesseract.js is installed; optional)
  bun scripts/doctor.ts --help

The data directory is CLAUDE_PLUGIN_DATA, or derived from the plugin cache layout.
Exit codes: 0 everything present; 1 bad arguments; 2 something missing.
`;

async function main(argv: readonly string[]): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(HELP);
    return 0;
  }
  const known = new Set(["--check", "--fix"]);
  const unknown = argv.filter((a) => !known.has(a));
  if (argv.length !== 1 || unknown.length > 0) {
    process.stderr.write(`doctor.ts: expected exactly one of --check or --fix\n\n${HELP}`);
    return 1;
  }
  if (argv[0] === "--check") {
    const r = report([]);
    process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
    return r.ok ? 0 : 2;
  }
  const { actions, error } = await fix();
  const r = report(actions);
  if (error !== null) process.stderr.write(`doctor: ${error}\n`);
  process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  return r.ok ? 0 : 2;
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
