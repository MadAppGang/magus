/**
 * check.ts — the ONE evaluator of "is code-search set up in this project".
 *
 * The SessionStart hook, `scripts/setup/status.ts` and `mcp/server.ts` all call it, so
 * the three surfaces cannot disagree about which state holds or how to phrase the
 * question. Dependency direction: `scripts/` and `hooks/` import this; this imports
 * nothing from either.
 *
 * ALL IO IS INJECTED through `CheckIo`, and the split is the contract:
 *
 *   fast path (`evaluateSetup`)  settings reads, PATH lookups, file stats. ZERO process
 *                                spawns, ZERO fetches — it never touches `io.run` or
 *                                `io.fetchText`. The hook runs it on every session start
 *                                inside a 5 s budget.
 *   deep (`checkSetup`, deep)    adds the engine's version probe.
 *   updates (checkUpdates)       adds the npm / PyPI latest-version lookups, 5 s each.
 *
 * States are evaluated in `SETUP_STATE_ORDER`; the first that holds is the headline and
 * every problem found is still listed in `findings`.
 *
 * No ripgrep shim is evaluated here: the plugin ships none. A code-search 8.1 shim left on
 * the machine is the setup CLI's `status` and `remove-rg-shim` business.
 */

import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { CATALOG, catalogEntry, shellQuote, type CatalogEntry } from "../adapters/catalog";
import {
  loadSettings,
  settingsLayerPaths,
  type EngineSpec,
  type LayerReport,
  type SetupPreference,
} from "../core/settings";
import {
  NEEDS_SETUP,
  SETUP_COMMAND,
  SETUP_STATE_ORDER,
  setupAdvice,
  type SetupAdvice,
  type SetupFinding,
  type SetupFindingCode,
  type SetupState,
  type SetupStateId,
} from "../core/setup-state";
import type { FileKind } from "../core/index-descriptor";
import {
  indexQuestionOwner,
  inheritedLayerNames,
  parseWorktreeState,
  resolveWorktree,
  worktreeIndexCommand,
  worktreeStatePath,
  type WorktreeLayout,
} from "../core/worktree";

/** The sentence a linked worktree's index question gains when the main checkout has no index. */
export const INDEX_MAIN_FIRST_HINT =
  "Indexing from here builds the index in the main checkout too, so later worktrees start from it.";

// ---------------------------------------------------------------------------
// IO
// ---------------------------------------------------------------------------

export interface RunOptions {
  cwd?: string;
  timeoutMs: number;
  /** Merged over the parent's environment. */
  env?: Readonly<Record<string, string>>;
  /** Characters of stdout to keep (the LAST ones); default 64 Ki. A caller that parses the whole of stdout raises it. */
  maxStdoutBytes?: number;
  /**
   * Start the child as the leader of its own process group, and send the deadline's SIGTERM and
   * SIGKILL to the whole group, so a launcher's worker dies with it. A child in its own group
   * no longer receives the terminal's Ctrl-C, so interactive callers leave this off.
   */
  ownProcessGroup?: boolean;
}

export interface RunResult {
  /** null when the process was killed by a signal or never started. */
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Set when the process could not be started at all (ENOENT, EACCES). */
  spawnError?: string;
  /** Present (true) only when a stream outgrew its limit and its FRONT was dropped: the text is not the whole output. */
  truncated?: boolean;
}

export type PathKind = "missing" | "file" | "directory" | "other";

export interface CheckIo {
  /** The process environment: PATH, UV_TOOL_DIR, XDG_DATA_HOME. */
  env: Readonly<Record<string, string | undefined>>;
  /** undefined for absent OR unreadable. Never throws. */
  readText(path: string): string | undefined;
  /** undefined for absent OR unreadable. Never throws. */
  readBytes(path: string): Uint8Array | undefined;
  /** What is at `path` after following symlinks. Never throws. */
  kind(path: string): PathKind;
  /** A regular file (after symlinks) with an execute bit for this user. Never throws. */
  isExecutable(path: string): boolean;
  /** undefined when it cannot be resolved. Never throws. */
  realpath(path: string): string | undefined;
  /** Modification time in ms, undefined when it cannot be read. Never throws. A `CheckIo`
   *  is a `ReadPort` (core/worktree.ts). */
  mtimeMs(path: string): number | undefined;
  /** Deep only. The fast path must never call it. */
  run?(argv: readonly string[], opts: RunOptions): Promise<RunResult>;
  /** Updates only. Resolves undefined on any failure, including the timeout. */
  fetchText?(url: string, timeoutMs: number): Promise<string | undefined>;
}

// ---------------------------------------------------------------------------
// Paths and commands every surface names
// ---------------------------------------------------------------------------

export function setupSkillPath(pluginRoot: string): string {
  return join(pluginRoot, "skills", "setup", "SKILL.md");
}

export function setupScriptPath(pluginRoot: string): string {
  return join(pluginRoot, "scripts", "setup.ts");
}

/**
 * A copy-pasteable invocation of the setup CLI. `--env-file=/dev/null` because bun
 * autoloads a `.env` from the cwd before any user code runs, and a project whose `.env`
 * is a FIFO would hang it; `--config=/dev/null` for the same reason with `bunfig.toml`.
 */
export function setupCliCommand(pluginRoot: string, args: readonly string[]): string {
  return shellQuote(["bun", "--env-file=/dev/null", "--config=/dev/null", setupScriptPath(pluginRoot), ...args]);
}

export function dismissCommandFor(pluginRoot: string, projectDir: string): string {
  return setupCliCommand(pluginRoot, ["dismiss", "--project", projectDir]);
}

/** The three settings layers by name, lowest precedence first. */
export type LayerName = "user" | "project" | "local";
export const LAYER_NAMES: readonly LayerName[] = ["user", "project", "local"];

export function layerPath(layer: LayerName, home: string, projectDir: string): string {
  const [user, project, local] = settingsLayerPaths(home, projectDir);
  const path = layer === "user" ? user : layer === "project" ? project : local;
  if (path === undefined) throw new TypeError(`layerPath: no path for ${layer}`);
  return path;
}

/** What a settings write is for; the two differ only in their default layer. */
export type WritePurpose = "configure" | "dismiss";

/**
 * The layer a write goes to: `flag` when given; otherwise, for `configure`, the most
 * specific layer where the plugin is enabled (local, then project, then user; none →
 * local); for `dismiss`, `project` when the plugin is enabled there, else `local` (never
 * the user file: a dismissal is about one project).
 */
export function targetLayer(
  purpose: WritePurpose,
  flag: LayerName | undefined,
  enabledIn: readonly LayerName[],
): LayerName {
  if (flag !== undefined) return flag;
  if (purpose === "dismiss") return enabledIn.includes("project") ? "project" : "local";
  for (const layer of ["local", "project", "user"] as const) {
    if (enabledIn.includes(layer)) return layer;
  }
  return "local";
}

/**
 * The layer a write goes to when the caller names none, and the one `status` recommends.
 * `targetLayer`, except that in a linked worktree writing to the main checkout a `project`
 * default becomes `local`: the project layer there is this branch's committed file, which
 * reaches later worktrees only once merged, while the main checkout's local settings reach
 * every worktree at once.
 */
export function defaultLayer(purpose: WritePurpose, enabledIn: readonly LayerName[], linked: boolean): LayerName {
  const layer = targetLayer(purpose, undefined, enabledIn);
  return linked && layer === "project" ? "local" : layer;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

export interface CheckInput {
  pluginRoot: string;
  projectDir: string;
  home: string;
  /** Adds the version probe. */
  deep?: boolean;
  /** Adds latest-version lookups (and the version probe they compare against). */
  checkUpdates?: boolean;
}

export interface EngineReport {
  id: string;
  /** The id is one this build ships. */
  known: boolean;
  /** Settings carry an `engines.<id>` block. */
  hasBlock: boolean;
  command?: string;
  /** Where `command` resolved, when it did. */
  commandPath?: string;
  /** For engines installed with extras: whether uv's receipt still records them.
   *  Absent when no receipt was found (nothing is claimed either way). */
  extrasRecorded?: boolean;
  receiptPath?: string;
  /** Project-relative marker, when the engine has a project step. */
  indexMarker?: string;
  /** This project's own marker is a regular file (in a linked worktree: this worktree's). */
  indexed?: boolean;
  /**
   * Linked worktree only, engines with a project step whose index is not engine-managed: the
   * main checkout's marker is a regular file.
   */
  mainIndexed?: boolean;
  /**
   * Engines with a project step: nothing is left to index. Outside a linked worktree, and for
   * an engine-managed index (the engine indexes each checkout itself), `indexed`. Otherwise in
   * a linked worktree `indexed && mainIndexed` (this worktree has its index, and later
   * worktrees can start from the main checkout's).
   */
  indexComplete?: boolean;
  /** Deep/updates only. */
  version?: string;
  latest?: string;
}

export interface WorktreeReport {
  /** This project directory inside the main checkout. */
  mainProjectDir: string;
  /**
   * The main checkout's own settings (user, main project, main local) set an engine (a name
   * or `false`) or `setup: "dismissed"`, and give the same engine and setup preference this
   * worktree reads, so later worktrees inherit this setup. false when the setup lives only
   * in this worktree's files, and when nothing is set anywhere.
   */
  mainConfigured: boolean;
}

export interface SetupReport extends SetupState {
  pluginRoot: string;
  projectDir: string;
  home: string;
  layers: readonly LayerReport[];
  engine?: string | false;
  setup?: SetupPreference;
  /** Settings layers where `enabledPlugins["code-search@<marketplace>"]` is true. */
  enabledIn: readonly LayerName[];
  /** The layer a `configure` with no `--layer` writes, and the one setup recommends (`defaultLayer`). */
  defaultLayer: LayerName;
  /** Present only in a linked git worktree. */
  worktree?: WorktreeReport;
  engineReport?: EngineReport;
  deep: boolean;
  /** Present exactly when the headline prompts. */
  advice?: SetupAdvice;
}

// ---------------------------------------------------------------------------
// Fast path
// ---------------------------------------------------------------------------

/**
 * The fast check. Synchronous by construction: it has no way to await a process or a
 * fetch, which is what keeps the hook inside its budget.
 */
export function evaluateSetup(input: CheckInput, io: CheckIo): SetupReport {
  const findings: SetupFinding[] = [];
  const { pluginRoot, projectDir, home } = input;
  const add = (finding: SetupFinding): void => {
    findings.push(finding);
  };

  // Five layers in a linked worktree (the main tree's setup is inherited, read-through).
  const layout = resolveWorktree(projectDir, io);
  const load = loadSettings({ home, projectDir, readFileText: (path) => io.readText(path) }, layout);

  for (const layer of load.layers) {
    if (layer.status === "malformed" || layer.status === "wrong-shape" || layer.status === "unreadable") {
      add({
        code: "settings_invalid",
        level: "problem",
        message: `${layer.path} is ${layer.status}, so none of its code-search settings are in effect.`,
        path: layer.path,
      });
    }
  }

  const { engine, setup, engines } = load.settings;
  const enabledIn = enabledLayers(io, home, projectDir);
  // Three names however many rows: `loadSettings` pads a missing project dir to three rows.
  const layerNames = projectDir === "" ? ["user", "project", "local"] : inheritedLayerNames(layout, true);
  const report: Omit<SetupReport, "headline" | "findings"> = {
    pluginRoot,
    projectDir,
    home,
    layers: load.layers.map((layer, index) => ({ ...layer, name: layerNames[index] ?? "settings" })),
    enabledIn,
    defaultLayer: defaultLayer("configure", enabledIn, layout.kind === "linked"),
    deep: false,
  };
  if (engine !== undefined) report.engine = engine;
  if (setup !== undefined) report.setup = setup;
  if (layout.kind === "linked") {
    // What a later worktree would inherit: the main checkout's own three layers.
    const main = loadSettings({ home, projectDir: layout.mainProjectDir, readFileText: (path) => io.readText(path) }).settings;
    // Nothing set in the main checkout is not a configured main checkout, even when this
    // worktree sets nothing either.
    const mainDecided = main.engine !== undefined || main.setup === "dismissed";
    report.worktree = {
      mainProjectDir: layout.mainProjectDir,
      mainConfigured:
        mainDecided && main.engine === engine && (main.setup ?? "active") === (setup ?? "active"),
    };
  }

  // `none` is terminal: the user chose Grep, Glob and Read as they come.
  if (engine === undefined) {
    add({
      code: "unconfigured",
      level: "problem",
      message: "No engine is configured for this project.",
      remedy: SETUP_COMMAND,
    });
  } else if (engine !== false) {
    report.engineReport = evaluateEngine(engine, engines, input, io, add, layout, setup);
  }

  return finish(report, findings, input);
}

/**
 * The full check: the fast path, then whatever `deep` and `checkUpdates` add. The only
 * entry point that may spawn or fetch, and only through the injected `io`.
 */
export async function checkSetup(input: CheckInput, io: CheckIo): Promise<SetupReport> {
  const fast = evaluateSetup(input, io);
  if (input.deep !== true && input.checkUpdates !== true) return fast;

  const findings: SetupFinding[] = [...fast.findings];
  const report: Omit<SetupReport, "headline" | "findings" | "advice"> = { ...fast, deep: input.deep === true };
  delete (report as Partial<SetupReport>).advice;

  if (io.run === undefined) throw new TypeError("checkSetup: deep checks need io.run");

  const engineReport = report.engineReport;
  const entry = engineReport === undefined ? undefined : catalogEntry(engineReport.id);
  if (engineReport !== undefined && entry !== undefined && engineReport.commandPath !== undefined) {
    const version = await probeVersion(entry, input, io);
    if (version !== undefined) engineReport.version = version;

    if (input.checkUpdates === true) {
      const latest = await latestVersion(entry, io);
      if (latest !== undefined) engineReport.latest = latest;
      if (version !== undefined && latest !== undefined && compareVersions(version, latest) < 0) {
        findings.push({
          code: "engine_behind",
          level: "info",
          message: `${engineReport.id} ${version} is installed; ${latest} is the latest release.`,
          remedy: setupCliCommand(input.pluginRoot, ["upgrade", engineReport.id]),
        });
      }
    }
  }

  return finish(report, findings, input);
}

// ---------------------------------------------------------------------------
// Settings layers, read raw for the key that lives outside the code-search block
// ---------------------------------------------------------------------------

/** Settings layers where `enabledPlugins["code-search@<marketplace>"]` is true. */
export function enabledLayers(io: CheckIo, home: string, projectDir: string): LayerName[] {
  const out: LayerName[] = [];
  for (const layer of LAYER_NAMES) {
    const root = parseObject(io.readText(layerPath(layer, home, projectDir)));
    const enabled = root?.["enabledPlugins"];
    if (!isPlainObject(enabled)) continue;
    const on = Object.entries(enabled).some(([id, value]) => id.startsWith("code-search@") && value === true);
    if (on) out.push(layer);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

function evaluateEngine(
  id: string,
  engines: Readonly<Record<string, EngineSpec>>,
  input: CheckInput,
  io: CheckIo,
  add: (finding: SetupFinding) => void,
  layout: WorktreeLayout,
  setup: SetupPreference | undefined,
): EngineReport {
  const entry = catalogEntry(id);
  // Own properties only: an id like `constructor` names an Object.prototype member.
  const spec = Object.hasOwn(engines, id) ? engines[id] : undefined;
  const report: EngineReport = { id, known: entry !== undefined, hasBlock: spec !== undefined };
  const cli = (args: readonly string[]): string => setupCliCommand(input.pluginRoot, args);

  if (entry === undefined) {
    add({
      code: "engine_unknown",
      level: "problem",
      message: `"${id}" is not an engine this plugin ships (it ships ${SHIPPED_ENGINE_IDS.join(", ")}).`,
      remedy: SETUP_COMMAND,
    });
    return report;
  }
  if (spec === undefined) {
    add({
      code: "engine_unknown",
      level: "problem",
      message: `The engine is "${id}", but no settings layer has an engines.${id} block to start it with.`,
      remedy: cli(["configure", id]),
    });
    return report;
  }

  report.command = spec.command;
  const commandPath = resolveCommand(spec, input.projectDir, io);
  if (commandPath === undefined) {
    add({
      code: "engine_missing",
      level: "problem",
      message: `${spec.command}, which starts ${id}, is not on PATH.`,
      remedy: cli(["install", id]),
    });
  } else {
    report.commandPath = commandPath;
    const extras = entry.package.extras;
    if (extras !== undefined && extras.length > 0) {
      const receipt = findUvReceipt(commandPath, entry.package.name, input.home, io);
      if (receipt !== undefined) {
        report.receiptPath = receipt.path;
        report.extrasRecorded = receiptRecordsExtras(receipt.text, entry.package.name, extras);
        if (!report.extrasRecorded) {
          add({
            code: "engine_missing",
            level: "problem",
            message:
              `${entry.package.name} is installed without the [${extras.join(",")}] extra ` +
              `(uv receipt ${receipt.path}), so ${spec.command} cannot start.`,
            remedy: cli(["install", id]),
            path: receipt.path,
          });
        }
      }
    }
  }

  const step = entry.projectStep;
  if (step !== undefined) {
    report.indexMarker = step.marker;
    const markerPath = join(input.projectDir, step.marker);
    // In a linked worktree the marker counts only when it is real: a symlink (at the marker or any
    // ancestor) that leads into main's index is not this worktree's index.
    report.indexed =
      layout.kind === "linked"
        ? plainKind(io, layout.root, join(layout.relative, step.marker)) === "file"
        : io.kind(markerPath) !== "missing";
    if (layout.kind === "linked" && entry.index?.worktrees === "engine-managed") {
      // The engine indexes each checkout itself on its first search: the main checkout's index
      // says nothing about this worktree, so it is not reported.
      report.indexComplete = report.indexed;
    } else if (layout.kind === "linked") {
      report.mainIndexed = plainKind(io, layout.mainRoot, join(layout.relative, step.marker)) === "file";
      // Any other kind needs an index here AND one in the main checkout for later worktrees.
      report.indexComplete = report.indexed && report.mainIndexed;
    } else {
      report.indexComplete = report.indexed;
    }
    if (!report.indexed) {
      const worktree = worktreeIndexFacts(entry, id, layout, setup, input, io);
      // The start hook (or the engine itself) owns the outcome: a question now would be
      // followed by a successful copy, or asked about an index the engine serves.
      if (worktree.owner === "evaluator") {
        const base = `${id} has not been set up for this project: ${step.marker} does not exist.`;
        add({
          code: "index_missing",
          level: "problem",
          message: worktree.hint ? `${base} ${INDEX_MAIN_FIRST_HINT}` : base,
          remedy: cli(["index", id]),
          path: markerPath,
        });
      }
    }
  }
  return report;
}

/**
 * Who raises `index_missing` in a linked worktree, and whether the question carries the
 * "index the main project first" tip. Static facts plus the state record, so this and the
 * start hook cannot both ask (or both stay silent). A main tree is always "evaluator" with
 * no tip.
 */
function worktreeIndexFacts(
  entry: CatalogEntry,
  engineId: string,
  layout: WorktreeLayout,
  setup: SetupPreference | undefined,
  input: CheckInput,
  io: CheckIo,
): { owner: "hook" | "engine" | "evaluator"; hint: boolean } {
  if (layout.kind !== "linked") return { owner: "evaluator", hint: false };
  const descriptor = entry.index;
  const mainMarker: FileKind =
    descriptor === undefined ? "missing" : plainKind(io, layout.mainRoot, join(layout.relative, descriptor.path));
  // The command the start hook would run here, whatever the descriptor kind: the same helper
  // the hook uses, so a rebuild in progress is the hook's question, not this one's.
  const command = worktreeIndexCommand(descriptor)?.[0];
  const state = parseWorktreeState(
    io.readText(worktreeStatePath(io.env, input.home, input.projectDir)),
    layout.incarnation,
  );
  const owner = indexQuestionOwner({
    claudishChild: io.env["CLAUDISH_PANE_CHILD"] === "1",
    layout,
    engineId,
    setup: setup ?? "active",
    descriptor,
    commandOnPath: command !== undefined && whichOnPath(command, io.env["PATH"], io) !== undefined,
    mainMarker,
    worktreeMarker: descriptor === undefined ? "missing" : plainKind(io, layout.root, join(layout.relative, descriptor.path)),
    ownedTracked: false,
    state,
  });
  // Only a copy starts from the main checkout's index, so only a copy is helped by the tip.
  return { owner, hint: descriptor?.worktrees === "copy" && mainMarker !== "file" };
}

/**
 * What is at `root/rel`, "file" only for a regular file reached without a symlink: every
 * path from the root to the entry must resolve to itself. The fast path's counterpart of
 * the start hook's `containedKind`, from the read-only `CheckIo` (which has no lstat).
 */
export function plainKind(io: CheckIo, root: string, rel: string): FileKind {
  const realRoot = io.realpath(root);
  if (realRoot === undefined || isAbsolute(rel)) return "other";
  const segments = rel.split("/").filter((s) => s !== "" && s !== ".");
  if (segments.includes("..")) return "other";
  for (let n = 1; n <= segments.length; n += 1) {
    const lexical = join(root, ...segments.slice(0, n));
    const kind = io.kind(lexical);
    if (kind === "missing") return "missing";
    if (io.realpath(lexical) !== join(realRoot, ...segments.slice(0, n))) return "other";
    if (n < segments.length && kind !== "directory") return "other";
  }
  const kind = io.kind(join(root, ...segments));
  return kind === "file" || kind === "directory" ? kind : "other";
}

/**
 * Where the engine's `command` resolves, the way `spawn` will resolve it: a path is taken
 * as it stands (relative to the server's cwd), a bare name is looked up on PATH — the
 * engine's own `env.PATH` when its settings set one, since that is the PATH spawn uses.
 */
function resolveCommand(spec: EngineSpec, projectDir: string, io: CheckIo): string | undefined {
  if (spec.command.includes("/")) {
    const path = isAbsolute(spec.command) ? spec.command : resolve(spec.cwd ?? projectDir, spec.command);
    return io.isExecutable(path) ? path : undefined;
  }
  return whichOnPath(spec.command, spec.env?.["PATH"] ?? io.env["PATH"], io);
}

/** PATH lookup with plain file stats. No process, no shell. */
export function whichOnPath(name: string, pathEnv: string | undefined, io: CheckIo): string | undefined {
  if (pathEnv === undefined || pathEnv === "") return undefined;
  for (const dir of pathEnv.split(":")) {
    if (dir === "") continue;
    const candidate = join(dir, name);
    if (io.isExecutable(candidate)) return candidate;
  }
  return undefined;
}

/**
 * uv's tool receipt for `packageName`: first beside the resolved binary
 * (`<tool dir>/<package>/bin/<binary>` → `<tool dir>/<package>/uv-receipt.toml`), then in
 * uv's default tool directory. No `uv` process — the fast path spawns nothing.
 */
function findUvReceipt(
  binaryPath: string,
  packageName: string,
  home: string,
  io: CheckIo,
): { path: string; text: string } | undefined {
  const candidates: string[] = [];
  const real = io.realpath(binaryPath);
  if (real !== undefined && basename(dirname(real)) === "bin") {
    candidates.push(join(dirname(dirname(real)), "uv-receipt.toml"));
  }
  const dataHome = io.env["XDG_DATA_HOME"] ?? join(home, ".local", "share");
  const toolDir = io.env["UV_TOOL_DIR"] ?? join(dataHome, "uv", "tools");
  candidates.push(join(toolDir, packageName, "uv-receipt.toml"));

  for (const path of candidates) {
    const text = io.readText(path);
    if (text !== undefined) return { path, text };
  }
  return undefined;
}

/**
 * For an engine installed with extras: whether uv's receipt beside `binaryPath` still
 * records them. undefined when the engine names no extras or no receipt was found —
 * then nothing is claimed either way.
 */
export function extrasRecorded(
  entry: CatalogEntry,
  binaryPath: string,
  home: string,
  io: CheckIo,
): boolean | undefined {
  const extras = entry.package.extras;
  if (extras === undefined || extras.length === 0) return undefined;
  const receipt = findUvReceipt(binaryPath, entry.package.name, home, io);
  return receipt === undefined ? undefined : receiptRecordsExtras(receipt.text, entry.package.name, extras);
}

/** `requirements = [{ name = "graphifyy", extras = ["mcp"] }]` names every extra. */
export function receiptRecordsExtras(text: string, packageName: string, extras: readonly string[]): boolean {
  for (const table of text.matchAll(/\{[^{}]*\}/gu)) {
    const body = table[0];
    const name = /\bname\s*=\s*"([^"]+)"/u.exec(body)?.[1];
    if (name !== packageName) continue;
    const list = /\bextras\s*=\s*\[([^\]]*)\]/u.exec(body)?.[1] ?? "";
    const recorded = new Set([...list.matchAll(/"([^"]+)"/gu)].map((m) => m[1]));
    return extras.every((extra) => recorded.has(extra));
  }
  return false;
}

// ---------------------------------------------------------------------------
// Deep: the engine's version
// ---------------------------------------------------------------------------

const VERSION_PROBE_TIMEOUT_MS = 15_000;
export const UPDATE_LOOKUP_TIMEOUT_MS = 5_000;

/** The FIRST line of stdout only: mnemex may append an update notice after ~2 s. */
async function probeVersion(entry: CatalogEntry, input: CheckInput, io: CheckIo): Promise<string | undefined> {
  const run = io.run;
  if (run === undefined) return undefined;
  const result = await run(entry.versionProbe.argv, { cwd: input.home, timeoutMs: VERSION_PROBE_TIMEOUT_MS });
  if (result.spawnError !== undefined) return undefined;
  return parseVersionLine(result.stdout, entry.versionProbe.pattern);
}

export function parseVersionLine(stdout: string, pattern: RegExp): string | undefined {
  const first = stdout.split("\n", 1)[0] ?? "";
  return new RegExp(pattern.source, pattern.flags.replace("g", "")).exec(first.trim())?.[1];
}

async function latestVersion(entry: CatalogEntry, io: CheckIo): Promise<string | undefined> {
  const fetchText = io.fetchText;
  if (fetchText === undefined) return undefined;
  const { registry, name } = entry.package;
  const url =
    registry === "npm" ? `https://registry.npmjs.org/${name}/latest` : `https://pypi.org/pypi/${name}/json`;
  const body = await fetchText(url, UPDATE_LOOKUP_TIMEOUT_MS);
  const root = parseObject(body);
  if (root === undefined) return undefined;
  const version = registry === "npm" ? root["version"] : (isPlainObject(root["info"]) ? root["info"]["version"] : undefined);
  return typeof version === "string" && /^\d+\.\d+\.\d+/u.test(version) ? version : undefined;
}

/** Numeric x.y.z comparison; a pre-release suffix is ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => (/^(\d+)\.(\d+)\.(\d+)/u.exec(v)?.slice(1) ?? []).map(Number);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Headline and advice
// ---------------------------------------------------------------------------

function finish(
  report: Omit<SetupReport, "headline" | "findings">,
  findings: SetupFinding[],
  input: CheckInput,
): SetupReport {
  const problemCodes = new Set<SetupFindingCode>(
    findings.filter((f) => f.level === "problem").map((f) => f.code),
  );
  const headline = headlineOf(report.setup, report.engine, problemCodes);
  const out: SetupReport = { ...report, headline, findings };

  if (NEEDS_SETUP.has(headline)) {
    const first = findings.find((f) => f.level === "problem" && f.code === headline);
    const advice = setupAdvice({
      state: headline,
      summary: first?.message ?? headline,
      skillPath: setupSkillPath(input.pluginRoot),
      dismissCommand: dismissCommandFor(input.pluginRoot, input.projectDir),
    });
    if (advice !== undefined) out.advice = advice;
  }
  return out;
}

function headlineOf(
  setup: SetupPreference | undefined,
  engine: string | false | undefined,
  problems: ReadonlySet<SetupFindingCode>,
): SetupStateId {
  for (const state of SETUP_STATE_ORDER) {
    if (state === "dismissed" && setup === "dismissed") return state;
    if (state === "none" && engine === false) return state;
    if (state !== "ready" && problems.has(state as SetupFindingCode)) return state;
  }
  return "ready";
}

// ---------------------------------------------------------------------------
// Shape helpers
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseObject(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return isPlainObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Catalog ids, re-exported so scripts need not reach into adapters for them. */
export const SHIPPED_ENGINE_IDS: readonly string[] = Object.keys(CATALOG);
