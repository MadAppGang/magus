/**
 * design-system.ts — Claude's native Design System files, as designer builds and reads them.
 *
 * Pure functions over JSON and text: no browser, no bundler, no network. `design-link.ts` owns
 * the I/O around them.
 *
 *   build side   `buildTokens` (project theme + `rules.ts` scales → `tokens.json`, list-shaped,
 *                with `meta.designer` = `designer.link/1`), `compileTokensCss`, `checkTokens` and
 *                `checkFiles` (the type's format rules: the tokens grammar, path rules, size caps,
 *                preview and bundle hygiene), `payloadSha`.
 *   read side    `flattenTokens` (one canonical value per `TokenKey`, absorbing the page's own
 *                normalisations: a shadow wrapped per theme, default type-style fields, numeric
 *                weights as strings), `diffValues`, `resolveTokenChange`, `resolveComponentValue`,
 *                `splitComponentChanges`, `findConflicts`, `rebaseChanges`.
 *
 * Format rules come from the Design System type's reference (`format.md`, read in spike S2): a
 * token or style name is `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`; colours are hex or colour functions
 * with plain numeric arguments; every family but `type` is `{tokens: [{name, value, usage}]}`;
 * preview line 1 is the `@dsCard` marker; paths have no dot segments, toolchain manifests or
 * table paths; caps per file and per system.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { deltaE2000Css, tryParseCssColour } from "./ciede2000.ts";
import type { Property } from "./measure-contract.ts";
import { FONT_STACKS, FONT_WEIGHTS, RADII, RESOLVE, SHADOWS, SPACING_STEPS, SPACING_UNIT_PX, TEXT_STEPS } from "./rules.ts";
import { SCHEMAS, type ChangeEntry, type ChangeKey, type ComponentKey, type Conflict, type DesignSystemLink, type Resolution, type TokenGroup, type TokenKey } from "./schema.ts";

// ---------------------------------------------------------------------------
// tokens.json shapes (the Design System type's grammar, read loosely)
// ---------------------------------------------------------------------------

export type ThemedValue = string | Record<string, string>;

export interface DsColorToken {
  name: string;
  value: ThemedValue;
  usage?: string;
}

export interface DsTypeStyle {
  name: string;
  fontSize: string;
  lineHeight?: string | number;
  fontWeight?: string | number;
  letterSpacing?: string | number;
  fontStyle?: string;
  family?: string;
  opticalSize?: number | null;
  sample?: string;
  usage?: string;
}

export interface DsTokens {
  name: string;
  version: number;
  color: { themes: { id: string; name: string }[]; tokens: DsColorToken[] };
  type: { fonts: unknown[]; families: Record<string, string>; groups: { name: string; family: string; note?: string; styles: DsTypeStyle[] }[] };
  [family: string]: unknown;
  meta: Record<string, unknown> & { designer?: DesignSystemLink };
}

// ---------------------------------------------------------------------------
// Theme CSS
// ---------------------------------------------------------------------------

/** `--name: value;` declarations of every top-level block whose selector is exactly `selector`. */
export function cssBlockDecls(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const m of css.matchAll(new RegExp(`(^|[\\s}])${escaped}\\s*\\{([^}]*)\\}`, "g"))) {
    for (const d of (m[2] ?? "").matchAll(/--([A-Za-z0-9_-]+)\s*:\s*([^;]+);/g)) if (d[1] !== undefined && d[2] !== undefined) out.set(d[1], d[2].trim());
  }
  return out;
}

/** Declarations inside `@theme` and `@theme inline` blocks. */
export function themeDecls(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/@theme(?:\s+inline)?\s*\{([^}]*)\}/g)) {
    for (const d of (m[1] ?? "").matchAll(/--([A-Za-z0-9_-]+)\s*:\s*([^;]+);/g)) if (d[1] !== undefined && d[2] !== undefined) out.set(d[1], d[2].trim());
  }
  return out;
}

/** A colour value the Design System grammar keeps: hex or a colour function with plain numeric arguments. */
export function isDsColour(v: string): boolean {
  const value = v.trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return true;
  if (/var\(|url\(|color-mix\(/i.test(value)) return false;
  const fn = /^(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\(\s*([^()]*)\)$/i.exec(value);
  if (fn === null) return /^\{[A-Za-z0-9][A-Za-z0-9_.-]*\}$/.test(value);
  const inner = (fn[2] ?? "").replace(/\b(deg|turn|rad|grad|none)\b/g, "").replace(/^(srgb|srgb-linear|display-p3|a98-rgb|prophoto-rgb|rec2020|xyz|xyz-d50|xyz-d65)\b/, "");
  return /^[-+0-9.%\s/eE]*$/.test(inner);
}

const PX_PER_REM = 16;

/** A length in px from `12px`, `0.75rem`, `0`, or a number; null otherwise. */
export function lengthPx(v: string | number | undefined | null): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const m = /^(-?\d*\.?\d+)(px|rem)?$/.exec(v.trim());
  if (m === null) return null;
  const n = Number(m[1]);
  return m[2] === "rem" ? n * PX_PER_REM : n;
}

/** Evaluates `calc(var(--x) ± N)` and plain lengths against `vars`; null when it cannot. */
export function evaluateLength(expr: string, vars: ReadonlyMap<string, string>, depth = 0): number | null {
  if (depth > 8) return null;
  const v = expr.trim();
  const direct = lengthPx(v);
  if (direct !== null) return direct;
  const ref = /^var\(\s*--([A-Za-z0-9_-]+)\s*\)$/.exec(v);
  if (ref !== null) {
    const next = vars.get(ref[1] as string);
    return next === undefined ? null : evaluateLength(next, vars, depth + 1);
  }
  const calc = /^calc\(\s*(.+?)\s*([+-])\s*(.+?)\s*\)$/.exec(v);
  if (calc !== null) {
    const a = evaluateLength(calc[1] as string, vars, depth + 1);
    const b = evaluateLength(calc[3] as string, vars, depth + 1);
    if (a === null || b === null) return null;
    return calc[2] === "+" ? a + b : a - b;
  }
  return null;
}

function px(n: number): string {
  return `${Math.round(n * 1000) / 1000}px`;
}

// ---------------------------------------------------------------------------
// Build: tokens.json
// ---------------------------------------------------------------------------

/** Usage notes for shadcn's role colours; any other theme colour gets a generic note. */
const COLOUR_USAGE: Readonly<Record<string, string>> = {
  background: "Page background, and the ground under every screen.",
  foreground: "Body text on `background`, `card` and `popover`.",
  card: "Card surface.",
  "card-foreground": "Text inside a Card, on `card`.",
  popover: "Surface of floating content: menus, select lists, popovers.",
  "popover-foreground": "Text on `popover`.",
  primary: "Fill of primary actions and selected controls.",
  "primary-foreground": "Label on a `primary` fill.",
  secondary: "Fill of secondary actions.",
  "secondary-foreground": "Label on a `secondary` fill.",
  muted: "Quiet fills behind secondary content.",
  "muted-foreground": "Secondary text: descriptions, placeholders, captions.",
  accent: "Hover and highlighted fills of quiet controls.",
  "accent-foreground": "Text on an `accent` fill.",
  destructive: "Fill of destructive actions; border and ring of an invalid control.",
  "destructive-foreground": "Label on a `destructive` fill.",
  border: "Default border of every element.",
  input: "Border of inputs and other form controls.",
  ring: "Focus ring of every control.",
};

/** Tailwind v4's default shadow values for the two allowed elevations, as the grammar accepts them. */
const DEFAULT_SHADOWS: Readonly<Record<(typeof SHADOWS)[number], string>> = {
  xs: "0 1px 2px 0 #0000000d",
  lg: "0 10px 15px -3px #0000001a, 0 4px 6px -4px #0000001a",
};

/** Tailwind v4's default radii, used when the theme does not compute one. */
const DEFAULT_RADII_PX: Readonly<Record<string, number>> = { sm: 4, md: 6, lg: 8, xl: 12, full: 9999 };

export interface TokenBuildInput {
  title: string;
  themeCss: string;
  themeFile: string;
  /** Folder name (`Button`) → the component's link entry. */
  link: DesignSystemLink;
  /** Folder → library file, for `meta.components`. */
  componentFiles: Record<string, string>;
  source: { repo: string; ref: string | null };
  date: string;
}

export interface TokenBuildResult {
  tokens: DsTokens;
  /** Theme values the grammar would drop, left out with the reason. */
  dropped: { name: string; reason: string }[];
}

export function buildTokens(input: TokenBuildInput): TokenBuildResult {
  const root = cssBlockDecls(input.themeCss, ":root");
  const dark = cssBlockDecls(input.themeCss, ".dark");
  const theme = themeDecls(input.themeCss);
  const vars = new Map([...root, ...theme]);
  const dropped: { name: string; reason: string }[] = [];

  const themes = [{ id: "light", name: "Light" }, ...(dark.size > 0 ? [{ id: "dark", name: "Dark" }] : [])];
  const colours: DsColorToken[] = [];
  for (const [name, value] of root) {
    if (tryParseCssColour(value) === undefined && !isDsColour(value)) continue; // not a colour: --radius and the like
    if (!isDsColour(value)) {
      dropped.push({ name, reason: `value ${value} is not a plain colour the Design System keeps` });
      continue;
    }
    const d = dark.get(name);
    const v: Record<string, string> = { light: value };
    if (d !== undefined) {
      if (isDsColour(d)) v.dark = d;
      else dropped.push({ name: `${name} (dark)`, reason: `value ${d} is not a plain colour the Design System keeps` });
    }
    colours.push({ name, value: v, usage: COLOUR_USAGE[name] ?? (/^chart-\d+$/.test(name) ? "Chart series colour; only inside chart code." : `Theme colour \`--${name}\`.`) });
  }

  const families: Record<string, string> = {};
  for (const fam of Object.keys(FONT_STACKS) as (keyof typeof FONT_STACKS)[]) {
    const fromTheme = theme.get(`font-${fam}`);
    const stack = fromTheme !== undefined && !/[;{}<>\\()]/.test(fromTheme) && fromTheme.length <= 200 ? fromTheme : FONT_STACKS[fam];
    families[fam] = stack;
  }

  const styles: DsTypeStyle[] = TEXT_STEPS.map((s) => ({
    name: s.name,
    fontSize: theme.get(`text-${s.name}`) ?? `${s.fontSizeRem}rem`,
    lineHeight: theme.get(`text-${s.name}--line-height`) ?? `${s.lineHeightRem}rem`,
    fontWeight: 400,
    usage: `Tailwind \`text-${s.name}\`; one of the four text steps.`,
  }));

  const radius = RADII.map((r) => {
    const computed = r === "full" ? 9999 : evaluateLength(theme.get(`radius-${r}`) ?? "", vars);
    return { name: `radius-${r}`, value: px(computed ?? (DEFAULT_RADII_PX[r] as number)), usage: `Tailwind \`rounded-${r}\`.` };
  });

  const tokens: DsTokens = {
    name: input.title,
    version: 1,
    color: { themes, tokens: colours },
    type: { fonts: [], families, groups: [{ name: "Text", family: "sans", styles }] },
    spacing: {
      note: `Steps of ${SPACING_UNIT_PX}px. Margin, padding and gap in app code use only these.`,
      tokens: SPACING_STEPS.map((n) => ({ name: `space-${n}`, value: `${n * SPACING_UNIT_PX}px`, usage: `Tailwind \`p-${n}\`, \`gap-${n}\`.` })),
    },
    radius: { note: "App code uses only these radii.", tokens: radius },
    shadow: {
      note: "Two elevations only.",
      tokens: SHADOWS.map((s) => {
        const fromTheme = theme.get(`shadow-${s}`);
        const value = fromTheme !== undefined && !/var\(|url\(/.test(fromTheme) && fromTheme.length <= 400 ? fromTheme : DEFAULT_SHADOWS[s];
        return { name: `shadow-${s}`, value, usage: `Tailwind \`shadow-${s}\`.` };
      }),
    },
    fontWeight: {
      note: "Two weights in app code.",
      tokens: FONT_WEIGHTS.map((w) => ({ name: `weight-${w.name}`, value: String(w.value), usage: `Tailwind \`font-${w.name}\`.` })),
    },
    meta: {
      source: "code",
      repo: input.source.repo,
      ref: input.source.ref,
      paths: { tokens: [input.themeFile], fonts: [], assets: [], docs: ["README.md"] },
      components: input.componentFiles,
      synced: input.date,
      designer: input.link,
    },
  };
  return { tokens, dropped };
}

/** `tokens.css` as the Design System compiles it from `tokens.json` (the frame preloads it). */
export function compileTokensCss(t: DsTokens): string {
  const themes = t.color.themes.map((x) => x.id);
  const first = themes[0] ?? "light";
  const decl = (n: string) => `--${n.replace(/\./g, "\\.")}`;
  const colourVal = (v: string) => (v.startsWith("{") ? `var(--${v.slice(1, -1)})` : v);
  const firstBlock: string[] = [];
  const later: Record<string, string[]> = {};
  const themed = (tok: { name: string; value: unknown }) => {
    const vals = typeof tok.value === "string" ? { [first]: tok.value } : (tok.value as Record<string, string>);
    const base = vals[first];
    if (base !== undefined) firstBlock.push(`  ${decl(tok.name)}: ${colourVal(base)};`);
    for (const th of themes.slice(1)) if (vals[th] !== undefined) (later[th] ??= []).push(`  ${decl(tok.name)}: ${colourVal(vals[th] as string)};`);
  };
  for (const tok of t.color.tokens) themed(tok);
  for (const tok of familyTokens(t, "shadow")) themed(tok);
  const rest: string[] = [];
  for (const fam of Object.keys(t)) {
    if (["name", "version", "color", "type", "meta", "shadow"].includes(fam)) continue;
    for (const tok of familyTokens(t, fam)) rest.push(`  ${decl(tok.name)}: ${String(tok.value)};`);
  }
  for (const [k, v] of Object.entries(t.type.families)) rest.push(`  --font-${k}: ${v};`);
  let out = `:root, [data-theme="${first}"] {\n${firstBlock.join("\n")}\n}\n`;
  for (const [th, lines] of Object.entries(later)) out += `[data-theme="${th}"] {\n${lines.join("\n")}\n}\n`;
  out += `:root {\n${rest.join("\n")}\n}\n`;
  for (const g of t.type.groups) {
    for (const s of g.styles) {
      const fam = s.family !== undefined && s.family !== "" ? s.family : g.family;
      out += `.${s.name} { font-family: var(--font-${fam}); font-size: ${s.fontSize}; line-height: ${String(s.lineHeight ?? "normal")}; font-weight: ${String(s.fontWeight ?? 400)}; }\n`;
    }
  }
  return out;
}

function familyTokens(t: DsTokens, fam: string): { name: string; value: unknown; usage?: unknown }[] {
  const f = t[fam] as { tokens?: unknown } | undefined;
  return Array.isArray(f?.tokens) ? (f.tokens as { name: string; value: unknown; usage?: unknown }[]) : [];
}

// ---------------------------------------------------------------------------
// Format rules
// ---------------------------------------------------------------------------

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const LENGTH = /^(0|-?\d*\.?\d+(px|rem|em|%))$/;

/** Every way `tokens.json` breaks the type's grammar (a value the page would drop, a shape it cannot read). */
export function checkTokens(t: unknown): string[] {
  const errors: string[] = [];
  if (t === null || typeof t !== "object") return ["tokens.json is not an object"];
  const tok = t as DsTokens;
  const seen = new Set<string>();
  const checkName = (n: unknown, where: string) => {
    if (typeof n !== "string" || !NAME.test(n)) errors.push(`${where}: bad name ${JSON.stringify(n)}`);
    else if (seen.has(n)) errors.push(`${where}: duplicate name ${n}`);
    else seen.add(n);
  };
  const themes = Array.isArray(tok.color?.themes) ? tok.color.themes.map((x) => x.id) : [];
  if (themes.length === 0) errors.push("color.themes is empty");
  if (themes.length > 8) errors.push("more than 8 themes");
  for (const th of themes) if (typeof th !== "string" || !NAME.test(th)) errors.push(`theme id ${JSON.stringify(th)} is not a valid name`);
  if (!Array.isArray(tok.color?.tokens)) errors.push("color.tokens is not a list");
  else {
    if (tok.color.tokens.length > 600) errors.push("more than 600 colours");
    for (const c of tok.color.tokens) {
      checkName(c.name, "color");
      const vals = typeof c.value === "string" ? { [themes[0] ?? "light"]: c.value } : c.value;
      if (vals === null || typeof vals !== "object") {
        errors.push(`color ${c.name}: value is neither a string nor a per-theme object`);
        continue;
      }
      for (const [th, v] of Object.entries(vals)) {
        if (!themes.includes(th)) errors.push(`color ${c.name}: unknown theme ${th}`);
        if (typeof v !== "string" || !isDsColour(v)) errors.push(`color ${c.name}.${th}: value drops: ${String(v)}`);
      }
      if (typeof c.usage === "string" && c.usage.length > 1000) errors.push(`color ${c.name}: usage over 1000 chars`);
    }
  }
  const other = Object.keys(tok).filter((k) => !["name", "version", "color", "type", "meta"].includes(k));
  if (other.length > 12) errors.push("more than 12 token families");
  for (const fam of other) {
    const f = tok[fam] as { tokens?: unknown; note?: unknown } | undefined;
    if (!Array.isArray(f?.tokens)) {
      errors.push(`${fam}: not a {tokens:[…]} list (a name-to-value map is not readable by the page)`);
      continue;
    }
    if (f.tokens.length > 60) errors.push(`${fam}: more than 60 tokens`);
    if (typeof f.note === "string" && f.note.length > 400) errors.push(`${fam}: note over 400 chars`);
    for (const item of f.tokens as { name: unknown; value: unknown }[]) {
      checkName(item.name, fam);
      const v = item.value;
      if (fam === "spacing" || fam === "radius") {
        if (!(typeof v === "number" || (typeof v === "string" && LENGTH.test(v)))) errors.push(`${fam} ${String(item.name)}: bad length ${String(v)}`);
      } else if (fam === "shadow") {
        const values = typeof v === "string" ? [v] : v !== null && typeof v === "object" ? Object.values(v as Record<string, unknown>) : [v];
        for (const s of values) if (typeof s !== "string" || s.length > 400 || /var\(|url\(/.test(s)) errors.push(`shadow ${String(item.name)}: value drops`);
      } else {
        const s = String(v);
        if (!/^[A-Za-z0-9 #%(),./+_-]{1,200}$/.test(s) || /url\(|var\(/.test(s) || (s.match(/\(/g) ?? []).length !== (s.match(/\)/g) ?? []).length) errors.push(`${fam} ${String(item.name)}: bad plain value ${s}`);
      }
    }
  }
  const families = tok.type?.families ?? {};
  if (Object.keys(families).length > 12) errors.push("more than 12 type families");
  for (const [k, stack] of Object.entries(families)) {
    if (!NAME.test(k) || typeof stack !== "string" || stack.length > 200 || /[;{}<>\\()]/.test(stack) || (stack.match(/"/g) ?? []).length % 2 !== 0) errors.push(`type.families.${k}: bad stack`);
  }
  const styleNames = new Set<string>();
  const groups = Array.isArray(tok.type?.groups) ? tok.type.groups : [];
  if (groups.length > 12) errors.push("more than 12 type groups");
  let styleCount = 0;
  for (const g of groups) {
    if (!(g.family in families)) errors.push(`type group ${g.name}: unknown family ${g.family}`);
    for (const s of g.styles ?? []) {
      styleCount++;
      if (!NAME.test(s.name) || styleNames.has(s.name)) errors.push(`type style ${s.name}: bad or duplicate name`);
      styleNames.add(s.name);
      if (!(typeof s.fontSize === "number" || LENGTH.test(String(s.fontSize)))) errors.push(`type style ${s.name}: bad fontSize`);
      if (s.lineHeight !== undefined && !(LENGTH.test(String(s.lineHeight)) || (/^\d*\.?\d+$/.test(String(s.lineHeight)) && Number(s.lineHeight) < 10))) errors.push(`type style ${s.name}: bad lineHeight`);
      if (s.fontWeight !== undefined) {
        const w = String(s.fontWeight);
        const ok = /^\d+( \d+)?$/.test(w) ? w.split(" ").every((x) => Number(x) >= 1 && Number(x) <= 1000) : w === "normal" || w === "bold";
        if (!ok) errors.push(`type style ${s.name}: bad fontWeight`);
      }
    }
  }
  if (styleCount > 80) errors.push("more than 80 type styles");
  const designer = tok.meta?.designer;
  if (designer === undefined) errors.push("meta.designer (designer.link/1) is missing");
  else if ((designer as { schema?: unknown }).schema !== SCHEMAS.link) errors.push(`meta.designer.schema is not ${SCHEMAS.link}`);
  return errors;
}

const FORBIDDEN_PATH = /(^|\/)(node_modules|package\.json|package-lock\.json|bun\.lockb?|yarn\.lock|pnpm-lock\.yaml|bunfig\.toml|tsconfig\.json|deno\.jsonc?|CLAUDE\.md|AGENTS\.md|index\.html|SKILL\.md|tokens\.css|manifest\.json)$/;
const KB = 1024;
const MB = 1024 * 1024;
const CAPS: readonly [RegExp, number][] = [
  [/^README\.md$/, 200 * KB],
  [/^tokens\.json$/, 512 * KB],
  [/^components\/lib\/.+\.js$/, 2 * MB],
  [/^components\/bundle\.js$/, 6 * MB],
  [/^components\/bundle\.css$/, 2 * MB],
  [/^components\/[^/]+\/preview\.html$/, 256 * KB],
  [/^components\/[^/]+\/README\.md$/, 64 * KB],
];
const DTS_CAP = 1.5 * MB;
const FILE_CAP = 15 * MB;
const SYSTEM_FILES_CAP = 4080;
const SYSTEM_BYTES_CAP = 256 * MB;
/** The Artifact tool takes at most 16 MiB per call; a publish over this needs several calls. */
export const CALL_BYTES_CAP = 16 * MB;

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

/** Every file under a Design System `project/` directory, `project/`-relative, sorted. */
export function systemFiles(projectDir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push(toPosix(relative(projectDir, p)));
    }
  };
  if (existsSync(projectDir)) walk(projectDir);
  return out.sort();
}

/** Path rules, size caps, preview markers and bundle hygiene over a Design System `project/` directory. */
export function checkFiles(projectDir: string, namespace: string | null): string[] {
  const errors: string[] = [];
  const files = systemFiles(projectDir);
  let total = 0;
  let dts = 0;
  for (const rel of files) {
    const size = statSync(join(projectDir, rel)).size;
    total += size;
    if (rel.endsWith(".d.ts")) dts += size;
    if (rel === "design-system.json") continue; // the index, written beside the files
    if (rel.split("/").some((s) => s.startsWith(".")) || rel.includes("..") || /~\d/.test(rel)) errors.push(`bad path ${rel}`);
    if (FORBIDDEN_PATH.test(rel) || rel.startsWith("artifact-type/") || rel.startsWith("api/")) errors.push(`forbidden path ${rel}`);
    if (size > FILE_CAP) errors.push(`${rel} is over 15 MiB`);
    const cap = CAPS.find(([re]) => re.test(rel));
    if (cap !== undefined && size > cap[1]) errors.push(`${rel} is ${size} bytes, over its cap ${cap[1]}`);
    const comp = /^components\/([^/]+)\//.exec(rel)?.[1];
    if (comp !== undefined && comp !== "lib" && comp !== "src" && !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(comp)) errors.push(`component folder ${comp} is not a JS identifier`);
    if (rel.endsWith("/preview.html")) {
      const html = readFileSync(join(projectDir, rel), "utf8");
      if (!/^<!-- @dsCard [^\n]*-->\n/.test(html)) errors.push(`${rel}: line 1 is not the @dsCard marker`);
      if (/<(iframe|frame|object|embed|portal|noscript)\b/i.test(html)) errors.push(`${rel}: forbidden element`);
      if (/\b(src|href)=["']https?:|fetch\(|import\(/i.test(html)) errors.push(`${rel}: network reference`);
    }
    if (rel.endsWith(".js") && rel.startsWith("components/")) {
      const js = readFileSync(join(projectDir, rel), "utf8");
      if (/<\/script/i.test(js) || js.includes("<!--")) errors.push(`${rel} holds </script or <!--`);
    }
    if (rel.endsWith(".css") && /<\/style/i.test(readFileSync(join(projectDir, rel), "utf8"))) errors.push(`${rel} holds </style`);
  }
  if (dts > DTS_CAP) errors.push(`.d.ts files total ${dts} bytes, over 1.5 MB`);
  if (files.length > SYSTEM_FILES_CAP || total > SYSTEM_BYTES_CAP) errors.push("over the system caps (4,080 files, 256 MiB)");
  const bundle = join(projectDir, "components", "bundle.js");
  if (existsSync(bundle)) {
    const js = readFileSync(bundle, "utf8");
    if (namespace !== null && !js.startsWith(`/* @ds-bundle: {"format":4,"namespace":"${namespace}"`)) errors.push("components/bundle.js line 1 is not the @ds-bundle header for this namespace");
    const body = js.split("\n").slice(1).join("\n").replaceAll("http://www.w3.org/", "");
    if (/\bimport\s*\(|\bfetch\(|XMLHttpRequest|https?:\/\/[a-z]/i.test(body)) errors.push("components/bundle.js may reference the network");
  }
  const indexPath = join(projectDir, "design-system.json");
  if (!existsSync(indexPath)) errors.push("design-system.json is missing");
  else {
    const idx = JSON.parse(readFileSync(indexPath, "utf8")) as { v?: unknown; layout?: unknown; createdOnFiles?: unknown };
    if (idx.v !== 3 || idx.layout !== "files" || idx.createdOnFiles === undefined) errors.push("design-system.json is not a v3 files-layout index");
  }
  if (!existsSync(join(projectDir, "tokens.json"))) errors.push("tokens.json is missing");
  return errors;
}

/** sha256 of a file set: the sorted `path sha256` lines. The identity of an exact payload or read. */
export function payloadSha(files: readonly { path: string; sha256: string }[]): string {
  const lines = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((f) => `${f.path} ${f.sha256}\n`);
  return createHash("sha256").update(lines.join("")).digest("hex");
}

export function fileSha(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// ---------------------------------------------------------------------------
// Read side: one canonical value per token key
// ---------------------------------------------------------------------------

export interface TokenValue {
  key: TokenKey;
  value: string;
}

export interface FlatTokens {
  values: Map<string, TokenValue>;
  /** Normalisations seen (not edits), by JSON path. */
  notes: { path: string; reason: string }[];
  link: DesignSystemLink | null;
}

export function keyString(key: ChangeKey): string {
  return key.kind === "token"
    ? `token|${key.group}|${key.name}|${key.theme ?? ""}|${key.field ?? ""}`
    : `component|${key.dsId}|${key.story}|${key.instance}|${key.property}`;
}

const TYPE_STYLE_FIELDS = ["fontSize", "lineHeight", "fontWeight", "letterSpacing", "fontStyle", "family", "opticalSize"] as const;
/** Fields the page adds to a type style with their default value; equal to it means "not set". */
const TYPE_STYLE_DEFAULTS: Readonly<Record<string, string>> = { letterSpacing: "0", fontStyle: "normal", family: "", opticalSize: "" };
/** Fields that document a token, not a design value. */
const DOC_FIELDS = new Set(["usage", "sample", "note"]);

function canonical(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "number" ? String(v) : String(v).trim();
  return /^#[0-9a-f]+$/i.test(s) ? s.toLowerCase() : s;
}

/**
 * Every design value of `tokens.json` under its `TokenKey`, with the page's normalisations
 * absorbed: a themed value with a missing theme inherits the first theme (so `"x"` and
 * `{"light": "x"}` are one value), a type style's default-valued fields are "not set", a numeric
 * weight equals its string. Documentation fields (usage, sample, note) are not values.
 */
export function flattenTokens(raw: unknown, where = "tokens.json"): FlatTokens {
  const values = new Map<string, TokenValue>();
  const notes: { path: string; reason: string }[] = [];
  const t = raw as DsTokens;
  const put = (key: TokenKey, value: unknown) => {
    const k = { ...key };
    values.set(keyString(k), { key: k, value: canonical(value) });
  };
  const themes = (t.color?.themes ?? []).map((x) => x.id);
  const first = themes[0] ?? "light";
  const themed = (group: TokenGroup, name: string, value: unknown, path: string) => {
    if (value !== null && typeof value === "object") {
      const vals = value as Record<string, unknown>;
      const keys = Object.keys(vals);
      if (group === "shadow" && keys.length === 1 && keys[0] === first) notes.push({ path, reason: `shadow value wrapped as {"${first}": …} by the page` });
      for (const th of themes) put({ kind: "token", group, name, theme: th, field: null }, vals[th] ?? vals[first]);
    } else for (const th of themes) put({ kind: "token", group, name, theme: th, field: null }, value);
  };
  (t.color?.tokens ?? []).forEach((c, i) => themed("color", c.name, c.value, `${where}#color.tokens[${i}]`));
  for (const fam of ["spacing", "radius", "shadow", "fontWeight"] as const) {
    const f = t[fam] as { tokens?: { name: string; value: unknown }[]; note?: unknown } | undefined;
    (f?.tokens ?? []).forEach((tok, i) => {
      if (fam === "shadow") themed("shadow", tok.name, tok.value, `${where}#shadow.tokens[${i}]`);
      else put({ kind: "token", group: fam, name: tok.name, theme: null, field: null }, tok.value);
    });
  }
  for (const [k, stack] of Object.entries(t.type?.families ?? {})) put({ kind: "token", group: "type", name: `family:${k}`, theme: null, field: "stack" }, stack);
  (t.type?.groups ?? []).forEach((g, gi) => {
    if (g.note === "") notes.push({ path: `${where}#type.groups[${gi}].note`, reason: "empty note added by the page" });
    (g.styles ?? []).forEach((s, si) => {
      const path = `${where}#type.groups[${gi}].styles[${si}]`;
      const added: string[] = [];
      for (const field of TYPE_STYLE_FIELDS) {
        const raw = (s as unknown as Record<string, unknown>)[field];
        let v = canonical(raw);
        if (field === "family" && v === g.family) v = "";
        if (raw !== undefined && v === (TYPE_STYLE_DEFAULTS[field] ?? null)) {
          added.push(field);
          continue;
        }
        if (raw === undefined || v === "") continue;
        put({ kind: "token", group: "type", name: s.name, theme: null, field }, v);
      }
      if (typeof s.fontWeight === "string" || added.length > 0) notes.push({ path, reason: `type style normalised by the page (${[...added, ...(typeof s.fontWeight === "string" ? ["fontWeight as string"] : [])].join(", ")})` });
    });
  });
  for (const fam of Object.keys(t)) {
    if (["name", "version", "color", "type", "meta", "spacing", "radius", "shadow", "fontWeight"].includes(fam)) continue;
    notes.push({ path: `${where}#${fam}`, reason: `token family ${fam} is not one designer maps to the theme` });
  }
  const link = (t.meta?.designer ?? null) as DesignSystemLink | null;
  return { values, notes, link };
}

/** Entries whose value differs between `before` and `after` (absent on one side → null). */
export function diffValues<K extends ChangeKey>(before: ReadonlyMap<string, { key: K; value: string }>, after: ReadonlyMap<string, { key: K; value: string }>): { key: K; before: string | null; after: string | null }[] {
  const out: { key: K; before: string | null; after: string | null }[] = [];
  for (const k of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const b = before.get(k);
    const a = after.get(k);
    if (b?.value === a?.value) continue;
    out.push({ key: (a ?? b)!.key, before: b?.value ?? null, after: a?.value ?? null });
  }
  return out;
}

/** Whether a design-document field is documentation: kept out of the diff, never an edit. */
export function isDocField(name: string): boolean {
  return DOC_FIELDS.has(name);
}

// ---------------------------------------------------------------------------
// Resolution: each edited value to an allowed one
// ---------------------------------------------------------------------------

const WEIGHT_VALUES = new Set(FONT_WEIGHTS.map((w) => String(w.value)));

/**
 * A token edit resolves to the token itself when the new value is one the rules allow for that
 * token: any plain colour or shadow (theme-owned values), a radius length, a family stack; a
 * text step or spacing step only at its fixed size (the rule table fixes those), a weight only
 * from the allowed weights. A token added or removed, or a value the rules do not allow, is
 * unknown (null).
 */
export function resolveTokenChange(key: TokenKey, before: string | null, after: string | null): Resolution | null {
  if (before === null || after === null) return null;
  const token: Resolution = { kind: "token", name: key.name, distance: 0 };
  switch (key.group) {
    case "color":
      return isDsColour(after) ? token : null;
    case "shadow":
      return after.length <= 400 && !/var\(|url\(/.test(after) ? token : null;
    case "radius":
      return lengthPx(after) !== null ? token : null;
    case "spacing": {
      const step = /^space-(\d+)$/.exec(key.name);
      const v = lengthPx(after);
      return step !== null && v !== null && Math.abs(v - Number(step[1]) * SPACING_UNIT_PX) <= RESOLVE.lengthPx ? token : null;
    }
    case "fontWeight":
      return WEIGHT_VALUES.has(after) ? token : null;
    case "type": {
      if (key.field === "stack") return /[;{}<>\\()]/.test(after) ? null : token;
      const step = TEXT_STEPS.find((s) => s.name === key.name);
      if (key.field === "fontWeight") return WEIGHT_VALUES.has(after) ? token : null;
      if (step === undefined) return null;
      if (key.field === "fontSize") {
        const v = lengthPx(after);
        return v !== null && Math.abs(v - step.px) <= RESOLVE.lengthPx ? token : null;
      }
      if (key.field === "lineHeight") {
        const v = lengthPx(after);
        return v !== null && Math.abs(v - step.lineHeightRem * PX_PER_REM) <= RESOLVE.lengthPx ? token : null;
      }
      return null;
    }
  }
}

const COLOUR_PROPERTIES: ReadonlySet<Property> = new Set(["color", "background-color"]);
const SPACING_PROPERTIES: ReadonlySet<Property> = new Set(["margin-top", "margin-right", "margin-bottom", "margin-left", "padding-top", "padding-right", "padding-bottom", "padding-left", "gap", "row-gap", "column-gap"]);
const RADIUS_PROPERTIES: ReadonlySet<Property> = new Set(["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"]);

/**
 * The nearest allowed value for a rendered property of a component: a colour → the theme colour
 * within `RESOLVE.colourDeltaE` (CIEDE2000); a spacing, radius, font size or weight → the step
 * within `RESOLVE.lengthPx`. Anything else → null (unknown).
 */
export function resolveComponentValue(property: Property, after: string, tokens: FlatTokens, theme: string): Resolution | null {
  if (COLOUR_PROPERTIES.has(property)) {
    if (tryParseCssColour(after) === undefined) return null;
    let best: Resolution | null = null;
    for (const v of tokens.values.values()) {
      if (v.key.group !== "color" || v.key.theme !== theme || tryParseCssColour(v.value) === undefined) continue;
      const d = deltaE2000Css(after, v.value);
      if (d <= RESOLVE.colourDeltaE && (best === null || d < best.distance)) best = { kind: "token", name: v.key.name, distance: Math.round(d * 1000) / 1000 };
    }
    return best;
  }
  const n = lengthPx(after);
  if (n === null) {
    if (property === "font-weight" && WEIGHT_VALUES.has(after)) return { kind: "token", name: `weight-${FONT_WEIGHTS.find((w) => String(w.value) === after)?.name}`, distance: 0 };
    return null;
  }
  const nearest = (candidates: { name: string; px: number }[]): Resolution | null => {
    let best: Resolution | null = null;
    for (const c of candidates) {
      const d = Math.abs(c.px - n);
      if (d <= RESOLVE.lengthPx && (best === null || d < best.distance)) best = { kind: "token", name: c.name, distance: Math.round(d * 1000) / 1000 };
    }
    return best;
  };
  if (SPACING_PROPERTIES.has(property)) return nearest(SPACING_STEPS.map((s) => ({ name: `space-${s}`, px: s * SPACING_UNIT_PX })));
  if (RADIUS_PROPERTIES.has(property)) {
    return nearest(
      [...tokens.values.values()]
        .filter((v) => v.key.group === "radius")
        .map((v) => ({ name: v.key.name, px: lengthPx(v.value) ?? Number.NaN }))
        .filter((c) => Number.isFinite(c.px)),
    );
  }
  if (property === "font-size") return nearest(TEXT_STEPS.map((s) => ({ name: s.name, px: s.px })));
  if (property === "font-weight") return nearest(FONT_WEIGHTS.map((w) => ({ name: `weight-${w.name}`, px: w.value })));
  return null;
}

// ---------------------------------------------------------------------------
// Classification, conflicts, rebase
// ---------------------------------------------------------------------------

export interface ComponentValue {
  key: ComponentKey;
  value: string;
}

/**
 * Component-level vs screen-only: a component property change is component-level when the same
 * property changed to the same value on every instance of that id in the read; otherwise each
 * changed instance is screen-only.
 */
export function splitComponentChanges(
  changes: readonly { key: ComponentKey; before: string | null; after: string | null }[],
  read: ReadonlyMap<string, ComponentValue>,
): { componentLevel: typeof changes[number][]; screenOnly: typeof changes[number][] } {
  const instances = new Map<string, number>();
  for (const v of read.values()) {
    const id = `${v.key.dsId}|${v.key.property}`;
    instances.set(id, (instances.get(id) ?? 0) + 1);
  }
  const groups = new Map<string, typeof changes[number][]>();
  for (const c of changes) {
    const id = `${c.key.dsId}|${c.key.property}`;
    (groups.get(id) ?? groups.set(id, []).get(id)!).push(c);
  }
  const componentLevel: typeof changes[number][] = [];
  const screenOnly: typeof changes[number][] = [];
  for (const [id, list] of groups) {
    const sameAfter = new Set(list.map((c) => c.after)).size === 1;
    if (sameAfter && list.length === (instances.get(id) ?? 0)) componentLevel.push(...list);
    else screenOnly.push(...list);
  }
  return { componentLevel, screenOnly };
}

/** The same key changed on both sides to different values. */
export function findConflicts(remote: readonly ChangeEntry[], local: readonly ChangeEntry[]): Conflict[] {
  const localByKey = new Map(local.map((e) => [keyString(e.key), e]));
  const out: Conflict[] = [];
  for (const r of remote) {
    const l = localByKey.get(keyString(r.key));
    if (l !== undefined && l.after !== r.after) out.push({ key: r.key, remote: r.after, local: l.after });
  }
  return out;
}

/** Every change a read reports, whatever bucket it landed in. */
export function allRemote(c: { remote: readonly ChangeEntry[]; screenOnly: readonly ChangeEntry[]; unknown: readonly ChangeEntry[] }): ChangeEntry[] {
  return [...c.remote, ...c.screenOnly, ...c.unknown];
}

/**
 * The second read against the first: `newRemote` = keys of the second read absent from the first
 * or with a different `after`; `conflicts` = those of them whose key was already applied or
 * changed locally, plus the second read's own conflicts whose remote value is new since the
 * first read (an edit applied in an earlier round makes the local side differ from a later
 * remote edit, so parse files that key under conflicts, not remote); `unchanged` = the second
 * read's entries equal to the first's.
 */
export function rebaseChanges(
  first: { remote: readonly ChangeEntry[]; screenOnly: readonly ChangeEntry[]; unknown: readonly ChangeEntry[]; local: readonly ChangeEntry[]; conflicts: readonly Conflict[] },
  second: { remote: readonly ChangeEntry[]; screenOnly: readonly ChangeEntry[]; unknown: readonly ChangeEntry[]; conflicts: readonly Conflict[] },
  applied: readonly { key: ChangeKey; outcome: "applied" | "skipped" }[],
): { newRemote: ChangeEntry[]; conflicts: Conflict[]; unchanged: ChangeEntry[] } {
  const firstByKey = new Map(allRemote(first).map((e) => [keyString(e.key), e]));
  const firstRemoteValue = new Map<string, string | null>([...first.conflicts.map((c) => [keyString(c.key), c.remote] as const), ...allRemote(first).map((e) => [keyString(e.key), e.after] as const)]);
  const touched = new Map<string, string | null>();
  for (const e of first.local) touched.set(keyString(e.key), e.after);
  for (const a of applied) if (a.outcome === "applied") touched.set(keyString(a.key), firstByKey.get(keyString(a.key))?.after ?? null);
  const newRemote: ChangeEntry[] = [];
  const conflicts: Conflict[] = [];
  const unchanged: ChangeEntry[] = [];
  for (const e of allRemote(second)) {
    const k = keyString(e.key);
    const prior = firstByKey.get(k);
    if (prior !== undefined && prior.after === e.after) {
      unchanged.push(e);
      continue;
    }
    if (touched.has(k) && touched.get(k) !== e.after) conflicts.push({ key: e.key, remote: e.after, local: touched.get(k) ?? null });
    else newRemote.push(e);
  }
  const seen = new Set(conflicts.map((c) => keyString(c.key)));
  for (const c of second.conflicts) {
    const k = keyString(c.key);
    if (seen.has(k) || (firstRemoteValue.has(k) && firstRemoteValue.get(k) === c.remote)) continue;
    seen.add(k);
    conflicts.push(c);
  }
  return { newRemote, conflicts, unchanged };
}
