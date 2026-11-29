/**
 * CIEDE2000 colour difference, plus the conversions that feed it: CSS colour strings → XYZ (D65)
 * → CIELAB.
 *
 * Why CIEDE2000 and not a Euclidean RGB distance: equal RGB steps are not equal visible steps.
 * Two dark greys 10 units apart look identical while two blues 10 units apart can look different.
 * CIEDE2000 corrects CIELAB's remaining non-uniformity (hue rotation in the blues, lightness and
 * chroma weighting), so one threshold means roughly the same visible difference anywhere in the
 * gamut. That is what lets a single "ΔE warn 2 / fail 5" rule apply to every colour on a page.
 *
 * Why the parser accepts modern syntax: Chromium serialises a computed colour in the syntax it was
 * authored in. Tailwind v4 / shadcn themes are written in `oklch()`, and a translucent variant
 * (`bg-primary/90`) comes back as `oklab(... / 0.9)`, so a parser that only knew `rgb()` would
 * fail on almost every themed element.
 *
 * Reference white: CIELAB here is computed against D65, the white point of sRGB and of OKLab, so
 * neither needs chromatic adaptation. CSS `lab()` / `lch()` are defined against D50 and are adapted
 * to D65 with the Bradford matrix before conversion. The choice only has to be the same on both
 * sides of a comparison; D65 keeps the common inputs adaptation-free.
 *
 * Out-of-gamut colours (an `oklch()` outside sRGB) are converted without clipping, so they keep
 * their true position in CIELAB rather than collapsing onto the gamut boundary.
 */

/** A CIELAB colour: L in [0, 100], a and b unbounded (roughly ±128 for sRGB). */
export interface Lab {
  readonly L: number;
  readonly a: number;
  readonly b: number;
}

/** CIE XYZ tristimulus values, Y = 1 for the reference white. */
export interface Xyz {
  readonly X: number;
  readonly Y: number;
  readonly Z: number;
}

/** An sRGB colour with 8-bit channels (0–255). Values outside the range are rejected. */
export interface Rgb255 {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** A parsed CSS colour: its position in XYZ (D65) and its alpha in [0, 1]. */
export interface ParsedColour {
  readonly xyz: Xyz;
  readonly alpha: number;
}

/** Optional parametric weighting factors of CIEDE2000; all 1 for the reference conditions. */
export interface Ciede2000Weights {
  readonly kL?: number;
  readonly kC?: number;
  readonly kH?: number;
}

/**
 * D65 reference white from its chromaticity (x 0.3127, y 0.3290), as CSS Color 4 defines it. The
 * sRGB matrix and the Bradford matrix below are derived from the same chromaticities, so sRGB white,
 * `oklch(1 0 0)` and `lab(100 0 0)` all land on L 100, a 0, b 0.
 */
const D65_WHITE: Xyz = { X: 0.3127 / 0.329, Y: 1.0, Z: (1.0 - 0.3127 - 0.329) / 0.329 };

/** D50 reference white, used only to read CSS `lab()` / `lch()`. */
const D50_WHITE: Xyz = { X: 0.3457 / 0.3585, Y: 1.0, Z: (1.0 - 0.3457 - 0.3585) / 0.3585 };

/** Bradford chromatic adaptation D50 → D65, as specified by CSS Color 4. */
const D50_TO_D65 = [
  [0.955473421488075, -0.02309845494876471, 0.06325924320057072],
  [-0.0283697093338637, 1.0099953980813041, 0.021041441191917323],
  [0.012314014864481998, -0.020507649298898964, 1.330365926242124],
] as const;

const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;

function assertFinite(value: number, name: string): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number, got ${String(value)}`);
  }
}

function assertLab(lab: Lab, name: string): void {
  if (lab === null || typeof lab !== "object") {
    throw new TypeError(`${name} must be a Lab object, got ${String(lab)}`);
  }
  assertFinite(lab.L, `${name}.L`);
  assertFinite(lab.a, `${name}.a`);
  assertFinite(lab.b, `${name}.b`);
}

/** sRGB transfer function, encoded [0,1] → linear light. Extended symmetrically below zero. */
function srgbToLinear(c: number): number {
  const sign = c < 0 ? -1 : 1;
  const abs = Math.abs(c);
  return abs <= 0.04045 ? c / 12.92 : sign * Math.pow((abs + 0.055) / 1.055, 2.4);
}

/** Linear sRGB (D65) → XYZ (D65), the exact rational matrix of CSS Color 4. */
function linearSrgbToXyz(r: number, g: number, b: number): Xyz {
  return {
    X: (506752 / 1228815) * r + (87881 / 245763) * g + (12673 / 70218) * b,
    Y: (87098 / 409605) * r + (175762 / 245763) * g + (12673 / 175545) * b,
    Z: (7918 / 409605) * r + (87881 / 737289) * g + (1001167 / 1053270) * b,
  };
}

/** OKLab → linear sRGB (Björn Ottosson's published matrices). */
function oklabToLinearSrgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** CIELAB relative to `white` → XYZ. */
function labToXyz(L: number, a: number, b: number, white: Xyz): Xyz {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const fx3 = fx ** 3;
  const fz3 = fz ** 3;
  const xr = fx3 > LAB_EPSILON ? fx3 : (116 * fx - 16) / LAB_KAPPA;
  const yr = L > LAB_KAPPA * LAB_EPSILON ? fy ** 3 : L / LAB_KAPPA;
  const zr = fz3 > LAB_EPSILON ? fz3 : (116 * fz - 16) / LAB_KAPPA;
  return { X: xr * white.X, Y: yr * white.Y, Z: zr * white.Z };
}

function adaptD50ToD65(xyz: Xyz): Xyz {
  const [r0, r1, r2] = D50_TO_D65;
  return {
    X: r0[0] * xyz.X + r0[1] * xyz.Y + r0[2] * xyz.Z,
    Y: r1[0] * xyz.X + r1[1] * xyz.Y + r1[2] * xyz.Z,
    Z: r2[0] * xyz.X + r2[1] * xyz.Y + r2[2] * xyz.Z,
  };
}

/** XYZ (D65, Y of white = 1) → CIELAB (D65). */
export function xyzToLab(xyz: Xyz): Lab {
  assertFinite(xyz.X, "xyz.X");
  assertFinite(xyz.Y, "xyz.Y");
  assertFinite(xyz.Z, "xyz.Z");
  const f = (t: number): number => (t > LAB_EPSILON ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116);
  const fx = f(xyz.X / D65_WHITE.X);
  const fy = f(xyz.Y / D65_WHITE.Y);
  const fz = f(xyz.Z / D65_WHITE.Z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

/** An 8-bit sRGB colour → XYZ (D65). Throws on a channel outside 0–255. */
export function srgbToXyz(rgb: Rgb255): Xyz {
  for (const key of ["r", "g", "b"] as const) {
    const v = rgb[key];
    assertFinite(v, `rgb.${key}`);
    if (v < 0 || v > 255) throw new RangeError(`rgb.${key} must be within 0–255, got ${v}`);
  }
  return linearSrgbToXyz(
    srgbToLinear(rgb.r / 255),
    srgbToLinear(rgb.g / 255),
    srgbToLinear(rgb.b / 255),
  );
}

/** An 8-bit sRGB colour → CIELAB (D65). */
export function srgbToLab(rgb: Rgb255): Lab {
  return xyzToLab(srgbToXyz(rgb));
}

/**
 * CIEDE2000 colour difference ΔE00 between two CIELAB colours (Sharma, Wu and Dalal 2005).
 *
 * Symmetric, zero for identical inputs. A ΔE00 near 1 is about the smallest difference a trained
 * observer notices side by side; 2–5 is noticeable on inspection; above 5 reads as a different
 * colour.
 */
export function ciede2000(lab1: Lab, lab2: Lab, weights: Ciede2000Weights = {}): number {
  assertLab(lab1, "lab1");
  assertLab(lab2, "lab2");
  const kL = weights.kL ?? 1;
  const kC = weights.kC ?? 1;
  const kH = weights.kH ?? 1;
  for (const [name, k] of [["kL", kL], ["kC", kC], ["kH", kH]] as const) {
    assertFinite(k, name);
    if (k <= 0) throw new RangeError(`${name} must be positive, got ${k}`);
  }

  const { L: L1, a: a1, b: b1 } = lab1;
  const { L: L2, a: a2, b: b2 } = lab2;
  const rad = Math.PI / 180;
  const pow25to7 = 6103515625; // 25^7

  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Cbar ** 7;
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + pow25to7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);

  // Hue angles in degrees, [0, 360); zero chroma means the hue is undefined and taken as 0.
  const hueDeg = (b: number, ap: number): number => {
    if (b === 0 && ap === 0) return 0;
    const h = Math.atan2(b, ap) / rad;
    return h < 0 ? h + 360 : h;
  };
  const h1p = hueDeg(b1, a1p);
  const h2p = hueDeg(b2, a2p);

  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp: number;
  if (C1p * C2p === 0) {
    dhp = 0;
  } else if (Math.abs(h2p - h1p) <= 180) {
    dhp = h2p - h1p;
  } else if (h2p - h1p > 180) {
    dhp = h2p - h1p - 360;
  } else {
    dhp = h2p - h1p + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);

  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp: number;
  if (C1p * C2p === 0) {
    hbarp = h1p + h2p;
  } else if (Math.abs(h1p - h2p) <= 180) {
    hbarp = (h1p + h2p) / 2;
  } else if (h1p + h2p < 360) {
    hbarp = (h1p + h2p + 360) / 2;
  } else {
    hbarp = (h1p + h2p - 360) / 2;
  }

  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * rad) +
    0.24 * Math.cos(2 * hbarp * rad) +
    0.32 * Math.cos((3 * hbarp + 6) * rad) -
    0.2 * Math.cos((4 * hbarp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2));
  const Cbarp7 = Cbarp ** 7;
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + pow25to7));
  const Lm50sq = (Lbarp - 50) ** 2;
  const SL = 1 + (0.015 * Lm50sq) / Math.sqrt(20 + Lm50sq);
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin(2 * dTheta * rad) * RC;

  const tL = dLp / (kL * SL);
  const tC = dCp / (kC * SC);
  const tH = dHp / (kH * SH);
  return Math.sqrt(tL * tL + tC * tC + tH * tH + RT * tC * tH);
}

// ---------------------------------------------------------------------------
// CSS colour parsing
// ---------------------------------------------------------------------------

/** Thrown when a string is not a CSS colour this parser understands. */
export class ColourParseError extends Error {
  constructor(
    readonly input: string,
    reason: string,
  ) {
    super(`cannot parse CSS colour ${JSON.stringify(input)}: ${reason}`);
    this.name = "ColourParseError";
  }
}

const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/** One token of a colour function: a number, a percentage, an angle, or the keyword `none`. */
interface Component {
  readonly value: number;
  readonly unit: "" | "%" | "deg" | "rad" | "grad" | "turn";
  readonly none: boolean;
}

function parseComponent(token: string, input: string): Component {
  if (token === "none") return { value: 0, unit: "", none: true };
  const m = /^(.*?)(%|deg|rad|grad|turn)?$/i.exec(token);
  const num = m?.[1] ?? "";
  if (!NUMBER_RE.test(num)) throw new ColourParseError(input, `invalid component ${JSON.stringify(token)}`);
  const unit = (m?.[2]?.toLowerCase() ?? "") as Component["unit"];
  return { value: Number(num), unit, none: false };
}

/**
 * Splits a function body into its channel components and optional alpha. Accepts both the legacy
 * comma syntax (`255, 0, 0, 0.5`) and the modern space syntax (`255 0 0 / 0.5`).
 */
function splitArgs(body: string, input: string): { channels: Component[]; alpha: Component | undefined } {
  const trimmed = body.trim();
  let channelPart = trimmed;
  let alphaPart: string | undefined;
  let tokens: string[];
  if (trimmed.includes(",")) {
    if (trimmed.includes("/")) throw new ColourParseError(input, "mixes comma and slash syntax");
    tokens = trimmed.split(",").map((t) => t.trim());
    if (tokens.length === 4) alphaPart = tokens.pop();
  } else {
    const slash = trimmed.split("/");
    if (slash.length > 2) throw new ColourParseError(input, "more than one '/'");
    channelPart = (slash[0] ?? "").trim();
    alphaPart = slash[1]?.trim();
    tokens = channelPart.split(/\s+/).filter((t) => t.length > 0);
  }
  if (tokens.length !== 3) throw new ColourParseError(input, `expected 3 channels, got ${tokens.length}`);
  if (tokens.some((t) => t.length === 0)) throw new ColourParseError(input, "empty channel");
  const channels = tokens.map((t) => parseComponent(t, input));
  const alpha = alphaPart === undefined ? undefined : parseComponent(alphaPart, input);
  return { channels, alpha };
}

function alphaOf(c: Component | undefined, input: string): number {
  if (c === undefined) return 1;
  if (c.none) return 0;
  if (c.unit !== "" && c.unit !== "%") throw new ColourParseError(input, "alpha must be a number or percentage");
  const a = c.unit === "%" ? c.value / 100 : c.value;
  return Math.min(1, Math.max(0, a));
}

function hueDegrees(c: Component, input: string): number {
  if (c.none) return 0;
  switch (c.unit) {
    case "":
    case "deg":
      return c.value;
    case "rad":
      return (c.value * 180) / Math.PI;
    case "grad":
      return c.value * 0.9;
    case "turn":
      return c.value * 360;
    default:
      throw new ColourParseError(input, "hue must be a number or an angle");
  }
}

/** A plain number, or a percentage scaled so that 100% = `percentScale`. Angles are rejected. */
function scalar(c: Component, percentScale: number, input: string): number {
  if (c.none) return 0;
  if (c.unit === "") return c.value;
  if (c.unit === "%") return (c.value / 100) * percentScale;
  throw new ColourParseError(input, `unexpected unit ${c.unit}`);
}

function parseHex(hex: string, input: string): ParsedColour {
  if (!/^[0-9a-f]+$/i.test(hex) || ![3, 4, 6, 8].includes(hex.length)) {
    throw new ColourParseError(input, "hex colour must have 3, 4, 6 or 8 hex digits");
  }
  const full = hex.length <= 4 ? [...hex].map((ch) => ch + ch).join("") : hex;
  const byte = (i: number): number => parseInt(full.slice(i * 2, i * 2 + 2), 16);
  const alpha = full.length === 8 ? byte(3) / 255 : 1;
  return { xyz: srgbToXyz({ r: byte(0), g: byte(1), b: byte(2) }), alpha };
}

/**
 * Parses a CSS colour string into XYZ (D65) and alpha.
 *
 * Accepts what a computed style can contain: `#rgb[a]`, `#rrggbb[aa]`, `rgb()` / `rgba()` (comma
 * or space syntax, numbers or percentages), `oklch()`, `oklab()`, `lab()`, `lch()`,
 * `color(srgb …)`, `color(srgb-linear …)` and `transparent`. Named colours other than
 * `transparent` are not accepted: computed styles never return them.
 *
 * Throws {@link ColourParseError} on anything else, including legacy `rgb()` channels outside
 * 0–255.
 */
export function parseCssColour(input: string): ParsedColour {
  if (typeof input !== "string") {
    throw new TypeError(`parseCssColour expects a string, got ${typeof input}`);
  }
  const s = input.trim().toLowerCase();
  if (s.length === 0) throw new ColourParseError(input, "empty string");
  if (s === "transparent") return { xyz: { X: 0, Y: 0, Z: 0 }, alpha: 0 };
  if (s.startsWith("#")) return parseHex(s.slice(1), input);

  const fn = /^([a-z-]+)\((.*)\)$/.exec(s);
  if (!fn) throw new ColourParseError(input, "not a hex colour or a colour function");
  const name = fn[1] ?? "";
  const body = fn[2] ?? "";

  if (name === "color") {
    const m = /^\s*(srgb|srgb-linear)\s+(.*)$/.exec(body);
    if (!m) throw new ColourParseError(input, "only color(srgb …) and color(srgb-linear …) are supported");
    const { channels, alpha } = splitArgs(m[2] ?? "", input);
    const [r, g, b] = channels.map((c) => scalar(c, 1, input)) as [number, number, number];
    const xyz =
      m[1] === "srgb"
        ? linearSrgbToXyz(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b))
        : linearSrgbToXyz(r, g, b);
    return { xyz, alpha: alphaOf(alpha, input) };
  }

  const { channels, alpha } = splitArgs(body, input);
  const [c0, c1, c2] = channels as [Component, Component, Component];
  const a = alphaOf(alpha, input);

  switch (name) {
    case "rgb":
    case "rgba": {
      const vals = [c0, c1, c2].map((c) => scalar(c, 255, input));
      // Modern syntax clamps; reject only nonsense, so an out-of-range value is an error rather
      // than a silently different colour.
      for (const v of vals) {
        if (v < 0 || v > 255) throw new ColourParseError(input, `rgb channel ${v} outside 0–255`);
      }
      const [r, g, b] = vals as [number, number, number];
      return { xyz: srgbToXyz({ r, g, b }), alpha: a };
    }
    case "oklab": {
      const L = scalar(c0, 1, input);
      const A = scalar(c1, 0.4, input);
      const B = scalar(c2, 0.4, input);
      const [r, g, b] = oklabToLinearSrgb(L, A, B);
      return { xyz: linearSrgbToXyz(r, g, b), alpha: a };
    }
    case "oklch": {
      const L = scalar(c0, 1, input);
      const C = Math.max(0, scalar(c1, 0.4, input));
      const h = (hueDegrees(c2, input) * Math.PI) / 180;
      const [r, g, b] = oklabToLinearSrgb(L, C * Math.cos(h), C * Math.sin(h));
      return { xyz: linearSrgbToXyz(r, g, b), alpha: a };
    }
    case "lab": {
      const L = scalar(c0, 100, input);
      const A = scalar(c1, 125, input);
      const B = scalar(c2, 125, input);
      return { xyz: adaptD50ToD65(labToXyz(L, A, B, D50_WHITE)), alpha: a };
    }
    case "lch": {
      const L = scalar(c0, 100, input);
      const C = Math.max(0, scalar(c1, 150, input));
      const h = (hueDegrees(c2, input) * Math.PI) / 180;
      return {
        xyz: adaptD50ToD65(labToXyz(L, C * Math.cos(h), C * Math.sin(h), D50_WHITE)),
        alpha: a,
      };
    }
    default:
      throw new ColourParseError(input, `unsupported colour function ${name}()`);
  }
}

/** Like {@link parseCssColour}, but returns `undefined` instead of throwing on unparseable input. */
export function tryParseCssColour(input: string): ParsedColour | undefined {
  try {
    return parseCssColour(input);
  } catch (err) {
    if (err instanceof ColourParseError) return undefined;
    throw err;
  }
}

/** A CSS colour string → CIELAB (D65). Alpha is dropped; see {@link deltaE2000Css}. */
export function cssColourToLab(input: string): Lab {
  return xyzToLab(parseCssColour(input).xyz);
}

/**
 * ΔE00 between two CSS colour strings, on their colour channels only.
 *
 * Alpha is ignored on purpose: how a translucent colour looks depends on what is behind it, which
 * a computed style does not say. Callers that know the backdrop composite first; callers checking
 * token membership (where `bg-primary/90` must count as `primary`) want alpha ignored.
 */
export function deltaE2000Css(a: string, b: string, weights?: Ciede2000Weights): number {
  return ciede2000(cssColourToLab(a), cssColourToLab(b), weights);
}
