#!/usr/bin/env bun
/**
 * The two answers a gate needs about a finding that only one reviewer raised.
 *
 *   single --approve N --reject N --abstain N --severe-from N [--unanimous]
 *       prints {"single":true|false}; always false with fewer than two complete reviews
 *   settle --file F --gate plan|code --critical N --high N --lines L
 *       adds the lines of the file L to F under "### Settled after review", replaces F's
 *       last VERDICT line, and prints {"verdict":"PASS|CONDITIONAL|FAIL","file":F}.
 *       The counts are those without the settled findings. The thresholds come from the
 *       file that states them, so there is no second copy here.
 *
 * Exit 0, or 1 with a message on stderr and nothing written.
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Gate, isSingle, settle, thresholdsOf, verdictFor } from "./lib/review-verdict.ts";

const RULE_FILES: Record<Gate, string> = {
  plan: "skills/feature-phases/phase3-planning.md",
  code: "agents/reviewer.md",
};

function count(name: string, value: string | undefined): number {
  if (value === undefined || !/^\d+$/.test(value)) throw new Error(`--${name} needs a whole number`);
  return Number(value);
}

function text(name: string, value: string | undefined): string {
  if (!value) throw new Error(`--${name} is missing`);
  return value;
}

function runSingle(args: string[]): Record<string, unknown> {
  const { values } = parseArgs({
    args,
    options: {
      approve: { type: "string" },
      reject: { type: "string" },
      abstain: { type: "string" },
      "severe-from": { type: "string" },
      unanimous: { type: "boolean", default: false },
    },
  });
  const single = isSingle({
    approve: count("approve", values.approve),
    reject: count("reject", values.reject),
    abstain: count("abstain", values.abstain),
    severeFrom: count("severe-from", values["severe-from"]),
    unanimous: values.unanimous,
  });
  return { single };
}

function runSettle(args: string[]): Record<string, unknown> {
  const { values } = parseArgs({
    args,
    options: {
      file: { type: "string" },
      gate: { type: "string" },
      critical: { type: "string" },
      high: { type: "string" },
      lines: { type: "string" },
    },
  });
  const file = text("file", values.file);
  const gate = values.gate;
  if (gate !== "plan" && gate !== "code") throw new Error("--gate is plan or code");
  const counts = { critical: count("critical", values.critical), high: count("high", values.high) };
  const linesFile = text("lines", values.lines);
  const lines = readFileSync(linesFile, "utf8").split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) throw new Error(`${linesFile} holds no line`);

  const rule = thresholdsOf(gate, readFileSync(join(import.meta.dir, "..", RULE_FILES[gate]), "utf8"));
  const verdict = verdictFor(counts, rule);
  const settled = settle(readFileSync(file, "utf8"), lines, verdict);

  const temp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, settled);
    renameSync(temp, file);
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
  return { verdict, file };
}

const [verb, ...args] = process.argv.slice(2);
try {
  if (verb !== "single" && verb !== "settle") throw new Error("the first argument is single or settle");
  console.log(JSON.stringify(verb === "single" ? runSingle(args) : runSettle(args)));
} catch (err) {
  console.error(`review-verdict: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
