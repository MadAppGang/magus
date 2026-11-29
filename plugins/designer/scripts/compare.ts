#!/usr/bin/env bun
/**
 * compare.ts — measures how an implementation differs from a reference, and writes
 * `comparison.json` (`designer.comparison/1`) on every exit.
 *
 * Three calls:
 *
 *   Capture pair (exact or approximate geometry, from capture.ts / reference.ts):
 *     bun scripts/compare.ts --ref ref/capture.json --impl impl/capture.json --output DIR
 *         [--masks masks.json | --masks '<json>'] [--threshold 0.1]
 *   Image pair (pixels only; both images are fitted into --width x --height):
 *     bun scripts/compare.ts --ref ref.png --impl impl.png --output DIR
 *         [--width 1440] [--height 900] [--masks …] [--threshold 0.1]
 *   Single image (no reference; severity from axe and the judge):
 *     bun scripts/compare.ts --single capture.json|image.png [--judge judge/merged.json] --output DIR
 *
 * A capture pair is checked against the capture contract first: any `REFUSE_ON` field that
 * differs (viewport width or height, pixel ratio, colour scheme, full page), or masks covering
 * more than `MASK_CAP` of the page, refuses the comparison. Otherwise it measures the pixel diff,
 * SSIM per section, block matching (design id, then sections, then Hungarian within matched
 * sections, then the leftovers), and one delta row per differing `PROPERTIES` value or box field
 * of a matched pair that the row's own cause does not already explain (see `explainPosition` and
 * `explainSize`), plus missing and extra blocks and the document height.
 *
 * A capture with approximate geometry (`png-ocr`, `codia` from reference.ts) is matched by box
 * overlap instead of role (`matchApproximate`), its text runs compared by left text edge and
 * baseline rather than by box, every geometry difference within its `source.tolerancePx` dropped,
 * and, when either side's `source.text` is `not-scored`, text left out of rows, block matching and
 * `scores.blocks.text` (`approximateDeltaRows`).
 *
 * Artifacts in DIR: `comparison.json`, `diff.png` (pixel diff), `side-by-side.png` (reference |
 * implementation | diff, marks outlined, a header band carrying a per-run code), `crops/<mark>.png`
 * (each marked element, reference beside implementation). The run code is drawn only into the
 * composite; `comparison.json` records its sha256 and nothing else does.
 *
 * Masks: `[{x, y, width, height, reason?}]` — CSS px in page coordinates for a capture pair,
 * pixels of the fitted image for an image pair.
 *
 * Exit codes: 0 compared (`status: ok`); 1 error (`status: error`: bad input, decode, diff, write
 * or runtime failure); 2 refused (`status: refused`), or a dependency is missing (`status: error`,
 * code RUNTIME, naming `doctor.ts --fix`). `comparison.json` is written to DIR on every exit
 * once DIR is known, and printed to stdout.
 */

import { createHash, randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  BLOCK_COST_WEIGHTS,
  BLOCK_MATCH_MAX_COST,
  blockScores,
  centreDistance,
  diceSimilarity,
  matchBlocks,
  type BlockPair,
  type ScoreBlock,
} from "./lib/block-scores.ts";
import { ciede2000, tryParseCssColour, xyzToLab, type Xyz } from "./lib/ciede2000.ts";
import { fixCommand, loadPixelmatch, loadSharp, type SharpModule } from "./lib/deps.ts";
import { assignWithThreshold } from "./lib/hungarian.ts";
import {
  CALIBRATED,
  CAPTURE,
  CRITICAL_ON,
  INHERITED_PROPERTIES,
  LAYOUT,
  MASK_CAP,
  PIXEL_MATCH_THRESHOLD,
  PROPERTIES,
  SINGLE,
  THRESHOLDS,
  capApproximate,
  contractMismatches,
  maxSeverity,
  pixelSeverity,
  severityRank,
  ssimSeverity,
  warnFailSeverity,
  type Property,
  type Severity,
  type ThresholdKey,
} from "./lib/measure-contract.ts";
import { TOKEN_MATCH_DELTA_E } from "./lib/rules.ts";
import {
  EXACT_SOURCE_KINDS,
  SchemaError,
  readDocument,
  serialiseDocument,
  type AxeImpact,
  type CaptureDocument,
  type CaptureElement,
  type CaptureSection,
  type ComparisonDocument,
  type ComparisonErrorCode,
  type Delta,
  type DeltaProperty,
  type JudgeDocument,
} from "./lib/schema.ts";
import { ssimBySection, toLuma, type Section } from "./lib/ssim.ts";
import { xyCut } from "./lib/xycut.ts";

// ---------------------------------------------------------------------------
// Constants (rendering only; every threshold comes from measure-contract.ts)
// ---------------------------------------------------------------------------

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".tiff", ".avif"]);
const MAX_IMAGE_WIDTH = 3840;
const MAX_IMAGE_HEIGHT = 2160;
/** CSS px of context around a marked element in its crop. */
const CROP_PAD = 24;
/** Gap between the reference and implementation halves of a crop, image px. */
const CROP_GAP = 16;
/** Height of the composite's header band, image px. */
const BAND_HEIGHT = 200;
/** Characters of the run code: no 0/O, 1/I/L, so a reader cannot confuse them. */
const RUN_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const RUN_CODE_LENGTH = 6;
const MARK_COLOUR = "#e0115f";
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 } as const;

// ---------------------------------------------------------------------------
// Errors and the result document
// ---------------------------------------------------------------------------

/** A failure with the `comparison.json` error code it is reported under. */
export class CompareFailure extends Error {
  constructor(
    readonly code: ComparisonErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CompareFailure";
  }
}

type Mode = ComparisonDocument["mode"];
type Mismatch = NonNullable<ComparisonDocument["refused"]>["mismatches"][number];

function scaleEcho(): Record<string, unknown> {
  return { ...THRESHOLDS, criticalOn: CRITICAL_ON, maskCap: MASK_CAP, single: SINGLE };
}

function emptyDocument(mode: Mode): ComparisonDocument {
  return {
    schema: "designer.comparison/1",
    mode,
    status: "ok",
    error: null,
    refused: null,
    scores: { pixel: null, ssim: null, blocks: null },
    deltas: [],
    documentHeight: null,
    severity: null,
    severityBasis: null,
    severityReasons: [],
    scale: scaleEcho(),
    calibrated: CALIBRATED,
    geometry: null,
    artifacts: { diff: null, sideBySide: null, sideBySideCodeSha256: null, crops: [] },
  };
}

function errorDocument(mode: Mode, code: ComparisonErrorCode, message: string): ComparisonDocument {
  return { ...emptyDocument(mode), status: "error", error: { code, message: message.length > 0 ? message : "unknown error" } };
}

function refusedDocument(mode: Mode, mismatches: Mismatch[]): ComparisonDocument {
  return { ...emptyDocument(mode), status: "refused", refused: { mismatches } };
}

/** Where `comparison.json` goes once known, and whether this run has written it. */
const run = { outputDir: null as string | null, mode: "compare" as Mode, written: false };

function exitCodeFor(doc: ComparisonDocument): number {
  if (doc.status === "ok") return 0;
  if (doc.status === "refused") return 2;
  return 1;
}

/** Validate, write `DIR/comparison.json`, print it. Returns false when the file could not be written. */
function emitDocument(doc: ComparisonDocument): boolean {
  run.written = true;
  let text: string;
  try {
    text = serialiseDocument("comparison", doc);
  } catch (e) {
    // A document that fails its own schema is a bug here; report it as such, never write it.
    const fallback = errorDocument(doc.mode, "RUNTIME", `internal: comparison.json failed validation: ${(e as Error).message}`);
    text = serialiseDocument("comparison", fallback);
  }
  process.stdout.write(text);
  if (run.outputDir === null) return false;
  try {
    mkdirSync(run.outputDir, { recursive: true });
    writeFileSync(join(run.outputDir, "comparison.json"), text);
    return true;
  } catch (e) {
    process.stderr.write(`ERROR: cannot write ${join(run.outputDir, "comparison.json")}: ${(e as Error).message}\n`);
    return false;
  }
}

/**
 * Any exit that has not written a result yet — a dependency loader exiting 2 naming
 * `doctor.ts --fix`, or an unexpected `process.exit` — still leaves a valid comparison.json.
 */
process.on("exit", (code) => {
  if (run.written || run.outputDir === null) return;
  const message =
    code === 2
      ? `a dependency is missing or does not load. Run: ${fixCommand()}`
      : `compare.ts exited with code ${code} before writing a result`;
  emitDocument(errorDocument(run.mode, "RUNTIME", message));
});

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

const HELP = `compare.ts — measured comparison of an implementation against a reference

Usage:
  bun scripts/compare.ts --ref ref/capture.json --impl impl/capture.json --output DIR [--masks FILE|JSON] [--threshold 0.1]
  bun scripts/compare.ts --ref ref.png --impl impl.png --output DIR [--width 1440] [--height 900] [--masks FILE|JSON] [--threshold 0.1]
  bun scripts/compare.ts --single capture.json|image.png [--judge judge/merged.json] --output DIR
  bun scripts/compare.ts --help

Writes DIR/comparison.json (designer.comparison/1) on every exit, plus diff.png, side-by-side.png
and crops/<mark>.png when a pair was compared.

Exit codes: 0 compared; 1 error; 2 refused (contract mismatch or masks over the cap), or a
dependency is missing (named with the doctor.ts --fix command).
`;

export interface Mask {
  x: number;
  y: number;
  width: number;
  height: number;
  reason?: string;
}

interface CliOptions {
  ref: string | null;
  impl: string | null;
  single: string | null;
  judge: string | null;
  width: number;
  height: number;
  threshold: number;
  masks: Mask[];
}

function parseIntArg(name: string, raw: string | undefined, fallback: number, max: number): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(n) || n < 1 || n > max) {
    throw new CompareFailure("INPUT", `--${name} must be an integer between 1 and ${max}, got ${JSON.stringify(raw)}`);
  }
  return n;
}

export function parseMasks(raw: string | undefined): Mask[] {
  if (raw === undefined) return [];
  let text = raw.trim();
  if (!text.startsWith("[") && !text.startsWith("{")) {
    if (!existsSync(text)) throw new CompareFailure("INPUT", `--masks file not found: ${text}`);
    text = readFileSync(text, "utf8");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CompareFailure("INPUT", "--masks must be a valid JSON array");
  }
  if (!Array.isArray(parsed)) throw new CompareFailure("INPUT", "--masks must be a JSON array");
  return parsed.map((m: unknown, i) => {
    const r = m as Record<string, unknown> | null;
    const ok =
      r !== null &&
      typeof r === "object" &&
      (["x", "y", "width", "height"] as const).every((k) => typeof r[k] === "number" && Number.isFinite(r[k])) &&
      (r.width as number) >= 0 &&
      (r.height as number) >= 0;
    if (!ok) throw new CompareFailure("INPUT", `Mask at index ${i} must have numeric x, y, width, height (width and height ≥ 0)`);
    const mask: Mask = { x: r.x as number, y: r.y as number, width: r.width as number, height: r.height as number };
    if (typeof r.reason === "string") mask.reason = r.reason;
    return mask;
  });
}

function parseCli(argv: string[]): CliOptions | "help" {
  // Find the output directory and mode before strict parsing, so even a bad flag is written.
  argv.forEach((a, i) => {
    if (a === "--output" && argv[i + 1] !== undefined) run.outputDir = resolve(argv[i + 1]!);
    else if (a.startsWith("--output=") && a.length > "--output=".length) run.outputDir = resolve(a.slice("--output=".length));
    if (a === "--single" || a.startsWith("--single=")) run.mode = "single";
  });
  let values: Record<string, string | boolean | undefined>;
  try {
    values = parseArgs({
      args: argv,
      options: {
        ref: { type: "string" },
        impl: { type: "string" },
        single: { type: "string" },
        judge: { type: "string" },
        output: { type: "string" },
        width: { type: "string" },
        height: { type: "string" },
        threshold: { type: "string" },
        masks: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    }).values;
  } catch (e) {
    throw new CompareFailure("INPUT", (e as Error).message);
  }
  if (values.help === true) return "help";
  // The output directory is known before anything else is checked, so every later failure is written.
  if (typeof values.output === "string" && values.output.length > 0) run.outputDir = resolve(values.output);
  if (typeof values.single === "string") run.mode = "single";

  const str = (k: string): string | null => (typeof values[k] === "string" ? (values[k] as string) : null);
  const width = parseIntArg("width", str("width") ?? undefined, CAPTURE.viewport.width, MAX_IMAGE_WIDTH);
  const height = parseIntArg("height", str("height") ?? undefined, CAPTURE.viewport.height, MAX_IMAGE_HEIGHT);
  const thresholdRaw = str("threshold");
  const threshold = thresholdRaw === null ? PIXEL_MATCH_THRESHOLD : Number(thresholdRaw);
  if (thresholdRaw !== null && (thresholdRaw.trim() === "" || !Number.isFinite(threshold) || threshold < 0 || threshold > 1)) {
    throw new CompareFailure("INPUT", `--threshold must be a number between 0.0 and 1.0, got ${JSON.stringify(thresholdRaw)}`);
  }
  const masks = parseMasks(str("masks") ?? undefined);

  const opts: CliOptions = { ref: str("ref"), impl: str("impl"), single: str("single"), judge: str("judge"), width, height, threshold, masks };
  if (opts.single !== null) {
    if (opts.ref !== null || opts.impl !== null) throw new CompareFailure("INPUT", "--single takes one input; do not pass --ref or --impl with it");
  } else {
    if (opts.judge !== null) throw new CompareFailure("INPUT", "--judge is read only in --single mode");
    if (opts.ref === null) throw new CompareFailure("INPUT", "--ref is required");
    if (opts.impl === null) throw new CompareFailure("INPUT", "--impl is required");
  }
  if (run.outputDir === null) throw new CompareFailure("INPUT", "--output is required");
  return opts;
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

type InputKind = "capture" | "image";

function inputKind(path: string, role: string): InputKind {
  if (!existsSync(path)) throw new CompareFailure("INPUT", `${role} file not found: ${path}`);
  const ext = extname(path).toLowerCase();
  if (ext === ".json") return "capture";
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  throw new CompareFailure(
    "INPUT",
    `Unsupported file format for ${role}: ${ext || "(none)"}. Supported: capture.json, ${[...IMAGE_EXTENSIONS].join(", ")}`,
  );
}

async function loadCapture(path: string, role: string): Promise<CaptureDocument> {
  try {
    return await readDocument(path, "capture");
  } catch (e) {
    if (e instanceof SchemaError) throw new CompareFailure("INPUT", `${role} is not a valid capture: ${e.message}`);
    throw e;
  }
}

/** RGBA pixels, row-major. */
export interface RawImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/**
 * Decoded onto white: pixelmatch blends transparency onto white while SSIM's luma reads RGB
 * alone, so an unflattened transparent pixel would be white to one and black to the other.
 */
async function decodeImage(sharp: SharpModule, input: string | Buffer): Promise<RawImage> {
  const { data, info } = await sharp(input).flatten({ background: "#ffffff" }).toColorspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** A capture's screenshot, checked against the sha256 the capture recorded. */
async function loadScreenshot(sharp: SharpModule, cap: CaptureDocument, role: string): Promise<RawImage> {
  if (!existsSync(cap.screenshot)) throw new CompareFailure("INPUT", `${role} screenshot not found: ${cap.screenshot}`);
  const bytes = readFileSync(cap.screenshot);
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== cap.contract.screenshotSha256) {
    throw new CompareFailure("INPUT", `${role} screenshot ${cap.screenshot} does not match the sha256 its capture recorded`);
  }
  try {
    return await decodeImage(sharp, bytes);
  } catch (e) {
    throw new CompareFailure("NORMALIZE", `cannot decode ${role} screenshot: ${(e as Error).message}`);
  }
}

/** Fit an image into width x height (contain, white background), as the image-pair call always has. */
async function fitImage(sharp: SharpModule, path: string, width: number, height: number, role: string): Promise<RawImage> {
  try {
    const png = await sharp(path).resize(width, height, { fit: "contain", background: WHITE }).toColorspace("srgb").png().toBuffer();
    return await decodeImage(sharp, png);
  } catch (e) {
    throw new CompareFailure("NORMALIZE", `Normalization of ${role} failed: ${(e as Error).message}`);
  }
}

/** The image placed top-left on a white canvas of width x height. */
export function padImage(img: RawImage, width: number, height: number): RawImage {
  if (img.width === width && img.height === height) return img;
  const data = new Uint8Array(width * height * 4).fill(255);
  const rowBytes = Math.min(img.width, width) * 4;
  for (let y = 0; y < Math.min(img.height, height); y++) {
    data.set(img.data.subarray(y * img.width * 4, y * img.width * 4 + rowBytes), y * width * 4);
  }
  return { width, height, data };
}

/** Pixel rectangles of the masks (scaled by `scale`), clipped to the image. */
function maskRects(masks: readonly Mask[], scale: number, width: number, height: number): { x0: number; y0: number; x1: number; y1: number }[] {
  return masks
    .map((m) => ({
      x0: Math.max(0, Math.floor(m.x * scale)),
      y0: Math.max(0, Math.floor(m.y * scale)),
      x1: Math.min(width, Math.ceil((m.x + m.width) * scale)),
      y1: Math.min(height, Math.ceil((m.y + m.height) * scale)),
    }))
    .filter((r) => r.x1 > r.x0 && r.y1 > r.y0);
}

/** Share of the page the masks cover (their union), 0–1. */
export function maskCoverage(masks: readonly Mask[], scale: number, width: number, height: number): number {
  const rects = maskRects(masks, scale, width, height);
  if (rects.length === 0) return 0;
  const covered = new Uint8Array(width * height);
  let n = 0;
  for (const r of rects) {
    for (let y = r.y0; y < r.y1; y++) {
      for (let x = r.x0; x < r.x1; x++) {
        const i = y * width + x;
        if (covered[i] === 0) {
          covered[i] = 1;
          n++;
        }
      }
    }
  }
  return n / (width * height);
}

/** A copy of the image with the masked rectangles painted opaque black, identically on both sides. */
function applyMasks(img: RawImage, masks: readonly Mask[], scale: number): RawImage {
  const rects = maskRects(masks, scale, img.width, img.height);
  if (rects.length === 0) return img;
  const data = new Uint8Array(img.data);
  for (const r of rects) {
    for (let y = r.y0; y < r.y1; y++) {
      for (let x = r.x0; x < r.x1; x++) {
        const i = (y * img.width + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
        data[i + 3] = 255;
      }
    }
  }
  return { width: img.width, height: img.height, data };
}

// ---------------------------------------------------------------------------
// Pixel diff and SSIM
// ---------------------------------------------------------------------------

const round = (v: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

async function pixelDiff(a: RawImage, b: RawImage, threshold: number): Promise<{ percent: number; diff: RawImage }> {
  const pixelmatch = await loadPixelmatch();
  const out = new Uint8Array(a.width * a.height * 4);
  let count: number;
  try {
    count = pixelmatch(a.data, b.data, out, a.width, a.height, { threshold, includeAA: false, alpha: 0.1, diffColor: [255, 0, 0] });
  } catch (e) {
    throw new CompareFailure("DIFF", `pixel diff failed: ${(e as Error).message}`);
  }
  return { percent: round((count / (a.width * a.height)) * 100, 2), diff: { width: a.width, height: a.height, data: out } };
}

function ssimScores(a: RawImage, b: RawImage, sections: Section[]): NonNullable<ComparisonDocument["scores"]["ssim"]> {
  const ga = toLuma(a.data, a.width, a.height, 4);
  const gb = toLuma(b.data, b.width, b.height, 4);
  const whole: Section[] = [{ id: "page", box: { x: 0, y: 0, width: a.width, height: a.height } }];
  let result: ReturnType<typeof ssimBySection>;
  try {
    result = ssimBySection(ga, gb, sections.length > 0 ? sections : whole);
  } catch (e) {
    if (!(e instanceof RangeError) || sections.length === 0) throw new CompareFailure("DIFF", `SSIM failed: ${(e as Error).message}`);
    result = ssimBySection(ga, gb, whole);
  }
  return {
    weightedMean: round(result.weightedMean, 4),
    sections: result.sections.map((s) => ({ id: s.id, box: { ...s.box }, area: s.area, ssim: round(s.ssim, 4) })),
    worst: { id: result.worst.id, ssim: round(result.worst.ssim, 4) },
  };
}

/**
 * SSIM sections for an image pair with no capture to name them: the rows either image's XY-cut
 * bands cover, merged, each across the full width. Bands of the reference alone would never
 * look at content the implementation added outside them.
 */
function pairBands(ref: RawImage, impl: RawImage): Section[] {
  const spans = [ref, impl]
    .flatMap((img) => xyCut(toLuma(img.data, img.width, img.height, 4)).bands)
    .map((b) => [b.y, b.y + b.height] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [y0, y1] of spans) {
    const last = merged[merged.length - 1];
    if (last !== undefined && y0 <= last[1]) last[1] = Math.max(last[1], y1);
    else merged.push([y0, y1]);
  }
  return merged.map(([y0, y1], i) => ({ id: `s${i}`, box: { x: 0, y: y0, width: ref.width, height: y1 - y0 } }));
}

// ---------------------------------------------------------------------------
// Block matching
// ---------------------------------------------------------------------------

/** One side of a capture pair, indexed for matching and attribution. */
export interface Side {
  cap: CaptureDocument;
  /** Visible elements, document order. */
  elements: CaptureElement[];
  byId: Map<string, CaptureElement>;
  /** Visible children per parent id, document order. */
  children: Map<string, CaptureElement[]>;
  order: Map<string, number>;
  /** Each visible element's section, or null for elements outside every section. */
  sectionOf: Map<string, string | null>;
  pageWidth: number;
  /** Every element, visible or not, by id (backgrounds are painted by invisible ancestors too). */
  all: Map<string, CaptureElement>;
}

type Rect = { x: number; y: number; width: number; height: number };
const area = (b: Rect): number => b.width * b.height;
const centreIn = (e: Rect, s: Rect): boolean => {
  const cx = e.x + e.width / 2;
  const cy = e.y + e.height / 2;
  return cx >= s.x && cx <= s.x + s.width && cy >= s.y && cy <= s.y + s.height;
};
const contains = (outer: Rect, inner: Rect): boolean =>
  outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;

/** The box a section claims elements by: an XY band spans the page width. */
function sectionClaim(s: CaptureSection, pageWidth: number): Rect {
  return s.kind === "xy-band" ? { x: 0, y: s.box.y, width: pageWidth, height: s.box.height } : s.box;
}

/**
 * One capture indexed for matching. An element whose centre falls in a mask is left out like an
 * invisible one, so a masked element can never take the match of an unmasked one; the document
 * root and body stay, since every other element hangs from them.
 */
export function indexSide(cap: CaptureDocument, masks: readonly Mask[] = []): Side {
  const all = new Map(cap.elements.map((e) => [e.id, e]));
  const isRoot = (e: CaptureElement): boolean => e.parent === null || e.tag === "html" || e.tag === "body";
  const elements = cap.elements.filter((e) => e.visible && (isRoot(e) || !masks.some((k) => centreIn(e.box, k))));
  const byId = new Map(elements.map((e) => [e.id, e]));
  const children = new Map<string, CaptureElement[]>();
  const order = new Map<string, number>();
  elements.forEach((e, i) => {
    order.set(e.id, i);
    if (e.parent !== null) {
      const list = children.get(e.parent) ?? [];
      list.push(e);
      children.set(e.parent, list);
    }
  });
  const pageWidth = cap.contract.viewport.width;
  const claims = cap.sections.map((s) => ({ id: s.id, box: sectionClaim(s, pageWidth) }));
  const sectionOf = new Map<string, string | null>();
  for (const e of elements) {
    let best: { id: string; area: number } | null = null;
    for (const s of claims) {
      if (!centreIn(e.box, s.box)) continue;
      // An element that encloses the whole section (html, body, a wrapper) is not inside it.
      if (contains(e.box, s.box) && area(e.box) > area(s.box) * 1.01) continue;
      if (best === null || area(s.box) < best.area) best = { id: s.id, area: area(s.box) };
    }
    sectionOf.set(e.id, best?.id ?? null);
  }
  return { cap, elements, byId, children, order, sectionOf, pageWidth, all };
}

const elementText = (e: CaptureElement): string => e.text ?? e.name ?? "";

function scoreBlock(e: CaptureElement): ScoreBlock {
  const block: { id: string; box: Rect; text: string; role: string; colour?: string } = {
    id: e.id,
    box: e.box,
    text: elementText(e),
    role: e.role ?? e.tag,
  };
  if (e.style.color !== undefined) block.colour = e.style.color;
  return block;
}

export interface Matching {
  /** ref element id → impl element id. */
  pairs: Map<string, string>;
  /** impl element id → ref element id. */
  reverse: Map<string, string>;
  /**
   * Which pass formed each pair, by ref id: identity, section, leftover for exact captures;
   * root, overlap for a pair with an approximate side.
   */
  pass: Map<string, "identity" | "section" | "leftover" | "root" | "overlap">;
  /** ref section id → impl section id. */
  sections: Map<string, string>;
  /**
   * Raster text (an OCR line, an unread ink run, a Codia text node) paired with the DOM element
   * that holds that text. Many lines may share one DOM element, and that element may also be in
   * `pairs` (a button is both the painted surface and the holder of its label). Empty unless
   * exactly one side is approximate.
   */
  textPairs: { ref: string; impl: string }[];
}

/**
 * Three passes, then the leftovers: (1) the same `dsId` and `dsInstance` on both sides; (2)
 * sections, by landmark role and name, then Hungarian over section blocks (their members' text,
 * role, box); (3) Hungarian over the remaining elements within each matched section pair, and
 * among the elements outside every section; (4) Hungarian over everything still unmatched, so a
 * block that changed section is reported as a move rather than as missing plus extra.
 */
export function matchSides(ref: Side, impl: Side): Matching {
  if (ref.cap.source.approximate || impl.cap.source.approximate) return matchApproximate(ref, impl);
  const viewport = ref.cap.contract.viewport;
  const pairs = new Map<string, string>();
  const reverse = new Map<string, string>();
  const pass: Matching["pass"] = new Map();
  const pair = (r: string, m: string, how: "identity" | "section" | "leftover"): void => {
    pairs.set(r, m);
    reverse.set(m, r);
    pass.set(r, how);
  };

  // (1) identity
  const identity = (side: Side): Map<string, string> => {
    const seen = new Map<string, string | null>();
    for (const e of side.elements) {
      if (e.dsId === null || e.dsInstance === null) continue;
      const key = `${e.dsId}#${e.dsInstance}`;
      seen.set(key, seen.has(key) ? null : e.id);
    }
    const unique = new Map<string, string>();
    for (const [k, v] of seen) if (v !== null) unique.set(k, v);
    return unique;
  };
  const refIds = identity(ref);
  const implIds = identity(impl);
  for (const [key, r] of refIds) {
    const m = implIds.get(key);
    if (m !== undefined) pair(r, m, "identity");
  }

  // (2) sections
  const sectionBlocks = (side: Side): ScoreBlock[] =>
    side.cap.sections.map((s) => {
      const text = side.elements
        .filter((e) => side.sectionOf.get(e.id) === s.id)
        .map(elementText)
        .filter((t) => t.length > 0)
        .join(" ");
      return { id: s.id, box: s.box, text, role: s.role ?? s.kind };
    });
  const sections = new Map<string, string>();
  const refSections = ref.cap.sections;
  const implSections = impl.cap.sections;
  const landmarkKey = (s: CaptureSection): string | null => (s.kind === "landmark" && s.role !== null ? `${s.role}|${s.name ?? ""}` : null);
  const implByKey = new Map<string, CaptureSection[]>();
  for (const s of implSections) {
    const k = landmarkKey(s);
    if (k !== null) implByKey.set(k, [...(implByKey.get(k) ?? []), s]);
  }
  const refByKey = new Map<string, CaptureSection[]>();
  for (const s of refSections) {
    const k = landmarkKey(s);
    if (k !== null) refByKey.set(k, [...(refByKey.get(k) ?? []), s]);
  }
  for (const [k, rs] of refByKey) {
    const ms = implByKey.get(k);
    if (rs.length === 1 && ms !== undefined && ms.length === 1) sections.set(rs[0]!.id, ms[0]!.id);
  }
  const refRest = sectionBlocks(ref).filter((b) => !sections.has(b.id));
  const matchedImplSections = new Set(sections.values());
  const implRest = sectionBlocks(impl).filter((b) => !matchedImplSections.has(b.id));
  if (refRest.length > 0 && implRest.length > 0) {
    const r = matchBlocks(refRest, implRest, viewport);
    for (const p of r.pairs) sections.set(refRest[p.ref]!.id, implRest[p.impl]!.id);
  }

  // (3) within matched section pairs, and among the unsectioned elements
  const matchGroup = (refEls: CaptureElement[], implEls: CaptureElement[], how: "section" | "leftover"): void => {
    const rs = refEls.filter((e) => !pairs.has(e.id));
    const ms = implEls.filter((e) => !reverse.has(e.id));
    if (rs.length === 0 || ms.length === 0) return;
    const result = matchBlocks(rs.map(scoreBlock), ms.map(scoreBlock), viewport, BLOCK_MATCH_MAX_COST);
    for (const p of result.pairs) pair(rs[p.ref]!.id, ms[p.impl]!.id, how);
  };
  for (const [rs, ms] of sections) {
    matchGroup(
      ref.elements.filter((e) => ref.sectionOf.get(e.id) === rs),
      impl.elements.filter((e) => impl.sectionOf.get(e.id) === ms),
      "section",
    );
  }
  matchGroup(
    ref.elements.filter((e) => ref.sectionOf.get(e.id) === null),
    impl.elements.filter((e) => impl.sectionOf.get(e.id) === null),
    "section",
  );

  // (4) leftovers
  matchGroup(ref.elements, impl.elements, "leftover");
  return { pairs, reverse, pass, sections, textPairs: [] };
}

// ---------------------------------------------------------------------------
// Approximate sides (png-ocr, codia)
// ---------------------------------------------------------------------------

/** Raster elements that stand for text: an OCR line, an unread ink run, a Codia text node. */
const RASTER_TEXT_TAGS: ReadonlySet<string> = new Set(["text", "ink", "codia-text"]);
const isRasterText = (side: Side, e: CaptureElement): boolean => side.cap.source.approximate && RASTER_TEXT_TAGS.has(e.tag);

/** False when either side was read without text (`source.text` `not-scored`). */
export function textScored(ref: Side, impl: Side): boolean {
  return ref.cap.source.text !== "not-scored" && impl.cap.source.text !== "not-scored";
}

/** Geometry tolerance of a pair: `LAYOUT.tolerancePx`, or an approximate side's own when larger. */
export function geometryTolerance(ref: Side, impl: Side): number {
  const own = (s: Side): number => (s.cap.source.approximate ? s.cap.source.tolerancePx : 0);
  return Math.max(LAYOUT.tolerancePx, own(ref), own(impl));
}

const intersectionArea = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const iou = (a: Rect, b: Rect): number => {
  const i = intersectionArea(a, b);
  const u = area(a) + area(b) - i;
  return u <= 0 ? 0 : i / u;
};
/** Intersection over the smaller box: an ink box lies wholly inside its DOM line box. */
const containment = (a: Rect, b: Rect): number => {
  const i = intersectionArea(a, b);
  const s = Math.min(area(a), area(b));
  return s <= 0 ? 0 : i / s;
};
const pointBox = (x: number, y: number): Rect => ({ x, y, width: 0, height: 0 });

/**
 * Block cost when one side is approximate. A raster element has no role, so the role term's weight
 * goes to box overlap instead. With no text to compare (text not scored, or either side has none)
 * the text term is dropped and the rest renormalised to [0, 1], and boxes that do not overlap at
 * all cannot pair: nothing else would say they are the same block.
 */
function approximateCost(viewport: { width: number; height: number }, overlap: number, from: Rect, to: Rect, dice: number | null): number {
  const w = BLOCK_COST_WEIGHTS;
  if (dice === null && overlap <= 0) return Infinity;
  const geometry = w.distance * centreDistance(from, to, viewport) + w.role * (1 - overlap);
  return dice === null ? geometry / (w.distance + w.role) : w.text * (1 - dice) + geometry;
}

/** Where an element's text starts: a raster text box's own corner, a DOM element's content box. */
function textStart(side: Side, e: CaptureElement): Rect {
  return side.cap.source.approximate ? pointBox(e.box.x, e.box.y) : pointBox(contentStart(e, "x"), contentStart(e, "y"));
}

/**
 * Matching with an approximate side. Roots pair with roots. With one raster side, its surfaces
 * pair one-to-one with DOM elements by box overlap and distance, and each of its text elements
 * goes to the DOM text holder it lies in (text compared too when scored), several lines to one
 * holder allowed. With two raster sides, everything below the root pairs one-to-one, text only
 * with text. Sections are not used: overlap is already local.
 */
function matchApproximate(ref: Side, impl: Side): Matching {
  const viewport = ref.cap.contract.viewport;
  const scored = textScored(ref, impl);
  const pairs = new Map<string, string>();
  const reverse = new Map<string, string>();
  const pass: Matching["pass"] = new Map();
  const textPairs: Matching["textPairs"] = [];
  const pair = (r: string, m: string, how: "root" | "overlap"): void => {
    pairs.set(r, m);
    reverse.set(m, r);
    pass.set(r, how);
  };
  const rootOf = (s: Side): CaptureElement | undefined => s.elements.find((e) => e.parent === null);
  const rr = rootOf(ref);
  const mr = rootOf(impl);
  if (rr !== undefined && mr !== undefined) pair(rr.id, mr.id, "root");
  const below = (s: Side): CaptureElement[] => s.elements.filter((e) => e.parent !== null);
  // Own text only (a button's accessible name is its child's text). Text on one side and none on
  // the other is a text mismatch (Dice 0), not an absence of evidence.
  const diceOf = (a: CaptureElement, b: CaptureElement): number | null => {
    const ta = (a.text ?? "").trim();
    const tb = (b.text ?? "").trim();
    if (!scored || (ta.length === 0 && tb.length === 0)) return null;
    return diceSimilarity(ta, tb);
  };

  const refRaster = ref.cap.source.approximate;
  const implRaster = impl.cap.source.approximate;
  if (refRaster && implRaster) {
    const rs = below(ref);
    const ms = below(impl);
    const cost = rs.map((r) =>
      ms.map((m) => {
        const textual = isRasterText(ref, r);
        if (textual !== isRasterText(impl, m)) return Infinity;
        const overlap = textual ? containment(r.box, m.box) : iou(r.box, m.box);
        return approximateCost(viewport, overlap, r.box, m.box, textual ? diceOf(r, m) : null);
      }),
    );
    if (rs.length > 0 && ms.length > 0) {
      for (const p of assignWithThreshold(cost, BLOCK_MATCH_MAX_COST).pairs) pair(rs[p.row]!.id, ms[p.col]!.id, "overlap");
    }
    return { pairs, reverse, pass, sections: new Map(), textPairs };
  }

  const raster = refRaster ? ref : impl;
  const dom = refRaster ? impl : ref;
  const orient = (rasterId: string, domId: string): { ref: string; impl: string } =>
    refRaster ? { ref: rasterId, impl: domId } : { ref: domId, impl: rasterId };
  const domEls = below(dom);

  const shapes = below(raster).filter((e) => !isRasterText(raster, e));
  if (shapes.length > 0 && domEls.length > 0) {
    const cost = shapes.map((s) => domEls.map((d) => approximateCost(viewport, iou(s.box, d.box), s.box, d.box, null)));
    for (const p of assignWithThreshold(cost, BLOCK_MATCH_MAX_COST).pairs) {
      const o = orient(shapes[p.row]!.id, domEls[p.col]!.id);
      pair(o.ref, o.impl, "overlap");
    }
  }

  const holders = domEls.filter(isContentBlock);
  for (const line of below(raster).filter((e) => isRasterText(raster, e))) {
    let best: { id: string; cost: number } | null = null;
    for (const h of holders) {
      const c = approximateCost(viewport, containment(line.box, h.box), textStart(raster, line), textStart(dom, h), diceOf(line, h));
      if (c <= BLOCK_MATCH_MAX_COST && (best === null || c < best.cost)) best = { id: h.id, cost: c };
    }
    if (best !== null) textPairs.push(orient(line.id, best.id));
  }
  return { pairs, reverse, pass, sections: new Map(), textPairs };
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

const PX = /^(-?\d+(?:\.\d+)?(?:e[-+]?\d+)?)px$/i;
const PLAIN = /^-?\d+(?:\.\d+)?(?:e[-+]?\d+)?$/i;
/** Properties whose `normal` computes to zero length. */
const NORMAL_IS_ZERO = new Set<Property>(["gap", "row-gap", "column-gap", "letter-spacing", "word-spacing"]);

function pxValue(p: Property, v: string | undefined): number | null {
  if (v === undefined) return null;
  const t = v.trim();
  if (t === "0") return 0;
  if (t === "normal" && NORMAL_IS_ZERO.has(p)) return 0;
  const m = PX.exec(t);
  return m === null ? null : Number(m[1]);
}

const px0 = (e: CaptureElement, p: Property): number => pxValue(p, e.style[p]) ?? 0;

type ValueClass = "colour" | "fontSize" | "fontWeight" | "spacing" | "nonNumeric";

function classify(p: Property): ValueClass {
  switch (p) {
    case "color":
    case "background-color":
      return "colour";
    case "font-size":
      return "fontSize";
    case "font-weight":
      return "fontWeight";
    case "margin-top":
    case "margin-right":
    case "margin-bottom":
    case "margin-left":
    case "padding-top":
    case "padding-right":
    case "padding-bottom":
    case "padding-left":
    case "border-top-width":
    case "border-right-width":
    case "border-bottom-width":
    case "border-left-width":
    case "border-top-left-radius":
    case "border-top-right-radius":
    case "border-bottom-right-radius":
    case "border-bottom-left-radius":
    case "gap":
    case "row-gap":
    case "column-gap":
    case "line-height":
    case "letter-spacing":
    case "word-spacing":
      return "spacing";
    case "font-family":
    case "box-shadow":
    case "opacity":
    case "display":
    case "position":
    case "flex-direction":
    case "align-items":
    case "justify-content":
    case "overflow-x":
    case "overflow-y":
    case "visibility":
      return "nonNumeric";
  }
}

/** Properties whose change reflows an element's own text, and so its own size. */
const TYPOGRAPHY: readonly Property[] = ["font-size", "font-weight", "font-family", "line-height", "letter-spacing", "word-spacing"];
const INHERITED: ReadonlySet<Property> = new Set(INHERITED_PROPERTIES);

const CANVAS_WHITE: Xyz = (() => {
  const white = tryParseCssColour("rgb(255, 255, 255)");
  if (white === undefined) throw new Error("internal: white does not parse");
  return white.xyz;
})();

/**
 * Colours as they render: each background composited over the one behind it, up to the white
 * canvas, and text over its element's own background. Compositing is linear in XYZ (browsers
 * blend in gamma-encoded sRGB; the difference is far below the colour bands for typical alphas).
 */
class ColourResolver {
  private readonly memo = new Map<string, Xyz>();
  constructor(private readonly side: Side) {}

  private over(colour: string | undefined, backdrop: Xyz): Xyz | null {
    if (colour === undefined) return null;
    const c = tryParseCssColour(colour);
    if (c === undefined) return null;
    const a = c.alpha;
    return { X: a * c.xyz.X + (1 - a) * backdrop.X, Y: a * c.xyz.Y + (1 - a) * backdrop.Y, Z: a * c.xyz.Z + (1 - a) * backdrop.Z };
  }

  /** What is painted behind the element: its ancestors' backgrounds over the canvas. */
  backdrop(e: CaptureElement): Xyz {
    const parent = e.parent === null ? undefined : this.side.all.get(e.parent);
    return parent === undefined ? CANVAS_WHITE : this.background(parent);
  }

  /** The element's own background over its backdrop. */
  background(e: CaptureElement): Xyz {
    const hit = this.memo.get(e.id);
    if (hit !== undefined) return hit;
    const behind = this.backdrop(e);
    const result = this.over(e.style["background-color"], behind) ?? behind;
    this.memo.set(e.id, result);
    return result;
  }

  rendered(e: CaptureElement, p: "color" | "background-color"): Xyz | null {
    return p === "background-color" ? this.over(e.style[p], this.backdrop(e)) : this.over(e.style[p], this.background(e));
  }
}

// ---------------------------------------------------------------------------
// Attribution: which box changes a row's own cause already explains
// ---------------------------------------------------------------------------

type Axis = "x" | "y";
const AXIS = {
  x: {
    pos: "x",
    size: "width",
    marginStart: "margin-left",
    marginEnd: "margin-right",
    borderStart: "border-left-width",
    borderEnd: "border-right-width",
    paddingStart: "padding-left",
    paddingEnd: "padding-right",
    gap: "column-gap",
  },
  y: {
    pos: "y",
    size: "height",
    marginStart: "margin-top",
    marginEnd: "margin-bottom",
    borderStart: "border-top-width",
    borderEnd: "border-bottom-width",
    paddingStart: "padding-top",
    paddingEnd: "padding-bottom",
    gap: "row-gap",
  },
} as const;

const pos = (e: CaptureElement, a: Axis): number => e.box[AXIS[a].pos];
const size = (e: CaptureElement, a: Axis): number => e.box[AXIS[a].size];
const end = (e: CaptureElement, a: Axis): number => pos(e, a) + size(e, a);
const mStart = (e: CaptureElement, a: Axis): number => px0(e, AXIS[a].marginStart);
const mEnd = (e: CaptureElement, a: Axis): number => px0(e, AXIS[a].marginEnd);
const contentStart = (e: CaptureElement, a: Axis): number => pos(e, a) + px0(e, AXIS[a].borderStart) + px0(e, AXIS[a].paddingStart);
const contentEnd = (e: CaptureElement, a: Axis): number => end(e, a) - px0(e, AXIS[a].borderEnd) - px0(e, AXIS[a].paddingEnd);
const contentSize = (e: CaptureElement, a: Axis): number => contentEnd(e, a) - contentStart(e, a);
const outOfFlow = (e: CaptureElement): boolean => e.style.position === "absolute" || e.style.position === "fixed";

interface Pairing {
  ref: Side;
  impl: Side;
  matching: Matching;
}

/**
 * The element's parent among the compared elements. A visible parent dropped by a mask is
 * stepped over to its nearest compared ancestor, so an unmasked subtree inside a masked wrapper
 * keeps its parent-relative measurements; an invisible parent still ends the walk.
 */
function parentOf(side: Side, e: CaptureElement): CaptureElement | undefined {
  let id = e.parent;
  while (id !== null) {
    const kept = side.byId.get(id);
    if (kept !== undefined) return kept;
    const dropped = side.all.get(id);
    if (dropped === undefined || !dropped.visible) return undefined;
    id = dropped.parent;
  }
  return undefined;
}

function siblingOf(side: Side, e: CaptureElement, step: -1 | 1): CaptureElement | undefined {
  if (e.parent === null) return undefined;
  const list = side.children.get(e.parent) ?? [];
  const i = list.findIndex((x) => x.id === e.id);
  return i === -1 ? undefined : list[i + step];
}

/**
 * The smallest unexplained movement of a matched pair along one axis. A move is explained when
 * the element keeps its offset from some anchor that matched on both sides — its parent's content
 * box (start, end or centre) or a matched neighbour — after its own margin and the parent's gap
 * are accounted for (those carry their own rows). Unmatched parents leave only the page.
 */
export function explainPosition(pr: Pairing, r: CaptureElement, m: CaptureElement, a: Axis): number {
  const { ref, impl, matching } = pr;
  const residuals: number[] = [];
  const rp = parentOf(ref, r);
  const mp = parentOf(impl, m);
  const dStart = mStart(m, a) - mStart(r, a);
  const dEnd = mEnd(m, a) - mEnd(r, a);
  if (rp !== undefined && mp !== undefined && matching.pairs.get(rp.id) === mp.id) {
    residuals.push(pos(m, a) - contentStart(mp, a) - (pos(r, a) - contentStart(rp, a)) - dStart);
    residuals.push(end(m, a) - contentEnd(mp, a) - (end(r, a) - contentEnd(rp, a)) + dEnd);
    const centre = (e: CaptureElement): number => pos(e, a) + size(e, a) / 2;
    const pcentre = (e: CaptureElement): number => (contentStart(e, a) + contentEnd(e, a)) / 2;
    residuals.push(centre(m) - pcentre(mp) - (centre(r) - pcentre(rp)));
    const dGap = px0(mp, AXIS[a].gap) - px0(rp, AXIS[a].gap);

    const rPrev = siblingOf(ref, r, -1);
    const mPrev = siblingOf(impl, m, -1);
    if (rPrev !== undefined && mPrev !== undefined && matching.pairs.get(rPrev.id) === mPrev.id) {
      const d = pos(m, a) - end(mPrev, a) - (pos(r, a) - end(rPrev, a));
      const summed = mStart(m, a) + mEnd(mPrev, a) - (mStart(r, a) + mEnd(rPrev, a));
      const collapsed = Math.max(mStart(m, a), mEnd(mPrev, a)) - Math.max(mStart(r, a), mEnd(rPrev, a));
      residuals.push(d - summed - dGap, d - collapsed - dGap);
      // Same line or row: aligned with the previous sibling's start.
      residuals.push(pos(m, a) - pos(mPrev, a) - (pos(r, a) - pos(rPrev, a)) - dStart + (mStart(mPrev, a) - mStart(rPrev, a)));
    }
    const rNext = siblingOf(ref, r, 1);
    const mNext = siblingOf(impl, m, 1);
    if (rNext !== undefined && mNext !== undefined && matching.pairs.get(rNext.id) === mNext.id) {
      const d = pos(mNext, a) - end(m, a) - (pos(rNext, a) - end(r, a));
      const summed = mEnd(m, a) + mStart(mNext, a) - (mEnd(r, a) + mStart(rNext, a));
      const collapsed = Math.max(mEnd(m, a), mStart(mNext, a)) - Math.max(mEnd(r, a), mStart(rNext, a));
      residuals.push(d - summed - dGap, d - collapsed - dGap);
    }
  } else {
    residuals.push(pos(m, a) - pos(r, a));
  }
  let best = residuals[0] ?? 0;
  for (const v of residuals) if (Math.abs(v) < Math.abs(best)) best = v;
  return best;
}

/**
 * Whether a size change along one axis is explained by something with its own row or its own
 * cause: the element fills its matched parent's content box on both sides (it follows the
 * parent); its in-flow children that do not fill it moved its far edge by the same amount
 * (content-driven); its own text or typography changed; or its own padding and border changed
 * by exactly the size difference.
 */
export function explainSize(pr: Pairing, r: CaptureElement, m: CaptureElement, a: Axis): boolean {
  const { ref, impl, matching } = pr;
  const tol = LAYOUT.tolerancePx;
  const dSize = size(m, a) - size(r, a);
  const fills = (child: CaptureElement, parent: CaptureElement): boolean =>
    Math.abs(size(child, a) + mStart(child, a) + mEnd(child, a) - contentSize(parent, a)) <= tol;

  const rp = parentOf(ref, r);
  const mp = parentOf(impl, m);
  if (rp !== undefined && mp !== undefined && matching.pairs.get(rp.id) === mp.id && fills(r, rp) && fills(m, mp)) return true;

  const flowChildren = (side: Side, e: CaptureElement): CaptureElement[] =>
    (side.children.get(e.id) ?? []).filter((c) => !outOfFlow(c) && !fills(c, e));
  const rKids = flowChildren(ref, r);
  const mKids = flowChildren(impl, m);
  if (rKids.length > 0 && mKids.length > 0) {
    const slack = (e: CaptureElement, kids: CaptureElement[]): number =>
      contentEnd(e, a) - Math.max(...kids.map((c) => end(c, a) + mEnd(c, a)));
    if (Math.abs(slack(m, mKids) - slack(r, rKids)) <= tol) return true;
  }

  if ((r.text ?? "") !== (m.text ?? "")) return true;
  if (TYPOGRAPHY.some((p) => r.style[p] !== m.style[p])) return true;

  const frame = (e: CaptureElement): number =>
    px0(e, AXIS[a].paddingStart) + px0(e, AXIS[a].paddingEnd) + px0(e, AXIS[a].borderStart) + px0(e, AXIS[a].borderEnd);
  const dFrame = frame(m) - frame(r);
  if (Math.abs(dFrame) > tol && Math.abs(dSize - dFrame) <= tol) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Delta rows
// ---------------------------------------------------------------------------

interface Row {
  status: Delta["status"];
  ref: CaptureElement | null;
  impl: CaptureElement | null;
  property: DeltaProperty;
  refValue: string | number | null;
  implValue: string | number | null;
  delta: number | null;
  severity: Severity;
  rule: ThresholdKey;
}

/** Rules an approximate source measures off boxes: only these are capped at the approximate-geometry ceiling. */
const APPROXIMATE_GEOMETRY_RULES: ReadonlySet<ThresholdKey> = new Set<ThresholdKey>(["position", "size", "spacing"]);

function label(e: CaptureElement): string {
  const words = (e.name ?? e.text ?? "").replace(/\s+/g, " ").trim();
  const head = e.slot !== null ? `${e.tag}[${e.slot}]` : e.role !== null && e.role !== e.tag ? `${e.tag}(${e.role})` : e.tag;
  const text = words.length > 0 ? ` "${words.length > 48 ? `${words.slice(0, 47)}…` : words}"` : "";
  const id = e.dsId !== null ? ` ${e.dsId}` : "";
  return `${head}${id}${text}`;
}

function severityFor(cls: ValueClass, absDelta: number): { severity: Severity; rule: ThresholdKey } {
  switch (cls) {
    case "colour":
      return { severity: warnFailSeverity(absDelta, THRESHOLDS.colour), rule: "colour" };
    case "fontSize":
      return { severity: absDelta >= THRESHOLDS.fontSize.fail ? "FAIL" : "PASS", rule: "fontSize" };
    case "fontWeight":
      return { severity: absDelta >= THRESHOLDS.fontWeight.fail ? "FAIL" : "PASS", rule: "fontWeight" };
    case "spacing":
      return { severity: warnFailSeverity(absDelta, THRESHOLDS.spacing), rule: "spacing" };
    case "nonNumeric":
      return { severity: THRESHOLDS.nonNumeric, rule: "nonNumeric" };
  }
}

function styleRows(
  pr: Pairing,
  colours: { ref: ColourResolver; impl: ColourResolver },
  r: CaptureElement,
  m: CaptureElement,
  tol: number = LAYOUT.tolerancePx,
): Row[] {
  const rows: Row[] = [];
  const rp = parentOf(pr.ref, r);
  const mp = parentOf(pr.impl, m);
  const parentsPaired = rp !== undefined && mp !== undefined && pr.matching.pairs.get(rp.id) === mp.id;
  const approximatePair = pr.ref.cap.source.approximate || pr.impl.cap.source.approximate;
  const firstFamily = (v: string): string => (v.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "").toLowerCase();
  for (const p of PROPERTIES) {
    const a = r.style[p];
    const b = m.style[p];
    if (a === undefined || b === undefined || a === b) continue;
    // An approximate source names the face it recognised, never the CSS fallback stack.
    if (p === "font-family" && approximatePair && firstFamily(a) === firstFamily(b)) continue;
    // An inherited value that changed exactly as the parent's did is the parent's row.
    if (INHERITED.has(p) && parentsPaired && rp.style[p] === a && mp.style[p] === b) continue;
    const base = { status: "changed" as const, ref: r, impl: m, property: p, refValue: a, implValue: b };
    let cls = classify(p);
    if (cls === "colour") {
      const ca = colours.ref.rendered(r, p as "color" | "background-color");
      const cb = colours.impl.rendered(m, p as "color" | "background-color");
      if (ca !== null && cb !== null) {
        const dE = ciede2000(xyzToLab(ca), xyzToLab(cb));
        if (dE < TOKEN_MATCH_DELTA_E) continue;
        rows.push({ ...base, delta: round(dE, 3), ...severityFor("colour", dE) });
        continue;
      }
      cls = "nonNumeric";
    }
    if (cls === "fontWeight") {
      const wa = PLAIN.test(a) ? Number(a) : null;
      const wb = PLAIN.test(b) ? Number(b) : null;
      if (wa !== null && wb !== null) {
        rows.push({ ...base, delta: wb - wa, ...severityFor("fontWeight", Math.abs(wb - wa)) });
        continue;
      }
      cls = "nonNumeric";
    }
    if (cls === "fontSize" || cls === "spacing") {
      const va = pxValue(p, a);
      const vb = pxValue(p, b);
      if (va !== null && vb !== null) {
        const d = vb - va;
        // An approximate side's geometry tolerance covers spacing; a font size is read, not measured off boxes.
        if (Math.abs(d) <= (cls === "spacing" ? tol : LAYOUT.tolerancePx)) continue;
        rows.push({ ...base, delta: round(d, 2), ...severityFor(cls, Math.abs(d)) });
        continue;
      }
      cls = "nonNumeric";
    }
    const numeric = PLAIN.test(a) && PLAIN.test(b) ? round(Number(b) - Number(a), 4) : null;
    rows.push({ ...base, delta: numeric, ...severityFor("nonNumeric", 0) });
  }
  return rows;
}

function boxRows(pr: Pairing, r: CaptureElement, m: CaptureElement, isRoot: boolean): Row[] {
  const rows: Row[] = [];
  const tol = LAYOUT.tolerancePx;
  for (const a of ["x", "y"] as const) {
    // The root's box is the document; its height is the document-height row.
    if (isRoot) continue;
    const residual = explainPosition(pr, r, m, a);
    if (Math.abs(residual) > tol) {
      const d = round(residual, 2);
      rows.push({
        status: "moved",
        ref: r,
        impl: m,
        property: a,
        refValue: round(pos(r, a), 2),
        implValue: round(pos(m, a), 2),
        delta: d,
        severity: warnFailSeverity(Math.abs(d), THRESHOLDS.position),
        rule: "position",
      });
    }
  }
  for (const a of ["x", "y"] as const) {
    if (isRoot) continue;
    const d = size(m, a) - size(r, a);
    if (Math.abs(d) <= tol || explainSize(pr, r, m, a)) continue;
    rows.push({
      status: "changed",
      ref: r,
      impl: m,
      property: AXIS[a].size,
      refValue: round(size(r, a), 2),
      implValue: round(size(m, a), 2),
      delta: round(d, 2),
      severity: warnFailSeverity(Math.abs(d), THRESHOLDS.size),
      rule: "size",
    });
  }
  return rows;
}

function textRow(r: CaptureElement, m: CaptureElement): Row | null {
  if ((r.text ?? "") === (m.text ?? "")) return null;
  return {
    status: "changed",
    ref: r,
    impl: m,
    property: "text",
    refValue: r.text,
    implValue: m.text,
    delta: null,
    severity: THRESHOLDS.nonNumeric,
    rule: "nonNumeric",
  };
}

const masked = (e: CaptureElement, masks: readonly Mask[]): boolean => masks.some((k) => centreIn(e.box, k));

/** Every delta row of a matched capture pair, before marks are assigned. */
export function deltaRows(pr: Pairing, masks: readonly Mask[]): Row[] {
  if (pr.ref.cap.source.approximate || pr.impl.cap.source.approximate) return approximateDeltaRows(pr, masks);
  const { ref, impl, matching } = pr;
  const colours = { ref: new ColourResolver(ref), impl: new ColourResolver(impl) };
  const rows: Row[] = [];
  for (const r of ref.elements) {
    if (masked(r, masks)) continue;
    const mId = matching.pairs.get(r.id);
    if (mId === undefined) {
      const parent = parentOf(ref, r);
      // Only the outermost missing element gets a row; its descendants go with it.
      if (parent !== undefined && !matching.pairs.has(parent.id)) continue;
      rows.push({ status: "missing", ref: r, impl: null, property: "presence", refValue: "present", implValue: null, delta: null, severity: THRESHOLDS.missingBlock, rule: "missingBlock" });
      continue;
    }
    const m = impl.byId.get(mId)!;
    const isRoot = r.parent === null || r.tag === "html";
    rows.push(...styleRows(pr, colours, r, m));
    const t = textRow(r, m);
    if (t !== null) rows.push(t);
    rows.push(...boxRows(pr, r, m, isRoot));
  }
  for (const m of impl.elements) {
    if (matching.reverse.has(m.id) || masked(m, masks)) continue;
    const parent = parentOf(impl, m);
    if (parent !== undefined && !matching.reverse.has(parent.id)) continue;
    rows.push({ status: "extra", ref: null, impl: m, property: "presence", refValue: null, implValue: "present", delta: null, severity: THRESHOLDS.extraBlock, rule: "extraBlock" });
  }
  return rows;
}

const BORDER_WIDTHS: readonly Property[] = ["border-top-width", "border-right-width", "border-bottom-width", "border-left-width"];

/**
 * Whether a raster could show a DOM element at all: it holds text or replaced content, or it
 * paints a background that differs from what is behind it, a border or a shadow. A wrapper that
 * paints nothing has no pixels of its own, so a raster side never "misses" it.
 */
function seenByRaster(e: CaptureElement, colours: ColourResolver): boolean {
  if (isContentBlock(e)) return true;
  const bg = colours.rendered(e, "background-color");
  if (bg !== null && ciede2000(xyzToLab(bg), xyzToLab(colours.backdrop(e))) >= TOKEN_MATCH_DELTA_E) return true;
  if (BORDER_WIDTHS.some((p) => px0(e, p) > 0)) return true;
  const shadow = e.style["box-shadow"];
  return shadow !== undefined && shadow !== "none";
}

/** The nearest ancestor of `e` (on its own side) that is paired, with its counterpart. */
function pairedAncestor(pr: Pairing, e: CaptureElement, onRef: boolean): { ref: CaptureElement; impl: CaptureElement } | null {
  const side = onRef ? pr.ref : pr.impl;
  const other = onRef ? pr.impl : pr.ref;
  const map = onRef ? pr.matching.pairs : pr.matching.reverse;
  let cur = e.parent === null ? undefined : side.all.get(e.parent);
  while (cur !== undefined) {
    const o = map.get(cur.id);
    const oe = o === undefined ? undefined : other.all.get(o);
    if (oe !== undefined) return onRef ? { ref: cur, impl: oe } : { ref: oe, impl: cur };
    cur = cur.parent === null ? undefined : side.all.get(cur.parent);
  }
  return null;
}

/**
 * The smallest movement of a value against the page or against an anchor pair matched on both
 * sides. Border boxes only: a raster side has no margin, padding or gap to explain a move with.
 */
function anchoredResidual(refV: number, implV: number, anchors: readonly (readonly [number, number])[]): number {
  let best = implV - refV;
  for (const [ra, ma] of anchors) {
    const v = implV - ma - (refV - ra);
    if (Math.abs(v) < Math.abs(best)) best = v;
  }
  return best;
}

function movedRow(r: CaptureElement, m: CaptureElement, a: Axis, refV: number, implV: number, residual: number): Row {
  const d = round(residual, 2);
  return {
    status: "moved",
    ref: r,
    impl: m,
    property: a,
    refValue: round(refV, 2),
    implValue: round(implV, 2),
    delta: d,
    severity: warnFailSeverity(Math.abs(d), THRESHOLDS.position),
    rule: "position",
  };
}

/**
 * Delta rows when a side is approximate. Every geometry tolerance is the approximate source's own
 * (`geometryTolerance`). Surface pairs compare border boxes. Raster text compares where text
 * starts, never its box: the raster's ink left edge against the DOM content box's left edge, and
 * the two first-line baselines; an ink box is not a line box, so text gets no width or height rows.
 * Text rows exist only when both sides scored text. Properties an approximate side does not
 * report give no rows (`styleRows` skips a value missing on either side). Presence rows: every
 * unmatched raster element, and an unmatched DOM element only when a raster could show it.
 */
function approximateDeltaRows(pr: Pairing, masks: readonly Mask[]): Row[] {
  const { ref, impl, matching } = pr;
  const tol = geometryTolerance(ref, impl);
  const scored = textScored(ref, impl);
  const colours = { ref: new ColourResolver(ref), impl: new ColourResolver(impl) };
  const rows: Row[] = [];

  for (const [rId, mId] of matching.pairs) {
    const r = ref.byId.get(rId);
    const m = impl.byId.get(mId);
    if (r === undefined || m === undefined || masked(r, masks)) continue;
    rows.push(...styleRows(pr, colours, r, m, tol));
    if (matching.pass.get(rId) === "root") continue;
    if (scored && isRasterText(ref, r) && isRasterText(impl, m)) {
      const t = textRow(r, m);
      if (t !== null) rows.push(t);
    }
    const anc = pairedAncestor(pr, r, true);
    for (const a of ["x", "y"] as const) {
      const anchors: [number, number][] =
        anc === null
          ? []
          : [
              [pos(anc.ref, a), pos(anc.impl, a)],
              [end(anc.ref, a), end(anc.impl, a)],
              [pos(anc.ref, a) + size(anc.ref, a) / 2, pos(anc.impl, a) + size(anc.impl, a) / 2],
            ];
      const residual = anchoredResidual(pos(r, a), pos(m, a), anchors);
      if (Math.abs(residual) > tol) rows.push(movedRow(r, m, a, pos(r, a), pos(m, a), residual));
    }
    for (const a of ["x", "y"] as const) {
      const d = size(m, a) - size(r, a);
      if (Math.abs(d) <= tol) continue;
      rows.push({
        status: "changed",
        ref: r,
        impl: m,
        property: AXIS[a].size,
        refValue: round(size(r, a), 2),
        implValue: round(size(m, a), 2),
        delta: round(d, 2),
        severity: warnFailSeverity(Math.abs(d), THRESHOLDS.size),
        rule: "size",
      });
    }
  }

  // Raster text against its DOM holder, the holder's first line carrying position.
  const rasterOnRef = ref.cap.source.approximate;
  const rasterSide = rasterOnRef ? ref : impl;
  const domSide = rasterOnRef ? impl : ref;
  const linesOf = new Map<string, CaptureElement[]>();
  for (const tp of matching.textPairs) {
    const line = rasterSide.byId.get(rasterOnRef ? tp.ref : tp.impl);
    const holder = rasterOnRef ? tp.impl : tp.ref;
    if (line !== undefined) linesOf.set(holder, [...(linesOf.get(holder) ?? []), line]);
  }
  for (const [holderId, lines] of linesOf) {
    const dom = domSide.byId.get(holderId);
    if (dom === undefined) continue;
    lines.sort((p, q) => p.box.y - q.box.y || p.box.x - q.box.x);
    const first = lines[0]!;
    const r = rasterOnRef ? first : dom;
    const m = rasterOnRef ? dom : first;
    if (masked(r, masks)) continue;
    rows.push(...styleRows(pr, colours, r, m, tol));
    if (scored) {
      const norm = (s: string): string => s.replace(/\s+/g, " ").trim();
      const rasterText = norm(lines.map((l) => l.text ?? "").join(" "));
      const domText = norm(dom.text ?? "");
      // A holder with no text of its own (an input's value, an image) has nothing to compare.
      if (rasterText.length > 0 && domText.length > 0 && rasterText !== domText) {
        rows.push({
          status: "changed",
          ref: r,
          impl: m,
          property: "text",
          refValue: rasterOnRef ? rasterText : domText,
          implValue: rasterOnRef ? domText : rasterText,
          delta: null,
          severity: THRESHOLDS.nonNumeric,
          rule: "nonNumeric",
        });
      }
    }
    const anc = pairedAncestor(pr, first, rasterOnRef);
    const startAnchor = (a: Axis): [number, number][] => (anc === null ? [] : [[pos(anc.ref, a), pos(anc.impl, a)]]);
    const xRef = rasterOnRef ? first.box.x : contentStart(dom, "x");
    const xImpl = rasterOnRef ? contentStart(dom, "x") : first.box.x;
    const dx = anchoredResidual(xRef, xImpl, startAnchor("x"));
    if (Math.abs(dx) > tol) rows.push(movedRow(r, m, "x", xRef, xImpl, dx));
    if (r.baseline !== null && m.baseline !== null) {
      const dy = anchoredResidual(r.baseline, m.baseline, startAnchor("y"));
      if (Math.abs(dy) > tol) rows.push(movedRow(r, m, "y", r.baseline, m.baseline, dy));
    }
  }

  // Presence: the outermost unmatched element a raster could show. A DOM element whose centre
  // lies in a matched raster leaf (a surface or text run the raster resolved no further, such as
  // a check mark inside a painted checkbox or a chevron read into an OCR line) was seen, not lost.
  const textMatched = { ref: new Set(matching.textPairs.map((t) => t.ref)), impl: new Set(matching.textPairs.map((t) => t.impl)) };
  const matchedOn = (onRef: boolean, e: CaptureElement): boolean =>
    (onRef ? matching.pairs : matching.reverse).has(e.id) || (onRef ? textMatched.ref : textMatched.impl).has(e.id);
  const rasterLeaves = (onRef: boolean): CaptureElement[] => {
    const side = onRef ? ref : impl;
    if (!side.cap.source.approximate) return [];
    return side.elements.filter((e) => e.parent !== null && matchedOn(onRef, e) && (side.children.get(e.id) ?? []).length === 0);
  };
  for (const onRef of [true, false]) {
    const side = onRef ? ref : impl;
    const resolver = onRef ? colours.ref : colours.impl;
    const leaves = rasterLeaves(!onRef);
    const matched = (e: CaptureElement): boolean => matchedOn(onRef, e);
    const shown = (e: CaptureElement): boolean => side.cap.source.approximate || seenByRaster(e, resolver);
    for (const e of side.elements) {
      if (e.parent === null || matched(e) || masked(e, masks) || !shown(e)) continue;
      if (leaves.some((l) => centreIn(e.box, l.box))) continue;
      let anc = side.all.get(e.parent);
      let covered = false;
      while (anc !== undefined && anc.parent !== null) {
        // A masked ancestor is out of the comparison, so it cannot stand in for an unmasked child.
        if (anc.visible && !matched(anc) && shown(anc) && !masked(anc, masks)) {
          covered = true;
          break;
        }
        anc = side.all.get(anc.parent);
      }
      if (covered) continue;
      rows.push(
        onRef
          ? { status: "missing", ref: e, impl: null, property: "presence", refValue: "present", implValue: null, delta: null, severity: THRESHOLDS.missingBlock, rule: "missingBlock" }
          : { status: "extra", ref: null, impl: e, property: "presence", refValue: null, implValue: "present", delta: null, severity: THRESHOLDS.extraBlock, rule: "extraBlock" },
      );
    }
  }
  return rows;
}

/** A, B, …, Z, AA, AB, … */
export function markName(i: number): string {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

interface Marked {
  mark: string;
  ref: CaptureElement | null;
  impl: CaptureElement | null;
  rows: Row[];
}

/** One mark per element pair, in reading order (top to bottom, then left to right). */
function assignMarks(rows: Row[]): Marked[] {
  const groups = new Map<string, Marked>();
  for (const row of rows) {
    const key = `${row.ref?.id ?? "-"}|${row.impl?.id ?? "-"}`;
    const g = groups.get(key) ?? { mark: "", ref: row.ref, impl: row.impl, rows: [] };
    g.rows.push(row);
    groups.set(key, g);
  }
  const anchor = (g: Marked): Rect => (g.ref ?? g.impl)!.box;
  const list = [...groups.values()].sort((a, b) => anchor(a).y - anchor(b).y || anchor(a).x - anchor(b).x);
  list.forEach((g, i) => (g.mark = markName(i)));
  return list;
}

// ---------------------------------------------------------------------------
// Severity
// ---------------------------------------------------------------------------

interface SeverityInput {
  pixel: number | null;
  ssim: ComparisonDocument["scores"]["ssim"];
  deltas: Delta[];
  missingShare: number | null;
  approximate: boolean;
}

export function overallSeverity(input: SeverityInput): { severity: Severity; reasons: string[] } {
  const parts: Severity[] = [];
  const reasons: string[] = [];
  if (input.pixel !== null) {
    const s = pixelSeverity(input.pixel);
    parts.push(s);
    if (s !== "PASS") reasons.push(`pixel diff ${input.pixel}% → ${s}`);
  }
  if (input.ssim !== null && input.ssim.worst !== null) {
    const s = ssimSeverity(input.ssim.worst.ssim);
    parts.push(s);
    if (s !== "PASS") reasons.push(`SSIM worst section ${input.ssim.worst.id} ${input.ssim.worst.ssim} → ${s}`);
  }
  for (const d of input.deltas) {
    parts.push(d.severity);
    if (d.severity !== "PASS") {
      const value = d.delta === null ? `${String(d.refValue)} → ${String(d.implValue)}` : `Δ ${d.delta}`;
      reasons.push(`${d.mark} ${d.label} ${d.property} ${value} → ${d.severity}${d.approximate && APPROXIMATE_GEOMETRY_RULES.has(d.rule) ? " (approximate geometry, capped)" : ""}`);
    }
  }
  let severity = maxSeverity(parts);
  if (input.pixel !== null && input.pixel > CRITICAL_ON.pixelPercentAbove) {
    severity = "CRITICAL";
    reasons.unshift(`CRITICAL: pixel diff ${input.pixel}% > ${CRITICAL_ON.pixelPercentAbove}%`);
  }
  if (input.ssim !== null && input.ssim.weightedMean < CRITICAL_ON.ssimWeightedMeanBelow) {
    severity = "CRITICAL";
    reasons.unshift(`CRITICAL: SSIM weighted mean ${input.ssim.weightedMean} < ${CRITICAL_ON.ssimWeightedMeanBelow}`);
  }
  if (input.missingShare !== null && input.missingShare >= CRITICAL_ON.missingBlockShareAtLeast) {
    severity = "CRITICAL";
    reasons.unshift(`CRITICAL: ${round(input.missingShare * 100, 1)}% of reference blocks missing`);
  }
  if (input.approximate) reasons.push("approximate geometry: geometry rows contribute at most WARN");
  if (reasons.length === 0) reasons.push("every measured dimension is PASS");
  return { severity, reasons };
}

// ---------------------------------------------------------------------------
// Rendering: diff, composite, crops
// ---------------------------------------------------------------------------

function newRunCode(): string {
  let code = "";
  for (let i = 0; i < RUN_CODE_LENGTH; i++) code += RUN_CODE_ALPHABET[randomInt(RUN_CODE_ALPHABET.length)];
  return code;
}

const xmlEscape = (s: string): string => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

interface Outline {
  mark: string;
  box: Rect;
}

/** An SVG overlay of width x height outlining each box (image px) with its mark. */
function outlineSvg(width: number, height: number, outlines: readonly Outline[]): Buffer {
  const parts = outlines.map((o) => {
    const x = Math.max(1, o.box.x);
    const y = Math.max(1, o.box.y);
    const w = Math.max(2, o.box.width);
    const h = Math.max(2, o.box.height);
    const ly = y >= 26 ? y - 6 : y + h + 22;
    return (
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${MARK_COLOUR}" stroke-width="3"/>` +
      `<text x="${x}" y="${ly}" font-family="sans-serif" font-size="22" font-weight="700" fill="${MARK_COLOUR}">${xmlEscape(o.mark)}</text>`
    );
  });
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${parts.join("")}</svg>`);
}

async function toPng(sharp: SharpModule, img: RawImage, outlines: readonly Outline[] = []): Promise<Buffer> {
  const base = sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength), { raw: { width: img.width, height: img.height, channels: 4 } });
  if (outlines.length === 0) return base.png().toBuffer();
  return base.composite([{ input: outlineSvg(img.width, img.height, outlines), left: 0, top: 0 }]).png().toBuffer();
}

/**
 * reference | implementation | diff, under a header band carrying the run code in large type and
 * the panel names. Returns the PNG; the code exists only in it and in its sha256.
 */
async function renderComposite(
  sharp: SharpModule,
  ref: RawImage,
  impl: RawImage,
  diff: RawImage,
  outlines: { ref: Outline[]; impl: Outline[] },
  code: string,
): Promise<Buffer> {
  const w = ref.width;
  const h = ref.height;
  const total = w * 3;
  const codeSize = Math.max(24, Math.min(96, Math.floor(total / (RUN_CODE_LENGTH * 0.9))));
  const labelSize = Math.max(12, Math.min(28, Math.floor(w / 10)));
  const band = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${BAND_HEIGHT}">` +
      `<rect width="${total}" height="${BAND_HEIGHT}" fill="#ffffff"/>` +
      `<text x="16" y="${16 + codeSize}" font-family="sans-serif" font-size="${codeSize}" font-weight="700" fill="#111111">${xmlEscape(code)}</text>` +
      ["reference", "implementation", "diff"]
        .map((t, i) => `<text x="${i * w + 8}" y="${BAND_HEIGHT - 12}" font-family="sans-serif" font-size="${labelSize}" fill="#333333">${t}</text>`)
        .join("") +
      `<line x1="0" y1="${BAND_HEIGHT - 1}" x2="${total}" y2="${BAND_HEIGHT - 1}" stroke="#999999" stroke-width="2"/>` +
      `</svg>`,
  );
  const [refPng, implPng, diffPng] = await Promise.all([toPng(sharp, ref, outlines.ref), toPng(sharp, impl, outlines.impl), toPng(sharp, diff)]);
  return sharp({ create: { width: total, height: h + BAND_HEIGHT, channels: 4, background: WHITE } })
    .composite([
      { input: band, left: 0, top: 0 },
      { input: refPng, left: 0, top: BAND_HEIGHT },
      { input: implPng, left: w, top: BAND_HEIGHT },
      { input: diffPng, left: w * 2, top: BAND_HEIGHT },
    ])
    .png()
    .toBuffer();
}

/** One side of a crop: the element's box with CROP_PAD of context, outlined and marked. */
async function cropSide(sharp: SharpModule, img: RawImage, box: Rect, dpr: number, mark: string): Promise<{ png: Buffer; width: number; height: number } | null> {
  const x0 = Math.max(0, Math.floor((box.x - CROP_PAD) * dpr));
  const y0 = Math.max(0, Math.floor((box.y - CROP_PAD) * dpr));
  const x1 = Math.min(img.width, Math.ceil((box.x + box.width + CROP_PAD) * dpr));
  const y1 = Math.min(img.height, Math.ceil((box.y + box.height + CROP_PAD) * dpr));
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  const width = x1 - x0;
  const height = y1 - y0;
  const outline = outlineSvg(width, height, [
    { mark, box: { x: box.x * dpr - x0, y: box.y * dpr - y0, width: box.width * dpr, height: box.height * dpr } },
  ]);
  const png = await sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength), { raw: { width: img.width, height: img.height, channels: 4 } })
    .extract({ left: x0, top: y0, width, height })
    .composite([{ input: outline, left: 0, top: 0 }])
    .png()
    .toBuffer();
  return { png, width, height };
}

async function renderCrop(sharp: SharpModule, refImg: RawImage, implImg: RawImage, g: Marked, dpr: number, path: string): Promise<boolean> {
  const sides = (
    await Promise.all([
      g.ref === null ? null : cropSide(sharp, refImg, g.ref.box, dpr, g.mark),
      g.impl === null ? null : cropSide(sharp, implImg, g.impl.box, dpr, g.mark),
    ])
  ).filter((s): s is NonNullable<typeof s> => s !== null);
  if (sides.length === 0) return false;
  const width = sides.reduce((s, c) => s + c.width, 0) + CROP_GAP * (sides.length - 1);
  const height = Math.max(...sides.map((s) => s.height));
  let left = 0;
  const layers = sides.map((s) => {
    const layer = { input: s.png, left, top: 0 };
    left += s.width + CROP_GAP;
    return layer;
  });
  await sharp({ create: { width, height, channels: 4, background: WHITE } }).composite(layers).png().toFile(path);
  return true;
}

// ---------------------------------------------------------------------------
// Compare: a capture pair
// ---------------------------------------------------------------------------

const isContentBlock = (e: CaptureElement): boolean =>
  elementText(e).trim().length > 0 || ["img", "svg", "input", "button", "select", "textarea", "video", "canvas", "picture"].includes(e.tag);

export async function compareCaptures(refPath: string, implPath: string, opts: CliOptions, outputDir: string): Promise<ComparisonDocument> {
  const [refCap, implCap] = await Promise.all([loadCapture(refPath, "reference"), loadCapture(implPath, "implementation")]);

  const mismatches: Mismatch[] = contractMismatches(refCap.contract, implCap.contract).map((m) => ({ field: m.field, ref: m.ref, impl: m.impl }));
  const pageHeight = Math.max(refCap.contract.documentHeight, implCap.contract.documentHeight, 1);
  const coverage = maskCoverage(opts.masks, 1, refCap.contract.viewport.width, Math.ceil(pageHeight));
  if (coverage > MASK_CAP) mismatches.push({ field: "masks.coverage", ref: MASK_CAP, impl: round(coverage, 4) });
  if (mismatches.length > 0) return refusedDocument("compare", mismatches);

  const sharp = await loadSharp();
  const dpr = refCap.contract.dpr;
  const [refShot, implShot] = await Promise.all([loadScreenshot(sharp, refCap, "reference"), loadScreenshot(sharp, implCap, "implementation")]);
  const width = Math.max(refShot.width, implShot.width);
  const height = Math.max(refShot.height, implShot.height);
  const refImg = padImage(refShot, width, height);
  const implImg = padImage(implShot, width, height);
  const refMasked = applyMasks(refImg, opts.masks, dpr);
  const implMasked = applyMasks(implImg, opts.masks, dpr);

  const { percent, diff } = await pixelDiff(refMasked, implMasked, opts.threshold);
  const ssimSections: Section[] = refCap.sections.map((s) => ({
    id: s.id,
    box: { x: s.box.x * dpr, y: s.box.y * dpr, width: s.box.width * dpr, height: s.box.height * dpr },
  }));
  const ssim = ssimScores(refMasked, implMasked, ssimSections);

  // One mask policy for matching, deltas and scores: masked elements are out before matching.
  const ref = indexSide(refCap, opts.masks);
  const impl = indexSide(implCap, opts.masks);
  let matching: Matching;
  let rows: Row[];
  try {
    matching = matchSides(ref, impl);
    rows = deltaRows({ ref, impl, matching }, opts.masks);
  } catch (e) {
    throw new CompareFailure("DIFF", `block matching failed: ${(e as Error).message}`);
  }

  const approximate = refCap.source.approximate || implCap.source.approximate;
  const marked = assignMarks(rows);
  const deltas: Delta[] = [];
  for (const g of marked) {
    for (const row of g.rows) {
      deltas.push({
        mark: g.mark,
        status: row.status,
        ref: row.ref?.id ?? null,
        impl: row.impl?.id ?? null,
        label: label((row.ref ?? row.impl)!),
        property: row.property,
        refValue: row.refValue,
        implValue: row.implValue,
        delta: row.delta,
        approximate,
        severity: approximate && APPROXIMATE_GEOMETRY_RULES.has(row.rule) ? capApproximate(row.severity) : row.severity,
        rule: row.rule,
      });
    }
  }
  const refHeight = refCap.contract.documentHeight;
  const implHeight = implCap.contract.documentHeight;
  if (Math.abs(implHeight - refHeight) > geometryTolerance(ref, impl)) {
    const d = round(implHeight - refHeight, 2);
    const sev = warnFailSeverity(Math.abs(d), THRESHOLDS.size);
    deltas.push({
      mark: markName(marked.length),
      status: "changed",
      ref: null,
      impl: null,
      label: "document",
      property: "document-height",
      refValue: refHeight,
      implValue: implHeight,
      delta: d,
      approximate,
      severity: approximate ? capApproximate(sev) : sev,
      rule: "size",
    });
  }

  // Block scores over content blocks: elements that show text or are replaced or form content;
  // on a raster side, its text elements (an unread ink run is text that was not read).
  // A masked block is excluded here as it is from the delta rows and the pixel diff, so it
  // never counts toward the missing-share rule.
  const contentOf = (side: Side): CaptureElement[] =>
    side.elements.filter((e) => !masked(e, opts.masks) && (side.cap.source.approximate ? isRasterText(side, e) : isContentBlock(e)));
  const refBlocks = contentOf(ref);
  const implBlocks = contentOf(impl);
  const refIndex = new Map(refBlocks.map((e, i) => [e.id, i]));
  const implIndex = new Map(implBlocks.map((e, i) => [e.id, i]));
  const blockPairs: BlockPair[] = [];
  const usedRef = new Set<number>();
  const usedImpl = new Set<number>();
  // Text pairs may put several raster lines on one holder; block scores take them one-to-one.
  for (const [r, m] of [...matching.pairs, ...matching.textPairs.map((t) => [t.ref, t.impl] as const)]) {
    const ri = refIndex.get(r);
    const mi = implIndex.get(m);
    if (ri === undefined || mi === undefined || usedRef.has(ri) || usedImpl.has(mi)) continue;
    usedRef.add(ri);
    usedImpl.add(mi);
    blockPairs.push({ ref: ri, impl: mi });
  }
  const page = { width: refCap.contract.viewport.width, height: Math.max(refCap.contract.documentHeight, 1) };
  const b = blockScores(refBlocks.map(scoreBlock), implBlocks.map(scoreBlock), blockPairs, page);
  const scored = textScored(ref, impl);
  const blocks = {
    blockMatch: round(b.blockMatch, 4),
    position: b.position === null ? null : round(b.position, 4),
    text: b.text === null || !scored ? null : round(b.text, 4),
    colour: b.colour === null ? null : round(b.colour, 4),
    matched: b.matched,
    missing: b.missing,
    extra: b.extra,
  };

  const { severity, reasons } = overallSeverity({
    pixel: percent,
    ssim,
    deltas,
    missingShare: refBlocks.length === 0 ? null : b.missing / refBlocks.length,
    approximate,
  });
  if (!scored) {
    const which = [refCap.source.text === "not-scored" ? "reference" : null, implCap.source.text === "not-scored" ? "implementation" : null]
      .filter((s) => s !== null)
      .join(" and ");
    reasons.push(`text not scored: the ${which} was read without text, so no text rows, no text term in block matching, and scores.blocks.text is null`);
  }

  // Artifacts
  const code = newRunCode();
  const outlinesFor = (side: "ref" | "impl"): Outline[] =>
    marked
      .filter((g) => g[side] !== null)
      .map((g) => {
        const box = g[side]!.box;
        return { mark: g.mark, box: { x: box.x * dpr, y: box.y * dpr, width: box.width * dpr, height: box.height * dpr } };
      });
  const artifacts = await writeArtifacts(sharp, outputDir, refImg, implImg, diff, { ref: outlinesFor("ref"), impl: outlinesFor("impl") }, code);
  const crops: { mark: string; path: string }[] = [];
  try {
    for (const g of marked) {
      const path = join(outputDir, "crops", `${g.mark}.png`);
      if (await renderCrop(sharp, refImg, implImg, g, dpr, path)) crops.push({ mark: g.mark, path });
    }
  } catch (e) {
    throw new CompareFailure("WRITE", `writing crops failed: ${(e as Error).message}`);
  }

  return {
    ...emptyDocument("compare"),
    scores: { pixel: percent, ssim, blocks },
    deltas,
    documentHeight: { ref: refHeight, impl: implHeight },
    severity,
    severityBasis: "measured",
    severityReasons: reasons,
    geometry: approximate ? "approximate" : "exact",
    artifacts: { ...artifacts, crops },
  };
}

/** The file that marks a crops directory as compare.ts's own, so a later run may replace it. */
const CROPS_MARKER = ".designer-compare-crops";

async function writeArtifacts(
  sharp: SharpModule,
  outputDir: string,
  ref: RawImage,
  impl: RawImage,
  diff: RawImage,
  outlines: { ref: Outline[]; impl: Outline[] },
  code: string,
): Promise<{ diff: string; sideBySide: string; sideBySideCodeSha256: string }> {
  const diffPath = join(outputDir, "diff.png");
  const sideBySidePath = join(outputDir, "side-by-side.png");
  const cropsDir = join(outputDir, "crops");
  // Only a crops directory this script wrote is replaced: it carries compare.ts's marker and
  // nothing but PNG files beside it. Anything else is the user's.
  const marker = join(cropsDir, CROPS_MARKER);
  if (existsSync(cropsDir) && readdirSync(cropsDir).length > 0) {
    const foreign = !existsSync(marker) || readdirSync(cropsDir, { withFileTypes: true }).some((e) => e.name !== CROPS_MARKER && (!e.isFile() || !e.name.endsWith(".png")));
    if (foreign) throw new CompareFailure("WRITE", `${cropsDir} holds files compare.ts did not write; choose an empty --output directory`);
  }
  try {
    rmSync(cropsDir, { recursive: true, force: true });
    mkdirSync(cropsDir, { recursive: true });
    writeFileSync(marker, "written by designer compare.ts; this directory is replaced on the next comparison\n");
    await Bun.write(diffPath, await toPng(sharp, diff));
    await Bun.write(sideBySidePath, await renderComposite(sharp, ref, impl, diff, outlines, code));
  } catch (e) {
    throw new CompareFailure("WRITE", `writing artifacts failed: ${(e as Error).message}`);
  }
  return { diff: diffPath, sideBySide: sideBySidePath, sideBySideCodeSha256: createHash("sha256").update(code).digest("hex") };
}

// ---------------------------------------------------------------------------
// Compare: an image pair
// ---------------------------------------------------------------------------

export async function compareImages(refPath: string, implPath: string, opts: CliOptions, outputDir: string): Promise<ComparisonDocument> {
  const coverage = maskCoverage(opts.masks, 1, opts.width, opts.height);
  if (coverage > MASK_CAP) return refusedDocument("compare", [{ field: "masks.coverage", ref: MASK_CAP, impl: round(coverage, 4) }]);
  const sharp = await loadSharp();
  const [refImg, implImg] = await Promise.all([
    fitImage(sharp, refPath, opts.width, opts.height, "reference"),
    fitImage(sharp, implPath, opts.width, opts.height, "implementation"),
  ]);
  const refMasked = applyMasks(refImg, opts.masks, 1);
  const implMasked = applyMasks(implImg, opts.masks, 1);
  const { percent, diff } = await pixelDiff(refMasked, implMasked, opts.threshold);
  const ssim = ssimScores(refMasked, implMasked, pairBands(refMasked, implMasked));
  const { severity, reasons } = overallSeverity({ pixel: percent, ssim, deltas: [], missingShare: null, approximate: false });
  const artifacts = await writeArtifacts(sharp, outputDir, refImg, implImg, diff, { ref: [], impl: [] }, newRunCode());
  return {
    ...emptyDocument("compare"),
    scores: { pixel: percent, ssim, blocks: null },
    severity,
    severityBasis: "measured",
    severityReasons: reasons,
    artifacts: { ...artifacts, crops: [] },
  };
}

// ---------------------------------------------------------------------------
// Single image
// ---------------------------------------------------------------------------

async function loadJudge(path: string): Promise<{ judge: Extract<JudgeDocument, { mode: "single" }> | null; problem: string | null }> {
  try {
    const doc = await readDocument(path, "judge");
    if (doc.mode !== "single") return { judge: null, problem: `judge ${path} is a ${doc.mode}-mode judgement, not single` };
    return { judge: doc, problem: null };
  } catch (e) {
    if (e instanceof SchemaError) return { judge: null, problem: `judge ${path} is not valid: ${e.message}` };
    throw e;
  }
}

export async function compareSingle(input: string, judgePath: string | null): Promise<ComparisonDocument> {
  const kind = inputKind(input, "single input");
  const cap = kind === "capture" ? await loadCapture(input, "single input") : null;
  const judged = judgePath === null ? { judge: null, problem: "no judge given" } : await loadJudge(judgePath);

  const parts: Severity[] = [];
  const reasons: string[] = [];
  const measured = cap !== null && cap.axe !== null;
  if (cap !== null && cap.axe !== null) {
    for (const v of cap.axe.violations) {
      const impact: AxeImpact = v.impact ?? "moderate";
      const s = SINGLE.axeImpact[impact];
      parts.push(s);
      if (s !== "PASS") reasons.push(`axe ${v.id} (${v.impact ?? "no impact given, read as moderate"}) → ${s}`);
    }
  }
  if (judged.judge !== null) {
    const s = SINGLE.judgeVerdict[judged.judge.verdict];
    parts.push(s);
    reasons.push(`judge ${judged.judge.verdict} (${judged.judge.models.join(", ")}) → ${s}`);
  }
  if (!measured && judged.judge === null) {
    const why = cap === null ? "an image has no measurement of its own" : "the capture has no axe audit";
    throw new CompareFailure("INPUT", `single mode measured nothing: ${why}, and there is no valid judge (${judged.problem})`);
  }
  if (judged.judge === null && judgePath !== null) reasons.push(`judge not used: ${judged.problem}`);

  let severity = maxSeverity(parts);
  // A judge alone never yields CRITICAL; neither does axe (its map tops out at FAIL).
  if (severity === "CRITICAL") severity = "FAIL";
  if (reasons.length === 0) reasons.push("every measured dimension is PASS");
  const basis: ComparisonDocument["severityBasis"] = measured ? (judged.judge !== null ? "measured+judged" : "measured") : "judged";
  return {
    ...emptyDocument("single"),
    severity,
    severityBasis: basis,
    severityReasons: reasons,
    geometry: cap === null ? null : EXACT_SOURCE_KINDS.includes(cap.source.kind) ? "exact" : "approximate",
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(argv: string[]): Promise<number> {
  let doc: ComparisonDocument;
  try {
    const opts = parseCli(argv);
    if (opts === "help") {
      run.written = true;
      process.stdout.write(HELP);
      return 0;
    }
    const outputDir = run.outputDir!;
    try {
      mkdirSync(outputDir, { recursive: true });
    } catch (e) {
      throw new CompareFailure("WRITE", `Output directory is not writable: ${outputDir}: ${(e as Error).message}`);
    }
    if (opts.single !== null) {
      doc = await compareSingle(opts.single, opts.judge);
    } else {
      const refKind = inputKind(opts.ref!, "Reference");
      const implKind = inputKind(opts.impl!, "Implementation");
      if (refKind !== implKind) {
        throw new CompareFailure("INPUT", `both sides must be captures or both images; got ${refKind === "image" ? "an image" : "a capture"} reference and ${implKind === "image" ? "an image" : "a capture"} implementation`);
      }
      doc = refKind === "capture" ? await compareCaptures(opts.ref!, opts.impl!, opts, outputDir) : await compareImages(opts.ref!, opts.impl!, opts, outputDir);
    }
  } catch (e) {
    const failure = e instanceof CompareFailure ? e : new CompareFailure("RUNTIME", e instanceof Error ? (e.stack ?? e.message) : String(e));
    process.stderr.write(`ERROR: ${failure.message}\n`);
    doc = errorDocument(run.mode, failure.code, failure.message);
  }
  if (doc.status === "refused") {
    for (const m of doc.refused!.mismatches) process.stderr.write(`REFUSED: ${m.field} differs: reference ${String(m.ref)}, implementation ${String(m.impl)}\n`);
  }
  const wrote = emitDocument(doc);
  if (!wrote && run.outputDir !== null) return 1;
  return exitCodeFor(doc);
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
