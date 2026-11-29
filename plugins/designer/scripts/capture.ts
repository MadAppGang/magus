#!/usr/bin/env bun
/**
 * capture.ts — captures one URL or HTML file under the capture contract.
 *
 * Output (`--out DIR`): `DIR/screenshot.png` and `DIR/capture.json` (`designer.capture/1`,
 * validated by `lib/schema.ts` before it is written). The capture holds, for every laid-out
 * element, its border box and every `PROPERTIES` value read from the engine, plus identity
 * (`data-ds-id`, `data-ds-instance`, `data-slot`, `data-dsrc`), ownership, role, name, text,
 * visibility and first-line baseline; the page's sections; the contract it ran under; optional
 * axe violations; and every request the capture policy refused.
 *
 * Engines: `cdp` reads boxes and computed values for every laid-out node in one CDP call
 * (`DOMSnapshot.captureSnapshot`); `computed-style` reads the same through `getComputedStyle`
 * and `getBoundingClientRect` in one page evaluation. `auto` (default) uses `cdp`, and
 * `computed-style` only when a CDP session cannot be opened. `contract.captureEngine` names
 * the engine that ran.
 *
 * Trust (`--trust`, default `untrusted`) is decided by `lib/capture-policy.ts`, which can only
 * lower what was asked for. `trusted-local` asked for an input that does not qualify is refused.
 *
 * Usage:
 *   bun scripts/capture.ts --classify <source>
 *   bun scripts/capture.ts <url | file.html> --out DIR [--trust trusted-local|untrusted|offline]
 *       [--project DIR] [--run DIR] [--viewport WxH] [--dpr N] [--color-scheme light|dark]
 *       [--contract capture.json] [--engine auto|cdp|computed-style] [--axe]
 *   bun scripts/capture.ts --help
 *
 * `--contract` reuses the viewport, pixel ratio, colour scheme, motion and full-page values a
 * reference capture recorded, so both sides of a comparison run under the same contract.
 *
 * Exit codes: 0 captured; 1 bad arguments; 2 could not capture (input, policy or runtime;
 * nothing written), or a dependency is missing; 3 the source is one this script may not
 * resolve (`story:`, `claude-design:`, Figma).
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import type { Browser, Page } from "playwright-core";

import { openCaptureSession, type ContextContract } from "./lib/browser.ts";
import {
  decideTrust,
  isLoopbackHost,
  type CaptureInput,
} from "./lib/capture-policy.ts";
import { loadAxeSource, loadSharp } from "./lib/deps.ts";
import {
  CAPTURE,
  PROPERTIES,
  type ColorScheme,
  type Property,
  type ReducedMotion,
} from "./lib/measure-contract.ts";
import { designerStorybookOrigins, renewLease } from "./lib/lease.ts";
import { classifyOwnership } from "./lib/ownership.ts";
import { deriveRelations } from "./lib/layout.ts";
import { G2_STATE_ATTRIBUTES, G2_VARIANT_ATTRIBUTES, isDsId } from "./lib/rules.ts";
import {
  SchemaError,
  TRUST_CLASSES,
  readDocument,
  serialiseDocument,
  type AxeImpact,
  type AxeViolation,
  type CaptureContractRecord,
  type CaptureDocument,
  type CaptureElement,
  type CaptureEngine,
  type CaptureSection,
  type DesignerConfig,
  type StyleValues,
  type Trust,
} from "./lib/schema.ts";
import { toLuma } from "./lib/ssim.ts";
import { xyCut } from "./lib/xycut.ts";

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

export type Classification =
  | { status: "ok"; kind: "url"; sourceKind: "dom"; location: string }
  | { status: "ok"; kind: "html"; sourceKind: "html-export"; location: string }
  | { status: "ok"; kind: "image"; location: string }
  | { status: "blocked"; reason: string }
  | { status: "error"; reason: string };

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const HTML_EXTENSIONS = new Set([".html", ".htm"]);

/** What kind of source this is, and whether this script may capture it. */
export function classifySource(source: string): Classification {
  if (source.startsWith("story:")) return { status: "blocked", reason: "story: inputs are resolved by /designer:review, which starts Storybook; resolve via /designer:review" };
  if (source.startsWith("claude-design:")) return { status: "blocked", reason: "claude-design: inputs are read by /designer:review in the main session; resolve via /designer:review" };
  let url: URL | null = null;
  try {
    url = /^[a-z][a-z0-9+.-]*:\/\//i.test(source) ? new URL(source) : null;
  } catch {
    return { status: "error", reason: `not a valid URL: ${source}` };
  }
  if (url !== null && url.protocol !== "file:") {
    const host = url.hostname.toLowerCase();
    if (host === "figma.com" || host.endsWith(".figma.com")) return { status: "blocked", reason: "Figma links cannot be captured; export the frame as PNG or HTML" };
    if (url.protocol !== "http:" && url.protocol !== "https:") return { status: "error", reason: `unsupported URL scheme ${url.protocol}` };
    return { status: "ok", kind: "url", sourceKind: "dom", location: url.href };
  }
  let path: string;
  try {
    path = url !== null ? fileURLToPath(url) : resolve(source);
  } catch (e) {
    // A file: URL naming a remote host (file://host/…) has no local path.
    return { status: "error", reason: `not a local file URL: ${source} (${(e as Error).message})` };
  }
  if (!existsSync(path) || !statSync(path).isFile()) return { status: "error", reason: `no such file: ${path}` };
  const ext = extname(path).toLowerCase();
  if (HTML_EXTENSIONS.has(ext)) return { status: "ok", kind: "html", sourceKind: "html-export", location: path };
  if (IMAGE_EXTENSIONS.has(ext)) return { status: "ok", kind: "image", location: path };
  return { status: "error", reason: `unsupported file type ${ext || "(none)"}: expected .html, or an image for reference.ts` };
}

// ---------------------------------------------------------------------------
// Raw DOM, the same shape from either engine
// ---------------------------------------------------------------------------

/** Attributes the capture reads. */
const ATTRS = ["role", "aria-label", "alt", "title", "href", "type", "data-slot", "data-dsrc", "data-ds-id", "data-ds-instance", ...G2_VARIANT_ATTRIBUTES, ...G2_STATE_ATTRIBUTES] as const;

/**
 * Elements that hold layout objects in neither a useful nor a consistent way (SVG resources and
 * metadata, select options): left out by both engines so they capture the same element set.
 */
const SKIPPED_TAGS = [
  "defs", "lineargradient", "radialgradient", "stop", "clippath", "mask", "pattern", "filter", "symbol", "marker",
  "title", "desc", "metadata", "option", "optgroup", "datalist", "area",
] as const;

interface RawNode {
  /** Index of the parent element in the same list; null for the root. */
  parent: number | null;
  tag: string;
  attrs: Partial<Record<(typeof ATTRS)[number], string>>;
  directText: string;
  fullText: string;
  laidOut: boolean;
  box: [number, number, number, number] | null;
  style: string[] | null;
}

function normaliseTag(name: string): string {
  return name === name.toUpperCase() ? name.toLowerCase() : name;
}

function isSkipped(tag: string): boolean {
  return (SKIPPED_TAGS as readonly string[]).includes(tag.toLowerCase()) || tag.toLowerCase().startsWith("fe");
}

interface SnapshotDocument {
  nodes: {
    parentIndex?: number[];
    nodeType?: number[];
    nodeName?: number[];
    nodeValue?: number[];
    attributes?: number[][];
    pseudoType?: { index: number[]; value: number[] };
  };
  layout: { nodeIndex: number[]; styles: number[][]; bounds: number[][] };
}

interface SnapshotResult {
  documents: SnapshotDocument[];
  strings: string[];
}

/** One `DOMSnapshot.captureSnapshot` call over `PROPERTIES`, as raw nodes. */
async function rawFromCdp(page: Page): Promise<RawNode[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const snap = (await cdp.send("DOMSnapshot.captureSnapshot", {
      computedStyles: [...PROPERTIES],
      includeDOMRects: true,
      includePaintOrder: true,
    })) as unknown as SnapshotResult;
    const doc = snap.documents[0];
    if (doc === undefined) throw new Error("DOMSnapshot returned no document");
    const s = (i: number | undefined): string => (i === undefined || i < 0 ? "" : (snap.strings[i] ?? ""));
    const parentIndex = doc.nodes.parentIndex ?? [];
    const nodeType = doc.nodes.nodeType ?? [];
    const nodeName = doc.nodes.nodeName ?? [];
    const nodeValue = doc.nodes.nodeValue ?? [];
    const attributes = doc.nodes.attributes ?? [];
    const pseudo = new Set(doc.nodes.pseudoType?.index ?? []);
    const count = nodeType.length;

    // Nodes inside a shadow tree or a pseudo element are not part of the light DOM the
    // in-page engine walks; drop them so both engines see the same elements.
    const excluded = new Array<boolean>(count).fill(false);
    for (let i = 0; i < count; i++) {
      const p = parentIndex[i] ?? -1;
      excluded[i] = pseudo.has(i) || nodeType[i] === 11 || (p >= 0 && excluded[p] === true);
    }

    const layoutOf = new Map<number, number>();
    doc.layout.nodeIndex.forEach((nodeIdx, j) => {
      if (!layoutOf.has(nodeIdx)) layoutOf.set(nodeIdx, j);
    });

    const rawIndex = new Map<number, number>();
    const raw: RawNode[] = [];
    for (let i = 0; i < count; i++) {
      if (nodeType[i] !== 1 || excluded[i] === true) continue;
      const p = parentIndex[i] ?? -1;
      const parent = p >= 0 && nodeType[p] === 1 ? (rawIndex.get(p) ?? null) : null;
      const tag = normaliseTag(s(nodeName[i]));
      const attrs: RawNode["attrs"] = {};
      const flat = attributes[i] ?? [];
      for (let k = 0; k + 1 < flat.length; k += 2) {
        const name = s(flat[k]).toLowerCase();
        if ((ATTRS as readonly string[]).includes(name)) attrs[name as (typeof ATTRS)[number]] = s(flat[k + 1]);
      }
      const j = layoutOf.get(i);
      const laidOut = j !== undefined && !isSkipped(tag);
      const bounds = j !== undefined ? doc.layout.bounds[j] : undefined;
      rawIndex.set(i, raw.length);
      raw.push({
        parent,
        tag,
        attrs,
        directText: "",
        fullText: "",
        laidOut,
        box: laidOut && bounds !== undefined ? [bounds[0] ?? 0, bounds[1] ?? 0, bounds[2] ?? 0, bounds[3] ?? 0] : null,
        style: laidOut && j !== undefined ? (doc.layout.styles[j] ?? []).map((idx) => s(idx)) : null,
      });
    }

    // Text: a text node's value joins its parent's direct text and every ancestor's full text,
    // in tree order, as `textContent` does.
    for (let i = 0; i < count; i++) {
      if (nodeType[i] !== 3 || excluded[i] === true) continue;
      const value = s(nodeValue[i]);
      const p = parentIndex[i] ?? -1;
      const direct = rawIndex.get(p);
      if (direct === undefined) continue;
      (raw[direct] as RawNode).directText += value;
      for (let a: number | null = direct; a !== null; a = (raw[a] as RawNode).parent) (raw[a] as RawNode).fullText += value;
    }
    return raw;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** The same raw nodes through `getComputedStyle` and `getBoundingClientRect`, in one evaluation. */
async function rawFromComputedStyle(page: Page): Promise<RawNode[]> {
  return page.evaluate(
    ({ props, attrNames, skipped }) => {
      const root = document.documentElement;
      const all: Element[] = [root, ...Array.from(root.querySelectorAll("*"))];
      const index = new Map<Element, number>();
      all.forEach((el, i) => index.set(el, i));
      const sx = window.scrollX;
      const sy = window.scrollY;
      const hidden: boolean[] = [];
      const out = [];
      for (const el of all) {
        const parentEl = el.parentElement;
        const parent = parentEl === null ? null : (index.get(parentEl) ?? null);
        const cs = getComputedStyle(el);
        const noLayout = (parent !== null && hidden[parent] === true) || cs.display === "none";
        hidden.push(noLayout);
        const tag = el.localName;
        const lower = tag.toLowerCase();
        const laidOut = !noLayout && cs.display !== "contents" && !skipped.includes(lower) && !lower.startsWith("fe");
        const attrs: Record<string, string> = {};
        for (const name of attrNames) {
          const v = el.getAttribute(name);
          if (v !== null) attrs[name] = v;
        }
        let directText = "";
        for (const n of Array.from(el.childNodes)) if (n.nodeType === 3) directText += n.nodeValue ?? "";
        const r = laidOut ? el.getBoundingClientRect() : null;
        out.push({
          parent,
          tag,
          attrs,
          directText,
          fullText: el.textContent ?? "",
          laidOut,
          box: r === null ? null : ([r.x + sx, r.y + sy, r.width, r.height] as [number, number, number, number]),
          style: laidOut ? props.map((p) => cs.getPropertyValue(p)) : null,
        });
      }
      return out;
    },
    { props: [...PROPERTIES] as string[], attrNames: [...ATTRS] as string[], skipped: [...SKIPPED_TAGS] as string[] },
  ) as Promise<RawNode[]>;
}

// ---------------------------------------------------------------------------
// Elements from raw nodes (engine-independent)
// ---------------------------------------------------------------------------

const LANDMARK_ROLES = new Set(["banner", "navigation", "main", "complementary", "contentinfo", "region", "form", "search"]);
const NAME_FROM_CONTENT = new Set(["button", "link", "heading", "tab", "menuitem", "option", "cell", "columnheader", "rowheader", "checkbox", "radio", "switch"]);
const SECTIONING = new Set(["article", "aside", "main", "nav", "section"]);

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function implicitRole(raw: RawNode, nodes: readonly RawNode[]): string | null {
  const { tag, attrs } = raw;
  switch (tag) {
    case "a":
      return attrs.href !== undefined ? "link" : null;
    case "button":
      return "button";
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6":
      return "heading";
    case "nav":
      return "navigation";
    case "main":
      return "main";
    case "aside":
      return "complementary";
    case "form":
      return "form";
    case "search":
      return "search";
    case "section":
      return attrs["aria-label"] !== undefined ? "region" : null;
    case "header":
    case "footer": {
      for (let p = raw.parent; p !== null; p = (nodes[p] as RawNode).parent) {
        if (SECTIONING.has((nodes[p] as RawNode).tag)) return null;
      }
      return tag === "header" ? "banner" : "contentinfo";
    }
    case "img":
      return attrs.alt === "" ? "presentation" : "img";
    case "input": {
      const type = (attrs.type ?? "text").toLowerCase();
      if (type === "checkbox" || type === "radio") return type;
      if (type === "button" || type === "submit" || type === "reset" || type === "image") return "button";
      if (type === "range") return "slider";
      if (type === "hidden") return null;
      return "textbox";
    }
    case "textarea":
      return "textbox";
    case "select":
      return "combobox";
    case "ul":
    case "ol":
      return "list";
    case "li":
      return "listitem";
    case "table":
      return "table";
    case "dialog":
      return "dialog";
    default:
      return null;
  }
}

function cssPaths(raw: readonly RawNode[]): string[] {
  const paths: string[] = [];
  const seen = new Map<string, number>();
  raw.forEach((node, i) => {
    const key = `${node.parent ?? "root"}\u0000${node.tag}`;
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    const self = node.parent === null ? node.tag : `${node.tag}:nth-of-type(${nth})`;
    paths[i] = node.parent === null ? self : `${paths[node.parent] as string} > ${self}`;
  });
  return paths;
}

function toStyle(values: readonly string[]): StyleValues {
  const style: StyleValues = {};
  PROPERTIES.forEach((p: Property, i) => {
    style[p] = values[i] ?? "";
  });
  return style;
}

interface BuiltElements {
  elements: CaptureElement[];
  /** CSS selector path per element id, for in-page follow-up steps. */
  selectors: Map<string, string>;
}

/** `data-variant` / `data-size` → `{ variant, size }`, values trimmed, empty values dropped. */
function variantOf(attrs: RawNode["attrs"]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of G2_VARIANT_ATTRIBUTES) {
    const value = attrs[name]?.trim();
    if (value !== undefined && value !== "") out[name.replace(/^data-/, "")] = value;
  }
  return out;
}

/** State attributes by name; a value-less attribute (`disabled`, `data-disabled`) records "true". */
function stateOf(attrs: RawNode["attrs"]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of G2_STATE_ATTRIBUTES) {
    const value = attrs[name];
    if (value !== undefined) out[name] = value.trim() === "" ? "true" : value.trim();
  }
  return out;
}

export function buildElements(raw: readonly RawNode[]): BuiltElements {
  const paths = cssPaths(raw);
  const idOf = new Map<number, string>();
  const elements: CaptureElement[] = [];
  const selectors = new Map<string, string>();
  const opacityZero = new Map<number, boolean>();

  raw.forEach((node, i) => {
    let capturedParent: number | null = node.parent;
    while (capturedParent !== null && !idOf.has(capturedParent)) capturedParent = (raw[capturedParent] as RawNode).parent;
    const parentFaded = capturedParent !== null && opacityZero.get(capturedParent) === true;
    if (!node.laidOut || node.box === null || node.style === null) return;
    const style = toStyle(node.style);
    const faded = parentFaded || Number.parseFloat(style.opacity ?? "1") === 0;
    opacityZero.set(i, faded);
    const id = `e${elements.length}`;
    idOf.set(i, id);
    const [x, y, width, height] = node.box;
    const role = node.attrs.role !== undefined && node.attrs.role.trim() !== "" ? (node.attrs.role.trim().split(/\s+/)[0] as string) : implicitRole(node, raw);
    const label = node.attrs["aria-label"]?.trim();
    const alt = node.tag === "img" ? node.attrs.alt?.trim() : undefined;
    const content = role !== null && NAME_FROM_CONTENT.has(role) ? collapse(node.fullText) : "";
    const title = node.attrs.title?.trim();
    const name = label || alt || content || title || null;
    const text = collapse(node.directText);
    const dsIdAttr = node.attrs["data-ds-id"];
    const instanceAttr = node.attrs["data-ds-instance"];
    elements.push({
      id,
      parent: capturedParent === null ? null : (idOf.get(capturedParent) as string),
      path: paths[i] as string,
      tag: node.tag,
      role,
      name: name === null ? null : clip(name, 200),
      text: text === "" ? null : clip(text, 500),
      box: { x, y, width, height },
      dsId: dsIdAttr !== undefined && isDsId(dsIdAttr) ? dsIdAttr : null,
      dsInstance: instanceAttr !== undefined && /^\d+$/.test(instanceAttr) ? Number(instanceAttr) : null,
      slot: node.attrs["data-slot"]?.trim() || null,
      src: node.attrs["data-dsrc"]?.trim() || null,
      owner: null,
      variant: variantOf(node.attrs),
      state: stateOf(node.attrs),
      visible: width > 0 && height > 0 && style.visibility === "visible" && !faded,
      baseline: null,
      style,
    });
    selectors.set(id, paths[i] as string);
  });
  return { elements, selectors };
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

async function sectionsFor(elements: readonly CaptureElement[], screenshot: Buffer, dpr: number): Promise<CaptureSection[]> {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const isLandmark = (e: CaptureElement): boolean => e.visible && e.role !== null && LANDMARK_ROLES.has(e.role);
  const landmarkAncestor = (e: CaptureElement): boolean => {
    for (let p = e.parent; p !== null; p = byId.get(p)?.parent ?? null) {
      const pe = byId.get(p);
      if (pe !== undefined && isLandmark(pe)) return true;
    }
    return false;
  };
  const landmarks = elements.filter((e) => isLandmark(e) && !landmarkAncestor(e));

  const only = landmarks.length === 1 ? landmarks[0] : undefined;
  if (only !== undefined && only.role === "main") {
    const children = elements.filter((e) => e.parent === only.id && e.visible);
    if (children.length > 0) {
      return children.map((e, i) => ({ id: `s${i}`, kind: "main-child", role: e.role, name: e.name, box: e.box }));
    }
  }
  if (landmarks.length > 0) {
    return landmarks.map((e, i) => ({ id: `s${i}`, kind: "landmark", role: e.role, name: e.name, box: e.box }));
  }

  const sharp = await loadSharp();
  const { data, info } = await sharp(screenshot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const grey = toLuma(data, info.width, info.height, 3);
  const bands = xyCut(grey).bands;
  return bands.map((b, i) => ({
    id: `s${i}`,
    kind: "xy-band" as const,
    role: null,
    name: null,
    box: { x: b.x / dpr, y: b.y / dpr, width: b.width / dpr, height: b.height / dpr },
  }));
}

// ---------------------------------------------------------------------------
// In-page steps
// ---------------------------------------------------------------------------

/** Transitions and animations jump to their end state; no element is added to the DOM. */
async function disableMotion(page: Page): Promise<void> {
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      "*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important; animation-duration: 0s !important; animation-delay: 0s !important; animation-iteration-count: 1 !important; caret-color: transparent !important; }",
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

async function waitForFonts(page: Page, timeoutMs: number): Promise<boolean> {
  return page.evaluate(
    (ms) =>
      Promise.race([
        document.fonts.ready.then(() => document.fonts.status === "loaded"),
        new Promise<boolean>((ok) => setTimeout(() => ok(false), ms)),
      ]),
    timeoutMs,
  );
}

async function waitForImages(page: Page, timeoutMs: number): Promise<void> {
  await page.evaluate(
    (ms) =>
      Promise.race([
        Promise.all(
          Array.from(document.images)
            .filter((img) => !img.complete)
            .map((img) => new Promise<void>((ok) => {
              img.addEventListener("load", () => ok(), { once: true });
              img.addEventListener("error", () => ok(), { once: true });
            })),
        ).then(() => undefined),
        new Promise<void>((ok) => setTimeout(ok, ms)),
      ]),
    timeoutMs,
  );
}

/**
 * First-line text baseline per element, page y in CSS px. Measured without touching the DOM: a
 * Range over the element's first visible character gives the glyph's inline box, and the
 * primary font's ascent (canvas `measureText`) places the baseline inside it.
 */
async function measureBaselines(page: Page, selectors: readonly [string, string][]): Promise<Map<string, number>> {
  const values = await page.evaluate((pairs) => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const out: [string, number][] = [];
    for (const [id, selector] of pairs) {
      const el = document.querySelector(selector);
      if (el === null || ctx === null) continue;
      let node: Text | null = null;
      for (const n of Array.from(el.childNodes)) {
        if (n.nodeType === 3 && /\S/.test(n.nodeValue ?? "")) {
          node = n as Text;
          break;
        }
      }
      if (node === null) continue;
      const at = (node.nodeValue ?? "").search(/\S/);
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const rect = range.getClientRects()[0];
      if (rect === undefined) continue;
      const cs = getComputedStyle(el);
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const m = ctx.measureText((node.nodeValue ?? "").charAt(at));
      const ascent = m.fontBoundingBoxAscent;
      const descent = m.fontBoundingBoxDescent;
      out.push([id, rect.top + (rect.height - (ascent + descent)) / 2 + ascent + window.scrollY]);
    }
    return out;
  }, selectors as [string, string][]);
  return new Map(values);
}

async function runAxe(page: Page): Promise<AxeViolation[]> {
  const source = await loadAxeSource();
  await page.evaluate(source);
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (ctx: Document, opts: unknown) => Promise<{ violations: { id: string; impact: string | null; help: string; nodes: { target: unknown[] }[] }[] }> } }).axe;
    const result = await axe.run(document, { resultTypes: ["violations"] });
    return result.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, targets: v.nodes.map((n) => n.target.map(String).join(" ")) }));
  });
  const impacts: readonly string[] = ["minor", "moderate", "serious", "critical"];
  return violations.map((v) => ({ id: v.id, impact: v.impact !== null && impacts.includes(v.impact) ? (v.impact as AxeImpact) : null, help: v.help, targets: v.targets }));
}

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------

export interface CaptureRequest {
  input: CaptureInput;
  sourceKind: "dom" | "html-export";
  trust: Trust;
  outDir: string;
  projectDir: string;
  runDir: string | null;
  contract: ContextContract & { fullPage: boolean; settleMs: number };
  engine: "auto" | "cdp" | "computed-style";
  axe: boolean;
  /** A browser shared across `trusted-local` captures of one run (`lib/browser.ts`). */
  browser?: Browser;
  /**
   * Reads further page state after the snapshot and before the page closes (a verifier reads
   * Storybook's coverage counters here). It must not change the DOM: the capture is already taken.
   */
  inspect?: (page: Page) => Promise<void>;
}

export class CaptureFailure extends Error {
  constructor(
    readonly code: "INPUT" | "RUNTIME" | "WRITE",
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "CaptureFailure";
  }
}

async function readConfig(projectDir: string): Promise<DesignerConfig | null> {
  const path = join(projectDir, ".claude", "designer.json");
  if (!existsSync(path)) return null;
  try {
    return await readDocument(path, "config");
  } catch (e) {
    if (e instanceof SchemaError) throw new CaptureFailure("INPUT", e.message, { cause: e });
    throw e;
  }
}

export async function capture(req: CaptureRequest): Promise<{ document: CaptureDocument; path: string; notes: string[] }> {
  const config = await readConfig(req.projectDir);
  const decision = decideTrust(req.trust, req.input, {
    projectDir: req.projectDir,
    runDir: req.runDir,
    config,
    storybookOrigins: await designerStorybookOrigins(),
  });
  if (!decision.ok) throw new CaptureFailure("INPUT", decision.message);
  // A capture of the run's own Storybook renews the run's lease, so the server stays up for it.
  if (req.runDir !== null && decision.trust === "trusted-local") await renewLease(req.runDir);

  if (req.browser !== undefined && decision.trust !== "trusted-local") {
    throw new CaptureFailure("INPUT", `a shared browser serves trusted-local captures only; this capture runs ${decision.trust}`);
  }
  const session = await openCaptureSession(
    { trust: decision.trust, input: req.input, contract: req.contract, ...(req.browser === undefined ? {} : { browser: req.browser }) },
    isLoopbackHost,
  );
  try {
    const { page } = session;
    const failedTunnels: { url: string; reason: string }[] = [];
    page.on("requestfailed", (request) => {
      const error = request.failure()?.errorText ?? "";
      if (/TUNNEL|PROXY/i.test(error)) failedTunnels.push({ url: request.url(), reason: `refused by the egress proxy (${error})` });
    });

    let response: Awaited<ReturnType<typeof page.goto>>;
    try {
      response = await page.goto(req.input.url.href, { waitUntil: "load", timeout: CAPTURE.wait.networkIdleTimeoutMs * 2 });
    } catch (e) {
      throw new CaptureFailure("INPUT", `could not load ${req.input.url.href}: ${(e as Error).message.split("\n")[0]}`, { cause: e });
    }
    // An HTTP error page loads without throwing; it is not the screen that was asked for.
    if (response !== null && response.status() >= 400) {
      throw new CaptureFailure("INPUT", `${req.input.url.href} answered HTTP ${response.status()} (final URL ${response.url()}); an error page is not captured`);
    }
    await page.waitForLoadState("networkidle", { timeout: CAPTURE.wait.networkIdleTimeoutMs }).catch(() => {});
    const fontsReady = CAPTURE.wait.fonts ? await waitForFonts(page, CAPTURE.wait.networkIdleTimeoutMs) : true;
    if (CAPTURE.wait.images) await waitForImages(page, CAPTURE.wait.networkIdleTimeoutMs);
    await disableMotion(page);
    await page.waitForTimeout(req.contract.settleMs);

    const screenshot = await page.screenshot({ fullPage: req.contract.fullPage, animations: "disabled", caret: "hide", type: "png", scale: "device" });

    let engine: CaptureEngine;
    let raw: RawNode[];
    if (req.engine === "computed-style") {
      engine = "computed-style";
      raw = await rawFromComputedStyle(page);
    } else {
      try {
        raw = await rawFromCdp(page);
        engine = "cdp-domsnapshot";
      } catch (e) {
        if (req.engine === "cdp") throw new CaptureFailure("RUNTIME", `CDP snapshot failed: ${(e as Error).message}`, { cause: e });
        raw = await rawFromComputedStyle(page);
        engine = "computed-style";
      }
    }

    const { elements, selectors } = buildElements(raw);
    const textual = elements.filter((e) => e.text !== null).map((e) => [e.id, selectors.get(e.id) as string] as [string, string]);
    const baselines = await measureBaselines(page, textual);
    for (const el of elements) el.baseline = baselines.get(el.id) ?? null;

    if (config !== null && elements.some((e) => e.slot !== null || e.src !== null)) {
      const owners = classifyOwnership(elements, { exempt: config.exempt });
      for (const el of elements) el.owner = owners.get(el.id) ?? null;
    }

    const documentHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    const fontFamilies = [...new Set(elements.filter((e) => e.text !== null && e.visible).map((e) => e.style["font-family"] ?? "").filter((f) => f !== ""))].sort();
    const axe = req.axe ? { violations: await runAxe(page) } : null;
    const sections = await sectionsFor(elements, screenshot, req.contract.dpr);
    if (req.inspect !== undefined) await req.inspect(page);

    const blocked = new Map<string, string>();
    for (const b of [...(session.proxy?.blocked ?? []), ...session.routeBlocked, ...failedTunnels]) if (!blocked.has(b.url)) blocked.set(b.url, b.reason);

    const contract: CaptureContractRecord = {
      viewport: { ...req.contract.viewport },
      dpr: req.contract.dpr,
      fullPage: req.contract.fullPage,
      colorScheme: req.contract.colorScheme,
      reducedMotion: req.contract.reducedMotion,
      animations: "disabled",
      settleMs: req.contract.settleMs,
      captureEngine: engine,
      documentHeight,
      fontFamilies,
      fontsReady,
      screenshotSha256: createHash("sha256").update(screenshot).digest("hex"),
    };

    mkdirSync(req.outDir, { recursive: true });
    const screenshotPath = join(req.outDir, "screenshot.png");
    const doc: CaptureDocument = {
      schema: "designer.capture/1",
      source: {
        kind: req.sourceKind,
        location: req.input.kind === "html" ? req.input.path : req.input.url.href,
        trust: decision.trust,
        provenance: decision.sidecar,
        approximate: false,
        tolerancePx: 0,
        sandbox: session.sandbox,
      },
      contract,
      screenshot: screenshotPath,
      sections,
      elements,
      relations: deriveRelations(elements),
      axe,
      blockedRequests: [...blocked].map(([url, reason]) => ({ url, reason })),
    };

    let text: string;
    try {
      text = serialiseDocument("capture", doc);
    } catch (e) {
      throw new CaptureFailure("RUNTIME", `capture failed its own schema: ${(e as Error).message}`, { cause: e });
    }
    const capturePath = join(req.outDir, "capture.json");
    try {
      writeFileSync(screenshotPath, screenshot);
      writeFileSync(capturePath, text);
    } catch (e) {
      throw new CaptureFailure("WRITE", `cannot write to ${req.outDir}: ${(e as Error).message}`, { cause: e });
    }
    return { document: doc, path: capturePath, notes: decision.notes };
  } finally {
    await session.close();
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `capture.ts — capture one URL or HTML file under the capture contract

Usage:
  bun scripts/capture.ts --classify <source>
  bun scripts/capture.ts <url | file.html> --out DIR [options]

Options:
  --trust trusted-local|untrusted|offline   default untrusted; the policy may lower it, never raise it
  --project DIR        project root (reads .claude/designer.json); default the working directory
  --run DIR            the run directory (never trusted-local)
  --viewport WxH       default ${CAPTURE.viewport.width}x${CAPTURE.viewport.height}
  --dpr N              default ${CAPTURE.dpr}
  --color-scheme light|dark   default ${CAPTURE.colorScheme}
  --contract FILE      reuse the contract recorded in a reference capture.json
  --engine auto|cdp|computed-style   default auto (CDP snapshot)
  --axe                run axe-core and record its violations

Writes DIR/capture.json and DIR/screenshot.png; prints a JSON summary.
Exit codes: 0 captured; 1 bad arguments; 2 could not capture; 3 a source this script may not resolve.
`;

function fail(code: number, payload: Record<string, unknown>): number {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  return code;
}

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        classify: { type: "string" },
        out: { type: "string" },
        trust: { type: "string" },
        project: { type: "string" },
        run: { type: "string" },
        viewport: { type: "string" },
        dpr: { type: "string" },
        "color-scheme": { type: "string" },
        contract: { type: "string" },
        engine: { type: "string" },
        axe: { type: "boolean" },
      },
    });
  } catch (e) {
    process.stderr.write(`capture.ts: ${(e as Error).message}\n\n${HELP}`);
    return 1;
  }
  const { values, positionals } = parsed;
  if (values.help === true) {
    process.stdout.write(HELP);
    return 0;
  }

  if (values.classify !== undefined) {
    const c = classifySource(values.classify);
    return fail(c.status === "ok" ? 0 : c.status === "blocked" ? 3 : 2, c);
  }

  const source = positionals[0];
  if (source === undefined || positionals.length > 1 || values.out === undefined) {
    process.stderr.write(`capture.ts: expected one source and --out DIR\n\n${HELP}`);
    return 1;
  }
  const trust = (values.trust ?? "untrusted") as Trust;
  if (!(TRUST_CLASSES as readonly string[]).includes(trust)) {
    process.stderr.write(`capture.ts: --trust must be one of ${TRUST_CLASSES.join(", ")}\n`);
    return 1;
  }
  const engine = (values.engine ?? "auto") as CaptureRequest["engine"];
  if (!["auto", "cdp", "computed-style"].includes(engine)) {
    process.stderr.write("capture.ts: --engine must be auto, cdp or computed-style\n");
    return 1;
  }

  const contract: CaptureRequest["contract"] = {
    viewport: { ...CAPTURE.viewport },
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
      return fail(2, { status: "error", code: "INPUT", message: `--contract: ${(e as Error).message}` });
    }
  }
  if (values.viewport !== undefined) {
    const m = /^(\d+)x(\d+)$/.exec(values.viewport);
    if (m === null) {
      process.stderr.write("capture.ts: --viewport must be WxH, e.g. 1440x900\n");
      return 1;
    }
    contract.viewport = { width: Number(m[1]), height: Number(m[2]) };
  }
  if (values.dpr !== undefined) {
    const dpr = Number(values.dpr);
    if (!Number.isFinite(dpr) || dpr <= 0) {
      process.stderr.write("capture.ts: --dpr must be a positive number\n");
      return 1;
    }
    contract.dpr = dpr;
  }
  if (values["color-scheme"] !== undefined) {
    if (values["color-scheme"] !== "light" && values["color-scheme"] !== "dark") {
      process.stderr.write("capture.ts: --color-scheme must be light or dark\n");
      return 1;
    }
    contract.colorScheme = values["color-scheme"] as ColorScheme;
  }
  contract.reducedMotion = contract.reducedMotion as ReducedMotion;

  const classification = classifySource(source);
  if (classification.status === "blocked") return fail(3, classification);
  if (classification.status === "error") return fail(2, { status: "error", code: "INPUT", message: classification.reason });
  if (classification.kind === "image") {
    return fail(2, { status: "error", code: "INPUT", message: "an image is not captured; use reference.ts for a PNG reference" });
  }
  const input: CaptureInput =
    classification.kind === "html"
      ? { kind: "html", path: classification.location, url: pathToFileURL(classification.location) }
      : { kind: "url", url: new URL(classification.location) };

  try {
    const result = await capture({
      input,
      sourceKind: classification.sourceKind,
      trust,
      outDir: resolve(values.out),
      projectDir: resolve(values.project ?? process.cwd()),
      runDir: values.run === undefined ? null : resolve(values.run),
      contract,
      engine,
      axe: values.axe === true,
    });
    const d = result.document;
    return fail(0, {
      status: "ok",
      capture: result.path,
      screenshot: d.screenshot,
      trust: d.source.trust,
      engine: d.contract.captureEngine,
      fontsReady: d.contract.fontsReady,
      elements: d.elements.length,
      sections: d.sections.length,
      blockedRequests: d.blockedRequests.length,
      notes: result.notes,
    });
  } catch (e) {
    if (e instanceof CaptureFailure) return fail(2, { status: "error", code: e.code, message: e.message });
    return fail(2, { status: "error", code: "RUNTIME", message: (e as Error).message });
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
