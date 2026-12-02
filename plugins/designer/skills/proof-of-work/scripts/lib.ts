/**
 * lib.ts — the pure parts of proof-of-work: the state list, the pair layout, the manifest and
 * the page. Nothing here touches a browser or an image; the CLIs around it do.
 */

import { stepProblem, type Step } from "./steps.ts";

// ---------------------------------------------------------------------------
// State list
// ---------------------------------------------------------------------------

export interface ReferenceSide {
  /** Storybook story id, as in `iframe.html?id=<story>`. */
  story: string;
  /** Extra query string appended to the story URL, e.g. `globals=theme:dark`. */
  query?: string;
  colorScheme?: "light" | "dark";
  steps?: Step[];
}

export interface ResultSide {
  /** App path to open after sign-in. */
  path: string;
  /** Name of a project-specific preparation the live spec runs before opening `path`. */
  prepare?: string;
  colorScheme?: "light" | "dark";
  steps?: Step[];
}

export interface State {
  slug: string;
  title: string;
  /** An agreed difference the reviewer should know about. */
  note?: string;
  reference: ReferenceSide;
  result: ResultSide;
}

export interface StateList {
  viewport: { width: number; height: number };
  states: State[];
}

export const DEFAULT_VIEWPORT = { width: 1280, height: 800 } as const;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** Validate a parsed state list. Throws one error naming every problem. */
export function parseStateList(raw: unknown): StateList {
  const problems: string[] = [];
  const obj = (raw ?? {}) as Record<string, unknown>;
  const vp = (obj.viewport ?? DEFAULT_VIEWPORT) as Record<string, unknown>;
  if (!Number.isInteger(vp.width) || !Number.isInteger(vp.height) || (vp.width as number) <= 0 || (vp.height as number) <= 0) {
    problems.push("viewport needs positive integer width and height");
  }
  if (!Array.isArray(obj.states) || obj.states.length === 0) problems.push("states must be a non-empty array");
  const states = Array.isArray(obj.states) ? obj.states : [];
  const seen = new Set<string>();
  states.forEach((s: Record<string, unknown>, i: number) => {
    const at = `states[${i}]${typeof s?.slug === "string" ? ` (${s.slug})` : ""}`;
    if (typeof s?.slug !== "string" || !SLUG.test(s.slug)) problems.push(`${at}: slug must match ${SLUG}`);
    else if (seen.has(s.slug)) problems.push(`${at}: duplicate slug`);
    else seen.add(s.slug);
    if (typeof s?.title !== "string" || s.title.trim() === "") problems.push(`${at}: title is required`);
    if (s?.note !== undefined && typeof s.note !== "string") problems.push(`${at}: note must be a string`);
    const ref = s?.reference as Record<string, unknown> | undefined;
    if (typeof ref?.story !== "string" || ref.story === "") problems.push(`${at}: reference.story is required`);
    const res = s?.result as Record<string, unknown> | undefined;
    if (typeof res?.path !== "string" || !res.path.startsWith("/")) problems.push(`${at}: result.path must start with /`);
    for (const [side, part] of [["reference", ref], ["result", res]] as const) {
      const scheme = part?.colorScheme;
      if (scheme !== undefined && scheme !== "light" && scheme !== "dark") problems.push(`${at}: ${side}.colorScheme must be light or dark`);
      const steps = part?.steps;
      if (steps === undefined) continue;
      if (!Array.isArray(steps)) { problems.push(`${at}: ${side}.steps must be an array`); continue; }
      steps.forEach((step, j) => {
        const p = stepProblem(step);
        if (p) problems.push(`${at}: ${side}.steps[${j}]: ${p}`);
      });
    }
  });
  if (problems.length > 0) throw new Error(`state list is invalid:\n  ${problems.join("\n  ")}`);
  return { viewport: { width: vp.width as number, height: vp.height as number }, states: states as State[] };
}

// ---------------------------------------------------------------------------
// Pair layout
// ---------------------------------------------------------------------------

export const PAIR = {
  width: 1280,
  gap: 24,
  header: 90,
  maxHeight: 4000,
  missingHeight: 200,
  quality: 85,
  labels: { reference: "REFERENCE (design)", result: "RESULT (live)" },
  colours: { reference: "#1d4ed8", result: "#047857" },
} as const;

export interface Size { width: number; height: number }

/** The size of an image scaled to `width` wide, keeping its aspect ratio. */
export function scaleToWidth(size: Size, width: number = PAIR.width): Size {
  if (size.width <= 0 || size.height <= 0) throw new Error("image has no area");
  return { width, height: Math.max(1, Math.round((size.height * width) / size.width)) };
}

export interface PairLayout {
  width: number;
  height: number;
  /** Per side: where it goes and how much of the scaled image is kept; null when missing. */
  sides: { reference: SidePlacement | null; result: SidePlacement | null };
}
export interface SidePlacement { x: number; y: number; scaled: Size; keepHeight: number }

/**
 * Lay out one combined image: two labelled columns `PAIR.width` wide, the total no taller than
 * `PAIR.maxHeight`. A side taller than the space left under the header is cropped at the bottom.
 */
export function pairLayout(reference: Size | null, result: Size | null): PairLayout {
  const room = PAIR.maxHeight - PAIR.header;
  const place = (size: Size | null, x: number): SidePlacement | null => {
    if (size === null) return null;
    const scaled = scaleToWidth(size);
    return { x, y: PAIR.header, scaled, keepHeight: Math.min(scaled.height, room) };
  };
  const ref = place(reference, 0);
  const res = place(result, PAIR.width + PAIR.gap);
  const body = Math.max(ref?.keepHeight ?? 0, res?.keepHeight ?? 0, PAIR.missingHeight);
  return { width: PAIR.width * 2 + PAIR.gap, height: Math.min(PAIR.maxHeight, body + PAIR.header), sides: { reference: ref, result: res } };
}

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** The SVG drawn over the combined image: the two label bars, the slug, and "missing" text. */
export function pairOverlaySvg(layout: PairLayout, slug: string): string {
  const parts: string[] = [];
  const font = "font-family=\"Helvetica, Arial, sans-serif\" font-weight=\"700\"";
  for (const side of ["reference", "result"] as const) {
    const x = side === "reference" ? 0 : PAIR.width + PAIR.gap;
    parts.push(
      `<rect x="${x}" y="0" width="${PAIR.width}" height="${PAIR.header - 6}" fill="${PAIR.colours[side]}"/>`,
      `<text x="${x + 20}" y="56" ${font} font-size="44" fill="#ffffff">${escapeXml(PAIR.labels[side])}</text>`,
      `<text x="${x + PAIR.width - 20}" y="76" ${font} font-size="22" fill="#ffffff" text-anchor="end">${escapeXml(slug)}</text>`,
    );
    if (layout.sides[side] === null) {
      parts.push(`<text x="${x + 20}" y="${PAIR.header + 60}" ${font} font-size="40" fill="#b91c1c">missing</text>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}">${parts.join("")}</svg>`;
}

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

export interface ManifestEntry {
  slug: string;
  title: string;
  note: string;
  reference: string | null;
  result: string | null;
  pair: string;
}

/** File names the capture and pair steps use, so every script agrees. */
export const files = {
  referencePng: (slug: string) => `${slug}-reference.png`,
  resultPng: (slug: string) => `${slug}-result.png`,
  referenceJpg: (slug: string) => `${slug}-reference.jpg`,
  resultJpg: (slug: string) => `${slug}-result.jpg`,
  pair: (slug: string) => `${slug}-pair.jpg`,
  referenceNotes: "reference-notes.json",
  resultNotes: "result-notes.json",
  manifest: "manifest.json",
  page: "index.html",
};

/**
 * One manifest entry per state, in state-list order. The note joins the agreed difference with
 * whatever either capture could not reproduce, so the reviewer sees both.
 */
export function buildManifest(
  states: readonly Pick<State, "slug" | "title" | "note">[],
  present: { reference: ReadonlySet<string>; result: ReadonlySet<string> },
  notes: { reference: Record<string, string>; result: Record<string, string> },
): ManifestEntry[] {
  return states.map((s) => {
    const parts = [
      s.note?.trim(),
      notes.reference[s.slug] ? `Reference: ${notes.reference[s.slug]}` : undefined,
      notes.result[s.slug] ? `Result: ${notes.result[s.slug]}` : undefined,
    ].filter((p): p is string => typeof p === "string" && p !== "");
    return {
      slug: s.slug,
      title: s.title,
      note: parts.join("; "),
      reference: present.reference.has(s.slug) ? files.referenceJpg(s.slug) : null,
      result: present.result.has(s.slug) ? files.resultJpg(s.slug) : null,
      pair: files.pair(s.slug),
    };
  });
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** JSON safe to place inside a `<script>` element. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export interface PageOptions {
  title: string;
  intro: string;
  entries: readonly ManifestEntry[];
}

/**
 * The review page. The manifest is inlined, so the page works opened straight from disk; the
 * same list is also written beside it as manifest.json.
 */
export function renderPage({ title, intro, entries }: PageOptions): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root { --bg: #f6f7f9; --surface: #ffffff; --fg: #15181d; --muted: #5b6370; --line: #dde1e7;
  --ref: #1d4ed8; --res: #047857; --note-bg: #fff6e0; --note-fg: #7a5200;
  --font: system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root { --bg: #111318; --surface: #1a1d24; --fg: #e8eaee; --muted: #9aa3b1;
  --line: #2c313b; --ref: #8ea4ff; --res: #4fd1a1; --note-bg: #3a2f12; --note-fg: #f3d48a; color-scheme: dark; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font-family: var(--font); line-height: 1.5; }
.wrap { max-width: 1680px; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 1.6rem; margin: 0; }
header p { color: var(--muted); max-width: 70ch; margin: 6px 0 0; }
.legend { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 12px; font-size: 0.85rem; font-weight: 600; }
.legend span { display: inline-flex; align-items: center; gap: 6px; }
.dot { width: 10px; height: 10px; border-radius: 50%; }
.bar { position: sticky; top: 0; z-index: 5; background: var(--bg); border-bottom: 1px solid var(--line); padding: 10px 0;
  margin-top: 16px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.bar input[type=search] { flex: 1 1 220px; min-width: 0; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px;
  background: var(--surface); color: var(--fg); font: inherit; }
.bar label, .bar .count { font-size: 0.85rem; color: var(--muted); display: inline-flex; gap: 6px; align-items: center; }
.toc { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0 0; padding: 0; list-style: none; font-size: 0.8rem; }
.toc a { color: var(--muted); text-decoration: none; border: 1px solid var(--line); border-radius: 999px; padding: 2px 10px; }
.toc a:hover, .toc a:focus-visible { color: var(--fg); border-color: var(--fg); }
section.pair { margin-top: 32px; scroll-margin-top: 80px; }
section.pair h2 { font-size: 1.15rem; margin: 0 0 4px; display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
section.pair h2 .slug { font-size: 0.75rem; color: var(--muted); font-weight: 500; }
.note { background: var(--note-bg); color: var(--note-fg); font-size: 0.85rem; padding: 6px 10px; border-radius: 6px; margin: 6px 0 0; max-width: 100ch; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 10px; }
.col { min-width: 0; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
.col .head { font-size: 0.75rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; padding: 6px 10px; border-bottom: 1px solid var(--line); }
.col.ref .head { color: var(--ref); } .col.res .head { color: var(--res); }
.col img { display: block; width: 100%; height: auto; cursor: zoom-in; }
.missing { padding: 24px; color: var(--muted); font-size: 0.9rem; }
dialog { border: 0; padding: 0; max-width: 96vw; max-height: 94vh; background: var(--surface); color: var(--fg); border-radius: 8px; }
dialog::backdrop { background: rgb(0 0 0 / 0.7); }
dialog .dh { display: flex; justify-content: space-between; gap: 8px; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--line); font-size: 0.85rem; }
dialog .dh button { font: inherit; padding: 4px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: var(--fg); cursor: pointer; }
dialog .dc { overflow: auto; max-height: calc(94vh - 44px); }
dialog .dc img { display: block; max-width: none; width: 1280px; }
button:focus-visible, a:focus-visible, input:focus-visible { outline: 2px solid var(--ref); outline-offset: 2px; }
@media (max-width: 760px) { .cols { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(intro)}</p>
    <div class="legend">
      <span style="color:var(--ref)"><span class="dot" style="background:var(--ref)"></span>Reference (design)</span>
      <span style="color:var(--res)"><span class="dot" style="background:var(--res)"></span>Result (live app)</span>
      <span style="color:var(--note-fg)"><span class="dot" style="background:var(--note-fg)"></span>Note: a known difference</span>
    </div>
  </header>
  <div class="bar">
    <input id="filter" type="search" placeholder="Filter screens" aria-label="Filter screens">
    <label><input id="onlyNotes" type="checkbox"> Only screens with a note</label>
    <span class="count" id="count"></span>
  </div>
  <ul class="toc" id="toc"></ul>
  <main id="list"></main>
</div>
<dialog id="zoom"><div class="dh"><span id="zt"></span><button id="zc" type="button">Close</button></div><div class="dc"><img id="zi" alt=""></div></dialog>
<script type="application/json" id="manifest">${scriptJson(entries)}</script>
<script>
(function () {
  var items = JSON.parse(document.getElementById("manifest").textContent);
  var list = document.getElementById("list"), toc = document.getElementById("toc");
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var side = function (cls, label, src, title) {
    return '<div class="col ' + cls + '"><div class="head">' + label + '</div>' + (src
      ? '<img loading="lazy" src="' + esc(src) + '" alt="' + esc(label + ": " + title) + '" data-title="' + esc(label + " · " + title) + '">'
      : '<p class="missing">No screenshot.</p>') + '</div>';
  };
  list.innerHTML = items.map(function (it) {
    return '<section class="pair' + (it.note ? ' has-note' : '') + '" id="s-' + esc(it.slug) + '" data-q="' + esc((it.title + ' ' + it.slug + ' ' + it.note).toLowerCase()) + '">'
      + '<h2>' + esc(it.title) + ' <span class="slug">' + esc(it.slug) + '</span></h2>'
      + (it.note ? '<p class="note">' + esc(it.note) + '</p>' : '')
      + '<div class="cols">' + side('ref', 'Reference', it.reference, it.title) + side('res', 'Result', it.result, it.title) + '</div></section>';
  }).join("");
  toc.innerHTML = items.map(function (it) { return '<li><a href="#s-' + esc(it.slug) + '">' + esc(it.title) + '</a></li>'; }).join("");
  var filter = document.getElementById("filter"), only = document.getElementById("onlyNotes"), count = document.getElementById("count");
  var apply = function () {
    var q = filter.value.trim().toLowerCase(), n = 0;
    list.querySelectorAll("section.pair").forEach(function (s) {
      var show = (!q || s.dataset.q.indexOf(q) >= 0) && (!only.checked || s.classList.contains("has-note"));
      s.hidden = !show; if (show) n++;
    });
    count.textContent = n + " of " + items.length + " screens";
  };
  filter.addEventListener("input", apply); only.addEventListener("change", apply); apply();
  var dlg = document.getElementById("zoom"), zi = document.getElementById("zi"), zt = document.getElementById("zt");
  list.addEventListener("click", function (e) { var img = e.target.closest("img"); if (!img) return; zi.src = img.src; zi.alt = img.alt; zt.textContent = img.dataset.title; dlg.showModal(); });
  document.getElementById("zc").addEventListener("click", function () { dlg.close(); });
  dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });
  if (location.hash) { var t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }
})();
</script>
</body>
</html>
`;
}
