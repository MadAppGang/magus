import { expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createScenario, git } from "./support";

export type Scenario = ReturnType<typeof createScenario>;

export function jsonFile(path: string, value: object): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value) + "\n");
}

export function readBlock(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8"))["code-search"];
}

export function addLaterWorktree(s: Scenario): Scenario {
  const wtDir = join(s.root, "later-worktree");
  git(s.mainDir, ["worktree", "add", "-b", "later-worktree", wtDir]);
  return { ...s, wtDir };
}

export function setupArgs(s: Scenario, args: string[], project = s.wtDir): string[] {
  return [
    "--env-file=/dev/null", "--config=/dev/null", join(s.pluginDir, "scripts", "setup.ts"),
    ...args, "--json", "--project", project,
  ];
}

export function decodeSetup(exitCode: number | null, stdout: string, stderr: string) {
  try {
    return { exitCode, json: JSON.parse(stdout) };
  } catch {
    throw new Error(`setup exit ${exitCode}; stdout: ${stdout}; stderr: ${stderr}`);
  }
}

export function setup(
  s: Scenario,
  args: string[],
  opts: { project?: string; env?: Record<string, string> } = {},
) {
  const project = opts.project ?? s.wtDir;
  const result = spawnSync(process.execPath, setupArgs(s, args, project), {
    cwd: project, env: { ...s.env, ...opts.env, CLAUDE_PROJECT_DIR: project },
    encoding: "utf8", timeout: 20_000,
  });
  if (result.error) throw result.error;
  return decodeSetup(result.status, result.stdout, result.stderr);
}

export function success(out: ReturnType<typeof setup>) {
  expect(out.exitCode, JSON.stringify(out.json)).toBe(0);
  expect(out.json.ok).toBe(true);
  return out.json.data;
}

export function fail(out: ReturnType<typeof setup>, exitCode: number, code: string) {
  expect(out.exitCode, JSON.stringify(out.json)).toBe(exitCode);
  expect(out.json.ok).toBe(false);
  expect(out.json.failure.code).toBe(code);
  return out.json.failure;
}

export function layers(s: Scenario) {
  return {
    mainProject: join(s.mainDir, ".claude", "settings.json"),
    mainLocal: join(s.mainDir, ".claude", "settings.local.json"),
    worktreeProject: join(s.wtDir, ".claude", "settings.json"),
    worktreeLocal: join(s.wtDir, ".claude", "settings.local.json"),
  };
}
