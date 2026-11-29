/**
 * layout.ts — layout relations derived from a capture's boxes, and the layout rules read over them.
 *
 * Relations come from border boxes only, in CSS px, never from CSS:
 *   - gaps[]       each pair of adjacent visible in-flow siblings, the distance between their facing
 *                  border-box edges along the parent's flow axis (flex direction, grid row flow, or
 *                  block direction): the rendered gap after margin collapsing. A pair that does not
 *                  face along that axis (a wrap to the next row or line) has no gap.
 *   - insets[]     each visible child's border box against its parent's padding box, per side.
 *   - alignments[] groups of in-flow siblings sharing a left, centre, right, top or baseline edge
 *                  within `LAYOUT.alignTolerancePx`.
 *   - overflows[]  a child box past its containing box's padding box by more than
 *                  `LAYOUT.overflowTolerancePx`: `clipped` when that box clips or scrolls on every
 *                  axis the child overflows (`G4_CLIPPING_OVERFLOW`), else `overflow`. An absolutely
 *                  positioned child is measured against its nearest positioned ancestor; a fixed one
 *                  is not measured (the viewport contains it).
 *
 * Rules read here: V6 (rendered sibling gaps on the spacing scale), G1 (declared expectations),
 * G2 (one component, one look across captures), G3 (equal gaps between like siblings), G4 (no
 * unintended overflow). Every limit comes from `measure-contract.ts` and `rules.ts`.
 */

import {
  LAYOUT,
  TEXT_SPACING_INITIAL,
  INHERITED_PROPERTIES,
  isProperty,
  type BoxField,
  type Measure,
  type Property,
} from "./measure-contract.ts";
import {
  FONT_WEIGHTS,
  G2_PROPERTIES,
  G3_SKIP_WHEN_SET,
  G4_CLIPPING_OVERFLOW,
  PSEUDO_STATE_STORIES,
  RULES,
  SPACING_PX,
  TEXT_STEPS,
  type RuleId,
} from "./rules.ts";
import type {
  AlignmentRelation,
  CaptureDocument,
  CaptureElement,
  CaptureRelations,
  ExpectEntry,
  ExpectFile,
  ExpectTarget,
  GapRelation,
  InsetRelation,
  LinksManifest,
  OverflowRelation,
  ThemeScale,
} from "./schema.ts";

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/** Rounds away float noise from layout arithmetic (layout units are 1/64 px). */
function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** `"16px"` → 16, `"0"` → 0, `"600"` → 600; anything else (`normal`, colours, lists) → null. */
export function numeric(value: string | number | undefined | null): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value === undefined || value === null) return null;
  const m = /^\s*(-?\d+(?:\.\d+)?(?:e[-+]?\d+)?)(px)?\s*$/i.exec(value);
  return m === null ? null : Number(m[1]);
}

/** Two measured values are equal: numerically within `tolerance`, otherwise as exact strings. */
export function sameValue(a: string | number, b: string | number, tolerance: number = LAYOUT.tolerancePx): boolean {
  const na = numeric(a);
  const nb = numeric(b);
  if (na !== null && nb !== null) return Math.abs(na - nb) <= tolerance;
  return String(a).trim() === String(b).trim();
}

interface Edges {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

function borderBox(el: CaptureElement): Edges {
  return { top: el.box.y, left: el.box.x, right: el.box.x + el.box.width, bottom: el.box.y + el.box.height };
}

function paddingBox(el: CaptureElement): Edges {
  const b = borderBox(el);
  const w = (p: Property): number => numeric(el.style[p]) ?? 0;
  return {
    top: b.top + w("border-top-width"),
    right: b.right - w("border-right-width"),
    bottom: b.bottom - w("border-bottom-width"),
    left: b.left + w("border-left-width"),
  };
}

function positionOf(el: CaptureElement): string {
  return el.style.position ?? "static";
}

/** Laid out in its parent's flow: visible, not absolutely or fixed positioned. */
function inFlow(el: CaptureElement): boolean {
  const pos = positionOf(el);
  return el.visible && pos !== "absolute" && pos !== "fixed";
}

function isFlex(el: CaptureElement): boolean {
  const d = el.style.display ?? "";
  return d === "flex" || d === "inline-flex";
}

function isGrid(el: CaptureElement): boolean {
  const d = el.style.display ?? "";
  return d === "grid" || d === "inline-grid";
}

type Axis = "x" | "y";

/** Overlap of two boxes on the axis other than `axis` (positive when they share a line or column). */
function crossOverlap(a: CaptureElement, b: CaptureElement, axis: Axis): number {
  const ea = borderBox(a);
  const eb = borderBox(b);
  return axis === "x" ? Math.min(ea.bottom, eb.bottom) - Math.max(ea.top, eb.top) : Math.min(ea.right, eb.right) - Math.max(ea.left, eb.left);
}

/**
 * The parent's flow axis: a flex container's direction; a grid's row flow (x when any adjacent
 * pair shares a row, else y); y for block flow.
 */
function flowAxis(parent: CaptureElement, children: readonly CaptureElement[]): Axis {
  if (isFlex(parent)) return (parent.style["flex-direction"] ?? "row").startsWith("column") ? "y" : "x";
  if (isGrid(parent)) {
    for (let i = 1; i < children.length; i++) {
      if (crossOverlap(children[i - 1] as CaptureElement, children[i] as CaptureElement, "x") > 0) return "x";
    }
  }
  return "y";
}

/** Distance between facing edges along `axis`, whichever side `b` lies on. */
function facingDistance(a: CaptureElement, b: CaptureElement, axis: Axis): number {
  const ea = borderBox(a);
  const eb = borderBox(b);
  if (axis === "x") return eb.left >= ea.left ? eb.left - ea.right : ea.left - eb.right;
  return eb.top >= ea.top ? eb.top - ea.bottom : ea.top - eb.bottom;
}

// ---------------------------------------------------------------------------
// The element tree
// ---------------------------------------------------------------------------

export interface ElementTree {
  byId: Map<string, CaptureElement>;
  children: Map<string, CaptureElement[]>;
}

export function elementTree(elements: readonly CaptureElement[]): ElementTree {
  const byId = new Map<string, CaptureElement>();
  const children = new Map<string, CaptureElement[]>();
  for (const el of elements) {
    byId.set(el.id, el);
    if (el.parent === null) continue;
    const list = children.get(el.parent) ?? [];
    list.push(el);
    children.set(el.parent, list);
  }
  return { byId, children };
}

/** Nearest ancestor with `position` other than static: an absolute child's containing box. */
function positionedAncestor(el: CaptureElement, tree: ElementTree): CaptureElement | null {
  for (let p = el.parent; p !== null; ) {
    const pe = tree.byId.get(p);
    if (pe === undefined) return null;
    if (positionOf(pe) !== "static") return pe;
    p = pe.parent;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Derived relations
// ---------------------------------------------------------------------------

function gapsOf(parent: CaptureElement, tree: ElementTree): GapRelation[] {
  const kids = (tree.children.get(parent.id) ?? []).filter(inFlow);
  if (kids.length < 2) return [];
  const axis = flowAxis(parent, kids);
  const gaps: GapRelation[] = [];
  for (let i = 1; i < kids.length; i++) {
    const a = kids[i - 1] as CaptureElement;
    const b = kids[i] as CaptureElement;
    if (crossOverlap(a, b, axis) <= 0) continue;
    gaps.push({ parent: parent.id, a: a.id, b: b.id, axis, value: round(facingDistance(a, b, axis)) });
  }
  return gaps;
}

function insetsOf(parent: CaptureElement, tree: ElementTree): InsetRelation[] {
  const pb = paddingBox(parent);
  return (tree.children.get(parent.id) ?? [])
    .filter((c) => c.visible && positionOf(c) !== "fixed")
    .map((c) => {
      const cb = borderBox(c);
      return {
        parent: parent.id,
        child: c.id,
        top: round(cb.top - pb.top),
        right: round(pb.right - cb.right),
        bottom: round(pb.bottom - cb.bottom),
        left: round(cb.left - pb.left),
      };
    });
}

const ALIGN_EDGES = ["left", "center", "right", "top", "baseline"] as const;
type AlignEdge = (typeof ALIGN_EDGES)[number];

function edgeValue(el: CaptureElement, edge: AlignEdge): number | null {
  switch (edge) {
    case "left":
      return el.box.x;
    case "center":
      return el.box.x + el.box.width / 2;
    case "right":
      return el.box.x + el.box.width;
    case "top":
      return el.box.y;
    case "baseline":
      return el.baseline;
  }
}

function alignmentsOf(parent: CaptureElement, tree: ElementTree): AlignmentRelation[] {
  const kids = (tree.children.get(parent.id) ?? []).filter(inFlow);
  if (kids.length < 2) return [];
  const order = new Map(kids.map((k, i) => [k.id, i]));
  const out: AlignmentRelation[] = [];
  for (const edge of ALIGN_EDGES) {
    const values = kids
      .map((k) => ({ id: k.id, v: edgeValue(k, edge) }))
      .filter((x): x is { id: string; v: number } => x.v !== null)
      .sort((p, q) => p.v - q.v || (order.get(p.id) as number) - (order.get(q.id) as number));
    let i = 0;
    while (i < values.length) {
      const anchor = (values[i] as { v: number }).v;
      let j = i + 1;
      while (j < values.length && (values[j] as { v: number }).v - anchor <= LAYOUT.alignTolerancePx) j++;
      if (j - i >= 2) {
        const members = values
          .slice(i, j)
          .map((x) => x.id)
          .sort((p, q) => (order.get(p) as number) - (order.get(q) as number));
        out.push({ parent: parent.id, edge, value: round(anchor), members });
      }
      i = j;
    }
  }
  return out;
}

function clips(container: CaptureElement, axis: Axis): boolean {
  const v = container.style[axis === "x" ? "overflow-x" : "overflow-y"] ?? "visible";
  return (G4_CLIPPING_OVERFLOW as readonly string[]).includes(v);
}

function overflowsOf(elements: readonly CaptureElement[], tree: ElementTree): OverflowRelation[] {
  const out: OverflowRelation[] = [];
  for (const child of elements) {
    if (!child.visible || child.parent === null) continue;
    const pos = positionOf(child);
    if (pos === "fixed") continue;
    const container = pos === "absolute" ? positionedAncestor(child, tree) : (tree.byId.get(child.parent) ?? null);
    if (container === null) continue;
    const pb = paddingBox(container);
    const cb = borderBox(child);
    const top = round(Math.max(0, pb.top - cb.top));
    const right = round(Math.max(0, cb.right - pb.right));
    const bottom = round(Math.max(0, cb.bottom - pb.bottom));
    const left = round(Math.max(0, pb.left - cb.left));
    const tol = LAYOUT.overflowTolerancePx;
    const overX = left > tol || right > tol;
    const overY = top > tol || bottom > tol;
    if (!overX && !overY) continue;
    const clipped = (!overX || clips(container, "x")) && (!overY || clips(container, "y"));
    out.push({ parent: container.id, child: child.id, kind: clipped ? "clipped" : "overflow", top, right, bottom, left });
  }
  return out;
}

/** Every relation `capture.json` records, derived from the elements' boxes. */
export function deriveRelations(elements: readonly CaptureElement[]): CaptureRelations {
  const tree = elementTree(elements);
  const gaps: GapRelation[] = [];
  const insets: InsetRelation[] = [];
  const alignments: AlignmentRelation[] = [];
  for (const el of elements) {
    if (!el.visible || !tree.children.has(el.id)) continue;
    gaps.push(...gapsOf(el, tree));
    insets.push(...insetsOf(el, tree));
    alignments.push(...alignmentsOf(el, tree));
  }
  return { gaps, insets, alignments, overflows: overflowsOf(elements, tree) };
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

/** A named capture: the file it was read from, and the document. */
export interface NamedCapture {
  path: string;
  doc: CaptureDocument;
  /** The story the capture renders: from its URL's `id`, or given by the caller. */
  story: string | null;
}

export interface ElementRef {
  capture: string;
  story: string | null;
  element: string;
  path: string;
  tag: string;
  slot: string | null;
  dsId: string | null;
  src: string | null;
}

export interface LayoutFinding {
  rule: RuleId;
  /** A sub-kind: `sibling-gap`, `overflow`, `expected-value`, `target-not-found` … */
  code: string;
  message: string;
  /** `src` (`file:line`) when the page carries source tags, else `<capture>#<css path>`. */
  where: string;
  element: ElementRef;
  where2: string | null;
  element2: ElementRef | null;
  measure: Measure | null;
  measured: string | number | null;
  limit: string | number | (string | number)[] | null;
}

function refOf(c: NamedCapture, el: CaptureElement, dsId: string | null = el.dsId): ElementRef {
  return { capture: c.path, story: c.story, element: el.id, path: el.path, tag: el.tag, slot: el.slot, dsId, src: el.src };
}

function whereOf(ref: ElementRef): string {
  return ref.src ?? `${ref.capture}#${ref.path}`;
}

function finding(
  rule: RuleId,
  code: string,
  message: string,
  element: ElementRef,
  extra: { element2?: ElementRef | null; measure?: Measure | null; measured?: string | number | null; limit?: LayoutFinding["limit"] } = {},
): LayoutFinding {
  const element2 = extra.element2 ?? null;
  return {
    rule,
    code,
    message: `${rule} ${RULES[rule].title}: ${message}`,
    where: whereOf(element),
    element,
    where2: element2 === null ? null : whereOf(element2),
    element2,
    measure: extra.measure ?? null,
    measured: extra.measured ?? null,
    limit: extra.limit ?? null,
  };
}

/** In a rule's app-owned scope: not library-owned (an unowned page is all in scope). */
function appScope(el: CaptureElement): boolean {
  return el.owner !== "library";
}

const SPACE_DISTRIBUTION = new Set(["space-between", "space-around", "space-evenly"]);

/**
 * V6 (rendered part): a sibling gap the app sets must be on the spacing scale. Measured where the
 * parent places its children with spacing (flex, grid, or block flow of block-level children) and
 * not where it distributes free space (`justify-content: space-*`).
 */
export function spacingFindings(c: NamedCapture, relations: CaptureRelations = deriveRelations(c.doc.elements)): LayoutFinding[] {
  const tree = elementTree(c.doc.elements);
  const out: LayoutFinding[] = [];
  for (const g of relations.gaps) {
    const parent = tree.byId.get(g.parent);
    const a = tree.byId.get(g.a);
    const b = tree.byId.get(g.b);
    if (parent === undefined || a === undefined || b === undefined || !appScope(parent)) continue;
    const container = isFlex(parent) || isGrid(parent);
    if (!container && ((a.style.display ?? "").startsWith("inline") || (b.style.display ?? "").startsWith("inline"))) continue;
    if (container && SPACE_DISTRIBUTION.has(parent.style["justify-content"] ?? "normal")) continue;
    const magnitude = Math.abs(g.value);
    if (SPACING_PX.some((s) => Math.abs(s - magnitude) <= LAYOUT.tolerancePx)) continue;
    out.push(
      finding("V6", "sibling-gap", `gap of ${g.value}px between siblings is not on the spacing scale`, refOf(c, b), {
        element2: refOf(c, a),
        measure: "gap",
        measured: g.value,
        limit: [...SPACING_PX],
      }),
    );
  }
  return out;
}

/** G4: an app-owned child past its parent's padding box, where the parent neither clips nor scrolls. */
export function overflowFindings(c: NamedCapture, relations: CaptureRelations = deriveRelations(c.doc.elements)): LayoutFinding[] {
  const tree = elementTree(c.doc.elements);
  const out: LayoutFinding[] = [];
  for (const o of relations.overflows) {
    if (o.kind !== "overflow") continue;
    const child = tree.byId.get(o.child);
    const parent = tree.byId.get(o.parent);
    if (child === undefined || parent === undefined || !appScope(child)) continue;
    const sides = (["top", "right", "bottom", "left"] as const).filter((s) => o[s] > LAYOUT.overflowTolerancePx);
    const amount = Math.max(o.top, o.right, o.bottom, o.left);
    out.push(
      finding("G4", "overflow", `child extends ${amount}px past its parent's padding box (${sides.join(", ")})`, refOf(c, child), {
        element2: refOf(c, parent),
        measured: amount,
        limit: LAYOUT.overflowTolerancePx,
      }),
    );
  }
  return out;
}

/** A text run whose letter or word spacing differs from the initial value. */
function deliberateTextSpacing(el: CaptureElement): boolean {
  if (el.text === null) return false;
  return G3_SKIP_WHEN_SET.some((p) => {
    const v = el.style[p];
    if (v === undefined || v === TEXT_SPACING_INITIAL[p]) return false;
    return numeric(v) !== 0;
  });
}

/** The value most instances share (ties: the one seen first), and which entries carry it. */
function modeOf<T>(items: readonly T[], value: (t: T) => string | number, tolerance: number): { value: string | number; members: Set<T> } {
  const groups: { value: string | number; members: T[] }[] = [];
  for (const item of items) {
    const v = value(item);
    const g = groups.find((x) => sameValue(x.value, v, tolerance));
    if (g === undefined) groups.push({ value: v, members: [item] });
    else g.members.push(item);
  }
  let best = groups[0] as { value: string | number; members: T[] };
  for (const g of groups) if (g.members.length > best.members.length) best = g;
  return { value: best.value, members: new Set(best.members) };
}

/**
 * G3: in an app-owned parent, adjacent siblings with the same ds id (else the same tag and role)
 * have equal gaps. The expected gap is the one most such pairs share (ties: the first).
 */
export function siblingSpacingFindings(c: NamedCapture, relations: CaptureRelations = deriveRelations(c.doc.elements)): LayoutFinding[] {
  const tree = elementTree(c.doc.elements);
  const groups = new Map<string, GapRelation[]>();
  for (const g of relations.gaps) {
    const parent = tree.byId.get(g.parent);
    const a = tree.byId.get(g.a);
    const b = tree.byId.get(g.b);
    if (parent === undefined || a === undefined || b === undefined || !appScope(parent)) continue;
    if (deliberateTextSpacing(a) || deliberateTextSpacing(b)) continue;
    const ka = a.dsId ?? `${a.tag}|${a.role ?? ""}`;
    const kb = b.dsId ?? `${b.tag}|${b.role ?? ""}`;
    if (ka !== kb) continue;
    const key = `${g.parent}\u0000${g.axis}\u0000${ka}`;
    const list = groups.get(key) ?? [];
    list.push(g);
    groups.set(key, list);
  }
  const out: LayoutFinding[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const mode = modeOf(list, (g) => g.value, LAYOUT.tolerancePx);
    const reference = list.find((g) => mode.members.has(g)) as GapRelation;
    for (const g of list) {
      if (mode.members.has(g)) continue;
      const b = tree.byId.get(g.b) as CaptureElement;
      const ref = tree.byId.get(reference.b) as CaptureElement;
      out.push(
        finding("G3", "uneven-sibling-gap", `gap ${g.value}px where its like siblings have ${mode.value}px`, refOf(c, b), {
          element2: refOf(c, ref),
          measure: "gap",
          measured: g.value,
          limit: mode.value,
        }),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Identity: ds ids and stories
// ---------------------------------------------------------------------------

/**
 * Resolves an element's ds id: its own `data-ds-id`, else (with a links manifest) the component
 * whose root `data-slot` the element carries. A shadcn root's slot is the component's name in
 * kebab case, which is also the id's suffix (`ds:button` ↔ `data-slot="button"`).
 */
export function dsIdResolver(links: LinksManifest | null): (el: CaptureElement) => string | null {
  const bySlot = new Map<string, string>();
  for (const comp of links?.components ?? []) {
    bySlot.set(comp.id.slice("ds:".length), comp.id);
    bySlot.set(kebab(comp.name), comp.id);
  }
  return (el) => el.dsId ?? (el.slot !== null ? (bySlot.get(el.slot) ?? null) : null);
}

function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Storybook's id sanitiser: lower case, every run of other characters one dash. */
function sanitise(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9*]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** The story id a capture's URL names (`iframe.html?id=…`), or null. */
export function storyIdOf(doc: CaptureDocument): string | null {
  if (doc.source.kind !== "dom") return null;
  try {
    return new URL(doc.source.location).searchParams.get("id");
  } catch {
    return null;
  }
}

/**
 * Whether a story pattern names a story id. The pattern is a story id, or a title path whose last
 * segment is the story name (`Screens/Dashboard/Default`, `Components/Button/FocusVisible`), with
 * `*` matching anything (`Screens/*`). Title segments are sanitised as Storybook sanitises them;
 * the story name is first split at its capitals, as Storybook names an export.
 */
export function storyMatches(pattern: string, storyId: string | null): boolean {
  if (storyId === null) return false;
  const id = storyId.toLowerCase();
  if (pattern.includes("--") && !pattern.includes("/")) return globRegex(sanitiseId(pattern)).test(id);
  const segments = pattern.split("/").filter((s) => s !== "");
  const parts = segments.map((s, i) => {
    const named = i === segments.length - 1 && !s.includes("*") ? s.replace(/([a-z0-9])([A-Z])/g, "$1 $2") : s;
    return sanitise(named)
      .split("*")
      .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
  });
  return new RegExp(`^${parts.join("(?:-|--)")}$`).test(id);
}

function sanitiseId(id: string): string {
  return id.toLowerCase();
}

/**
 * A story named by the caller, as a story id: an id passes through; a title path
 * (`Screens/Dashboard/Default`) becomes `screens-dashboard--default`, the story name split at
 * its capitals as Storybook names an export.
 */
export function storyIdFromName(name: string): string {
  if (!name.includes("/")) return name.toLowerCase();
  const segments = name.split("/").filter((s) => s !== "");
  const story = segments.pop() ?? "";
  const title = segments.map(sanitise).join("-");
  return `${title}--${sanitise(story.replace(/([a-z0-9])([A-Z])/g, "$1 $2"))}`;
}

function globRegex(glob: string): RegExp {
  return new RegExp(`^${glob.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
}

// ---------------------------------------------------------------------------
// Selectors over captured elements
// ---------------------------------------------------------------------------

/** A selector could not be read; the entry cannot be measured. */
export class SelectorError extends Error {
  constructor(selector: string, reason: string) {
    super(`selector ${JSON.stringify(selector)}: ${reason}`);
    this.name = "SelectorError";
  }
}

interface Compound {
  tag: string | null;
  attrs: { name: string; value: string | null }[];
}

interface Complex {
  /** Compounds left to right, each with the combinator that joins it to the one before. */
  parts: { compound: Compound; combinator: " " | ">" | null }[];
}

/**
 * Parses the selector subset a capture can answer: tag names, `*`, attribute presence and
 * equality (`[data-slot=card]`, `[data-size="sm"]`), descendant and child combinators, and
 * selector lists. The attributes a capture records are `data-slot`, `data-ds-id`,
 * `data-ds-instance`, `data-dsrc`, `data-variant`, `data-size` and `role`. Classes, ids and
 * pseudo-classes are not recorded, so they are refused rather than guessed.
 */
export function parseSelector(selector: string): Complex[] {
  const list: Complex[] = [];
  for (const raw of selector.split(",")) {
    const s = raw.trim();
    if (s === "") throw new SelectorError(selector, "empty selector in the list");
    const parts: Complex["parts"] = [];
    let i = 0;
    let pending: " " | ">" | null = null;
    while (i < s.length) {
      const ch = s[i] as string;
      if (ch === " " || ch === ">") {
        let comb: " " | ">" = " ";
        while (i < s.length && ((s[i] as string) === " " || (s[i] as string) === ">")) {
          if (s[i] === ">") comb = ">";
          i++;
        }
        pending = comb;
        continue;
      }
      const compound: Compound = { tag: null, attrs: [] };
      const tag = /^(\*|[a-zA-Z][a-zA-Z0-9-]*)/.exec(s.slice(i));
      if (tag !== null) {
        compound.tag = tag[1] === "*" ? null : (tag[1] as string).toLowerCase();
        i += (tag[0] as string).length;
      }
      while (i < s.length && s[i] === "[") {
        const m = /^\[\s*([a-zA-Z][a-zA-Z0-9-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*)?\]/.exec(s.slice(i));
        if (m === null) throw new SelectorError(selector, `cannot read the attribute selector at "${s.slice(i)}"`);
        compound.attrs.push({ name: (m[1] as string).toLowerCase(), value: m[2] ?? m[3] ?? m[4] ?? null });
        i += (m[0] as string).length;
      }
      if (compound.tag === null && compound.attrs.length === 0 && tag === null) {
        throw new SelectorError(selector, `"${s.slice(i)}" uses syntax a capture cannot answer (classes, ids and pseudo-classes are not recorded)`);
      }
      if (i < s.length && s[i] !== " " && s[i] !== ">") {
        throw new SelectorError(selector, `"${s.slice(i)}" uses syntax a capture cannot answer (classes, ids and pseudo-classes are not recorded)`);
      }
      for (const a of compound.attrs) {
        if (!SELECTABLE_ATTRS.has(a.name)) throw new SelectorError(selector, `attribute ${a.name} is not recorded in a capture`);
      }
      parts.push({ compound, combinator: parts.length === 0 ? null : (pending ?? " ") });
      pending = null;
    }
    if (parts.length === 0) throw new SelectorError(selector, "empty selector");
    list.push({ parts });
  }
  return list;
}

const SELECTABLE_ATTRS = new Set(["data-slot", "data-ds-id", "data-ds-instance", "data-dsrc", "data-variant", "data-size", "role"]);

function attrValue(el: CaptureElement, name: string): string | null {
  switch (name) {
    case "data-slot":
      return el.slot;
    case "data-ds-id":
      return el.dsId;
    case "data-ds-instance":
      return el.dsInstance === null ? null : String(el.dsInstance);
    case "data-dsrc":
      return el.src;
    case "data-variant":
      return el.variant.variant ?? null;
    case "data-size":
      return el.variant.size ?? null;
    case "role":
      return el.role;
    default:
      return null;
  }
}

function matchesCompound(el: CaptureElement, c: Compound): boolean {
  if (c.tag !== null && el.tag.toLowerCase() !== c.tag) return false;
  return c.attrs.every((a) => {
    const v = attrValue(el, a.name);
    return a.value === null ? v !== null : v === a.value;
  });
}

function matchesComplex(el: CaptureElement, cx: Complex, tree: ElementTree, at: number = cx.parts.length - 1): boolean {
  const part = cx.parts[at] as Complex["parts"][number];
  if (!matchesCompound(el, part.compound)) return false;
  if (at === 0) return true;
  if (part.combinator === ">") {
    const parent = el.parent === null ? undefined : tree.byId.get(el.parent);
    return parent !== undefined && matchesComplex(parent, cx, tree, at - 1);
  }
  for (let p = el.parent; p !== null; ) {
    const pe = tree.byId.get(p);
    if (pe === undefined) return false;
    if (matchesComplex(pe, cx, tree, at - 1)) return true;
    p = pe.parent;
  }
  return false;
}

export function selectElements(elements: readonly CaptureElement[], selector: string): CaptureElement[] {
  const list = parseSelector(selector);
  const tree = elementTree(elements);
  return elements.filter((el) => list.some((cx) => matchesComplex(el, cx, tree)));
}

// ---------------------------------------------------------------------------
// G2: one component, one look
// ---------------------------------------------------------------------------

const INHERITED: ReadonlySet<string> = new Set(INHERITED_PROPERTIES);

/**
 * The pseudo-state a story applies to everything it renders: a story whose name is one of
 * `PSEUDO_STATE_STORIES` (`…--hover`, `…--focus-visible`). Null for any other story.
 */
export function pseudoStateOf(storyId: string | null): string | null {
  if (storyId === null) return null;
  const name = storyId.slice(storyId.lastIndexOf("--") + 2);
  const hit = PSEUDO_STATE_STORIES.find((p) => sanitise(p.story.replace(/([a-z0-9])([A-Z])/g, "$1 $2")) === name);
  return hit?.state ?? null;
}

/** An instance's G2 signature: its variant attributes, its rendered state, the story's pseudo-state. */
export function variantSignature(el: CaptureElement, pseudo: string | null): string {
  const parts = [
    ...Object.keys(el.variant)
      .sort()
      .map((k) => `${k}=${el.variant[k]}`),
    ...Object.keys(el.state)
      .sort()
      .map((k) => `${k}=${el.state[k]}`),
  ];
  if (pseudo !== null) parts.push(`pseudo=${pseudo}`);
  return parts.join(",");
}

/**
 * G2 across captures: every instance of one ds id with one variant signature renders the same
 * value for each property the component sets itself (`G2_PROPERTIES`). An inherited property
 * counts for an instance only where it differs from the instance's parent (the instance set it);
 * width, height and position are never compared. The expected value is the one most instances
 * share (ties: the first seen).
 */
export function consistencyFindings(captures: readonly NamedCapture[], links: LinksManifest | null): LayoutFinding[] {
  const resolve = dsIdResolver(links);
  type Instance = { c: NamedCapture; el: CaptureElement; parent: CaptureElement | null; dsId: string };
  const groups = new Map<string, Instance[]>();
  for (const c of captures) {
    const tree = elementTree(c.doc.elements);
    const pseudo = pseudoStateOf(c.story);
    for (const el of c.doc.elements) {
      if (!el.visible || el.owner === "app") continue;
      const dsId = resolve(el);
      if (dsId === null) continue;
      const key = `${dsId}\u0000${variantSignature(el, pseudo)}`;
      const list = groups.get(key) ?? [];
      list.push({ c, el, parent: el.parent === null ? null : (tree.byId.get(el.parent) ?? null), dsId });
      groups.set(key, list);
    }
  }
  const out: LayoutFinding[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    for (const prop of G2_PROPERTIES) {
      const counted = list.filter((i) => {
        const v = i.el.style[prop];
        if (v === undefined) return false;
        if (!INHERITED.has(prop)) return true;
        return i.parent === null || i.parent.style[prop] !== v;
      });
      if (counted.length < 2) continue;
      const mode = modeOf(counted, (i) => i.el.style[prop] as string, LAYOUT.tolerancePx);
      const reference = counted.find((i) => mode.members.has(i)) as Instance;
      for (const i of counted) {
        if (mode.members.has(i)) continue;
        const v = i.el.style[prop] as string;
        out.push(
          finding("G2", "component-inconsistent", `${i.dsId} renders ${prop} ${v} here and ${mode.value} elsewhere`, refOf(i.c, i.el, i.dsId), {
            element2: refOf(reference.c, reference.el, reference.dsId),
            measure: prop,
            measured: v,
            limit: mode.value,
          }),
        );
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// G1: declared expectations
// ---------------------------------------------------------------------------

export type EntryStatus = "pass" | "fail" | "not-applicable" | "error";

export interface EntryReport {
  index: number;
  entry: ExpectEntry;
  status: EntryStatus;
  /** How many values were measured for this entry. */
  measured: number;
  /** Why the entry could not be measured, when `status` is `error`. */
  reason: string | null;
}

export interface LintResult {
  entries: EntryReport[];
  findings: LayoutFinding[];
}

/** The allowed values of a scale; `rules.ts` owns every scale the schema accepts. */
function scaleValues(scale: ThemeScale): number[] {
  switch (scale) {
    case "theme.text":
      return TEXT_STEPS.map((s) => s.px);
    case "theme.weight":
      return FONT_WEIGHTS.map((w) => w.value);
    case "theme.spacing":
      return [...SPACING_PX];
  }
}

/** A theme name in an expectation, resolved for the measure: `sm` font-size → 14. */
function resolveExpected(measure: Measure, v: string | number): string | number {
  if (typeof v === "number") return v;
  if (measure === "font-size") {
    const step = TEXT_STEPS.find((s) => s.name === v);
    if (step !== undefined) return step.px;
  }
  if (measure === "font-weight") {
    const w = FONT_WEIGHTS.find((x) => x.name === v);
    if (w !== undefined) return w.value;
  }
  return v;
}

/** Whether a measured value meets an expectation; `null` when the expectation cannot be judged. */
function meets(entry: ExpectEntry, value: string | number, tolerance: number): { ok: boolean; limit: LayoutFinding["limit"] } | null {
  const e = entry.expect;
  if ("equals" in e) {
    const want = resolveExpected(entry.measure, e.equals);
    return { ok: sameValue(value, want, tolerance), limit: want };
  }
  if ("oneOf" in e) {
    const want = e.oneOf.map((v) => resolveExpected(entry.measure, v));
    return { ok: want.some((w) => sameValue(value, w, tolerance)), limit: want };
  }
  if ("subsetOf" in e) {
    const allowed = scaleValues(e.subsetOf);
    return { ok: allowed.some((w) => sameValue(value, w, tolerance)), limit: allowed };
  }
  const n = numeric(value);
  const limit = `${e.min ?? "-∞"}..${e.max ?? "∞"}`;
  if (n === null) return { ok: false, limit };
  const ok = (e.min === undefined || n >= e.min - tolerance) && (e.max === undefined || n <= e.max + tolerance);
  return { ok, limit };
}

interface Measurement {
  c: NamedCapture;
  el: CaptureElement;
  other: CaptureElement | null;
  dsId: string | null;
  value: string | number;
}

const BOX: ReadonlySet<string> = new Set<BoxField>(["x", "y", "width", "height"]);

function targetElements(target: ExpectTarget, measure: Measure, c: NamedCapture, resolve: (el: CaptureElement) => string | null): CaptureElement[] | null {
  if ("dsId" in target) {
    return c.doc.elements.filter((el) => {
      if (!el.visible || resolve(el) !== target.dsId) return false;
      return Object.entries(target.variant ?? {}).every(([k, v]) => el.variant[k] === v);
    });
  }
  if (!storyMatches(target.story, c.story)) return null;
  if ("selector" in target) return selectElements(c.doc.elements, target.selector).filter((el) => el.visible);
  const typographic = isProperty(measure) && INHERITED.has(measure);
  return c.doc.elements.filter((el) => el.visible && (!typographic || el.text !== null));
}

function measureAll(entry: ExpectEntry, c: NamedCapture, els: CaptureElement[], resolve: (el: CaptureElement) => string | null, relations: CaptureRelations): Measurement[] {
  const m = entry.measure;
  const set = new Set(els.map((e) => e.id));
  const byId = new Map(c.doc.elements.map((e) => [e.id, e]));
  if (m === "gap") {
    return relations.gaps
      .filter((g) => set.has(g.a) && set.has(g.b))
      .map((g) => ({ c, el: byId.get(g.b) as CaptureElement, other: byId.get(g.a) as CaptureElement, dsId: resolve(byId.get(g.b) as CaptureElement), value: g.value }));
  }
  if (m.startsWith("inset.")) {
    const side = m.slice("inset.".length) as "top" | "right" | "bottom" | "left";
    return relations.insets
      .filter((r) => set.has(r.child))
      .map((r) => ({ c, el: byId.get(r.child) as CaptureElement, other: byId.get(r.parent) ?? null, dsId: resolve(byId.get(r.child) as CaptureElement), value: r[side] }));
  }
  if (m === "align") {
    if (els.length < 2) return [];
    const shared = ALIGN_EDGES.filter((edge) => relations.alignments.some((a) => a.edge === edge && els.every((e) => a.members.includes(e.id))));
    const first = els[0] as CaptureElement;
    return [{ c, el: first, other: els[1] ?? null, dsId: resolve(first), value: shared.length === 0 ? "none" : shared.join(",") }];
  }
  if (BOX.has(m)) return els.map((el) => ({ c, el, other: null, dsId: resolve(el), value: el.box[m as BoxField] }));
  return els
    .filter((el) => el.style[m as Property] !== undefined)
    .map((el) => ({ c, el, other: null, dsId: resolve(el), value: el.style[m as Property] as string }));
}

/** `align` measures a list of shared edges; an expected edge passes when it is in the list. */
function meetsAlign(entry: ExpectEntry, value: string | number): { ok: boolean; limit: LayoutFinding["limit"] } | null {
  const edges = String(value).split(",");
  const e = entry.expect;
  if ("equals" in e) return { ok: edges.includes(String(e.equals)), limit: e.equals };
  if ("oneOf" in e) return { ok: e.oneOf.some((v) => edges.includes(String(v))), limit: e.oneOf };
  return null;
}

/**
 * G1 over captures: each expectation measured on every element its target selects. A `dsId`
 * target is looked for in every capture; a `story` target only in captures of a matching story.
 * An entry whose story is among the captures but whose selector selects nothing is a finding
 * (the expected element is gone); an entry with no matching capture or instance is
 * `not-applicable`. A scale the theme must supply (radius, shadow, font, colour) is `error`.
 */
export function lintExpectations(captures: readonly NamedCapture[], expect: ExpectFile, links: LinksManifest | null): LintResult {
  const resolve = dsIdResolver(links);
  const relationsOf = new Map(captures.map((c) => [c, deriveRelations(c.doc.elements)]));
  const entries: EntryReport[] = [];
  const findings: LayoutFinding[] = [];

  expect.entries.forEach((entry, index) => {
    const tolerance = entry.tolerancePx ?? LAYOUT.tolerancePx;
    let measuredCount = 0;
    let failed = false;
    let applicable = false;
    let error: string | null = null;
    for (const c of captures) {
      let els: CaptureElement[] | null;
      try {
        els = targetElements(entry.target, entry.measure, c, resolve);
      } catch (e) {
        if (e instanceof SelectorError) {
          error = e.message;
          break;
        }
        throw e;
      }
      if (els === null) continue;
      if ("dsId" in entry.target && els.length === 0) continue;
      applicable = true;
      const measurements = measureAll(entry, c, els, resolve, relationsOf.get(c) as CaptureRelations);
      if (measurements.length === 0) {
        failed = true;
        const anchor = els[0] ?? c.doc.elements[0];
        if (anchor === undefined) continue;
        findings.push(
          finding("G1", "target-not-found", `entry ${index}: ${describeTarget(entry.target)} gives no ${entry.measure} to measure`, refOf(c, anchor, resolve(anchor)), {
            measure: entry.measure,
            measured: null,
            limit: describeExpect(entry),
          }),
        );
        continue;
      }
      for (const m of measurements) {
        measuredCount++;
        const verdict = entry.measure === "align" ? meetsAlign(entry, m.value) : meets(entry, m.value, tolerance);
        if (verdict === null) {
          error = `${describeExpect(entry)} needs the project theme, which layout.ts does not read; verify.ts checks it`;
          break;
        }
        if (verdict.ok) continue;
        failed = true;
        findings.push(
          finding("G1", "expected-value", `entry ${index}: ${describeTarget(entry.target)} ${entry.measure} is ${m.value}, expected ${describeExpect(entry)}`, refOf(c, m.el, m.dsId), {
            element2: m.other === null ? null : refOf(c, m.other, resolve(m.other)),
            measure: entry.measure,
            measured: m.value,
            limit: verdict.limit,
          }),
        );
      }
      if (error !== null) break;
    }
    const status: EntryStatus = error !== null ? "error" : !applicable ? "not-applicable" : failed ? "fail" : "pass";
    entries.push({ index, entry, status, measured: measuredCount, reason: error });
  });
  return { entries, findings };
}

function describeTarget(t: ExpectTarget): string {
  if ("dsId" in t) {
    const v = Object.entries(t.variant ?? {})
      .map(([k, val]) => `${k}=${val}`)
      .join(",");
    return v === "" ? t.dsId : `${t.dsId}[${v}]`;
  }
  return "selector" in t ? `${t.story} ${t.selector}` : t.story;
}

function describeExpect(entry: ExpectEntry): string {
  const e = entry.expect;
  if ("equals" in e) return String(e.equals);
  if ("oneOf" in e) return `one of ${e.oneOf.join(", ")}`;
  if ("subsetOf" in e) return `within ${e.subsetOf}`;
  return `${e.min ?? "-∞"}..${e.max ?? "∞"}`;
}
