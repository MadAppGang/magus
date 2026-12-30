/**
 * The start record of a /dev:dev command, one file per Claude Code process.
 *
 * It exists because the session directory cannot say that a run began: in plan mode the
 * directory is not created until the plan is approved, which is exactly when the
 * ExitPlanMode hook has to know that the plan belongs to /dev:dev.
 *
 * plan-mode-protocol.ts writes it, "run-state.ts own" adds the run's id, and
 * resume-after-plan.ts uses it up. It lives under .claude/.coaching/, which is git-ignored.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMine, RECENT_MS, type Caller, type Owner } from "./dev-session-state.ts";

export interface DevRunMarker {
  startedAt: number;
  owner: Owner;
  /** Absent until the run has a session directory. */
  run?: string;
}

const markerDir = (projectDir: string): string => join(projectDir, ".claude", ".coaching");

const markerPath = (projectDir: string, pid: number): string =>
  join(markerDir(projectDir), `dev-run-${pid}.json`);

function load(file: string): DevRunMarker | null {
  try {
    const marker = JSON.parse(readFileSync(file, "utf8")) as DevRunMarker | null;
    return typeof marker?.startedAt === "number" ? marker : null;
  } catch {
    return null;
  }
}

function removeOld(dir: string, now: number): void {
  for (const name of readdirSync(dir)) {
    if (!/^dev-run-\d+\.json$/.test(name)) continue;
    const marker = load(join(dir, name));
    if (marker === null || now - marker.startedAt >= RECENT_MS) rmSync(join(dir, name), { force: true });
  }
}

/** Record that this process was given a /dev:dev command. Never throws. */
export function writeDevRunMarker(projectDir: string, caller: Caller, now: number): void {
  if (caller.pid === null) return;
  const { sessionId, pid, startedAt } = caller;
  try {
    mkdirSync(markerDir(projectDir), { recursive: true });
    removeOld(markerDir(projectDir), now);
    const marker: DevRunMarker = { startedAt: now, owner: { sessionId, pid, startedAt } };
    writeFileSync(markerPath(projectDir, pid), JSON.stringify(marker));
  } catch {
    // An unwritable project only loses the hint after the plan is approved.
  }
}

/** This process's record, when it is recent and really this process's. */
export function readDevRunMarker(projectDir: string, caller: Caller, now: number): DevRunMarker | null {
  if (caller.pid === null) return null;
  const marker = load(markerPath(projectDir, caller.pid));
  if (marker === null || now - marker.startedAt >= RECENT_MS) return null;
  return marker.owner && isMine(marker.owner, caller) ? marker : null;
}

/** Name the run in this process's record, when there is one. Never throws. */
export function nameRunInMarker(projectDir: string, caller: Caller, run: string, now: number): void {
  const marker = readDevRunMarker(projectDir, caller, now);
  if (marker === null || caller.pid === null) return;
  try {
    writeFileSync(markerPath(projectDir, caller.pid), JSON.stringify({ ...marker, run }));
  } catch {
    // as above
  }
}

export function removeDevRunMarker(projectDir: string, caller: Caller): void {
  if (caller.pid !== null) rmSync(markerPath(projectDir, caller.pid), { force: true });
}
