import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveProbe, PHASE_ARTIFACTS } from "./lib/dev-session-state.ts";

const HOOK = join(import.meta.dir, "phase-completion-validator.ts");
const consolidated = "reviews/code-review/consolidated.md";
const owner = { sessionId: "stop-session", pid: process.pid, startedAt: null };
const notes = "# Review analysis\n\n- Evidence, issues, concerns and recommendations\n\nVERDICT: PASS\n";

// REQ-6
function setup() {
  const cwd = mkdtempSync(join(tmpdir(), "dev-stop-"));
  const dir = join(cwd, "ai-docs/sessions/dev-feature-stop-20260101-000000-abcd");
  mkdirSync(join(dir, "reviews/code-review"), { recursive: true });
  const put = (file: string, body: string) => writeFileSync(join(dir, file), body);
  const meta = (more: Record<string, unknown> = {}) => put("session-meta.json", JSON.stringify({
    depth: "quick", phase0Done: true, ...more,
  }));
  function stop(overrides: Record<string, unknown> = {}, child = false, raw?: string) {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: cwd, CLAUDE_PID: String(process.pid), CLAUDE_CODE_SESSION_ID: owner.sessionId };
    delete env.CLAUDISH_PANE_CHILD;
    delete env.CLAUDE_SESSION_PATH;
    if (child) env.CLAUDISH_PANE_CHILD = "1";
    const r = spawnSync(process.execPath, ["--no-env-file", HOOK, "--stop"], {
      cwd, env, encoding: "utf8", timeout: 5000,
      input: raw ?? JSON.stringify({ cwd, hook_event_name: "Stop", session_id: owner.sessionId, stop_hook_active: false, ...overrides }),
    });
    expect(r.status).toBe(0);
    return r.stdout;
  }
  const seedReview = () => {
    const { minSize } = PHASE_ARTIFACTS.phase5.required.find(a => a.file === consolidated)!;
    put(consolidated, notes.padEnd(minSize));
  };
  const remove = (file: string) => rmSync(join(dir, file));
  return { cwd, put, remove, meta, stop, seedReview, close: () => rmSync(cwd, { recursive: true, force: true }) };
}

test("Stop names every missing review artifact without blocking, once per session", () => {
  const t = setup();
  try {
    t.meta({ owner });
    t.seedReview();
    expect(t.stop({ stop_hook_active: true })).toBe("");
    expect(t.stop({ agent_type: "dev:developer" })).toBe("");
    const first = t.stop();
    expect(first).toContain("reviews/code-review/claude-internal.md");
    expect(first).toContain("code-changes.diff");
    expect(first).not.toMatch(/"decision"\s*:\s*"block"/);
    expect(t.stop()).toBe("");
  } finally { t.close(); }
});

test("Stop stays silent with malformed input and absent, unowned or finished runs", () => {
  const t = setup();
  try {
    for (const input of ["", "{bad"]) expect(t.stop({}, false, input)).toBe("");
    t.seedReview();
    expect(t.stop()).toBe("");
    t.put("session-meta.json", "{bad");
    expect(t.stop()).toBe("");
    t.meta();
    expect(t.stop()).toBe("");
    expect(t.stop({}, true)).toBe("");
    t.meta({ owner, status: "released" });
    expect(t.stop()).toBe("");
  } finally { t.close(); }
});

test("Stop ignores a foreign live owner but advises a child that owns its own run", async () => {
  const t = setup();
  const peer = Bun.spawn([process.execPath, "--no-env-file", "-e", "await Bun.stdin.text()"], { cwd: t.cwd, stdin: "pipe" });
  try {
    const startedAt = liveProbe(t.cwd).processStart(peer.pid);
    expect(startedAt).toEqual(expect.any(String));
    expect(startedAt).not.toBe("gone");
    t.meta({ owner: { sessionId: "foreign", pid: peer.pid, startedAt } });
    t.seedReview();
    expect(t.stop()).toBe("");
    expect(t.stop({}, true)).toBe("");
    t.meta({ owner });
    expect(t.stop({}, true)).toContain("code-changes.diff");
  } finally {
    peer.kill("SIGKILL");
    await peer.exited;
    t.close();
  }
});

test("Stop does not report completed or explicitly skipped phases", () => {
  const t = setup();
  try {
    t.meta({ owner, skippedPhases: [{ phase: "phase5", reason: "Review already recorded" }] });
    const { minSize } = PHASE_ARTIFACTS.phase4.required.find(a => a.file === "implementation-log.md")!;
    t.put("implementation-log.md", "x".repeat(minSize));
    t.seedReview();
    expect(t.stop()).toBe("");
  } finally { t.close(); }
});

test("[REQ-1544] Stop suppresses the warning for a phase with an open question", () => {
  const t = setup();
  try {
    t.meta({ owner });
    t.seedReview();
    t.put("waiting.json", JSON.stringify({
      step: "phase5-review.md, Step 5.4",
      question: "Which parser must handle imported rows?",
      options: ["Keep the current parser", "Use the streaming parser"],
      to: "data-migration-manager",
    }));
    expect(t.stop()).toBe("");

    t.remove("waiting.json");
    expect(t.stop()).toContain("code-changes.diff");
  } finally { t.close(); }
});

function seedCompletedReview(t: ReturnType<typeof setup>) {
  t.seedReview();
  for (const phase of ["phase4", "phase5"] as const) {
    for (const { file, minSize } of PHASE_ARTIFACTS[phase].required) {
      if (file !== consolidated) t.put(file, "# Review evidence\n\n- Changes tested\n".padEnd(minSize));
    }
  }
}

test("REQ-819-4: Stop names the pending security sitting instead of Phase 8 at Quick depth", () => {
  const t = setup();
  try {
    t.meta({ owner, securitySitting: "pending" });
    seedCompletedReview(t);

    const output = t.stop();
    expect(output).toMatch(/\bsecurity[\s_-]+sitting\b/i);
    expect(output).not.toMatch(/\bphase[\s_-]*8\b/i);
    expect(output).not.toMatch(/\bskip\b/i);
    expect(output).not.toMatch(/"decision"\s*:\s*"block"/);
  } finally { t.close(); }
});

test.each(["single finding", "waiting question"] as const)(
  "REQ-817-3: Stop does not suggest skip for a %s",
  (blockedBy) => {
    const t = setup();
    try {
      t.meta({ owner });
      seedCompletedReview(t);
      if (blockedBy === "single finding") {
        t.put("gates.log", "single finding open: code-review — HIGH Validate the input\n");
      } else if (blockedBy === "waiting question") {
        t.put("waiting.json", JSON.stringify({
          step: "phase5-review.md, Step 5.4", question: "Which format must the parser accept?",
          options: ["CSV", "TSV"], to: "data-migration-manager",
        }));
      }
      const output = t.stop();
      expect(output).not.toMatch(/\bskip\b/i);
      expect(output).not.toMatch(/"decision"\s*:\s*"block"/);
      if (blockedBy === "single finding") expect(output).toContain("a single finding is still open");
    } finally { t.close(); }
  },
);

// The state of the plan of a child session, kept in plan-approval.json.
const architecture = PHASE_ARTIFACTS.phase3.required.find(a => a.file === "architecture.md")!;

test("[REQ-1507] pending approval suppresses only the Phase 3 Stop warning", () => {
  const warnings = ["absent", "pending", "approved"].map(state => {
    const t = setup();
    try {
      t.meta({ owner, depth: "standard" });
      t.put("architecture.md", "# Architecture\n\n- risk\n".padEnd(architecture.minSize));
      t.seedReview();
      if (state !== "absent") t.put("plan-approval.json", JSON.stringify({ schema: 1, state, at: 42 }));
      return t.stop();
    } finally { t.close(); }
  });
  const [absent, pending, approved] = warnings as [string, string, string];
  expect(absent).toContain("context.json");
  expect(pending).toContain("code-changes.diff");
  expect(pending).not.toContain("context.json");
  expect(pending).not.toContain(PHASE_ARTIFACTS.phase3.name);
  expect(approved).toContain("context.json");
  expect(approved).toContain("code-changes.diff");
});

test.each([
  ["planning", JSON.stringify({ schema: 1, state: "planning", at: 42 })],
  ["malformed JSON", "{broken"],
  ["another schema", JSON.stringify({ schema: 2, state: "pending", at: 42 })],
  ["an unknown state", JSON.stringify({ schema: 1, state: "paused", at: 42 })],
])("[REQ-1516] %s is unfinished planning and does not silence Stop", (_label, body) => {
  const t = setup();
  try {
    t.meta({ owner, depth: "standard" });
    t.put("plan-approval.json", JSON.stringify({ schema: 1, state: "pending", at: 42 }));
    expect(t.stop()).toBe("");
    t.put("plan-approval.json", body);
    expect(t.stop()).toContain("architecture.md");
  } finally { t.close(); }
});


test("REQ-807: Stop is silent for a Full run outside Git when every started phase has its files", () => {
  const t = setup();
  try {
    const env = {
      PATH: process.env.PATH, HOME: t.cwd, GIT_CONFIG_NOSYSTEM: "1",
      GIT_CEILING_DIRECTORIES: join(t.cwd, ".."), CLAUDE_PID: String(process.pid),
      CLAUDE_CODE_SESSION_ID: owner.sessionId,
    };
    const git = spawnSync("git", ["rev-parse", "--git-dir"], { cwd: t.cwd, env, encoding: "utf8", timeout: 15_000 });
    expect(git.error).toBeUndefined();
    expect(git.status).toBe(128);
    expect(git.stderr).toMatch(/not a git repository/i);

    t.meta({ owner, depth: "full", repoPath: t.cwd, baselineCommit: null, status: "in_progress",
      accepted: { phase1: true }, planAccepted: { verdict: "PASS" },
    });
    for (const phase of ["phase1", "phase2", "phase3", "phase4", "phase5"] as const) {
      for (const { file, minSize } of PHASE_ARTIFACTS[phase].required) {
        const dir = join(t.cwd, "ai-docs/sessions/dev-feature-stop-20260101-000000-abcd", file, "..");
        mkdirSync(dir, { recursive: true });
        const body = file.endsWith(".json") ? "{}" : file === "code-changes.diff"
          ? "Review without a diff: file list\n11234 120 application.ts\n" : notes;
        t.put(file, body.padEnd(minSize));
      }
    }

    const stop = () => {
      const result = spawnSync(process.execPath, ["--no-env-file", HOOK, "--stop"], {
        cwd: t.cwd, env, encoding: "utf8", timeout: 20_000,
        input: JSON.stringify({ cwd: t.cwd, hook_event_name: "Stop", session_id: owner.sessionId, stop_hook_active: false }),
      });
      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      return result.stdout;
    };
    expect(stop()).toBe("");

    t.remove("reviews/code-review/claude-internal.md");
    expect(stop()).toContain("reviews/code-review/claude-internal.md");
  } finally { t.close(); }
}, 60_000);

// REQ-11
test("the Stop documentation does not claim incomplete phases prevent a turn from ending", () => {
  const root = join(import.meta.dir, "..");
  const files = new Bun.Glob("{README.md,skills/**/phase*.md}");
  const claim = /\bStop hook\s+(?:automatically\s+)?(?:blocks?|refuses?|prevents?)\b/i;
  const documents = ["knowledge/enforcement.md", ...files.scanSync({ cwd: root })];
  for (const file of documents) {
    for (const line of readFileSync(join(root, file), "utf8").split("\n")) {
      if (/\b(?:does not|never|no longer|used to|previously)\b/i.test(line)) continue;
      expect(line, file).not.toMatch(claim);
    }
  }
});
