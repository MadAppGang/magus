/**
 * Structural similarity (SSIM, Wang, Bovik, Sheikh and Simoncelli 2004) on greyscale images, with
 * the reference parameters: an 11×11 Gaussian window, σ = 1.5, K1 = 0.01, K2 = 0.03, L = 255.
 *
 * Why SSIM next to a pixel diff: a pixel diff counts how many pixels changed, not whether the
 * change matters. A 1px shift of a text block flips thousands of pixels yet looks the same, while a
 * lost border flips a few hundred and looks broken. SSIM compares local luminance, contrast and
 * structure, so it tracks the second kind of change more closely than the first.
 *
 * Why per section: one SSIM for a whole page averages a broken header into a sea of unchanged
 * whitespace. Scoring each section (landmark, band) separately keeps a local failure visible, and
 * the area-weighted mean still gives one page-level number.
 *
 * Window handling: the window is applied only where it fits entirely inside the region ("valid"
 * filtering, as in the reference implementation), so no padding values leak into the score. A
 * region narrower or shorter than 11 px uses the largest odd window that fits, with the same σ.
 */

/** A single-channel image, row-major, values on the scale given by `dynamicRange` (0–255 by default). */
export interface GreyImage {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

/** An axis-aligned rectangle in image pixels. Fractional values are expanded outward to whole pixels. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SsimOptions {
  /** Restrict the score to this rectangle (clipped to the image). Default: the whole image. */
  readonly region?: Box;
  /** The value range of the data (L in the SSIM constants). Default 255. */
  readonly dynamicRange?: number;
}

/** A section to score: an id the caller understands and its box, the same on both images. */
export interface Section {
  readonly id: string;
  readonly box: Box;
}

/** One section's score. `area` is the clipped pixel area that weights it in the mean. */
export interface SectionScore {
  readonly id: string;
  readonly box: Box;
  readonly area: number;
  readonly ssim: number;
}

/** Per-section SSIM, their area-weighted mean, and the worst section. */
export interface SectionedSsim {
  readonly weightedMean: number;
  readonly sections: readonly SectionScore[];
  readonly worst: { readonly id: string; readonly ssim: number };
  /** Ids of sections that fell entirely outside the image and were not scored. */
  readonly excluded: readonly string[];
}

export const SSIM_WINDOW = 11;
export const SSIM_SIGMA = 1.5;
const K1 = 0.01;
const K2 = 0.03;

function assertImage(img: GreyImage, name: string): void {
  if (img === null || typeof img !== "object") throw new TypeError(`${name} must be an image object`);
  const { width, height, data } = img;
  if (!Number.isInteger(width) || width <= 0) throw new RangeError(`${name}.width must be a positive integer, got ${width}`);
  if (!Number.isInteger(height) || height <= 0) throw new RangeError(`${name}.height must be a positive integer, got ${height}`);
  if (data === null || typeof data !== "object" || typeof data.length !== "number") {
    throw new TypeError(`${name}.data must be array-like`);
  }
  if (data.length !== width * height) {
    throw new RangeError(`${name}.data has ${data.length} values, expected width×height = ${width * height}`);
  }
}

/**
 * Converts interleaved RGBA (or RGB with `channels: 3`) to luma with the ITU-R BT.601 weights
 * (0.299, 0.587, 0.114), the conversion the SSIM literature reports its results on. Alpha is
 * ignored: screenshots are opaque.
 */
export function toLuma(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  channels: 3 | 4 = 4,
): GreyImage {
  if (!Number.isInteger(width) || width <= 0) throw new RangeError(`width must be a positive integer, got ${width}`);
  if (!Number.isInteger(height) || height <= 0) throw new RangeError(`height must be a positive integer, got ${height}`);
  if (channels !== 3 && channels !== 4) throw new RangeError(`channels must be 3 or 4, got ${String(channels)}`);
  if (pixels.length !== width * height * channels) {
    throw new RangeError(`pixel buffer has ${pixels.length} values, expected ${width * height * channels}`);
  }
  const out = new Float64Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += channels) {
    out[i] = 0.299 * pixels[p]! + 0.587 * pixels[p + 1]! + 0.114 * pixels[p + 2]!;
  }
  return { width, height, data: out };
}

/** Normalised 1-D Gaussian kernel of odd `size`. The 2-D window is its outer product. */
function gaussianKernel(size: number, sigma: number): Float64Array {
  const k = new Float64Array(size);
  const half = (size - 1) / 2;
  let sum = 0;
  for (let i = 0; i < size; i++) {
    const d = i - half;
    k[i] = Math.exp(-(d * d) / (2 * sigma * sigma));
    sum += k[i]!;
  }
  for (let i = 0; i < size; i++) k[i] = k[i]! / sum;
  return k;
}

/** Integer pixel rectangle [x0, x1) × [y0, y1) of `box` clipped to the image; null when empty. */
function clipBox(box: Box, width: number, height: number): { x0: number; y0: number; x1: number; y1: number } | null {
  for (const key of ["x", "y", "width", "height"] as const) {
    const v = box[key];
    if (typeof v !== "number" || !Number.isFinite(v)) throw new TypeError(`box.${key} must be a finite number, got ${String(v)}`);
  }
  if (box.width < 0 || box.height < 0) throw new RangeError("box width and height must be ≥ 0");
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(width, Math.ceil(box.x + box.width));
  const y1 = Math.min(height, Math.ceil(box.y + box.height));
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/**
 * Separable "valid" Gaussian filter of the region [x0,x1)×[y0,y1) of `src` (row stride `stride`),
 * where `f` maps each source pair to the value being filtered. Output is (w−k+1)×(h−k+1).
 */
function filterValid(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  stride: number,
  r: { x0: number; y0: number; x1: number; y1: number },
  kernel: Float64Array,
  f: (x: number, y: number) => number,
): Float64Array {
  const k = kernel.length;
  const w = r.x1 - r.x0;
  const h = r.y1 - r.y0;
  const ow = w - k + 1;
  const oh = h - k + 1;
  const horiz = new Float64Array(ow * h);
  const rowBuf = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const base = (r.y0 + y) * stride + r.x0;
    for (let x = 0; x < w; x++) rowBuf[x] = f(a[base + x]!, b[base + x]!);
    for (let x = 0; x < ow; x++) {
      let s = 0;
      for (let t = 0; t < k; t++) s += kernel[t]! * rowBuf[x + t]!;
      horiz[y * ow + x] = s;
    }
  }
  const out = new Float64Array(ow * oh);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let s = 0;
      for (let t = 0; t < k; t++) s += kernel[t]! * horiz[(y + t) * ow + x]!;
      out[y * ow + x] = s;
    }
  }
  return out;
}

/**
 * Mean SSIM of two same-sized greyscale images (or of one region of both). 1.0 means
 * identical; values fall towards 0 (and can go slightly negative) as structure diverges.
 */
export function ssim(a: GreyImage, b: GreyImage, options: SsimOptions = {}): number {
  assertImage(a, "a");
  assertImage(b, "b");
  if (a.width !== b.width || a.height !== b.height) {
    throw new RangeError(`images differ in size: ${a.width}×${a.height} vs ${b.width}×${b.height}`);
  }
  const L = options.dynamicRange ?? 255;
  if (typeof L !== "number" || !Number.isFinite(L) || L <= 0) throw new RangeError(`dynamicRange must be > 0, got ${String(L)}`);

  const region = options.region ?? { x: 0, y: 0, width: a.width, height: a.height };
  const r = clipBox(region, a.width, a.height);
  if (r === null) throw new RangeError("region lies entirely outside the image");

  const minSide = Math.min(r.x1 - r.x0, r.y1 - r.y0);
  const size = Math.min(SSIM_WINDOW, minSide % 2 === 1 ? minSide : minSide - 1);
  const kernel = gaussianKernel(size, SSIM_SIGMA);

  const muA = filterValid(a.data, b.data, a.width, r, kernel, (x) => x);
  const muB = filterValid(a.data, b.data, a.width, r, kernel, (_, y) => y);
  const aa = filterValid(a.data, b.data, a.width, r, kernel, (x) => x * x);
  const bb = filterValid(a.data, b.data, a.width, r, kernel, (_, y) => y * y);
  const ab = filterValid(a.data, b.data, a.width, r, kernel, (x, y) => x * y);

  const c1 = (K1 * L) ** 2;
  const c2 = (K2 * L) ** 2;
  let sum = 0;
  for (let i = 0; i < muA.length; i++) {
    const ma = muA[i]!;
    const mb = muB[i]!;
    const va = aa[i]! - ma * ma;
    const vb = bb[i]! - mb * mb;
    const cov = ab[i]! - ma * mb;
    sum += ((2 * ma * mb + c1) * (2 * cov + c2)) / ((ma * ma + mb * mb + c1) * (va + vb + c2));
  }
  return sum / muA.length;
}

/**
 * SSIM per section and their area-weighted mean.
 *
 * Each section's box is clipped to the images (which must be the same size). A section entirely
 * outside them is listed in `excluded` and carries no weight. Weighting by area means a large
 * section that changed moves the mean more than a small one, while `worst` keeps the small one
 * visible. Throws when no section can be scored.
 */
export function ssimBySection(
  a: GreyImage,
  b: GreyImage,
  sections: readonly Section[],
  options: Omit<SsimOptions, "region"> = {},
): SectionedSsim {
  if (!Array.isArray(sections)) throw new TypeError("sections must be an array");
  assertImage(a, "a");
  const seen = new Set<string>();
  const scored: SectionScore[] = [];
  const excluded: string[] = [];
  for (const s of sections) {
    if (typeof s?.id !== "string" || s.id.length === 0) throw new TypeError("every section needs a non-empty string id");
    if (seen.has(s.id)) throw new RangeError(`duplicate section id ${JSON.stringify(s.id)}`);
    seen.add(s.id);
    const r = clipBox(s.box, a.width, a.height);
    if (r === null) {
      excluded.push(s.id);
      continue;
    }
    const box: Box = { x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0 };
    scored.push({ id: s.id, box, area: box.width * box.height, ssim: ssim(a, b, { ...options, region: box }) });
  }
  if (scored.length === 0) throw new RangeError("no section overlaps the image");

  let weighted = 0;
  let total = 0;
  let worst = scored[0]!;
  for (const s of scored) {
    weighted += s.ssim * s.area;
    total += s.area;
    if (s.ssim < worst.ssim) worst = s;
  }
  return { weightedMean: weighted / total, sections: scored, worst: { id: worst.id, ssim: worst.ssim }, excluded };
}
