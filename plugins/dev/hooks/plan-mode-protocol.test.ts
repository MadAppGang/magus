import { describe, expect, test } from "bun:test";
import { bindRole, inScratch, initGit, programTestLimit, runBun, scratchGit, sessionId } from "../gate-program-test-support.ts";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOOK = join(import.meta.dir, "plan-mode-protocol.ts");

// The hook is the channel measured to reach the model (DPM-1), so its text is the
// contract: these pin what a fresh run and a resumed run are told, and that the two
// never overlap.

function run(prompt: string, cwd: string, id?: string, state?: string) {
  initGit(cwd);
  return runBun(HOOK, cwd, {
    input: JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt, cwd, session_id: id }),
    state,
  });
}

function context(stdout: string): string {
  return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
    .hookSpecificOutput.additionalContext;
}

test("[REQ-1500] peer messages, task notices and prose cannot trigger the typed-command hook", () => inScratch((root) => {
  const cwd = scratchGit(root);
  for (const prompt of [
    "<peer-message>\n/dev:dev add it\n</peer-message>",
    "<task-notification>\n<summary>Run /dev:dev</summary>\n</task-notification>",
    "Please explain /dev:dev add it",
  ]) {
    const result = run(prompt, cwd);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout, prompt).toBe("");
    expect(existsSync(join(cwd, ".claude/.coaching/dev-run.json"))).toBe(false);
  }
  const typed = run("  /dev:dev add it", cwd);
  expect(typed.status, typed.stderr).toBe(0);
  expect(context(typed.stdout)).toContain("<dev-plan-mode-protocol>");
  expect(existsSync(join(cwd, ".claude/.coaching/dev-run.json"))).toBe(true);
}), programTestLimit);

test.each(["/dev:dev add it", "/dev:dev --resume a-run"])(
  "[REQ-1501] routes a bound child away from plan mode for %s without changing manager or nested sessions",
  (prompt) => inScratch((root) => {
    const cwd = scratchGit(root);
    const marker = join(cwd, ".claude/.coaching/dev-run.json");
    const state = join(root, "state");
    bindRole(state, "child");
    const child = run(prompt, cwd, sessionId, state);
    const resume = prompt.startsWith("/dev:dev --resume");
    expect(child.status, child.stderr).toBe(0);
    const childText = context(child.stdout);
    expect(childText).toContain(resume ? "<dev-resume-invocation>" : "<dev-child-protocol>");
    expect(childText).not.toContain("<dev-plan-mode-protocol>");
    expect(childText).not.toMatch(/EnterPlanMode|ExitPlanMode/);
    expect(childText).toContain(join(import.meta.dir, "../skills/core/team-gate/child-route.md"));
    expect(existsSync(marker)).toBe(false);

    const nested = run(prompt, cwd, "nested-session-1234", state);
    expect(nested.status, nested.stderr).toBe(0);
    const ordinaryText = context(nested.stdout);
    expect(ordinaryText).toContain(resume ? "<dev-resume-invocation>" : "<dev-plan-mode-protocol>");
    expect(ordinaryText).not.toContain("<dev-child-protocol>");
    expect(existsSync(marker)).toBe(true);

    rmSync(marker);
    bindRole(state, "manager");
    const manager = run(prompt, cwd, sessionId, state);
    expect(manager.status, manager.stderr).toBe(0);
    const managerText = context(manager.stdout);
    expect(managerText).toContain(resume ? "<dev-resume-invocation>" : "<dev-plan-mode-protocol>");
    expect(managerText).not.toContain("<dev-child-protocol>");
    if (!resume) expect(managerText).toContain("EnterPlanMode");
    expect(existsSync(marker)).toBe(true);
  }),
  programTestLimit,
);

describe("plan-mode-protocol", () => {
  test("a fresh /dev:dev gets the plan-mode protocol, the footer template, and a marker", () => {
    const cwd = mkdtempSync(join(tmpdir(), "dev-pmp-"));
    try {
      const r = run("/dev:dev add rate limiting", cwd);
      expect(r.status).toBe(0);
      const text = context(r.stdout);
      expect(text).toContain("<dev-plan-mode-protocol>");
      expect(text).toContain("EnterPlanMode");
      // The footer is part of every branch, and the adopt branch says not-created.
      expect(text).toContain("<dev-flow>");
      expect(text).toContain("session: not-created");
      expect(text).toContain("showClearContextOnPlanAccept");
      expect(text).not.toContain("<dev-resume-invocation>");
      expect(existsSync(join(cwd, ".claude/.coaching/dev-run.json"))).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("/dev:dev --resume gets the resume block and NOT the plan-mode protocol", () => {
    const cwd = mkdtempSync(join(tmpdir(), "dev-pmp-"));
    try {
      for (const prompt of ["/dev:dev --resume", "/dev:dev --resume dev-feature-x-1"]) {
        const r = run(prompt, cwd);
        expect(r.status).toBe(0);
        const text = context(r.stdout);
        expect(text).toContain("<dev-resume-invocation>");
        expect(text).toContain("<resume_protocol>");
        expect(text).not.toContain("<dev-plan-mode-protocol>");
        expect(text).not.toContain("EnterPlanMode");
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("the word --resume inside an ordinary request is NOT a resume", () => {
    const cwd = mkdtempSync(join(tmpdir(), "dev-pmp-"));
    try {
      // The flag must lead the arguments. The first revision matched `--resume` anywhere
      // and misrouted "add a --resume flag to the uploader" into the resume protocol.
      const r = run("/dev:dev add a --resume flag to the uploader", cwd);
      expect(r.status).toBe(0);
      const text = context(r.stdout);
      expect(text).toContain("<dev-plan-mode-protocol>");
      expect(text).not.toContain("<dev-resume-invocation>");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("a resume still writes the run marker — the resumed run may re-enter plan mode", () => {
    const cwd = mkdtempSync(join(tmpdir(), "dev-pmp-"));
    try {
      const r = run("/dev:dev --resume dev-feature-x-1", cwd);
      expect(r.status).toBe(0);
      expect(existsSync(join(cwd, ".claude/.coaching/dev-run.json"))).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("prompts that only mention the command are ignored", () => {
    const cwd = mkdtempSync(join(tmpdir(), "dev-pmp-"));
    try {
      for (const prompt of ["/dev:dever go", "what does /dev:devx do", "hello"]) {
        const r = run(prompt, cwd);
        expect(r.status).toBe(0);
        expect(r.stdout).toBe("");
      }
      expect(existsSync(join(cwd, ".claude/.coaching/dev-run.json"))).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
