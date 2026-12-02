/**
 * settings.ts — the layered project-settings reader.
 *
 * Three layers, lowest precedence first, later wins:
 *   1. <home>/.claude/settings.json
 *   2. <projectDir>/.claude/settings.json
 *   3. <projectDir>/.claude/settings.local.json
 *
 * In a linked git worktree the reader sees five: the main tree's file sits under the
 * worktree's file in the same slot (`inheritedLayerPaths`, worktree.ts). Read-through
 * only; `settingsLayerPaths` stays the three files a write may target.
 *
 * Pure: the filesystem arrives as an injected `SettingsIo`, which is what makes the
 * whole merge testable with plain objects and no processes. No node: import here —
 * paths are joined as POSIX strings, because the only paths this module builds are
 * ones it also hands straight back to the caller.
 *
 * "Skipped silently" means silent to stdout, not invisible: nothing throws, nothing
 * reaches stdout, startup proceeds — and every layer's status is recorded so
 * renderHealth can print all three. A typo'd settings.local.json that makes the
 * engine vanish with no explanation is the exact silent-failure class this facade
 * exists to remove.
 */

import type { BackendNote } from "./ports";
import { inheritedLayerNames, inheritedLayerPaths, type WorktreeLayout } from "./worktree";

export const SETTINGS_KEY = "code-search";

/** Engine ids and settings keys: no underscores, no hyphens, 2..12 chars. */
export const ENGINE_ID_PATTERN = /^[a-z][a-z0-9]{1,11}$/u;

/** Ratchets. Settings may lower these and never raise them. */
export const MAX_PER_ENGINE_CEILING = 3;
export const MAX_TOTAL_CEILING = 6;
export const LIMIT_CEILING = 200;

/**
 * Upper bound on `engines.<id>.callTimeoutMs`, and it is chosen against the OUTER
 * deadline, not against any engine's speed.
 *
 * The per-call deadline is a diagnostic device: when it fires the facade returns a
 * `backend_unavailable` note naming the engine and the number it waited. That note is
 * the entire value. If the deadline sits at or above whatever deadline governs the
 * session around it, the session is killed or failed FIRST and the note never exists —
 * a clean per-call error degrades into "the run died", which is strictly less
 * information.
 *
 * 240_000 is set against the tightest outer deadline this facade is known to run
 * under: the `benches/code-search` scenarios carry a latency check at 300_000 ms (a
 * graded FAIL) inside a 600s session timeout (a hard kill). Four minutes leaves a
 * minute of headroom below the latency guard, so the note is produced, rendered and
 * graded rather than truncated by the harness.
 *
 * Raising this means finding an outer deadline it must still clear and saying which.
 */
export const CALL_TIMEOUT_CEILING_MS = 240_000;

/** Stand-in path for the two project layers when CLAUDE_PROJECT_DIR is unset. Kept
 *  in the report array so renderHealth always prints three rows and a human can see
 *  that the project layers were not merely empty — they were never consulted. */
export const PROJECT_DIR_UNSET = "(CLAUDE_PROJECT_DIR unset)";

export interface EngineSpec {
  command: string;
  args?: readonly string[];
  env?: Readonly<Record<string, string>>;
  cwd?: string;
  /**
   * Per-call deadline for THIS engine's MCP requests, handshake included, in
   * milliseconds. Unset means the transport's own default (30_000).
   *
   * One global constant cannot serve every engine. Serena drives a language server:
   * no network, no cold index, ~6s for a symbol lookup — and if it ever needs more
   * than 30s something is genuinely broken and must fail loudly. Mnemex cold-starts,
   * opens a multi-hundred-megabyte index and embeds the query over the network before
   * it can answer at all. Raising the default for everyone would hide the first
   * engine's hang to accommodate the second's honest work, which is the exact failure
   * this timeout exists to catch.
   *
   * Read ONLY by the composition root, which turns it into `McpClientOptions.callMs`.
   * An adapter never reads it: transport configuration is not adapter vocabulary.
   */
  callTimeoutMs?: number;
}

export interface PassthroughSettings {
  enabled: boolean;
  maxPerEngine: number;
  maxTotal: number;
}
export interface GrepSettings {
  route: boolean;
}
export interface LimitSettings {
  default: number;
  max: number;
}

/**
 * Levers that change how hard this server pushes to be USED, rather than what it can do.
 *
 * They exist because of a measured failure. Across three engines and 72 benchmark
 * scenarios the agent called this server ZERO times — 201 tool calls, all of them `Bash`
 * or `Read` — while the same scenarios with `Bash` removed used it and scored MacroF1
 * 0.385. The server works; it does not get reached for.
 *
 * EVERY LEVER DEFAULTS TO OFF, so today's behaviour is the control arm and each one can
 * be switched independently. That is the whole point: they are settings rather than a
 * rewrite because the bench varies them one at a time, and a lever that ships on by
 * default can never be measured against its own absence.
 */
export interface AdoptionSettings {
  /**
   * Mark every tool `_meta: {"anthropic/alwaysLoad": true}`, so the host loads it into
   * context at session start instead of deferring it behind a tool search.
   *
   * WHY THIS MIGHT MATTER: Claude Code's MCP documentation states that with
   * `ENABLE_TOOL_SEARCH` unset — the default — "All MCP tools deferred and loaded on
   * demand", while its tool-search documentation states the SDK "always loads core
   * built-in tools such as Bash, Read, and Edit upfront". The 201 calls the benchmark
   * recorded were 146 Bash and 55 Read: exactly the two named as never deferred.
   *
   * REQUIRES a protocol version that has `_meta` on `Tool` — 2025-06-18 or later. It does
   * not exist in 2024-11-05.
   */
  alwaysLoad: boolean;
  /**
   * Send an `instructions` string in the `initialize` result — the MCP channel for
   * telling a host how the server is meant to be used. This server has never sent one.
   */
  instructions: boolean;
  /**
   * Let the `PreToolUse` hook DENY a search-shaped `Bash` call once and redirect the
   * model to `code_search`.
   *
   * ENFORCEMENT RATHER THAN PERSUASION, and the most contested lever here — a five-model
   * review panel split on it. The case for: description-level persuasion has not moved
   * this behaviour in any measured run. The case against: an interception that cannot
   * tell a discovery question from an exact-literal search enforces WORSE behaviour,
   * because `rg` genuinely wins the latter.
   *
   * The hook therefore fires narrowly and at most `interceptBudget` times per session,
   * and never when no engine is configured. See `hooks/redirect-search-to-facade.ts`.
   */
  interceptBash: boolean;
  /** How many times per session the hook may deny. Beyond this it allows, always. */
  interceptBudget: number;
  /**
   * Calibration of `interceptBash`: count `grep -l` / `rg -l` as a location query.
   *
   * A parameter OF the intercept lever, not a lever of its own — it changes what the
   * hook considers a discovery search, not whether it intercepts. Measured against a real
   * agent the narrow guard denied 0 of 14 in a smoke run because every command was a
   * `grep -rln`; this flag exists so that calibration can be a separate bench row rather
   * than an edit to the shipped guard after seeing it produce nothing.
   */
  listIsLocation: boolean;
  /**
   * Absolute path the hook appends its decision trace to. Unset means the hook falls back
   * to `CA_HOOK_TRACE` and then the OS temp dir.
   *
   * IN SETTINGS, NOT THE ENVIRONMENT, because settings are the one channel proven to
   * reach the hook inside madbench's sandbox. See `hooks/redirect-search-to-facade.ts`.
   */
  traceFile: string | undefined;
}

/**
 * Whether the user has answered the setup prompt for this project.
 *
 *   "dismissed" — "ignore for this project": no setup prompt, from the hook or the server.
 *   "active"    — written by `configure` in the same write as `engine`, so a configure
 *                 run in one layer overrides a "dismissed" left in another.
 *   absent      — never answered; prompts whenever setup is incomplete.
 *
 * Any other value is dropped with `settings_ignored`, so a typo reads as "never answered"
 * and prompts, rather than silently suppressing the prompt.
 */
export type SetupPreference = "dismissed" | "active";

export interface CodeAnalysisSettings {
  /**
   * The engine id, or `false` for an explicit "no engine": `code_search` only, chosen on
   * purpose. Distinct from ABSENT, which means never configured. A string survives the
   * merge even with no matching `engines` entry — registry.ts names the missing entry.
   */
  engine?: string | false;
  setup?: SetupPreference;
  engines: Readonly<Record<string, EngineSpec>>;
  passthrough: PassthroughSettings;
  grep: GrepSettings;
  limits: LimitSettings;
  adoption: AdoptionSettings;
}

export type LayerStatus =
  | "read"
  | "absent"
  | "unreadable"
  | "malformed"
  | "no-block"
  | "wrong-shape";

export interface LayerReport {
  /**
   * `user`, `project`, `local`; in a linked worktree also `main project` and `main local`
   * (`inheritedLayerNames`). Set by the setup evaluator's report; `loadSettings` leaves it out.
   */
  name?: string;
  path: string;
  status: LayerStatus;
}

export interface SettingsLoad {
  settings: CodeAnalysisSettings;
  layers: readonly LayerReport[];
  notes: readonly BackendNote[];
}

export const DEFAULTS: CodeAnalysisSettings = {
  engines: {},
  passthrough: { enabled: false, maxPerEngine: 3, maxTotal: 6 },
  grep: { route: true },
  limits: { default: 20, max: 200 },
  // ALL OFF. This is the control arm — see `AdoptionSettings`.
  adoption: {
    alwaysLoad: false,
    instructions: false,
    interceptBash: false,
    interceptBudget: 1,
    listIsLocation: false,
    traceFile: undefined,
  },
};

/** The three layer paths, in precedence order (lowest first). Pure. */
export function settingsLayerPaths(home: string, projectDir?: string): string[] {
  const paths = [`${trimSlash(home)}/.claude/settings.json`];
  if (projectDir !== undefined && projectDir !== "") {
    const dir = trimSlash(projectDir);
    paths.push(`${dir}/.claude/settings.json`, `${dir}/.claude/settings.local.json`);
  }
  return paths;
}

/**
 * The merge, isolated so it can be tested with plain objects and no filesystem.
 * Each element is one layer's already-extracted `code-search` block, lowest first;
 * `undefined` (or anything that is not a plain object) is a layer that said nothing.
 *
 * MERGE DEPTH IS EXACTLY TWO. At depth three and below the winning layer's value is
 * taken whole, which is why `engines.<id>` — a record of objects — is replaced
 * wholesale including its `env`, while `passthrough`/`grep`/`limits` — records of
 * scalars — appear to merge per key. One rule, two behaviours falling out of the
 * value type. If `env` merged per key, a project layer could only ever ADD an
 * environment variable and never remove one set in ~/.claude/settings.json.
 */
export function mergeSettingsLayers(raw: readonly (unknown | undefined)[]): {
  settings: CodeAnalysisSettings;
  dropped: string[];
} {
  const engines: Record<string, unknown> = {};
  const passthrough: Record<string, unknown> = {};
  const grep: Record<string, unknown> = {};
  const limits: Record<string, unknown> = {};
  const adoption: Record<string, unknown> = {};
  let engine: unknown;
  let setup: unknown;

  for (const layer of raw) {
    if (!isPlainObject(layer)) continue;
    if ("engine" in layer) engine = layer["engine"];
    if ("setup" in layer) setup = layer["setup"];
    assignShallow(engines, layer["engines"]);
    assignShallow(passthrough, layer["passthrough"]);
    assignShallow(grep, layer["grep"]);
    assignShallow(limits, layer["limits"]);
    assignShallow(adoption, layer["adoption"]);
  }

  const dropped: string[] = [];
  const settings: CodeAnalysisSettings = {
    engines: validateEngines(engines, dropped),
    passthrough: validatePassthrough(passthrough, dropped),
    grep: validateGrep(grep, dropped),
    limits: validateLimits(limits, dropped),
    adoption: validateAdoption(adoption, dropped),
  };

  // An `engine` naming an id with no entry SURVIVES: registry.ts turns that into a
  // backend_unavailable note that can name the missing entry. Silently blanking it
  // here would leave the user staring at a tier-0-only tool list with no cause.
  if (engine !== undefined) {
    if (engine === false) settings.engine = false;
    else if (typeof engine === "string" && ENGINE_ID_PATTERN.test(engine)) settings.engine = engine;
    else dropped.push("engine");
  }

  // Same rule as `engine`: the winning layer's value, whole. A bad value there is dropped,
  // NOT replaced by a lower layer's — falling back would let a typo in settings.local.json
  // quietly revive a "dismissed" written in ~/.claude/settings.json.
  if (setup !== undefined) {
    if (setup === "dismissed" || setup === "active") settings.setup = setup;
    else dropped.push(`setup (${describeValue(setup)})`);
  }

  return { settings, dropped };
}

export interface SettingsIo {
  home: string;
  projectDir?: string;
  /** Returns undefined for absent OR unreadable. Never throws. */
  readFileText(path: string): string | undefined;
}

/**
 * `layout` is resolved once by the caller with its own IO (`resolveWorktree`) and defaults to
 * the main tree, so a caller that never resolves one reads exactly the three layers.
 */
export function loadSettings(io: SettingsIo, layout: WorktreeLayout = { kind: "main" }): SettingsLoad {
  const hasProject = io.projectDir !== undefined && io.projectDir !== "";
  const paths = inheritedLayerPaths(io.home, hasProject ? (io.projectDir as string) : "", layout);
  const names = inheritedLayerNames(layout, hasProject);
  const layers: LayerReport[] = [];
  const blocks: (unknown | undefined)[] = [];

  for (const path of paths) {
    const { status, block } = readLayer(io, path);
    layers.push({ path, status });
    blocks.push(block);
  }
  // Always three rows, even with no project dir — see PROJECT_DIR_UNSET.
  while (layers.length < 3) layers.push({ path: PROJECT_DIR_UNSET, status: "absent" });

  const { settings, dropped } = mergeSettingsLayers(blocks);

  const notes: BackendNote[] = [];
  layers.forEach((layer, index) => {
    if (layer.status === "read" || layer.status === "absent" || layer.status === "no-block") {
      return;
    }
    // A linked worktree reads five files, two of them the main tree's: name the layer so
    // the note says which one to fix. The three-layer wording is unchanged.
    const name = layout.kind === "linked" ? ` (${names[index] ?? "settings"} layer)` : "";
    notes.push({
      level: "degraded",
      code: "settings_ignored",
      message: `${layer.path}${name} was skipped (${layer.status}); its ${SETTINGS_KEY} settings are not in effect.`,
      remedy: `Check that ${layer.path} is valid JSON with a "${SETTINGS_KEY}" object at the top level.`,
    });
  });
  if (dropped.length > 0) {
    notes.push({
      level: "degraded",
      code: "settings_ignored",
      message: `Dropped or clamped invalid ${SETTINGS_KEY} settings: ${dropped.join(", ")}.`,
    });
  }

  return { settings, layers, notes };
}

// ---------------------------------------------------------------------------
// Layer reading
// ---------------------------------------------------------------------------

function readLayer(
  io: SettingsIo,
  path: string,
): { status: LayerStatus; block: unknown | undefined } {
  let text: string | undefined;
  try {
    text = io.readFileText(path);
  } catch {
    // SettingsIo.readFileText promises never to throw. `unreadable` is what an io
    // that breaks that promise looks like — a real fs wrapper that forgot a catch on
    // EACCES — and it must not take the server down with it.
    return { status: "unreadable", block: undefined };
  }
  if (text === undefined) return { status: "absent", block: undefined };

  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return { status: "malformed", block: undefined };
  }
  if (!isPlainObject(root)) return { status: "wrong-shape", block: undefined };
  if (!(SETTINGS_KEY in root)) return { status: "no-block", block: undefined };

  const block = root[SETTINGS_KEY];
  if (!isPlainObject(block)) return { status: "wrong-shape", block: undefined };
  return { status: "read", block };
}

// ---------------------------------------------------------------------------
// Validation — every rejection drops the offending value and records its id.
// None throws, none blocks startup.
// ---------------------------------------------------------------------------

function validateEngines(raw: Record<string, unknown>, dropped: string[]): Record<string, EngineSpec> {
  const out: Record<string, EngineSpec> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!ENGINE_ID_PATTERN.test(id)) {
      dropped.push(`engines.${id}`);
      continue;
    }
    if (!isPlainObject(value)) {
      dropped.push(`engines.${id}`);
      continue;
    }
    const command = value["command"];
    if (typeof command !== "string" || command.trim() === "") {
      dropped.push(`engines.${id}.command`);
      continue;
    }
    const spec: EngineSpec = { command };

    const args = value["args"];
    if (args !== undefined) {
      if (Array.isArray(args) && args.every((a) => typeof a === "string")) {
        spec.args = args as readonly string[];
      } else {
        dropped.push(`engines.${id}.args`);
      }
    }
    const env = value["env"];
    if (env !== undefined) {
      if (isPlainObject(env) && Object.values(env).every((v) => typeof v === "string")) {
        spec.env = env as Readonly<Record<string, string>>;
      } else {
        dropped.push(`engines.${id}.env`);
      }
    }
    const cwd = value["cwd"];
    if (cwd !== undefined) {
      if (typeof cwd === "string" && cwd !== "") spec.cwd = cwd;
      else dropped.push(`engines.${id}.cwd`);
    }
    // REJECTED, NOT CLAMPED — the one numeric setting here that is not a ratchet.
    // `passthrough` and `limits` clamp because a too-large budget is still a workable
    // budget. A deadline is different: silently substituting 240_000 for a requested
    // 600_000 leaves the operator reading one number in their settings file while a
    // different one governs the call, which is the silent mismatch this whole field
    // was added to remove. Dropping it falls back to the documented 30_000 default and
    // says so, naming the value it refused.
    const callTimeoutMs = value["callTimeoutMs"];
    if (callTimeoutMs !== undefined) {
      if (
        typeof callTimeoutMs === "number" &&
        Number.isInteger(callTimeoutMs) &&
        callTimeoutMs > 0 &&
        callTimeoutMs <= CALL_TIMEOUT_CEILING_MS
      ) {
        spec.callTimeoutMs = callTimeoutMs;
      } else {
        dropped.push(`engines.${id}.callTimeoutMs (${describeValue(callTimeoutMs)})`);
      }
    }
    out[id] = spec;
  }
  return out;
}

function validatePassthrough(raw: Record<string, unknown>, dropped: string[]): PassthroughSettings {
  const enabled = readBool(raw["enabled"], DEFAULTS.passthrough.enabled, "passthrough.enabled", dropped);
  return {
    enabled,
    maxPerEngine: readClamped(
      raw["maxPerEngine"],
      DEFAULTS.passthrough.maxPerEngine,
      0,
      MAX_PER_ENGINE_CEILING,
      "passthrough.maxPerEngine",
      dropped,
    ),
    maxTotal: readClamped(
      raw["maxTotal"],
      DEFAULTS.passthrough.maxTotal,
      0,
      MAX_TOTAL_CEILING,
      "passthrough.maxTotal",
      dropped,
    ),
  };
}

function validateGrep(raw: Record<string, unknown>, dropped: string[]): GrepSettings {
  return { route: readBool(raw["route"], DEFAULTS.grep.route, "grep.route", dropped) };
}

/** Both booleans, both defaulting OFF. A malformed value is dropped and reported rather
 *  than coerced — an adoption lever that silently half-enabled would be unmeasurable. */
function validateAdoption(raw: Record<string, unknown>, dropped: string[]): AdoptionSettings {
  return {
    alwaysLoad: readBool(raw["alwaysLoad"], DEFAULTS.adoption.alwaysLoad, "adoption.alwaysLoad", dropped),
    instructions: readBool(
      raw["instructions"],
      DEFAULTS.adoption.instructions,
      "adoption.instructions",
      dropped,
    ),
    interceptBash: readBool(
      raw["interceptBash"],
      DEFAULTS.adoption.interceptBash,
      "adoption.interceptBash",
      dropped,
    ),
    // Clamped, not merely read: a budget of 0 disables the lever while leaving it
    // switched on, and an unbounded one is a denial loop. 1..10 covers every arm the
    // bench needs and makes the pathological values unreachable.
    interceptBudget: readClamped(
      raw["interceptBudget"],
      DEFAULTS.adoption.interceptBudget,
      1,
      10,
      "adoption.interceptBudget",
      dropped,
    ),
    listIsLocation: readBool(
      raw["listIsLocation"],
      DEFAULTS.adoption.listIsLocation,
      "adoption.listIsLocation",
      dropped,
    ),
    traceFile: readOptionalString(raw["traceFile"], "adoption.traceFile", dropped),
  };
}

function validateLimits(raw: Record<string, unknown>, dropped: string[]): LimitSettings {
  const max = readClamped(raw["max"], DEFAULTS.limits.max, 1, LIMIT_CEILING, "limits.max", dropped);
  const def = readClamped(raw["default"], DEFAULTS.limits.default, 1, max, "limits.default", dropped);
  return { default: def, max };
}

/** An optional string. Absent is fine; present-but-not-a-string is dropped and reported. */
function readOptionalString(value: unknown, id: string, dropped: string[]): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string" && value !== "") return value;
  dropped.push(id);
  return undefined;
}

function readBool(value: unknown, fallback: boolean, id: string, dropped: string[]): boolean {
  if (value === undefined) return fallback;
  if (typeof value === "boolean") return value;
  dropped.push(id);
  return fallback;
}

function readClamped(
  value: unknown,
  fallback: number,
  lo: number,
  hi: number,
  id: string,
  dropped: string[],
): number {
  if (value === undefined) return clamp(fallback, lo, hi);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    dropped.push(id);
    return clamp(fallback, lo, hi);
  }
  const whole = Math.trunc(value);
  const clamped = clamp(whole, lo, hi);
  if (clamped !== value) dropped.push(id);
  return clamped;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(n, lo), Math.max(lo, hi));
}

/**
 * The offending value, short enough to put in a note and specific enough to grep for
 * in the settings file that produced it.
 *
 * A dropped id alone ("engines.mnemex.callTimeoutMs") tells an operator WHICH key was
 * refused but not which of the three layers wrote the value they are looking at, and a
 * merged settings tree can easily hold two. Quoting the value back closes that.
 * Truncated, because a rejected value can be an arbitrarily large object.
 */
function describeValue(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return String(value);
  }
  let rendered: string;
  try {
    rendered = JSON.stringify(value) ?? String(value);
  } catch {
    // A cyclic or otherwise unstringifiable value. Its type is still worth reporting.
    rendered = Object.prototype.toString.call(value);
  }
  return rendered.length > 40 ? `${rendered.slice(0, 40)}…` : rendered;
}

// ---------------------------------------------------------------------------
// Shared shape helpers
// ---------------------------------------------------------------------------

/** A JSON object, and not an array. `typeof null === "object"` is the classic hole. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Depth-2 shallow merge: the later layer's key replaces the earlier layer's. */
function assignShallow(target: Record<string, unknown>, source: unknown): void {
  if (!isPlainObject(source)) return;
  for (const [key, value] of Object.entries(source)) target[key] = value;
}

function trimSlash(path: string): string {
  return path.endsWith("/") ? path.slice(0, -1) : path;
}
