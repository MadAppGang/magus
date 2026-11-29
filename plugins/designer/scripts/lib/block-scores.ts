/**
 * Block-level visual scores in the style of Design2Code (Si et al. 2024): how many blocks of the
 * reference found a partner, and for the matched ones how close their text, position and colour
 * are. Plus the block cost that drives the matching itself.
 *
 * Why block scores beside pixels and SSIM: pixel metrics cannot tell "the button moved" from "the
 * button is gone and another appeared". Matching blocks first and scoring the pairs separates the
 * two: a missing block lowers `blockMatch`, a moved one lowers `position`, reworded text lowers
 * `text`, a recoloured one lowers `colour`. Each score names one kind of failure.
 *
 * Block cost (lower is a better match):
 *
 *     cost = 0.5·(1 − Dice(text)) + 0.3·d + 0.2·[roleA ≠ roleB]
 *
 * where `d` is the distance between box centres divided by the reference viewport diagonal,
 * clamped to [0, 1]. Text dominates so that a long move of unique text (Dice 1, same role) costs
 * at most 0.3 and is reported as a move, not as one block missing and another extra. Pairs costing
 * more than {@link BLOCK_MATCH_MAX_COST} stay unmatched.
 */

import { deltaE2000Css, tryParseCssColour } from "./ciede2000";
import { assignWithThreshold } from "./hungarian";
import type { Box } from "./ssim";

/** A block on one side of a comparison. */
export interface ScoreBlock {
  readonly id: string;
  /** Border box in CSS px, page coordinates. */
  readonly box: Box;
  /** Visible text; empty for an image or a decorative block. */
  readonly text: string;
  /** ARIA role, or tag name when there is no role. Compared for equality only. */
  readonly role: string;
  /** Text colour as a CSS colour string, when known. Pairs lacking one are left out of `colour`. */
  readonly colour?: string;
}

/** Width and height in CSS px. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/** A matched pair: indexes into the reference and implementation block arrays. */
export interface BlockPair {
  readonly ref: number;
  readonly impl: number;
}

/** A matched pair with its block cost, as {@link matchBlocks} returns it. */
export interface CostedPair extends BlockPair {
  readonly cost: number;
}

export interface BlockMatchResult {
  readonly pairs: readonly CostedPair[];
  /** Reference blocks with no partner (missing from the implementation). */
  readonly missing: readonly number[];
  /** Implementation blocks with no partner (extra in the implementation). */
  readonly extra: readonly number[];
}

/**
 * The block scores written to `comparison.json` `scores.blocks`. Each score is in [0, 1], 1 best;
 * `text`, `position` and `colour` are null when there is nothing to average.
 */
export interface BlockScores {
  /** Area of matched blocks (both sides) over the area of all blocks (both sides). */
  readonly blockMatch: number;
  /** Mean over pairs of 1 − max(|Δx|/W, |Δy|/H) on box centres, W×H the reference page. */
  readonly position: number | null;
  /** Mean over pairs of the bigram Dice similarity of their text. */
  readonly text: number | null;
  /** Mean over pairs with colours on both sides of max(0, 1 − ΔE00/100). */
  readonly colour: number | null;
  readonly matched: number;
  readonly missing: number;
  readonly extra: number;
}

/** Above this block cost two blocks are not considered the same block. */
export const BLOCK_MATCH_MAX_COST = 0.8;

/** Weights of the block cost terms: text, centre distance, role mismatch. */
export const BLOCK_COST_WEIGHTS = { text: 0.5, distance: 0.3, role: 0.2 } as const;

function assertFinite(v: number, name: string): void {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new TypeError(`${name} must be a finite number, got ${String(v)}`);
}

function assertBox(box: Box, name: string): void {
  if (box === null || typeof box !== "object") throw new TypeError(`${name} must be a box object`);
  assertFinite(box.x, `${name}.x`);
  assertFinite(box.y, `${name}.y`);
  assertFinite(box.width, `${name}.width`);
  assertFinite(box.height, `${name}.height`);
  if (box.width < 0 || box.height < 0) throw new RangeError(`${name} has a negative width or height`);
}

function assertSize(size: Size, name: string): void {
  if (size === null || typeof size !== "object") throw new TypeError(`${name} must be {width, height}`);
  assertFinite(size.width, `${name}.width`);
  assertFinite(size.height, `${name}.height`);
  if (size.width <= 0 || size.height <= 0) throw new RangeError(`${name} must have a positive width and height`);
}

function assertBlock(block: ScoreBlock, name: string): void {
  if (block === null || typeof block !== "object") throw new TypeError(`${name} must be a block object`);
  assertBox(block.box, `${name}.box`);
  if (typeof block.text !== "string") throw new TypeError(`${name}.text must be a string`);
  if (typeof block.role !== "string") throw new TypeError(`${name}.role must be a string`);
  if (block.colour !== undefined && typeof block.colour !== "string") throw new TypeError(`${name}.colour must be a string`);
}

/** Collapses whitespace runs and trims, so layout-only whitespace differences do not count. */
function normaliseText(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Sørensen–Dice similarity of two strings over their character bigrams (as multisets).
 *
 * Bigrams rather than single characters, because "Edit" and "tide" share every letter yet are
 * different labels. Whitespace is normalised; case is kept, since a case change is a visible
 * change. Both empty → 1. Strings too short to have a bigram compare by equality.
 */
export function diceSimilarity(a: string, b: string): number {
  if (typeof a !== "string" || typeof b !== "string") throw new TypeError("diceSimilarity expects two strings");
  const x = normaliseText(a);
  const y = normaliseText(b);
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const grams = new Map<string, number>();
  for (let i = 0; i < x.length - 1; i++) {
    const g = x.slice(i, i + 2);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < y.length - 1; i++) {
    const g = y.slice(i, i + 2);
    const n = grams.get(g) ?? 0;
    if (n > 0) {
      overlap++;
      grams.set(g, n - 1);
    }
  }
  return (2 * overlap) / (x.length - 1 + (y.length - 1));
}

function centre(box: Box): { cx: number; cy: number } {
  return { cx: box.x + box.width / 2, cy: box.y + box.height / 2 };
}

/**
 * Distance between the box centres divided by the viewport diagonal, clamped to [0, 1]. Dividing
 * by the diagonal makes the term independent of the page size the cost was computed on.
 */
export function centreDistance(a: Box, b: Box, viewport: Size): number {
  assertBox(a, "a");
  assertBox(b, "b");
  assertSize(viewport, "viewport");
  const ca = centre(a);
  const cb = centre(b);
  const d = Math.hypot(ca.cx - cb.cx, ca.cy - cb.cy) / Math.hypot(viewport.width, viewport.height);
  return Math.min(1, Math.max(0, d));
}

/** Block cost `0.5·(1 − Dice(text)) + 0.3·d + 0.2·[role differs]`, in [0, 1]. */
export function blockCost(ref: ScoreBlock, impl: ScoreBlock, viewport: Size): number {
  assertBlock(ref, "ref");
  assertBlock(impl, "impl");
  const w = BLOCK_COST_WEIGHTS;
  return (
    w.text * (1 - diceSimilarity(ref.text, impl.text)) +
    w.distance * centreDistance(ref.box, impl.box, viewport) +
    w.role * (ref.role === impl.role ? 0 : 1)
  );
}

/**
 * Optimal one-to-one matching of reference blocks to implementation blocks by block cost, leaving
 * a block unmatched rather than pairing it above `maxCost`.
 *
 * This is one matching pass over one set of candidates. Narrowing the candidates first (identity
 * by design id, then matching only within matched sections) is the caller's job; it keeps repeated
 * labels in different sections from being paired with each other.
 */
export function matchBlocks(
  ref: readonly ScoreBlock[],
  impl: readonly ScoreBlock[],
  viewport: Size,
  maxCost: number = BLOCK_MATCH_MAX_COST,
): BlockMatchResult {
  if (!Array.isArray(ref) || !Array.isArray(impl)) throw new TypeError("ref and impl must be arrays of blocks");
  assertSize(viewport, "viewport");
  ref.forEach((b, i) => assertBlock(b, `ref[${i}]`));
  impl.forEach((b, i) => assertBlock(b, `impl[${i}]`));
  const cost = ref.map((r) => impl.map((m) => blockCost(r, m, viewport)));
  const result = assignWithThreshold(cost, maxCost);
  return {
    pairs: result.pairs.map((p) => ({ ref: p.row, impl: p.col, cost: p.cost })),
    missing: result.unmatchedRows,
    extra: result.unmatchedCols,
  };
}

const area = (b: ScoreBlock): number => b.box.width * b.box.height;
const mean = (xs: readonly number[]): number | null => (xs.length === 0 ? null : xs.reduce((s, v) => s + v, 0) / xs.length);

/**
 * Design2Code-style scores for a set of matched pairs.
 *
 * `page` is the reference page size the position score normalises by (the full document, not the
 * viewport, so a block's vertical position is relative to the whole page). Pairs must be
 * one-to-one and index into `ref` and `impl`. `blockMatch` with no blocks on either side is 1:
 * nothing was missed.
 */
export function blockScores(
  ref: readonly ScoreBlock[],
  impl: readonly ScoreBlock[],
  pairs: readonly BlockPair[],
  page: Size,
): BlockScores {
  if (!Array.isArray(ref) || !Array.isArray(impl) || !Array.isArray(pairs)) {
    throw new TypeError("ref, impl and pairs must be arrays");
  }
  assertSize(page, "page");
  ref.forEach((b, i) => assertBlock(b, `ref[${i}]`));
  impl.forEach((b, i) => assertBlock(b, `impl[${i}]`));

  const usedRef = new Set<number>();
  const usedImpl = new Set<number>();
  for (const p of pairs) {
    if (!Number.isInteger(p.ref) || p.ref < 0 || p.ref >= ref.length) throw new RangeError(`pair ref index ${p.ref} out of range`);
    if (!Number.isInteger(p.impl) || p.impl < 0 || p.impl >= impl.length) throw new RangeError(`pair impl index ${p.impl} out of range`);
    if (usedRef.has(p.ref)) throw new RangeError(`ref block ${p.ref} appears in more than one pair`);
    if (usedImpl.has(p.impl)) throw new RangeError(`impl block ${p.impl} appears in more than one pair`);
    usedRef.add(p.ref);
    usedImpl.add(p.impl);
  }

  const totalArea = ref.reduce((s, b) => s + area(b), 0) + impl.reduce((s, b) => s + area(b), 0);
  let matchedArea = 0;
  const textScores: number[] = [];
  const positionScores: number[] = [];
  const colourScores: number[] = [];
  for (const p of pairs) {
    const r = ref[p.ref]!;
    const m = impl[p.impl]!;
    matchedArea += area(r) + area(m);
    textScores.push(diceSimilarity(r.text, m.text));
    const cr = centre(r.box);
    const cm = centre(m.box);
    const dx = Math.abs(cr.cx - cm.cx) / page.width;
    const dy = Math.abs(cr.cy - cm.cy) / page.height;
    positionScores.push(Math.max(0, 1 - Math.max(dx, dy)));
    if (r.colour !== undefined && m.colour !== undefined) {
      // An unparseable colour leaves the pair out of the colour mean instead of guessing.
      if (tryParseCssColour(r.colour) && tryParseCssColour(m.colour)) {
        colourScores.push(Math.max(0, 1 - deltaE2000Css(r.colour, m.colour) / 100));
      }
    }
  }

  // Zero-area blocks on both sides: fall back to counting blocks so the score stays meaningful.
  const blockMatch =
    totalArea > 0
      ? matchedArea / totalArea
      : ref.length + impl.length === 0
        ? 1
        : (2 * pairs.length) / (ref.length + impl.length);

  return {
    blockMatch,
    position: mean(positionScores),
    text: mean(textScores),
    colour: mean(colourScores),
    matched: pairs.length,
    missing: ref.length - pairs.length,
    extra: impl.length - pairs.length,
  };
}
