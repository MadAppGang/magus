/**
 * rules.ts — the one owner of every UI rule designer enforces.
 *
 * Rule ids, limits, scopes, the regexes the static scan and the emitted ESLint config share,
 * the allowed theme values, the S5 state-selector classification and evidence selectors, the
 * branch kinds coverage may exclude, the clearable set and the G1–G4 layout parameters all
 * live here. `scripts/rules.ts` prints and emits from this file; `verify.ts`, `layout.ts`
 * and `design-link.ts` import it. Agent and command text never restates a rule number: it
 * runs `rules.ts --print`.
 *
 * Patterns are kept as regex source strings, because the emitted ESLint config receives
 * them as strings and the static scan must apply exactly the same text.
 *
 * Rule ids use V (visual), S (structure), G (geometry/layout) and T (theme).
 */

import { createHash } from "node:crypto";

import { LAYOUT, type Property } from "./measure-contract.ts";

// ---------------------------------------------------------------------------
// Ids, layers, scopes
// ---------------------------------------------------------------------------

export const RULE_IDS = [
  "V1",
  "V2",
  "V3",
  "V4",
  "V5",
  "V6",
  "V7",
  "V8",
  "V9",
  "V10",
  "S1",
  "S2",
  "S3",
  "S4",
  "S5",
  "S6",
  "S7",
  "G1",
  "G2",
  "G3",
  "G4",
  "T1",
] as const;
export type RuleId = (typeof RULE_IDS)[number];

const RULE_ID_SET: ReadonlySet<string> = new Set(RULE_IDS);
export function isRuleId(value: string): value is RuleId {
  return RULE_ID_SET.has(value);
}

/** Where a finding was measured. */
export const LAYERS = ["static", "story", "link", "rendered", "layout", "a11y", "provenance"] as const;
export type Layer = (typeof LAYERS)[number];

/**
 * Which elements or files a rule judges.
 * - `app-minus-exempt`: files matching `designer.json` `app` globs and not `exempt`. The
 *   component-placement rules (S1–S4) also skip `showcase` files.
 * - `app-owned`: rendered elements owned by app code (per-element ownership by source tag).
 * - `every-element` / `every-story`: no ownership filter.
 * - `library`: library components (the `exempt` globs) and their stories.
 */
export const SCOPES = [
  "app-minus-exempt",
  "app-owned",
  "every-element",
  "every-story",
  "library",
  "library-and-components-json",
  "expect-target",
  "library-elements",
  "theme-file",
] as const;
export type Scope = (typeof SCOPES)[number];

/** Evidence a verifier may cite to clear a finding; the script re-checks it. */
export const CLEAR_EVIDENCE_KINDS = ["layout-only", "non-visual-state"] as const;
export type ClearEvidenceKind = (typeof CLEAR_EVIDENCE_KINDS)[number];

export interface Clearable {
  evidence: ClearEvidenceKind;
  /** What the script re-checks before accepting the clearance. */
  recheck: string;
}

export interface RuleDefinition {
  id: RuleId;
  title: string;
  /** The limit, as printed for agents. */
  limit: string;
  scope: Scope;
  /** The scope, as printed for agents. */
  scopeText: string;
  /** How the rule is measured, as printed for agents. */
  checkedBy: string;
  layers: readonly Layer[];
  /** The script cannot decide alone; the verifier confirms or clears. */
  needsJudgement: boolean;
  clearable: Clearable | null;
}

// ---------------------------------------------------------------------------
// Allowed theme values
// ---------------------------------------------------------------------------

/** Role colours an app may use (V2). Their foreground pairs, `input` and `ring` are not counted. */
export const ROLE_COLOURS = ["background", "muted", "primary", "destructive", "border"] as const;
export const ROLE_COLOUR_COMPANIONS = [
  "foreground",
  "muted-foreground",
  "primary-foreground",
  "destructive-foreground",
  "input",
  "ring",
] as const;
/** Chart tokens, allowed only in files matching `designer.json` `charts`. */
export const CHART_TOKEN_PATTERN = "^chart-\\d+$";

/** Text steps of the theme cut (T1) and the only sizes app code may use (V3). */
export const TEXT_STEPS = [
  { name: "xs", fontSizeRem: 0.75, px: 12, lineHeightRem: 1 },
  { name: "sm", fontSizeRem: 0.875, px: 14, lineHeightRem: 1.25 },
  { name: "base", fontSizeRem: 1, px: 16, lineHeightRem: 1.5 },
  { name: "lg", fontSizeRem: 1.125, px: 18, lineHeightRem: 1.75 },
] as const;
export const MAX_FONT_SIZES_PER_SCREEN = 3;

export const FONT_WEIGHTS = [
  { name: "normal", value: 400 },
  { name: "semibold", value: 600 },
] as const;
export const MAX_FONT_WEIGHTS_PER_SCREEN = 2;

/** Spacing steps (×4px) for margin, padding, gap and rendered sibling gaps (V6). */
export const SPACING_STEPS = [0, 1, 2, 3, 4, 6, 8, 12, 16] as const;
export const SPACING_UNIT_PX = 4;
export const SPACING_PX: readonly number[] = SPACING_STEPS.map((s) => s * SPACING_UNIT_PX);

export const RADII = ["md", "lg", "full"] as const;
export const MAX_RADII_PER_SCREEN = 3;

export const SHADOWS = ["xs", "lg"] as const;
export const MAX_SHADOWS_PER_SCREEN = 2;

/** Font families of the theme cut (T1) and the only ones app code may render (V10). */
export const FONT_FAMILIES = ["sans", "mono"] as const;

/**
 * The default stacks `--emit theme` writes for the two families (Tailwind v4's defaults).
 * A project theme may replace the stacks; it may not add a family.
 */
export const FONT_STACKS: Readonly<Record<(typeof FONT_FAMILIES)[number], string>> = {
  sans: 'ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
};

/** A rendered colour equals a theme token when CIEDE2000 is below this (alpha ignored) (V1). */
export const TOKEN_MATCH_DELTA_E = 1;

/**
 * How `design-link.ts parse` resolves an edited value to an allowed one: a colour to the
 * nearest theme token within `colourDeltaE`; a length to a theme step within `lengthPx`.
 * Anything else is `unknown`.
 */
export const RESOLVE = {
  colourDeltaE: 2,
  lengthPx: LAYOUT.tolerancePx,
} as const;

/** WCAG level V9 requires, checked by axe on every story. */
export const CONTRAST_LEVEL = "AA" as const;

// ---------------------------------------------------------------------------
// Class grammar
// ---------------------------------------------------------------------------

/** One bracketed segment, allowing one level of nested brackets: `[&_svg:not([class*='size-'])]`. */
const BRACKET = String.raw`\[(?:[^\[\]]|\[[^\[\]]*\])*\]`;
/** One variant followed by its colon: `hover:`, `data-[state=open]:`, `[&_svg]:`. */
const VARIANT = String.raw`(?:[^\s:\[\]]|${BRACKET})+:`;
/** Any variants, then an optional leading `!` (Tailwind v3 important). */
const PREFIX = String.raw`^(?:${VARIANT})*!?`;
/** An optional trailing `!` (Tailwind v4 important). */
const SUFFIX = String.raw`!?$`;
/** An opacity or other modifier after a slash. */
const MODIFIER = String.raw`(?:\/(?:[\w.%]+|${BRACKET}|\([^)]*\)))?`;

/** Anchors a utility body so the pattern matches a whole class with any variants. */
function wholeClass(body: string): string {
  return `${PREFIX}(?:${body})${SUFFIX}`;
}

/** Utilities that take a colour. */
const COLOUR_UTILITIES = String.raw`(?:bg|text|border(?:-[xytrblse])?|ring|ring-offset|outline|fill|stroke|from|via|to|decoration|accent|caret|shadow|divide|placeholder|inset-shadow|inset-ring)`;

const PALETTE_HUES = [
  "slate",
  "gray",
  "zinc",
  "neutral",
  "stone",
  "taupe",
  "mauve",
  "mist",
  "olive",
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
] as const;

/**
 * Split a class into its variants and utility on top-level colons (colons inside brackets
 * or parentheses belong to the variant or the arbitrary value).
 */
export function splitClass(cls: string): { variants: string[]; utility: string; important: boolean } {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of cls) {
    if (ch === "[" || ch === "(") depth += 1;
    else if (ch === "]" || ch === ")") depth = Math.max(0, depth - 1);
    if (ch === ":" && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  let utility = current;
  let important = false;
  if (utility.startsWith("!")) {
    important = true;
    utility = utility.slice(1);
  }
  if (utility.endsWith("!")) {
    important = true;
    utility = utility.slice(0, -1);
  }
  return { variants: parts, utility, important };
}

export interface ClassRestriction {
  rule: RuleId;
  /** Regex source matched against one whole class, variants included. */
  pattern: string;
  /** Message for the emitted ESLint config; `$0` is the class. */
  message: string;
}

/**
 * Class restrictions that do not depend on the project theme, in match order: the first
 * matching pattern names the rule. V2 depends on the theme's colour names; see
 * `themeColourRestrictions`.
 */
export const CLASS_RESTRICTIONS: readonly ClassRestriction[] = [
  {
    rule: "V1",
    pattern: wholeClass(
      String.raw`-?(?:[a-z][\w-]*-)?\[(?:#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\()[^\]]*\]${MODIFIER}`,
    ),
    message: 'V1 no direct colours: "$0" is an arbitrary colour; use a theme token',
  },
  {
    rule: "V1",
    pattern: wholeClass(
      `${COLOUR_UTILITIES}-(?:(?:${PALETTE_HUES.join("|")})-(?:50|[1-9]00|950)|black|white)${MODIFIER}`,
    ),
    message: 'V1 no direct colours: "$0" is a palette colour; use a theme token',
  },
  {
    rule: "V3",
    pattern: wholeClass(String.raw`text-(?:xl|[2-9]xl)`),
    message: 'V3 font sizes: "$0" is outside the theme steps xs, sm, base, lg',
  },
  {
    rule: "V4",
    pattern: wholeClass(String.raw`font-(?:thin|extralight|light|medium|bold|extrabold|black)`),
    message: 'V4 weights: "$0" is outside the allowed weights normal and semibold',
  },
  {
    rule: "V10",
    pattern: wholeClass(String.raw`font-serif`),
    message: 'V10 typeface: "$0" is outside the families sans and mono',
  },
  {
    rule: "V5",
    pattern: wholeClass(
      String.raw`-?(?:[a-z][\w-]*-)?(?:${BRACKET}|\(--[\w-]+\))${MODIFIER}|-?[a-z][\w-]*\/(?:${BRACKET}|\([^)]*\))`,
    ),
    message: 'V5 arbitrary values: "$0" is an arbitrary value; use a theme value or add a token',
  },
  {
    rule: "V6",
    pattern: wholeClass(
      String.raw`-?(?:[mp][xytrblse]?|gap(?:-[xy])?|space-[xy])-(?!(?:${SPACING_STEPS.join("|")})!?$)(?:\d+(?:\.\d+)?|px)`,
    ),
    message: `V6 spacing: "$0" is outside the spacing steps ${SPACING_STEPS.join(", ")}`,
  },
  {
    rule: "V7",
    pattern: wholeClass(String.raw`rounded(?:-(?:[trblse]|tl|tr|br|bl|ss|se|es|ee))?(?:-(?:xs|sm|xl|[2-4]xl))?`),
    message: 'V7 radii: "$0" is outside the radii md, lg, full',
  },
  {
    rule: "V8",
    pattern: wholeClass(String.raw`shadow(?:-(?:2xs|sm|md|xl|2xl))?`),
    message: 'V8 shadows: "$0" is outside the shadows xs, lg',
  },
];

/**
 * V2 restrictions for a project theme: every colour utility over a theme colour that is not
 * a role colour or a companion of one, plus chart tokens (allowed only under `charts`).
 */
export function themeColourRestrictions(themeColours: readonly string[]): {
  nonRole: ClassRestriction | null;
  chart: ClassRestriction;
} {
  const allowed = new Set<string>([...ROLE_COLOURS, ...ROLE_COLOUR_COMPANIONS]);
  const chart = new RegExp(CHART_TOKEN_PATTERN);
  const nonRole = [...new Set(themeColours)]
    .filter((name) => !allowed.has(name) && !chart.test(name))
    .sort((a, b) => b.length - a.length || a.localeCompare(b));
  return {
    nonRole:
      nonRole.length === 0
        ? null
        : {
            rule: "V2",
            pattern: wholeClass(`${COLOUR_UTILITIES}-(?:${nonRole.map(escapeRegex).join("|")})${MODIFIER}`),
            message: `V2 role tokens only: "$0" uses a colour outside ${ROLE_COLOURS.join(", ")}`,
          },
    chart: {
      rule: "V2",
      pattern: wholeClass(String.raw`${COLOUR_UTILITIES}-chart-\d+${MODIFIER}`),
      message: 'V2 role tokens only: "$0" is a chart colour outside the charts files',
    },
  };
}

/** The colour token names a Tailwind v4 theme declares (`--color-<name>:`). */
export function themeColourNames(themeCss: string): string[] {
  const names = new Set<string>();
  for (const m of themeCss.matchAll(/--color-([a-z0-9-]+)\s*:/g)) {
    const name = m[1];
    if (name !== undefined && !name.endsWith("-")) names.add(name);
  }
  return [...names].sort();
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Colour literals in any string literal of app code (V1). `verify.ts` applies these to every
 * string literal itself, so a colour outside `className` (an SVG `stroke`, a style object) is
 * found too.
 */
export const COLOUR_LITERAL_PATTERNS: readonly { rule: RuleId; pattern: string; what: string }[] = [
  { rule: "V1", pattern: String.raw`(?<![\w&#])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b`, what: "hex colour" },
  {
    rule: "V1",
    pattern: String.raw`\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\(`,
    what: "colour function",
  },
];

// ---------------------------------------------------------------------------
// S1–S4: structure
// ---------------------------------------------------------------------------

/** S1: an inline `style` key is allowed only when it sets a CSS custom property. */
export const S1_ALLOWED_STYLE_KEY = "^--";

/**
 * S2: the classes a call site may pass to a library component (layout only), and the
 * `layout-only` evidence for clearing S3: every class on the element matches one of these.
 */
export const LAYOUT_CLASS_PATTERNS: readonly string[] = [
  // margin, on any step V6 allows
  wholeClass(String.raw`-?m[xytrblse]?-(?:${SPACING_STEPS.join("|")}|auto)`),
  // size
  wholeClass(String.raw`(?:w|h|size|min-w|min-h|max-w|max-h)-(?:\d+(?:\.\d+)?|\d+\/\d+|auto|full|screen|svw|lvw|dvw|svh|lvh|dvh|min|max|fit|px|prose|none|3xs|2xs|xs|sm|md|lg|xl|[2-7]xl)`),
  // flex and grid items
  wholeClass(String.raw`(?:flex-(?:1|auto|initial|none)|grow(?:-0)?|shrink(?:-0)?|basis-[\w./]+|order-(?:\d+|first|last|none))`),
  wholeClass(String.raw`(?:self|justify-self|place-self)-(?:auto|start|end|center|stretch|baseline)`),
  wholeClass(String.raw`(?:col|row)-(?:span-(?:\d+|full)|start-(?:\d+|auto)|end-(?:\d+|auto)|auto)`),
  // containers
  wholeClass(String.raw`(?:flex|inline-flex|grid|inline-grid|block|inline-block|inline|contents|hidden|flow-root)`),
  wholeClass(String.raw`flex-(?:row|row-reverse|col|col-reverse|wrap|wrap-reverse|nowrap)`),
  wholeClass(String.raw`(?:grid-cols|grid-rows)-(?:\d+|none|subgrid)`),
  wholeClass(String.raw`grid-flow-(?:row|col|dense|row-dense|col-dense)`),
  wholeClass(String.raw`gap(?:-[xy])?-(?:${SPACING_STEPS.join("|")})`),
  wholeClass(String.raw`space-[xy]-(?:${SPACING_STEPS.join("|")})`),
  wholeClass(String.raw`(?:items|content|justify-items|place-items|place-content)-(?:start|end|center|baseline|stretch|between|around|evenly|normal)`),
  wholeClass(String.raw`justify-(?:start|end|center|between|around|evenly|stretch|normal)`),
  // position
  wholeClass(String.raw`(?:static|relative|absolute|fixed|sticky)`),
  wholeClass(String.raw`-?(?:inset|inset-x|inset-y|top|right|bottom|left|start|end)-(?:\d+(?:\.\d+)?|\d+\/\d+|auto|full|px)`),
  wholeClass(String.raw`z-(?:\d+|auto)`),
  // overflow and containment
  wholeClass(String.raw`overflow(?:-[xy])?-(?:auto|hidden|clip|visible|scroll)`),
  wholeClass(String.raw`(?:mx-auto|container|isolate|truncate)`),
];

/**
 * Typography from the theme that app text elements may carry without being a component
 * outside the library (S3 does not open on a raw element whose classes all match a layout
 * or typography pattern).
 */
export const TYPOGRAPHY_CLASS_PATTERNS: readonly string[] = [
  wholeClass(`text-(?:${TEXT_STEPS.map((s) => s.name).join("|")})`),
  wholeClass(`font-(?:${[...FONT_WEIGHTS.map((w) => w.name), ...FONT_FAMILIES].join("|")})`),
  wholeClass(`text-(?:${[...ROLE_COLOURS, ...ROLE_COLOUR_COMPANIONS].join("|")})${MODIFIER}`),
  wholeClass(String.raw`text-(?:left|center|right|justify|start|end|wrap|nowrap|balance|pretty)`),
  wholeClass(String.raw`(?:leading|tracking)-(?:none|tight|tighter|snug|normal|relaxed|loose|wide|wider|widest|\d+)`),
  wholeClass(String.raw`(?:uppercase|lowercase|capitalize|normal-case|italic|not-italic|underline|no-underline|tabular-nums|whitespace-[\w-]+|break-[\w-]+|line-clamp-\d+|sr-only)`),
];

/** S4: event handlers whose state, when it reaches a render sink, is a custom visual state. */
export const S4_STATE_HANDLERS = [
  "onMouseEnter",
  "onMouseLeave",
  "onMouseOver",
  "onMouseOut",
  "onPointerEnter",
  "onPointerLeave",
  "onPointerOver",
  "onPointerOut",
  "onFocus",
  "onBlur",
] as const;

/** S4: a state variable (or its setter) named for a visual state: `hoveredId`, `isOpen`, `setFocused`. */
export const S4_STATE_NAME_PATTERN = String.raw`^(?:is|set)?(?:[Hh]over|[Ff]ocus|[Oo]pen|[Ll]oading)(?:ed|ing)?(?:[A-Z]\w*)?$`;

/**
 * S4 clearance (`non-visual-state`): the state variable reaches none of these. Any prop of a
 * rendered element or component, and any JSX conditional that selects rendered output, also
 * counts as a sink.
 */
export const S4_RENDER_SINKS = ["className", "style", "cn()", "cva()", "data-*", "aria-*"] as const;

// ---------------------------------------------------------------------------
// S5: story coverage
// ---------------------------------------------------------------------------

export const STATES = ["open", "checked", "disabled", "invalid", "loading", "hover", "focus-visible", "empty"] as const;
export type StateName = (typeof STATES)[number];

const STATE_SET: ReadonlySet<string> = new Set(STATES);
export function isStateName(value: string): value is StateName {
  return STATE_SET.has(value);
}

/** Tailwind variants that select a state. Exact variant text, matched after `splitClass`. */
export const STATE_SELECTORS: readonly { selector: string; state: StateName }[] = [
  { selector: "data-[state=open]", state: "open" },
  { selector: "open", state: "open" },
  { selector: "data-[state=checked]", state: "checked" },
  { selector: "aria-checked", state: "checked" },
  { selector: "checked", state: "checked" },
  { selector: "disabled", state: "disabled" },
  { selector: "data-[disabled]", state: "disabled" },
  { selector: "data-disabled", state: "disabled" },
  { selector: "aria-disabled", state: "disabled" },
  { selector: "aria-invalid", state: "invalid" },
  { selector: "data-[loading]", state: "loading" },
  { selector: "aria-busy", state: "loading" },
  { selector: "hover", state: "hover" },
  { selector: "focus-visible", state: "focus-visible" },
  { selector: "data-[empty]", state: "empty" },
];

/**
 * Variants that select structure, not state: a closed list of regex sources over one variant.
 * Anything neither a state nor structural is unknown, and an unknown selector is an S5
 * finding until `designer.json` `stateSelectors` maps it.
 */
export const STRUCTURAL_SELECTORS: readonly { pattern: string; what: string }[] = [
  { pattern: String.raw`^has-${BRACKET}$`, what: "has-[…]" },
  { pattern: String.raw`^\[&.*\]$`, what: "[&…]" },
  { pattern: String.raw`^\*$`, what: "*" },
  { pattern: String.raw`^data-\[(?:slot|side|orientation|size|variant)=[^\]]+\]$`, what: "data-[slot|side|orientation|size|variant=…]" },
  { pattern: String.raw`^group-data-\[slot=[^\]]+\](?:\/[\w-]+)?$`, what: "group-data-[slot=…]" },
  { pattern: String.raw`^dark$`, what: "dark" },
  { pattern: String.raw`^(?:max-)?(?:sm|md|lg|xl|2xl)$`, what: "responsive breakpoint" },
  { pattern: String.raw`^(?:min|max)-${BRACKET}$`, what: "responsive min-[…] / max-[…]" },
  { pattern: String.raw`^@(?:max-)?(?:3xs|2xs|xs|sm|md|lg|xl|[2-7]xl)$`, what: "container query" },
  { pattern: String.raw`^placeholder$`, what: "placeholder" },
  { pattern: String.raw`^file$`, what: "file" },
  { pattern: String.raw`^selection$`, what: "selection" },
];

export type VariantClass =
  | { kind: "state"; state: StateName; source: "rules" | "project" }
  | { kind: "structural"; what: string }
  | { kind: "unknown" };

const STRUCTURAL_COMPILED = STRUCTURAL_SELECTORS.map((s) => ({ re: new RegExp(s.pattern), what: s.what }));

/**
 * Classify one variant (the text before a top-level colon). Project mappings from
 * `designer.json` `stateSelectors` are consulted after the rules' own list. Fails closed:
 * anything unrecognised is `unknown`.
 */
export function classifyVariant(
  variant: string,
  projectSelectors: readonly { selector: string; state: StateName }[] = [],
): VariantClass {
  const own = STATE_SELECTORS.find((s) => s.selector === variant);
  if (own) return { kind: "state", state: own.state, source: "rules" };
  for (const s of STRUCTURAL_COMPILED) if (s.re.test(variant)) return { kind: "structural", what: s.what };
  const project = projectSelectors.find((s) => s.selector === variant);
  if (project) return { kind: "state", state: project.state, source: "project" };
  return { kind: "unknown" };
}

/**
 * Rendered evidence that an instance reached a state, asserted on the element of that
 * component (found by its `data-dsrc` file). Hover and focus-visible are asserted by
 * comparing the element carrying the state classes in the pseudo-state story against the
 * Default story.
 */
export const STATE_EVIDENCE: Readonly<Record<StateName, string>> = {
  open: "[data-state=open]",
  checked: "[data-state=checked], [aria-checked=true], :checked",
  disabled: ":disabled, [data-disabled], [aria-disabled=true]",
  invalid: "[aria-invalid=true]",
  loading: "[aria-busy=true], [data-loading]",
  empty: "[data-empty]",
  hover: "PROPERTIES of the element carrying hover: classes differ from the Default story",
  "focus-visible":
    "PROPERTIES of the element carrying focus-visible: classes differ from the Default story; with no such class, the focusable element matches :focus-visible",
};

/** States covered by a pseudo-state story (`storybook-addon-pseudo-states`). */
export const PSEUDO_STATE_STORIES: readonly { state: StateName; parameter: string; story: string }[] = [
  { state: "hover", parameter: "hover", story: "Hover" },
  { state: "focus-visible", parameter: "focusVisible", story: "FocusVisible" },
];

/** A story declares a play-driven state with `parameters.designer.covers: ["state:<name>"]`. */
export const COVERS_PREFIX = "state:";

/** Boolean props that are composition switches, never states. */
export const NON_STATE_BOOLEAN_PROPS = ["asChild"] as const;

/** Branch kinds coverage may leave unexecuted without an S5 finding. Grows by kind only. */
export const BRANCH_EXCLUSIONS = [
  { kind: "default-arg", what: "a default-parameter branch" },
  { kind: "as-child-switch", what: "the asChild composition switch" },
  {
    kind: "generated-code",
    what: "a branch whose source-map position is missing or past the end of the source file",
  },
] as const;
export type BranchExclusion = (typeof BRANCH_EXCLUSIONS)[number]["kind"];

export const S5_CODES = ["missing-state", "unmapped-state-selector", "uncovered-branch", "state-not-reached"] as const;
export type S5Code = (typeof S5_CODES)[number];

// ---------------------------------------------------------------------------
// S6: identity
// ---------------------------------------------------------------------------

/** A design id: `ds:` plus kebab case. */
export const DS_ID_PATTERN = "^ds:[a-z0-9]+(?:-[a-z0-9]+)*$";

const DS_ID_RE = new RegExp(DS_ID_PATTERN);
export function isDsId(value: string): boolean {
  return DS_ID_RE.test(value);
}

// ---------------------------------------------------------------------------
// G1–G4: computed layout
// ---------------------------------------------------------------------------

/**
 * G2 compares only the properties a component sets itself. Width, height and position are
 * never compared by G2 (content and parent drive them); they are checked only through an
 * explicit G1 expectation.
 */
export const G2_PROPERTIES = [
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "font-size",
  "font-weight",
  "font-family",
  "line-height",
  "color",
  "background-color",
  "box-shadow",
  "gap",
] as const satisfies readonly Property[];

/** The attributes that, with the story's variant args, make a G2 variant signature. */
export const G2_VARIANT_ATTRIBUTES = ["data-variant", "data-size"] as const;

/**
 * The attribute forms of `STATE_EVIDENCE`: a rendered instance's state, read from the DOM. They
 * join the G2 variant signature, so a checked and an unchecked Checkbox are two looks of one
 * component, not one look rendered two ways. A pseudo-state story (`PSEUDO_STATE_STORIES`) adds
 * its state to the signature of every element it renders.
 */
export const G2_STATE_ATTRIBUTES = [
  "data-state",
  "aria-checked",
  "aria-disabled",
  "aria-invalid",
  "aria-busy",
  "data-disabled",
  "data-loading",
  "data-empty",
  "disabled",
  "checked",
] as const;

/** G3 skips a text run whose value for one of these differs from the initial value. */
export const G3_SKIP_WHEN_SET = ["letter-spacing", "word-spacing"] as const satisfies readonly Property[];

/** G4: a parent whose overflow is one of these clips or scrolls by design. */
export const G4_CLIPPING_OVERFLOW = ["hidden", "clip", "scroll", "auto"] as const;

// ---------------------------------------------------------------------------
// The rule table
// ---------------------------------------------------------------------------

const textSteps = TEXT_STEPS.map((s) => s.name).join(", ");

export const RULES: Readonly<Record<RuleId, RuleDefinition>> = {
  V1: {
    id: "V1",
    title: "no direct colours",
    limit: "0",
    scope: "every-element",
    scopeText: "static: app − exempt; rendered: every element",
    checkedBy: `static: colour literals in any string, palette classes, arbitrary colours; rendered: every colour equals a theme token (ΔE2000 < ${TOKEN_MATCH_DELTA_E}, alpha ignored)`,
    layers: ["static", "rendered"],
    needsJudgement: false,
    clearable: null,
  },
  V2: {
    id: "V2",
    title: "role tokens only",
    limit: `${ROLE_COLOURS.length} role colours: ${ROLE_COLOURS.join(", ")}; their foreground pairs, input and ring not counted; chart-* only under charts`,
    scope: "app-minus-exempt",
    scopeText: "app − exempt",
    checkedBy: "static",
    layers: ["static"],
    needsJudgement: false,
    clearable: null,
  },
  V3: {
    id: "V3",
    title: "font sizes",
    limit: `≤${MAX_FONT_SIZES_PER_SCREEN} per screen from ${textSteps}`,
    scope: "app-owned",
    scopeText: "app-owned",
    checkedBy: "static + rendered count",
    layers: ["static", "rendered"],
    needsJudgement: false,
    clearable: null,
  },
  V4: {
    id: "V4",
    title: "weights",
    limit: `≤${MAX_FONT_WEIGHTS_PER_SCREEN} (${FONT_WEIGHTS.map((w) => w.name).join(", ")})`,
    scope: "app-owned",
    scopeText: "app-owned",
    checkedBy: "static + rendered",
    layers: ["static", "rendered"],
    needsJudgement: false,
    clearable: null,
  },
  V5: {
    id: "V5",
    title: "arbitrary values",
    limit: "0 (variant prefixes such as data-[…]: excluded)",
    scope: "app-minus-exempt",
    scopeText: "app − exempt",
    checkedBy: "static",
    layers: ["static"],
    needsJudgement: false,
    clearable: null,
  },
  V6: {
    id: "V6",
    title: "spacing",
    limit: `${SPACING_STEPS.join(", ")} (×${SPACING_UNIT_PX}px; margin, padding, gap and rendered sibling gaps)`,
    scope: "app-owned",
    scopeText: "app-owned",
    checkedBy: `static + rendered ±${LAYOUT.tolerancePx}px`,
    layers: ["static", "rendered"],
    needsJudgement: false,
    clearable: null,
  },
  V7: {
    id: "V7",
    title: "radii",
    limit: `≤${MAX_RADII_PER_SCREEN}: ${RADII.join(", ")}`,
    scope: "app-owned",
    scopeText: "app-owned",
    checkedBy: "static + rendered",
    layers: ["static", "rendered"],
    needsJudgement: false,
    clearable: null,
  },
  V8: {
    id: "V8",
    title: "shadows",
    limit: `≤${MAX_SHADOWS_PER_SCREEN}: ${SHADOWS.join(", ")}`,
    scope: "app-owned",
    scopeText: "app-owned",
    checkedBy: "static + rendered",
    layers: ["static", "rendered"],
    needsJudgement: false,
    clearable: null,
  },
  V9: {
    id: "V9",
    title: "contrast",
    limit: `WCAG ${CONTRAST_LEVEL}`,
    scope: "every-story",
    scopeText: "every story, incl. Hover and FocusVisible stories",
    checkedBy: "axe per story",
    layers: ["a11y"],
    needsJudgement: false,
    clearable: null,
  },
  V10: {
    id: "V10",
    title: "typeface",
    limit: FONT_FAMILIES.join(" + "),
    scope: "app-owned",
    scopeText: "app-owned",
    checkedBy: "static + rendered",
    layers: ["static", "rendered"],
    needsJudgement: false,
    clearable: null,
  },
  S1: {
    id: "S1",
    title: "no inline style",
    limit: "except CSS custom properties",
    scope: "app-minus-exempt",
    scopeText: "app − exempt − showcase",
    checkedBy: "static",
    layers: ["static"],
    needsJudgement: false,
    clearable: null,
  },
  S2: {
    id: "S2",
    title: "no call-site appearance",
    limit: "layout only on library components",
    scope: "app-minus-exempt",
    scopeText: "app − exempt − showcase",
    checkedBy: "static",
    layers: ["static"],
    needsJudgement: false,
    clearable: null,
  },
  S3: {
    id: "S3",
    title: "no component outside the library",
    limit: "raw elements with classes beyond layout and theme typography",
    scope: "app-minus-exempt",
    scopeText: "app − exempt − showcase",
    checkedBy: "static",
    layers: ["static"],
    needsJudgement: true,
    clearable: {
      evidence: "layout-only",
      recheck: "every class on the element is in S2's layout allow-list",
    },
  },
  S4: {
    id: "S4",
    title: "no custom visual state",
    limit: "state set from pointer or focus handlers, or named hover/focus/open/loading",
    scope: "app-minus-exempt",
    scopeText: "app − exempt − showcase",
    checkedBy: "static",
    layers: ["static"],
    needsJudgement: true,
    clearable: {
      evidence: "non-visual-state",
      recheck:
        "the state variable reaches no render sink: className, style, cn(), cva(), a data-*/aria-* attribute, any prop of a rendered element or component, or a JSX conditional that selects rendered output (AST data flow)",
    },
  },
  S5: {
    id: "S5",
    title: "story coverage",
    limit: "every expected state of every library component",
    scope: "library",
    scopeText: "library",
    checkedBy: "static (TS AST) + rendered state assertion + branch coverage",
    layers: ["story", "rendered"],
    needsJudgement: false,
    clearable: null,
  },
  S6: {
    id: "S6",
    title: "design ID + slot",
    limit: "parameters.designer.id ds:<kebab> in the links manifest and not retired; root renders data-slot",
    scope: "library",
    scopeText: "library",
    checkedBy: "static + rendered",
    layers: ["link", "rendered"],
    needsJudgement: false,
    clearable: null,
  },
  S7: {
    id: "S7",
    title: "registry provenance",
    limit:
      "components.json registries ⊆ enabled registries; every new library file is in adds.json or hand-written with stories and an id",
    scope: "library-and-components-json",
    scopeText: "library + components.json",
    checkedBy: "static",
    layers: ["provenance"],
    needsJudgement: false,
    clearable: null,
  },
  G1: {
    id: "G1",
    title: "expected value",
    limit: `each designer-expect.json / parameters.designer.expect entry, within its tolerance (≤ ${LAYOUT.tolerancePx}px)`,
    scope: "expect-target",
    scopeText: "the entry's target",
    checkedBy: "layout (PROPERTIES, relations)",
    layers: ["layout"],
    needsJudgement: false,
    clearable: null,
  },
  G2: {
    id: "G2",
    title: "component consistency",
    limit: `the same ds id and variant signature renders identical values for the properties it sets itself, within ${LAYOUT.tolerancePx}px; width, height and position only through G1`,
    scope: "library-elements",
    scopeText: "library elements on every captured story",
    checkedBy: "layout, across stories",
    layers: ["layout"],
    needsJudgement: false,
    clearable: null,
  },
  G3: {
    id: "G3",
    title: "sibling spacing consistency",
    limit: `siblings in one parent with the same ds id (or tag and role) have equal gaps within ${LAYOUT.tolerancePx}px; text runs with letter-spacing or word-spacing set are skipped`,
    scope: "app-owned",
    scopeText: "app-owned",
    checkedBy: "layout",
    layers: ["layout"],
    needsJudgement: false,
    clearable: null,
  },
  G4: {
    id: "G4",
    title: "no unintended overflow",
    limit: `no child past its parent's padding box (beyond ${LAYOUT.overflowTolerancePx}px) unless the parent clips or scrolls`,
    scope: "app-owned",
    scopeText: "app-owned",
    checkedBy: "layout",
    layers: ["layout"],
    needsJudgement: false,
    clearable: null,
  },
  T1: {
    id: "T1",
    title: "theme cut",
    limit: `${TEXT_STEPS.length} text steps (${textSteps}); families ${FONT_FAMILIES.join(" and ")}`,
    scope: "theme-file",
    scopeText: "theme file",
    checkedBy: "theme file",
    layers: ["static"],
    needsJudgement: false,
    clearable: null,
  },
};

export function ruleList(): RuleDefinition[] {
  return RULE_IDS.map((id) => RULES[id]);
}

/**
 * Rules a registry's token audit judges. Registry files are library code, so the screen rules
 * (counts, scales, role tokens) do not apply to them: only literal colours and the theme cut.
 */
export const REGISTRY_AUDIT_RULES: readonly RuleId[] = [RULES.V1.id, RULES.T1.id];

/**
 * T1 finding codes for a value the theme cut itself removes from an installed theme (an extra
 * text step or font family). A registry audit records them and does not fail on them.
 */
export const T1_REMOVED_BY_CUT = ["text-step", "family"] as const;

/** Rule ids a verifier may clear, with the evidence each requires. */
export function clearableRules(): { id: RuleId; clearable: Clearable }[] {
  const out: { id: RuleId; clearable: Clearable }[] = [];
  for (const rule of ruleList()) if (rule.clearable) out.push({ id: rule.id, clearable: rule.clearable });
  return out;
}

// ---------------------------------------------------------------------------
// Identity of the rule set
// ---------------------------------------------------------------------------

/** Every value this module owns, as plain JSON (regexes as source strings). */
export function rulesData(): Record<string, unknown> {
  return {
    rules: ruleList(),
    values: {
      ROLE_COLOURS,
      ROLE_COLOUR_COMPANIONS,
      CHART_TOKEN_PATTERN,
      TEXT_STEPS,
      MAX_FONT_SIZES_PER_SCREEN,
      FONT_WEIGHTS,
      MAX_FONT_WEIGHTS_PER_SCREEN,
      SPACING_STEPS,
      SPACING_UNIT_PX,
      RADII,
      MAX_RADII_PER_SCREEN,
      SHADOWS,
      MAX_SHADOWS_PER_SCREEN,
      FONT_FAMILIES,
      FONT_STACKS,
      TOKEN_MATCH_DELTA_E,
      RESOLVE,
      CONTRAST_LEVEL,
    },
    patterns: {
      CLASS_RESTRICTIONS,
      COLOUR_LITERAL_PATTERNS,
      S1_ALLOWED_STYLE_KEY,
      LAYOUT_CLASS_PATTERNS,
      TYPOGRAPHY_CLASS_PATTERNS,
      S4_STATE_HANDLERS,
      S4_STATE_NAME_PATTERN,
      S4_RENDER_SINKS,
      DS_ID_PATTERN,
    },
    audit: {
      REGISTRY_AUDIT_RULES,
      T1_REMOVED_BY_CUT,
    },
    s5: {
      STATES,
      STATE_SELECTORS,
      STRUCTURAL_SELECTORS,
      STATE_EVIDENCE,
      PSEUDO_STATE_STORIES,
      COVERS_PREFIX,
      NON_STATE_BOOLEAN_PROPS,
      BRANCH_EXCLUSIONS,
      S5_CODES,
    },
    layout: {
      G2_PROPERTIES,
      G2_VARIANT_ATTRIBUTES,
      G2_STATE_ATTRIBUTES,
      G3_SKIP_WHEN_SET,
      G4_CLIPPING_OVERFLOW,
      LAYOUT,
    },
  };
}

/** sha256 of the rule set; `verify.json` records it so a rules change invalidates a verdict. */
export function rulesSha(): string {
  return createHash("sha256").update(JSON.stringify(rulesData())).digest("hex");
}
