#!/usr/bin/env bun
/**
 * verify.ts — measures a project's library and screens against the rule table and writes
 * `verify.json`, the one verifier document (`designer.verify/1`).
 *
 * Layers, each finding naming the one it came from:
 *   static      app code through the TypeScript AST (`lib/scan.ts`): V1–V8, V10 classes, V1 colour
 *               literals in any string, S1–S4; the theme file (T1)
 *   story       story coverage of every library component (`lib/stories.ts`): S5 missing states and
 *               unmapped state selectors
 *   link        design ids in the stories (S6)
 *   provenance  `components.json` registries and new library files (S7)
 *   rendered    every story in scope captured from the running Storybook with `capture.ts` (one
 *               browser per run, one CDP snapshot per story): V1 rendered colours, per-screen
 *               counts for V3, V4, V7, V8, V10 over app-owned elements, V6 spacing, S5 state
 *               evidence, pseudo-states and branch coverage, S6 root data-slot
 *   layout      `lib/layout.ts` over the same captures: G1 expectations, G2, G3, G4
 *   a11y        axe colour contrast per story (V9)
 *
 * Exit codes report the measurement, never the verdict. The verdict exists only after a verifier
 * annotates the document; until then it is FAIL.
 *
 * Usage:
 *   bun scripts/verify.ts --project DIR --storybook URL --run RUN_DIR --iteration N
 *       [--output FILE] [--changed all|<file,file…>] [--viewports WxH,…]
 *     Measure and write `verify.json` (default RUN_DIR/verify.json), `annotated: false`.
 *     `--viewports` captures every screen story again at each size for the rendered rules.
 *     Exit 0 measured (findings may be open); 2 could not measure (the document is still
 *     written, with `measured: false`); 1 bad arguments.
 *   bun scripts/verify.ts --annotate DECISIONS [--output FILE] [--project DIR]
 *     Apply a verifier's decisions (`designer.verify-decisions/1`) to `verify.json` (default
 *     beside DECISIONS) in place. Exit 0 applied; 1 refused, every refusal listed, the document
 *     unchanged; 2 unreadable input.
 *   bun scripts/verify.ts --check-current FILE --iteration N [--run RUN_DIR]
 *     Exit 0 when FILE is this iteration's annotated document, measured under the current rules
 *     for this run (default run: FILE's directory); else 1 with the reason.
 *   bun scripts/verify.ts --static-only --project DIR [--changed …] [--run RUN_DIR]
 *     Static, story, link and provenance layers only, to stdout. Never writes `verify.json`.
 *   bun scripts/verify.ts --help
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { Browser, Page } from "playwright-core";
import type * as TS from "typescript";

import { CaptureFailure, capture } from "./capture.ts";
import { launchTrustedLocalBrowser } from "./lib/browser.ts";
import { renewLease } from "./lib/lease.ts";
import { cssColourToLab, ciede2000, tryParseCssColour, xyzToLab, type Lab } from "./lib/ciede2000.ts";
import { PLUGIN_ROOT, loadTypescript } from "./lib/deps.ts";
import {
  consistencyFindings,
  lintExpectations,
  numeric,
  overflowFindings,
  siblingSpacingFindings,
  spacingFindings,
  type LayoutFinding,
  type NamedCapture,
} from "./lib/layout.ts";
import { CAPTURE, INHERITED_PROPERTIES, INITIAL_VALUES, LAYOUT, type NonInheritedProperty, type Property } from "./lib/measure-contract.ts";
import { sourceFile } from "./lib/ownership.ts";
import {
  FONT_FAMILIES,
  FONT_WEIGHTS,
  MAX_FONT_SIZES_PER_SCREEN,
  MAX_FONT_WEIGHTS_PER_SCREEN,
  MAX_RADII_PER_SCREEN,
  MAX_SHADOWS_PER_SCREEN,
  PSEUDO_STATE_STORIES,
  RULES,
  RULE_IDS,
  LAYERS,
  SPACING_PX,
  TEXT_STEPS,
  TOKEN_MATCH_DELTA_E,
  rulesSha,
  type RuleId,
  type StateName,
} from "./lib/rules.ts";
import {
  appFiles,
  classJudge,
  importBindings,
  isStoriesFile,
  libraryFiles,
  listFiles,
  matchesAny,
  parse,
  projectContext,
  recheckLayoutOnly,
  recheckNonVisualState,
  scanAppFile,
  scanFinding,
  scanTheme,
  themeTokenValues,
  type ProjectContext,
  type ScanFinding,
  type Ts,
} from "./lib/scan.ts";
import { filesChangedSince, projectSnapshot, readSeal, snapshotDiff, staleReasons, writeSeal } from "./lib/verify-current.ts";
import {
  SchemaError,
  expectEntry,
  expectedVerdict,
  fingerprintLines,
  readDocument,
  serialiseDocument,
  validate,
  type CaptureElement,
  type ExpectEntry,
  type ExpectFile,
  type Finding,
  type LinksManifest,
  type StoryCounts,
  type VerifyDocument,
} from "./lib/schema.ts";
import {
  componentFacts,
  coveredKeys,
  evidenceMatches,
  evidenceTests,
  libraryComponents,
  parseStoriesFile,
  storyFindings,
  unionCoverage,
  uncoveredBranches,
  type ComponentFacts,
  type LibraryComponent,
  type RawFileCoverage,
  type StoriesFile,
  type UnionCoverage,
} from "./lib/stories.ts";

const HELP = `verify.ts — measure a project against the designer rule table

Usage:
  bun scripts/verify.ts --project DIR --storybook URL --run RUN_DIR --iteration N [--output FILE] [--changed all|a.tsx,b.tsx]
      [--viewports WxH,…]
  bun scripts/verify.ts --annotate DECISIONS [--output FILE] [--project DIR]
  bun scripts/verify.ts --check-current FILE --iteration N [--run RUN_DIR]
  bun scripts/verify.ts --static-only --project DIR [--changed …] [--run RUN_DIR]

Measure writes verify.json (annotated:false, verdict FAIL until annotated). --viewports captures
every screen story again at each size, as story <id>@<W>x<H>, for the rendered rules.
  exit 0 measured; 2 could not measure (verify.json written with measured:false); 1 bad arguments
--annotate applies confirm / clear / add decisions in place.
  exit 0 applied; 1 refused (nothing changed, every refusal listed); 2 unreadable input
--check-current: exit 0 only for this iteration's annotated document under the current rules and run.
--static-only prints the static, story, link and provenance findings; it never writes verify.json.
`;

/** Something could not be measured; the document records it with `measured: false`. */
class MeasureError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "MeasureError";
  }
}

function emit(code: number, payload: Record<string, unknown>): number {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  return code;
}

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

interface Project {
  ts: Ts;
  ctx: ProjectContext;
  links: LinksManifest | null;
  expect: ExpectFile | null;
}

async function loadProject(dir: string): Promise<Project> {
  const configPath = join(dir, ".claude", "designer.json");
  if (!existsSync(configPath)) throw new MeasureError("INPUT", `${configPath} is missing; run /designer:create-style init`);
  let config;
  try {
    config = await readDocument(configPath, "config");
  } catch (e) {
    throw new MeasureError("INPUT", (e as Error).message);
  }
  const ts = await loadTypescript();
  const ctx = projectContext(ts, dir, config);
  if ("error" in ctx) throw new MeasureError("INPUT", ctx.error);
  let links: LinksManifest | null = null;
  const linksPath = resolve(dir, config.links);
  if (existsSync(linksPath)) {
    try {
      links = await readDocument(linksPath, "links");
    } catch (e) {
      throw new MeasureError("INPUT", (e as Error).message);
    }
  }
  let expect: ExpectFile | null = null;
  const expectPath = join(dir, ".claude", "designer-expect.json");
  if (existsSync(expectPath)) {
    try {
      expect = await readDocument(expectPath, "expect");
    } catch (e) {
      throw new MeasureError("INPUT", (e as Error).message);
    }
  }
  return { ts, ctx, links, expect };
}

type Changed = string[] | "all";

function inScope(changed: Changed, file: string): boolean {
  return changed === "all" || changed.includes(file);
}

// ---------------------------------------------------------------------------
// Static, story, link and provenance layers
// ---------------------------------------------------------------------------

interface StaticState {
  findings: ScanFinding[];
  /** file → line → properties the JSX element there sets through its own classes. */
  sets: Map<string, Map<number, Set<Property>>>;
  components: LibraryComponent[];
  storiesFiles: StoriesFile[];
}

function readText(dir: string, file: string): string {
  return readFileSync(join(dir, file), "utf8");
}

/** The component-placement rules a `showcase` file is outside of; token rules still judge it. */
const SHOWCASE_SKIPS: ReadonlySet<string> = new Set(["S1", "S2", "S3", "S4"]);

function staticLayer(p: Project, changed: Changed, runDir: string | null): StaticState {
  const { ts, ctx } = p;
  const judge = classJudge(ctx.themeColours);
  const findings: ScanFinding[] = [];
  const sets = new Map<string, Map<number, Set<Property>>>();
  const showcase = ctx.config.showcase ?? [];
  for (const file of appFiles(ctx)) {
    const scan = scanAppFile(ts, ctx, judge, file, readText(ctx.dir, file));
    sets.set(file, scan.setsByLine);
    if (!inScope(changed, file)) continue;
    const isShowcase = matchesAny(showcase, file);
    findings.push(...(isShowcase ? scan.findings.filter((f) => !SHOWCASE_SKIPS.has(f.rule)) : scan.findings));
  }
  if (inScope(changed, ctx.themeFile)) findings.push(...scanTheme(ctx));

  const library = libraryFiles(ctx);
  const facts = new Map<string, ComponentFacts>();
  for (const file of library) facts.set(file, componentFacts(ts, file, readText(ctx.dir, file), ctx.config.stateSelectors));
  const storiesFiles = listFiles(ctx.dir, [...ctx.config.app.globs, ...ctx.config.exempt])
    .filter(isStoriesFile)
    .map((f) => parseStoriesFile(ts, ctx, f, readText(ctx.dir, f)));
  const components = libraryComponents(library, facts, storiesFiles);
  findings.push(...provenanceFindings(ctx, components, changed, runDir));
  return { findings, sets, components, storiesFiles };
}

function componentInScope(comp: LibraryComponent, changed: Changed): boolean {
  return inScope(changed, comp.file) || (comp.stories !== null && inScope(changed, comp.stories.file));
}

/** S7: registries in `components.json` are approved and enabled; new library files have provenance. */
function provenanceFindings(ctx: ProjectContext, components: readonly LibraryComponent[], changed: Changed, runDir: string | null): ScanFinding[] {
  const out: ScanFinding[] = [];
  const componentsJson = join(ctx.dir, "components.json");
  let registries: { namespace: string | null; default: string }[] = [];
  try {
    const data = JSON.parse(readFileSync(join(PLUGIN_ROOT, "data", "registries.json"), "utf8")) as { registries?: { namespace: string | null; default: string }[] };
    registries = data.registries ?? [];
  } catch (e) {
    throw new MeasureError("RUNTIME", `the plugin's data/registries.json cannot be read: ${(e as Error).message}`);
  }
  if (existsSync(componentsJson)) {
    let declared: Record<string, unknown> = {};
    try {
      declared = ((JSON.parse(readFileSync(componentsJson, "utf8")) as { registries?: Record<string, unknown> }).registries ?? {}) as Record<string, unknown>;
    } catch (e) {
      throw new MeasureError("INPUT", `components.json is not valid JSON: ${(e as Error).message}`);
    }
    for (const ns of Object.keys(declared)) {
      const entry = registries.find((r) => r.namespace === ns);
      if (entry === undefined || entry.default === "off") {
        out.push(scanFinding("S7", "provenance", "components.json:1", { code: "registry", measured: ns, fix: entry === undefined ? `${ns} is not an approved registry; remove it` : `${ns} is approved but disabled; remove it until it is enabled` }));
      }
    }
  }
  let added = new Set<string>();
  const addsPath = runDir === null ? null : join(runDir, "adds.json");
  if (addsPath !== null && existsSync(addsPath)) {
    try {
      added = new Set(JSON.parse(readFileSync(addsPath, "utf8")).entries?.flatMap((e: { files?: string[] }) => e.files ?? []) ?? []);
    } catch (e) {
      throw new MeasureError("INPUT", `${addsPath} is not valid JSON: ${(e as Error).message}`);
    }
  }
  for (const comp of components) {
    if (!inScope(changed, comp.file) || added.has(comp.file)) continue;
    if (comp.stories !== null && comp.stories.dsId !== null) continue;
    out.push(scanFinding("S7", "provenance", `${comp.file}:1`, { code: "unprovenanced-file", measured: comp.file, fix: "add library components with project.ts add, or give a hand-written one stories and a design id" }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Storybook and captures
// ---------------------------------------------------------------------------

interface IndexEntry {
  id: string;
  title: string;
  name: string;
  importPath: string;
}

async function storybookIndex(url: string): Promise<IndexEntry[]> {
  let res: Response;
  try {
    res = await fetch(new URL("index.json", url.endsWith("/") ? url : `${url}/`), { signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    throw new MeasureError("STORYBOOK", `Storybook at ${url} is not reachable: ${(e as Error).message}`);
  }
  if (!res.ok) throw new MeasureError("STORYBOOK", `Storybook at ${url} answered ${res.status} for index.json`);
  let body: { entries?: Record<string, { id?: string; title?: string; name?: string; importPath?: string; type?: string }> };
  try {
    body = (await res.json()) as typeof body;
  } catch (e) {
    throw new MeasureError("STORYBOOK", `Storybook index.json is not JSON: ${(e as Error).message}`);
  }
  const entries = Object.values(body.entries ?? {})
    .filter((e) => e.type === "story" && typeof e.id === "string")
    .map((e) => ({ id: e.id as string, title: e.title ?? "", name: e.name ?? "", importPath: (e.importPath ?? "").replace(/^\.\//, "") }));
  // A story id names its capture directory, so the index decides nothing beyond a plain name.
  const seen = new Set<string>();
  for (const e of entries) {
    if (!STORY_ID.test(e.id)) throw new MeasureError("STORYBOOK", `Storybook index.json has story id ${JSON.stringify(e.id)}, which is not a Storybook story id`);
    if (seen.has(e.id)) throw new MeasureError("STORYBOOK", `Storybook index.json lists story id ${e.id} twice`);
    seen.add(e.id);
  }
  return entries;
}

/** A Storybook story id: sanitised words joined by hyphens, title and story split by `--`. */
const STORY_ID = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,199}$/u;

/** The capture directory of one story, refused when it would leave `outDir`. */
function storyDir(outDir: string, id: string): string {
  const dir = resolve(outDir, id);
  const back = relative(resolve(outDir), dir);
  if (!STORY_ID.test(id) || back === "" || back.startsWith("..") || isAbsolute(back)) throw new MeasureError("STORYBOOK", `story id ${JSON.stringify(id)} does not name a directory inside ${outDir}`);
  return dir;
}

interface StoryCapture {
  entry: IndexEntry;
  named: NamedCapture;
  coverage: RawFileCoverage[];
  rootClasses: string[];
}

async function readCoverage(page: Page): Promise<{ coverage: RawFileCoverage[]; rootClasses: string[] }> {
  return page.evaluate(() => {
    const raw = (window as unknown as { __coverage__?: Record<string, { path: string; branchMap: unknown; b: unknown; inputSourceMap?: { sources?: string[]; mappings?: string } }> }).__coverage__ ?? {};
    const coverage = Object.values(raw).map((c) => ({
      path: c.path,
      branchMap: c.branchMap,
      b: c.b,
      inputSourceMap: c.inputSourceMap?.mappings === undefined ? null : { sources: c.inputSourceMap.sources ?? [], mappings: c.inputSourceMap.mappings },
    }));
    const root = document.getElementById("storybook-root");
    return { coverage, rootClasses: root === null ? [] : Array.from(root.classList) };
  }) as Promise<{ coverage: RawFileCoverage[]; rootClasses: string[] }>;
}

/** A viewport `WxH`, as `--viewports` lists them. */
interface Viewport {
  width: number;
  height: number;
}

/** `--viewports 390x844,1280x800` → viewports; null when a part is not `WxH` with sizes in 200–8000. */
function parseViewports(csv: string): Viewport[] | null {
  const out: Viewport[] = [];
  for (const part of csv.split(",").map((s) => s.trim()).filter((s) => s !== "")) {
    const m = /^(\d{3,4})x(\d{3,4})$/.exec(part);
    if (m === null) return null;
    const width = Number(m[1]);
    const height = Number(m[2]);
    if (width < 200 || height < 200 || width > 8000 || height > 8000) return null;
    out.push({ width, height });
  }
  return out;
}

async function captureStories(browser: Browser, url: string, entries: readonly IndexEntry[], outDir: string, projectDir: string, runDir: string, viewport?: Viewport): Promise<Map<string, StoryCapture>> {
  const out = new Map<string, StoryCapture>();
  // A capture at a requested viewport keeps the story's entry but gets its own key and directory.
  const size = viewport === undefined ? "" : `${viewport.width}x${viewport.height}`;
  const queue = [...entries];
  const worker = async (): Promise<void> => {
    for (let entry = queue.shift(); entry !== undefined; entry = queue.shift()) {
      const storyUrl = new URL(`iframe.html?id=${encodeURIComponent(entry.id)}&viewMode=story`, url.endsWith("/") ? url : `${url}/`);
      let extra: { coverage: RawFileCoverage[]; rootClasses: string[] } = { coverage: [], rootClasses: [] };
      try {
        const result = await capture({
          input: { kind: "url", url: storyUrl },
          sourceKind: "dom",
          trust: "trusted-local",
          outDir: storyDir(outDir, size === "" ? entry.id : `${entry.id}--${size}`),
          projectDir,
          runDir,
          contract: { viewport: viewport === undefined ? { ...CAPTURE.viewport } : { ...viewport }, dpr: CAPTURE.dpr, colorScheme: CAPTURE.colorScheme, reducedMotion: CAPTURE.reducedMotion, fullPage: CAPTURE.fullPage, settleMs: CAPTURE.settleMs },
          engine: "auto",
          axe: true,
          browser,
          inspect: async (page) => {
            extra = await readCoverage(page);
          },
        });
        const key = size === "" ? entry.id : `${entry.id}@${size}`;
        out.set(key, { entry, named: { path: result.path, doc: result.document, story: key }, ...extra });
      } catch (e) {
        if (e instanceof CaptureFailure) throw new MeasureError(e.code === "INPUT" ? "CAPTURE" : e.code, `${entry.id}: ${e.message}`);
        throw new MeasureError("CAPTURE", `${entry.id}: ${(e as Error).message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, entries.length)) }, worker));
  return out;
}

// ---------------------------------------------------------------------------
// Rendered layer
// ---------------------------------------------------------------------------

const INHERITED: ReadonlySet<string> = new Set(INHERITED_PROPERTIES);
const SPACING_PROPERTIES = ["margin-top", "margin-right", "margin-bottom", "margin-left", "padding-top", "padding-right", "padding-bottom", "padding-left", "gap", "row-gap", "column-gap"] as const satisfies readonly NonInheritedProperty[];
const RADIUS_PROPERTIES = ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"] as const satisfies readonly NonInheritedProperty[];
const INTERACTIVE_ROLES = new Set(["button", "link", "checkbox", "radio", "switch", "textbox", "combobox", "slider", "tab", "menuitem", "option", "spinbutton", "searchbox"]);
const FOCUSABLE_TAGS = new Set(["button", "input", "select", "textarea"]);

function whereOf(c: NamedCapture, el: CaptureElement): string {
  return el.src ?? `${c.story ?? c.path}#${el.path}`;
}

function fromLayout(f: LayoutFinding, layer: "rendered" | "layout"): ScanFinding {
  return scanFinding(f.rule, layer, f.where, {
    code: f.code,
    ...(f.where2 === null ? {} : { where2: f.where2 }),
    measured: f.measured,
    limit: Array.isArray(f.limit) ? f.limit.join(", ") : f.limit,
    fix: f.message,
  });
}

/** Whether an app-owned element sets a property itself: its own value, not its parent's or the initial one. */
function setsProperty(el: CaptureElement, parent: CaptureElement | null, prop: Property, sets: Map<string, Map<number, Set<Property>>>): boolean {
  const value = el.style[prop];
  if (value === undefined) return false;
  if (!INHERITED.has(prop)) {
    const initial = INITIAL_VALUES[prop as NonInheritedProperty];
    return initial !== null && value !== initial;
  }
  if (parent === null) return false;
  if (parent.style[prop] !== value) return true;
  if (el.src === null) return false;
  const m = /^(.*):(\d+)$/.exec(el.src);
  return m !== null && (sets.get(m[1] as string)?.get(Number(m[2]))?.has(prop) ?? false);
}

class TokenSet {
  private readonly labs: { name: string; lab: Lab }[] = [];
  constructor(tokens: ReadonlyMap<string, string>) {
    for (const [name, value] of tokens) {
      try {
        this.labs.push({ name, lab: cssColourToLab(value) });
      } catch {
        // A token whose value is not a literal colour cannot be matched; leave it out.
      }
    }
  }
  /** Null when the colour is transparent or equals a token; else the nearest token and ΔE. */
  untokenised(value: string): { nearest: string; deltaE: number } | null {
    const parsed = tryParseCssColour(value);
    if (parsed === undefined) return null;
    if (parsed.alpha === 0) return null;
    const lab = xyzToLab(parsed.xyz);
    let best = { nearest: "(none)", deltaE: Number.POSITIVE_INFINITY };
    for (const t of this.labs) {
      const d = ciede2000(lab, t.lab);
      if (d < best.deltaE) best = { nearest: t.name, deltaE: d };
    }
    return best.deltaE < TOKEN_MATCH_DELTA_E ? null : best;
  }
}

function isScreen(entry: IndexEntry, p: Project): boolean {
  const t = p.ctx.config.storybook.screensTitle;
  return entry.title === t || entry.title.startsWith(`${t}/`);
}

interface RenderedResult {
  findings: ScanFinding[];
  counts: StoryCounts[];
}

function renderedLayer(p: Project, st: StaticState, captures: ReadonlyMap<string, StoryCapture>): RenderedResult {
  const findings: ScanFinding[] = [];
  const counts: StoryCounts[] = [];
  const tokens = new TokenSet(themeTokenValues(p.ctx.themeCss));
  const allowedSizes = new Set<number>(TEXT_STEPS.map((s) => s.px));
  const allowedWeights = new Set<number>(FONT_WEIGHTS.map((w) => w.value));
  const seenColour = new Set<string>();

  for (const sc of captures.values()) {
    const c = sc.named;
    const byId = new Map(c.doc.elements.map((e) => [e.id, e]));
    const screen = isScreen(sc.entry, p);
    const sizes = new Map<string, CaptureElement>();
    const weights = new Map<string, CaptureElement>();
    const families = new Map<string, CaptureElement>();
    const radii = new Map<string, CaptureElement>();
    const shadows = new Map<string, CaptureElement>();
    const untokenised = new Set<string>();

    for (const el of c.doc.elements) {
      if (!el.visible) continue;
      // V1 rendered: every colour any element renders is a theme token (alpha ignored).
      const colours: [string, string | undefined][] = [["background-color", el.style["background-color"]]];
      if (el.text !== null) colours.push(["color", el.style.color]);
      for (const [prop, value] of colours) {
        if (value === undefined) continue;
        const miss = tokens.untokenised(value);
        if (miss === null) continue;
        untokenised.add(value);
        const where = whereOf(c, el);
        const key = `${where}|${prop}|${value}`;
        if (seenColour.has(key)) continue;
        seenColour.add(key);
        findings.push(scanFinding("V1", "rendered", where, { code: "untokenised-colour", measured: value, limit: `a theme token (ΔE2000 < ${TOKEN_MATCH_DELTA_E})`, fix: `${prop} ${value} is no theme token (nearest ${miss.nearest}, ΔE ${miss.deltaE.toFixed(1)}); use a token class` }));
      }

      if (el.owner !== "app" || el.src === null) continue;
      const parent = el.parent === null ? null : (byId.get(el.parent) ?? null);
      // V6 rendered: margin, padding and gap the app sets are on the spacing scale.
      for (const prop of SPACING_PROPERTIES) {
        if (!setsProperty(el, parent, prop, st.sets)) continue;
        const n = numeric(el.style[prop]);
        if (n === null || SPACING_PX.some((s) => Math.abs(Math.abs(n) - s) <= LAYOUT.tolerancePx)) continue;
        findings.push(scanFinding("V6", "rendered", el.src, { code: prop, measured: n, limit: SPACING_PX.join(", "), fix: `${prop} ${n}px is off the spacing scale` }));
      }
      if (!screen) continue;
      const note = (m: Map<string, CaptureElement>, v: string | undefined): void => {
        if (v !== undefined && !m.has(v)) m.set(v, el);
      };
      if (setsProperty(el, parent, "font-size", st.sets)) note(sizes, el.style["font-size"]);
      if (setsProperty(el, parent, "font-weight", st.sets)) note(weights, el.style["font-weight"]);
      if (setsProperty(el, parent, "font-family", st.sets)) note(families, el.style["font-family"]);
      for (const prop of RADIUS_PROPERTIES) if (setsProperty(el, parent, prop, st.sets)) note(radii, el.style[prop]);
      if (el.style["box-shadow"] !== undefined && el.style["box-shadow"] !== "none") note(shadows, el.style["box-shadow"]);
    }

    if (screen) {
      counts.push({ story: c.story ?? sc.entry.id, fontSizes: sizes.size, fontWeights: weights.size, radii: radii.size, shadows: shadows.size, families: families.size, untokenisedColours: untokenised.size });
      const budget = (rule: RuleId, m: Map<string, CaptureElement>, max: number, what: string): void => {
        [...m.entries()].slice(max).forEach(([value, el]) => {
          findings.push(scanFinding(rule, "rendered", el.src as string, { code: "per-screen", measured: m.size, limit: max, fix: `${c.story} renders ${m.size} app ${what} (${[...m.keys()].join(", ")}); ${value} here is beyond the ${max} allowed` }));
        });
      };
      budget("V3", sizes, MAX_FONT_SIZES_PER_SCREEN, "font sizes");
      budget("V4", weights, MAX_FONT_WEIGHTS_PER_SCREEN, "font weights");
      budget("V7", radii, MAX_RADII_PER_SCREEN, "radii");
      budget("V8", shadows, MAX_SHADOWS_PER_SCREEN, "shadows");
      budget("V10", families, FONT_FAMILIES.length, "font families");
      for (const [value, el] of sizes) {
        const px = numeric(value);
        if (px !== null && !allowedSizes.has(px)) findings.push(scanFinding("V3", "rendered", el.src as string, { code: "off-scale", measured: value, limit: TEXT_STEPS.map((s) => s.px).join(", "), fix: `font size ${value} is not a theme text step` }));
      }
      for (const [value, el] of weights) {
        const w = numeric(value);
        if (w !== null && !allowedWeights.has(w)) findings.push(scanFinding("V4", "rendered", el.src as string, { code: "off-scale", measured: value, limit: FONT_WEIGHTS.map((x) => x.value).join(", "), fix: `font weight ${value} is not an allowed weight` }));
      }
    }

    // V9: colour contrast, per story.
    for (const v of c.doc.axe?.violations ?? []) {
      if (v.id !== "color-contrast") continue;
      for (const target of v.targets) findings.push(scanFinding("V9", "a11y", `${c.story}#${target}`, { code: v.id, measured: v.impact, fix: v.help }));
    }

    // V6 rendered sibling gaps, G4 overflow, G3 sibling spacing: from lib/layout.ts.
    findings.push(...spacingFindings(c).map((f) => fromLayout(f, "rendered")));
    findings.push(...overflowFindings(c).map((f) => fromLayout(f, "layout")));
    findings.push(...siblingSpacingFindings(c).map((f) => fromLayout(f, "layout")));
  }

  const named = [...captures.values()].map((s) => s.named);
  findings.push(...consistencyFindings(named, p.links).map((f) => fromLayout(f, "layout")));
  return { findings, counts };
}

/** G1 over the captures: the expect file plus every `parameters.designer.expect` entry. */
function expectationFindings(p: Project, st: StaticState, captures: ReadonlyMap<string, StoryCapture>): { findings: ScanFinding[]; errors: { code: string; message: string }[] } {
  const entries: ExpectEntry[] = [...(p.expect?.entries ?? [])];
  const errors: { code: string; message: string }[] = [];
  for (const sf of st.storiesFiles) {
    for (const e of sf.expect) {
      const raw = e.story !== null && typeof e.entry === "object" && e.entry !== null && !Array.isArray(e.entry) && !("target" in e.entry) ? e.entry : e.entry;
      const result = validate(expectEntry, raw);
      if (!result.ok) {
        errors.push({ code: "EXPECT", message: `${sf.file}: parameters.designer.expect entry is invalid: ${result.issues.map((i) => `${i.path} ${i.message}`).join("; ")}` });
        continue;
      }
      entries.push(result.value);
    }
  }
  if (entries.length === 0) return { findings: [], errors };
  const lint = lintExpectations([...captures.values()].map((s) => s.named), { schema: "designer.expect/1", entries }, p.links);
  for (const e of lint.entries) if (e.status === "error") errors.push({ code: "EXPECT", message: `expectation ${e.index} could not be measured: ${e.reason}` });
  return { findings: lint.findings.map((f) => fromLayout(f, "layout")), errors };
}

/** S5 and S6 measured in the rendered stories: focusability, state evidence, pseudo-states, branches, root slot. */
function renderedStoryLayer(p: Project, st: StaticState, captures: ReadonlyMap<string, StoryCapture>, changed: Changed): { findings: ScanFinding[]; focusable: Map<string, boolean>; excluded: Record<string, number> } {
  const findings: ScanFinding[] = [];
  const focusable = new Map<string, boolean>();
  const excluded: Record<string, number> = {};
  const elementsOf = (sc: StoryCapture, file: string): CaptureElement[] => sc.named.doc.elements.filter((e) => e.src !== null && sourceFile(e.src) === file);

  // Branch coverage, unioned over each component's stories.
  const union = new Map<string, UnionCoverage>();
  const libFiles = st.components.map((c) => c.file);
  for (const sc of captures.values()) unionCoverage(union, sc.coverage, libFiles, sc.entry.id);

  for (const comp of st.components) {
    const stories = comp.stories?.stories ?? [];
    const captured = stories.filter((s) => captures.has(s.id));
    const defaultStory = stories.find((s) => s.exportName === "Default") ?? stories[0];
    const def = defaultStory === undefined ? undefined : captures.get(defaultStory.id);
    if (def !== undefined) {
      const own = elementsOf(def, comp.file).filter((e) => e.visible);
      focusable.set(comp.file, own.some((e) => FOCUSABLE_TAGS.has(e.tag) || (e.tag === "a" && e.role === "link") || (e.role !== null && INTERACTIVE_ROLES.has(e.role))));
      // S6 rendered: the component's root carries data-slot.
      const root = elementsOf(def, comp.file)[0];
      if (root !== undefined && root.slot === null && componentInScope(comp, changed)) {
        findings.push(scanFinding("S6", "rendered", root.src as string, { code: "root-without-slot", measured: `<${root.tag}>`, fix: "give the component's root element data-slot" }));
      }
    }
    if (!componentInScope(comp, changed) || comp.stories === null) continue;
    const storiesFile = comp.stories.file;

    for (const story of captured) {
      const sc = captures.get(story.id) as StoryCapture;
      const own = elementsOf(sc, comp.file);
      // Attribute evidence for states reached through args or covers.
      for (const key of coveredKeys(story, comp.facts, p.ctx.config.stateSelectors)) {
        if (!(PSEUDO_STATE_STORIES.every((ps) => ps.state !== key) && isEvidenceState(key))) continue;
        if (story.pseudo.includes(key)) continue;
        const tests = evidenceTests(key);
        if (tests === null || own.some((e) => evidenceMatches(tests, e))) continue;
        findings.push(scanFinding("S5", "rendered", `${storiesFile}:${story.line}`, { code: "state-not-reached", measured: key, limit: STATE_LIMIT(key), fix: `${story.id} claims ${key}, but no element of ${comp.file} carries its evidence` }));
      }
      // Pseudo-states: the element carrying the state classes differs from the Default story.
      for (const state of story.pseudo) {
        if (def === undefined || def === sc) continue;
        const reached = pseudoReached(comp.facts, comp.file, state, sc, def);
        if (reached.reached) continue;
        findings.push(scanFinding("S5", "rendered", `${storiesFile}:${story.line}`, { code: "state-not-reached", measured: state, limit: STATE_LIMIT(state), fix: `${story.id}: ${reached.detail}` }));
      }
    }

    // Uncovered branches, only when every story of the component was captured.
    const u = union.get(comp.file);
    if (u === undefined || captured.length !== stories.length || stories.length === 0) continue;
    const source = readText(p.ctx.dir, comp.file);
    const result = uncoveredBranches(u, source);
    for (const [k, n] of Object.entries(result.excluded)) excluded[k] = (excluded[k] ?? 0) + n;
    for (const b of result.uncovered) {
      findings.push(scanFinding("S5", "rendered", `${comp.file}:${b.line}`, { code: "uncovered-branch", where2: `${storiesFile}:${comp.stories.line}`, measured: b.text, limit: "a story that executes it", fix: `no story of ${comp.file} executes this ${b.type} branch; add a story (and parameters.designer.covers for a play-driven state) that reaches it` }));
    }
  }
  return { findings, focusable, excluded };
}

function isEvidenceState(key: string): key is StateName {
  return (["open", "checked", "disabled", "invalid", "loading", "empty"] as const).includes(key as never) && evidenceTests(key as StateName) !== null;
}

function STATE_LIMIT(state: string): string {
  return `rendered evidence of ${state}`;
}

function pseudoReached(facts: ComponentFacts, file: string, state: StateName, story: StoryCapture, def: StoryCapture): { reached: boolean; detail: string } {
  const lines = facts.stateLines.get(state);
  if (lines === undefined || lines.size === 0) {
    const marker = `pseudo-${state}-all`;
    return story.rootClasses.includes(marker)
      ? { reached: true, detail: `the pseudo-states addon applied ${marker}` }
      : { reached: false, detail: `no ${state}: class in ${file}, and the pseudo-states addon did not apply ${marker}` };
  }
  let pairs = 0;
  for (const line of lines) {
    const src = `${file}:${line}`;
    const a = story.named.doc.elements.filter((e) => e.src === src);
    const b = def.named.doc.elements.filter((e) => e.src === src);
    // An element carrying the classes that the story does not render (portalled content of a
    // closed popover) is not asserted on.
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      pairs++;
      const x = a[i] as CaptureElement;
      const y = b[i] as CaptureElement;
      if (Object.keys(x.style).some((k) => x.style[k as Property] !== y.style[k as Property])) return { reached: true, detail: `${src} renders differently from the Default story` };
    }
  }
  return pairs === 0
    ? { reached: false, detail: `no element carrying ${state}: classes in ${file} is rendered in both this story and the Default story` }
    : { reached: false, detail: `every element carrying ${state}: classes in ${file} renders exactly as in the Default story` };
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

function sortKey(f: ScanFinding): string {
  return `${String(LAYERS.indexOf(f.layer)).padStart(2, "0")}|${String(RULE_IDS.indexOf(f.rule)).padStart(2, "0")}|${f.where}|${f.code ?? ""}|${f.measured ?? ""}`;
}

function dedupe(findings: readonly ScanFinding[]): ScanFinding[] {
  const seen = new Set<string>();
  const out: ScanFinding[] = [];
  for (const f of [...findings].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))) {
    const key = `${f.rule}|${f.code}|${f.layer}|${f.where}|${f.where2 ?? ""}|${f.measured}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

function toFindings(scan: readonly ScanFinding[]): Finding[] {
  return dedupe(scan).map((f, i) => ({
    id: `f${i + 1}`,
    rule: f.rule,
    code: f.code,
    layer: f.layer,
    where: f.where,
    ...(f.where2 === undefined ? {} : { where2: f.where2 }),
    measured: f.measured,
    limit: f.limit,
    fix: f.fix,
    needsJudgement: f.needsJudgement,
    origin: "script" as const,
    status: "open" as const,
  }));
}

export function fingerprint(findings: readonly Finding[]): string {
  return createHash("sha256").update(fingerprintLines(findings).join("\n")).digest("hex");
}

interface DocBase {
  iteration: string;
  baseline: string;
  changed: Changed;
}

function documentOf(base: DocBase, measured: boolean, findings: Finding[], counts: StoryCounts[], stories: string[], errors: { code: string; message: string }[]): VerifyDocument {
  const doc: VerifyDocument = {
    schema: "designer.verify/1",
    verdict: "FAIL",
    measured,
    annotated: false,
    annotatedBy: null,
    iteration: base.iteration,
    measuredAt: new Date().toISOString(),
    rulesSha: rulesSha(),
    baseline: base.baseline,
    scope: { changed: base.changed, stories },
    findings,
    counts,
    fingerprint: fingerprint(findings),
    errors,
  };
  doc.verdict = expectedVerdict(doc);
  return doc;
}

/** What the seal records beside a document: the project and its files' hashes before measuring. */
interface SealBasis {
  projectDir: string;
  files: Record<string, string>;
}

function writeDocument(path: string, doc: VerifyDocument, basis: SealBasis): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, serialiseDocument("verify", doc));
  writeSeal(path, basis.projectDir, basis.files);
}

// ---------------------------------------------------------------------------
// Measure
// ---------------------------------------------------------------------------

/** A component name: PascalCase with at least one lower-case letter, so `SCREEN_TITLE` is not one. */
const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*$/;

/**
 * Whether a module exports a component, read from its AST: a PascalCase function, class or
 * const declared with `export`, a PascalCase name in `export { … }` or `export default`, or an
 * anonymous default function, arrow, class or wrapped component (`export default memo(…)`).
 */
function exportsComponent(ts: Ts, rel: string, text: string): boolean {
  const sf = parse(ts, rel, text);
  const exported = (n: TS.Node): boolean => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  for (const st of sf.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && exported(st)) {
      if (st.name === undefined || COMPONENT_NAME.test(st.name.text)) return true;
    } else if (ts.isVariableStatement(st) && exported(st)) {
      if (st.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && COMPONENT_NAME.test(d.name.text))) return true;
    } else if (ts.isExportAssignment(st) && st.isExportEquals !== true) {
      const e = st.expression;
      if (ts.isIdentifier(e) ? COMPONENT_NAME.test(e.text) : ts.isArrowFunction(e) || ts.isFunctionExpression(e) || ts.isClassExpression(e) || ts.isCallExpression(e)) return true;
    } else if (ts.isExportDeclaration(st) && st.exportClause !== undefined && ts.isNamedExports(st.exportClause)) {
      if (st.exportClause.elements.some((el) => COMPONENT_NAME.test(el.name.text) || el.name.text === "default")) return true;
    }
  }
  return false;
}

/**
 * Screen components in scope: files under the `app.screens` globs that export a component,
 * stories files excluded. Changed ones only, unless everything is in scope.
 */
function screensInScope(p: Project, changed: Changed): string[] {
  const candidates = changed === "all" ? listFiles(p.ctx.dir, p.ctx.config.app.screens) : changed.filter((f) => matchesAny(p.ctx.config.app.screens, f));
  return candidates
    .filter((f) => /\.[jt]sx$/.test(f) && !isStoriesFile(f) && existsSync(join(p.ctx.dir, f)))
    .filter((f) => exportsComponent(p.ts, f, readFileSync(join(p.ctx.dir, f), "utf8")))
    .sort();
}

/**
 * Names a stories module renders: JSX tag names (`<Screen />`, the root of `<Screen.Part />`)
 * and the value of a `component:` property. A type-only or unused import is in neither.
 */
function renderedNames(ts: Ts, sf: TS.SourceFile): Set<string> {
  const out = new Set<string>();
  const root = (e: TS.Expression): TS.Expression => (ts.isPropertyAccessExpression(e) ? root(e.expression) : e);
  const visit = (n: TS.Node): void => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = root(n.tagName as TS.Expression);
      if (ts.isIdentifier(tag)) out.add(tag.text);
    } else if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === "component" && ts.isIdentifier(n.initializer)) {
      out.add(n.initializer.text);
    } else if (ts.isShorthandPropertyAssignment(n) && n.name.text === "component") {
      out.add("component");
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/**
 * Project files the captured stories render: every file a source tag names, plus every file a
 * captured screen story's module imports and renders (as a JSX element or as `component:`). A
 * screen that composes only library components carries no tag of its own (an imported
 * component is not tagged at its call site), so the rendered import is what shows its story
 * rendered it.
 */
function renderedFilesOf(p: Project, captures: ReadonlyMap<string, StoryCapture>): Set<string> {
  const out = new Set<string>();
  const screenModules = new Set<string>();
  for (const sc of captures.values()) {
    for (const el of sc.named.doc.elements) if (el.src !== null) out.add(sourceFile(el.src));
    if (isScreen(sc.entry, p)) screenModules.add(sc.entry.importPath.replace(/^\.\//, ""));
  }
  for (const rel of screenModules) {
    const abs = join(p.ctx.dir, rel);
    if (!existsSync(abs)) continue;
    const sf = parse(p.ts, rel, readFileSync(abs, "utf8"));
    const rendered = renderedNames(p.ts, sf);
    for (const [name, file] of importBindings(p.ts, p.ctx, rel, sf)) if (file !== null && rendered.has(name)) out.add(file);
  }
  return out;
}

function storiesToCapture(p: Project, st: StaticState, index: readonly IndexEntry[], changed: Changed): IndexEntry[] {
  if (changed === "all") return [...index];
  const storyFiles = new Set<string>();
  for (const comp of st.components) if (componentInScope(comp, changed) && comp.stories !== null) storyFiles.add(comp.stories.file);
  return index.filter((e) => isScreen(e, p) || changed.includes(e.importPath) || storyFiles.has(e.importPath));
}

async function measure(opts: { project: string; storybook: string; run: string; iteration: string; output: string; changed: Changed; viewports: readonly Viewport[] }, state: { written: boolean; base: DocBase | null }): Promise<number> {
  const base: DocBase = { iteration: opts.iteration, baseline: resolve(opts.run), changed: opts.changed };
  state.base = base;
  const basis: SealBasis = { projectDir: opts.project, files: {} };
  const fail = (e: MeasureError, stories: string[] = []): number => {
    writeDocument(opts.output, documentOf(base, false, [], [], stories, [{ code: e.code, message: e.message }]), basis);
    state.written = true;
    return emit(2, { status: "error", measured: false, code: e.code, message: e.message, output: opts.output });
  };

  let browser: Browser | null = null;
  try {
    // The run's Storybook lease is renewed here and again by every story capture (capture.ts).
    await renewLease(opts.run);
    // The first load only names the files to hash. They are hashed before the project is loaded
    // again and measured, so every input measurement reads was read after the snapshot; an edit
    // made while measuring refuses the document below.
    basis.files = projectSnapshot(opts.project, (await loadProject(opts.project)).ctx.config);
    const p = await loadProject(opts.project);
    const st = staticLayer(p, opts.changed, opts.run);
    const index = await storybookIndex(opts.storybook);
    if (index.length === 0) throw new MeasureError("STORYBOOK", `Storybook at ${opts.storybook} lists no stories`);
    let entries = storiesToCapture(p, st, index, opts.changed);

    browser = await launchTrustedLocalBrowser();
    const capturesDir = join(opts.run, "verify", "captures");
    const captures = await captureStories(browser, opts.storybook, entries, capturesDir, opts.project, opts.run);
    if (opts.changed !== "all") {
      // Every story of a library component that renders on a captured screen (G2 needs them).
      const onScreens = new Set<string>();
      for (const sc of captures.values()) {
        if (!isScreen(sc.entry, p)) continue;
        for (const el of sc.named.doc.elements) if (el.src !== null && matchesAny(p.ctx.config.exempt, sourceFile(el.src))) onScreens.add(sourceFile(el.src));
      }
      const more = new Set<string>();
      for (const comp of st.components) if (onScreens.has(comp.file) && comp.stories !== null) more.add(comp.stories.file);
      const extra = index.filter((e) => more.has(e.importPath) && !captures.has(e.id));
      for (const [id, sc] of await captureStories(browser, opts.storybook, extra, capturesDir, opts.project, opts.run)) captures.set(id, sc);
      entries = [...entries, ...extra];
    }
    // Screen stories again at every requested viewport other than the default: the rendered
    // rules (overflow, spacing, type) then see each size. Story and expectation checks keep
    // the default capture only.
    const atViewports = new Map<string, StoryCapture>();
    const screenEntries = [...captures.values()].filter((sc) => isScreen(sc.entry, p) && sc.named.story === sc.entry.id).map((sc) => sc.entry);
    for (const vp of opts.viewports) {
      if (vp.width === CAPTURE.viewport.width && vp.height === CAPTURE.viewport.height) continue;
      for (const [key, sc] of await captureStories(browser, opts.storybook, screenEntries, capturesDir, opts.project, opts.run, vp)) atViewports.set(key, sc);
    }
    await browser.close();
    browser = null;

    // Every screen in scope must have rendered in some captured story, or the rendered rules never saw it.
    const renderedFiles = renderedFilesOf(p, captures);
    const unrendered = screensInScope(p, opts.changed).filter((f) => !renderedFiles.has(f));
    if (unrendered.length > 0) {
      throw new MeasureError("SCREEN_NOT_CAPTURED", `no captured story renders ${unrendered.join(", ")}; give each screen a story under ${p.ctx.config.storybook.screensTitle}/ and verify again`);
    }

    const untagged = [...captures.values()].filter((sc) => !sc.named.doc.elements.some((e) => e.src !== null)).map((sc) => sc.entry.id);
    if (untagged.length > 0) {
      throw new MeasureError("SOURCE_TAGS", `source tags missing — run /designer:create-style init (no element carries data-dsrc in ${untagged.join(", ")})`);
    }

    const storyLayer = renderedStoryLayer(p, st, captures, opts.changed);
    const inScopeComponents = st.components.filter((c) => componentInScope(c, opts.changed));
    const s5s6 = storyFindings(inScopeComponents, p.links, p.ctx.config.stateSelectors, storyLayer.focusable);
    const rendered = renderedLayer(p, st, new Map([...captures, ...atViewports]));
    const expectations = expectationFindings(p, st, captures);

    const moved = snapshotDiff(basis.files, projectSnapshot(opts.project, p.ctx.config));
    if (moved.length > 0) throw new MeasureError("CHANGED_WHILE_MEASURING", `${moved.join(", ")} changed while verification measured; verify again once edits stop`);

    const findings = toFindings([...st.findings, ...s5s6, ...storyLayer.findings, ...rendered.findings, ...expectations.findings]);
    const stories = [...captures.keys(), ...atViewports.keys()].sort();
    const measured = expectations.errors.length === 0;
    const doc = documentOf(base, measured, findings, rendered.counts.sort((a, b) => a.story.localeCompare(b.story)), stories, expectations.errors);
    writeDocument(opts.output, doc, basis);
    state.written = true;
    const byRule: Record<string, number> = {};
    for (const f of findings) byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
    return emit(measured ? 0 : 2, {
      status: measured ? "ok" : "error",
      measured,
      output: opts.output,
      verdict: doc.verdict,
      annotated: false,
      stories: stories.length,
      findings: findings.length,
      byRule,
      excludedBranches: storyLayer.excluded,
      fingerprint: doc.fingerprint,
    });
  } catch (e) {
    if (e instanceof MeasureError) return fail(e);
    if (e instanceof SchemaError) return fail(new MeasureError("INPUT", e.message));
    return fail(new MeasureError("RUNTIME", (e as Error).stack ?? String(e)));
  } finally {
    await browser?.close().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Static only
// ---------------------------------------------------------------------------

async function staticOnly(opts: { project: string; changed: Changed; run: string | null }): Promise<number> {
  try {
    const p = await loadProject(opts.project);
    const st = staticLayer(p, opts.changed, opts.run);
    const inScopeComponents = st.components.filter((c) => componentInScope(c, opts.changed));
    const findings = toFindings([...st.findings, ...storyFindings(inScopeComponents, p.links, p.ctx.config.stateSelectors, null)]);
    const byRule: Record<string, number> = {};
    for (const f of findings) byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
    const s5gaps = findings.filter((f) => f.rule === "S5").length;
    return emit(0, { status: "ok", mode: "static-only", rulesSha: rulesSha(), scope: { changed: opts.changed }, s5gaps, byRule, findings });
  } catch (e) {
    if (e instanceof MeasureError) return emit(2, { status: "error", code: e.code, message: e.message });
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Annotate
// ---------------------------------------------------------------------------

async function annotate(decisionsPath: string, verifyPath: string, projectDir: string): Promise<number> {
  let doc: VerifyDocument;
  let decisions;
  try {
    doc = await readDocument(verifyPath, "verify");
    decisions = await readDocument(decisionsPath, "verifyDecisions");
  } catch (e) {
    return emit(2, { status: "error", code: "INPUT", message: (e as Error).message });
  }
  const refusals: string[] = [];
  if (decisions.iteration !== doc.iteration) refusals.push(`decisions are for iteration ${decisions.iteration}; ${verifyPath} is iteration ${doc.iteration}`);
  if (doc.annotated) refusals.push(`${verifyPath} is already annotated; measure again to annotate anew`);
  const seal = readSeal(verifyPath);
  if (typeof seal === "string") refusals.push(`${verifyPath}: ${seal}`);
  else if (seal.documentSha256 !== createHash("sha256").update(readFileSync(verifyPath)).digest("hex")) refusals.push(`${verifyPath} changed after verify.ts wrote it; measure again`);

  const findings: Finding[] = doc.findings.map((f) => ({ ...f }));
  const byId = new Map(findings.map((f) => [f.id, f]));
  let project: { ts: Ts; ctx: ProjectContext } | null = null;
  const needProject = async (): Promise<{ ts: Ts; ctx: ProjectContext } | string> => {
    if (project !== null) return project;
    try {
      const p = await loadProject(projectDir);
      project = { ts: p.ts, ctx: p.ctx };
      return project;
    } catch (e) {
      return `the project at ${projectDir} cannot be read for the re-check: ${(e as Error).message}`;
    }
  };
  let added = 0;
  const nextVerifierId = (): string => {
    let n = findings.filter((f) => f.origin === "verifier").length + added + 1;
    while (byId.has(`v${n}`)) n++;
    return `v${n}`;
  };

  for (const [i, d] of decisions.decisions.entries()) {
    const at = `decision ${i}`;
    if (d.action === "add") {
      const id = nextVerifierId();
      added++;
      const f: Finding = { id, rule: d.rule, code: d.code, layer: d.layer, where: d.where, measured: d.measured, limit: d.limit, fix: d.fix, needsJudgement: RULES[d.rule].needsJudgement, origin: "verifier", status: "confirmed" };
      findings.push(f);
      byId.set(id, f);
      continue;
    }
    const f = byId.get(d.finding);
    if (f === undefined) {
      refusals.push(`${at}: no finding ${d.finding}`);
      continue;
    }
    if (d.action === "confirm") {
      if (f.status === "cleared") refusals.push(`${at}: ${f.id} is cleared; a cleared finding is not reopened by a confirm`);
      else f.status = "confirmed";
      continue;
    }
    // clear
    const rule = RULES[f.rule];
    if (rule.clearable === null) {
      refusals.push(`${at}: ${f.id} is ${f.rule} (${rule.title}), which no verifier may clear`);
      continue;
    }
    if (f.status !== "open") {
      refusals.push(`${at}: ${f.id} is ${f.status}; only an open finding may be cleared`);
      continue;
    }
    if (d.evidence.kind !== rule.clearable.evidence) {
      refusals.push(`${at}: ${f.rule} is cleared only with evidence ${rule.clearable.evidence}, not ${d.evidence.kind}`);
      continue;
    }
    const proj = await needProject();
    if (typeof proj === "string") {
      refusals.push(`${at}: ${proj}`);
      continue;
    }
    const check = rule.clearable.evidence === "layout-only" ? recheckLayoutOnly(proj.ts, proj.ctx, f.where) : recheckNonVisualState(proj.ts, proj.ctx, f.where);
    if (!check.ok) {
      refusals.push(`${at}: re-check of ${f.id} (${f.rule} at ${f.where}) failed: ${check.detail}`);
      continue;
    }
    f.status = "cleared";
    f.cleared = { by: `${decisions.agent} (${decisions.model})`, reason: d.reason, evidence: { kind: d.evidence.kind, detail: `${d.evidence.detail} — re-checked: ${check.detail}` } };
  }

  if (refusals.length > 0 || typeof seal === "string") return emit(1, { status: "refused", output: verifyPath, refusals });
  const next: VerifyDocument = { ...doc, findings, annotated: true, annotatedBy: { agent: decisions.agent, model: decisions.model } };
  next.verdict = expectedVerdict(next);
  next.fingerprint = fingerprint(findings);
  try {
    writeDocument(verifyPath, next, { projectDir: seal.projectDir, files: seal.files });
  } catch (e) {
    return emit(2, { status: "error", code: "WRITE", message: (e as Error).message });
  }
  const tally = { open: 0, confirmed: 0, cleared: 0 };
  for (const f of findings) tally[f.status]++;
  return emit(0, { status: "applied", output: verifyPath, verdict: next.verdict, fingerprint: next.fingerprint, decisions: decisions.decisions.length, ...tally });
}

// ---------------------------------------------------------------------------
// Check current
// ---------------------------------------------------------------------------

async function checkCurrent(file: string, iteration: string, run: string): Promise<number> {
  let doc: VerifyDocument;
  try {
    doc = await readDocument(file, "verify");
  } catch (e) {
    return emit(1, { current: false, reason: `unreadable: ${(e as Error).message}` });
  }
  const reasons = staleReasons(doc, iteration, run, file);
  const seal = readSeal(file);
  if (typeof seal !== "string") {
    try {
      const config = await readDocument(join(seal.projectDir, ".claude", "designer.json"), "config");
      for (const f of filesChangedSince(seal.projectDir, config, file)) reasons.push(`${f} changed after verification measured; verify again`);
    } catch (e) {
      reasons.push(`the project at ${seal.projectDir} cannot be read: ${(e as Error).message}`);
    }
  }
  if (reasons.length > 0) return emit(1, { current: false, reason: reasons.join("; ") });
  return emit(0, { current: true, verdict: doc.verdict, fingerprint: doc.fingerprint, measured: doc.measured });
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseChanged(value: string | undefined): Changed {
  if (value === undefined || value.trim() === "all") return "all";
  return value
    .split(",")
    .map((s) => s.trim().replace(/^\.\//, ""))
    .filter((s) => s !== "");
}

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      options: {
        help: { type: "boolean", short: "h" },
        project: { type: "string" },
        storybook: { type: "string" },
        run: { type: "string" },
        iteration: { type: "string" },
        output: { type: "string" },
        changed: { type: "string" },
        viewports: { type: "string" },
        annotate: { type: "string" },
        "check-current": { type: "string" },
        "static-only": { type: "boolean" },
      },
    });
  } catch (e) {
    process.stderr.write(`verify.ts: ${(e as Error).message}\n\n${HELP}`);
    return 1;
  }
  const v = parsed.values;
  if (v.help === true) {
    process.stdout.write(HELP);
    return 0;
  }
  const modes = [v.annotate !== undefined, v["check-current"] !== undefined, v["static-only"] === true].filter(Boolean).length;
  if (modes > 1) {
    process.stderr.write("verify.ts: choose one of --annotate, --check-current, --static-only\n");
    return 1;
  }
  // A JSON document here would split into nonsense paths and scope verification to nothing.
  if (v.changed !== undefined && /^\s*[{[]/.test(v.changed)) {
    process.stderr.write("verify.ts: --changed takes `all` or comma-separated files (project.ts changed --csv), not JSON\n");
    return 1;
  }
  const iterationOk = (it: string | undefined): it is string => it !== undefined && /^\d+-[0-9a-f]{8}$/.test(it);

  if (v.annotate !== undefined) {
    const decisions = resolve(v.annotate);
    return annotate(decisions, resolve(v.output ?? join(dirname(decisions), "verify.json")), resolve(v.project ?? process.cwd()));
  }
  if (v["check-current"] !== undefined) {
    if (!iterationOk(v.iteration)) {
      process.stderr.write("verify.ts: --check-current needs --iteration <n>-<8 hex>\n");
      return 1;
    }
    const file = resolve(v["check-current"]);
    return checkCurrent(file, v.iteration, resolve(v.run ?? dirname(file)));
  }
  if (v["static-only"] === true) {
    if (v.project === undefined) {
      process.stderr.write("verify.ts: --static-only needs --project DIR\n");
      return 1;
    }
    if (v.output !== undefined) {
      process.stderr.write("verify.ts: --static-only writes to stdout only; it takes no --output\n");
      return 1;
    }
    return staticOnly({ project: resolve(v.project), changed: parseChanged(v.changed), run: v.run === undefined ? null : resolve(v.run) });
  }

  if (v.project === undefined || v.storybook === undefined || v.run === undefined || !iterationOk(v.iteration)) {
    process.stderr.write(`verify.ts: measuring needs --project, --storybook, --run and --iteration <n>-<8 hex>\n\n${HELP}`);
    return 1;
  }
  const viewports = v.viewports === undefined ? [] : parseViewports(v.viewports);
  if (viewports === null) {
    process.stderr.write("verify.ts: --viewports takes WxH sizes, comma-separated (390x844,1280x800)\n");
    return 1;
  }
  const output = resolve(v.output ?? join(v.run, "verify.json"));
  const state: { written: boolean; base: DocBase | null } = { written: false, base: null };
  // A missing dependency exits 2 from inside lib/deps.ts; the document still records it.
  process.on("exit", (code) => {
    if (code !== 2 || state.written || state.base === null) return;
    try {
      writeDocument(output, documentOf(state.base, false, [], [], [], [{ code: "RUNTIME", message: `a dependency is missing; run bun "${join(PLUGIN_ROOT, "scripts", "doctor.ts")}" --fix` }]), { projectDir: resolve(v.project as string), files: {} });
    } catch {
      // Nothing more can be done on the way out.
    }
  });
  return measure({ project: resolve(v.project), storybook: v.storybook, run: resolve(v.run), iteration: v.iteration, output, changed: parseChanged(v.changed), viewports }, state);
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
