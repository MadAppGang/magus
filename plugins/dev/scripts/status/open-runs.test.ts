import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const collector = join(import.meta.dir, "collect.ts");
const id = "dev-feature-example-20260101-000000-abcd";
const notes = "# Review evidence\n\n" + "- The change meets the documented acceptance criteria.\n".repeat(16);

test.each([
  ["REQ-819-6a: reports the pending security sitting after Phase 5", true, "pending", "security sitting"],
  ["REQ-819-6b: reports Phase 5 while it remains open", false, "pending", "phase5"],
  ["REQ-819-6c: omits openRuns after the sitting is approved", true, "approved", undefined],
] as const)("%s", (_name, phase5Complete, securitySitting, next) => {
  const root = mkdtempSync(join(tmpdir(), "dev-status-"));
  try {
    const cwd = join(root, "repo");
    const HOME = join(root, "home");
    const XDG_CONFIG_HOME = join(root, "config");
    const CLAUDE_CONFIG_DIR = join(XDG_CONFIG_HOME, "claude");
    for (const dir of [cwd, HOME, CLAUDE_CONFIG_DIR]) mkdirSync(dir, { recursive: true });

    const options = {
      cwd,
      env: { PATH: process.env.PATH, HOME, XDG_CONFIG_HOME, CLAUDE_CONFIG_DIR, GIT_CONFIG_NOSYSTEM: "1" },
      encoding: "utf8" as const,
      timeout: 10_000,
    };
    for (const args of [
      ["init", "--template="],
      ["-c", "user.name=Status Test", "-c", "user.email=status@example.test", "commit", "--allow-empty", "-m", "Baseline"],
    ]) {
      const git = spawnSync("git", args, options);
      expect(git.status, git.error?.message ?? git.stderr).toBe(0);
    }

    const put = (name: string, content: string) => {
      const file = join(cwd, "ai-docs", "sessions", id, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    };
    put("session-meta.json", JSON.stringify({
      depth: "quick", phase0Done: true, status: "in_progress", securitySitting, repoPath: cwd,
    }));
    put("implementation-log.md", notes);
    put("code-changes.diff", "##### SURFACE: unstaged\ndiff --git a/example.txt b/example.txt\n--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-before\n+after\n");
    put("reviews/code-review/claude-internal.md", notes + "\nVERDICT: PASS\n");
    if (phase5Complete) put("reviews/code-review/consolidated.md", notes + "\nVERDICT: PASS\n");

    const result = spawnSync(process.execPath, ["--no-env-file", collector, "--cwd", cwd, "--json"], options);
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
    const status = JSON.parse(result.stdout);
    expect(status).not.toBeNull();
    expect(typeof status).toBe("object");
    expect(Array.isArray(status)).toBe(false);
    if (next === undefined) {
      expect(status).not.toHaveProperty("openRuns");
    } else {
      expect(status.openRuns).toEqual([expect.objectContaining({ id, next })]);
      expect(status.openRuns[0]).toHaveProperty("lastChange");
      expect(status.openRuns[0]).toHaveProperty("owner");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
