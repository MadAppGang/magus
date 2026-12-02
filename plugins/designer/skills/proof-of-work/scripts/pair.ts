#!/usr/bin/env bun
/**
 * pair.ts — turns the two captures of every state into the page's images and manifest.
 *
 * Usage:
 *   bun pair.ts --states states.json --dir DIR [--only REGEX]
 *
 * Reads `DIR/<slug>-reference.png`, `DIR/<slug>-result.png`, `DIR/reference-notes.json` and
 * `DIR/result-notes.json`. Writes, per state, each side scaled to 1280 wide as JPEG q85
 * (`<slug>-reference.jpg`, `<slug>-result.jpg`) and one labelled combined image
 * (`<slug>-pair.jpg`, reference left, result right, no taller than 4000px); then
 * `DIR/manifest.json` in state-list order.
 *
 * Exit codes: 0 written; 1 bad arguments or state list; 2 sharp could not load.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { loadSharp } from "../../../scripts/lib/deps.ts";
import { buildManifest, files, PAIR, pairLayout, pairOverlaySvg, parseStateList, type Size } from "./lib.ts";

const { values } = parseArgs({
  options: { states: { type: "string" }, dir: { type: "string" }, only: { type: "string" } },
});
if (!values.states || !values.dir) {
  console.error("usage: bun pair.ts --states states.json --dir DIR [--only REGEX]");
  process.exit(1);
}

let states;
try {
  states = parseStateList(JSON.parse(readFileSync(values.states, "utf8"))).states;
} catch (e) {
  console.error(String(e instanceof Error ? e.message : e));
  process.exit(1);
}

const dir = resolve(values.dir);
const only = values.only ? new RegExp(values.only) : null;
const sharp = await loadSharp();
const readNotes = (name: string): Record<string, string> => {
  const p = join(dir, name);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
};

const present = { reference: new Set<string>(), result: new Set<string>() };

/** Scale one side to the pair width, write its JPEG, return the scaled buffer and size. */
async function side(png: string, jpg: string): Promise<{ buf: Buffer; size: Size } | null> {
  if (!existsSync(png)) return null;
  const meta = await sharp(png).metadata();
  if (!meta.width || !meta.height) return null;
  const buf = await sharp(png).resize({ width: PAIR.width }).flatten({ background: "#ffffff" }).png().toBuffer();
  await sharp(buf).jpeg({ quality: PAIR.quality }).toFile(jpg);
  return { buf, size: { width: meta.width, height: meta.height } };
}

for (const s of states) {
  const ref = await side(join(dir, files.referencePng(s.slug)), join(dir, files.referenceJpg(s.slug)));
  const res = await side(join(dir, files.resultPng(s.slug)), join(dir, files.resultJpg(s.slug)));
  if (ref) present.reference.add(s.slug);
  if (res) present.result.add(s.slug);
  if (only && !only.test(s.slug)) continue;

  const layout = pairLayout(ref?.size ?? null, res?.size ?? null);
  const layers: { input: Buffer; left: number; top: number }[] = [];
  for (const [key, data] of [["reference", ref], ["result", res]] as const) {
    const place = layout.sides[key];
    if (!place || !data) continue;
    const cropped = await sharp(data.buf).extract({ left: 0, top: 0, width: place.scaled.width, height: place.keepHeight }).toBuffer();
    layers.push({ input: cropped, left: place.x, top: place.y });
  }
  layers.push({ input: Buffer.from(pairOverlaySvg(layout, s.slug)), left: 0, top: 0 });
  await sharp({ create: { width: layout.width, height: layout.height, channels: 3, background: "#ffffff" } })
    .composite(layers)
    .jpeg({ quality: PAIR.quality })
    .toFile(join(dir, files.pair(s.slug)));
  console.log(`pair  ${s.slug}  ${layout.width}x${layout.height}${ref ? "" : "  (no reference)"}${res ? "" : "  (no result)"}`);
}

const manifest = buildManifest(states, present, { reference: readNotes(files.referenceNotes), result: readNotes(files.resultNotes) });
writeFileSync(join(dir, files.manifest), JSON.stringify(manifest, null, 1) + "\n");
console.log(`manifest  ${join(dir, files.manifest)}  (${manifest.length} screens, ${manifest.filter((m) => m.note).length} with a note)`);
