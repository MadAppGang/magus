import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { script } from "./lib/process-testdata";

type Hook = { type: string; command: string; timeout: number; onFailure?: string };
type Registration = { matcher?: string; onFailure?: string; hooks: Hook[] };
const registration = () => JSON.parse(readFileSync(script("hooks/hooks.json"), "utf8")) as {
  description: string;
  hooks: Record<string, Registration[]>;
};

test("[REQ-910] guard timeout continues only on the inner registered command", () => {
  const { hooks } = registration();
  const guard = hooks.PreToolUse!.find(row => row.hooks.some(h => h.command.includes("/hooks/guard.ts")))!;
  expect(guard.matcher).toBe("^(Bash|Skill|SlashCommand|mcp__.*)$");
  expect(guard).not.toHaveProperty("onFailure");
  const command = guard.hooks.find(h => h.command.includes("/hooks/guard.ts"))!;
  expect(command).toMatchObject({ type: "command", timeout: 5, onFailure: "continue" });
  for (const row of Object.values(hooks).flat()) {
    for (const other of row.hooks) if (other !== command) expect(other).not.toHaveProperty("onFailure");
  }
});

test("[REQ-909, REQ-910] the learning hook matches Linear MCP tools and public text states timeout behavior", () => {
  const { hooks, description } = registration();
  const learning = hooks.PostToolUse!.find(row => row.hooks.some(h => h.command.includes("/hooks/tracker-ids.ts")))!;
  expect(learning.hooks.find(h => h.command.includes("/hooks/tracker-ids.ts"))).toMatchObject({ type: "command", timeout: 5 });
  const matcher = new RegExp(learning.matcher!);
  expect(matcher.test("mcp__claude_ai_Linear__RetrieveEntities")).toBe(true);
  expect(matcher.test("mcp__linear-server__ListIssues")).toBe(true);
  expect(matcher.test("mcp__jira__GetIssue")).toBe(false);
  expect(matcher.test("Linear")).toBe(false);

  const readme = readFileSync(script("README.md"), "utf8");
  for (const docs of [description, readme.replace(/\s+/g, " ")]) {
    expect(docs).toContain("A guard that errors, or that Claude Code times out, lets the call through.");
    expect(docs).not.toMatch(/always fails open/i);
  }
});
