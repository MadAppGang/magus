// Keeps what the state files say about where a session runs true while its pane
// moves: every command of a session compares the pane it runs in now with its
// record, before it takes any lock of its own.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parsePanesFile } from "./child-pane-core.ts";
import type { CallerPlace } from "./mux/place.ts";
import { type StoreContext, moveRecord, moveRegistryEntry, readIdentity, recordedPlace, samePlace } from "./record-store.ts";

/** How long a moved place waits for each of the two locks. */
const MOVE_LOCK_WAIT_MS = 1_000;

/** The pane the manager's list has for this child, by witness; null when it lists none. Read without the lock: a hint, checked again under it. */
function listedPane(ctx: StoreContext, parent: string, key: string, witness: string): string | null {
  try {
    const file = parsePanesFile(readFileSync(join(ctx.stateDir, "panes", `${parent}.json`), "utf8"));
    return file?.children.find((entry) => entry.claim === key && entry.terminal === witness)?.pane ?? null;
  } catch {
    return null;
  }
}

/**
 * Writes `place` into the record `key` of the calling session, and for a child
 * into its manager's pane list, each only when it differs there. The two are
 * written one after the other, never one inside the other's lock. A store that
 * stays busy for 1 s or fails is left out with a line to `warn`, and the next
 * command repairs it. Never throws, and does nothing for a place that is not
 * known now.
 */
export function followMove(ctx: StoreContext, key: string, place: CallerPlace, warn: (message: string) => void): void {
  const to = recordedPlace(place);
  if (to === "keep") return;
  const identity = readIdentity(ctx, key);
  if (identity === null) return;
  const attempt = (what: string, write: () => void): void => {
    try {
      write();
    } catch (err) {
      warn(`the new place is not in ${what} yet: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  if (!samePlace(identity, to)) attempt("this session's record", () => void moveRecord(ctx, { key, to, now: Date.now(), waitMs: MOVE_LOCK_WAIT_MS }));
  // A tmux pane keeps its id wherever it moves, so only herdr's can be out of date in the list.
  const { parent } = identity;
  if (identity.role !== "child" || parent === null || !place.ok || place.mux !== "herdr") return;
  const listed = listedPane(ctx, parent, key, place.terminal);
  if (listed === null || listed === place.pane) return;
  attempt("the manager's pane list", () => void moveRegistryEntry(ctx, { parent, key, witness: place.terminal, pane: place.pane, now: Date.now(), waitMs: MOVE_LOCK_WAIT_MS }));
}
