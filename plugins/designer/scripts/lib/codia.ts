/**
 * codia.ts — the Codia Visual Struct adapter: a PNG reference's structure from Codia's API.
 *
 * Codia returns a node tree (boxes, text, a few style values) for a screenshot or mockup. This
 * file maps that tree into `capture.json` elements so block matching and scoring treat it like
 * any other approximate reference. Two entry points:
 *
 *   - `requestCodia(png, key)` — the network call. `reference.ts` reaches it only when the user
 *     passed `--codia` AND `CODIA_API_KEY` is set; nothing else in designer talks to Codia.
 *   - `mapCodiaResponse(json, image)` — pure: a saved or fetched response → elements. Used for
 *     `reference.ts --codia-response FILE` (no key, no network) and by tests.
 *
 * The response shape this file accepts (anything else is refused with the path that failed):
 *
 *   { code: 0, message?: string,
 *     data: { dsl: { width: number, height: number, children: Node[] } } }
 *   Node = { id?: string, type: string, name?: string,
 *            x: number, y: number, width: number, height: number,   // absolute, in dsl units
 *            text?: string,
 *            style?: { fontSize?: number, fontWeight?: number | string, fontFamily?: string,
 *                      lineHeight?: number, color?: string, backgroundColor?: string,
 *                      borderRadius?: number, opacity?: number },
 *            children?: Node[] }
 *
 * `dsl.width`/`height` give the coordinate space; boxes are scaled to the image's CSS pixels.
 * Only values Codia reports become `style` entries, and only for names in `PROPERTIES`.
 */

import type { Property } from "./measure-contract.ts";
import type { Box, CaptureElement, StyleValues } from "./schema.ts";

export const CODIA_ENDPOINT = "https://api.codia.ai/v1/open/image_to_design";
export const CODIA_KEY_ENV = "CODIA_API_KEY";
/** Codia's call is bounded: a hung request must not hang a review. */
export const CODIA_TIMEOUT_MS = 60_000;

export class CodiaError extends Error {
  constructor(
    readonly code: "INPUT" | "RUNTIME",
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "CodiaError";
  }
}

interface CodiaStyle {
  fontSize?: number;
  fontWeight?: number | string;
  fontFamily?: string;
  lineHeight?: number;
  color?: string;
  backgroundColor?: string;
  borderRadius?: number;
  opacity?: number;
}

interface CodiaNode {
  id?: string;
  type: string;
  name?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  style?: CodiaStyle;
  children?: CodiaNode[];
}

interface CodiaDsl {
  width: number;
  height: number;
  children: CodiaNode[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function fail(path: string, message: string): never {
  throw new CodiaError("INPUT", `unrecognised Codia response at ${path}: ${message}`);
}

function finite(v: unknown, path: string, opts: { min?: number } = {}): number {
  if (typeof v !== "number" || !Number.isFinite(v)) fail(path, "expected a finite number");
  if (opts.min !== undefined && v < opts.min) fail(path, `expected ≥ ${opts.min}`);
  return v;
}

function optionalString(v: unknown, path: string): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string") fail(path, "expected a string");
  return v;
}

function parseStyle(v: unknown, path: string): CodiaStyle | undefined {
  if (v === undefined) return undefined;
  if (!isRecord(v)) fail(path, "expected an object");
  const style: CodiaStyle = {};
  if (v.fontSize !== undefined) style.fontSize = finite(v.fontSize, `${path}.fontSize`, { min: 0 });
  if (v.fontWeight !== undefined) {
    if (typeof v.fontWeight !== "number" && typeof v.fontWeight !== "string") fail(`${path}.fontWeight`, "expected a number or string");
    style.fontWeight = v.fontWeight;
  }
  if (v.lineHeight !== undefined) style.lineHeight = finite(v.lineHeight, `${path}.lineHeight`, { min: 0 });
  if (v.borderRadius !== undefined) style.borderRadius = finite(v.borderRadius, `${path}.borderRadius`, { min: 0 });
  if (v.opacity !== undefined) style.opacity = finite(v.opacity, `${path}.opacity`, { min: 0 });
  const fontFamily = optionalString(v.fontFamily, `${path}.fontFamily`);
  if (fontFamily !== undefined) style.fontFamily = fontFamily;
  const color = optionalString(v.color, `${path}.color`);
  if (color !== undefined) style.color = color;
  const background = optionalString(v.backgroundColor, `${path}.backgroundColor`);
  if (background !== undefined) style.backgroundColor = background;
  return style;
}

function parseNode(v: unknown, path: string, depth: number): CodiaNode {
  if (depth > 64) fail(path, "tree deeper than 64 levels");
  if (!isRecord(v)) fail(path, "expected an object");
  if (typeof v.type !== "string" || v.type.trim() === "") fail(`${path}.type`, "expected a non-empty string");
  const node: CodiaNode = {
    type: v.type,
    x: finite(v.x, `${path}.x`),
    y: finite(v.y, `${path}.y`),
    width: finite(v.width, `${path}.width`, { min: 0 }),
    height: finite(v.height, `${path}.height`, { min: 0 }),
  };
  const id = optionalString(v.id, `${path}.id`);
  if (id !== undefined) node.id = id;
  const name = optionalString(v.name, `${path}.name`);
  if (name !== undefined) node.name = name;
  const text = optionalString(v.text, `${path}.text`);
  if (text !== undefined) node.text = text;
  const style = parseStyle(v.style, `${path}.style`);
  if (style !== undefined) node.style = style;
  if (v.children !== undefined) {
    if (!Array.isArray(v.children)) fail(`${path}.children`, "expected an array");
    node.children = v.children.map((c, i) => parseNode(c, `${path}.children[${i}]`, depth + 1));
  }
  return node;
}

/** Validates a Codia response and returns its DSL root. Throws `CodiaError` (INPUT) otherwise. */
export function parseCodiaResponse(json: unknown): CodiaDsl {
  if (!isRecord(json)) fail("$", "expected an object");
  if (json.code !== 0) {
    const message = typeof json.message === "string" ? json.message : "no message";
    throw new CodiaError("RUNTIME", `Codia answered code ${String(json.code)}: ${message}`);
  }
  if (!isRecord(json.data)) fail("$.data", "expected an object");
  const dsl = json.data.dsl;
  if (!isRecord(dsl)) fail("$.data.dsl", "expected an object");
  if (!Array.isArray(dsl.children)) fail("$.data.dsl.children", "expected an array");
  return {
    width: finite(dsl.width, "$.data.dsl.width", { min: 1 }),
    height: finite(dsl.height, "$.data.dsl.height", { min: 1 }),
    children: dsl.children.map((c, i) => parseNode(c, `$.data.dsl.children[${i}]`, 1)),
  };
}

function px(n: number): string {
  return `${Math.round(n * 1000) / 1000}px`;
}

/** The `PROPERTIES` values Codia reported for a node, scaled to CSS px. Nothing else. */
function styleOf(style: CodiaStyle | undefined, scale: number): StyleValues {
  const out: StyleValues = {};
  if (style === undefined) return out;
  const set = (p: Property, v: string): void => {
    out[p] = v;
  };
  if (style.fontSize !== undefined) set("font-size", px(style.fontSize * scale));
  if (style.fontWeight !== undefined) set("font-weight", String(style.fontWeight));
  if (style.fontFamily !== undefined) set("font-family", style.fontFamily);
  if (style.lineHeight !== undefined) set("line-height", px(style.lineHeight * scale));
  if (style.color !== undefined) set("color", style.color);
  if (style.backgroundColor !== undefined) set("background-color", style.backgroundColor);
  if (style.opacity !== undefined) set("opacity", String(style.opacity));
  if (style.borderRadius !== undefined) {
    const r = px(style.borderRadius * scale);
    set("border-top-left-radius", r);
    set("border-top-right-radius", r);
    set("border-bottom-right-radius", r);
    set("border-bottom-left-radius", r);
  }
  return out;
}

function tagOf(type: string): string {
  const slug = type.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `codia-${slug === "" ? "node" : slug}`;
}

export interface CodiaImage {
  /** Image size in CSS px (image pixels ÷ dpr). */
  width: number;
  height: number;
}

/**
 * Maps a Codia response to capture elements under one root element `e0` (tag `page`, the whole
 * image). Boxes are scaled from Codia's coordinate space to the image's CSS px. Text is Codia's;
 * `style` holds only what Codia reported. Elements are in document order (depth first).
 */
export function mapCodiaResponse(json: unknown, image: CodiaImage): CaptureElement[] {
  const dsl = parseCodiaResponse(json);
  const sx = image.width / dsl.width;
  const sy = image.height / dsl.height;
  const elements: CaptureElement[] = [];
  const base = (id: string, parent: string | null, path: string, tag: string, box: Box): CaptureElement => ({
    id,
    parent,
    path,
    tag,
    role: null,
    name: null,
    text: null,
    box,
    dsId: null,
    dsInstance: null,
    slot: null,
    src: null,
    owner: null,
    variant: {},
    state: {},
    visible: true,
    baseline: null,
    style: {},
  });
  elements.push(base("e0", null, "page", "page", { x: 0, y: 0, width: image.width, height: image.height }));

  const visit = (nodes: readonly CodiaNode[], parent: string, parentPath: string): void => {
    const seen = new Map<string, number>();
    for (const node of nodes) {
      const tag = tagOf(node.type);
      const nth = (seen.get(tag) ?? 0) + 1;
      seen.set(tag, nth);
      const id = `e${elements.length}`;
      const path = `${parentPath} > ${tag}:nth-of-type(${nth})`;
      const el = base(id, parent, path, tag, { x: node.x * sx, y: node.y * sy, width: node.width * sx, height: node.height * sy });
      const text = node.text?.replace(/\s+/g, " ").trim() ?? "";
      el.text = text === "" ? null : text.slice(0, 500);
      el.name = node.name === undefined || node.name.trim() === "" ? null : node.name.slice(0, 200);
      // Font sizes scale with the horizontal factor: Codia's space is uniformly scaled in practice.
      el.style = styleOf(node.style, sx);
      el.visible = node.width > 0 && node.height > 0 && (node.style?.opacity ?? 1) > 0;
      elements.push(el);
      if (node.children !== undefined) visit(node.children, id, path);
    }
  };
  visit(dsl.children, "e0", "page");
  return elements;
}

/**
 * POSTs the image to Codia with the user's key. Only `reference.ts --codia` calls this, and only
 * when `CODIA_API_KEY` is set. Returns the parsed JSON body; `mapCodiaResponse` validates it.
 */
export async function requestCodia(png: Uint8Array, key: string, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  if (key.trim() === "") throw new CodiaError("INPUT", `${CODIA_KEY_ENV} is empty`);
  const body = JSON.stringify({ image: `data:image/png;base64,${Buffer.from(png).toString("base64")}` });
  let response: Response;
  try {
    response = await fetchImpl(CODIA_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(CODIA_TIMEOUT_MS),
    });
  } catch (e) {
    throw new CodiaError("RUNTIME", `Codia request failed: ${(e as Error).message}`, { cause: e });
  }
  if (!response.ok) throw new CodiaError("RUNTIME", `Codia answered HTTP ${response.status}`);
  try {
    return (await response.json()) as unknown;
  } catch (e) {
    throw new CodiaError("RUNTIME", `Codia answered with a body that is not JSON: ${(e as Error).message}`, { cause: e });
  }
}
