/**
 * Recursive XY-cut page segmentation (Nagy and Seth 1984) over a greyscale or binary image.
 *
 * Why: a PNG reference has no DOM, so there are no landmarks to split the page into sections and
 * no elements to match. XY-cut recovers both from pixels alone: whitespace runs that cross a region
 * from edge to edge separate it, first into horizontal bands (header, hero, footer), then within
 * each band into columns, and so on down to blocks that contain no clean cut. The result is
 * approximate by nature; callers label it as such.
 *
 * Foreground: a pixel is foreground when it differs from the background value by more than
 * `tolerance`. The background defaults to the most frequent value in the image, which for a UI
 * screenshot is the page colour. For a binary mask pass `background: 0, tolerance: 0`.
 *
 * Cut order: at every node a horizontal cut (a run of empty rows) is tried first and a vertical cut
 * (a run of empty columns) only when no horizontal cut exists, so the first level always yields
 * reading-order bands. Every node's box is trimmed to the tight bounding box of its foreground.
 */

import type { Box, GreyImage } from "./ssim";

export interface XyCutOptions {
  /** Background value. Default: the most frequent value in the image (rounded to an integer). */
  readonly background?: number;
  /** A pixel is foreground when |value − background| > tolerance. Default 8 (of 255). */
  readonly tolerance?: number;
  /** Minimum run of empty rows that splits a region into bands. Default 8 px. */
  readonly minGapY?: number;
  /** Minimum run of empty columns that splits a region into columns. Default 8 px. */
  readonly minGapX?: number;
  /** Leaves whose width or height is below this are dropped as noise. Default 1 (keep all). */
  readonly minBlockSize?: number;
  /** Recursion depth limit; a node at this depth becomes a leaf. Default 32. */
  readonly maxDepth?: number;
}

/** One node of the cut tree. `cut` says how its children were split; leaves have `cut: null`. */
export interface XyNode {
  readonly box: Box;
  readonly depth: number;
  readonly cut: "horizontal" | "vertical" | null;
  readonly children: readonly XyNode[];
}

export interface XyCutResult {
  /** The root, trimmed to all foreground; null when the image has no foreground at all. */
  readonly root: XyNode | null;
  /** Top-level horizontal bands, top to bottom. The root itself when it has no horizontal cut. */
  readonly bands: readonly Box[];
  /** Leaf blocks in reading order (top to bottom, then left to right within a cut). */
  readonly blocks: readonly Box[];
  /** The background value used. */
  readonly background: number;
}

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function positiveInt(value: number | undefined, fallback: number, name: string, min: number): number {
  const v = value ?? fallback;
  if (!Number.isInteger(v) || v < min) throw new RangeError(`${name} must be an integer ≥ ${min}, got ${String(v)}`);
  return v;
}

/** Most frequent value, rounded to an integer. Ties go to the smallest value (deterministic). */
function modeValue(data: ArrayLike<number>): number {
  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i++) {
    const v = Math.round(data[i]!);
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  let best = 0;
  let bestCount = -1;
  for (const [v, c] of counts) {
    if (c > bestCount || (c === bestCount && v < best)) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

/** Splits [start, end) at every run of zeros in `profile` of length ≥ minGap; returns non-empty spans. */
function spansBetweenGaps(profile: Int32Array, start: number, end: number, minGap: number): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let spanStart = -1;
  let zeros = 0;
  for (let i = start; i < end; i++) {
    if (profile[i - start]! > 0) {
      if (spanStart < 0) {
        spanStart = i;
      } else if (zeros >= minGap) {
        spans.push([spanStart, i - zeros]);
        spanStart = i;
      }
      zeros = 0;
    } else if (spanStart >= 0) {
      zeros++;
    }
  }
  if (spanStart >= 0) spans.push([spanStart, end - zeros]);
  return spans;
}

/**
 * Segments an image by recursive XY-cut into bands and blocks.
 *
 * Deterministic: the same image and options always give the same tree.
 */
export function xyCut(image: GreyImage, options: XyCutOptions = {}): XyCutResult {
  if (image === null || typeof image !== "object") throw new TypeError("image must be an object");
  const { width, height, data } = image;
  if (!Number.isInteger(width) || width <= 0) throw new RangeError(`image.width must be a positive integer, got ${width}`);
  if (!Number.isInteger(height) || height <= 0) throw new RangeError(`image.height must be a positive integer, got ${height}`);
  if (data === null || typeof data !== "object" || data.length !== width * height) {
    throw new RangeError(`image.data must hold width×height = ${width * height} values`);
  }
  const tolerance = options.tolerance ?? 8;
  if (typeof tolerance !== "number" || !Number.isFinite(tolerance) || tolerance < 0) {
    throw new RangeError(`tolerance must be a finite number ≥ 0, got ${String(tolerance)}`);
  }
  if (options.background !== undefined && !Number.isFinite(options.background)) {
    throw new RangeError(`background must be a finite number, got ${String(options.background)}`);
  }
  const minGapY = positiveInt(options.minGapY, 8, "minGapY", 1);
  const minGapX = positiveInt(options.minGapX, 8, "minGapX", 1);
  const minBlockSize = positiveInt(options.minBlockSize, 1, "minBlockSize", 1);
  const maxDepth = positiveInt(options.maxDepth, 32, "maxDepth", 0);

  const background = options.background ?? modeValue(data);
  const fg = new Uint8Array(width * height);
  for (let i = 0; i < fg.length; i++) fg[i] = Math.abs(data[i]! - background) > tolerance ? 1 : 0;

  const rowProfile = (r: Rect): Int32Array => {
    const p = new Int32Array(r.y1 - r.y0);
    for (let y = r.y0; y < r.y1; y++) {
      let n = 0;
      const base = y * width;
      for (let x = r.x0; x < r.x1; x++) n += fg[base + x]!;
      p[y - r.y0] = n;
    }
    return p;
  };
  const colProfile = (r: Rect): Int32Array => {
    const p = new Int32Array(r.x1 - r.x0);
    for (let y = r.y0; y < r.y1; y++) {
      const base = y * width;
      for (let x = r.x0; x < r.x1; x++) p[x - r.x0] = p[x - r.x0]! + fg[base + x]!;
    }
    return p;
  };

  /** Tight bounding box of the foreground in `r`, or null when it has none. */
  const trim = (r: Rect): Rect | null => {
    const rows = spansBetweenGaps(rowProfile(r), r.y0, r.y1, Number.MAX_SAFE_INTEGER);
    const cols = spansBetweenGaps(colProfile(r), r.x0, r.x1, Number.MAX_SAFE_INTEGER);
    const row = rows[0];
    const col = cols[0];
    if (!row || !col) return null;
    return { x0: col[0], y0: row[0], x1: col[1], y1: row[1] };
  };

  const toBox = (r: Rect): Box => ({ x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0 });
  const blocks: Box[] = [];

  const build = (r: Rect, depth: number): XyNode => {
    if (depth < maxDepth) {
      const rowSpans = spansBetweenGaps(rowProfile(r), r.y0, r.y1, minGapY);
      let cut: "horizontal" | "vertical" | null = null;
      let parts: Rect[] = [];
      if (rowSpans.length > 1) {
        cut = "horizontal";
        parts = rowSpans.map(([y0, y1]) => ({ x0: r.x0, y0, x1: r.x1, y1 }));
      } else {
        const colSpans = spansBetweenGaps(colProfile(r), r.x0, r.x1, minGapX);
        if (colSpans.length > 1) {
          cut = "vertical";
          parts = colSpans.map(([x0, x1]) => ({ x0, y0: r.y0, x1, y1: r.y1 }));
        }
      }
      if (cut !== null) {
        const children: XyNode[] = [];
        for (const part of parts) {
          const t = trim(part);
          if (t) children.push(build(t, depth + 1));
        }
        return { box: toBox(r), depth, cut, children };
      }
    }
    if (r.x1 - r.x0 >= minBlockSize && r.y1 - r.y0 >= minBlockSize) blocks.push(toBox(r));
    return { box: toBox(r), depth, cut: null, children: [] };
  };

  const whole = trim({ x0: 0, y0: 0, x1: width, y1: height });
  if (whole === null) return { root: null, bands: [], blocks: [], background };
  const root = build(whole, 0);
  const bands = root.cut === "horizontal" ? root.children.map((c) => c.box) : [root.box];
  return { root, bands, blocks, background };
}
