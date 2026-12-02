/**
 * steps.ts — the declarative steps that reach a state, and the one interpreter for them.
 *
 * The reference capture runs these against a Storybook story; the live-capture spec runs the
 * same steps against the real app. Keep this file free of runtime imports: the spec copies it
 * into the project beside itself, where only the project's own Playwright is installed.
 *
 * A step is one of:
 *   { "click": Target }            { "hover": Target }          { "waitFor": Target }
 *   { "fill": Target & { "value": string } }
 *   { "press": "Escape" }          { "wait": 500 }
 *
 * A Target picks one element, first match wins:
 *   { "role": "button", "name": "Save", "exact": true, "within": "nav" }
 *   { "text": "Update available" }
 *   { "selector": "[data-slot=dialog] button" }
 * A `name` or `text` written as "/pattern/flags" is a regular expression.
 */

import type { Locator, Page } from "playwright-core";

export interface Target {
  role?: string;
  name?: string;
  text?: string;
  selector?: string;
  /** A CSS selector that scopes the search. */
  within?: string;
  exact?: boolean;
}

export type Step =
  | { click: Target }
  | { hover: Target }
  | { waitFor: Target }
  | { fill: Target & { value: string } }
  | { press: string }
  | { wait: number };

const STEP_KEYS = ["click", "hover", "waitFor", "fill", "press", "wait"] as const;

/** "/abc/i" → RegExp; anything else stays a string. */
export function textOrPattern(value: string): string | RegExp {
  const m = /^\/(.+)\/([dgimsuy]*)$/.exec(value);
  return m ? new RegExp(m[1]!, m[2]) : value;
}

/** Why `value` is not a valid step, or null when it is. */
export function stepProblem(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "a step must be an object";
  const keys = Object.keys(value);
  if (keys.length !== 1 || !(STEP_KEYS as readonly string[]).includes(keys[0]!)) {
    return `a step has exactly one of ${STEP_KEYS.join(", ")}; got ${keys.join(", ") || "nothing"}`;
  }
  const key = keys[0] as (typeof STEP_KEYS)[number];
  const arg = (value as Record<string, unknown>)[key];
  if (key === "wait") return typeof arg === "number" && arg >= 0 ? null : "wait takes a number of milliseconds";
  if (key === "press") return typeof arg === "string" && arg !== "" ? null : "press takes a key name";
  if (typeof arg !== "object" || arg === null) return `${key} takes a target object`;
  const t = arg as Record<string, unknown>;
  const pickers = ["role", "text", "selector"].filter((k) => typeof t[k] === "string" && t[k] !== "");
  if (pickers.length !== 1) return `${key} target needs exactly one of role, text, selector`;
  if (key === "fill" && typeof t.value !== "string") return "fill needs a string value";
  return null;
}

function locate(page: Page, target: Target): Locator {
  const scope = target.within ? page.locator(target.within) : page;
  if (target.role) {
    const opts: { name?: string | RegExp; exact?: boolean } = {};
    if (target.name !== undefined) opts.name = textOrPattern(target.name);
    if (target.exact !== undefined) opts.exact = target.exact;
    return scope.getByRole(target.role as Parameters<Page["getByRole"]>[0], opts).first();
  }
  if (target.text) return scope.getByText(textOrPattern(target.text), { exact: target.exact ?? false }).first();
  return scope.locator(target.selector!).first();
}

/** Run each step, pausing `settleMs` after each so transitions finish before the next one. */
export async function runSteps(page: Page, steps: readonly Step[], settleMs = 700, timeoutMs = 10_000): Promise<void> {
  for (const step of steps) {
    if ("wait" in step) await page.waitForTimeout(step.wait);
    else if ("press" in step) await page.keyboard.press(step.press);
    else if ("click" in step) await locate(page, step.click).click({ timeout: timeoutMs });
    else if ("hover" in step) await locate(page, step.hover).hover({ timeout: timeoutMs });
    else if ("waitFor" in step) await locate(page, step.waitFor).waitFor({ timeout: timeoutMs });
    else if ("fill" in step) await locate(page, step.fill).fill(step.fill.value, { timeout: timeoutMs });
    if (!("wait" in step)) await page.waitForTimeout(settleMs);
  }
}
