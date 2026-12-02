#!/usr/bin/env bun
/**
 * capture-reference.ts — screenshots every state of the frozen reference Storybook.
 *
 * Usage:
 *   bun capture-reference.ts --states states.json --storybook http://127.0.0.1:PORT --out DIR
 *       [--only REGEX] [--state-timeout-s 60] [--deadline-s 900] [--settle-ms 700]
 *   bun capture-reference.ts --check states.json     validate the state list, capture nothing
 *
 * For each state: open `<storybook>/iframe.html?viewMode=story&id=<story>[&<query>]` at the state
 * list's viewport, run the reference steps, and write `DIR/<slug>-reference.png` (full page).
 * A state it cannot reach still gets whatever screenshot was possible, and its reason goes to
 * `DIR/reference-notes.json`. That file is rewritten after every state, so a crash keeps what
 * was done.
 *
 * Exit codes: 0 every selected state captured or noted; 1 bad arguments or state list;
 * 2 the browser could not start (doctor names the fix); 3 the deadline cut the run short.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { loadPlaywright } from "../../../scripts/lib/deps.ts";
import { files, parseStateList, type StateList } from "./lib.ts";
import { runSteps } from "./steps.ts";

function readStates(path: string): StateList {
  return parseStateList(JSON.parse(readFileSync(path, "utf8")));
}

const { values } = parseArgs({
  options: {
    states: { type: "string" },
    storybook: { type: "string" },
    out: { type: "string" },
    only: { type: "string" },
    check: { type: "string" },
    "state-timeout-s": { type: "string", default: "60" },
    "deadline-s": { type: "string", default: "900" },
    "settle-ms": { type: "string", default: "700" },
    help: { type: "boolean" },
  },
});

if (values.help) {
  console.log("bun capture-reference.ts --states FILE --storybook URL --out DIR [--only REGEX] [--state-timeout-s N] [--deadline-s N]\nbun capture-reference.ts --check FILE");
  process.exit(0);
}

if (values.check) {
  try {
    const list = readStates(values.check);
    console.log(`ok: ${list.states.length} states, viewport ${list.viewport.width}x${list.viewport.height}`);
    process.exit(0);
  } catch (e) {
    console.error(String(e instanceof Error ? e.message : e));
    process.exit(1);
  }
}

if (!values.states || !values.storybook || !values.out) {
  console.error("--states, --storybook and --out are required (see --help)");
  process.exit(1);
}

let list: StateList;
try {
  list = readStates(values.states);
} catch (e) {
  console.error(String(e instanceof Error ? e.message : e));
  process.exit(1);
}

const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const base = values.storybook.replace(/\/+$/, "");
const only = values.only ? new RegExp(values.only) : null;
const stateTimeout = Number(values["state-timeout-s"]) * 1000;
const deadline = Date.now() + Number(values["deadline-s"]) * 1000;
const settleMs = Number(values["settle-ms"]);

const notesFile = join(out, files.referenceNotes);
const notes: Record<string, string> = existsSync(notesFile) ? JSON.parse(readFileSync(notesFile, "utf8")) : {};
const saveNotes = () => writeFileSync(notesFile, JSON.stringify(notes, null, 1) + "\n");

const { chromium } = await loadPlaywright();
let browser;
try {
  browser = await chromium.launch({ headless: true });
} catch (e) {
  console.error(`could not start Chromium: ${String(e).split("\n")[0]}`);
  process.exit(2);
}

const selected = list.states.filter((s) => !only || only.test(s.slug));
let captured = 0;
let cut = false;
for (const state of selected) {
  if (Date.now() > deadline) {
    notes[state.slug] = "not captured: the run's deadline was reached";
    cut = true;
    continue;
  }
  const ref = state.reference;
  const ctx = await browser.newContext({ viewport: list.viewport, colorScheme: ref.colorScheme ?? "light", reducedMotion: "reduce" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(Math.min(stateTimeout, 15_000));
  const shot = join(out, files.referencePng(state.slug));
  const url = `${base}/iframe.html?viewMode=story&id=${encodeURIComponent(ref.story)}${ref.query ? `&${ref.query}` : ""}`;
  const work = (async () => {
    await page.goto(url, { waitUntil: "networkidle", timeout: stateTimeout });
    await page.waitForTimeout(1000);
    await runSteps(page, ref.steps ?? [], settleMs);
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(800);
  })();
  const timer = new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`state took longer than ${stateTimeout / 1000}s`)), stateTimeout));
  try {
    await Promise.race([work, timer]);
    delete notes[state.slug];
    captured++;
    console.log(`ok    ${state.slug}`);
  } catch (e) {
    notes[state.slug] = `could not reach this state: ${String(e instanceof Error ? e.message : e).split("\n")[0]!.slice(0, 200)}`;
    console.log(`NOTE  ${state.slug}  ${notes[state.slug]}`);
  }
  work.catch(() => {});
  await page.screenshot({ path: shot, fullPage: true, timeout: 30_000 }).catch(() => {});
  saveNotes();
  await ctx.close().catch(() => {});
}
await browser.close();
saveNotes();
console.log(`captured ${captured} of ${selected.length}; notes: ${notesFile}`);
process.exit(cut ? 3 : 0);
