/**
 * stories.ts — what each library component must have stories for (S5), which stories it has, and
 * its design identity (S6).
 *
 * Expected states of a library component, from its own source file (TypeScript AST):
 *   1. every `cva` variant value (`size=sm`);
 *   2. every boolean prop declared in the file, except composition switches
 *      (`NON_STATE_BOOLEAN_PROPS`); a prop whose name is a state selector names that state;
 *   3. every value of a string-literal-union prop declared in the file;
 *   4. every state selector in the file's classes, classified by `rules.ts` (`classifyVariant`,
 *      project `stateSelectors` second); an unknown selector is an `unmapped-state-selector`;
 *   5. `focus-visible` when the component's Default story renders a focusable element (decided by
 *      the caller, which has the rendered story), and `hover` through rule 4;
 *   6. `parameters.designer.states` in its stories file.
 *
 * A story covers a key through its literal args (meta args merged under story args): `true` covers
 * the arg's name and the state it selects; a string covers `name=value`. A variant or enum default
 * is covered by any story that leaves that arg unset. `parameters.pseudo` covers the pseudo-states
 * (`PSEUDO_STATE_STORIES`); `parameters.designer.covers` covers `state:<name>` entries.
 *
 * Branch coverage: `@storybook/addon-coverage` counters, unioned over a component's stories, mapped
 * through each file's `inputSourceMap` to source lines. The kinds `BRANCH_EXCLUSIONS` names are not
 * findings.
 */

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import type * as TS from "typescript";

import { storyIdFromName } from "./layout.ts";
import {
  BRANCH_EXCLUSIONS,
  COVERS_PREFIX,
  NON_STATE_BOOLEAN_PROPS,
  PSEUDO_STATE_STORIES,
  STATE_EVIDENCE,
  classifyVariant,
  isDsId,
  isStateName,
  splitClass,
  type StateName,
} from "./rules.ts";
import { cvaDefinitions, importBindings, jsxSites, lineOf, parse, propName, scanFinding, type ProjectContext, type ScanFinding, type Ts } from "./scan.ts";
import type { CaptureElement, LinksManifest } from "./schema.ts";

// ---------------------------------------------------------------------------
// Literal values
// ---------------------------------------------------------------------------

const NON_LITERAL: unique symbol = Symbol("non-literal");
type Literal = string | number | boolean | null | Literal[] | { [k: string]: Literal };

function unwrap(ts: Ts, node: TS.Expression): TS.Expression {
  let n = node;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n)) n = n.expression;
  return n;
}

/** A literal expression as JSON; anything computed is `NON_LITERAL`. Object members that are not literal are left out. */
function literal(ts: Ts, expr: TS.Expression): Literal | typeof NON_LITERAL {
  const e = unwrap(ts, expr);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
  if (ts.isNumericLiteral(e)) return Number(e.text);
  if (e.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (e.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (e.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(e.operand)) return -Number(e.operand.text);
  if (ts.isArrayLiteralExpression(e)) {
    const out: Literal[] = [];
    for (const el of e.elements) {
      const v = literal(ts, el);
      if (v === NON_LITERAL) return NON_LITERAL;
      out.push(v);
    }
    return out;
  }
  if (ts.isObjectLiteralExpression(e)) {
    const out: { [k: string]: Literal } = {};
    for (const p of e.properties) {
      if (!ts.isPropertyAssignment(p)) continue;
      const k = propName(ts, p.name);
      if (k === null) continue;
      const v = literal(ts, p.initializer);
      if (v !== NON_LITERAL) out[k] = v;
    }
    return out;
  }
  return NON_LITERAL;
}

function objectProp(ts: Ts, obj: TS.ObjectLiteralExpression, key: string): TS.Expression | null {
  for (const p of obj.properties) if (ts.isPropertyAssignment(p) && propName(ts, p.name) === key) return unwrap(ts, p.initializer);
  return null;
}

function asRecord(v: Literal | typeof NON_LITERAL | undefined): { [k: string]: Literal } {
  return v !== undefined && v !== NON_LITERAL && v !== null && typeof v === "object" && !Array.isArray(v) ? v : {};
}

function asStrings(v: Literal | undefined): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

// ---------------------------------------------------------------------------
// Stories files
// ---------------------------------------------------------------------------

export interface StoryDecl {
  exportName: string;
  id: string;
  line: number;
  /** Meta args merged under the story's own literal args. */
  args: Record<string, Literal>;
  pseudo: StateName[];
  covers: StateName[];
}

export interface StoriesFile {
  file: string;
  title: string | null;
  line: number;
  /** The library file the meta's `component` is imported from. */
  componentFile: string | null;
  dsId: string | null;
  states: string[];
  /** `parameters.designer.expect` entries, unvalidated, with the story they were declared on. */
  expect: { story: string | null; entry: Literal }[];
  stories: StoryDecl[];
}

/** One stories file (CSF3): its meta and every story export. */
export function parseStoriesFile(ts: Ts, ctx: Pick<ProjectContext, "dir" | "aliases">, rel: string, text: string): StoriesFile {
  const sf = parse(ts, rel, text);
  const imports = importBindings(ts, ctx, rel, sf);
  const consts = new Map<string, TS.VariableDeclaration>();
  for (const st of sf.statements) if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) consts.set(d.name.text, d);

  let metaObj: TS.ObjectLiteralExpression | null = null;
  let metaLine = 1;
  for (const st of sf.statements) {
    if (!ts.isExportAssignment(st) || st.isExportEquals === true) continue;
    let e = unwrap(ts, st.expression);
    if (ts.isIdentifier(e)) {
      const d = consts.get(e.text);
      if (d?.initializer !== undefined) {
        e = unwrap(ts, d.initializer);
        metaLine = lineOf(sf, d.getStart(sf));
      }
    } else metaLine = lineOf(sf, st.getStart(sf));
    if (ts.isObjectLiteralExpression(e)) metaObj = e;
  }

  const result: StoriesFile = { file: rel, title: null, line: metaLine, componentFile: null, dsId: null, states: [], expect: [], stories: [] };
  let metaArgs: Record<string, Literal> = {};
  if (metaObj !== null) {
    const title = objectProp(ts, metaObj, "title");
    if (title !== null && (ts.isStringLiteral(title) || ts.isNoSubstitutionTemplateLiteral(title))) result.title = title.text;
    const component = objectProp(ts, metaObj, "component");
    if (component !== null) {
      const head = (ts.isPropertyAccessExpression(component) ? component.expression : component).getText(sf);
      result.componentFile = imports.get(head) ?? null;
    }
    metaArgs = asRecord(objectProp(ts, metaObj, "args") === null ? undefined : literal(ts, objectProp(ts, metaObj, "args") as TS.Expression));
    const params = asRecord(objectProp(ts, metaObj, "parameters") === null ? undefined : literal(ts, objectProp(ts, metaObj, "parameters") as TS.Expression));
    const designer = asRecord(params.designer);
    if (typeof designer.id === "string") result.dsId = designer.id;
    result.states = asStrings(designer.states);
    if (Array.isArray(designer.expect)) for (const entry of designer.expect) result.expect.push({ story: null, entry });
  }
  if (result.componentFile === null) {
    const sibling = rel.replace(/\.stories(\.[jt]sx?)$/, "$1");
    for (const ext of [".tsx", ".ts", ".jsx", ".js"]) {
      const candidate = sibling.replace(/\.[jt]sx?$/, ext);
      if (existsSync(join(ctx.dir, candidate))) {
        result.componentFile = candidate;
        break;
      }
    }
  }

  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st) || !(st.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const d of st.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || d.initializer === undefined) continue;
      const init = unwrap(ts, d.initializer);
      const exportName = d.name.text;
      if (exportName.startsWith("__")) continue;
      if (!ts.isObjectLiteralExpression(init) && !ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) continue;
      const own = ts.isObjectLiteralExpression(init) ? init : null;
      const args = { ...metaArgs, ...asRecord(own === null || objectProp(ts, own, "args") === null ? undefined : literal(ts, objectProp(ts, own, "args") as TS.Expression)) };
      const params = asRecord(own === null || objectProp(ts, own, "parameters") === null ? undefined : literal(ts, objectProp(ts, own, "parameters") as TS.Expression));
      const pseudoParams = asRecord(params.pseudo);
      const pseudo = PSEUDO_STATE_STORIES.filter((p) => pseudoParams[p.parameter] === true).map((p) => p.state);
      const designer = asRecord(params.designer);
      const covers = asStrings(designer.covers)
        .filter((c) => c.startsWith(COVERS_PREFIX))
        .map((c) => c.slice(COVERS_PREFIX.length))
        .filter(isStateName);
      const id = storyIdFromName(`${result.title ?? basename(rel).replace(/\.stories\.[jt]sx?$/, "")}/${exportName}`);
      if (Array.isArray(designer.expect)) for (const entry of designer.expect) result.expect.push({ story: id, entry });
      result.stories.push({ exportName, id, line: lineOf(sf, d.getStart(sf)), args, pseudo, covers });
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Expected states of a library component
// ---------------------------------------------------------------------------

export type ExpectedKind = "variant" | "enum" | "boolean" | "state" | "declared";

export interface ExpectedState {
  key: string;
  kind: ExpectedKind;
  line: number;
  detail: string;
}

export interface ComponentFacts {
  file: string;
  expected: ExpectedState[];
  /** Variant or enum key → its default value (`cva` defaultVariants, or a destructured default). */
  defaults: Map<string, string>;
  unmapped: { variant: string; cls: string; line: number }[];
  /** Lines of JSX elements whose classes carry a state selector, by state. */
  stateLines: Map<StateName, Set<number>>;
  /** The file writes a focusable DOM element itself (used when no rendered Default story exists). */
  writesFocusable: boolean;
  /** Line of the first JSX element, the component's root. */
  firstJsxLine: number | null;
}

const FOCUSABLE_TAGS = new Set(["button", "a", "input", "select", "textarea"]);

export function componentFacts(ts: Ts, rel: string, text: string, projectSelectors: readonly { selector: string; state: StateName }[]): ComponentFacts {
  const sf = parse(ts, rel, text);
  const cvas = cvaDefinitions(ts, sf);
  const sites = jsxSites(ts, sf, cvas);
  const expected = new Map<string, ExpectedState>();
  const add = (key: string, kind: ExpectedKind, line: number, detail: string): void => {
    if (!expected.has(key)) expected.set(key, { key, kind, line, detail });
  };
  const defaults = new Map<string, string>();

  // 1. cva variant values.
  for (const def of cvas.values()) {
    for (const [k, values] of def.variants) for (const [v, info] of values) add(`${k}=${v}`, "variant", info.line, `${def.name} variant ${k}: ${v}`);
    for (const [k, v] of def.defaults) defaults.set(k, v);
  }

  // 2 and 3. Boolean and string-literal-union props declared in this file.
  const nonState: ReadonlySet<string> = new Set(NON_STATE_BOOLEAN_PROPS);
  const visitTypes = (node: TS.Node): void => {
    if (ts.isPropertySignature(node) && node.type !== undefined) {
      const name = propName(ts, node.name);
      if (name !== null && !nonState.has(name)) {
        const members = ts.isUnionTypeNode(node.type) ? node.type.types : [node.type];
        const relevant = members.filter((t) => t.kind !== ts.SyntaxKind.UndefinedKeyword && !(ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword));
        const line = lineOf(sf, node.getStart(sf));
        if (relevant.length > 0 && relevant.every((t) => t.kind === ts.SyntaxKind.BooleanKeyword || (ts.isLiteralTypeNode(t) && (t.literal.kind === ts.SyntaxKind.TrueKeyword || t.literal.kind === ts.SyntaxKind.FalseKeyword)))) {
          const state = classifyVariant(name, projectSelectors);
          add(state.kind === "state" ? state.state : name, "boolean", line, `boolean prop ${name}`);
        } else if (relevant.length > 0 && relevant.every((t) => ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal))) {
          for (const t of relevant) add(`${name}=${((t as TS.LiteralTypeNode).literal as TS.StringLiteral).text}`, "enum", line, `prop ${name}`);
        }
      }
    }
    if (ts.isParameter(node) && ts.isObjectBindingPattern(node.name)) {
      for (const el of node.name.elements) {
        if (el.initializer === undefined) continue;
        const key = el.propertyName !== undefined ? propName(ts, el.propertyName) : ts.isIdentifier(el.name) ? el.name.text : null;
        const v = unwrap(ts, el.initializer);
        if (key !== null && (ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v)) && !defaults.has(key)) defaults.set(key, v.text);
      }
    }
    ts.forEachChild(node, visitTypes);
  };
  visitTypes(sf);

  // 4. State selectors in the file's classes.
  const unmapped: ComponentFacts["unmapped"] = [];
  const stateLines = new Map<StateName, Set<number>>();
  const tokens = [...sites.flatMap((s) => s.classes)];
  for (const def of cvas.values()) {
    tokens.push(...def.base);
    for (const values of def.variants.values()) for (const v of values.values()) tokens.push(...v.classes);
  }
  const seenUnmapped = new Set<string>();
  for (const t of tokens) {
    for (const variant of splitClass(t.cls).variants) {
      const c = classifyVariant(variant, projectSelectors);
      if (c.kind === "state") add(c.state, "state", t.line, `${variant}: in ${t.cls}`);
      else if (c.kind === "unknown" && !seenUnmapped.has(`${variant}|${t.line}`)) {
        seenUnmapped.add(`${variant}|${t.line}`);
        unmapped.push({ variant, cls: t.cls, line: t.line });
      }
    }
  }
  for (const site of sites) {
    for (const t of site.classes) {
      for (const variant of splitClass(t.cls).variants) {
        const c = classifyVariant(variant, projectSelectors);
        if (c.kind !== "state") continue;
        const lines = stateLines.get(c.state) ?? new Set<number>();
        lines.add(site.line);
        stateLines.set(c.state, lines);
      }
    }
  }

  return {
    file: rel,
    expected: [...expected.values()],
    defaults,
    unmapped,
    stateLines,
    writesFocusable: sites.some((s) => s.intrinsic && FOCUSABLE_TAGS.has(s.tag)),
    firstJsxLine: sites[0]?.line ?? null,
  };
}

/** The keys one story covers for a component. */
export function coveredKeys(story: StoryDecl, facts: ComponentFacts, projectSelectors: readonly { selector: string; state: StateName }[]): Set<string> {
  const out = new Set<string>();
  for (const [k, v] of Object.entries(story.args)) {
    if (v === true) {
      out.add(k);
      const c = classifyVariant(k, projectSelectors);
      if (c.kind === "state") out.add(c.state);
    } else if (typeof v === "string") out.add(`${k}=${v}`);
  }
  for (const [k, d] of facts.defaults) if (!(k in story.args) || story.args[k] === undefined) out.add(`${k}=${d}`);
  for (const s of story.pseudo) out.add(s);
  for (const s of story.covers) out.add(s);
  return out;
}

function keyCovered(key: string, covered: ReadonlySet<string>): boolean {
  return key.split("+").every((part) => covered.has(part.startsWith(COVERS_PREFIX) ? part.slice(COVERS_PREFIX.length) : part));
}

// ---------------------------------------------------------------------------
// S5 (static) and S6
// ---------------------------------------------------------------------------

export interface LibraryComponent {
  file: string;
  facts: ComponentFacts;
  stories: StoriesFile | null;
}

/** Pair each library file with the stories file whose meta component (or sibling name) is it. */
export function libraryComponents(files: readonly string[], facts: ReadonlyMap<string, ComponentFacts>, storiesFiles: readonly StoriesFile[]): LibraryComponent[] {
  return files.map((file) => ({
    file,
    facts: facts.get(file) as ComponentFacts,
    stories: storiesFiles.find((s) => s.componentFile === file) ?? storiesFiles.find((s) => s.file.replace(/\.stories(\.[jt]sx?)$/, "$1") === file) ?? null,
  }));
}

/**
 * S5 missing states and unmapped selectors, from source; S6 identity. `focusable` says, per
 * library file, whether its Default story renders a focusable element (null: decide from the
 * file's own JSX, as `--static-only` must).
 */
export function storyFindings(
  components: readonly LibraryComponent[],
  links: LinksManifest | null,
  projectSelectors: readonly { selector: string; state: StateName }[],
  focusable: ReadonlyMap<string, boolean> | null,
): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const known = new Set((links?.components ?? []).map((c) => c.id));
  const retired = new Set((links?.retired ?? []).map((r) => r.id));
  for (const comp of components) {
    const { facts, stories } = comp;
    const componentWhere = `${comp.file}:${facts.firstJsxLine ?? 1}`;
    const storiesWhere = stories === null ? undefined : `${stories.file}:${stories.line}`;

    const expected = [...facts.expected];
    const isFocusable = focusable?.get(comp.file) ?? facts.writesFocusable;
    if (isFocusable && !expected.some((e) => e.key === "focus-visible")) {
      expected.push({ key: "focus-visible", kind: "state", line: facts.firstJsxLine ?? 1, detail: "the Default story renders a focusable element" });
    }
    for (const s of stories?.states ?? []) expected.push({ key: s, kind: "declared", line: stories?.line ?? 1, detail: "parameters.designer.states" });

    const covered = new Set<string>();
    for (const story of stories?.stories ?? []) for (const k of coveredKeys(story, facts, projectSelectors)) covered.add(k);
    for (const e of expected) {
      if (keyCovered(e.key, covered)) continue;
      const where = e.kind === "declared" ? (storiesWhere as string) : `${comp.file}:${e.line}`;
      const pseudo = PSEUDO_STATE_STORIES.find((p) => p.state === e.key);
      findings.push(
        scanFinding("S5", "story", where, {
          code: "missing-state",
          ...(storiesWhere === undefined || e.kind === "declared" ? {} : { where2: storiesWhere }),
          measured: e.key,
          limit: "a story covering it",
          fix:
            pseudo !== undefined
              ? `add a ${pseudo.story} story with parameters.pseudo.${pseudo.parameter}: true (${e.detail})`
              : `add a story whose args reach ${e.key}, or parameters.designer.covers ["${COVERS_PREFIX}${e.key}"] for a play-driven state (${e.detail})`,
        }),
      );
    }
    for (const u of facts.unmapped) {
      findings.push(
        scanFinding("S5", "story", `${comp.file}:${u.line}`, {
          code: "unmapped-state-selector",
          measured: u.variant,
          limit: "a known state or structural selector",
          fix: `${u.variant}: in ${u.cls} is neither a state nor a structural selector; map it in .claude/designer.json stateSelectors, then give the state a story`,
        }),
      );
    }

    // S6: a design id in the stories meta, known to the links manifest and not retired.
    if (stories === null) {
      findings.push(scanFinding("S6", "link", componentWhere, { code: "no-stories", measured: "no stories file", fix: `add ${comp.file.replace(/\.([jt]sx?)$/, ".stories.$1")} with parameters.designer.id` }));
      continue;
    }
    const where = `${stories.file}:${stories.line}`;
    if (stories.dsId === null) findings.push(scanFinding("S6", "link", where, { code: "no-id", measured: "no parameters.designer.id", fix: "add parameters.designer.id (assign one with design-link.ts assign)" }));
    else if (!isDsId(stories.dsId)) findings.push(scanFinding("S6", "link", where, { code: "bad-id", measured: stories.dsId, fix: "a design id is ds: plus kebab case" }));
    else if (retired.has(stories.dsId)) findings.push(scanFinding("S6", "link", where, { code: "retired-id", measured: stories.dsId, fix: `${stories.dsId} is retired; assign a new id` }));
    else if (!known.has(stories.dsId)) findings.push(scanFinding("S6", "link", where, { code: "unknown-id", measured: stories.dsId, fix: `${stories.dsId} is not in the links manifest; assign it with design-link.ts assign` }));
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Rendered state evidence
// ---------------------------------------------------------------------------

type EvidenceTest = { attr: string; value: string | null };

/** `STATE_EVIDENCE[state]` as attribute tests over a captured element's recorded state attributes; null for a pseudo-state. */
export function evidenceTests(state: StateName): EvidenceTest[] | null {
  const tests: EvidenceTest[] = [];
  for (const part of STATE_EVIDENCE[state].split(",").map((p) => p.trim())) {
    const attr = /^\[([\w-]+)(?:=([^\]]+))?\]$/.exec(part);
    if (attr !== null) {
      tests.push({ attr: attr[1] as string, value: attr[2] ?? null });
      continue;
    }
    const pseudo = /^:([\w-]+)$/.exec(part);
    if (pseudo !== null) {
      tests.push({ attr: pseudo[1] as string, value: null });
      continue;
    }
    return null;
  }
  return tests;
}

export function evidenceMatches(tests: readonly EvidenceTest[], el: CaptureElement): boolean {
  return tests.some((t) => {
    const v = el.state[t.attr];
    return v !== undefined && (t.value === null || v === t.value);
  });
}

// ---------------------------------------------------------------------------
// Branch coverage
// ---------------------------------------------------------------------------

export interface Loc {
  start: { line: number; column: number };
  end: { line: number | null; column: number | null };
}

export interface RawFileCoverage {
  path: string;
  branchMap: Record<string, { type: string; loc: Loc; locations: Loc[] }>;
  b: Record<string, number[]>;
  inputSourceMap: { sources: string[]; mappings: string } | null;
}

export interface UnionCoverage {
  file: string;
  branchMap: RawFileCoverage["branchMap"];
  b: Record<string, number[]>;
  inputSourceMap: RawFileCoverage["inputSourceMap"];
  stories: Set<string>;
}

/** Fold one story's counters for project files into the union, keyed by project-relative file. */
export function unionCoverage(into: Map<string, UnionCoverage>, raw: readonly RawFileCoverage[], files: readonly string[], story: string): void {
  for (const cov of raw) {
    const p = cov.path.split("\\").join("/").replace(/[?#].*$/, "");
    const file = files.find((f) => p === f || p.endsWith(`/${f}`));
    if (file === undefined) continue;
    const u = into.get(file) ?? { file, branchMap: cov.branchMap, b: {}, inputSourceMap: cov.inputSourceMap, stories: new Set<string>() };
    for (const [id, counts] of Object.entries(cov.b)) {
      const sum = u.b[id] ?? counts.map(() => 0);
      counts.forEach((n, i) => {
        sum[i] = (sum[i] ?? 0) + n;
      });
      u.b[id] = sum;
    }
    u.stories.add(story);
    into.set(file, u);
  }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function vlq(segment: string): number[] {
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (const ch of segment) {
    const digit = B64.indexOf(ch);
    if (digit < 0) return [];
    value += (digit & 31) << shift;
    if ((digit & 32) !== 0) {
      shift += 5;
      continue;
    }
    out.push(value & 1 ? -(value >>> 1) : value >>> 1);
    value = 0;
    shift = 0;
  }
  return out;
}

/** Source map v3 `mappings` as, per generated line, segments `[genCol, source, origLine, origCol]` (0-based). */
export function decodeMappings(mappings: string): number[][][] {
  const lines: number[][][] = [];
  let source = 0;
  let origLine = 0;
  let origCol = 0;
  for (const line of mappings.split(";")) {
    let genCol = 0;
    const segs: number[][] = [];
    for (const seg of line.split(",")) {
      if (seg === "") continue;
      const v = vlq(seg);
      if (v.length === 0) continue;
      genCol += v[0] as number;
      if (v.length >= 4) {
        source += v[1] as number;
        origLine += v[2] as number;
        origCol += v[3] as number;
        segs.push([genCol, source, origLine, origCol]);
      }
    }
    lines.push(segs);
  }
  return lines;
}

/** A generated position (1-based line, 0-based column) in the original source, or null. */
function originalPosition(decoded: number[][][], sources: readonly string[], file: string, line: number, column: number): { line: number; column: number } | null {
  const segs = decoded[line - 1];
  if (segs === undefined || segs.length === 0) return null;
  let best: number[] | null = null;
  for (const s of segs) if ((s[0] as number) <= column) best = s;
  best ??= segs[0] as number[];
  const src = sources[best[1] as number];
  if (src === undefined || !(src === file || src.endsWith(`/${file}`) || basename(src) === basename(file))) return null;
  return { line: (best[2] as number) + 1, column: best[3] as number };
}

export interface UncoveredBranch {
  line: number;
  text: string;
  type: string;
}

/**
 * Branch arms no story executed, at their source lines. Excluded by kind (`BRANCH_EXCLUSIONS`):
 * default-parameter branches, the `asChild` switch, and generated code (no source position, or
 * one past the end of the file).
 */
export function uncoveredBranches(u: UnionCoverage, source: string): { uncovered: UncoveredBranch[]; excluded: Record<string, number> } {
  const lines = source.split("\n");
  const excluded: Record<string, number> = Object.fromEntries(BRANCH_EXCLUSIONS.map((k) => [k.kind, 0]));
  const decoded = u.inputSourceMap === null ? null : decodeMappings(u.inputSourceMap.mappings);
  const map = (pos: { line: number; column: number }): { line: number; column: number } | null => {
    if (decoded === null || u.inputSourceMap === null) return pos;
    return originalPosition(decoded, u.inputSourceMap.sources, u.file, pos.line, pos.column);
  };
  const uncovered: UncoveredBranch[] = [];
  const seen = new Set<string>();
  for (const [id, entry] of Object.entries(u.branchMap)) {
    const counts = u.b[id] ?? [];
    counts.forEach((n, i) => {
      if (n > 0) return;
      if (entry.type === "default-arg") {
        excluded["default-arg"] = (excluded["default-arg"] ?? 0) + 1;
        return;
      }
      const at = map((entry.locations[i] ?? entry.loc).start);
      const whole = map(entry.loc.start);
      if (at === null || at.line > lines.length || whole === null) {
        excluded["generated-code"] = (excluded["generated-code"] ?? 0) + 1;
        return;
      }
      if (entry.type === "cond-expr" && /^asChild\s*\?/.test((lines[whole.line - 1] ?? "").slice(whole.column))) {
        excluded["as-child-switch"] = (excluded["as-child-switch"] ?? 0) + 1;
        return;
      }
      const text = (lines[at.line - 1] ?? "").trim().slice(0, 120);
      const key = `${at.line}|${text}`;
      if (seen.has(key)) return;
      seen.add(key);
      uncovered.push({ line: at.line, text, type: entry.type });
    });
  }
  return { uncovered: uncovered.sort((a, b) => a.line - b.line), excluded };
}

/** A library file's text, read from the project. */
export function readSource(dir: string, file: string): string | null {
  const abs = join(dir, file);
  return existsSync(abs) ? readFileSync(abs, "utf8") : null;
}

export { dirname };
