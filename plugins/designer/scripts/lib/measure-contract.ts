#!/usr/bin/env bun
/**
 * measure-contract.ts — the one owner of how designer measures.
 *
 * Everything a capture, comparison or layout check depends on lives here and nowhere else:
 * the capture contract and which of its fields refuse a comparison, the predefined list of
 * computed properties read from the rendering engine (`PROPERTIES`), the layout tolerances,
 * every review threshold, and the severity scale. Scripts import these values; agent and
 * command text never restates a number from this file. The severity scale reaches agent
 * text only as the block `--print markdown` emits.
 *
 * Usage:
 *   bun scripts/lib/measure-contract.ts --print markdown   severity-scale block for agent files
 *   bun scripts/lib/measure-contract.ts --print json       every constant as JSON
 *   bun scripts/lib/measure-contract.ts --help
 *
 * Exit codes: 0 printed; 1 bad arguments.
 */

// ---------------------------------------------------------------------------
// Capture contract
// ---------------------------------------------------------------------------

export type ColorScheme = "light" | "dark";
export type ReducedMotion = "reduce" | "no-preference";

/** The fixed conditions every capture runs under. A capture records the values it used. */
export const CAPTURE = {
  viewport: { width: 1440, height: 900 },
  dpr: 1,
  fullPage: true,
  colorScheme: "light" as ColorScheme,
  reducedMotion: "reduce" as ReducedMotion,
  animations: "disabled" as const,
  wait: {
    networkIdleTimeoutMs: 15_000,
    fonts: true,
    images: true,
  },
  settleMs: 250,
} as const;

/**
 * Contract fields that must be equal on both sides of a comparison. A difference refuses the
 * comparison (exit 2). A different rendered document height is not here: it is reported as
 * its own delta row.
 */
export const REFUSE_ON = ["viewport.width", "viewport.height", "dpr", "colorScheme", "fullPage"] as const;
export type RefuseField = (typeof REFUSE_ON)[number];

/** The recorded subset of a capture contract that `REFUSE_ON` reads. */
export interface ComparableContract {
  viewport: { width: number; height: number };
  dpr: number;
  colorScheme: ColorScheme;
  fullPage: boolean;
}

export interface ContractMismatch {
  field: RefuseField;
  ref: string | number | boolean;
  impl: string | number | boolean;
}

function refuseFieldValue(contract: ComparableContract, field: RefuseField): string | number | boolean {
  switch (field) {
    case "viewport.width":
      return contract.viewport.width;
    case "viewport.height":
      return contract.viewport.height;
    case "dpr":
      return contract.dpr;
    case "colorScheme":
      return contract.colorScheme;
    case "fullPage":
      return contract.fullPage;
  }
}

/** Every `REFUSE_ON` field whose recorded value differs between the two captures. */
export function contractMismatches(ref: ComparableContract, impl: ComparableContract): ContractMismatch[] {
  const mismatches: ContractMismatch[] = [];
  for (const field of REFUSE_ON) {
    const a = refuseFieldValue(ref, field);
    const b = refuseFieldValue(impl, field);
    if (a !== b) mismatches.push({ field, ref: a, impl: b });
  }
  return mismatches;
}

// ---------------------------------------------------------------------------
// The predefined property list
// ---------------------------------------------------------------------------

/**
 * Box fields, read from layout (border box, CSS px), never from CSS. They sit beside the
 * computed properties in every element record.
 */
export const BOX_FIELDS = ["x", "y", "width", "height"] as const;
export type BoxField = (typeof BOX_FIELDS)[number];

/**
 * The one predefined list of computed properties read from the rendering engine, in CSS
 * names. It is passed verbatim as `computedStyles` to `DOMSnapshot.captureSnapshot`, and the
 * in-page engine reads the same names through `getComputedStyle`. A script can compare only
 * a value it read from this list: element styles are typed over `Property`.
 */
export const PROPERTIES = [
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "gap",
  "row-gap",
  "column-gap",
  "font-size",
  "font-weight",
  "font-family",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "color",
  "background-color",
  "box-shadow",
  "opacity",
  "display",
  "position",
  "flex-direction",
  "align-items",
  "justify-content",
  "overflow-x",
  "overflow-y",
  "visibility",
] as const;

export type Property = (typeof PROPERTIES)[number];

const PROPERTY_SET: ReadonlySet<string> = new Set(PROPERTIES);

export function isProperty(name: string): name is Property {
  return PROPERTY_SET.has(name);
}

/**
 * Properties a child inherits from its parent. For an app-owned element such a property
 * counts only when its computed value differs from the parent's (the element set it).
 */
export const INHERITED_PROPERTIES = [
  "font-size",
  "font-weight",
  "font-family",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "color",
  "visibility",
] as const satisfies readonly Property[];

export type InheritedProperty = (typeof INHERITED_PROPERTIES)[number];
export type NonInheritedProperty = Exclude<Property, InheritedProperty>;

/**
 * Computed initial value of every non-inherited property, as Chromium serialises it. A
 * non-inherited property counts as set by an element when its value differs from this.
 * `display` has no single initial value an element can be compared against (the user-agent
 * sheet sets it per tag), so it is `null` and never counts as set.
 */
export const INITIAL_VALUES: Readonly<Record<NonInheritedProperty, string | null>> = {
  "margin-top": "0px",
  "margin-right": "0px",
  "margin-bottom": "0px",
  "margin-left": "0px",
  "padding-top": "0px",
  "padding-right": "0px",
  "padding-bottom": "0px",
  "padding-left": "0px",
  "border-top-width": "0px",
  "border-right-width": "0px",
  "border-bottom-width": "0px",
  "border-left-width": "0px",
  "border-top-left-radius": "0px",
  "border-top-right-radius": "0px",
  "border-bottom-right-radius": "0px",
  "border-bottom-left-radius": "0px",
  gap: "normal",
  "row-gap": "normal",
  "column-gap": "normal",
  "background-color": "rgba(0, 0, 0, 0)",
  "box-shadow": "none",
  opacity: "1",
  display: null,
  position: "static",
  "flex-direction": "row",
  "align-items": "normal",
  "justify-content": "normal",
  "overflow-x": "visible",
  "overflow-y": "visible",
};

/**
 * Computed initial value of the inherited text-spacing properties, as Chromium serialises
 * them. A text run whose value differs (letter or word spacing set deliberately) is skipped by
 * G3. A zero length is the same spacing as the initial value.
 */
export const TEXT_SPACING_INITIAL: Readonly<Record<"letter-spacing" | "word-spacing", string>> = {
  "letter-spacing": "normal",
  "word-spacing": "0px",
};

/** Layout relations derived from boxes (not read from CSS). */
export const RELATION_MEASURES = [
  "gap",
  "inset.top",
  "inset.right",
  "inset.bottom",
  "inset.left",
  "align",
] as const;
export type RelationMeasure = (typeof RELATION_MEASURES)[number];

/** A name an expectation (G1) or a delta row may measure. */
export type Measure = Property | BoxField | RelationMeasure;

const MEASURE_SET: ReadonlySet<string> = new Set<string>([...PROPERTIES, ...BOX_FIELDS, ...RELATION_MEASURES]);

export function isMeasure(name: string): name is Measure {
  return MEASURE_SET.has(name);
}

// ---------------------------------------------------------------------------
// Layout tolerances (G1–G4)
// ---------------------------------------------------------------------------

export const LAYOUT = {
  /** Largest difference, in CSS px, at which two layout values count as equal (G1–G3). */
  tolerancePx: 0.5,
  /** Edges within this distance share an alignment group. */
  alignTolerancePx: 0.5,
  /** A child may extend this far past its parent's padding box before it overflows. */
  overflowTolerancePx: 0.5,
} as const;

/**
 * Raster references (`reference.ts`): geometry recovered from pixels, never from a DOM.
 *
 * `pngTolerancePx` is how far a recovered box may sit from the DOM border box of the same
 * painted element (a background or border that differs from its parent), and a recovered text
 * line's left edge and baseline from the DOM element's; measured on rendered pages at dpr 1 and 2,
 * where the largest difference was 1 px.
 * Text boxes are ink boxes, so their height and width are smaller than the DOM line box and
 * are not covered by it. `codiaTolerancePx` is the same allowance for Codia's boxes; it has not
 * been measured against a real Codia response.
 */
export const REFERENCE = {
  pngTolerancePx: 2,
  codiaTolerancePx: 2,
  /** A pixel differs from its region's background above this luma distance (of 255). */
  inkTolerance: 8,
  /** Whitespace runs, in image px, that split a region into bands or columns. */
  minGapPx: 8,
  /** A region whose modal luma covers at least this share of its box is a surface when that
   * luma differs from its parent's by more than `inkTolerance` (painted) or when a border runs
   * along all four sides (outlined); a surface is segmented inside. */
  surfaceShare: 0.5,
  /** Border rows and columns peeled off a surface before segmenting inside it. */
  maxBorderPx: 4,
  /** Corner zones of a surface (this far from a left/right and a top/bottom edge): marks there
   * that reach the edge are its rounded corners or a pill's end caps (the parent showing
   * through), not ink. */
  maxCornerPx: 16,
  /** Segmentation depth: page → surface → nested surface. */
  maxSurfaceDepth: 4,
  /** OCR lines below this confidence (0–100) are dropped. */
  ocrMinConfidence: 60,
} as const;

// ---------------------------------------------------------------------------
// Review thresholds and the severity scale
// ---------------------------------------------------------------------------

/** Largest share of the page masks may cover before a comparison refuses them. */
export const MASK_CAP = 0.15;

export const SEVERITY_SCALE = ["PASS", "WARN", "FAIL", "CRITICAL"] as const;
export type Severity = (typeof SEVERITY_SCALE)[number];

/** Outcomes with no measurement behind them. Neither is on the scale. */
export const NO_MEASUREMENT = ["BLOCKED", "ERROR"] as const;
export type NoMeasurement = (typeof NO_MEASUREMENT)[number];
export type ReportedSeverity = Severity | NoMeasurement;

export function severityRank(severity: Severity): number {
  return SEVERITY_SCALE.indexOf(severity);
}

/** Overall severity is the maximum over dimensions; an empty list is PASS. */
export function maxSeverity(severities: readonly Severity[]): Severity {
  let worst: Severity = "PASS";
  for (const s of severities) if (severityRank(s) > severityRank(worst)) worst = s;
  return worst;
}

/** Geometry from an approximate source (PNG via OCR, Codia) contributes at most this. */
export const APPROXIMATE_GEOMETRY_CAP: Severity = "WARN";

export function capApproximate(severity: Severity): Severity {
  return severityRank(severity) > severityRank(APPROXIMATE_GEOMETRY_CAP) ? APPROXIMATE_GEOMETRY_CAP : severity;
}

/** A warn/fail pair over an absolute difference: below `warn` PASS, below `fail` WARN, else FAIL. */
export interface WarnFail {
  warn: number;
  fail: number;
}

export const THRESHOLDS = {
  /** Share of differing pixels, in percent: ≤ pass PASS, ≤ warn WARN, ≤ fail FAIL, above CRITICAL. */
  pixel: { pass: 0.5, warn: 2, fail: 10 },
  /** SSIM per section: ≥ pass PASS, ≥ fail WARN, below fail FAIL. */
  ssim: { pass: 0.97, fail: 0.9 },
  /** Box position, CSS px. */
  position: { warn: 2, fail: 8 } satisfies WarnFail,
  /** Box size, CSS px. */
  size: { warn: 2, fail: 8 } satisfies WarnFail,
  /** Margin, padding, gap, border width, corner radius, line height, letter and word spacing, CSS px. */
  spacing: { warn: 2, fail: 4 } satisfies WarnFail,
  /** CIEDE2000 colour difference. */
  colour: { warn: 2, fail: 5 } satisfies WarnFail,
  /** Font size: any difference of this many CSS px or more fails. */
  fontSize: { fail: 1 },
  /** Font weight: any difference of this many units or more fails. */
  fontWeight: { fail: 100 },
  /** A reference block with no match. */
  missingBlock: "FAIL" as Severity,
  /** An implementation block with no match. */
  extraBlock: "WARN" as Severity,
  /**
   * A value with no numeric distance differs: text, a keyword (`display`, `position`, flex
   * alignment, overflow, visibility), a font family, a shadow, opacity.
   */
  nonNumeric: "WARN" as Severity,
} as const;

/**
 * Per-pixel colour distance (pixelmatch `threshold`, 0–1) above which two pixels count as
 * different in the pixel diff. A measurement parameter, not a severity band.
 */
export const PIXEL_MATCH_THRESHOLD = 0.1;

export type ThresholdKey = keyof typeof THRESHOLDS;

/** Any one of these makes the overall severity CRITICAL. */
export const CRITICAL_ON = {
  pixelPercentAbove: THRESHOLDS.pixel.fail,
  ssimWeightedMeanBelow: 0.75,
  missingBlockShareAtLeast: 0.25,
} as const;

/** Single-image mode: axe impact to severity. */
export const SINGLE = {
  axeImpact: {
    critical: "FAIL",
    serious: "FAIL",
    moderate: "WARN",
    minor: "PASS",
  },
  judgeVerdict: {
    pass: "PASS",
    warn: "WARN",
    fail: "FAIL",
  },
} as const satisfies {
  axeImpact: Record<"critical" | "serious" | "moderate" | "minor", Severity>;
  judgeVerdict: Record<"pass" | "warn" | "fail", Severity>;
};

/** No threshold has been calibrated against labelled data yet; every report says so. */
export const CALIBRATED = false;

export function pixelSeverity(diffPercent: number): Severity {
  if (diffPercent <= THRESHOLDS.pixel.pass) return "PASS";
  if (diffPercent <= THRESHOLDS.pixel.warn) return "WARN";
  if (diffPercent <= THRESHOLDS.pixel.fail) return "FAIL";
  return "CRITICAL";
}

export function ssimSeverity(score: number): Severity {
  if (score >= THRESHOLDS.ssim.pass) return "PASS";
  if (score >= THRESHOLDS.ssim.fail) return "WARN";
  return "FAIL";
}

export function warnFailSeverity(absDelta: number, band: WarnFail): Severity {
  if (absDelta >= band.fail) return "FAIL";
  if (absDelta >= band.warn) return "WARN";
  return "PASS";
}

// ---------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------

/**
 * The severity-scale block agent files embed between `<!-- generated:severity-scale -->`
 * markers. Byte-stable: the same constants always print the same text.
 */
export function severityScaleMarkdown(): string {
  const t = THRESHOLDS;
  const lines = [
    "<severity_scale>",
    "",
    "| Severity | Meaning |",
    "|---|---|",
    "| PASS | every measured dimension is PASS |",
    "| WARN | the worst measured dimension is WARN |",
    "| FAIL | the worst measured dimension is FAIL |",
    `| CRITICAL | pixel diff > ${CRITICAL_ON.pixelPercentAbove}%, or SSIM weighted mean < ${CRITICAL_ON.ssimWeightedMeanBelow}, or ≥ ${CRITICAL_ON.missingBlockShareAtLeast * 100}% of reference blocks missing |`,
    "| BLOCKED | not measured: an input this agent may not resolve; no ballot |",
    "| ERROR | not measured: refused contract, bad input or runtime failure; no ballot |",
    "",
    "| Dimension | PASS | WARN | FAIL |",
    "|---|---|---|---|",
    `| pixel diff (%) | ≤ ${t.pixel.pass} | ≤ ${t.pixel.warn} | ≤ ${t.pixel.fail} |`,
    `| SSIM per section | ≥ ${t.ssim.pass} | ≥ ${t.ssim.fail} | < ${t.ssim.fail} |`,
    `| position (px) | < ${t.position.warn} | < ${t.position.fail} | ≥ ${t.position.fail} |`,
    `| size (px) | < ${t.size.warn} | < ${t.size.fail} | ≥ ${t.size.fail} |`,
    `| margin, padding, gap, border width, radius, line height, letter/word spacing (px) | < ${t.spacing.warn} | < ${t.spacing.fail} | ≥ ${t.spacing.fail} |`,
    `| colour (ΔE2000) | < ${t.colour.warn} | < ${t.colour.fail} | ≥ ${t.colour.fail} |`,
    `| font size (px) | < ${t.fontSize.fail} | — | ≥ ${t.fontSize.fail} |`,
    `| font weight | < ${t.fontWeight.fail} | — | ≥ ${t.fontWeight.fail} |`,
    `| missing block | — | — | any (${t.missingBlock}) |`,
    `| extra block | — | any (${t.extraBlock}) | — |`,
    `| text, keyword, font family, shadow, opacity | — | any change (${t.nonNumeric}) | — |`,
    "",
    "Overall severity is the maximum over dimensions. Geometry from an approximate source",
    `(PNG) contributes at most ${APPROXIMATE_GEOMETRY_CAP}. Single-image mode: severity = max(axe impact, judge verdict),`,
    `never CRITICAL from a judge. Thresholds are ${CALIBRATED ? "calibrated" : "uncalibrated"}.`,
    "",
    "</severity_scale>",
  ];
  return `${lines.join("\n")}\n`;
}

export function contractJson(): Record<string, unknown> {
  return {
    CAPTURE,
    REFUSE_ON,
    BOX_FIELDS,
    PROPERTIES,
    INHERITED_PROPERTIES,
    INITIAL_VALUES,
    RELATION_MEASURES,
    LAYOUT,
    REFERENCE,
    MASK_CAP,
    SEVERITY_SCALE,
    NO_MEASUREMENT,
    APPROXIMATE_GEOMETRY_CAP,
    THRESHOLDS,
    PIXEL_MATCH_THRESHOLD,
    CRITICAL_ON,
    SINGLE,
    CALIBRATED,
  };
}

const HELP = `measure-contract.ts — capture contract, PROPERTIES, thresholds and the severity scale

Usage:
  bun scripts/lib/measure-contract.ts --print markdown   severity-scale block for agent files
  bun scripts/lib/measure-contract.ts --print json       every constant as JSON
  bun scripts/lib/measure-contract.ts --help

Exit codes: 0 printed; 1 bad arguments.
`;

function main(argv: readonly string[]): number {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(HELP);
    return argv.length === 0 ? 1 : 0;
  }
  const printAt = argv.indexOf("--print");
  const format = printAt === -1 ? undefined : argv[printAt + 1];
  if (format === "markdown") {
    process.stdout.write(severityScaleMarkdown());
    return 0;
  }
  if (format === "json") {
    process.stdout.write(`${JSON.stringify(contractJson(), null, 2)}\n`);
    return 0;
  }
  process.stderr.write(`measure-contract.ts: expected --print markdown|json, got ${argv.join(" ")}\n\n${HELP}`);
  return 1;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
