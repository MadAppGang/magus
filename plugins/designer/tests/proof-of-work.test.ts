import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

import {
  buildManifest,
  files,
  PAIR,
  pairLayout,
  pairOverlaySvg,
  parseStateList,
  renderPage,
  scaleToWidth,
  scriptJson,
} from "../skills/proof-of-work/scripts/lib.ts";
import { stepProblem, textOrPattern } from "../skills/proof-of-work/scripts/steps.ts";

const SCRIPTS = join(import.meta.dir, "..", "skills", "proof-of-work", "scripts");
const state = (slug: string, extra: Record<string, unknown> = {}) => ({
  slug, title: `Title ${slug}`, reference: { story: "s--default" }, result: { path: "/x" }, ...extra,
});

test("scaleToWidth keeps the aspect ratio at the pair width", () => {
  expect(scaleToWidth({ width: 2560, height: 1600 })).toEqual({ width: 1280, height: 800 });
  expect(scaleToWidth({ width: 640, height: 401 })).toEqual({ width: 1280, height: 802 });
  expect(() => scaleToWidth({ width: 0, height: 10 })).toThrow();
});

test("pairLayout places reference left, result right, and caps the total at 4000px", () => {
  const l = pairLayout({ width: 1280, height: 9000 }, { width: 1280, height: 1000 });
  expect(l.width).toBe(1280 * 2 + 24);
  expect(l.height).toBe(PAIR.maxHeight);
  expect(l.sides.reference).toMatchObject({ x: 0, y: PAIR.header, keepHeight: PAIR.maxHeight - PAIR.header });
  expect(l.sides.result).toMatchObject({ x: 1280 + 24, keepHeight: 1000 });
});

test("pairLayout sizes to the taller side and keeps room for a missing one", () => {
  expect(pairLayout({ width: 640, height: 400 }, { width: 1280, height: 600 }).height).toBe(800 + PAIR.header);
  const missing = pairLayout(null, null);
  expect(missing.sides).toEqual({ reference: null, result: null });
  expect(missing.height).toBe(PAIR.missingHeight + PAIR.header);
  expect(pairOverlaySvg(missing, "a")).toContain(">missing<");
});

test("the overlay labels both sides and escapes the slug", () => {
  const svg = pairOverlaySvg(pairLayout({ width: 10, height: 10 }, { width: 10, height: 10 }), "a<b");
  expect(svg).toContain("REFERENCE (design)");
  expect(svg).toContain("RESULT (live)");
  expect(svg).toContain("a&lt;b");
  expect(svg).not.toContain(">missing<");
});

test("parseStateList accepts the example and defaults the viewport", () => {
  const example = JSON.parse(readFileSync(join(SCRIPTS, "..", "assets", "states.example.json"), "utf8"));
  expect(parseStateList(example).states.length).toBe(5);
  expect(parseStateList({ states: [state("01-a")] }).viewport).toEqual({ width: 1280, height: 800 });
});

test("parseStateList names every problem at once", () => {
  const bad = {
    states: [
      state("01-a"),
      state("01-a"),
      { slug: "Bad Slug", title: "", reference: {}, result: { path: "no-slash", steps: [{ click: {} }] } },
    ],
  };
  let message = "";
  try { parseStateList(bad); } catch (e) { message = (e as Error).message; }
  expect(message).toContain("duplicate slug");
  expect(message).toContain("slug must match");
  expect(message).toContain("title is required");
  expect(message).toContain("reference.story is required");
  expect(message).toContain("result.path must start with /");
  expect(message).toContain("result.steps[0]");
});

test("steps: one key each, one picker per target, regex names", () => {
  expect(stepProblem({ click: { role: "button", name: "Save" } })).toBeNull();
  expect(stepProblem({ wait: 200 })).toBeNull();
  expect(stepProblem({ fill: { selector: "input", value: "x" } })).toBeNull();
  expect(stepProblem({ click: { role: "button", text: "x" } })).toContain("exactly one of");
  expect(stepProblem({ click: {}, wait: 1 })).toContain("exactly one of");
  expect(stepProblem({ fill: { selector: "input" } })).toContain("string value");
  expect(textOrPattern("/^Ops/i")).toEqual(/^Ops/i);
  expect(textOrPattern("Save")).toBe("Save");
});

test("buildManifest keeps state order and joins agreed and capture notes", () => {
  const m = buildManifest(
    [state("01-a", { note: "Agreed." }), state("02-b"), state("03-c")],
    { reference: new Set(["01-a", "02-b"]), result: new Set(["01-a"]) },
    { reference: {}, result: { "02-b": "could not reproduce this state: timeout" } },
  );
  expect(m.map((e) => e.slug)).toEqual(["01-a", "02-b", "03-c"]);
  expect(m[0]).toEqual({ slug: "01-a", title: "Title 01-a", note: "Agreed.", reference: "01-a-reference.jpg", result: "01-a-result.jpg", pair: "01-a-pair.jpg" });
  expect(m[1]!.note).toBe("Result: could not reproduce this state: timeout");
  expect(m[1]!.result).toBeNull();
  expect(m[2]).toMatchObject({ note: "", reference: null, result: null });
});

test("renderPage inlines the manifest safely and carries every control", () => {
  const html = renderPage({ title: "T <x>", intro: "I", entries: [{ slug: "01-a", title: "</script><b>", note: "", reference: null, result: null, pair: "p" }] });
  expect(html.startsWith("<!doctype html>")).toBe(true);
  expect(html).toContain("<title>T &lt;x&gt;</title>");
  expect(html).toContain('id="filter"');
  expect(html).toContain('id="onlyNotes"');
  expect(html).toContain('id="toc"');
  expect(html).toContain("<dialog");
  expect(html).toContain("@media (max-width: 760px)");
  expect(html).not.toContain("</script><b>");
  expect(scriptJson({ a: "</script>" })).toBe('{"a":"\\u003c/script>"}');
  const json = /<script type="application\/json" id="manifest">([^<]*)<\/script>/.exec(html)![1]!;
  expect(JSON.parse(json)[0].title).toBe("</script><b>");
});

test("pair.ts and page.ts build a self-contained directory from two captures", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pow-test-"));
  try {
    const states = join(dir, "states.json");
    writeFileSync(states, JSON.stringify({ states: [state("01-a", { note: "Agreed." }), state("02-b")] }));
    await sharp({ create: { width: 640, height: 400, channels: 3, background: "#3366cc" } }).png().toFile(join(dir, files.referencePng("01-a")));
    await sharp({ create: { width: 1280, height: 5000, channels: 3, background: "#22aa66" } }).png().toFile(join(dir, files.resultPng("01-a")));
    writeFileSync(join(dir, files.resultNotes), JSON.stringify({ "02-b": "could not reproduce this state: x" }));
    const run = (script: string, args: string[]) =>
      Bun.spawnSync([process.execPath, "--no-env-file", join(SCRIPTS, script), ...args], { timeout: 60_000 });
    const p = run("pair.ts", ["--states", states, "--dir", dir]);
    expect({ code: p.exitCode, err: p.exitCode === 0 ? "" : p.stdout.toString() + p.stderr.toString() }).toEqual({ code: 0, err: "" });
    const g = run("page.ts", ["--dir", dir]);
    expect(g.exitCode).toBe(0);
    for (const f of ["01-a-reference.jpg", "01-a-result.jpg", "01-a-pair.jpg", "02-b-pair.jpg", "manifest.json", "index.html"]) {
      expect(existsSync(join(dir, f))).toBe(true);
    }
    expect(await sharp(join(dir, "01-a-reference.jpg")).metadata()).toMatchObject({ width: 1280, height: 800, format: "jpeg" });
    expect(await sharp(join(dir, "01-a-pair.jpg")).metadata()).toMatchObject({ width: 2584, height: 4000 });
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    expect(manifest[1]).toMatchObject({ slug: "02-b", reference: null, result: null, note: "Result: could not reproduce this state: x" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
