#!/usr/bin/env bun
/**
 * reference.ts — turns a PNG reference into a `capture.json` with approximate geometry.
 *
 * A raster has no DOM, so boxes are recovered from pixels and are never exact:
 * `source.approximate` is true, `source.tolerancePx` records how far a box may sit from the
 * element it stands for (`REFERENCE` in `lib/measure-contract.ts`), and comparisons cap the
 * geometry they derive from it at WARN.
 *
 * Sources (`source.kind`):
 *   - `png-ocr` (default): recursive XY-cut segmentation (`lib/xycut.ts`) into painted surfaces
 *     (a background or border that differs from its parent; segmented inside, border peeled) and
 *     ink (text, icons, rules on the parent's background). OCR (tesseract.js, optional) then
 *     reads text lines from a polarity-normalised copy, so light text on a dark surface is read
 *     too, and each line is attached to the ink it covers. Without OCR every `text` is null and
 *     `source.text` is `not-scored`: "text not scored".
 *   - `codia`: Codia's Visual Struct tree (`lib/codia.ts`). Only with `--codia` AND the
 *     `CODIA_API_KEY` environment variable; `--codia-response FILE` maps a saved response
 *     instead, with no key and no network.
 *
 * Elements carry no `PROPERTIES` values beyond what Codia reports (none for `png-ocr`).
 * Sections are the image's XY-cut bands. Relations come from the boxes (`lib/layout.ts`).
 * Nothing here makes a network call except `--codia`; OCR reads its language data from the
 * plugin data directory (`doctor.ts --fix` installs it).
 *
 * Usage:
 *   bun scripts/reference.ts <image.png|.jpg|.webp> --out DIR [--dpr N] [--viewport WxH]
 *       [--color-scheme light|dark] [--contract capture.json] [--ocr auto|on|off]
 *       [--codia | --codia-response FILE]
 *   bun scripts/reference.ts --help
 *
 * Output: `DIR/capture.json` (`designer.capture/1`, validated before it is written),
 * `DIR/screenshot.png` (the input's bytes when it is a PNG), and with Codia
 * `DIR/codia-response.json`. A JSON summary goes to stdout.
 *
 * Exit codes: 0 written; 1 bad arguments; 2 could not read the reference (input, Codia, or a
 * missing dependency; nothing written).
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { readSidecar } from "./lib/capture-policy.ts";
import { CODIA_KEY_ENV, CodiaError, mapCodiaResponse, requestCodia } from "./lib/codia.ts";
import { loadSharp, loadTesseract, type TesseractModule } from "./lib/deps.ts";
import { deriveRelations } from "./lib/layout.ts";
import { CAPTURE, REFERENCE, type ColorScheme } from "./lib/measure-contract.ts";
import {
  SchemaError,
  readDocument,
  serialiseDocument,
  type Box,
  type CaptureContractRecord,
  type CaptureDocument,
  type CaptureElement,
  type CaptureSection,
  type SourceKind,
  type TextSource,
} from "./lib/schema.ts";
import { toLuma, type GreyImage } from "./lib/ssim.ts";
import { xyCut } from "./lib/xycut.ts";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

export class ReferenceFailure extends Error {
  constructor(
    readonly code: "INPUT" | "RUNTIME" | "WRITE",
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ReferenceFailure";
  }
}

// ---------------------------------------------------------------------------
// Pixels
// ---------------------------------------------------------------------------

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Raster {
  /** Image px. */
  width: number;
  height: number;
  /** Luma 0–255, row-major. */
  grey: Float64Array;
}

function crop(r: Raster, rect: Rect): GreyImage & { data: Float64Array } {
  const width = rect.x1 - rect.x0;
  const height = rect.y1 - rect.y0;
  const data = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    const src = (rect.y0 + y) * r.width + rect.x0;
    data.set(r.grey.subarray(src, src + width), y * width);
  }
  return { width, height, data };
}

/** Modal rounded luma of `rect`, and the share of its pixels within `tolerance` of it. */
function modeOf(r: Raster, rect: Rect, tolerance: number): { mode: number; share: number } {
  const counts = new Uint32Array(256);
  let n = 0;
  for (let y = rect.y0; y < rect.y1; y++) {
    for (let x = rect.x0; x < rect.x1; x++) {
      counts[Math.max(0, Math.min(255, Math.round(r.grey[y * r.width + x]!)))]!++;
      n++;
    }
  }
  let mode = 0;
  for (let v = 1; v < 256; v++) if (counts[v]! > counts[mode]!) mode = v;
  let near = 0;
  for (let v = Math.max(0, Math.ceil(mode - tolerance)); v <= Math.min(255, Math.floor(mode + tolerance)); v++) near += counts[v]!;
  return { mode, share: n === 0 ? 0 : near / n };
}

/** Share of a row or column segment that differs from `bg` by more than `tolerance`. */
function lineShare(r: Raster, rect: Rect, axis: "row" | "col", at: number, bg: number, tolerance: number): number {
  let fg = 0;
  let n = 0;
  if (axis === "row") {
    for (let x = rect.x0; x < rect.x1; x++, n++) if (Math.abs(r.grey[at * r.width + x]! - bg) > tolerance) fg++;
  } else {
    for (let y = rect.y0; y < rect.y1; y++, n++) if (Math.abs(r.grey[y * r.width + at]! - bg) > tolerance) fg++;
  }
  return n === 0 ? 0 : fg / n;
}

/** Peels border rows and columns (mostly unlike the surface's own background) off each edge. */
function peelBorder(r: Raster, rect: Rect, bg: number): Rect {
  const t = REFERENCE.inkTolerance;
  const inner = { ...rect };
  for (let i = 0; i < REFERENCE.maxBorderPx && inner.y1 - inner.y0 > 2 && lineShare(r, inner, "row", inner.y0, bg, t) >= 0.5; i++) inner.y0++;
  for (let i = 0; i < REFERENCE.maxBorderPx && inner.y1 - inner.y0 > 2 && lineShare(r, inner, "row", inner.y1 - 1, bg, t) >= 0.5; i++) inner.y1--;
  for (let i = 0; i < REFERENCE.maxBorderPx && inner.x1 - inner.x0 > 2 && lineShare(r, inner, "col", inner.x0, bg, t) >= 0.5; i++) inner.x0++;
  for (let i = 0; i < REFERENCE.maxBorderPx && inner.x1 - inner.x0 > 2 && lineShare(r, inner, "col", inner.x1 - 1, bg, t) >= 0.5; i++) inner.x1--;
  return inner;
}

// ---------------------------------------------------------------------------
// Segmentation: a tree of surfaces and ink
// ---------------------------------------------------------------------------

interface Node {
  tag: "page" | "surface" | "ink" | "text";
  /** Image px. */
  rect: Rect;
  /** The background this node's children sit on (surfaces and the page). */
  bg: number | null;
  children: Node[];
  text: string | null;
  /** Image px. */
  baseline: number | null;
  /** Rounded-corner remnants found inside a surface (image px); blanked before OCR. */
  remnants: Rect[];
  /** A surface's box with its border peeled (image px); null for other nodes and the page. */
  inner: Rect | null;
}

function node(tag: Node["tag"], rect: Rect, bg: number | null): Node {
  return { tag, rect, bg, children: [], text: null, baseline: null, remnants: [], inner: null };
}

/**
 * A rounded-corner remnant inside a surface: a block that touches two edges meeting at a
 * corner of the region, is at most `maxCornerPx` in one dimension (a pill's end cap spans the
 * full height), and whose pixel at that corner is the background outside the surface. It is
 * that background and the border's curve showing through, not content. (A stripe or icon in
 * the corner has its own colour there.)
 */
function isCornerRemnant(r: Raster, rect: Rect, region: Rect, outerBg: number): boolean {
  if (Math.min(rect.x1 - rect.x0, rect.y1 - rect.y0) > REFERENCE.maxCornerPx) return false;
  const x = rect.x0 === region.x0 ? region.x0 : rect.x1 === region.x1 ? region.x1 - 1 : null;
  const y = rect.y0 === region.y0 ? region.y0 : rect.y1 === region.y1 ? region.y1 - 1 : null;
  if (x === null || y === null) return false;
  return Math.abs(r.grey[y * r.width + x]! - outerBg) <= REFERENCE.inkTolerance;
}

/**
 * Clears what a rounded shape leaves inside its own box: from every pixel on the region's edge
 * within a corner zone (`maxCornerPx` of both a left/right and a top/bottom edge), the
 * 8-connected run of pixels unlike the surface background, kept inside the corner zones, is
 * set to that background. A pill's end caps run the full height and sit closer to its text
 * than the XY-cut gap, so without this they merge with the text into one block. Content is
 * separated from the edge by padding and is not reached. Returns the cleared boxes (image px).
 */
function clearCornerZones(image: GreyImage & { data: Float64Array }, bg: number, offset: Rect): Rect[] {
  const { width, height, data } = image;
  const size = REFERENCE.maxCornerPx;
  const t = REFERENCE.inkTolerance;
  const inZone = (x: number, y: number): boolean => (x < size || x >= width - size) && (y < size || y >= height - size);
  const boxes = new Map<number, Rect>();
  const zoneOf = (x: number, y: number): number => (x < width / 2 ? 0 : 1) + (y < height / 2 ? 0 : 2);
  const stack: number[] = [];
  for (let x = 0; x < width; x++) stack.push(x, 0, x, height - 1);
  for (let y = 0; y < height; y++) stack.push(0, y, width - 1, y);
  while (stack.length > 0) {
    const y = stack.pop()!;
    const x = stack.pop()!;
    if (x < 0 || y < 0 || x >= width || y >= height || !inZone(x, y)) continue;
    const i = y * width + x;
    if (Math.abs(data[i]! - bg) <= t) continue;
    data[i] = bg;
    const z = zoneOf(x, y);
    const b = boxes.get(z);
    if (b === undefined) boxes.set(z, { x0: x, y0: y, x1: x + 1, y1: y + 1 });
    else Object.assign(b, { x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x + 1), y1: Math.max(b.y1, y + 1) });
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx !== 0 || dy !== 0) stack.push(x + dx, y + dy);
  }
  return [...boxes.values()].map((b) => ({ x0: offset.x0 + b.x0, y0: offset.y0 + b.y0, x1: offset.x0 + b.x1, y1: offset.y0 + b.y1 }));
}

function leafRects(r: Raster, region: Rect, bg: number, surface: Node | null): Rect[] {
  if (region.x1 - region.x0 < 1 || region.y1 - region.y0 < 1) return [];
  const image = crop(r, region);
  if (surface !== null) surface.remnants.push(...clearCornerZones(image, bg, region));
  const result = xyCut(image, {
    background: bg,
    tolerance: REFERENCE.inkTolerance,
    minGapX: REFERENCE.minGapPx,
    minGapY: REFERENCE.minGapPx,
  });
  return result.blocks.map((b) => ({ x0: region.x0 + b.x, y0: region.y0 + b.y, x1: region.x0 + b.x + b.width, y1: region.y0 + b.y + b.height }));
}

/** `outerBg`: the background around `parent` when it is a surface; null for the page. */
function segment(r: Raster, parent: Node, region: Rect, depth: number, outerBg: number | null): void {
  const bg = parent.bg as number;
  for (const rect of leafRects(r, region, bg, parent.tag === "surface" ? parent : null)) {
    if (outerBg !== null && isCornerRemnant(r, rect, region, outerBg)) {
      parent.remnants.push(rect);
      continue;
    }
    const { mode, share } = modeOf(r, rect, REFERENCE.inkTolerance);
    // A surface is painted (its own background differs from the parent's) or outlined (a
    // border on all four sides around the parent's own background, as a white card on a white
    // page). Either way it is segmented inside, against its own background.
    const painted = Math.abs(mode - bg) > REFERENCE.inkTolerance && share >= REFERENCE.surfaceShare;
    const inner = peelBorder(r, rect, mode);
    const outlined =
      share >= REFERENCE.surfaceShare && inner.x0 > rect.x0 && inner.y0 > rect.y0 && inner.x1 < rect.x1 && inner.y1 < rect.y1 &&
      rect.x1 - rect.x0 > 2 * REFERENCE.maxBorderPx && rect.y1 - rect.y0 > 2 * REFERENCE.maxBorderPx;
    if ((painted || outlined) && depth < REFERENCE.maxSurfaceDepth) {
      const surface = node("surface", rect, mode);
      surface.inner = inner;
      parent.children.push(surface);
      segment(r, surface, inner, depth + 1, bg);
    } else {
      parent.children.push(node("ink", rect, null));
    }
  }
}

function* walk(node: Node, depth = 0): Generator<{ node: Node; depth: number; parent: Node | null }> {
  yield { node, depth, parent: null };
  for (const child of node.children) {
    for (const item of walk(child, depth + 1)) yield item.parent === null ? { ...item, parent: node } : item;
  }
}

// ---------------------------------------------------------------------------
// OCR
// ---------------------------------------------------------------------------

/** OCR runs on an upscaled copy: small UI text reads far better at 2 image px per CSS px. */
function ocrScaleFor(dpr: number): number {
  return Math.max(1, Math.round(2 / dpr));
}

export interface OcrLine {
  text: string;
  confidence: number;
  /** Image px. */
  rect: Rect;
  /** Image px. */
  baseline: number;
}

/**
 * The mean luma distance of a surface's ink from its background, over the pixels of its ink
 * children that differ from it; 255 when it has no ink child.
 */
function inkContrast(r: Raster, s: Node): number {
  const bg = s.bg as number;
  let sum = 0;
  let n = 0;
  for (const child of s.children) {
    if (child.tag !== "ink") continue;
    for (let y = child.rect.y0; y < child.rect.y1; y++) {
      for (let x = child.rect.x0; x < child.rect.x1; x++) {
        const d = Math.abs(r.grey[y * r.width + x]! - bg);
        if (d > REFERENCE.inkTolerance) {
          sum += d;
          n++;
        }
      }
    }
  }
  return n === 0 ? 255 : Math.max(sum / n, REFERENCE.inkTolerance + 1);
}

/**
 * Black ink on white paper everywhere, whatever the surface: each pixel becomes its distance
 * from its innermost surface's background, scaled by that surface's ink contrast, so white text
 * on a red badge and grey text on a white card both read as dark text on white. Tesseract misses
 * light-on-dark text otherwise. Border rings and rounded-corner remnants are blank.
 */
function polarityNormalised(r: Raster, root: Node): Uint8Array {
  const bgOf = new Float64Array(r.width * r.height);
  const gainOf = new Float64Array(r.width * r.height);
  const blank = new Uint8Array(r.width * r.height);
  const fill = (target: Float64Array | Uint8Array, rect: Rect, value: number): void => {
    for (let y = rect.y0; y < rect.y1; y++) target.fill(value, y * r.width + rect.x0, y * r.width + rect.x1);
  };
  const surfaces = [...walk(root)].filter((w) => w.node.bg !== null).sort((a, b) => a.depth - b.depth);
  for (const { node: s } of surfaces) {
    fill(bgOf, s.rect, s.bg as number);
    fill(gainOf, s.rect, 255 / inkContrast(r, s));
    if (s.inner !== null) {
      fill(blank, s.rect, 1);
      fill(blank, s.inner, 0);
    }
  }
  const out = new Uint8Array(r.width * r.height);
  for (let i = 0; i < out.length; i++) {
    out[i] = blank[i] === 1 ? 255 : 255 - Math.min(255, Math.round(Math.abs(r.grey[i]! - bgOf[i]!) * gainOf[i]!));
  }
  for (const { node: s } of surfaces) for (const rect of s.remnants) fill(out, rect, 255);
  return out;
}

async function recognise(tesseract: TesseractModule, langPath: string, r: Raster, root: Node, dpr: number): Promise<OcrLine[]> {
  const sharp = await loadSharp();
  const scale = ocrScaleFor(dpr);
  const png = await sharp(Buffer.from(polarityNormalised(r, root)), { raw: { width: r.width, height: r.height, channels: 1 } })
    .resize(r.width * scale, r.height * scale, { kernel: "lanczos3" })
    .png()
    .toBuffer();
  const worker = await tesseract.createWorker("eng", tesseract.OEM.LSTM_ONLY, {
    langPath,
    cacheMethod: "none",
    gzip: true,
    errorHandler: () => {},
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT, user_defined_dpi: "144" });
    const { data } = await worker.recognize(png, {}, { blocks: true, text: false });
    const lines: OcrLine[] = [];
    for (const block of data.blocks ?? []) {
      for (const paragraph of block.paragraphs) {
        for (const line of paragraph.lines) {
          // Words below the confidence floor are dropped one by one (a checkbox read as "VV]"
          // beside its label), and the line's box shrinks to the words kept.
          const words = line.words.filter((w) => w.text.trim() !== "" && w.confidence >= REFERENCE.ocrMinConfidence);
          const text = words.map((w) => w.text.trim()).join(" ");
          if (text === "") continue;
          lines.push({
            text,
            confidence: Math.round(Math.min(...words.map((w) => w.confidence))),
            rect: {
              x0: Math.min(...words.map((w) => w.bbox.x0)) / scale,
              y0: Math.min(...words.map((w) => w.bbox.y0)) / scale,
              x1: Math.max(...words.map((w) => w.bbox.x1)) / scale,
              y1: Math.max(...words.map((w) => w.bbox.y1)) / scale,
            },
            baseline: (line.baseline.y0 + line.baseline.y1) / 2 / scale,
          });
        }
      }
    }
    return lines;
  } finally {
    await worker.terminate();
  }
}

function centreIn(rect: Rect, outer: Rect, pad: number): boolean {
  const cx = (rect.x0 + rect.x1) / 2;
  const cy = (rect.y0 + rect.y1) / 2;
  return cx >= outer.x0 - pad && cx <= outer.x1 + pad && cy >= outer.y0 - pad && cy <= outer.y1 + pad;
}

/**
 * Attaches each OCR line to the ink it covers: the first covered ink node becomes a `text`
 * node spanning every covered ink box. A line covering no ink names the ink block that holds
 * its centre (text beside an icon in one block), keeping that block's box. A line touching no
 * ink at all is dropped: segmentation finds every mark on the page, so such a line was read
 * from something that is not ink (a rounded corner of a dark surface, inverted). Returns the
 * number of lines attached.
 */
function attachLines(root: Node, lines: readonly OcrLine[]): number {
  const pad = REFERENCE.pngTolerancePx;
  let attached = 0;
  for (const line of lines) {
    const covered: { node: Node; parent: Node }[] = [];
    let holder: Node | null = null;
    for (const { node, parent } of walk(root)) {
      if (node.tag !== "ink" || parent === null) continue;
      if (centreIn(node.rect, line.rect, pad)) covered.push({ node, parent });
      else if (holder === null && centreIn(line.rect, node.rect, 0)) holder = node;
    }
    const first = covered[0];
    if (first === undefined) {
      if (holder !== null) {
        Object.assign(holder, { tag: "text", text: line.text, baseline: line.baseline });
        attached++;
      }
      continue;
    }
    attached++;
    const rect = { ...first.node.rect };
    for (const { node, parent } of covered.slice(1)) {
      rect.x0 = Math.min(rect.x0, node.rect.x0);
      rect.y0 = Math.min(rect.y0, node.rect.y0);
      rect.x1 = Math.max(rect.x1, node.rect.x1);
      rect.y1 = Math.max(rect.y1, node.rect.y1);
      parent.children.splice(parent.children.indexOf(node), 1);
    }
    Object.assign(first.node, { tag: "text", rect, text: line.text, baseline: line.baseline });
  }
  return attached;
}

// ---------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function toBox(rect: Rect, dpr: number): Box {
  return { x: round3(rect.x0 / dpr), y: round3(rect.y0 / dpr), width: round3((rect.x1 - rect.x0) / dpr), height: round3((rect.y1 - rect.y0) / dpr) };
}

function byReadingOrder(a: Node, b: Node): number {
  return a.rect.y0 - b.rect.y0 || a.rect.x0 - b.rect.x0;
}

/** The segmentation tree as capture elements, depth first in reading order. */
export function elementsFromTree(root: Node, dpr: number): CaptureElement[] {
  const out: CaptureElement[] = [];
  const emit = (node: Node, parent: string | null, path: string): void => {
    const id = `e${out.length}`;
    out.push({
      id,
      parent,
      path,
      tag: node.tag,
      role: null,
      name: null,
      text: node.text,
      box: toBox(node.rect, dpr),
      dsId: null,
      dsInstance: null,
      slot: null,
      src: null,
      owner: null,
      variant: {},
      state: {},
      visible: true,
      baseline: node.baseline === null ? null : round3(node.baseline / dpr),
      style: {},
    });
    const seen = new Map<string, number>();
    for (const child of [...node.children].sort(byReadingOrder)) {
      const nth = (seen.get(child.tag) ?? 0) + 1;
      seen.set(child.tag, nth);
      emit(child, id, `${path} > ${child.tag}:nth-of-type(${nth})`);
    }
  };
  emit(root, null, "page");
  return out;
}

// ---------------------------------------------------------------------------
// The reference
// ---------------------------------------------------------------------------

export interface ReferenceContract {
  viewport: { width: number; height: number };
  dpr: number;
  colorScheme: ColorScheme;
  reducedMotion: CaptureContractRecord["reducedMotion"];
  fullPage: boolean;
  settleMs: number;
}

export type ReferenceSource =
  | { kind: "png-ocr"; ocr: "auto" | "on" | "off" }
  | { kind: "codia"; response: { file: string } | { key: string } };

export interface ReferenceRequest {
  image: string;
  outDir: string;
  /** Null: derive the viewport from the image (width ÷ dpr; height up to the contract's). */
  contract: Omit<ReferenceContract, "viewport"> & { viewport: ReferenceContract["viewport"] | null };
  source: ReferenceSource;
}

export interface ReferenceResult {
  document: CaptureDocument;
  path: string;
  notes: string[];
  ocr: { used: boolean; lines: number; dropped: number; reason: string | null };
}

function viewportFor(width: number, height: number, req: ReferenceRequest): { width: number; height: number } {
  const { dpr } = req.contract;
  const cssW = width / dpr;
  const cssH = height / dpr;
  if (!Number.isInteger(cssW) || !Number.isInteger(cssH)) {
    throw new ReferenceFailure("INPUT", `the image is ${width}×${height} px, which is not a whole number of CSS px at dpr ${dpr}`);
  }
  const vp = req.contract.viewport ?? { width: cssW, height: Math.min(cssH, CAPTURE.viewport.height) };
  if (vp.width !== cssW) throw new ReferenceFailure("INPUT", `the image is ${cssW} CSS px wide at dpr ${dpr}; the contract's viewport is ${vp.width}`);
  if (req.contract.fullPage ? cssH < vp.height : cssH !== vp.height) {
    throw new ReferenceFailure("INPUT", `the image is ${cssH} CSS px tall at dpr ${dpr}; a ${req.contract.fullPage ? "full-page" : "viewport"} capture at viewport height ${vp.height} cannot be`);
  }
  return vp;
}

export async function buildReference(req: ReferenceRequest): Promise<ReferenceResult> {
  if (!existsSync(req.image) || !statSync(req.image).isFile()) throw new ReferenceFailure("INPUT", `no such file: ${req.image}`);
  const ext = extname(req.image).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(ext)) throw new ReferenceFailure("INPUT", `unsupported file type ${ext || "(none)"}: expected .png, .jpg, .jpeg or .webp`);
  const input = readFileSync(req.image);

  const sharp = await loadSharp();
  let decoded: { data: Buffer; info: { width: number; height: number; channels: number } };
  let png: Buffer;
  try {
    decoded = await sharp(input).flatten({ background: "#ffffff" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    png = ext === ".png" ? input : await sharp(input).png().toBuffer();
  } catch (e) {
    throw new ReferenceFailure("INPUT", `cannot decode ${req.image}: ${(e as Error).message}`, { cause: e });
  }
  const { width, height } = decoded.info;
  const dpr = req.contract.dpr;
  const viewport = viewportFor(width, height, req);
  const luma = toLuma(decoded.data, width, height, 3);
  const raster: Raster = { width, height, grey: luma.data as Float64Array };

  const notes: string[] = [];
  const ocr = { used: false, lines: 0, dropped: 0, reason: null as string | null };
  let elements: CaptureElement[];
  let text: TextSource;
  let tolerancePx: number;
  let codiaRaw: unknown = null;

  const pageMode = modeOf(raster, { x0: 0, y0: 0, x1: width, y1: height }, REFERENCE.inkTolerance).mode;
  const root = node("page", { x0: 0, y0: 0, x1: width, y1: height }, pageMode);

  switch (req.source.kind) {
    case "png-ocr": {
      segment(raster, root, root.rect, 0, null);
      tolerancePx = REFERENCE.pngTolerancePx;
      if (req.source.ocr === "off") {
        ocr.reason = "--ocr off";
      } else {
        const loaded = await loadTesseract();
        if (loaded.module === null) {
          if (req.source.ocr === "on") throw new ReferenceFailure("RUNTIME", `--ocr on, but OCR is unavailable: ${loaded.reason}. Run: bun "${join(import.meta.dir, "doctor.ts")}" --fix`);
          ocr.reason = loaded.reason;
        } else {
          let lines: OcrLine[];
          try {
            lines = await recognise(loaded.module, loaded.langPath, raster, root, dpr);
          } catch (e) {
            throw new ReferenceFailure("RUNTIME", `OCR failed: ${(e as Error).message ?? String(e)}`, { cause: e });
          }
          ocr.used = true;
          ocr.lines = attachLines(root, lines);
          ocr.dropped = lines.length - ocr.lines;
        }
      }
      text = ocr.used ? "ocr" : "not-scored";
      if (!ocr.used) notes.push(`text not scored: ${ocr.reason}`);
      elements = elementsFromTree(root, dpr);
      break;
    }
    case "codia": {
      const response = req.source.response;
      if ("file" in response) {
        try {
          codiaRaw = JSON.parse(readFileSync(response.file, "utf8")) as unknown;
        } catch (e) {
          throw new ReferenceFailure("INPUT", `--codia-response ${response.file}: ${(e as Error).message}`, { cause: e });
        }
      } else {
        notes.push("sent the image to Codia (--codia with CODIA_API_KEY)");
        codiaRaw = await requestCodia(png, response.key);
      }
      elements = mapCodiaResponse(codiaRaw, { width: width / dpr, height: height / dpr });
      text = "codia";
      ocr.reason = "not run: Codia supplies the text";
      tolerancePx = REFERENCE.codiaTolerancePx;
      break;
    }
    default: {
      const never: never = req.source;
      throw new ReferenceFailure("INPUT", `unknown reference source ${JSON.stringify(never)}`);
    }
  }

  const bands = xyCut({ width, height, data: raster.grey }, { tolerance: REFERENCE.inkTolerance }).bands;
  const sections: CaptureSection[] = bands.map((b, i) => ({
    id: `s${i}`,
    kind: "xy-band",
    role: null,
    name: null,
    box: { x: b.x / dpr, y: b.y / dpr, width: b.width / dpr, height: b.height / dpr },
  }));

  const sidecar = readSidecar(req.image);
  if (sidecar.error !== null) throw new ReferenceFailure("INPUT", sidecar.error);

  mkdirSync(req.outDir, { recursive: true });
  const screenshotPath = join(req.outDir, "screenshot.png");
  const kind: SourceKind = req.source.kind;
  const doc: CaptureDocument = {
    schema: "designer.capture/1",
    source: {
      kind,
      location: resolve(req.image),
      // A raster runs nothing and loads nothing: there is no page to trust.
      trust: "offline",
      provenance: sidecar.sidecar,
      approximate: true,
      tolerancePx,
      text,
    },
    contract: {
      viewport,
      dpr,
      fullPage: req.contract.fullPage,
      colorScheme: req.contract.colorScheme,
      reducedMotion: req.contract.reducedMotion,
      animations: "disabled",
      settleMs: req.contract.settleMs,
      captureEngine: "none",
      documentHeight: height / dpr,
      fontFamilies: [],
      fontsReady: true,
      screenshotSha256: createHash("sha256").update(png).digest("hex"),
    },
    screenshot: screenshotPath,
    sections,
    elements,
    relations: deriveRelations(elements),
    axe: null,
    blockedRequests: [],
  };

  let serialised: string;
  try {
    serialised = serialiseDocument("capture", doc);
  } catch (e) {
    throw new ReferenceFailure("RUNTIME", `reference failed its own schema: ${(e as Error).message}`, { cause: e });
  }
  const capturePath = join(req.outDir, "capture.json");
  try {
    writeFileSync(screenshotPath, png);
    if (codiaRaw !== null) writeFileSync(join(req.outDir, "codia-response.json"), `${JSON.stringify(codiaRaw, null, 2)}\n`);
    writeFileSync(capturePath, serialised);
  } catch (e) {
    throw new ReferenceFailure("WRITE", `cannot write to ${req.outDir}: ${(e as Error).message}`, { cause: e });
  }
  return { document: doc, path: capturePath, notes, ocr };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `reference.ts — a PNG reference as capture.json with approximate geometry

Usage:
  bun scripts/reference.ts <image.png|.jpg|.webp> --out DIR [options]

Options:
  --dpr N                     image px per CSS px; default ${CAPTURE.dpr}
  --viewport WxH              default: image width ÷ dpr × min(image height ÷ dpr, ${CAPTURE.viewport.height})
  --color-scheme light|dark   default ${CAPTURE.colorScheme}
  --contract FILE             take viewport, dpr, colour scheme and full-page from a capture.json
  --ocr auto|on|off           default auto: OCR when tesseract.js and its language data are
                              installed, else "text not scored"; on: fail when unavailable
  --codia                     structure from Codia's API; needs ${CODIA_KEY_ENV}; sends the image to Codia
  --codia-response FILE       map a saved Codia response (no key, no network)

Writes DIR/capture.json and DIR/screenshot.png; prints a JSON summary.
Exit codes: 0 written; 1 bad arguments; 2 could not read the reference.
`;

function print(code: number, payload: Record<string, unknown>): number {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  return code;
}

async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        out: { type: "string" },
        dpr: { type: "string" },
        viewport: { type: "string" },
        "color-scheme": { type: "string" },
        contract: { type: "string" },
        ocr: { type: "string" },
        codia: { type: "boolean" },
        "codia-response": { type: "string" },
      },
    });
  } catch (e) {
    process.stderr.write(`reference.ts: ${(e as Error).message}\n\n${HELP}`);
    return 1;
  }
  const { values, positionals } = parsed;
  if (values.help === true) {
    process.stdout.write(HELP);
    return 0;
  }
  const image = positionals[0];
  if (image === undefined || positionals.length > 1 || values.out === undefined) {
    process.stderr.write(`reference.ts: expected one image and --out DIR\n\n${HELP}`);
    return 1;
  }
  const ocrMode = values.ocr ?? "auto";
  if (ocrMode !== "auto" && ocrMode !== "on" && ocrMode !== "off") {
    process.stderr.write("reference.ts: --ocr must be auto, on or off\n");
    return 1;
  }
  if (values.codia === true && values["codia-response"] !== undefined) {
    process.stderr.write("reference.ts: --codia and --codia-response are exclusive\n");
    return 1;
  }
  const usesCodia = values.codia === true || values["codia-response"] !== undefined;
  if (usesCodia && values.ocr !== undefined) {
    process.stderr.write("reference.ts: --ocr applies to png-ocr references only, not Codia\n");
    return 1;
  }

  let source: ReferenceSource;
  if (values.codia === true) {
    const key = env[CODIA_KEY_ENV];
    if (key === undefined || key.trim() === "") {
      // Refused before anything is read or sent: no network without the user's key.
      return print(2, { status: "error", code: "INPUT", message: `--codia needs the ${CODIA_KEY_ENV} environment variable; nothing was sent` });
    }
    source = { kind: "codia", response: { key } };
  } else if (values["codia-response"] !== undefined) {
    source = { kind: "codia", response: { file: resolve(values["codia-response"]) } };
  } else {
    source = { kind: "png-ocr", ocr: ocrMode };
  }

  const contract: ReferenceRequest["contract"] = {
    viewport: null,
    dpr: CAPTURE.dpr,
    colorScheme: CAPTURE.colorScheme,
    reducedMotion: CAPTURE.reducedMotion,
    fullPage: CAPTURE.fullPage,
    settleMs: CAPTURE.settleMs,
  };
  if (values.contract !== undefined) {
    try {
      const ref = await readDocument(resolve(values.contract), "capture");
      Object.assign(contract, {
        viewport: { ...ref.contract.viewport },
        dpr: ref.contract.dpr,
        colorScheme: ref.contract.colorScheme,
        reducedMotion: ref.contract.reducedMotion,
        fullPage: ref.contract.fullPage,
        settleMs: ref.contract.settleMs,
      });
    } catch (e) {
      const message = e instanceof SchemaError ? e.message : (e as Error).message;
      return print(2, { status: "error", code: "INPUT", message: `--contract: ${message}` });
    }
  }
  if (values.viewport !== undefined) {
    const m = /^(\d+)x(\d+)$/.exec(values.viewport);
    if (m === null || Number(m[1]) < 1 || Number(m[2]) < 1) {
      process.stderr.write("reference.ts: --viewport must be WxH, e.g. 1440x900\n");
      return 1;
    }
    contract.viewport = { width: Number(m[1]), height: Number(m[2]) };
  }
  if (values.dpr !== undefined) {
    const dpr = Number(values.dpr);
    if (!Number.isFinite(dpr) || dpr <= 0) {
      process.stderr.write("reference.ts: --dpr must be a positive number\n");
      return 1;
    }
    contract.dpr = dpr;
  }
  if (values["color-scheme"] !== undefined) {
    if (values["color-scheme"] !== "light" && values["color-scheme"] !== "dark") {
      process.stderr.write("reference.ts: --color-scheme must be light or dark\n");
      return 1;
    }
    contract.colorScheme = values["color-scheme"];
  }

  try {
    const result = await buildReference({ image: resolve(image), outDir: resolve(values.out), contract, source });
    const d = result.document;
    return print(0, {
      status: "ok",
      capture: result.path,
      screenshot: d.screenshot,
      kind: d.source.kind,
      approximate: d.source.approximate,
      tolerancePx: d.source.tolerancePx,
      text: d.source.text,
      ocr: result.ocr,
      elements: d.elements.length,
      sections: d.sections.length,
      notes: result.notes,
    });
  } catch (e) {
    if (e instanceof ReferenceFailure) return print(2, { status: "error", code: e.code, message: e.message });
    if (e instanceof CodiaError) return print(2, { status: "error", code: e.code, message: e.message });
    return print(2, { status: "error", code: "RUNTIME", message: (e as Error).message });
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2), process.env));
}
