import { expect, test } from "bun:test";
import { join } from "node:path";
import { inlinePrompt } from "./child-pane-core";
import { sandbox } from "./process-testdata";
import { checkPrompt, childSentence, laterBrief, withDefaults, workflowForColour, workflowOf } from "./workflow-prompt";

test("[REQ-1056] accepts only a workflow command at the beginning, unless management-only was requested", () => {
  for (const kind of ["dev:dev", "dev:fix", "dev:debug"] as const) {
    expect(workflowOf("/" + kind)).toBe(kind);
    expect(checkPrompt("/" + kind + " work", false)).toEqual({ ok: true, workflow: kind });
  }
  for (const prompt of ["", " /dev:dev", "/dev:devx", "mention /dev:fix", "/orchestrator:manager"]) {
    expect(workflowOf(prompt)).toBeNull();
    expect(checkPrompt(prompt, false)).toEqual({ ok: false, error: "the prompt must start with /dev:dev, /dev:fix or /dev:debug; pass --management-only for a session that runs no workflow" });
    expect(checkPrompt(prompt, true)).toEqual({ ok: true, workflow: null });
  }
  expect(["red", "green", "blue", "yellow"].map(workflowForColour)).toEqual(["dev:fix", "dev:dev", "dev:dev", null]);
});

const sentence = "You are a child session of main-session: send every question to it with SendMessage, and open no question dialog and no plan dialog.";

test("[REQ-1056] puts the child sentence and only missing defaults before the first separator", () => {
  expect(childSentence("main-session")).toBe(sentence);
  for (const [prompt, expected] of [
    ["/dev:dev work — part — details", "/dev:dev work " + sentence + " Depth: standard. Automation: autonomous. — part — details"],
    ["/dev:dev work — DePtH: QuIcK.", "/dev:dev work " + sentence + " Automation: autonomous. — DePtH: QuIcK."],
    ["/dev:dev AUTOMATION: GuIdEd.", "/dev:dev AUTOMATION: GuIdEd. " + sentence + " Depth: standard."],
    ["/dev:dev recursion depth: 3. Automation: manual.", "/dev:dev recursion depth: 3. Automation: manual. " + sentence + " Depth: standard. Automation: autonomous."],
    ["/dev:dev Depth: deep.", "/dev:dev Depth: deep. " + sentence + " Depth: standard. Automation: autonomous."],
    ["/dev:fix work", "/dev:fix work " + sentence],
    ["/orchestrator:child work", "/orchestrator:child work " + sentence],
  ]) {
    expect(withDefaults(prompt!, "main-session")).toBe(expected!);
    expect(withDefaults(expected!, "main-session")).toBe(expected!);
  }
});

test("[REQ-1056] preserves child rules in the typed head when a long part goes in the brief", () => {
  const s = sandbox();
  try {
    const full = withDefaults("/dev:dev work — " + "x".repeat(2000), "main-session");
    const path = join(s.root, "brief.txt");
    const result = inlinePrompt(full, path);
    expect(result).toEqual({ ok: true, line: expect.stringContaining(path), brief: full });
    if (!result.ok) throw new Error(result.error);
    expect(result.line).toContain(sentence);
    expect(result.line).toContain("Depth: standard. Automation: autonomous.");
    expect(result.line.length).toBeLessThanOrEqual(600);
  } finally { s.cleanup(); }
});

test("[REQ-1056] later plain prose uses a fixed brief pointer above 600 characters; slash prompts do not", () => {
  const s = sandbox();
  try {
    const path = join(s.root, "brief.txt");
    expect(laterBrief("x".repeat(600), path)).toBeNull();
    const text = "x".repeat(601);
    expect(laterBrief(text, path)).toEqual({ typed: "Read " + path + " now, in full, and do what it says before anything else.", file: text });
    expect(laterBrief("/dev:debug " + text, path)).toBeNull();
  } finally { s.cleanup(); }
});

test("[REQ-1056] each supported depth and automation value suppresses only its own default", () => {
  for (const depth of ["quick", "standard", "full"]) {
    const prompt = "/dev:dev check. DEPTH: " + depth + ".";
    expect(withDefaults(prompt, "main-session")).toBe(prompt + " " + sentence + " Automation: autonomous.");
  }
  for (const automation of ["interactive", "guided", "autonomous"]) {
    const prompt = "/dev:dev check. AUTOMATION: " + automation + ".";
    expect(withDefaults(prompt, "main-session")).toBe(prompt + " " + sentence + " Depth: standard.");
  }
});
