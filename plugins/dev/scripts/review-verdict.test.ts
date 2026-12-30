import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inScratch, initGit, programTestLimit, runBun, scratchGit } from "../gate-program-test-support.ts";
import { isSingle, lastVerdict, settle, thresholdsOf, verdictFor, type Votes } from "./lib/review-verdict.ts";

const cli = join(import.meta.dir, "review-verdict.ts");
const sources = {
  plan: join(import.meta.dir, "../skills/feature-phases/phase3-planning.md"),
  code: join(import.meta.dir, "../agents/reviewer.md"),
} as const;

const votes = [
  ["STRONG 2-1-0", 2, 1, 0, 0, false, true],
  ["STRONG 3-1-0", 3, 1, 0, 0, false, true],
  ["DIVERGENT 1-1-0", 1, 1, 0, 0, false, true],
  ["REJECT 0-1-0", 0, 1, 0, 0, false, false],
  ["STRONG with one severe reviewer", 3, 0, 0, 1, false, true],
  ["CONDITIONAL internal with one HIGH", 0, 0, 1, 1, false, false],
  ["REJECT 1-2-0", 1, 2, 0, 0, false, false],
  ["STRONG with no severe reviewer", 3, 0, 0, 0, false, false],
  ["DIVERGENT abstention without HIGH", 0, 0, 1, 0, false, false],
  ["STRONG under --unanimous", 2, 1, 0, 0, true, false],
  ["STRONG with two severe reviewers", 3, 0, 0, 2, false, false],
  ["One REJECT alongside severe findings", 2, 1, 0, 2, false, true],
  ["One HIGH under --unanimous", 3, 0, 0, 1, true, false],
  ["Two REJECT votes with one severe reviewer", 1, 2, 0, 1, false, false],
] as const;

for (const phase of ["Phase A root cause", "Phase B patch"]) {
  for (const [label, approve, reject, abstain, severeFrom, unanimous, expected] of votes) {
    test(`[REQ-1508] ${phase}: ${label} gives single=${expected}`, () => {
      const tally: Votes = { approve, reject, abstain, severeFrom, unanimous };
      expect(isSingle(tally)).toBe(expected);
    });
  }
}

test("[REQ-1508] single CLI emits true for one dissent among three and false with --unanimous", () =>
  inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    for (const unanimous of [false, true]) {
      const args = ["single", "--approve", "2", "--reject", "1", "--abstain", "0", "--severe-from", "0"];
      if (unanimous) args.push("--unanimous");
      const result = runBun(cli, cwd, { args });
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ single: !unanimous });
    }
  }), programTestLimit);

test.each([
  ["no completed reviews", 0, 0, 0, 0, false],
  ["one rejection", 0, 1, 0, 1, false],
  ["one approval with a severe finding", 1, 0, 0, 1, false],
  ["one abstention with a severe finding", 0, 0, 1, 1, false],
  ["one rejection and one abstention", 0, 1, 1, 1, true],
] as const)("REQ-817-7: single CLI classifies %s", (_label, approve, reject, abstain, severeFrom, single) =>
  inScratch((cwd) => {
    const result = runBun(cli, cwd, { args: [
      "single", "--approve", String(approve), "--reject", String(reject),
      "--abstain", String(abstain), "--severe-from", String(severeFrom),
    ] });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ single });
  }), programTestLimit);

const original = "# Consolidated\n\nReviewer A: keep this text.\nCRITICAL: 1\nHIGH: 0\n\nVERDICT: FAIL";
const lines = [
  "- CRITICAL Check ownership [Reviewer A]: not real, src/a.ts:12, guard rejects it",
  "- HIGH Check input [Reviewer B]: fixed, src/b.ts:21, regression test passes",
];

test("[REQ-1509] both real threshold sources pass after the only critical finding is settled", () => {
  for (const gate of ["plan", "code"] as const) {
    const thresholds = thresholdsOf(gate, readFileSync(sources[gate], "utf8"));
    expect(verdictFor({ critical: 1, high: 0 }, thresholds)).toBe("FAIL");
    const verdict = verdictFor({ critical: 0, high: 0 }, thresholds);
    expect(verdict).toBe("PASS");
    const updated = settle(`${original}\n\n`, lines, verdict);
    expect(updated.startsWith(original.slice(0, original.lastIndexOf("VERDICT:")).trimEnd())).toBe(true);
    expect(updated).toContain("### Settled after review");
    expect(updated.indexOf(lines[0])).toBeGreaterThan(updated.indexOf("### Settled after review"));
    expect(updated.indexOf(lines[1])).toBeGreaterThan(updated.indexOf(lines[0]));
    expect(updated.trimEnd().endsWith("VERDICT: PASS")).toBe(true);
    expect(lastVerdict(`VERDICT: CONDITIONAL\n${updated}\n\n`)).toBe("PASS");
  }
});

test("[REQ-1509] a remaining HIGH is conditional for a plan and unknown thresholds throw", () => {
  const plan = thresholdsOf("plan", readFileSync(sources.plan, "utf8"));
  const word = verdictFor({ critical: 0, high: 1 }, plan);
  expect(word).toBe("CONDITIONAL");
  expect(lastVerdict(settle(original, [lines[0]], word))).toBe("CONDITIONAL");
  expect(() => verdictFor({ critical: 0, high: 0 }, "invented threshold")).toThrow("these thresholds are not known:");
  const noLastVerdict = original + "\nAdditional text\n";
  expect(lastVerdict(noLastVerdict)).toBeNull();
  expect(lastVerdict(" \n")).toBeNull();
  expect(() => settle(noLastVerdict, lines, "PASS")).toThrow("the text does not end in a VERDICT line");
});

function settlement(file: string, lineFile: string, gate: string, high = "0") {
  return ["settle", "--file", file, "--gate", gate, "--critical", "0", "--high", high, "--lines", lineFile];
}

test("[REQ-1509] settle CLI rewrites the report against the requested gate's rule", () => inScratch((root) => {
  const cwd = scratchGit(root);
  initGit(cwd);
  const file = join(cwd, "report.md");
  const lineFile = join(cwd, "findings.md");
  writeFileSync(lineFile, lines[0] + "\n");
  for (const [gate, high, verdict] of [["plan", "1", "CONDITIONAL"], ["code", "0", "PASS"]]) {
    writeFileSync(file, original + "\n");
    const result = runBun(cli, cwd, { args: settlement(file, lineFile, gate, high) });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ file, verdict });
    const written = readFileSync(file, "utf8");
    expect(written).toContain("Reviewer A: keep this text.\nCRITICAL: 1\nHIGH: 0");
    expect(written).toContain("### Settled after review");
    expect(written).toContain(lines[0]);
    expect(lastVerdict(written)).toBe(verdict);
  }
}), programTestLimit);

test("[REQ-1510] CLI rejects invalid settlement without editing the report", () => inScratch((root) => {
  const cwd = scratchGit(root);
  initGit(cwd);
  const file = join(cwd, "report.md");
  const lineFile = join(cwd, "findings.md");
  writeFileSync(lineFile, lines[0] + "\n");
  const assertRejected = (args: string[], body = original) => {
    writeFileSync(file, body);
    const result = runBun(cli, cwd, { args });
    expect(result.status, JSON.stringify(args)).toBe(1);
    expect(result.stderr).toMatch(/^review-verdict:/);
    expect(readFileSync(file, "utf8")).toBe(body);
  };
  const valid = settlement(file, lineFile, "plan");
  assertRejected(valid.slice(0, -2));
  assertRejected(settlement(file, lineFile, "other"));
  assertRejected(settlement(file, lineFile, "plan", "-1"));
  assertRejected(settlement(file, lineFile, "plan", "not-a-number"));
  assertRejected(valid, original + "\nNot a final verdict\n");
  assertRejected(["single", "--approve", "2", "--reject", "x", "--abstain", "0", "--severe-from", "0"]);
  assertRejected(settlement(file, join(cwd, "missing.md"), "plan"));
  writeFileSync(lineFile, " \n\n");
  assertRejected(valid);
  writeFileSync(lineFile, lines[0] + "\n");
  const allowed = runBun(cli, cwd, { args: valid });
  expect(allowed.status, allowed.stderr).toBe(0);
  expect(lastVerdict(readFileSync(file, "utf8"))).toBe("PASS");
}), programTestLimit);
