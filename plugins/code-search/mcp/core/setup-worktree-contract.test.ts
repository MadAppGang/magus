import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IndexDescriptor } from "./index-descriptor";
import { renderOutcome, rootBuildLockPath, worktreeIndexCommand } from "./worktree";
import { INHERIT_BUDGET_MS, LOCK_STALE_MS } from "../worktree/inherit";

test("TEST-15 REQ-11/12: a rebuild descriptor exposes its project command template", () => {
  const build = ["search-engine", "build", "<project>"] as const;
  const descriptor: IndexDescriptor = {
    worktrees: "rebuild", path: ".index/marker", owned: [".index"], build,
  };

  expect(worktreeIndexCommand(descriptor)).toEqual(build);
});

test("TEST-15 REQ-10/12: root build locks are stable for the same checkout and separate unrelated checkouts", () => {
  const home = join(tmpdir(), "setup-worktree-lock-test-home");
  const env = { XDG_CACHE_HOME: join(home, "cache") };
  const first = join(home, "repo-a");
  const second = join(home, "repo-b");

  const lock = rootBuildLockPath(env, home, first);
  expect(lock.length).toBeGreaterThan(0);
  expect(rootBuildLockPath(env, home, first)).toBe(lock);
  expect(rootBuildLockPath(env, home, second)).not.toBe(lock);
});

test("TEST-16 REQ-13: inheritance and stale lock budgets expose the specified values", () => {
  expect(INHERIT_BUDGET_MS).toBe(105_000);
  expect(LOCK_STALE_MS).toBe(150_000);
});

test("TEST-16 REQ-11/13: blocked builds render a user-visible diagnostic and mark advice needed", () => {
  const blocked = renderOutcome({ kind: "blocked", stage: "build", reason: "engine failed", advice: true });
  expect(blocked.systemMessage).toContain("this worktree");
  expect(blocked.adviceNeeded).toBe(true);
});
