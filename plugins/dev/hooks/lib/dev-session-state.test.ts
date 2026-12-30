import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PHASE_ARTIFACTS, listRuns, offer, ownership, planApproval, readRun, updateMeta,
  type Caller, type Owner, type PhaseId, type Probe,
} from "./dev-session-state.ts";

const path = join(tmpdir(), "dev-feature-example");
const hour = 3_600_000;
const now = Date.UTC(2026, 0, 2);
const phases = ["phase0", "phase1", "phase2", "phase3", "phase4", "phase5", "phase6", "phase7", "phase8"] as const;
type Files = Record<string, string>;

function artifacts(phase: PhaseId, overrides: Files = {}): Files {
  const body = "# Architecture and implementation summary\n\nCompleted requirements, criteria, acceptance, risks, review analysis, concerns, evidence, tests, coverage and scenarios.\n\n## Section\n\n- component changes and recommendations\n";
  return Object.fromEntries((PHASE_ARTIFACTS[phase]?.required ?? []).map(({ file, minSize }) => {
    const content = file.endsWith(".json") ? "{}"
      : file.endsWith("/consolidated.md") ? body + "\nVERDICT: PASS\n"
      : file === "tests/test-results.md" ? body + "\nStatus: PASS\n"
      : file === "validation/result.md" ? body + "\n- **Status**: PASS\n"
      : file === "code-changes.diff" ? "+" : body;
    return [file, overrides[file] ?? content.padEnd(minSize)];
  }));
}

function probeFor(
  runs: Record<string, Files>,
  mtime = now - 1000,
  start: ReturnType<Probe["processStart"]> = "owner-start",
): Probe {
  return {
    runs: () => Object.keys(runs),
    files: (dir) => Object.entries(runs[dir] ?? {}).map(([file, body], i) => ({
      file, size: Buffer.byteLength(body), mtime: mtime - i,
    })),
    read: (file) => {
      for (const [dir, files] of Object.entries(runs)) {
        if (file.startsWith(dir + "/")) return files[file.slice(dir.length + 1)] ?? null;
      }
      return null;
    },
    now: () => now,
    processStart: () => start,
  };
}

function read(meta: Record<string, unknown>, files: Files = {}) {
  return readRun(path, probeFor({ [path]: { "session-meta.json": JSON.stringify(meta), ...files } }));
}

// REQ-1
const depthCases = [
  ["quick", [0, 4, 5], "phase4"],
  ["standard", [0, 3, 4, 5, 6, 8], "phase3"],
  ["full", [0, 1, 2, 3, 4, 5, 6, 7, 8], "phase1"],
] as const;
for (const [depth, inDepth, next] of depthCases) {
  test(`${depth} starts at phase0, then advances past phases outside its depth`, () => {
    const before = read({ depth });
    const after = read({ depth, phase0Done: true });
    expect(before.next).toBe("phase0");
    expect(before.phases[0]?.state).toBe("partial");
    expect(after.next).toBe(next);
    expect(after.phases.map(p => p.phase)).toEqual([...phases]);
    expect(after.phases[0]?.state).toBe("complete");
    for (const [i, phase] of after.phases.entries()) {
      if (!(inDepth as readonly number[]).includes(i)) expect(phase.state).toBe("not-in-depth");
      else if (i === 6) expect(phase.state).not.toBe("complete");
      else if (i !== 0) expect(phase.state).toBe("not-started");
    }
  });
}

test("REQ-804: context alone does not start planning and architecture alone does not finish Phase 0", () => {
  const files = artifacts("phase3");
  const one = read({ depth: "standard" }, { "context.json": files["context.json"]! });
  expect(one.phases[3]?.state).toBe("not-started");
  expect(one.next).toBe("phase0");
  const two = read({ depth: "standard" }, { "architecture.md": files["architecture.md"]! });
  expect(two.phases[3]?.state).toBe("partial");
  expect(two.phases[3]?.errors.join(" ")).toContain("context.json");
  expect(two.phases[0]?.state).toBe("partial");
  expect(two.next).toBe("phase0");
});

test("standard planning completes without the full-depth review", () => {
  const all = artifacts("phase3");
  const run = read({ depth: "standard", phase0Done: true }, { "architecture.md": all["architecture.md"]!, "context.json": all["context.json"]! });
  expect(run.phases[3]?.state).toBe("complete");
  expect(run.next).toBe("phase4");
  expect(read({ depth: "full" }, { "architecture.md": all["architecture.md"]!, "context.json": all["context.json"]! }).phases[3]?.state).toBe("partial");
});

test("full depth advances past research when it is complete or skipped", () => {
  const meta = { depth: "full", phase0Done: true, skippedPhases: [{ phase: "phase1", reason: "Requirements already agreed" }] };
  expect(read(meta).next).toBe("phase2");
  expect(read(meta, artifacts("phase2")).next).toBe("phase3");
  const skipped = read({ ...meta, skippedPhases: [...meta.skippedPhases, { phase: "phase2", reason: "Sources supplied" }] },
    { "research.md": "partial" });
  expect(skipped.phases[2]?.state).toBe("skipped");
  expect(skipped.phases[2]?.reason).toBe("Sources supplied");
  expect(skipped.next).toBe("phase3");
});

for (const verdict of ["PASS", "FAIL"] as const) {
  test(`full planning waits for approval of ${verdict} and reopens when the verdict changes`, () => {
    const meta = { depth: "full", skippedPhases: [{ phase: "phase1", reason: "Requirements already agreed" }] };
    const file = "reviews/plan-review/consolidated.md";
    const earlier = artifacts("phase2");
    const files = { ...earlier, ...artifacts("phase3") };
    files[file] += `\nVERDICT: ${verdict}\nNot a verdict: VERDICT: CONDITIONAL\n`;
    expect(read(meta, files).verdicts.plan).toBe(verdict);
    expect(read(meta, files).next).toBe("phase3");
    const approved = { ...meta, planAccepted: { verdict } };
    expect(read(approved, files).next).toBe("phase4");
    files[file] += `\nVERDICT: ${verdict === "PASS" ? "FAIL" : "PASS"}\n`;
    expect(read(approved, files).verdicts.planAccepted).toBe(false);
    expect(read(approved, files).next).toBe("phase3");
  });
}

for (const verdict of ["FAIL", "CONDITIONAL"] as const) {
  test(`code review ${verdict} is partial until accepted, and a later pass invalidates acceptance`, () => {
    const meta = { depth: "quick", status: "in_progress" };
    const files: Files = {
      ...artifacts("phase4"), ...artifacts("phase5"),
      "reviews/code-review/iter-2/judge.md": "review",
      "reviews/code-review/iter-9/judge.md": "review",
    };
    files["reviews/code-review/consolidated.md"] += `\nVERDICT: ${verdict}\n`;
    const pending = read(meta, files);
    expect(pending.verdicts.codePass).toBe(9);
    expect(pending.phases[5]?.state).toBe("partial");
    expect(pending.next).toBe("phase5");
    const accepted = { ...meta, accepted: { phase5: { pass: 9, verdict } } };
    const done = read(accepted, files);
    expect(done.verdicts.codeAccepted).toBe(true);
    expect(done.phases[5]?.state).toBe("complete");
    expect(done.next).toBeNull();
    expect(done.finished).toBe(true);
    const later = read(accepted, { ...files, "reviews/code-review/iter-10/judge.md": "review" });
    expect(later.verdicts.codeAccepted).toBe(false);
    expect(later.next).toBe("phase5");
  });
}

test("code review names missing, undersized and malformed artifacts", () => {
  const files = { ...artifacts("phase4"), ...artifacts("phase5") };
  const consolidated = "reviews/code-review/consolidated.md";
  const internal = "reviews/code-review/claude-internal.md";
  files[consolidated] = files[consolidated]!.replace("VERDICT: PASS", "## Verdict");
  delete files[internal];
  files["code-changes.diff"] = "x".repeat(PHASE_ARTIFACTS.phase5.required.find(a => a.file === "code-changes.diff")!.minSize - 1);
  const run = read({ depth: "quick" }, files);
  expect(run.next).toBe("phase5");
  expect(run.verdicts.code).toBeNull();
  for (const file of [consolidated, internal, "code-changes.diff"]) {
    expect(run.phases[5]?.errors.join(" ")).toContain(file);
  }
});

test("failing validation is next; passing validation advances and a complete report finishes", () => {
  const meta = { depth: "full", planAccepted: { verdict: "PASS" }, status: "in_progress",
    skippedPhases: [{ phase: "phase1", reason: "Requirements already agreed" }] };
  const files = Object.assign({}, ...phases.slice(2, 8).map(p => artifacts(p))) as Files;
  const result = "validation/result.md";
  const pass = files[result]!;
  files[result] = pass.replace("- **Status**: PASS", "- Status: FAIL");
  expect(read(meta, files).verdicts.validation).toBe("FAIL");
  expect(read(meta, files).next).toBe("phase7");
  files[result] = pass;
  expect(read(meta, files).next).toBe("phase8");
  expect(read(meta, { ...files, ...artifacts("phase8") }).finished).toBe(true);
  expect(read(meta, artifacts("phase8")).finished).toBe(true);
  expect(read({ status: "released" }).finished).toBe(true);
});

// REQ-2
test("reads metadata types and sorts by creation rather than newest change", () => {
  const other = path + "-other";
  const probe = probeFor({
    [path]: {
      "session-meta.json": JSON.stringify({ depth: "constructor", automation: false, createdAt: new Date(now - hour).toISOString() }),
      "nested/a": "data",
    },
    [other]: { "nested/a": "data", "nested/b": "data" },
  });
  const [first, second] = listRuns(probe);
  expect(first?.path).toBe(other);
  expect(first?.createdAt).toBe(now - 1001);
  expect(first?.lastChange).toBe(now - 1000);
  expect(first?.meta).toBe("missing");
  expect(second?.id).toBe("dev-feature-example");
  expect(second?.meta).toBe("ok");
  expect(second?.depth).toBeNull();
  expect(second?.automation).toBeNull();
  expect(second?.phases[2]?.state).not.toBe("not-in-depth");
});

test.each(["{broken", "[]", "null", "42"])("marks non-object metadata %s as malformed", (body) => {
  expect(readRun(path, probeFor({ [path]: { "session-meta.json": body } })).meta).toBe("malformed");
});

test("metadata updates preserve unrelated keys and refuse malformed bytes", () => {
  const dir = mkdtempSync(join(tmpdir(), "run-meta-"));
  const file = join(dir, "session-meta.json");
  try {
    writeFileSync(file, '{"phase0Done":false,"unrelated":{"flag":true}}');
    updateMeta(dir, meta => { meta.phase0Done = true; });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ phase0Done: true, unrelated: { flag: true } });
    writeFileSync(file, "{broken\n");
    expect(() => updateMeta(dir, meta => { meta.phase0Done = true; })).toThrow();
    expect(readFileSync(file, "utf8")).toBe("{broken\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// REQ-3
const caller: Caller = { sessionId: "caller", pid: 123, startedAt: "owner-start", claudishChild: false };
const owner: Owner = { sessionId: "previous", pid: 123, startedAt: "owner-start" };
const ownershipCases: [string, Owner | null, Partial<Caller>, ReturnType<Probe["processStart"]>, string, boolean][] = [
  ["same PID and start after a clear", owner, {}, "owner-start", "mine", true],
  ["unreadable caller start", owner, { startedAt: null }, null, "unverified", true],
  ["same session even with unreadable starts", owner, { sessionId: "previous", startedAt: null }, null, "mine", true],
  ["reused PID", owner, { startedAt: "new-start" }, "new-start", "dead", true],
  ["another live PID", { ...owner, pid: 456 }, {}, "owner-start", "other-live", false],
  ["another unverifiable PID", { ...owner, pid: 456 }, {}, null, "unverified", false],
  ["dead owner", owner, { pid: 456 }, "gone", "dead", true],
  ["no owner", null, {}, null, "none", true],
  ["unowned run in a child", null, { claudishChild: true }, null, "none", false],
  ["child's own run", owner, { claudishChild: true }, "owner-start", "mine", true],
];
for (const [label, recorded, overrides, start, expected, offered] of ownershipCases) {
  test(`classifies ownership and offer for ${label}`, () => {
    const probe = probeFor({ [path]: { "session-meta.json": JSON.stringify({ owner: recorded }) } }, now - hour, start);
    const run = readRun(path, probe);
    expect(ownership(run, { ...caller, ...overrides }, probe)).toBe(expected);
    expect(offer(run, { ...caller, ...overrides }, probe)).toBe(offered);
  });
}

// REQ-801
test.each([
  { recordedStart: "owner-start" },
  { recordedStart: null },
])("REQ-801: a foreign pid whose start is late is still live (recorded start: $recordedStart)", ({ recordedStart }) => {
  const previous = { ...owner, pid: 456, startedAt: recordedStart };
  const probe = probeFor({ [path]: { "session-meta.json": JSON.stringify({ owner: previous }) } }, now - hour, "late");
  const run = readRun(path, probe);
  expect(ownership(run, caller, probe)).toBe("other-live");
  expect(offer(run, caller, probe)).toBe(false);
});

test("REQ-801: an unresolved late start on the caller's own pid is unverified and offered", () => {
  const probe = probeFor({ [path]: { "session-meta.json": JSON.stringify({ owner }) } }, now - hour, "late");
  const run = readRun(path, probe);
  const afterClear = { ...caller, startedAt: null, startLate: true };
  expect(ownership(run, afterClear, probe)).toBe("unverified");
  expect(offer(run, afterClear, probe)).toBe(true);
});

test("REQ-801: a matching observed start proves same-pid ownership even when the caller start is null", () => {
  const probe = probeFor({ [path]: { "session-meta.json": JSON.stringify({ owner }) } }, now - 7 * hour, "owner-start");
  const run = readRun(path, probe);
  const afterClear = { ...caller, startedAt: null };
  expect(ownership(run, afterClear, probe)).toBe("mine");
  expect(offer(run, afterClear, probe)).toBe(true);
});

test("REQ-804: finishing Phase 3 still does not substitute for finishing Phase 0", () => {
  const files = artifacts("phase3");
  const before = read({ depth: "standard" }, { "architecture.md": files["architecture.md"]!, "context.json": files["context.json"]! });
  expect(before.phases[3]?.state).toBe("complete");
  expect(before.phases[0]?.state).toBe("partial");
  expect(before.next).toBe("phase0");
});

test("offers unowned runs only before six hours and never offers finished or invalid runs", () => {
  for (const [body, age, expected] of [
    ["{}", 6 * hour - 1, true], ["{}", 6 * hour, false], ["{}", 7 * hour, false],
    [JSON.stringify({ owner }), 7 * hour, true],
    [JSON.stringify({ owner, status: "released" }), 0, false], ["{", 0, false], [null, 0, false],
  ] as const) {
    const probe = probeFor({ [path]: body === null ? { "notes.md": "notes" } : { "session-meta.json": body } }, now - age);
    expect(offer(readRun(path, probe), caller, probe)).toBe(expected);
  }
});

test("two missing PIDs do not match as the same process", () => {
  const probe = probeFor({ [path]: { "session-meta.json": JSON.stringify({ owner: { ...owner, pid: null } }) } });
  expect(ownership(readRun(path, probe), { ...caller, pid: null }, probe)).toBe("unverified");
});

const approval = (state: string) => JSON.stringify({ schema: 1, state, at: 42 });

for (const depth of ["standard", "full"]) {
  test(`[REQ-1506] ${depth} keeps Phase 3 open for unfinished planning or pending approval`, () => {
    for (const [body, error] of [
      [approval("planning"), "plan not finished"],
      [approval("pending"), "plan approval pending"],
      ["{damaged", "plan not finished"],
      [approval("approved"), null],
      [undefined, null],
    ] as const) {
      const files: Files = {
        ...(depth === "full" ? { ...artifacts("phase1"), ...artifacts("phase2") } : {}),
        ...artifacts("phase3"),
        ...(body === undefined ? {} : { "plan-approval.json": body }),
      };
      const result = read({
        depth, status: "in_progress", phase0Done: true, accepted: { phase1: true }, planAccepted: { verdict: "PASS" },
      }, files);
      if (depth === "full") expect(result.phases[1]?.state).toBe("complete");
      const planning = result.phases[3];
      expect(planning?.state, body ?? "no approval file").toBe(error ? "partial" : "complete");
      if (error) expect(planning?.errors).toContain(error);
      for (const other of ["plan not finished", "plan approval pending"]) {
        if (other !== error) expect(planning?.errors).not.toContain(other);
      }
      expect(result.next).toBe(error ? "phase3" : "phase4");
    }
  });
}

test("REQ-819-4: Quick keeps a pending sitting open without adding Phase 8", () => {
  const meta = { depth: "quick", phase0Done: true, status: "in_progress", securitySitting: "pending" };
  const implemented = artifacts("phase4");
  const reviewed = { ...implemented, ...artifacts("phase5") };

  const before = read(meta, implemented);
  expect(before.next).toBe("phase5");
  expect(before.finished).toBe(false);

  const partial = { ...reviewed };
  delete partial["reviews/code-review/claude-internal.md"];
  const during = read(meta, partial);
  expect(during.phases[5]?.state).toBe("partial");
  expect(during.next).toBe("phase5");
  expect(during.finished).toBe(false);

  const after = read(meta, reviewed);
  expect(after.phases[5]?.state).toBe("complete");
  expect(after.phases[8]?.state).toBe("not-in-depth");
  expect(after.next).toBeNull();
  expect(after.finished).toBe(false);
  expect(after.sittingPending).toBe(true);
  expect(read({ ...meta, securitySitting: "approved" }, reviewed).finished).toBe(true);
});

test.each(["standard", "full"] as const)(
  "REQ-819-4: %s keeps Phase 8 open for a pending sitting even with a complete report",
  (depth) => {
    const meta = {
      depth, phase0Done: true, status: "in_progress",
      accepted: { phase1: true }, planAccepted: { verdict: "PASS" },
    };
    const files = Object.assign({}, ...phases.slice(1).map(phase => artifacts(phase)));
    const approved = read({ ...meta, securitySitting: "approved" }, files);
    expect(approved.phases[8]?.state).toBe("complete");
    expect(approved.finished).toBe(true);

    const pending = read({ ...meta, securitySitting: "pending" }, files);
    expect(pending.phases[8]?.state).toBe("partial");
    expect(pending.next).toBe("phase8");
    expect(pending.finished).toBe(false);
    expect(pending.sittingPending).toBe(true);
  },
);

const validationFinding = "HIGH Missing validation";
const timeoutFinding = "HIGH Missing timeout";
const openFinding = (finding: string) => `single finding open: code-review — ${finding}`;
const closeFinding = (text: string) => `single finding: code-review — ${text}`;
const openCodeFinding = openFinding(validationFinding);
const closeCodeFinding = closeFinding(validationFinding);
const openPlanFinding = "single finding open: plan-review — HIGH Missing rollback";

test.each([
  ["one open finding", [openCodeFinding], true],
  ["the finding is closed", [openCodeFinding, closeCodeFinding], false],
  ["one of two findings is still open", [openCodeFinding, "single finding open: code-review — HIGH Missing timeout", closeCodeFinding], true],
  ["a closing line for another gate", [openCodeFinding, "single finding: plan-review — HIGH Missing validation"], true],
  ["only another gate has an open finding", [openPlanFinding], false],
  ["a marker inside an ordinary line", ["Example: " + openCodeFinding], false],
] as const)("REQ-817-1: Quick PASS with %s counts only unmatched code-review lines", (_label, lines, open) => {
  const run = read({ depth: "quick", phase0Done: true, status: "in_progress" }, {
    ...artifacts("phase4"), ...artifacts("phase5"), "gates.log": lines.join("\n") + "\n",
  });
  expect(run.verdicts.code).toBe("PASS");
  expect(run.phases[5]?.state).toBe(open ? "partial" : "complete");
  expect(run.next).toBe(open ? "phase5" : null);
  expect(run.finished).toBe(!open);
  if (open) expect(run.phases[5]?.errors).toContain("a single finding is still open");
  else expect(run.phases[5]?.errors).not.toContain("a single finding is still open");
});

type FindingCase = readonly [name: string, log: readonly string[], stillOpen: boolean];
const codeFindingCases: FindingCase[] = [
  ["ignores the same close twice while a different finding is open",
    [openCodeFinding, openFinding(timeoutFinding), closeCodeFinding, closeCodeFinding], true],
  ["ignores a different close that names only an already closed finding",
    [openCodeFinding, openFinding(timeoutFinding), closeCodeFinding, closeFinding(`Reviewer: ${validationFinding}; fixed`)], true],
  ["lets the same close close a finding that was reopened",
    [openCodeFinding, closeCodeFinding, openCodeFinding, closeCodeFinding], false],
  ["closes a finding even when the closing line rewords it",
    [openCodeFinding, closeFinding("Inputs are now checked before saving; fixed")], false],
  ["does not let a repeated reworded close settle the next finding",
    [openCodeFinding, openFinding(timeoutFinding), closeFinding("Inputs are now checked before saving; fixed"),
      closeFinding("Inputs are now checked before saving; fixed")], true],
  ["closes the oldest finding when the wording matches neither; the timeout remains closable",
    [openCodeFinding, openFinding(timeoutFinding), closeFinding("Inputs are now checked before saving; fixed"),
      closeFinding(timeoutFinding)], false],
  ["closes two findings when each has its own closing line",
    [openCodeFinding, openFinding(timeoutFinding), closeCodeFinding, closeFinding(timeoutFinding)], false],
  ["closes the longest matching finding even when the shorter match was opened first",
    [openCodeFinding, openFinding(`${validationFinding} on import`),
      closeFinding(`Reviewer: ${validationFinding} on import; fixed`), closeCodeFinding], false],
  ["closes only one finding when the closing line matches two open findings",
    [openCodeFinding, openFinding(`${validationFinding} on import`),
      closeFinding(`Reviewer: ${validationFinding} on import; fixed`)], true],
  ["closes the shorter open finding even when the same line already closed the longer one",
    [openFinding(`${validationFinding} on import`), closeFinding(`${validationFinding} on import`),
      openCodeFinding, closeFinding(`${validationFinding} on import`)], false],
  ["closes that shorter finding even when it was opened before the longer one",
    [openCodeFinding, openFinding(`${validationFinding} on import`), closeFinding(`${validationFinding} on import`),
      closeFinding(`${validationFinding} on import`)], false],
];

test.each(codeFindingCases)("code-review %s", (_name, log, stillOpen) => {
  const run = read({ depth: "quick", phase0Done: true, status: "in_progress" }, {
    ...artifacts("phase4"), ...artifacts("phase5"), "gates.log": log.join("\n") + "\n",
  });
  expect(run.verdicts.code).toBe("PASS");
  expect(run.phases[5]?.state).toBe(stillOpen ? "partial" : "complete");
  expect(run.next).toBe(stillOpen ? "phase5" : null);
  expect(run.finished).toBe(!stillOpen);
});

test("closing one gate leaves the same finding open in the other gate", () => {
  const meta = {
    depth: "full", phase0Done: true, status: "in_progress", planAccepted: { verdict: "PASS" },
    skippedPhases: ["phase1", "phase2"].map(phase => ({ phase, reason: "Already addressed" })),
  };
  const files = { ...artifacts("phase3"), ...artifacts("phase4"), ...artifacts("phase5") };
  const openInPlan = openCodeFinding.replace("code-review", "plan-review");
  const closeInPlan = closeCodeFinding.replace("code-review", "plan-review");
  const withLog = (...lines: string[]) => read(meta, { ...files, "gates.log": lines.join("\n") + "\n" });
  const open = withLog(openInPlan, openCodeFinding);
  expect(open.phases[3]?.state).toBe("partial");
  expect(open.phases[5]?.state).toBe("partial");

  const codeClosed = withLog(openInPlan, openCodeFinding, closeCodeFinding);
  expect(codeClosed.phases[3]?.state).toBe("partial");
  expect(codeClosed.phases[5]?.state).toBe("complete");
  expect(codeClosed.next).toBe("phase3");

  const planClosed = withLog(openInPlan, openCodeFinding, closeInPlan);
  expect(planClosed.phases[3]?.state).toBe("complete");
  expect(planClosed.phases[5]?.state).toBe("partial");
  expect(planClosed.next).toBe("phase5");
});

test.each(["standard", "full"] as const)(
  "REQ-817-1: an open code-review finding keeps a %s run unfinished even with a completed report",
  (depth) => {
    const meta = {
      depth, phase0Done: true, status: "completed", planAccepted: { verdict: "PASS" },
      skippedPhases: ["phase1", "phase2"].map(phase => ({ phase, reason: "Already addressed" })),
    };
    const files = Object.assign({}, ...phases.slice(3).map(phase => artifacts(phase)));
    const accepted = read(meta, files);
    expect(accepted.phases[5]?.state).toBe("complete");
    expect(accepted.finished).toBe(true);
    const open = read(meta, { ...files, "gates.log": openCodeFinding + "\n" });
    expect(open.verdicts.code).toBe("PASS");
    expect(open.phases[5]?.state).toBe("partial");
    expect(open.phases[5]?.errors).toContain("a single finding is still open");
    expect(open.finished).toBe(false);
  },
);

test("REQ-817-1: a Full plan-review finding holds Phase 3 even after approval of PASS", () => {
  const meta = {
    depth: "full", phase0Done: true, status: "in_progress", planAccepted: { verdict: "PASS" },
    skippedPhases: ["phase1", "phase2"].map(phase => ({ phase, reason: "Already addressed" })),
  };
  const planned = artifacts("phase3");
  expect(read(meta, planned).next).toBe("phase4");

  const open = read(meta, { ...planned, "gates.log": openPlanFinding + "\n" });
  expect(open.verdicts.plan).toBe("PASS");
  expect(open.phases[3]?.state).toBe("partial");
  expect(open.phases[3]?.errors).toContain("a single finding is still open");
  expect(open.next).toBe("phase3");
  expect(open.finished).toBe(false);

  const closed = read(meta, {
    ...planned, "gates.log": openPlanFinding + "\nsingle finding: plan-review — HIGH Missing rollback\n",
  });
  expect(closed.phases[3]?.state).toBe("complete");
  expect(closed.next).toBe("phase4");
});

test("[REQ-1543] manager approval accepts the Full plan review without a separate acceptance", () => {
  const meta = {
    depth: "full", phase0Done: true,
    skippedPhases: ["phase1", "phase2"].map(phase => ({ phase, reason: "Already addressed" })),
  };
  const files = artifacts("phase3");
  files["reviews/plan-review/consolidated.md"] += "\nVERDICT: CONDITIONAL\n";
  const pending = read(meta, { ...files, "plan-approval.json": approval("pending") });
  expect(pending.verdicts.plan).toBe("CONDITIONAL");
  expect(pending.verdicts.planAccepted).toBe(false);
  expect(pending.next).toBe("phase3");

  const approved = read(meta, { ...files, "plan-approval.json": approval("approved") });
  expect(approved.verdicts.planAccepted).toBe(true);
  expect(approved.phases[3]?.state).toBe("complete");
  expect(approved.next).toBe("phase4");
});

test.each([
  ["planning", approval("planning")],
  ["malformed JSON", "{broken"],
  ["another schema", JSON.stringify({ schema: 2, state: "pending", at: 42 })],
  ["an unknown state", JSON.stringify({ schema: 1, state: "paused", at: 42 })],
])("[REQ-1516] %s is unfinished planning", (_label, body) => {
  expect(planApproval(body)).toBe("planning");
  expect(planApproval(approval("pending"))).toBe("pending");
  expect(planApproval(approval("approved"))).toBe("approved");
});
