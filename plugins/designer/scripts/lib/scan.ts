/**
 * scan.ts — the static layer of `verify.ts`: what app and library source says, read through the
 * TypeScript AST, judged by the rules `rules.ts` owns.
 *
 * Every class, colour literal and limit comes from `rules.ts`; this file only finds the sites the
 * rules apply to. The sites:
 *   - class sites: each JSX element's `className`, with the classes of any `cva()` definition it
 *     calls expanded, each class located at its own line;
 *   - string literals of app code (V1 colour literals in any string, e.g. an SVG `stroke`);
 *   - `style` attributes (S1), class strings passed to library components (S2), raw elements with
 *     classes beyond layout and typography (S3), and React state that drives a visual state (S4);
 *   - the theme file (T1), and its colour tokens resolved to values (rendered V1).
 *
 * The two clearances a verifier may ask for are re-checked here, from source: `layout-only` (S3)
 * and `non-visual-state` (S4, an AST data flow from the state variable to any render sink).
 *
 * Supported styling system: `tailwind-v4` (D16). `stylingSystem()` is the extension point; a new
 * system is one more case in each `switch` over `StylingSystem`.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, resolve, sep } from "node:path";

import type * as TS from "typescript";

import type { TypescriptModule } from "./deps.ts";
import type { Property } from "./measure-contract.ts";
import {
  CLASS_RESTRICTIONS,
  COLOUR_LITERAL_PATTERNS,
  FONT_FAMILIES,
  LAYOUT_CLASS_PATTERNS,
  RULES,
  S1_ALLOWED_STYLE_KEY,
  S4_STATE_HANDLERS,
  S4_STATE_NAME_PATTERN,
  TEXT_STEPS,
  TYPOGRAPHY_CLASS_PATTERNS,
  splitClass,
  themeColourNames,
  themeColourRestrictions,
  type Layer,
  type RuleId,
} from "./rules.ts";
import type { DesignerConfig } from "./schema.ts";

export type Ts = TypescriptModule;

// ---------------------------------------------------------------------------
// Styling system
// ---------------------------------------------------------------------------

export const STYLING_SYSTEMS = ["tailwind-v4"] as const;
export type StylingSystem = (typeof STYLING_SYSTEMS)[number];

function assertNever(value: never): never {
  throw new Error(`unhandled case ${String(value)}`);
}

/** The styling system a project uses; only Tailwind v4 with `cva`-style variants is supported. */
export function stylingSystem(themeCss: string): StylingSystem | null {
  return /@import\s+["']tailwindcss["']/.test(themeCss) || /@theme\b/.test(themeCss) ? "tailwind-v4" : null;
}

/**
 * The computed property a class sets on its own element, for the typography properties the
 * rendered counts need to tell "set here" from "inherited" (Tailwind v4 utility grammar).
 */
export function classSetsProperty(system: StylingSystem, cls: string): Property[] {
  switch (system) {
    case "tailwind-v4": {
      const { utility } = splitClass(cls);
      if (/^text-(?:xs|sm|base|lg|xl|[2-9]xl|\[(?:\d|var\().*\])$/.test(utility)) return ["font-size", "line-height"];
      if (/^font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\[\d+\])$/.test(utility)) return ["font-weight"];
      if (/^font-(?:sans|serif|mono|\[.+\])$/.test(utility)) return ["font-family"];
      if (/^leading-/.test(utility)) return ["line-height"];
      if (/^tracking-/.test(utility)) return ["letter-spacing"];
      if (/^text-[a-z]+(?:-[a-z0-9]+)*(?:\/[\w.]+)?$/.test(utility) && !/^text-(?:left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip)$/.test(utility)) return ["color"];
      return [];
    }
    default:
      return assertNever(system);
  }
}

// ---------------------------------------------------------------------------
// Project context
// ---------------------------------------------------------------------------

export interface PathAlias {
  /** `@/` for `"@/*"`. */
  prefix: string;
  /** Project-relative target directories, `src/`. */
  targets: string[];
}

export interface ProjectContext {
  dir: string;
  config: DesignerConfig;
  system: StylingSystem;
  themeFile: string;
  themeCss: string;
  themeColours: string[];
  aliases: PathAlias[];
}

/**
 * The project's tsconfig path aliases (`compilerOptions.paths`), resolved by the compiler: the
 * root `tsconfig.json` with its `extends` chain, then each config it lists in `references`
 * (shadcn's Vite layout keeps `paths` in `tsconfig.app.json`). Only the options are parsed; the
 * host lists no files, so a large project costs nothing extra.
 */
export function readAliases(ts: Ts, dir: string): PathAlias[] {
  const out = new Map<string, PathAlias>();
  const seen = new Set<string>();
  const host = { ...ts.sys, readDirectory: () => [], onUnRecoverableConfigFileDiagnostic: () => {} };
  const visit = (configPath: string, depth: number): void => {
    if (depth > 4 || seen.has(configPath) || !existsSync(configPath)) return;
    seen.add(configPath);
    const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, host);
    if (parsed === undefined) return;
    const options = parsed.options as TS.CompilerOptions & { pathsBasePath?: string };
    const base = options.baseUrl ?? options.pathsBasePath ?? dirname(configPath);
    for (const [pattern, targets] of Object.entries(options.paths ?? {})) {
      if (!pattern.endsWith("*")) continue;
      const prefix = pattern.slice(0, -1);
      // A target keeps its trailing slash (`./src/*` → `src/`): callers append the rest of the specifier to it.
      const rel = targets
        .filter((t) => t.endsWith("*"))
        .map((t) => {
          const stem = t.slice(0, -1);
          const r = toPosix(relative(dir, join(base, stem)));
          return stem.endsWith("/") && r !== "" ? `${r}/` : r;
        });
      const prior = out.get(prefix);
      out.set(prefix, { prefix, targets: [...new Set([...(prior?.targets ?? []), ...rel])] });
    }
    for (const ref of parsed.projectReferences ?? []) visit(ts.resolveProjectReferencePath(ref), depth + 1);
  };
  visit(join(dir, "tsconfig.json"), 0);
  return [...out.values()];
}

export function toPosix(p: string): string {
  return p.split(sep).join("/");
}

const SOURCE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js"];

/** A module specifier, from a project file, as a project-relative source file; null when outside or unresolved. */
export function resolveImport(ctx: Pick<ProjectContext, "dir" | "aliases">, fromFile: string, spec: string): string | null {
  const candidates: string[] = [];
  if (spec.startsWith(".")) candidates.push(toPosix(normalize(join(dirname(fromFile), spec))));
  for (const a of ctx.aliases) if (spec.startsWith(a.prefix)) for (const t of a.targets) candidates.push(toPosix(normalize(join(t, spec.slice(a.prefix.length)))));
  for (const c of candidates) {
    if (c.startsWith("..")) continue;
    const tries = /\.[jt]sx?$/.test(c) ? [c] : [...SOURCE_EXTENSIONS.map((e) => `${c}${e}`), ...SOURCE_EXTENSIONS.map((e) => `${c}/index${e}`)];
    for (const rel of tries) {
      const abs = join(ctx.dir, rel);
      if (existsSync(abs) && statSync(abs).isFile()) return rel;
    }
  }
  return null;
}

export function matchesAny(globs: readonly string[], rel: string): boolean {
  return globs.some((g) => new Bun.Glob(g).match(rel));
}

export function isStoriesFile(rel: string): boolean {
  return /\.stories\.[jt]sx?$/.test(rel);
}

/** Project files matching `globs`, project-relative, sorted; never under node_modules or build output. */
export function listFiles(dir: string, globs: readonly string[]): string[] {
  const out = new Set<string>();
  for (const g of globs) {
    for (const f of new Bun.Glob(g).scanSync({ cwd: dir, onlyFiles: true, dot: false })) {
      const rel = toPosix(f);
      if (/(^|\/)(node_modules|storybook-static|dist|\.designer)\//.test(rel)) continue;
      out.add(rel);
    }
  }
  return [...out].sort();
}

/** App code: the `app` globs minus `exempt`. */
export function appFiles(ctx: ProjectContext): string[] {
  return listFiles(ctx.dir, ctx.config.app.globs).filter((f) => !matchesAny(ctx.config.exempt, f) && /\.[jt]sx?$/.test(f));
}

/** Library component files: under `exempt`, not stories. */
export function libraryFiles(ctx: ProjectContext): string[] {
  return listFiles(ctx.dir, ctx.config.exempt).filter((f) => /\.[jt]sx$/.test(f) && !isStoriesFile(f));
}

export function projectContext(ts: Ts, dir: string, config: DesignerConfig): ProjectContext | { error: string } {
  const themeFile = config.theme;
  const themePath = join(dir, themeFile);
  if (!existsSync(themePath)) return { error: `the theme file ${themeFile} named by .claude/designer.json does not exist` };
  const themeCss = readFileSync(themePath, "utf8");
  const system = stylingSystem(themeCss);
  if (system === null) return { error: `${themeFile} is not a Tailwind v4 theme; designer supports React + Tailwind v4 + cva-style libraries` };
  return { dir, config, system, themeFile, themeCss, themeColours: themeColourNames(themeCss), aliases: readAliases(ts, dir) };
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

export interface ScanFinding {
  rule: RuleId;
  code: string | null;
  layer: Layer;
  /** `file:line`. */
  where: string;
  where2?: string;
  measured: string | number | null;
  limit: string | number | null;
  fix: string;
  needsJudgement: boolean;
}

export function scanFinding(rule: RuleId, layer: Layer, where: string, fields: Partial<Omit<ScanFinding, "rule" | "layer" | "where">>): ScanFinding {
  return {
    rule,
    code: fields.code ?? null,
    layer,
    where,
    ...(fields.where2 === undefined ? {} : { where2: fields.where2 }),
    measured: fields.measured ?? null,
    limit: fields.limit ?? RULES[rule].limit,
    fix: fields.fix ?? `${RULES[rule].title}: ${RULES[rule].limit}`,
    needsJudgement: fields.needsJudgement ?? RULES[rule].needsJudgement,
  };
}

function dedupe(findings: ScanFinding[]): ScanFinding[] {
  const seen = new Set<string>();
  return findings.filter((f) => {
    const key = `${f.rule}|${f.where}|${f.measured}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Parsing and class sites
// ---------------------------------------------------------------------------

export function parse(ts: Ts, rel: string, text: string): TS.SourceFile {
  const kind = rel.endsWith(".tsx") ? ts.ScriptKind.TSX : rel.endsWith(".jsx") ? ts.ScriptKind.JSX : rel.endsWith(".js") ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  return ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, kind);
}

export function lineOf(sf: TS.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

/** One class token, where it is written. */
export interface ClassToken {
  cls: string;
  line: number;
}

/** A string literal's class tokens, each at its own line. */
function tokensOf(ts: Ts, sf: TS.SourceFile, node: TS.StringLiteral | TS.NoSubstitutionTemplateLiteral | TS.TemplateHead | TS.TemplateMiddle | TS.TemplateTail): ClassToken[] {
  const start = node.getStart(sf) + 1;
  const out: ClassToken[] = [];
  const re = /\S+/g;
  for (let m = re.exec(node.text); m !== null; m = re.exec(node.text)) out.push({ cls: m[0], line: lineOf(sf, start + m.index) });
  void ts;
  return out;
}

/** A `cva(base, { variants, defaultVariants })` definition. */
export interface CvaDefinition {
  name: string;
  line: number;
  base: ClassToken[];
  /** variant key → value → { classes, line of the value }. */
  variants: Map<string, Map<string, { classes: ClassToken[]; line: number }>>;
  defaults: Map<string, string>;
}

function unwrap(ts: Ts, node: TS.Expression): TS.Expression {
  let n = node;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
  return n;
}

export function propName(ts: Ts, name: TS.PropertyName | TS.JsxAttributeName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isPrivateIdentifier(name)) return name.text;
  if (ts.isJsxNamespacedName(name)) return `${name.namespace.text}:${name.name.text}`;
  return null;
}

function calleeName(ts: Ts, call: TS.CallExpression): string | null {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return null;
}

/** Every `cva(...)` bound to a `const` in the file. */
export function cvaDefinitions(ts: Ts, sf: TS.SourceFile): Map<string, CvaDefinition> {
  const out = new Map<string, CvaDefinition>();
  const visit = (node: TS.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      const init = unwrap(ts, node.initializer);
      if (ts.isCallExpression(init) && calleeName(ts, init) === "cva") {
        const def: CvaDefinition = { name: node.name.text, line: lineOf(sf, node.getStart(sf)), base: [], variants: new Map(), defaults: new Map() };
        const [base, options] = init.arguments;
        if (base !== undefined) def.base = classTokensIn(ts, sf, base, new Map());
        if (options !== undefined && ts.isObjectLiteralExpression(unwrap(ts, options))) {
          for (const prop of (unwrap(ts, options) as TS.ObjectLiteralExpression).properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            const key = propName(ts, prop.name);
            const value = unwrap(ts, prop.initializer);
            if (!ts.isObjectLiteralExpression(value)) continue;
            if (key === "variants") {
              for (const v of value.properties) {
                if (!ts.isPropertyAssignment(v)) continue;
                const vKey = propName(ts, v.name);
                const vValues = unwrap(ts, v.initializer);
                if (vKey === null || !ts.isObjectLiteralExpression(vValues)) continue;
                const values = new Map<string, { classes: ClassToken[]; line: number }>();
                for (const opt of vValues.properties) {
                  if (!ts.isPropertyAssignment(opt)) continue;
                  const optKey = propName(ts, opt.name);
                  if (optKey === null) continue;
                  values.set(optKey, { classes: classTokensIn(ts, sf, opt.initializer, new Map()), line: lineOf(sf, opt.getStart(sf)) });
                }
                def.variants.set(vKey, values);
              }
            } else if (key === "defaultVariants") {
              for (const d of value.properties) {
                if (!ts.isPropertyAssignment(d)) continue;
                const dKey = propName(ts, d.name);
                const dVal = unwrap(ts, d.initializer);
                if (dKey !== null && (ts.isStringLiteral(dVal) || ts.isNoSubstitutionTemplateLiteral(dVal))) def.defaults.set(dKey, dVal.text);
              }
            }
          }
        }
        out.set(def.name, def);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/**
 * The class tokens an expression can produce: its string literals (both arms of a conditional,
 * every argument of `cn()`), plus every class of a `cva` definition it calls.
 */
export function classTokensIn(ts: Ts, sf: TS.SourceFile, expr: TS.Node, cvas: ReadonlyMap<string, CvaDefinition>): ClassToken[] {
  const out: ClassToken[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      out.push(...tokensOf(ts, sf, node));
      return;
    }
    if (ts.isCallExpression(node)) {
      const name = calleeName(ts, node);
      const def = name === null ? undefined : cvas.get(name);
      if (def !== undefined) {
        out.push(...def.base);
        for (const values of def.variants.values()) for (const v of values.values()) out.push(...v.classes);
      }
    }
    // Keys of an object passed to cn()/clsx() are classes too; property values are conditions.
    if (ts.isPropertyAssignment(node) && (ts.isStringLiteral(node.name) || ts.isNoSubstitutionTemplateLiteral(node.name))) {
      out.push(...tokensOf(ts, sf, node.name as TS.StringLiteral));
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(expr);
  return out;
}

/** Whether an expression's classes are all literal (no prop or variable passes classes through). */
function classesAllLiteral(ts: Ts, expr: TS.Node, cvas: ReadonlyMap<string, CvaDefinition>): boolean {
  let literal = true;
  const visit = (node: TS.Node): void => {
    if (!literal) return;
    if (ts.isIdentifier(node)) {
      literal = false;
      return;
    }
    if (ts.isCallExpression(node)) {
      const name = calleeName(ts, node);
      if (name !== null && (cvas.has(name) || name === "cn" || name === "clsx" || name === "cx")) {
        if (cvas.has(name)) return;
        node.arguments.forEach(visit);
        return;
      }
      literal = false;
      return;
    }
    if (ts.isConditionalExpression(node)) {
      visit(node.whenTrue);
      visit(node.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
      visit(node.right);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(expr);
  return literal;
}

/** One JSX element: its tag, where its opening tag starts, and the classes its `className` can render. */
export interface JsxSite {
  node: TS.JsxOpeningElement | TS.JsxSelfClosingElement;
  tag: string;
  /** Lower-case first letter: a DOM element written in this file. */
  intrinsic: boolean;
  line: number;
  classes: ClassToken[];
  /** The className expression, when there is one. */
  className: TS.Expression | null;
  classesLiteral: boolean;
  attributes: Map<string, TS.JsxAttribute>;
}

export function jsxSites(ts: Ts, sf: TS.SourceFile, cvas: ReadonlyMap<string, CvaDefinition> = cvaDefinitions(ts, sf)): JsxSite[] {
  const out: JsxSite[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      const attributes = new Map<string, TS.JsxAttribute>();
      for (const a of node.attributes.properties) {
        if (!ts.isJsxAttribute(a)) continue;
        const name = propName(ts, a.name);
        if (name !== null) attributes.set(name, a);
      }
      const classAttr = attributes.get("className");
      let className: TS.Expression | null = null;
      if (classAttr?.initializer !== undefined) {
        const init = classAttr.initializer;
        if (ts.isStringLiteral(init)) className = init;
        else if (ts.isJsxExpression(init) && init.expression !== undefined) className = init.expression;
      }
      out.push({
        node,
        tag,
        intrinsic: /^[a-z]/.test(tag) && !tag.includes("."),
        line: lineOf(sf, node.getStart(sf)),
        classes: className === null ? [] : classTokensIn(ts, sf, className, cvas),
        className,
        classesLiteral: className === null ? true : classesAllLiteral(ts, className, cvas),
        attributes,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Imported bindings: local name → project-relative file (null when the module is outside the project). */
export function importBindings(ts: Ts, ctx: Pick<ProjectContext, "dir" | "aliases">, rel: string, sf: TS.SourceFile): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.importClause === undefined) continue;
    const file = resolveImport(ctx, rel, st.moduleSpecifier.text);
    const clause = st.importClause;
    if (clause.name !== undefined) out.set(clause.name.text, file);
    const named = clause.namedBindings;
    if (named === undefined) continue;
    if (ts.isNamespaceImport(named)) out.set(named.name.text, file);
    else for (const el of named.elements) out.set(el.name.text, file);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Class rules
// ---------------------------------------------------------------------------

interface CompiledRestriction {
  rule: RuleId;
  re: RegExp;
  message: string;
}

export interface ClassJudge {
  /** The first restriction a class breaks, or null. */
  restriction(cls: string, inCharts: boolean): CompiledRestriction | null;
  isLayout(cls: string): boolean;
  isTypography(cls: string): boolean;
}

export function classJudge(themeColours: readonly string[]): ClassJudge {
  const fixed: CompiledRestriction[] = CLASS_RESTRICTIONS.map((r) => ({ rule: r.rule, re: new RegExp(r.pattern), message: r.message }));
  const v2 = themeColourRestrictions(themeColours);
  const nonRole = v2.nonRole === null ? null : { rule: v2.nonRole.rule, re: new RegExp(v2.nonRole.pattern), message: v2.nonRole.message };
  const chart = { rule: v2.chart.rule, re: new RegExp(v2.chart.pattern), message: v2.chart.message };
  const layout = LAYOUT_CLASS_PATTERNS.map((p) => new RegExp(p));
  const typography = TYPOGRAPHY_CLASS_PATTERNS.map((p) => new RegExp(p));
  return {
    restriction(cls, inCharts) {
      for (const r of fixed) if (r.re.test(cls)) return r;
      if (nonRole !== null && nonRole.re.test(cls)) return nonRole;
      if (!inCharts && chart.re.test(cls)) return chart;
      return null;
    },
    isLayout: (cls) => layout.some((re) => re.test(cls)),
    isTypography: (cls) => typography.some((re) => re.test(cls)),
  };
}

const COLOUR_LITERALS = COLOUR_LITERAL_PATTERNS.map((p) => ({ rule: p.rule, re: new RegExp(p.pattern, "g"), what: p.what }));

// ---------------------------------------------------------------------------
// S4: state that drives a visual state
// ---------------------------------------------------------------------------

export interface StateDeclaration {
  name: string;
  setter: string | null;
  line: number;
  /** The function whose body declares the state (the component). */
  scope: TS.Node;
  why: string;
}

function isFunctionLike(ts: Ts, node: TS.Node): node is TS.FunctionLikeDeclaration {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node);
}

/** `const [x, setX] = useState(...)` declarations whose state is a custom visual state. */
export function visualStateDeclarations(ts: Ts, sf: TS.SourceFile): StateDeclaration[] {
  const namePattern = new RegExp(S4_STATE_NAME_PATTERN);
  const handlers: ReadonlySet<string> = new Set(S4_STATE_HANDLERS);
  const decls: { name: string; setter: string | null; line: number; scope: TS.Node }[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name) && node.initializer !== undefined) {
      const init = unwrap(ts, node.initializer);
      if (ts.isCallExpression(init) && calleeName(ts, init) === "useState") {
        const [first, second] = node.name.elements;
        const name = first !== undefined && ts.isBindingElement(first) && ts.isIdentifier(first.name) ? first.name.text : null;
        const setter = second !== undefined && ts.isBindingElement(second) && ts.isIdentifier(second.name) ? second.name.text : null;
        let scope: TS.Node = node;
        while (scope.parent !== undefined && !isFunctionLike(ts, scope)) scope = scope.parent;
        if (name !== null) decls.push({ name, setter, line: lineOf(sf, node.getStart(sf)), scope });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const out: StateDeclaration[] = [];
  for (const d of decls) {
    const reasons: string[] = [];
    if (namePattern.test(d.name) || (d.setter !== null && namePattern.test(d.setter))) reasons.push(`named ${d.name}`);
    if (d.setter !== null) {
      const fromHandlers = new Set<string>();
      const find = (node: TS.Node): void => {
        if (ts.isJsxAttribute(node)) {
          const attr = propName(ts, node.name);
          if (attr !== null && handlers.has(attr) && node.initializer !== undefined) {
            const calls = (n: TS.Node): void => {
              if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === d.setter) fromHandlers.add(attr);
              ts.forEachChild(n, calls);
            };
            calls(node.initializer);
          }
        }
        ts.forEachChild(node, find);
      };
      find(d.scope);
      if (fromHandlers.size > 0) reasons.push(`set from ${[...fromHandlers].sort().join(", ")}`);
    }
    if (reasons.length > 0) out.push({ ...d, why: reasons.join("; ") });
  }
  return out;
}

/**
 * Whether a state variable reaches a render sink in its component: any attribute of a rendered
 * element or component (className, style, data-*, aria-*, any prop), rendered JSX children, the
 * component's returned expression, or a condition that selects rendered output (`?:`, `&&`, an
 * `if` that returns). Values derived from it (`const cls = x ? … : …`) are followed. A read inside
 * an event handler or effect callback is not a render sink.
 */
export function renderSink(ts: Ts, sf: TS.SourceFile, scope: TS.Node, name: string): { sink: boolean; detail: string } {
  const tainted = new Set<string>([name]);
  const queue = [name];
  const checked = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift() as string;
    if (checked.has(current)) continue;
    checked.add(current);
    let result: { sink: boolean; detail: string } | null = null;
    const visit = (node: TS.Node): void => {
      if (result !== null) return;
      if (ts.isIdentifier(node) && node.text === current && isReference(ts, node)) {
        const verdict = classifyReference(ts, sf, scope, node);
        if (verdict.kind === "sink") result = { sink: true, detail: `${current} ${verdict.detail} at line ${lineOf(sf, node.getStart(sf))}` };
        else if (verdict.kind === "derives") {
          for (const n of verdict.names) {
            if (!tainted.has(n)) {
              tainted.add(n);
              queue.push(n);
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(scope);
    if (result !== null) return result;
  }
  return { sink: false, detail: `${[...tainted].join(", ")} reach no render sink` };
}

function isReference(ts: Ts, id: TS.Identifier): boolean {
  const p = id.parent;
  if (ts.isBindingElement(p) && p.name === id) return false;
  if (ts.isVariableDeclaration(p) && p.name === id) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if (ts.isPropertyAssignment(p) && p.name === id) return false;
  if (ts.isParameter(p) && p.name === id) return false;
  if (ts.isJsxAttribute(p)) return false;
  return true;
}

type ReferenceKind = { kind: "sink"; detail: string } | { kind: "derives"; names: string[] } | { kind: "none" };

function classifyReference(ts: Ts, sf: TS.SourceFile, scope: TS.Node, id: TS.Identifier): ReferenceKind {
  let crossedFunction = false;
  let child: TS.Node = id;
  for (let node = id.parent; node !== undefined && node !== scope.parent; child = node, node = node.parent) {
    if (ts.isJsxAttribute(node)) {
      const attr = propName(ts, node.name) ?? "";
      if (!crossedFunction || attr === "className" || attr === "style") return { kind: "sink", detail: `reaches the ${attr} prop` };
      return { kind: "none" };
    }
    if (ts.isJsxExpression(node) && node.parent !== undefined && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      return { kind: "sink", detail: "selects rendered JSX children" };
    }
    if (ts.isJsxSpreadAttribute(node)) return { kind: "sink", detail: "is spread into rendered props" };
    if (node !== scope && isFunctionLike(ts, node)) {
      crossedFunction = true;
      continue;
    }
    if (crossedFunction) continue;
    if (ts.isReturnStatement(node)) return { kind: "sink", detail: "selects the returned output" };
    if (node === scope && ts.isArrowFunction(scope) && child === scope.body) return { kind: "sink", detail: "selects the returned output" };
    if (ts.isIfStatement(node) && child === node.expression) {
      let returns = false;
      const find = (n: TS.Node): void => {
        if (returns || (n !== node && isFunctionLike(ts, n))) return;
        if (ts.isReturnStatement(n)) returns = true;
        ts.forEachChild(n, find);
      };
      find(node.thenStatement);
      if (node.elseStatement !== undefined) find(node.elseStatement);
      if (returns) return { kind: "sink", detail: "selects an early return" };
      return { kind: "none" };
    }
    if (ts.isVariableDeclaration(node) && child === node.initializer) {
      const names: string[] = [];
      const collect = (n: TS.BindingName): void => {
        if (ts.isIdentifier(n)) names.push(n.text);
        else for (const el of n.elements) if (ts.isBindingElement(el)) collect(el.name);
      };
      collect(node.name);
      return { kind: "derives", names };
    }
  }
  void sf;
  return { kind: "none" };
}

// ---------------------------------------------------------------------------
// The scan of one app file
// ---------------------------------------------------------------------------

export interface FileScan {
  findings: ScanFinding[];
  /** line → the properties a JSX element on that line sets through its own classes. */
  setsByLine: Map<number, Set<Property>>;
}

export function scanAppFile(ts: Ts, ctx: ProjectContext, judge: ClassJudge, rel: string, text: string): FileScan {
  const sf = parse(ts, rel, text);
  const cvas = cvaDefinitions(ts, sf);
  const sites = jsxSites(ts, sf, cvas);
  const imports = importBindings(ts, ctx, rel, sf);
  const inCharts = matchesAny(ctx.config.charts, rel);
  const findings: ScanFinding[] = [];
  const setsByLine = new Map<number, Set<Property>>();
  const at = (line: number): string => `${rel}:${line}`;

  // Class rules (V1–V8, V10) over every class token of a className or a cva definition.
  const tokens: ClassToken[] = [...sites.flatMap((s) => s.classes)];
  for (const def of cvas.values()) {
    tokens.push(...def.base);
    for (const values of def.variants.values()) for (const v of values.values()) tokens.push(...v.classes);
  }
  for (const t of tokens) {
    const r = judge.restriction(t.cls, inCharts);
    if (r !== null) findings.push(scanFinding(r.rule, "static", at(t.line), { code: "class", measured: t.cls, fix: r.message.replace("$0", t.cls) }));
  }

  // V1: colour literals in any string of app code.
  const visitStrings = (node: TS.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const start = node.getStart(sf) + 1;
      for (const p of COLOUR_LITERALS) {
        p.re.lastIndex = 0;
        for (let m = p.re.exec(node.text); m !== null; m = p.re.exec(node.text)) {
          findings.push(scanFinding(p.rule, "static", at(lineOf(sf, start + m.index)), { code: "colour-literal", measured: m[0], fix: `replace the ${p.what} ${m[0]} with a theme colour token` }));
        }
      }
    }
    ts.forEachChild(node, visitStrings);
  };
  visitStrings(sf);

  const styleKey = new RegExp(S1_ALLOWED_STYLE_KEY);
  for (const site of sites) {
    // Properties this element sets itself, for rendered counts.
    for (const t of site.classes) {
      for (const p of classSetsProperty(ctx.system, t.cls)) {
        const set = setsByLine.get(site.line) ?? new Set<Property>();
        set.add(p);
        setsByLine.set(site.line, set);
      }
    }

    // S1: inline style other than CSS custom properties.
    const style = site.attributes.get("style");
    if (style !== undefined) {
      const init = style.initializer;
      const expr = init !== undefined && ts.isJsxExpression(init) && init.expression !== undefined ? unwrap(ts, init.expression) : null;
      let bad: string[] = [];
      if (expr === null || !ts.isObjectLiteralExpression(expr)) bad = ["a non-literal style object"];
      else
        for (const p of expr.properties) {
          const key = ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) ? propName(ts, p.name) : null;
          if (key === null || !styleKey.test(key)) bad.push(key ?? "a computed key");
        }
      if (bad.length > 0) findings.push(scanFinding("S1", "static", at(lineOf(sf, style.getStart(sf))), { measured: bad.join(", "), fix: "move the style into a library component variant or a theme token; inline style may set CSS custom properties only" }));
    }

    if (site.className === null) continue;
    const classes = site.classes.map((t) => t.cls);
    // S2: classes beyond layout on a library component's call site.
    const head = site.tag.split(".")[0] as string;
    const from = imports.get(head);
    const library = !site.intrinsic && from !== undefined && from !== null && matchesAny(ctx.config.exempt, from);
    if (library) {
      const appearance = classes.filter((c) => !judge.isLayout(c));
      if (appearance.length > 0) {
        findings.push(scanFinding("S2", "static", at(site.line), { measured: appearance.join(" "), fix: `<${site.tag}> takes layout classes only; make ${appearance.join(" ")} a variant of the component` }));
      }
      continue;
    }
    // S3: a raw element styled beyond layout and theme typography is a component outside the library.
    if (site.intrinsic) {
      const beyond = classes.filter((c) => !judge.isLayout(c) && !judge.isTypography(c));
      if (beyond.length > 0 || !site.classesLiteral) {
        findings.push(
          scanFinding("S3", "static", at(site.line), {
            measured: beyond.length > 0 ? beyond.join(" ") : "classes passed through a variable",
            fix: `<${site.tag}> carries appearance (${beyond.join(" ") || "dynamic classes"}); compose a library component, or clear with evidence layout-only if every class is layout`,
          }),
        );
      }
    }
  }

  // S4: React state that is a custom visual state.
  for (const d of visualStateDeclarations(ts, sf)) {
    findings.push(scanFinding("S4", "static", at(d.line), { measured: d.name, fix: `${d.name} (${d.why}) drives a visual state; use the library component's state or a pseudo-class variant, or clear with evidence non-visual-state` }));
  }

  return { findings: dedupe(findings), setsByLine };
}

// ---------------------------------------------------------------------------
// T1 and theme tokens
// ---------------------------------------------------------------------------

function cssLine(css: string, index: number): number {
  return css.slice(0, Math.max(0, index)).split("\n").length;
}

export function scanTheme(ctx: ProjectContext): ScanFinding[] {
  const css = ctx.themeCss;
  const findings: ScanFinding[] = [];
  const themeAt = (index: number): string => `${ctx.themeFile}:${cssLine(css, index)}`;
  const wantSteps: readonly string[] = TEXT_STEPS.map((s) => s.name);
  const steps = new Map<string, number>();
  for (const m of css.matchAll(/--text-([a-z0-9]+):/g)) if (m[1] !== undefined && !steps.has(m[1])) steps.set(m[1], m.index ?? 0);
  const families = new Map<string, number>();
  for (const m of css.matchAll(/--font-([a-z0-9]+):/g)) if (m[1] !== undefined && !families.has(m[1])) families.set(m[1], m.index ?? 0);
  const textReset = css.search(/--text-\*\s*:\s*initial/);
  const fontReset = css.search(/--font-\*\s*:\s*initial/);
  if (textReset < 0) findings.push(scanFinding("T1", "static", `${ctx.themeFile}:1`, { code: "text-not-reset", measured: "no --text-*: initial", fix: "reset the text scale (--text-*: initial) and declare the allowed steps; bun rules.ts --emit theme prints the cut" }));
  if (fontReset < 0) findings.push(scanFinding("T1", "static", `${ctx.themeFile}:1`, { code: "font-not-reset", measured: "no --font-*: initial", fix: "reset the families (--font-*: initial) and declare the allowed ones; bun rules.ts --emit theme prints the cut" }));
  for (const [name, index] of steps) if (!wantSteps.includes(name)) findings.push(scanFinding("T1", "static", themeAt(index), { code: "text-step", measured: name, fix: `remove --text-${name}; the theme cut allows ${wantSteps.join(", ")}` }));
  for (const name of wantSteps) if (!steps.has(name)) findings.push(scanFinding("T1", "static", `${ctx.themeFile}:1`, { code: "text-step-missing", measured: name, fix: `declare --text-${name}` }));
  const wantFamilies: readonly string[] = FONT_FAMILIES;
  for (const [name, index] of families) if (!wantFamilies.includes(name)) findings.push(scanFinding("T1", "static", themeAt(index), { code: "family", measured: name, fix: `remove --font-${name}; the theme cut allows ${wantFamilies.join(", ")}` }));
  return findings;
}

/**
 * The theme's colour tokens resolved to CSS colour values for the light scheme the capture
 * contract renders: each `--color-<name>` value, with `var(--x)` resolved from `:root`.
 */
export function themeTokenValues(themeCss: string): Map<string, string> {
  const root = new Map<string, string>();
  for (const block of themeCss.matchAll(/(^|[\s}]):root\s*\{([^}]*)\}/g)) {
    for (const m of (block[2] ?? "").matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) if (m[1] !== undefined && m[2] !== undefined) root.set(m[1], m[2].trim());
  }
  const resolveVar = (value: string, depth: number): string => {
    const m = /^var\(\s*--([\w-]+)\s*(?:,\s*(.+))?\)$/.exec(value.trim());
    if (m === null || depth > 8) return value.trim();
    const next = root.get(m[1] as string) ?? m[2];
    return next === undefined ? value.trim() : resolveVar(next, depth + 1);
  };
  const tokens = new Map<string, string>();
  for (const m of themeCss.matchAll(/--color-([a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const name = m[1];
    const value = m[2];
    if (name === undefined || value === undefined || name.endsWith("-") || value.trim() === "initial") continue;
    tokens.set(name, resolveVar(value, 0));
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// Clearance re-checks (verify.ts --annotate)
// ---------------------------------------------------------------------------

export interface Recheck {
  ok: boolean;
  detail: string;
}

function splitWhere(where: string): { file: string; line: number } | null {
  const m = /^(.*):(\d+)(?::\d+)?$/.exec(where);
  return m === null ? null : { file: m[1] as string, line: Number(m[2]) };
}

function readProjectFile(dir: string, file: string): string | null {
  const abs = resolve(dir, file);
  const rel = relative(resolve(dir), abs);
  if (rel.startsWith("..") || !existsSync(abs)) return null;
  return readFileSync(abs, "utf8");
}

/** S3 `layout-only`: every class on the raw element at `where` is in S2's layout allow-list. */
export function recheckLayoutOnly(ts: Ts, ctx: ProjectContext, where: string): Recheck {
  const loc = splitWhere(where);
  if (loc === null) return { ok: false, detail: `${where} is not a file:line location` };
  const text = readProjectFile(ctx.dir, loc.file);
  if (text === null) return { ok: false, detail: `${loc.file} cannot be read in the project` };
  const sf = parse(ts, loc.file, text);
  const judge = classJudge(ctx.themeColours);
  const sites = jsxSites(ts, sf).filter((s) => s.intrinsic && s.line === loc.line && s.className !== null);
  if (sites.length === 0) return { ok: false, detail: `no raw element with a className starts at ${where}` };
  for (const s of sites) {
    if (!s.classesLiteral) return { ok: false, detail: `<${s.tag}> at ${where} takes classes from a variable; they cannot be checked` };
    const beyond = s.classes.map((t) => t.cls).filter((c) => !judge.isLayout(c));
    if (beyond.length > 0) return { ok: false, detail: `<${s.tag}> at ${where} carries ${beyond.join(" ")}, which is not layout` };
  }
  return { ok: true, detail: `every class at ${where} is layout` };
}

/** S4 `non-visual-state`: the state declared at `where` reaches no render sink. */
export function recheckNonVisualState(ts: Ts, ctx: ProjectContext, where: string): Recheck {
  const loc = splitWhere(where);
  if (loc === null) return { ok: false, detail: `${where} is not a file:line location` };
  const text = readProjectFile(ctx.dir, loc.file);
  if (text === null) return { ok: false, detail: `${loc.file} cannot be read in the project` };
  const sf = parse(ts, loc.file, text);
  const decls = visualStateDeclarations(ts, sf).filter((d) => d.line === loc.line);
  if (decls.length === 0) return { ok: false, detail: `no visual state is declared at ${where}` };
  for (const d of decls) {
    const sink = renderSink(ts, sf, d.scope, d.name);
    if (sink.sink) return { ok: false, detail: sink.detail };
  }
  return { ok: true, detail: decls.map((d) => renderSink(ts, sf, d.scope, d.name).detail).join("; ") };
}
