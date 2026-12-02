/**
 * recover.ts — the state record of one worktree's index run, and recovery of a run that
 * died, shared by the two use cases that place an index in a worktree: the copy
 * (`inherit.ts`) and the build (`rebuild.ts`).
 *
 * A `copying` record found by a run holding its lock belongs to a run that died. It is
 * rolled back with the descriptor of the engine THAT run recorded (whichever use case
 * wrote it), then the record leaves `copying` for good. Both callers hold their own lock
 * when they call `recoverDeadRun`.
 */

import { join } from "node:path";

import type { IndexDescriptor } from "../core/index-descriptor";
import {
  parseWorktreeState,
  type BlockStage,
  type InheritOutcome,
  type WorktreeLayout,
  type WorktreeState,
} from "../core/worktree";
import { containedKind } from "./containment";
import type { WorktreeIo } from "./ports";
import { rollbackIndex } from "./state";

export interface RunRecord {
  io: WorktreeIo;
  statePath: string;
  incarnation: string;
}

/** Writes the state record for `engine`; false when it could not be written. */
export async function writeRecord(
  r: RunRecord,
  engine: string,
  s: Omit<WorktreeState, "engine" | "incarnation" | "updatedAt">,
): Promise<boolean> {
  try {
    await r.io.writeText(r.statePath, JSON.stringify({ engine, incarnation: r.incarnation, updatedAt: r.io.now(), ...s }));
    return true;
  } catch {
    return false;
  }
}

/**
 * The ONE way out of `copying` once the files are rolled back: a durable `failed` record, or
 * failing that no record at all (a `copying` left behind would make the next start delete
 * whatever index the user builds meanwhile, and the facade hold the index back). True only
 * when the state read back is no longer `copying`.
 */
export async function leaveCopying(r: RunRecord, engine: string, stage: BlockStage, reason: string): Promise<boolean> {
  if (await writeRecord(r, engine, { phase: "failed", stage, reason })) return true;
  await r.io.removeTree(r.statePath);
  return parseWorktreeState(r.io.readText(r.statePath), r.incarnation)?.phase !== "copying";
}

/** Row 6: roll a dead run back with the RECORDED engine's descriptor. Call holding the caller's lock. */
export async function recoverDeadRun(
  r: RunRecord,
  a: {
    layout: Extract<WorktreeLayout, { kind: "linked" }>;
    projectDir: string;
    state: WorktreeState;
    /** The recorded engine's descriptor. */
    descriptor: IndexDescriptor | undefined;
  },
): Promise<InheritOutcome> {
  const stuck: InheritOutcome = {
    kind: "blocked",
    stage: "state",
    reason: "a previous start did not finish and its files could not be removed",
    advice: false,
  };
  const recorded = a.descriptor;
  // An engine-managed descriptor places nothing in a worktree, so it owns nothing to remove.
  if (recorded === undefined || recorded.worktrees === "engine-managed") return stuck;

  const rel = (p: string): string => (a.layout.relative === "" ? p : join(a.layout.relative, p));
  const kinds = [recorded.path, ...recorded.owned].map((p) => containedKind(r.io, a.layout.root, rel(p)));
  if (kinds.includes("other")) return stuck;
  // `rollbackIndex` runs `ownedTracked` over THIS (the recorded engine's) `owned` first.
  const rolled = await rollbackIndex(r.io, { projectDir: a.projectDir, owned: recorded.owned, marker: recorded.path }).catch(
    () => ({ ok: false }),
  );
  if (!rolled.ok) return stuck;

  const reason = "a previous start did not finish";
  // Advice only once the record is out of `copying` (written `failed`, or removed); otherwise
  // the gate keeps holding and the next start recovers again.
  const left = await leaveCopying(r, a.state.engine, "state", reason);
  return { kind: "blocked", stage: "state", reason, advice: left };
}
