// What the SessionStart hook needs to start a cleanup: the stamp that spaces
// automatic runs, and a detached spawn of `orch-state cleanup --background`.
// Kept apart from `cleanup.ts` so the hook loads no git or process code.

import { statSync } from "node:fs";
import { join } from "node:path";
import type { StoreContext } from "./record-store.ts";

/** Automatic runs start at most this often. */
export const CLEANUP_INTERVAL_MS = 15 * 60_000;

const ORCH_STATE = join(import.meta.dir, "..", "orch-state.ts");

/** Touched by every real run, under the cleanup lock. */
export function cleanupStampPath(ctx: StoreContext): string {
  return join(ctx.stateDir, "cleanup.stamp");
}

/** Append-only: one line per removal, kept worktree or failure. */
export function cleanupLogPath(ctx: StoreContext): string {
  return join(ctx.stateDir, "cleanup.log");
}

/** The stamp's mtime, or null when there is none. */
export function stampMtime(ctx: StoreContext): number | null {
  try {
    return statSync(cleanupStampPath(ctx)).mtimeMs;
  } catch {
    return null;
  }
}

/** Whether an automatic run is due at `now`: no stamp, or one older than the interval. */
export function cleanupDue(ctx: StoreContext, now: number): boolean {
  const m = stampMtime(ctx);
  return m === null || now - m >= CLEANUP_INTERVAL_MS;
}

export type SpawnDetached = (argv: string[], cwd: string) => void;

function spawnDetached(argv: string[], cwd: string): void {
  const p = Bun.spawn(argv, { cwd, env: { ...process.env, PWD: cwd }, stdio: ["ignore", "ignore", "ignore"], detached: true });
  p.unref();
}

/** The argv the hook starts: `orch-state cleanup --background` under this Bun, with no env file read. */
export function cleanupArgv(): string[] {
  return [process.execPath, "--env-file=/dev/null", ORCH_STATE, "cleanup", "--background"];
}

/**
 * Starts a background cleanup when one is due, and returns at once. Costs one
 * `stat` when it is not. `ORCHESTRATOR_CLEANUP=off` starts nothing. Never
 * throws: a spawn that fails is `failed`. The process runs in the state dir,
 * so its own working directory is never inside a worktree it inspects.
 */
export function maybeSpawnCleanup(
  ctx: StoreContext,
  env: Readonly<Record<string, string | undefined>>,
  now: number = Date.now(),
  spawn: SpawnDetached = spawnDetached,
): "off" | "not-due" | "spawned" | "failed" {
  if (env.ORCHESTRATOR_CLEANUP?.trim().toLowerCase() === "off") return "off";
  if (!cleanupDue(ctx, now)) return "not-due";
  try {
    spawn(cleanupArgv(), ctx.stateDir);
    return "spawned";
  } catch {
    return "failed";
  }
}
