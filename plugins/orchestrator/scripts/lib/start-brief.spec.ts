import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHILD, claim, identity, MANAGER, NOW, record, SELF } from "../../tests/testdata";
import { ancestor, pluginRoot, sandbox, script } from "./process-testdata";
import { startBrief } from "./start-brief";

const command = `bun --cwd "${pluginRoot}" --env-file=/dev/null --config=/dev/null "${script("scripts/routine.ts")}" push`;

function writeSettings(s: ReturnType<typeof sandbox>) {
  const dir = join(s.ctx.stateDir, "launch-settings");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, MANAGER + ".json"), JSON.stringify({
    permissions: { allow: ["Bash(" + command + ")"] },
  }));
}

function expectLaunchGuidance(brief: string) {
  expect(brief).toContain(command);
  expect(brief).toMatch(/this session['’]s settings allow/i);
  expect(brief).toContain("a timeout of 600000 ms");
  expect(brief.replace(/[*`]/g, "").replace(/\s+/g, " ")).toMatch(
    /\bexit(?:s| code)? 3\b[^.!?]*not granted now: it never was, it was taken back, or the grants could not be read/i,
  );
  expect(brief).not.toMatch(/the user (?:said|approved|granted|authorized)/i);
}

test("[REQ-1152, REQ-1164] start brief names exact settings commands only when they were loaded", () => {
  const s = sandbox();
  try {
    const manager = record({ cwd: s.root, product: s.root });
    const warn = (_message: string) => {};
    expect(startBrief(s.ctx, manager, NOW, warn)).not.toContain(command);

    writeSettings(s);
    expectLaunchGuidance(startBrief(s.ctx, manager, NOW, warn));
    const withoutSettings = startBrief(s.ctx, manager, NOW, warn, false);
    expect(withoutSettings).toContain("Orchestrator panel");
    expect(withoutSettings).not.toContain(command);
    expect(withoutSettings).not.toMatch(/this session['’]s settings allow/i);
  } finally { s.cleanup(); }
});

for (const [label, source, launchClaim, allows] of [
  ["matching launch claim", "startup", MANAGER, true],
  ["no launch claim", "startup", undefined, false],
  ["a claim for a different record", "startup", CHILD, false],
  ["resume with the same claim", "resume", MANAGER, false],
] as const) {
  test("[REQ-1152, REQ-1164] SessionStart handles saved launch settings with" + label, async () => {
    const s = sandbox();
    let caller: Awaited<ReturnType<typeof ancestor>> | undefined;
    try {
      writeSettings(s);
      const a = caller = await ancestor(s, SELF);
      s.claim(claim({ product: s.root }));
      if (!allows) {
        s.identity(identity({ cwd: s.root, product: s.root, pid: a.pid, procStart: a.procStart }));
        s.alias(SELF, MANAGER);
      }
      const result = await a.run("hooks/session-record.ts", [], JSON.stringify({
        session_id: SELF, hook_event_name: "SessionStart", source, cwd: s.root,
      }), launchClaim ? { ORCHESTRATOR_CLAIM: launchClaim } : {});

      expect(result.code).toBe(0);
      if (allows) {
        const output = JSON.parse(result.stdout).hookSpecificOutput;
        expect(output.hookEventName).toBe("SessionStart");
        expectLaunchGuidance(output.additionalContext);
      } else {
        const context = result.stdout.trim()
          ? JSON.parse(result.stdout).hookSpecificOutput?.additionalContext ?? ""
          : "";
        expect(context).not.toContain(command);
        expect(result.stdout).not.toMatch(/this session['’]s settings allow/i);
      }
    } finally {
      if (caller) await caller.stop();
      s.cleanup();
    }
  }, 30_000);
}
