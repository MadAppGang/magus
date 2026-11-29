#!/usr/bin/env bun
/**
 * judge-input.ts — the vision judge's input, and its answers turned into documents.
 *
 *   build    writes `<judge dir>/input.md` from `prompts/judge-compare.md` or
 *            `prompts/judge-single.md` (this script is the only reader of `prompts/`), plus
 *            `<judge dir>/input.json` recording the mode and the marks. Compare mode lists the
 *            two native screenshots, the side-by-side composite and every marked crop, and the
 *            delta table by mark from `comparison.json`. The composite's run code is never
 *            written: only the composite image carries it. Single mode lists the screenshot,
 *            the review scope and the capture's axe violations.
 *   collect  reads `<judge dir>/slots.json` (the `slots` map `team(mode="run")` returned,
 *            model → slot id) and each `response-<slot>.md`, takes the first JSON object of
 *            each response, validates it against the judge schema (`lib/schema.ts`), writes
 *            `<slot>.json` for each valid one and `merged.json` (per mark the most common
 *            call, a tie `unclear` with every model's call listed; the panel verdict by the
 *            same count, a tie resolved to the most severe tied verdict and said so). With one
 *            valid slot, `merged.json` is that slot's document.
 *
 * Output: one JSON document on stdout. Exit codes: 0 done; 1 bad arguments; 2 could not
 * (unreadable input; for collect, no slot gave a valid answer).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  SCHEMAS,
  SchemaError,
  compareJudgeResponse,
  readDocument,
  serialiseDocument,
  singleJudgeResponse,
  validate,
  type CaptureDocument,
  type CompareJudgeResponse,
  type ComparisonDocument,
  type JudgeDocument,
  type JudgeMark,
  type JudgeSeen,
  type SingleJudgeResponse,
} from "./lib/schema.ts";

const HELP = `judge-input.ts — the vision judge's input, and its answers turned into documents

Usage:
  bun scripts/judge-input.ts build --mode compare --comparison FILE --ref REF --impl IMPL --out JUDGE_DIR
      REF and IMPL are the capture.json documents (their screenshots are used) or the images
      the comparison was made from.
  bun scripts/judge-input.ts build --mode single --impl IMPL --out JUDGE_DIR
      [--scope usability|accessibility|comprehensive]
      IMPL is a capture.json (its screenshot and axe violations are used) or an image.
  bun scripts/judge-input.ts collect JUDGE_DIR
      Reads JUDGE_DIR/slots.json (model → slot id, as team(mode="run") returned it) and each
      JUDGE_DIR/response-<slot>.md; writes <slot>.json and merged.json.
  bun scripts/judge-input.ts --help

Exit codes: 0 done; 1 bad arguments; 2 could not (for collect: no slot gave a valid answer).
`;

const PLUGIN_ROOT = resolve(import.meta.dir, "..");
const PROMPTS = join(PLUGIN_ROOT, "prompts");
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp"]);

export const SCOPES = {
  usability:
    "Usability: what the screen is for, whether the primary action is obvious, the reading order, labels, feedback for each control, and anything that would make a first-time user hesitate.",
  accessibility:
    "Accessibility: text contrast, text size, focus visibility, what a screen reader would announce for each control, targets too small to hit, and meaning carried by colour alone.",
  comprehensive:
    "Both usability (purpose, the primary action, reading order, labels, feedback) and accessibility (contrast, text size, focus visibility, screen-reader names, target size, colour-only meaning).",
} as const;
export type Scope = keyof typeof SCOPES;

export interface JudgeInputRecord {
  mode: "compare" | "single";
  images: { role: string; path: string }[];
  marks: string[];
  scope: Scope | null;
}

class JudgeInputError extends Error {
  constructor(
    readonly exitCode: 1 | 2,
    message: string,
  ) {
    super(message);
  }
}

function emit(code: number, doc: Record<string, unknown>): number {
  process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
  return code;
}

// ---------------------------------------------------------------------------
// build
// ---------------------------------------------------------------------------

async function screenshotOf(source: string): Promise<{ path: string; capture: CaptureDocument | null }> {
  const abs = resolve(source);
  if (!existsSync(abs)) throw new JudgeInputError(2, `${abs} does not exist`);
  if (extname(abs).toLowerCase() === ".json") {
    let capture: CaptureDocument;
    try {
      capture = await readDocument(abs, "capture");
    } catch (err) {
      throw new JudgeInputError(2, err instanceof SchemaError ? err.message : `${abs}: ${(err as Error).message}`);
    }
    return { path: resolve(dirname(abs), capture.screenshot), capture };
  }
  if (!IMAGE_EXT.has(extname(abs).toLowerCase())) throw new JudgeInputError(1, `${abs} is neither a capture.json nor an image`);
  return { path: abs, capture: null };
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{([A-Z]+)\}\}/g, (whole, key: string) => {
    const value = values[key];
    if (value === undefined) throw new JudgeInputError(2, `prompt placeholder ${whole} has no value`);
    return value;
  });
}

function cell(value: string | number | null): string {
  if (value === null) return "—";
  return String(value).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** The delta table the judge reads: one row per delta, grouped by mark, with no coordinates of marks. */
export function deltaTable(doc: ComparisonDocument): string {
  if (doc.deltas.length === 0) return "No differences were measured. Judge the images as they are.";
  const rows = [
    "| Mark | Element | Change | Property | Reference | Implementation | Difference | Measured severity |",
    "|---|---|---|---|---|---|---|---|",
  ];
  for (const d of doc.deltas) {
    rows.push(
      `| ${d.mark} | ${cell(d.label)} | ${d.status} | ${d.property} | ${cell(d.refValue)} | ${cell(d.implValue)} | ${cell(d.delta)} | ${d.severity}${d.approximate ? " (approximate geometry)" : ""} |`,
    );
  }
  return rows.join("\n");
}

function imageList(images: JudgeInputRecord["images"]): string {
  return images.map((img, i) => `${i + 1}. ${img.role}: \`${img.path}\``).join("\n");
}

export function axeSummary(capture: CaptureDocument | null): string {
  if (capture === null) return "Nothing: the screen was given as an image, so no accessibility scan ran.";
  if (capture.axe === null) return "Nothing: the capture ran without an accessibility scan.";
  if (capture.axe.violations.length === 0) return "An axe-core scan of the page found no violations.";
  const rows = ["An axe-core scan of the page found:", "", "| Rule | Impact | What | Elements |", "|---|---|---|---|"];
  for (const v of capture.axe.violations) rows.push(`| ${cell(v.id)} | ${v.impact ?? "unknown"} | ${cell(v.help)} | ${v.targets.length} |`);
  return rows.join("\n");
}

async function build(opts: { mode?: string; comparison?: string; ref?: string; impl?: string; out?: string; scope?: string }): Promise<number> {
  if (opts.out === undefined) throw new JudgeInputError(1, "build needs --out JUDGE_DIR");
  if (opts.impl === undefined) throw new JudgeInputError(1, "build needs --impl");
  const out = resolve(opts.out);
  let record: JudgeInputRecord;
  let text: string;
  if (opts.mode === "compare") {
    if (opts.comparison === undefined || opts.ref === undefined) throw new JudgeInputError(1, "build --mode compare needs --comparison and --ref");
    if (opts.scope !== undefined) throw new JudgeInputError(1, "--scope is for single mode");
    let doc: ComparisonDocument;
    try {
      doc = await readDocument(resolve(opts.comparison), "comparison");
    } catch (err) {
      throw new JudgeInputError(2, err instanceof SchemaError ? err.message : (err as Error).message);
    }
    if (doc.mode !== "compare" || doc.status !== "ok") throw new JudgeInputError(2, `${opts.comparison} is not a completed comparison (mode ${doc.mode}, status ${doc.status}); there is nothing to judge`);
    if (doc.artifacts.sideBySide === null) throw new JudgeInputError(2, `${opts.comparison} names no side-by-side composite`);
    const ref = await screenshotOf(opts.ref);
    const impl = await screenshotOf(opts.impl);
    const images: JudgeInputRecord["images"] = [
      { role: "Reference screenshot", path: ref.path },
      { role: "Implementation screenshot", path: impl.path },
      { role: "Side-by-side composite (reference | implementation | difference)", path: resolve(doc.artifacts.sideBySide) },
      ...doc.artifacts.crops.map((c) => ({ role: `Crop for mark ${c.mark}`, path: resolve(c.path) })),
    ];
    for (const img of images) if (!existsSync(img.path)) throw new JudgeInputError(2, `${img.role} ${img.path} does not exist`);
    const marks = [...new Set(doc.deltas.map((d) => d.mark))];
    record = { mode: "compare", images, marks, scope: null };
    text = fill(readFileSync(join(PROMPTS, "judge-compare.md"), "utf8"), { IMAGES: imageList(images), DELTAS: deltaTable(doc) });
  } else if (opts.mode === "single") {
    if (opts.comparison !== undefined || opts.ref !== undefined) throw new JudgeInputError(1, "single mode takes --impl only");
    const scope = (opts.scope ?? "comprehensive") as Scope;
    if (!Object.hasOwn(SCOPES, scope)) throw new JudgeInputError(1, `--scope must be one of ${Object.keys(SCOPES).join(", ")}`);
    const impl = await screenshotOf(opts.impl);
    if (!existsSync(impl.path)) throw new JudgeInputError(2, `screenshot ${impl.path} does not exist`);
    const images = [{ role: "Screenshot", path: impl.path }];
    record = { mode: "single", images, marks: [], scope };
    text = fill(readFileSync(join(PROMPTS, "judge-single.md"), "utf8"), { IMAGES: imageList(images), SCOPE: SCOPES[scope], AXE: axeSummary(impl.capture) });
  } else {
    throw new JudgeInputError(1, "build needs --mode compare|single");
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "input.md"), text);
  writeFileSync(join(out, "input.json"), `${JSON.stringify(record, null, 2)}\n`);
  return emit(0, { status: "ok", command: "build", mode: record.mode, input: join(out, "input.md"), images: record.images.length, marks: record.marks });
}

// ---------------------------------------------------------------------------
// collect
// ---------------------------------------------------------------------------

/** The first JSON object in a response: a fenced json block first, then the first balanced object that parses. */
export function firstJsonObject(text: string): unknown | null {
  for (const m of text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)) {
    const parsed = tryParseObject((m[1] ?? "").trim());
    if (parsed !== null) return parsed;
  }
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    const end = balancedEnd(text, start);
    if (end < 0) continue;
    const parsed = tryParseObject(text.slice(start, end + 1));
    if (parsed !== null) return parsed;
  }
  return null;
}

function tryParseObject(s: string): unknown | null {
  try {
    const v: unknown = JSON.parse(s);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function balancedEnd(text: string, start: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

const COMPARE_ORDER = ["match", "minor", "mismatch"] as const;
const SINGLE_ORDER = ["pass", "warn", "fail"] as const;

/** Most common value; a tie returns every tied value. */
function counted<T extends string>(values: T[]): T[] {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const top = Math.max(...counts.values());
  return [...counts].filter(([, n]) => n === top).map(([v]) => v);
}

function panelVerdict<T extends string>(votes: { model: string; verdict: T }[], order: readonly T[]): { verdict: T; tie: string | null } {
  const tied = counted(votes.map((v) => v.verdict));
  if (tied.length === 1) return { verdict: tied[0] as T, tie: null };
  const verdict = [...tied].sort((a, b) => order.indexOf(b) - order.indexOf(a))[0] as T;
  return { verdict, tie: `panel tie between ${tied.join(" and ")} (${votes.map((v) => `${v.model}: ${v.verdict}`).join(", ")}); the more severe is reported` };
}

function uniqueBy<T>(items: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((t) => {
    const k = key(t);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

type Answer<R> = { model: string; response: R };

export function mergeCompare(answers: Answer<CompareJudgeResponse>[]): CompareJudgeResponse {
  if (answers.length === 1) return (answers[0] as Answer<CompareJudgeResponse>).response;
  const { verdict, tie } = panelVerdict(answers.map((a) => ({ model: a.model, verdict: a.response.verdict })), COMPARE_ORDER);
  const markIds = [...new Set(answers.flatMap((a) => a.response.marks.map((m) => m.mark)))];
  const marks: JudgeMark[] = markIds.map((id) => {
    const calls = answers.flatMap((a) => a.response.marks.filter((m) => m.mark === id).slice(0, 1).map((m) => ({ model: a.model, mark: m })));
    const tied = counted(calls.map((c) => c.mark.call));
    const call = tied.length === 1 ? (tied[0] as JudgeMark["call"]) : "unclear";
    const agreeing = calls.filter((c) => tied.length > 1 || c.mark.call === call);
    return {
      mark: id,
      call,
      property: calls[0]?.mark.property ?? "",
      why: agreeing.map((c) => `${c.model}: ${c.mark.why}`).join(" / "),
      calls: calls.map((c) => ({ model: c.model, call: c.mark.call })),
    };
  });
  return {
    verdict,
    verdictWhy: [tie, ...answers.map((a) => `${a.model}: ${a.response.verdict} — ${a.response.verdictWhy}`)].filter((s): s is string => s !== null).join(" / "),
    marks,
    unmeasured: uniqueBy(answers.flatMap((a) => a.response.unmeasured), (u) => `${u.what}|${u.where}`),
    seen: uniqueBy(answers.flatMap((a) => a.response.seen), (s) => `${s.where}|${s.detail}`),
    summary: answers.map((a) => `${a.model}: ${a.response.summary}`).join("\n"),
  };
}

export function mergeSingle(answers: Answer<SingleJudgeResponse>[]): SingleJudgeResponse {
  if (answers.length === 1) return (answers[0] as Answer<SingleJudgeResponse>).response;
  const { verdict, tie } = panelVerdict(answers.map((a) => ({ model: a.model, verdict: a.response.verdict })), SINGLE_ORDER);
  return {
    verdict,
    findings: uniqueBy(answers.flatMap((a) => a.response.findings), (f) => `${f.what}|${f.where}`),
    seen: uniqueBy<JudgeSeen>(answers.flatMap((a) => a.response.seen), (s) => `${s.where}|${s.detail}`),
    summary: [tie, ...answers.map((a) => `${a.model}: ${a.response.summary}`)].filter((s): s is string => s !== null).join("\n"),
  };
}

function readSlots(dir: string): Map<string, string> {
  const path = join(dir, "slots.json");
  if (!existsSync(path)) throw new JudgeInputError(1, `${path} is missing: write the slots map team(mode="run") returned (model → slot id) there first`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new JudgeInputError(2, `${path} is not JSON: ${(err as Error).message}`);
  }
  const slots = typeof raw === "object" && raw !== null && "slots" in raw ? (raw as { slots: unknown }).slots : raw;
  if (typeof slots !== "object" || slots === null || Array.isArray(slots)) throw new JudgeInputError(2, `${path} holds no model → slot map`);
  const out = new Map<string, string>();
  for (const [model, slot] of Object.entries(slots)) {
    if (typeof slot !== "string" || !/^[A-Za-z0-9_-]+$/.test(slot)) throw new JudgeInputError(2, `${path}: slot id for ${model} is not a plain id`);
    out.set(slot, model);
  }
  if (out.size === 0) throw new JudgeInputError(2, `${path} names no slot`);
  return out;
}

async function collect(dirArg: string | undefined): Promise<number> {
  if (dirArg === undefined) throw new JudgeInputError(1, "collect needs JUDGE_DIR");
  const dir = resolve(dirArg);
  const inputPath = join(dir, "input.json");
  if (!existsSync(inputPath)) throw new JudgeInputError(2, `${inputPath} is missing: run build first`);
  const input = JSON.parse(readFileSync(inputPath, "utf8")) as JudgeInputRecord;
  const slots = readSlots(dir);
  const report: { slot: string; model: string; status: "valid" | "invalid" | "missing"; reason: string | null; file: string | null }[] = [];
  const compare: Answer<CompareJudgeResponse>[] = [];
  const single: Answer<SingleJudgeResponse>[] = [];
  for (const [slot, model] of [...slots].sort(([a], [b]) => a.localeCompare(b))) {
    const responsePath = join(dir, `response-${slot}.md`);
    if (!existsSync(responsePath)) {
      report.push({ slot, model, status: "missing", reason: `${responsePath} does not exist`, file: null });
      continue;
    }
    const obj = firstJsonObject(readFileSync(responsePath, "utf8"));
    if (obj === null) {
      report.push({ slot, model, status: "invalid", reason: "no JSON object in the response", file: null });
      continue;
    }
    const result = input.mode === "compare" ? validate(compareJudgeResponse, obj) : validate(singleJudgeResponse, obj);
    if (!result.ok) {
      report.push({ slot, model, status: "invalid", reason: result.issues.map((i) => `${i.path} ${i.message}`).join("; "), file: null });
      continue;
    }
    const doc = { schema: SCHEMAS.judge, mode: input.mode, models: [model], ...result.value } as JudgeDocument;
    const file = join(dir, `${slot}.json`);
    writeFileSync(file, serialiseDocument("judge", doc));
    if (input.mode === "compare") compare.push({ model, response: result.value as CompareJudgeResponse });
    else single.push({ model, response: result.value as SingleJudgeResponse });
    report.push({ slot, model, status: "valid", reason: null, file });
  }
  const valid = report.filter((r) => r.status === "valid");
  if (valid.length === 0) {
    return emit(2, { status: "error", command: "collect", mode: input.mode, merged: null, verdict: null, models: [], slots: report, reason: "no slot gave a valid answer" });
  }
  const models = valid.map((r) => r.model);
  const merged = (
    input.mode === "compare"
      ? { schema: SCHEMAS.judge, mode: "compare", models, ...mergeCompare(compare) }
      : { schema: SCHEMAS.judge, mode: "single", models, ...mergeSingle(single) }
  ) as JudgeDocument;
  const mergedPath = join(dir, "merged.json");
  writeFileSync(mergedPath, serialiseDocument("judge", merged));
  const missingMarks = merged.mode === "compare" ? input.marks.filter((m) => !merged.marks.some((x) => x.mark === m)) : [];
  return emit(0, { status: "ok", command: "collect", mode: input.mode, merged: mergedPath, verdict: merged.verdict, models, slots: report, missingMarks });
}

async function main(argv: string[]): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        mode: { type: "string" },
        comparison: { type: "string" },
        ref: { type: "string" },
        impl: { type: "string" },
        out: { type: "string" },
        scope: { type: "string" },
        help: { type: "boolean" },
      },
      strict: true,
      allowPositionals: true,
    });
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n\n${HELP}`);
    return 1;
  }
  const v = parsed.values as { mode?: string; comparison?: string; ref?: string; impl?: string; out?: string; scope?: string; help?: boolean };
  const [command, ...rest] = parsed.positionals;
  if (v.help === true) {
    process.stdout.write(HELP);
    return 0;
  }
  try {
    if (command === "build" && rest.length === 0) return await build(v);
    if (command === "collect" && rest.length === 1) return await collect(rest[0]);
    process.stderr.write(HELP);
    return 1;
  } catch (err) {
    if (err instanceof JudgeInputError) {
      if (err.exitCode === 1) process.stderr.write(`${err.message}\n`);
      return emit(err.exitCode, { status: "error", command: command ?? null, message: err.message });
    }
    throw err;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
