import { expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const programTestLimit = 180_000;
export const sessionId = "a-session-1234";
export const recordKey = "s-abc12345";

export function inScratch<T>(run: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), "dev-gate-test-"));
  try {
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function bindRole(state: string, role: string, owner = sessionId, key = recordKey) {
  mkdirSync(join(state, "by-session"), { recursive: true });
  mkdirSync(join(state, "sessions"), { recursive: true });
  writeFileSync(join(state, "by-session", sessionId), key + "\n");
  writeFileSync(join(state, "sessions", key + ".json"), JSON.stringify({ sessionId: owner, role }));
}

export function scratchGit(root: string) {
  const cwd = join(root, "repo");
  mkdirSync(cwd);
  return cwd;
}

export function git(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: process.env.PATH,
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
    },
  });
  expect(result.error).toBeUndefined();
  expect(result.stderr, `git ${args.join(" ")}`).not.toContain("fatal:");
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trimEnd();
}

export function initGit(cwd: string) {
  git(cwd, "init", "-q", "--initial-branch=main");
}

export function runBun(
  program: string,
  cwd: string,
  options: {
    args?: string[];
    input?: string;
    state?: string;
    env?: Record<string, string | undefined>;
  } = {},
) {
  return inScratch((root) => {
    const state = options.state ?? join(root, "state");
    if (!options.state) mkdirSync(state);
    const result = spawnSync("bun", [
      "--env-file=/dev/null", "--config=/dev/null", program, ...(options.args ?? []),
    ], {
      cwd,
      input: options.input,
      encoding: "utf8",
      timeout: 30_000,
      env: {
        PATH: process.env.PATH,
        HOME: root,
        XDG_CONFIG_HOME: join(root, "config"),
        XDG_STATE_HOME: join(root, "xdg-state"),
        TMPDIR: root,
        GIT_CONFIG_NOSYSTEM: "1",
        ORCHESTRATOR_STATE_DIR: state,
        ...options.env,
      },
    });
    expect(result.error).toBeUndefined();
    return result;
  });
}
