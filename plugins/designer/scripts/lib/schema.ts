/**
 * schema.ts — every JSON document designer reads or writes, with hand-written validators.
 *
 * Each document carries `schema: "designer.<kind>/<n>"`. A validator returns the document
 * rebuilt from the keys it knows (unknown keys are rejected in documents designer owns, and
 * dropped from model responses), or the list of every issue with its JSON path.
 *
 * The validators are built from a handful of combinators in this file. Each document
 * validator is typed against its interface, so a field the interface lacks, or a validator
 * that disagrees with the declared type, does not compile. Element styles are typed over
 * `Property` (`measure-contract.ts`): a script cannot compare a value it did not read from the
 * predefined property list.
 */

import { BOX_FIELDS, LAYOUT, PROPERTIES, type BoxField, type ColorScheme, type Measure, type NoMeasurement, type Property, type ReducedMotion, type Severity, type ThresholdKey, isMeasure } from "./measure-contract.ts";
import {
  CLEAR_EVIDENCE_KINDS,
  LAYERS,
  STATES,
  type ClearEvidenceKind,
  type Layer,
  type RuleId,
  type StateName,
  RULE_IDS,
  isDsId,
} from "./rules.ts";

// ---------------------------------------------------------------------------
// Schema ids
// ---------------------------------------------------------------------------

export const SCHEMAS = {
  config: "designer.config/1",
  expect: "designer.expect/1",
  links: "designer.links/1",
  link: "designer.link/1",
  snapshot: "designer.snapshot/1",
  changes: "designer.changes/1",
  rebase: "designer.rebase/1",
  apply: "designer.apply/1",
  source: "designer.source/1",
  capture: "designer.capture/1",
  comparison: "designer.comparison/1",
  judge: "designer.judge/1",
  verify: "designer.verify/1",
  verifyDecisions: "designer.verify-decisions/1",
  adds: "designer.adds/1",
  registries: "designer.registries/1",
  companions: "designer.companions/1",
  storybook: "designer.storybook/1",
  hints: "designer.hints/1",
  baseline: "designer.baseline/1",
  payload: "designer.payload/1",
  prepublish: "designer.prepublish/1",
} as const;

export type DocumentKind = keyof typeof SCHEMAS;
export type SchemaId = (typeof SCHEMAS)[DocumentKind];

// ---------------------------------------------------------------------------
// Validation kit
// ---------------------------------------------------------------------------

export interface Issue {
  /** JSON path, `$` for the root: `$.elements[3].style.color`. */
  path: string;
  message: string;
}

const INVALID: unique symbol = Symbol("invalid");
type Invalid = typeof INVALID;

export type Validator<T> = (value: unknown, path: string, issues: Issue[]) => T | Invalid;

interface OptionalMarker {
  readonly optional: true;
}

export type Result<T> = { ok: true; value: T } | { ok: false; issues: Issue[] };

/** A document that failed validation; `issues` lists every problem found. */
export class SchemaError extends Error {
  readonly issues: Issue[];
  constructor(what: string, issues: Issue[]) {
    super(`${what}: ${issues.length} schema issue(s)\n${issues.map((i) => `  ${i.path}: ${i.message}`).join("\n")}`);
    this.name = "SchemaError";
    this.issues = issues;
  }
}

function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function str(opts: { pattern?: RegExp; nonEmpty?: boolean; what?: string } = {}): Validator<string> {
  return (value, path, issues) => {
    if (typeof value !== "string") {
      issues.push({ path, message: `expected string, got ${describe(value)}` });
      return INVALID;
    }
    if (opts.nonEmpty && value.length === 0) {
      issues.push({ path, message: "expected a non-empty string" });
      return INVALID;
    }
    if (opts.pattern && !opts.pattern.test(value)) {
      issues.push({ path, message: `${JSON.stringify(value)} is not ${opts.what ?? `matching ${opts.pattern}`}` });
      return INVALID;
    }
    return value;
  };
}

export function num(opts: { min?: number; max?: number; integer?: boolean } = {}): Validator<number> {
  return (value, path, issues) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      issues.push({ path, message: `expected finite number, got ${describe(value)}` });
      return INVALID;
    }
    if (opts.integer && !Number.isInteger(value)) {
      issues.push({ path, message: `expected integer, got ${value}` });
      return INVALID;
    }
    if (opts.min !== undefined && value < opts.min) {
      issues.push({ path, message: `expected ≥ ${opts.min}, got ${value}` });
      return INVALID;
    }
    if (opts.max !== undefined && value > opts.max) {
      issues.push({ path, message: `expected ≤ ${opts.max}, got ${value}` });
      return INVALID;
    }
    return value;
  };
}

export const bool: Validator<boolean> = (value, path, issues) => {
  if (typeof value !== "boolean") {
    issues.push({ path, message: `expected boolean, got ${describe(value)}` });
    return INVALID;
  }
  return value;
};

export function lit<const T extends readonly (string | number | boolean)[]>(...allowed: T): Validator<T[number]> {
  return (value, path, issues) => {
    if (!allowed.includes(value as T[number])) {
      issues.push({ path, message: `expected one of ${allowed.map((a) => JSON.stringify(a)).join(", ")}, got ${JSON.stringify(value)}` });
      return INVALID;
    }
    return value as T[number];
  };
}

export function oneOfList<T extends string>(allowed: readonly T[]): Validator<T> {
  return lit(...allowed) as Validator<T>;
}

export function nullable<T>(inner: Validator<T>): Validator<T | null> {
  return (value, path, issues) => (value === null ? null : inner(value, path, issues));
}

/** Marks an object key optional: absent is fine, present must validate. */
export function optional<T>(inner: Validator<T>): Validator<T | undefined> & OptionalMarker {
  const v: Validator<T | undefined> = (value, path, issues) => (value === undefined ? undefined : inner(value, path, issues));
  return Object.assign(v, { optional: true as const });
}

export function arr<T>(inner: Validator<T>, opts: { minLength?: number } = {}): Validator<T[]> {
  return (value, path, issues) => {
    if (!Array.isArray(value)) {
      issues.push({ path, message: `expected array, got ${describe(value)}` });
      return INVALID;
    }
    if (opts.minLength !== undefined && value.length < opts.minLength) {
      issues.push({ path, message: `expected at least ${opts.minLength} item(s), got ${value.length}` });
      return INVALID;
    }
    const out: T[] = [];
    let bad = false;
    value.forEach((item, i) => {
      const r = inner(item, `${path}[${i}]`, issues);
      if (r === INVALID) bad = true;
      else out.push(r);
    });
    return bad ? INVALID : out;
  };
}

export function record<T>(inner: Validator<T>, keyPattern?: RegExp): Validator<Record<string, T>> {
  return (value, path, issues) => {
    if (!isPlainObject(value)) {
      issues.push({ path, message: `expected object, got ${describe(value)}` });
      return INVALID;
    }
    const out: Record<string, T> = {};
    let bad = false;
    for (const [k, v] of Object.entries(value)) {
      if (keyPattern && !keyPattern.test(k)) {
        issues.push({ path: `${path}.${k}`, message: `key ${JSON.stringify(k)} does not match ${keyPattern}` });
        bad = true;
        continue;
      }
      const r = inner(v, `${path}.${k}`, issues);
      if (r === INVALID) bad = true;
      else out[k] = r;
    }
    return bad ? INVALID : out;
  };
}

type Shape<T> = { [K in keyof T]-?: Validator<T[K]> };

/**
 * An object with exactly the keys of `shape`. `unknownKeys: "reject"` (documents designer
 * owns) reports any other key; `"drop"` (model responses) ignores it.
 */
export function obj<T>(shape: Shape<T>, opts: { unknownKeys?: "reject" | "drop" } = {}): Validator<T> {
  const unknownKeys = opts.unknownKeys ?? "reject";
  return (value, path, issues) => {
    if (!isPlainObject(value)) {
      issues.push({ path, message: `expected object, got ${describe(value)}` });
      return INVALID;
    }
    const out: Record<string, unknown> = {};
    let bad = false;
    for (const key of Object.keys(shape) as (keyof T & string)[]) {
      const validator = shape[key] as Validator<unknown> & Partial<OptionalMarker>;
      if (!(key in value)) {
        if (validator.optional) continue;
        issues.push({ path: `${path}.${key}`, message: "required key is missing" });
        bad = true;
        continue;
      }
      const r = validator(value[key], `${path}.${key}`, issues);
      if (r === INVALID) bad = true;
      else if (r !== undefined) out[key] = r;
    }
    if (unknownKeys === "reject") {
      for (const key of Object.keys(value)) {
        if (!(key in shape)) {
          issues.push({ path: `${path}.${key}`, message: "unknown key" });
          bad = true;
        }
      }
    }
    return bad ? INVALID : (out as T);
  };
}

/** The first alternative whose discriminator accepts the value decides; its issues are reported. */
export function select<T>(
  what: string,
  alternatives: readonly { when: (value: Record<string, unknown>) => boolean; validator: Validator<T> }[],
): Validator<T> {
  return (value, path, issues) => {
    if (!isPlainObject(value)) {
      issues.push({ path, message: `expected ${what}, got ${describe(value)}` });
      return INVALID;
    }
    for (const alt of alternatives) if (alt.when(value)) return alt.validator(value, path, issues);
    issues.push({ path, message: `matches no form of ${what}` });
    return INVALID;
  };
}

/** Adds cross-field checks after the structural ones pass. */
export function refine<T>(inner: Validator<T>, check: (value: T, path: string, issues: Issue[]) => void): Validator<T> {
  return (value, path, issues) => {
    const r = inner(value, path, issues);
    if (r === INVALID) return INVALID;
    const before = issues.length;
    check(r, path, issues);
    return issues.length > before ? INVALID : r;
  };
}

/** Run a validator over a parsed JSON value. */
export function validate<T>(validator: Validator<T>, value: unknown): Result<T> {
  const issues: Issue[] = [];
  const r = validator(value, "$", issues);
  if (r === INVALID || issues.length > 0) return { ok: false, issues };
  return { ok: true, value: r };
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

const dsId = str({ pattern: /^ds:[a-z0-9]+(?:-[a-z0-9]+)*$/, what: "a ds:<kebab> id" });
const sha256 = str({ pattern: /^[0-9a-f]{64}$/, what: "a sha256 hex digest" });
const isoTime = str({ pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/, what: "a UTC ISO-8601 time" });
const isoDate = str({ pattern: /^\d{4}-\d{2}-\d{2}$/, what: "a YYYY-MM-DD date" });
const nonEmpty = str({ nonEmpty: true });
const measure: Validator<Measure> = (value, path, issues) => {
  if (typeof value !== "string" || !isMeasure(value)) {
    issues.push({ path, message: `${JSON.stringify(value)} is not a PROPERTIES name, box field or relation` });
    return INVALID;
  }
  return value;
};
const property = oneOfList<Property>(PROPERTIES);
const ruleId = oneOfList<RuleId>(RULE_IDS);
const layer = oneOfList<Layer>(LAYERS);
const stateName = oneOfList<StateName>(STATES);
const severity = lit("PASS", "WARN", "FAIL", "CRITICAL") satisfies Validator<Severity>;

function schemaField<S extends SchemaId>(id: S): Validator<S> {
  return lit(id) as Validator<S>;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
const box = obj<Box>({ x: num(), y: num(), width: num({ min: 0 }), height: num({ min: 0 }) });

export const TRUST_CLASSES = ["trusted-local", "untrusted", "offline"] as const;
export type Trust = (typeof TRUST_CLASSES)[number];
const trust = oneOfList<Trust>(TRUST_CLASSES);

/** Computed values over the predefined property list. Exact sources carry every property. */
export type StyleValues = Partial<Record<Property, string>>;

const styleValues: Validator<StyleValues> = (value, path, issues) => {
  if (!isPlainObject(value)) {
    issues.push({ path, message: `expected object, got ${describe(value)}` });
    return INVALID;
  }
  const out: StyleValues = {};
  let bad = false;
  for (const [k, v] of Object.entries(value)) {
    if (!(PROPERTIES as readonly string[]).includes(k)) {
      issues.push({ path: `${path}.${k}`, message: "not in PROPERTIES" });
      bad = true;
      continue;
    }
    if (typeof v !== "string") {
      issues.push({ path: `${path}.${k}`, message: `expected string, got ${describe(v)}` });
      bad = true;
      continue;
    }
    out[k as Property] = v;
  }
  return bad ? INVALID : out;
};

// ---------------------------------------------------------------------------
// designer.config/1 — .claude/designer.json (committed)
// ---------------------------------------------------------------------------

export const AI_CHAT_LIBRARIES = ["ai-elements", "assistant-ui"] as const;
export type AiChatLibrary = (typeof AI_CHAT_LIBRARIES)[number];

export interface DesignerConfig {
  schema: typeof SCHEMAS.config;
  /** The component library; `shadcn` is the one supported today. */
  library: string;
  app: { globs: string[]; screens: string[] };
  /** Library files (exempt from app-code rules), e.g. `src/components/ui/**`. */
  exempt: string[];
  /** Files where chart tokens are allowed. */
  charts: string[];
  /** The theme CSS file. */
  theme: string;
  storybook: { configDir: string; port: number; screensTitle: string; libraryTitle: string };
  /** The links manifest path. */
  links: string;
  aiChat: AiChatLibrary;
  /** Project additions to the S5 state-selector classification. */
  stateSelectors: { selector: string; state: StateName }[];
  /**
   * The design-system page's files (the shadcn skill's showcase sections and helpers): they
   * document the library rather than compose screens, so the component-placement rules
   * (S1–S4) do not judge them. Token rules still do. Inside the `app` globs, never `exempt`.
   */
  showcase?: string[];
  /** Judge family preference, overriding the default order. */
  judge?: string[];
}

export const designerConfig: Validator<DesignerConfig> = obj<DesignerConfig>({
  schema: schemaField(SCHEMAS.config),
  library: nonEmpty,
  app: obj<DesignerConfig["app"]>({ globs: arr(nonEmpty, { minLength: 1 }), screens: arr(nonEmpty) }),
  exempt: arr(nonEmpty),
  charts: arr(nonEmpty),
  theme: nonEmpty,
  storybook: obj<DesignerConfig["storybook"]>({
    configDir: nonEmpty,
    port: num({ integer: true, min: 1, max: 65535 }),
    screensTitle: nonEmpty,
    libraryTitle: nonEmpty,
  }),
  links: nonEmpty,
  aiChat: oneOfList<AiChatLibrary>(AI_CHAT_LIBRARIES),
  stateSelectors: arr(obj<{ selector: string; state: StateName }>({ selector: nonEmpty, state: stateName })),
  judge: optional(arr(nonEmpty)),
  showcase: optional(arr(nonEmpty)),
});

// ---------------------------------------------------------------------------
// designer.expect/1 — .claude/designer-expect.json and parameters.designer.expect (G1)
// ---------------------------------------------------------------------------

/** Scales a `subsetOf` expectation may name: the ones whose allowed values the rule table owns. */
export const THEME_SCALES = ["theme.text", "theme.weight", "theme.spacing"] as const;
export type ThemeScale = (typeof THEME_SCALES)[number];

export type ExpectTarget =
  | { dsId: string; variant?: Record<string, string> }
  | { story: string }
  | { story: string; selector: string };

export type ExpectValue =
  | { equals: number | string }
  | { oneOf: (number | string)[] }
  | { min?: number; max?: number }
  | { subsetOf: ThemeScale };

export interface ExpectEntry {
  target: ExpectTarget;
  measure: Measure;
  expect: ExpectValue;
  tolerancePx?: number;
}

export interface ExpectFile {
  schema: typeof SCHEMAS.expect;
  entries: ExpectEntry[];
}

const numOrStr: Validator<number | string> = (value, path, issues) => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.length > 0) return value;
  issues.push({ path, message: `expected a number or a theme name, got ${describe(value)}` });
  return INVALID;
};

const expectTarget: Validator<ExpectTarget> = select<ExpectTarget>("an expect target", [
  {
    when: (v) => "dsId" in v,
    validator: obj<{ dsId: string; variant?: Record<string, string> }>({ dsId, variant: optional(record(nonEmpty)) }),
  },
  { when: (v) => "selector" in v, validator: obj<{ story: string; selector: string }>({ story: nonEmpty, selector: nonEmpty }) },
  { when: (v) => "story" in v, validator: obj<{ story: string }>({ story: nonEmpty }) },
]);

const expectValue: Validator<ExpectValue> = select<ExpectValue>("an expectation", [
  { when: (v) => "equals" in v, validator: obj<{ equals: number | string }>({ equals: numOrStr }) },
  { when: (v) => "oneOf" in v, validator: obj<{ oneOf: (number | string)[] }>({ oneOf: arr(numOrStr, { minLength: 1 }) }) },
  { when: (v) => "subsetOf" in v, validator: obj<{ subsetOf: ThemeScale }>({ subsetOf: oneOfList<ThemeScale>(THEME_SCALES) }) },
  {
    when: (v) => "min" in v || "max" in v,
    validator: refine(obj<{ min?: number; max?: number }>({ min: optional(num()), max: optional(num()) }), (v, path, issues) => {
      if (v.min !== undefined && v.max !== undefined && v.min > v.max) issues.push({ path, message: "min is greater than max" });
    }),
  },
]);

export const expectEntry: Validator<ExpectEntry> = obj<ExpectEntry>({
  target: expectTarget,
  measure,
  expect: expectValue,
  tolerancePx: optional(num({ min: 0, max: LAYOUT.tolerancePx })),
});

export const expectFile: Validator<ExpectFile> = obj<ExpectFile>({
  schema: schemaField(SCHEMAS.expect),
  entries: arr(expectEntry),
});

// ---------------------------------------------------------------------------
// designer.links/1 — .claude/design-links.json (committed): identity and the Claude Design link
// ---------------------------------------------------------------------------

/** Claude Design artifact kinds designer links to: the native Design System type. */
export const ARTIFACT_KINDS = ["design-system"] as const;
/** `code`: the page is read-only and code is the source; `design`: edits in the page are read back. */
export const EDITING_MODES = ["code", "design"] as const;

export interface LinkedArtifact {
  url: string;
  kind: (typeof ARTIFACT_KINDS)[number];
  editing: (typeof EDITING_MODES)[number];
  publishedAt: string;
  publishedSha256: string;
  /** The Artifact tool's version id, or the sha256 of the source as read. */
  artifactVersion: string | null;
  /** Path of the current snapshot under `.claude/design-snapshots/`. */
  snapshot: string | null;
  previousSnapshot: string | null;
}

export interface LinkedComponent {
  id: string;
  name: string;
  file: string;
  storyTitle: string;
  stories: string[];
  /** The component's folder in the Design System (`components/<Name>`), once published. */
  claudeDesign: { folder: string; lastSeen: string | null } | null;
}

export interface LinkedScreen {
  id: string;
  stories: string[];
  artboards: string[];
}

export interface RetiredId {
  id: string;
  retiredAt: string;
  reason: string;
}

export interface LinksManifest {
  schema: typeof SCHEMAS.links;
  artifact: LinkedArtifact | null;
  components: LinkedComponent[];
  screens: LinkedScreen[];
  retired: RetiredId[];
}

export const linksManifest: Validator<LinksManifest> = refine(
  obj<LinksManifest>({
    schema: schemaField(SCHEMAS.links),
    artifact: nullable(
      obj<LinkedArtifact>({
        url: nonEmpty,
        kind: oneOfList(ARTIFACT_KINDS),
        editing: oneOfList(EDITING_MODES),
        publishedAt: isoTime,
        publishedSha256: sha256,
        artifactVersion: nullable(nonEmpty),
        snapshot: nullable(nonEmpty),
        previousSnapshot: nullable(nonEmpty),
      }),
    ),
    components: arr(
      obj<LinkedComponent>({
        id: dsId,
        name: nonEmpty,
        file: nonEmpty,
        storyTitle: nonEmpty,
        stories: arr(nonEmpty),
        claudeDesign: nullable(obj<{ folder: string; lastSeen: string | null }>({ folder: nonEmpty, lastSeen: nullable(isoTime) })),
      }),
    ),
    screens: arr(obj<LinkedScreen>({ id: dsId, stories: arr(nonEmpty), artboards: arr(nonEmpty) })),
    retired: arr(obj<RetiredId>({ id: dsId, retiredAt: isoTime, reason: nonEmpty })),
  }),
  (m, path, issues) => {
    const seen = new Map<string, string>();
    const note = (id: string, where: string) => {
      const prior = seen.get(id);
      if (prior) issues.push({ path: where, message: `id ${id} is also used at ${prior}` });
      else seen.set(id, where);
    };
    m.components.forEach((c, i) => note(c.id, `${path}.components[${i}].id`));
    m.screens.forEach((s, i) => note(s.id, `${path}.screens[${i}].id`));
    m.retired.forEach((r, i) => {
      const active = seen.get(r.id);
      if (active) issues.push({ path: `${path}.retired[${i}].id`, message: `retired id ${r.id} is still active at ${active}` });
    });
    const folders = new Map<string, number>();
    m.components.forEach((c, i) => {
      if (!c.claudeDesign) return;
      const prior = folders.get(c.claudeDesign.folder);
      if (prior !== undefined) issues.push({ path: `${path}.components[${i}].claudeDesign.folder`, message: `folder also linked by components[${prior}]` });
      else folders.set(c.claudeDesign.folder, i);
    });
  },
);

// ---------------------------------------------------------------------------
// designer.link/1 — `meta.designer` inside the Design System's tokens.json
// ---------------------------------------------------------------------------

/** Maps each component folder of the Design System to its ds id. */
export interface DesignSystemLink {
  schema: typeof SCHEMAS.link;
  components: Record<string, { id: string; file: string; stories: string[] }>;
}

export const designSystemLink: Validator<DesignSystemLink> = refine(
  obj<DesignSystemLink>({
    schema: schemaField(SCHEMAS.link),
    components: record(obj<{ id: string; file: string; stories: string[] }>({ id: dsId, file: nonEmpty, stories: arr(nonEmpty) }), /^[A-Za-z0-9_-]+$/),
  }),
  (link, path, issues) => {
    const ids = new Map<string, string>();
    for (const [folder, c] of Object.entries(link.components)) {
      const prior = ids.get(c.id);
      if (prior) issues.push({ path: `${path}.components.${folder}.id`, message: `id ${c.id} is also mapped from folder ${prior}` });
      else ids.set(c.id, folder);
    }
  },
);

// ---------------------------------------------------------------------------
// Read-back: snapshot, changes, rebase, apply
// ---------------------------------------------------------------------------

/** Token groups of the Design System's tokens.json. */
export const TOKEN_GROUPS = ["color", "type", "spacing", "radius", "shadow", "fontWeight"] as const;
export type TokenGroup = (typeof TOKEN_GROUPS)[number];

/** A token value, by group, token name, theme (`light`/`dark`, or null for a single value) and field (type styles). */
export interface TokenKey {
  kind: "token";
  group: TokenGroup;
  name: string;
  theme: string | null;
  field: string | null;
}

/** A computed property of one rendered component instance in a preview. */
export interface ComponentKey {
  kind: "component";
  dsId: string;
  story: string;
  instance: number;
  property: Property;
}

export type ChangeKey = TokenKey | ComponentKey;

const tokenKey = obj<TokenKey>({
  kind: lit("token"),
  group: oneOfList<TokenGroup>(TOKEN_GROUPS),
  name: nonEmpty,
  theme: nullable(nonEmpty),
  field: nullable(nonEmpty),
});
const componentKey = obj<ComponentKey>({
  kind: lit("component"),
  dsId,
  story: nonEmpty,
  instance: num({ integer: true, min: 0 }),
  property,
});
const changeKey: Validator<ChangeKey> = select<ChangeKey>("a change key", [
  { when: (v) => v.kind === "token", validator: tokenKey },
  { when: (v) => v.kind === "component", validator: componentKey },
]);

export interface Resolution {
  kind: "token" | "variant" | "story";
  name: string;
  /** ΔE2000 for a colour, px for a length, 0 for an exact match. */
  distance: number;
}

export interface ChangeEntry {
  key: ChangeKey;
  before: string | null;
  after: string | null;
  resolved: Resolution | null;
}

export interface Conflict {
  key: ChangeKey;
  remote: string | null;
  local: string | null;
}

const changeEntry = obj<ChangeEntry>({
  key: changeKey,
  before: nullable(str()),
  after: nullable(str()),
  resolved: nullable(obj<Resolution>({ kind: lit("token", "variant", "story"), name: nonEmpty, distance: num({ min: 0 }) })),
});
const conflict = obj<Conflict>({ key: changeKey, remote: nullable(str()), local: nullable(str()) });

export interface DesignSnapshot {
  schema: typeof SCHEMAS.snapshot;
  /** sha256 of the exact payload published. */
  publishedSha256: string;
  takenAt: string;
  tokens: { key: TokenKey; value: string }[];
  components: { key: ComponentKey; value: string }[];
  /** Path under `project/` → sha256 of each published file, so a read can name every file that changed. */
  files: Record<string, string>;
}

export const designSnapshot: Validator<DesignSnapshot> = obj<DesignSnapshot>({
  schema: schemaField(SCHEMAS.snapshot),
  publishedSha256: sha256,
  takenAt: isoTime,
  tokens: arr(obj<{ key: TokenKey; value: string }>({ key: tokenKey, value: str() })),
  components: arr(obj<{ key: ComponentKey; value: string }>({ key: componentKey, value: str() })),
  files: record(sha256),
});

export interface ChangesFile {
  schema: typeof SCHEMAS.changes;
  artifactVersion: string;
  /** `publishedSha256` of the snapshot the read was diffed against. */
  baseline: string;
  readAt: string;
  /** Artifact vs snapshot. */
  remote: ChangeEntry[];
  /** Current Storybook render vs snapshot. */
  local: ChangeEntry[];
  conflicts: Conflict[];
  screenOnly: ChangeEntry[];
  unknown: ChangeEntry[];
  /** Differences the page introduces on its own (normalised values, generated sections), not edits. */
  ignored: { path: string; reason: string }[];
}

export const changesFile: Validator<ChangesFile> = obj<ChangesFile>({
  schema: schemaField(SCHEMAS.changes),
  artifactVersion: nonEmpty,
  baseline: sha256,
  readAt: isoTime,
  remote: arr(changeEntry),
  local: arr(changeEntry),
  conflicts: arr(conflict),
  screenOnly: arr(changeEntry),
  unknown: arr(changeEntry),
  ignored: arr(obj<{ path: string; reason: string }>({ path: nonEmpty, reason: nonEmpty })),
});

export interface RebaseFile {
  schema: typeof SCHEMAS.rebase;
  first: string;
  second: string;
  newRemote: ChangeEntry[];
  conflicts: Conflict[];
  unchanged: ChangeEntry[];
}

export const rebaseFile: Validator<RebaseFile> = obj<RebaseFile>({
  schema: schemaField(SCHEMAS.rebase),
  first: nonEmpty,
  second: nonEmpty,
  newRemote: arr(changeEntry),
  conflicts: arr(conflict),
  unchanged: arr(changeEntry),
});

export interface ApplyFile {
  schema: typeof SCHEMAS.apply;
  /** The changes or rebase file applied. */
  changes: string;
  entries: { key: ChangeKey; outcome: "applied" | "skipped"; reason: string | null; files: string[] }[];
}

export const applyFile: Validator<ApplyFile> = obj<ApplyFile>({
  schema: schemaField(SCHEMAS.apply),
  changes: nonEmpty,
  entries: arr(
    obj<ApplyFile["entries"][number]>({
      key: changeKey,
      outcome: lit("applied", "skipped"),
      reason: nullable(nonEmpty),
      files: arr(nonEmpty),
    }),
  ),
});

/** Where a reverted remote edit was listed in the read. */
export const REVERTED_ORIGINS = ["remote", "conflicts", "screenOnly", "unknown"] as const;
export type RevertedOrigin = (typeof REVERTED_ORIGINS)[number];

/**
 * A remote edit this publish overwrites with the project's value: listed in the read, never
 * applied to the project. The artifact's version history still holds the remote value.
 */
export interface RevertedEdit {
  key: ChangeKey;
  /** `keyString(key)`. */
  id: string;
  origin: RevertedOrigin;
  /** The value the page held. */
  remote: string | null;
  /** The value this publish carries; null for a component property (measured only after publish). */
  published: string | null;
  /** Why it was not applied: the apply record's skip reason, or that it has no apply entry. */
  reason: string;
}

export interface PrepublishReport {
  schema: typeof SCHEMAS.prepublish;
  status: "ok" | "refused";
  payloadSha256: string;
  verify: { file: string; iteration: string; verdict: "PASS" | "FAIL"; measuredAt: string; changedSince: string[] };
  applied: number;
  versionChecked: boolean;
  failures: string[];
  /** Applied component keys, which only a rendered snapshot after the publish can check. */
  unchecked: { keys: string[]; why: string } | null;
  /** Never a failure: the publish goes ahead and the report names each one. */
  reverted: RevertedEdit[];
}

export const prepublishReport: Validator<PrepublishReport> = refine(
  obj<PrepublishReport>({
    schema: schemaField(SCHEMAS.prepublish),
    status: lit("ok", "refused"),
    payloadSha256: sha256,
    verify: obj<PrepublishReport["verify"]>({
      file: nonEmpty,
      iteration: nonEmpty,
      verdict: lit("PASS", "FAIL"),
      measuredAt: isoTime,
      changedSince: arr(nonEmpty),
    }),
    applied: num({ integer: true, min: 0 }),
    versionChecked: bool,
    failures: arr(nonEmpty),
    unchecked: nullable(obj<{ keys: string[]; why: string }>({ keys: arr(nonEmpty, { minLength: 1 }), why: nonEmpty })),
    reverted: arr(
      obj<RevertedEdit>({
        key: changeKey,
        id: nonEmpty,
        origin: oneOfList<RevertedOrigin>(REVERTED_ORIGINS),
        remote: nullable(str()),
        published: nullable(str()),
        reason: nonEmpty,
      }),
    ),
  }),
  (doc, path, issues) => {
    if ((doc.status === "ok") !== (doc.failures.length === 0)) issues.push({ path: `${path}.status`, message: `status must be ${doc.failures.length === 0 ? "ok" : "refused"} for ${doc.failures.length} failure(s)` });
    const seen = new Set<string>();
    doc.reverted.forEach((r, i) => {
      if (seen.has(r.id)) issues.push({ path: `${path}.reverted[${i}].id`, message: `${r.id} is listed twice` });
      seen.add(r.id);
      if (r.key.kind === "component" && r.published !== null) issues.push({ path: `${path}.reverted[${i}].published`, message: "a component property's published value is unknown before the publish; use null" });
    });
  },
);

// ---------------------------------------------------------------------------
// designer.source/1 — `*.source.json` sidecar beside an imported input
// ---------------------------------------------------------------------------

export interface SourceSidecar {
  schema: typeof SCHEMAS.source;
  origin: "claude-design" | "project" | "import";
  artifactUrl: string | null;
  /** The Design System path read (`components/<Name>/preview.html`), when from Claude Design. */
  artboard: string | null;
  trust: Trust;
}

export const sourceSidecar: Validator<SourceSidecar> = obj<SourceSidecar>({
  schema: schemaField(SCHEMAS.source),
  origin: lit("claude-design", "project", "import"),
  artifactUrl: nullable(nonEmpty),
  artboard: nullable(nonEmpty),
  trust,
});

// ---------------------------------------------------------------------------
// designer.capture/1 — capture.json
// ---------------------------------------------------------------------------

export const SOURCE_KINDS = ["dom", "html-export", "png-ocr", "codia"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
/** Source kinds whose geometry is exact (boxes from a DOM). */
export const EXACT_SOURCE_KINDS: readonly SourceKind[] = ["dom", "html-export"];

export const CAPTURE_ENGINES = ["cdp-domsnapshot", "computed-style", "none"] as const;
export type CaptureEngine = (typeof CAPTURE_ENGINES)[number];

export interface CaptureContractRecord {
  viewport: { width: number; height: number };
  dpr: number;
  fullPage: boolean;
  colorScheme: ColorScheme;
  reducedMotion: ReducedMotion;
  animations: "disabled" | "allow";
  settleMs: number;
  /** `none` for a PNG reference. */
  captureEngine: CaptureEngine;
  documentHeight: number;
  fontFamilies: string[];
  fontsReady: boolean;
  screenshotSha256: string;
}

export interface CaptureSection {
  id: string;
  kind: "landmark" | "main-child" | "xy-band";
  role: string | null;
  name: string | null;
  box: Box;
}

export interface CaptureElement {
  id: string;
  parent: string | null;
  path: string;
  tag: string;
  role: string | null;
  name: string | null;
  text: string | null;
  box: Box;
  dsId: string | null;
  dsInstance: number | null;
  slot: string | null;
  /** `data-dsrc` (`file:line`) when the source-tag transform ran. */
  src: string | null;
  /**
   * Who owns the element (`lib/ownership.ts`): its own `data-slot` makes it library-owned,
   * else its `data-dsrc` file. Null when the capture had no project config or the page
   * carries no `data-slot` or `data-dsrc` at all.
   */
  owner: "library" | "app" | null;
  /**
   * The element's variant attributes (`G2_VARIANT_ATTRIBUTES` in `lib/rules.ts`), keyed without
   * the `data-` prefix: `data-size="sm"` → `{ size: "sm" }`. Empty when it carries none.
   */
  variant: Record<string, string>;
  /**
   * The element's state attributes (`G2_STATE_ATTRIBUTES`), keyed by attribute name; a value-less
   * attribute (`disabled`, `data-disabled`) records `"true"`. Empty when it carries none.
   */
  state: Record<string, string>;
  visible: boolean;
  /** First-line text baseline, page y in CSS px. */
  baseline: number | null;
  style: StyleValues;
}

export interface GapRelation {
  parent: string;
  a: string;
  b: string;
  axis: "x" | "y";
  value: number;
}

export interface InsetRelation {
  parent: string;
  child: string;
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface AlignmentRelation {
  parent: string;
  edge: "left" | "center" | "right" | "top" | "baseline";
  value: number;
  members: string[];
}

export interface OverflowRelation {
  parent: string;
  child: string;
  kind: "overflow" | "clipped";
  /** How far the child extends past each padding-box edge, CSS px (0 when inside). */
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CaptureRelations {
  gaps: GapRelation[];
  insets: InsetRelation[];
  alignments: AlignmentRelation[];
  overflows: OverflowRelation[];
}

export const AXE_IMPACTS = ["minor", "moderate", "serious", "critical"] as const;
export type AxeImpact = (typeof AXE_IMPACTS)[number];

export interface AxeViolation {
  id: string;
  impact: AxeImpact | null;
  help: string;
  targets: string[];
}

/**
 * Where an element's `text` came from. `dom`: read from the page. `ocr`: recognised from a
 * raster. `codia`: reported by Codia. `not-scored`: a raster read without OCR, so every
 * element's `text` is null and a comparison must not score text against it.
 */
export const TEXT_SOURCES = ["dom", "ocr", "codia", "not-scored"] as const;
export type TextSource = (typeof TEXT_SOURCES)[number];

/**
 * How Chromium was confined while it rendered a capture. `chromium`: inside its own sandbox,
 * the default for untrusted and offline content. `outer`: its own sandbox off because the
 * operator set DESIGNER_OUTER_SANDBOX=1, declaring that an OS sandbox around designer confines
 * it. `none`: a trusted-local capture of the project's own code, which runs without one.
 */
export const RENDER_SANDBOXES = ["chromium", "outer", "none"] as const;
export type RenderSandbox = (typeof RENDER_SANDBOXES)[number];

export interface CaptureSource {
  kind: SourceKind;
  location: string;
  trust: Trust;
  provenance: SourceSidecar | null;
  approximate: boolean;
  tolerancePx: number;
  /** Absent on a DOM-backed capture (text from the DOM); always present on a raster one. */
  text?: TextSource;
  /** How the rendering Chromium was confined (`RENDER_SANDBOXES`); absent on a raster capture. */
  sandbox?: RenderSandbox;
}

export interface CaptureDocument {
  schema: typeof SCHEMAS.capture;
  source: CaptureSource;
  contract: CaptureContractRecord;
  screenshot: string;
  sections: CaptureSection[];
  elements: CaptureElement[];
  relations: CaptureRelations;
  axe: { violations: AxeViolation[] } | null;
  blockedRequests: { url: string; reason: string }[];
}

const gapRelation = obj<GapRelation>({ parent: nonEmpty, a: nonEmpty, b: nonEmpty, axis: lit("x", "y"), value: num() });
const insetRelation = obj<InsetRelation>({ parent: nonEmpty, child: nonEmpty, top: num(), right: num(), bottom: num(), left: num() });
const alignmentRelation = obj<AlignmentRelation>({
  parent: nonEmpty,
  edge: lit("left", "center", "right", "top", "baseline"),
  value: num(),
  members: arr(nonEmpty, { minLength: 2 }),
});
const overflowRelation = obj<OverflowRelation>({
  parent: nonEmpty,
  child: nonEmpty,
  kind: lit("overflow", "clipped"),
  top: num({ min: 0 }),
  right: num({ min: 0 }),
  bottom: num({ min: 0 }),
  left: num({ min: 0 }),
});

export const captureDocument: Validator<CaptureDocument> = refine(
  obj<CaptureDocument>({
    schema: schemaField(SCHEMAS.capture),
    source: obj<CaptureSource>({
      kind: oneOfList<SourceKind>(SOURCE_KINDS),
      location: nonEmpty,
      trust,
      provenance: nullable(sourceSidecar),
      approximate: bool,
      tolerancePx: num({ min: 0 }),
      text: optional(oneOfList<TextSource>(TEXT_SOURCES)),
      sandbox: optional(oneOfList<RenderSandbox>(RENDER_SANDBOXES)),
    }),
    contract: obj<CaptureContractRecord>({
      viewport: obj<{ width: number; height: number }>({ width: num({ integer: true, min: 1 }), height: num({ integer: true, min: 1 }) }),
      dpr: num({ min: 0.1 }),
      fullPage: bool,
      colorScheme: lit("light", "dark"),
      reducedMotion: lit("reduce", "no-preference"),
      animations: lit("disabled", "allow"),
      settleMs: num({ min: 0 }),
      captureEngine: oneOfList<CaptureEngine>(CAPTURE_ENGINES),
      documentHeight: num({ min: 0 }),
      fontFamilies: arr(nonEmpty),
      fontsReady: bool,
      screenshotSha256: sha256,
    }),
    screenshot: nonEmpty,
    sections: arr(
      obj<CaptureSection>({
        id: nonEmpty,
        kind: lit("landmark", "main-child", "xy-band"),
        role: nullable(nonEmpty),
        name: nullable(str()),
        box,
      }),
    ),
    elements: arr(
      obj<CaptureElement>({
        id: nonEmpty,
        parent: nullable(nonEmpty),
        path: nonEmpty,
        tag: nonEmpty,
        role: nullable(nonEmpty),
        name: nullable(str()),
        text: nullable(str()),
        box,
        dsId: nullable(dsId),
        dsInstance: nullable(num({ integer: true, min: 0 })),
        slot: nullable(nonEmpty),
        src: nullable(nonEmpty),
        owner: nullable(lit("library", "app")),
        variant: record(nonEmpty, /^[a-z][a-z0-9-]*$/),
        state: record(nonEmpty, /^[a-z][a-z0-9-]*$/),
        visible: bool,
        baseline: nullable(num()),
        style: styleValues,
      }),
    ),
    relations: obj<CaptureRelations>({
      gaps: arr(gapRelation),
      insets: arr(insetRelation),
      alignments: arr(alignmentRelation),
      overflows: arr(overflowRelation),
    }),
    axe: nullable(
      obj<{ violations: AxeViolation[] }>({
        violations: arr(obj<AxeViolation>({ id: nonEmpty, impact: nullable(oneOfList<AxeImpact>(AXE_IMPACTS)), help: str(), targets: arr(str()) })),
      }),
    ),
    blockedRequests: arr(obj<{ url: string; reason: string }>({ url: nonEmpty, reason: nonEmpty })),
  }),
  (doc, path, issues) => {
    const exact = EXACT_SOURCE_KINDS.includes(doc.source.kind);
    if (exact === doc.source.approximate) {
      issues.push({ path: `${path}.source.approximate`, message: `${doc.source.kind} geometry is ${exact ? "exact" : "approximate"}` });
    }
    if (exact && doc.contract.captureEngine === "none") {
      issues.push({ path: `${path}.contract.captureEngine`, message: `${doc.source.kind} needs a capture engine` });
    }
    const text = doc.source.text;
    if (exact && text !== undefined && text !== "dom") {
      issues.push({ path: `${path}.source.text`, message: `${doc.source.kind} text comes from the DOM, not ${text}` });
    }
    if (!exact && (text === undefined || text === "dom")) {
      issues.push({ path: `${path}.source.text`, message: `${doc.source.kind} must say where its text came from (ocr, codia or not-scored)` });
    }
    if (text === "not-scored" && doc.elements.some((e) => e.text !== null)) {
      issues.push({ path: `${path}.source.text`, message: "text is not-scored but an element carries text" });
    }
    const ids = new Set<string>();
    doc.elements.forEach((el, i) => {
      if (ids.has(el.id)) issues.push({ path: `${path}.elements[${i}].id`, message: `duplicate element id ${el.id}` });
      ids.add(el.id);
      if (exact) {
        const missing = PROPERTIES.filter((p) => el.style[p] === undefined);
        if (missing.length > 0) issues.push({ path: `${path}.elements[${i}].style`, message: `exact source lacks ${missing.join(", ")}` });
      }
    });
    doc.elements.forEach((el, i) => {
      if (el.parent !== null && !ids.has(el.parent)) issues.push({ path: `${path}.elements[${i}].parent`, message: `unknown element ${el.parent}` });
    });
  },
);

// ---------------------------------------------------------------------------
// designer.comparison/1 — comparison.json (every compare.ts exit writes one)
// ---------------------------------------------------------------------------

export const COMPARISON_ERROR_CODES = ["INPUT", "NORMALIZE", "DIFF", "WRITE", "RUNTIME"] as const;
export type ComparisonErrorCode = (typeof COMPARISON_ERROR_CODES)[number];

export type DeltaProperty = Measure | "presence" | "text" | "document-height";

export interface Delta {
  /** The mark drawn on the crops, e.g. `A`, `B`. */
  mark: string;
  status: "changed" | "moved" | "missing" | "extra";
  /** Element ids on each side (null on the missing side). */
  ref: string | null;
  impl: string | null;
  label: string;
  property: DeltaProperty;
  refValue: string | number | null;
  implValue: string | number | null;
  /** Signed numeric difference (impl − ref), ΔE2000 for colour, null when not numeric. */
  delta: number | null;
  approximate: boolean;
  severity: Severity;
  /** The threshold that set the severity. */
  rule: ThresholdKey;
}

export interface ComparisonScores {
  pixel: number | null;
  ssim: {
    weightedMean: number;
    sections: { id: string; box: Box; area: number; ssim: number }[];
    worst: { id: string; ssim: number } | null;
  } | null;
  blocks: {
    blockMatch: number | null;
    position: number | null;
    text: number | null;
    colour: number | null;
    matched: number;
    missing: number;
    extra: number;
  } | null;
}

export interface ComparisonDocument {
  schema: typeof SCHEMAS.comparison;
  mode: "compare" | "single";
  status: "ok" | "refused" | "error";
  error: { code: ComparisonErrorCode; message: string } | null;
  refused: { mismatches: { field: string; ref: string | number | boolean; impl: string | number | boolean }[] } | null;
  scores: ComparisonScores;
  deltas: Delta[];
  documentHeight: { ref: number; impl: number } | null;
  /** Null only when nothing was measured (status error or refused). */
  severity: Severity | null;
  severityBasis: "measured" | "measured+judged" | "judged" | null;
  severityReasons: string[];
  /** THRESHOLDS echoed, so a report reads its own scale. */
  scale: Record<string, unknown>;
  calibrated: boolean;
  geometry: "exact" | "approximate" | null;
  artifacts: { diff: string | null; sideBySide: string | null; sideBySideCodeSha256: string | null; crops: { mark: string; path: string }[] };
}

const scalar: Validator<string | number | boolean> = (value, path, issues) => {
  if (typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
  issues.push({ path, message: `expected string, number or boolean, got ${describe(value)}` });
  return INVALID;
};
const strOrNum: Validator<string | number> = (value, path, issues) => {
  if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) return value;
  issues.push({ path, message: `expected string or number, got ${describe(value)}` });
  return INVALID;
};
const deltaProperty: Validator<DeltaProperty> = (value, path, issues) => {
  if (value === "presence" || value === "text" || value === "document-height") return value;
  return measure(value, path, issues);
};
const thresholdKey = lit("pixel", "ssim", "position", "size", "spacing", "colour", "fontSize", "fontWeight", "missingBlock", "extraBlock", "nonNumeric") satisfies Validator<ThresholdKey>;

export const comparisonDocument: Validator<ComparisonDocument> = refine(
  obj<ComparisonDocument>({
    schema: schemaField(SCHEMAS.comparison),
    mode: lit("compare", "single"),
    status: lit("ok", "refused", "error"),
    error: nullable(obj<{ code: ComparisonErrorCode; message: string }>({ code: oneOfList<ComparisonErrorCode>(COMPARISON_ERROR_CODES), message: nonEmpty })),
    refused: nullable(
      obj<ComparisonDocument["refused"] & object>({
        mismatches: arr(obj<{ field: string; ref: string | number | boolean; impl: string | number | boolean }>({ field: nonEmpty, ref: scalar, impl: scalar })),
      }),
    ),
    scores: obj<ComparisonScores>({
      pixel: nullable(num({ min: 0, max: 100 })),
      ssim: nullable(
        obj<NonNullable<ComparisonScores["ssim"]>>({
          weightedMean: num(),
          sections: arr(obj<{ id: string; box: Box; area: number; ssim: number }>({ id: nonEmpty, box, area: num({ min: 0 }), ssim: num() })),
          worst: nullable(obj<{ id: string; ssim: number }>({ id: nonEmpty, ssim: num() })),
        }),
      ),
      blocks: nullable(
        obj<NonNullable<ComparisonScores["blocks"]>>({
          blockMatch: nullable(num({ min: 0, max: 1 })),
          position: nullable(num({ min: 0, max: 1 })),
          text: nullable(num({ min: 0, max: 1 })),
          colour: nullable(num({ min: 0, max: 1 })),
          matched: num({ integer: true, min: 0 }),
          missing: num({ integer: true, min: 0 }),
          extra: num({ integer: true, min: 0 }),
        }),
      ),
    }),
    deltas: arr(
      obj<Delta>({
        mark: nonEmpty,
        status: lit("changed", "moved", "missing", "extra"),
        ref: nullable(nonEmpty),
        impl: nullable(nonEmpty),
        label: str(),
        property: deltaProperty,
        refValue: nullable(strOrNum),
        implValue: nullable(strOrNum),
        delta: nullable(num()),
        approximate: bool,
        severity,
        rule: thresholdKey,
      }),
    ),
    documentHeight: nullable(obj<{ ref: number; impl: number }>({ ref: num({ min: 0 }), impl: num({ min: 0 }) })),
    severity: nullable(severity),
    severityBasis: nullable(lit("measured", "measured+judged", "judged")),
    severityReasons: arr(nonEmpty),
    scale: record((v) => v),
    calibrated: bool,
    geometry: nullable(lit("exact", "approximate")),
    artifacts: obj<ComparisonDocument["artifacts"]>({
      diff: nullable(nonEmpty),
      sideBySide: nullable(nonEmpty),
      sideBySideCodeSha256: nullable(sha256),
      crops: arr(obj<{ mark: string; path: string }>({ mark: nonEmpty, path: nonEmpty })),
    }),
  }),
  (doc, path, issues) => {
    if (doc.status === "ok" && doc.severity === null) issues.push({ path: `${path}.severity`, message: "an ok comparison has a severity" });
    if (doc.status !== "ok" && doc.severity !== null) issues.push({ path: `${path}.severity`, message: `a ${doc.status} comparison measured nothing` });
    if (doc.status === "error" && doc.error === null) issues.push({ path: `${path}.error`, message: "an error comparison names its error" });
    if (doc.status === "refused" && (doc.refused === null || doc.refused.mismatches.length === 0)) {
      issues.push({ path: `${path}.refused`, message: "a refused comparison lists its mismatches" });
    }
    if (doc.mode === "single" && doc.scores.pixel !== null) issues.push({ path: `${path}.scores.pixel`, message: "single mode has no pixel score" });
    if (doc.mode === "single" && doc.severity === "CRITICAL") issues.push({ path: `${path}.severity`, message: "single mode is never CRITICAL" });
  },
);

/** The outcome a report prints: the measured severity, or why nothing was measured. */
export function reportedSeverity(doc: ComparisonDocument): Severity | NoMeasurement {
  return doc.severity ?? "ERROR";
}

// ---------------------------------------------------------------------------
// designer.judge/1 — judge/<slot>.json and judge/merged.json, from judge-input.ts collect
// ---------------------------------------------------------------------------

export interface JudgeMark {
  mark: string;
  call: "violation" | "acceptable" | "unclear";
  property: string;
  why: string;
  /** Panel merge only: every model's call for this mark. */
  calls?: { model: string; call: "violation" | "acceptable" | "unclear" }[];
}

export interface JudgeSeen {
  where: string;
  detail: string;
}

/** What a judge model returns in compare mode (validated with unknown keys dropped). */
export interface CompareJudgeResponse {
  verdict: "match" | "minor" | "mismatch";
  verdictWhy: string;
  marks: JudgeMark[];
  unmeasured: { what: string; where: string; severity: "PASS" | "WARN" | "FAIL" }[];
  seen: JudgeSeen[];
  summary: string;
}

/** What a judge model returns in single-image mode. */
export interface SingleJudgeResponse {
  verdict: "pass" | "warn" | "fail";
  findings: { what: string; where: string; severity: "PASS" | "WARN" | "FAIL"; rule?: string }[];
  seen: JudgeSeen[];
  summary: string;
}

const judgeCall = lit("violation", "acceptable", "unclear");
const judgeSeverity = lit("PASS", "WARN", "FAIL");
const seen = obj<JudgeSeen>({ where: nonEmpty, detail: nonEmpty }, { unknownKeys: "drop" });

const judgeMark = obj<JudgeMark>(
  {
    mark: nonEmpty,
    call: judgeCall,
    property: str(),
    why: str(),
    calls: optional(arr(obj<{ model: string; call: JudgeMark["call"] }>({ model: nonEmpty, call: judgeCall }))),
  },
  { unknownKeys: "drop" },
);

export const compareJudgeResponse: Validator<CompareJudgeResponse> = obj<CompareJudgeResponse>(
  {
    verdict: lit("match", "minor", "mismatch"),
    verdictWhy: str(),
    marks: arr(judgeMark),
    unmeasured: arr(obj<CompareJudgeResponse["unmeasured"][number]>({ what: nonEmpty, where: str(), severity: judgeSeverity }, { unknownKeys: "drop" })),
    seen: arr(seen),
    summary: str(),
  },
  { unknownKeys: "drop" },
);

export const singleJudgeResponse: Validator<SingleJudgeResponse> = obj<SingleJudgeResponse>(
  {
    verdict: lit("pass", "warn", "fail"),
    findings: arr(
      obj<SingleJudgeResponse["findings"][number]>(
        { what: nonEmpty, where: str(), severity: judgeSeverity, rule: optional(str()) },
        { unknownKeys: "drop" },
      ),
    ),
    seen: arr(seen),
    summary: str(),
  },
  { unknownKeys: "drop" },
);

export type JudgeDocument =
  | (CompareJudgeResponse & { schema: typeof SCHEMAS.judge; mode: "compare"; models: string[] })
  | (SingleJudgeResponse & { schema: typeof SCHEMAS.judge; mode: "single"; models: string[] });

export const judgeDocument: Validator<JudgeDocument> = select<JudgeDocument>("a judge document", [
  {
    when: (v) => v.mode === "compare",
    validator: obj<CompareJudgeResponse & { schema: typeof SCHEMAS.judge; mode: "compare"; models: string[] }>({
      schema: schemaField(SCHEMAS.judge),
      mode: lit("compare"),
      models: arr(nonEmpty, { minLength: 1 }),
      verdict: lit("match", "minor", "mismatch"),
      verdictWhy: str(),
      marks: arr(judgeMark),
      unmeasured: arr(obj<CompareJudgeResponse["unmeasured"][number]>({ what: nonEmpty, where: str(), severity: judgeSeverity })),
      seen: arr(obj<JudgeSeen>({ where: nonEmpty, detail: nonEmpty })),
      summary: str(),
    }),
  },
  {
    when: (v) => v.mode === "single",
    validator: obj<SingleJudgeResponse & { schema: typeof SCHEMAS.judge; mode: "single"; models: string[] }>({
      schema: schemaField(SCHEMAS.judge),
      mode: lit("single"),
      models: arr(nonEmpty, { minLength: 1 }),
      verdict: lit("pass", "warn", "fail"),
      findings: arr(obj<SingleJudgeResponse["findings"][number]>({ what: nonEmpty, where: str(), severity: judgeSeverity, rule: optional(str()) })),
      seen: arr(obj<JudgeSeen>({ where: nonEmpty, detail: nonEmpty })),
      summary: str(),
    }),
  },
]);

// ---------------------------------------------------------------------------
// designer.verify/1 — verify.json, the one verifier document
// ---------------------------------------------------------------------------

export interface ClearedBy {
  by: string;
  reason: string;
  evidence: { kind: ClearEvidenceKind; detail: string };
}

export interface Finding {
  id: string;
  rule: RuleId;
  /** A sub-kind within the rule, e.g. S5 `uncovered-branch`; null when the rule has one. */
  code: string | null;
  layer: Layer;
  /** `file:line`, or a story id plus element path. */
  where: string;
  /** The second location of a G2/G3 consistency finding. */
  where2?: string;
  measured: string | number | null;
  limit: string | number | null;
  fix: string;
  needsJudgement: boolean;
  origin: "script" | "verifier";
  status: "open" | "confirmed" | "cleared";
  cleared?: ClearedBy;
}

export interface StoryCounts {
  story: string;
  fontSizes: number;
  fontWeights: number;
  radii: number;
  shadows: number;
  families: number;
  untokenisedColours: number;
}

export interface VerifyDocument {
  schema: typeof SCHEMAS.verify;
  verdict: "PASS" | "FAIL";
  measured: boolean;
  annotated: boolean;
  annotatedBy: { agent: string; model: string } | null;
  /** The command's nonce for this iteration, `<n>-<8 hex>`. */
  iteration: string;
  measuredAt: string;
  rulesSha: string;
  /** The run's baseline directory. */
  baseline: string;
  scope: { changed: string[] | "all"; stories: string[] };
  findings: Finding[];
  counts: StoryCounts[];
  fingerprint: string;
  errors: { code: string; message: string }[];
}

const clearedBy = obj<ClearedBy>({
  by: nonEmpty,
  reason: nonEmpty,
  evidence: obj<ClearedBy["evidence"]>({ kind: oneOfList<ClearEvidenceKind>(CLEAR_EVIDENCE_KINDS), detail: nonEmpty }),
});

const nullableStrOrNum = nullable(strOrNum);

export const finding: Validator<Finding> = refine(
  obj<Finding>({
    id: nonEmpty,
    rule: ruleId,
    code: nullable(nonEmpty),
    layer,
    where: nonEmpty,
    where2: optional(nonEmpty),
    measured: nullableStrOrNum,
    limit: nullableStrOrNum,
    fix: str(),
    needsJudgement: bool,
    origin: lit("script", "verifier"),
    status: lit("open", "confirmed", "cleared"),
    cleared: optional(clearedBy),
  }),
  (f, path, issues) => {
    if ((f.status === "cleared") !== (f.cleared !== undefined)) {
      issues.push({ path: `${path}.cleared`, message: "a cleared finding, and only a cleared finding, carries `cleared`" });
    }
  },
);

const iterationNonce = str({ pattern: /^\d+-[0-9a-f]{8}$/, what: "an iteration nonce <n>-<8 hex>" });

export const verifyDocument: Validator<VerifyDocument> = refine(
  obj<VerifyDocument>({
    schema: schemaField(SCHEMAS.verify),
    verdict: lit("PASS", "FAIL"),
    measured: bool,
    annotated: bool,
    annotatedBy: nullable(obj<{ agent: string; model: string }>({ agent: nonEmpty, model: nonEmpty })),
    iteration: iterationNonce,
    measuredAt: isoTime,
    rulesSha: sha256,
    baseline: nonEmpty,
    scope: obj<VerifyDocument["scope"]>({
      changed: (value, path, issues) => (value === "all" ? "all" : arr(nonEmpty)(value, path, issues)),
      stories: arr(nonEmpty),
    }),
    findings: arr(finding),
    counts: arr(
      obj<StoryCounts>({
        story: nonEmpty,
        fontSizes: num({ integer: true, min: 0 }),
        fontWeights: num({ integer: true, min: 0 }),
        radii: num({ integer: true, min: 0 }),
        shadows: num({ integer: true, min: 0 }),
        families: num({ integer: true, min: 0 }),
        untokenisedColours: num({ integer: true, min: 0 }),
      }),
    ),
    fingerprint: sha256,
    errors: arr(obj<{ code: string; message: string }>({ code: nonEmpty, message: nonEmpty })),
  }),
  (doc, path, issues) => {
    const expected = expectedVerdict(doc);
    if (doc.verdict !== expected) issues.push({ path: `${path}.verdict`, message: `verdict must be ${expected} for these findings and flags` });
    if (doc.annotated !== (doc.annotatedBy !== null)) issues.push({ path: `${path}.annotatedBy`, message: "annotatedBy is set exactly when annotated" });
    const ids = new Set<string>();
    doc.findings.forEach((f, i) => {
      if (ids.has(f.id)) issues.push({ path: `${path}.findings[${i}].id`, message: `duplicate finding id ${f.id}` });
      ids.add(f.id);
    });
  },
);

/** FAIL when any finding is open or confirmed, nothing was measured, or the file is unannotated. */
export function expectedVerdict(doc: Pick<VerifyDocument, "findings" | "measured" | "annotated">): "PASS" | "FAIL" {
  if (!doc.measured || !doc.annotated) return "FAIL";
  return doc.findings.some((f) => f.status !== "cleared") ? "FAIL" : "PASS";
}

/** The file part of a `where` (`file:line` → `file`), so a line shift keeps the fingerprint. */
export function whereFile(where: string): string {
  return where.replace(/:\d+(?::\d+)?$/, "");
}

/** The lines the fingerprint hashes: `rule|file|measured` of open and confirmed findings, sorted. */
export function fingerprintLines(findings: readonly Finding[]): string[] {
  return findings
    .filter((f) => f.status !== "cleared")
    .map((f) => `${f.rule}|${whereFile(f.where)}|${f.measured ?? ""}`)
    .sort();
}

// ---------------------------------------------------------------------------
// designer.verify-decisions/1 — the verifier's decisions, applied by verify.ts --annotate
// ---------------------------------------------------------------------------

export type VerifyDecision =
  | { action: "confirm"; finding: string; reason: string }
  | { action: "clear"; finding: string; reason: string; evidence: { kind: ClearEvidenceKind; detail: string } }
  | { action: "add"; rule: RuleId; code: string | null; layer: Layer; where: string; measured: string | number | null; limit: string | number | null; fix: string };

export interface VerifyDecisions {
  schema: typeof SCHEMAS.verifyDecisions;
  iteration: string;
  agent: string;
  model: string;
  decisions: VerifyDecision[];
}

export const verifyDecisions: Validator<VerifyDecisions> = obj<VerifyDecisions>({
  schema: schemaField(SCHEMAS.verifyDecisions),
  iteration: iterationNonce,
  agent: nonEmpty,
  model: nonEmpty,
  decisions: arr(
    select<VerifyDecision>("a decision", [
      {
        when: (v) => v.action === "confirm",
        validator: obj<Extract<VerifyDecision, { action: "confirm" }>>({ action: lit("confirm"), finding: nonEmpty, reason: str() }),
      },
      {
        when: (v) => v.action === "clear",
        validator: obj<Extract<VerifyDecision, { action: "clear" }>>({
          action: lit("clear"),
          finding: nonEmpty,
          reason: nonEmpty,
          evidence: obj<{ kind: ClearEvidenceKind; detail: string }>({ kind: oneOfList<ClearEvidenceKind>(CLEAR_EVIDENCE_KINDS), detail: nonEmpty }),
        }),
      },
      {
        when: (v) => v.action === "add",
        validator: obj<Extract<VerifyDecision, { action: "add" }>>({
          action: lit("add"),
          rule: ruleId,
          code: nullable(nonEmpty),
          layer,
          where: str({ pattern: /:\d+/, what: "a file:line location" }),
          measured: nullableStrOrNum,
          limit: nullableStrOrNum,
          fix: nonEmpty,
        }),
      },
    ]),
  ),
});

// ---------------------------------------------------------------------------
// designer.adds/1 — RUN_DIR/adds.json, provenance of every `project.ts add`
// ---------------------------------------------------------------------------

export interface AddsFile {
  schema: typeof SCHEMAS.adds;
  entries: { item: string; registry: string; cliVersion: string; addedAt: string; files: string[] }[];
}

export const addsFile: Validator<AddsFile> = obj<AddsFile>({
  schema: schemaField(SCHEMAS.adds),
  entries: arr(obj<AddsFile["entries"][number]>({ item: nonEmpty, registry: nonEmpty, cliVersion: nonEmpty, addedAt: isoTime, files: arr(nonEmpty) })),
});

// ---------------------------------------------------------------------------
// designer.registries/1 — data/registries.json, the approved component registries
// ---------------------------------------------------------------------------

export const REGISTRY_ROLES = ["base", "stories", "components", "themes", "ai-chat", "motion", "effects"] as const;
export type RegistryRole = (typeof REGISTRY_ROLES)[number];
/** `on`: enabled by default; `off`: approved but disabled until a condition is met; `opt-in`: enabled only on request. */
export const REGISTRY_DEFAULTS = ["on", "off", "opt-in"] as const;
export type RegistryDefault = (typeof REGISTRY_DEFAULTS)[number];

export interface RegistryAudit {
  item: string;
  date: string;
  verifyStatic: "pass" | "fail";
  findings: string[];
}

export interface RegistryEntry {
  id: string;
  /** The `components.json` namespace (`@coss`), or null for the base registry and URL-installed themes. */
  namespace: string | null;
  /** Item URL template (`{name}`, optionally `{style}`), or null when built into the CLI. */
  url: string | null;
  homepage: string;
  role: RegistryRole;
  default: RegistryDefault;
  /** Why the default is what it is, and any condition to change it. */
  note: string;
  /** Items from this registry live only in `*.snowflake.*` files. */
  snowflake: boolean;
  /** Filled by the registry token audit; empty until it runs. */
  audit: RegistryAudit | null;
}

export interface RegistryGroup {
  id: string;
  members: string[];
  default: string;
  /** Enabling two members together is refused. */
  exclusive: boolean;
  /** The `designer.json` key that picks the member. */
  configKey: string | null;
}

export interface RegistriesFile {
  schema: typeof SCHEMAS.registries;
  cli: { package: "shadcn"; version: string };
  registries: RegistryEntry[];
  groups: RegistryGroup[];
}

export const registriesFile: Validator<RegistriesFile> = refine(
  obj<RegistriesFile>({
    schema: schemaField(SCHEMAS.registries),
    cli: obj<RegistriesFile["cli"]>({ package: lit("shadcn"), version: str({ pattern: /^\d+\.\d+\.\d+$/, what: "an exact x.y.z version" }) }),
    registries: arr(
      obj<RegistryEntry>({
        id: str({ pattern: /^[a-z0-9-]+$/, what: "a kebab id" }),
        namespace: nullable(str({ pattern: /^@[a-z0-9-]+$/, what: "an @namespace" })),
        url: nullable(str({ pattern: /^https:\/\/\S+\{name\}\S*$/, what: "an https URL template with {name}" })),
        homepage: str({ pattern: /^https:\/\//, what: "an https URL" }),
        role: oneOfList<RegistryRole>(REGISTRY_ROLES),
        default: oneOfList<RegistryDefault>(REGISTRY_DEFAULTS),
        note: str(),
        snowflake: bool,
        audit: nullable(
          obj<RegistryAudit>({ item: nonEmpty, date: isoDate, verifyStatic: lit("pass", "fail"), findings: arr(nonEmpty) }),
        ),
      }),
      { minLength: 1 },
    ),
    groups: arr(
      obj<RegistryGroup>({ id: nonEmpty, members: arr(nonEmpty, { minLength: 2 }), default: nonEmpty, exclusive: bool, configKey: nullable(nonEmpty) }),
    ),
  }),
  (file, path, issues) => {
    const ids = new Set<string>();
    const namespaces = new Set<string>();
    file.registries.forEach((r, i) => {
      if (ids.has(r.id)) issues.push({ path: `${path}.registries[${i}].id`, message: `duplicate id ${r.id}` });
      ids.add(r.id);
      if (r.namespace) {
        if (namespaces.has(r.namespace)) issues.push({ path: `${path}.registries[${i}].namespace`, message: `duplicate namespace ${r.namespace}` });
        namespaces.add(r.namespace);
      }
    });
    file.groups.forEach((g, i) => {
      for (const m of g.members) if (!ids.has(m)) issues.push({ path: `${path}.groups[${i}].members`, message: `unknown registry ${m}` });
      if (!g.members.includes(g.default)) issues.push({ path: `${path}.groups[${i}].default`, message: `${g.default} is not a member` });
      if (g.exclusive) {
        const on = file.registries.filter((r) => g.members.includes(r.id) && r.default === "on").map((r) => r.id);
        if (on.length > 1) issues.push({ path: `${path}.groups[${i}]`, message: `exclusive group has ${on.join(" and ")} both on` });
      }
    });
  },
);

// ---------------------------------------------------------------------------
// designer.companions/1 — data/companions.json, optional anti-slop skills
// ---------------------------------------------------------------------------

export interface Companion {
  id: string;
  name: string;
  purpose: string;
  source: string;
  license: string;
  /** `all` phases, or `theme` (only while creating a theme's tokens). */
  phase: "all" | "theme";
  /** Read-only detection: skill directory names and plugin ids. */
  detect: { skills: string[]; plugins: string[] };
  /** Install commands shown in the hint, first one preferred. */
  install: string[];
  /** How it can pull against designer's rules, or null. */
  conflict: string | null;
}

export interface CompanionsFile {
  schema: typeof SCHEMAS.companions;
  /** Where detection looks for skill directories, relative to home or the project. */
  skillDirs: string[];
  companions: Companion[];
}

export const companionsFile: Validator<CompanionsFile> = obj<CompanionsFile>({
  schema: schemaField(SCHEMAS.companions),
  skillDirs: arr(nonEmpty, { minLength: 1 }),
  companions: arr(
    obj<Companion>({
      id: str({ pattern: /^[a-z0-9-]+$/, what: "a kebab id" }),
      name: nonEmpty,
      purpose: nonEmpty,
      source: str({ pattern: /^https:\/\//, what: "an https URL" }),
      license: nonEmpty,
      phase: lit("all", "theme"),
      detect: obj<Companion["detect"]>({ skills: arr(nonEmpty), plugins: arr(nonEmpty) }),
      install: arr(nonEmpty, { minLength: 1 }),
      conflict: nullable(nonEmpty),
    }),
    { minLength: 1 },
  ),
});

// ---------------------------------------------------------------------------
// designer.storybook/1 — the lease record of one project's Storybook (lib/lease.ts)
// ---------------------------------------------------------------------------

export interface StorybookLease {
  /** Absolute run directory: the lease's identity. */
  runDir: string;
  sessionId: string | null;
  /** Last renewal; the idle expiry counts from here. */
  touchedAt: string;
}

export interface StorybookRecord {
  schema: typeof SCHEMAS.storybook;
  /** Absolute project directory the record describes. */
  projectDir: string;
  /** `designer`: started by `storybook.ts serve`, whose pid this is; `foreign`: found running, never stopped. */
  startedBy: "designer" | "foreign";
  /** The `serve` process of a designer-started server; null for a foreign one. */
  pid: number | null;
  /** The `storybook dev` process `serve` runs, once started; `reap` stops it when `serve` died. */
  childPid: number | null;
  port: number;
  /** `dev` (storybook dev) or `static` (a built storybook-static served by `serve`). */
  mode: "dev" | "static" | "foreign";
  startedAt: string;
  /** A lease idle for longer than this has expired. */
  idleMs: number;
  leases: StorybookLease[];
  /**
   * A designer-started server's origin secret (64 hex, `lib/origin-proof.ts`): the server on
   * `port` proves it holds it. Absent on a foreign record; a designer record without one is
   * never trusted and is reaped.
   */
  secret?: string;
}

export const storybookRecord: Validator<StorybookRecord> = refine(
  obj<StorybookRecord>({
    schema: schemaField(SCHEMAS.storybook),
    projectDir: nonEmpty,
    startedBy: lit("designer", "foreign"),
    pid: nullable(num({ integer: true, min: 1 })),
    childPid: nullable(num({ integer: true, min: 1 })),
    port: num({ integer: true, min: 1, max: 65535 }),
    mode: lit("dev", "static", "foreign"),
    startedAt: isoTime,
    idleMs: num({ integer: true, min: 1 }),
    leases: arr(obj<StorybookLease>({ runDir: nonEmpty, sessionId: nullable(nonEmpty), touchedAt: isoTime })),
    secret: optional(str({ pattern: /^[0-9a-f]{64}$/, what: "64 hex characters" })),
  }),
  (r, path, issues) => {
    if (r.startedBy === "designer" && r.pid === null) issues.push({ path: `${path}.pid`, message: "a designer-started server records its serve pid" });
    if (r.startedBy === "foreign" && r.pid !== null) issues.push({ path: `${path}.pid`, message: "a foreign server has no designer pid" });
    if (r.startedBy === "foreign" && r.secret !== undefined) issues.push({ path: `${path}.secret`, message: "a foreign server has no designer secret" });
    if ((r.startedBy === "foreign") !== (r.mode === "foreign")) issues.push({ path: `${path}.mode`, message: "mode foreign goes with startedBy foreign, and only with it" });
    const runs = new Set<string>();
    r.leases.forEach((l, i) => {
      if (runs.has(l.runDir)) issues.push({ path: `${path}.leases[${i}].runDir`, message: `two leases for ${l.runDir}` });
      runs.add(l.runDir);
    });
  },
);

// ---------------------------------------------------------------------------
// designer.hints/1 — which companion hints were shown, per project (project.ts hints)
// ---------------------------------------------------------------------------

export interface HintsState {
  schema: typeof SCHEMAS.hints;
  /** Project hash → companion id → when its hint was shown. */
  shown: Record<string, Record<string, string>>;
}

export const hintsState: Validator<HintsState> = obj<HintsState>({
  schema: schemaField(SCHEMAS.hints),
  shown: record(record(isoTime, /^[a-z0-9-]+$/), /^[0-9a-f]{16}$/),
});

// ---------------------------------------------------------------------------
// designer.baseline/1 — RUN_DIR/baseline/hashes.json (project.ts baseline)
// ---------------------------------------------------------------------------

export interface BaselineFile {
  schema: typeof SCHEMAS.baseline;
  projectDir: string;
  takenAt: string;
  /** `git rev-parse HEAD` at the baseline. */
  head: string | null;
  /** Project-relative paths from `git status --porcelain=v1 -uall`, dirty at the baseline. */
  dirty: string[];
  /** Project-relative path → sha256, every tracked and untracked (not ignored) file. */
  files: Record<string, string>;
}

export const baselineFile: Validator<BaselineFile> = obj<BaselineFile>({
  schema: schemaField(SCHEMAS.baseline),
  projectDir: nonEmpty,
  takenAt: isoTime,
  head: nullable(str({ pattern: /^[0-9a-f]{40,64}$/, what: "a commit id" })),
  dirty: arr(nonEmpty),
  files: record(sha256),
});

// ---------------------------------------------------------------------------
// designer.payload/1 — the Design System file tree design-link.ts build wrote
// ---------------------------------------------------------------------------

/** Content types the Artifact tool accepts for a Design System file (`.d.ts` only as text/plain). */
export const PAYLOAD_CONTENT_TYPES = ["application/json", "text/markdown", "text/html", "text/javascript", "text/css", "text/plain"] as const;
export type PayloadContentType = (typeof PAYLOAD_CONTENT_TYPES)[number];

export interface PayloadFile {
  /** `project/`-prefixed path, as the Design System stores it. */
  path: string;
  bytes: number;
  sha256: string;
  contentType: PayloadContentType;
}

export interface PayloadManifest {
  schema: typeof SCHEMAS.payload;
  builtAt: string;
  projectDir: string;
  /** sha256 over the sorted `path sha256` lines: the identity of this exact payload. */
  payloadSha256: string;
  editing: (typeof EDITING_MODES)[number];
  namespace: string;
  files: PayloadFile[];
  /**
   * Project-relative path → sha256 of every project file verification reads, as the build read
   * them. `prepublish` requires these to equal the hashes the verification seal recorded, so
   * the payload is the revision verification measured.
   */
  sourceFiles: Record<string, string>;
}

export const payloadManifest: Validator<PayloadManifest> = refine(
  obj<PayloadManifest>({
    schema: schemaField(SCHEMAS.payload),
    builtAt: isoTime,
    projectDir: nonEmpty,
    payloadSha256: sha256,
    editing: oneOfList(EDITING_MODES),
    namespace: str({ pattern: /^[A-Za-z_$][A-Za-z0-9_$]*$/, what: "a JS identifier" }),
    files: arr(
      obj<PayloadFile>({
        path: str({ pattern: /^project\/[^\s].*$/, what: "a project/ path" }),
        bytes: num({ integer: true, min: 0 }),
        sha256,
        contentType: oneOfList<PayloadContentType>(PAYLOAD_CONTENT_TYPES),
      }),
      { minLength: 1 },
    ),
    sourceFiles: record(sha256),
  }),
  (p, path, issues) => {
    const seen = new Set<string>();
    p.files.forEach((f, i) => {
      if (seen.has(f.path)) issues.push({ path: `${path}.files[${i}].path`, message: `duplicate path ${f.path}` });
      seen.add(f.path);
      if (f.path.endsWith(".d.ts") && f.contentType !== "text/plain") issues.push({ path: `${path}.files[${i}].contentType`, message: ".d.ts files publish as text/plain" });
    });
  },
);

// ---------------------------------------------------------------------------
// Dispatch and file reading
// ---------------------------------------------------------------------------

export interface DocumentTypes {
  config: DesignerConfig;
  expect: ExpectFile;
  links: LinksManifest;
  link: DesignSystemLink;
  snapshot: DesignSnapshot;
  changes: ChangesFile;
  rebase: RebaseFile;
  apply: ApplyFile;
  source: SourceSidecar;
  capture: CaptureDocument;
  comparison: ComparisonDocument;
  judge: JudgeDocument;
  verify: VerifyDocument;
  verifyDecisions: VerifyDecisions;
  adds: AddsFile;
  registries: RegistriesFile;
  companions: CompanionsFile;
  storybook: StorybookRecord;
  hints: HintsState;
  baseline: BaselineFile;
  payload: PayloadManifest;
  prepublish: PrepublishReport;
}

export const VALIDATORS: { readonly [K in DocumentKind]: Validator<DocumentTypes[K]> } = {
  config: designerConfig,
  expect: expectFile,
  links: linksManifest,
  link: designSystemLink,
  snapshot: designSnapshot,
  changes: changesFile,
  rebase: rebaseFile,
  apply: applyFile,
  source: sourceSidecar,
  capture: captureDocument,
  comparison: comparisonDocument,
  judge: judgeDocument,
  verify: verifyDocument,
  verifyDecisions: verifyDecisions,
  adds: addsFile,
  registries: registriesFile,
  companions: companionsFile,
  storybook: storybookRecord,
  hints: hintsState,
  baseline: baselineFile,
  payload: payloadManifest,
  prepublish: prepublishReport,
};

const KIND_BY_SCHEMA = new Map<string, DocumentKind>(
  (Object.entries(SCHEMAS) as [DocumentKind, SchemaId][]).map(([kind, id]) => [id, kind]),
);

/** The kind a document declares in its `schema` field, or null. */
export function kindOf(value: unknown): DocumentKind | null {
  if (!isPlainObject(value) || typeof value.schema !== "string") return null;
  return KIND_BY_SCHEMA.get(value.schema) ?? null;
}

export function validateDocument<K extends DocumentKind>(kind: K, value: unknown): Result<DocumentTypes[K]> {
  return validate(VALIDATORS[kind] as Validator<DocumentTypes[K]>, value);
}

/** Validate a document by the kind its own `schema` field names. */
export function validateAny(value: unknown): { kind: DocumentKind; result: Result<unknown> } | { kind: null; issues: Issue[] } {
  const kind = kindOf(value);
  if (kind === null) {
    const declared = isPlainObject(value) ? value.schema : undefined;
    return { kind: null, issues: [{ path: "$.schema", message: `unknown schema ${JSON.stringify(declared)}; expected one of ${Object.values(SCHEMAS).join(", ")}` }] };
  }
  return { kind, result: validateDocument(kind, value) };
}

/** Read and validate a JSON document; throws `SchemaError` on a bad file, never returns a partial one. */
export async function readDocument<K extends DocumentKind>(path: string, kind: K): Promise<DocumentTypes[K]> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new SchemaError(path, [{ path: "$", message: "file does not exist" }]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch (e) {
    throw new SchemaError(path, [{ path: "$", message: `not valid JSON: ${(e as Error).message}` }]);
  }
  const result = validateDocument(kind, parsed);
  if (!result.ok) throw new SchemaError(path, result.issues);
  return result.value;
}

/** Serialise a document after validating it, so nothing invalid is ever written. */
export function serialiseDocument<K extends DocumentKind>(kind: K, doc: DocumentTypes[K]): string {
  const result = validateDocument(kind, doc);
  if (!result.ok) throw new SchemaError(`${SCHEMAS[kind]} document`, result.issues);
  return `${JSON.stringify(doc, null, 2)}\n`;
}

// Re-exported so consumers import document field types from one place.
export type { BoxField, ClearEvidenceKind, Layer, Measure, Property, RuleId, Severity, StateName };
export { BOX_FIELDS, isDsId };
