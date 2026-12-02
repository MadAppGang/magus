/**
 * TEMPORARY live-capture spec. Copy into the project's e2e directory as `zz-pow-capture.spec.ts`,
 * with `steps.ts` beside it as `zz-pow-steps.ts`; delete both when the capture is done.
 *
 * It is a camera, not a test: every state ends in a screenshot, and a state it cannot reproduce
 * is written to result-notes.json instead of failing.
 *
 * Env: POW_STATES (state list path), POW_OUT (output directory), POW_ONLY (optional slug regex).
 */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";

// PROJECT: replace with the project's own e2e fixture (the one that starts its mock backend)
// and its sign-in helper. Keep the names `test` and `signIn`, or rename below.
import { test } from "./support/fixtures";
import { signIn } from "./support/sign-in";
import { runSteps, type Step } from "./zz-pow-steps";

// PROJECT: named preparations a state's `result.prepare` refers to, e.g. emptying a list in the
// mock backend. The second argument is whatever the fixture exposes for that backend.
const PREPARE: Record<string, (page: Page, backend: any) => Promise<void> | void> = {
  // "empty-list": (_page, backend) => { backend.items = []; },
};

// PROJECT: how the app switches to its dark theme, when a state asks for it and the app does not
// follow the browser's colour scheme. Leave as is when it does.
async function applyDark(_page: Page): Promise<void> {}

interface ResultSide { path: string; prepare?: string; colorScheme?: "light" | "dark"; steps?: Step[] }
interface State { slug: string; result: ResultSide }

const OUT = process.env.POW_OUT as string;
const list = JSON.parse(fs.readFileSync(process.env.POW_STATES as string, "utf8")) as {
  viewport?: { width: number; height: number };
  states: State[];
};
const only = process.env.POW_ONLY ? new RegExp(process.env.POW_ONLY) : null;

test.use({ viewport: list.viewport ?? { width: 1280, height: 800 }, locale: "en-US", timezoneId: "UTC" });
test.setTimeout(120_000);

function record(slug: string, note: string | undefined) {
  const file = path.join(OUT, "result-notes.json");
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  if (note) all[slug] = note;
  else delete all[slug];
  fs.writeFileSync(file, JSON.stringify(all, null, 1) + "\n");
}

async function settle(page: Page, ms = 1500) {
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

const firstLine = (e: unknown) => String(e instanceof Error ? e.message : e).split("\n")[0]!.slice(0, 200);

for (const state of list.states) {
  if (only && !only.test(state.slug)) continue;
  // PROJECT: add whatever fixtures the project's test needs (`backend` is an example name).
  test(state.slug, async ({ page, backend }: { page: Page; backend: unknown }) => {
    const r = state.result;
    let note: string | undefined;
    try {
      if (r.colorScheme) await page.emulateMedia({ colorScheme: r.colorScheme });
      await signIn(page);
      await settle(page, 500);
      if (r.colorScheme === "dark") await applyDark(page);
      if (r.prepare) {
        const prep = PREPARE[r.prepare];
        if (!prep) throw new Error(`no preparation named ${r.prepare}`);
        await prep(page, backend);
      }
      await page.goto(r.path);
      await settle(page);
      await runSteps(page, r.steps ?? []);
      await settle(page);
    } catch (e) {
      note = `could not reproduce this state: ${firstLine(e)}`;
    }
    await page.screenshot({ path: path.join(OUT, `${state.slug}-result.png`), fullPage: true }).catch((e) => {
      note = [note, `no screenshot: ${firstLine(e)}`].filter(Boolean).join("; ");
    });
    record(state.slug, note);
  });
}
