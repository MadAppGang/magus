#!/usr/bin/env bun
/**
 * page.ts — writes the review page beside the images.
 *
 * Usage:
 *   bun page.ts --dir DIR [--title "Reference against result"] [--intro "…"]
 *
 * Reads `DIR/manifest.json` (from pair.ts) and writes `DIR/index.html`, with the manifest
 * inlined so the page also works opened straight from disk. DIR is then self-contained.
 *
 * Exit codes: 0 written; 1 bad arguments or no manifest.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { files, renderPage, type ManifestEntry } from "./lib.ts";

const DEFAULT_INTRO =
  "Each screen shows the approved design on the left and the running app on the right, in the same state. " +
  "The app runs against test data, so judge layout, wording and controls, not the sample numbers. Click a screenshot to see it full size.";

const { values } = parseArgs({
  options: {
    dir: { type: "string" },
    title: { type: "string", default: "Reference against result" },
    intro: { type: "string", default: DEFAULT_INTRO },
  },
});
if (!values.dir) {
  console.error('usage: bun page.ts --dir DIR [--title "…"] [--intro "…"]');
  process.exit(1);
}
const dir = resolve(values.dir);
const manifestPath = join(dir, files.manifest);
if (!existsSync(manifestPath)) {
  console.error(`no ${files.manifest} in ${dir}; run pair.ts first`);
  process.exit(1);
}
const entries = JSON.parse(readFileSync(manifestPath, "utf8")) as ManifestEntry[];
const page = join(dir, files.page);
writeFileSync(page, renderPage({ title: values.title!, intro: values.intro!, entries }));
console.log(page);
