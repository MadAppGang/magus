#!/usr/bin/env bun
/**
 * Stop — tell the session which phase of its own /dev:dev run is half done.
 *
 * It reports and never blocks. Stop fires at the end of every turn, also while the model
 * waits for a subagent, and a phase being worked on looks the same on disk as an abandoned
 * one, so a blocking gate would stop healthy runs.
 *
 * The phases and their files are in lib/dev-session-state.ts. Input is JSON on stdin; the
 * hook always exits 0, and any failure inside it is silence.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  callerFor,
  claudePid,
  listRuns,
  liveProbe,
  mayBeMine,
  ownership,
  sittingIsDue,
  type Caller,
  type Probe,
  type Run,
} from "./lib/dev-session-state.ts";
import { readHookInput } from "./lib/hook-io.ts";

const RUN_STATE = join(import.meta.dir, "../scripts/run-state.ts");

/** The note for the caller's own unfinished runs, or null when nothing in them is half done. */
export function evaluateStop(runs: Run[], caller: Caller, probe: Probe): string | null {
  const skips: string[] = [];
  let phaseOpen = false;
  const notes = runs
    .filter((run) => run.meta === "ok" && !run.finished)
    .filter((run) => mayBeMine(run, caller) && ownership(run, caller, probe) === "mine")
    .flatMap((run) => {
      // A phase that waits for an answer is waiting, not abandoned.
      const halfDone = run.phases.filter((p) => p.state === "partial" && !p.waits);
      // With no phase left the sitting itself is what is due.
      const sitting =
        run.next === null && sittingIsDue(run)
          ? ["  - Security sitting: due now, as the Quick depth text of dev.md says"]
          : [];
      if (halfDone.length === 0 && sitting.length === 0) return [];
      phaseOpen ||= halfDone.length > 0;
      for (const p of halfDone) {
        if (!p.noSkip) skips.push(`  bun "${RUN_STATE}" skip "${run.path}" ${p.phase} "<reason>"`);
      }
      return [
        `Session: ${run.path}`,
        ...halfDone.map((p) => `  - ${p.name} (${p.phase}): ${p.errors.join("; ")}`),
        ...sitting,
      ];
    });
  if (notes.length === 0) return null;
  return [
    phaseOpen
      ? "INCOMPLETE PHASE: a phase of this session's /dev:dev run is started and not complete."
      : "SECURITY SITTING DUE: this session's /dev:dev run is not finished.",
    ...notes,
    ...(skips.length > 0 ? ["Finish it, or record why it is left out:", ...skips] : ["Finish it."]),
    "(Advisory: shown once per session until the incomplete phases change. If the phase is still in progress, ignore it and end your turn.)",
  ].join("\n");
}

/** Per-session memory of the last emitted note. Injected so tests need no disk. */
export interface EmissionStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/**
 * Decide whether the note is emitted. Returns the text, or null for silence.
 *
 * A Stop hook's additionalContext continues the turn, and the files do not change while the
 * model replies, so an unconditional note would fire again on every continuation. It is
 * silent while `stop_hook_active` says a Stop hook already continued this turn, and it gives
 * one note once per session.
 */
export function stopEmission(
  message: string | null,
  ctx: { stopHookActive: boolean; sessionId?: string },
  store: EmissionStore,
): string | null {
  if (message === null) return null;
  if (ctx.stopHookActive) return null;
  if (!ctx.sessionId) return message;

  const hash = createHash("sha256").update(message).digest("hex");
  const given = store.get(ctx.sessionId)?.split("\n") ?? [];
  if (given.includes(hash)) return null;
  store.set(ctx.sessionId, [...given, hash].join("\n"));
  return message;
}

/** One file per session id under the OS temp dir. Every fs failure degrades to "not seen". */
function liveEmissionStore(): EmissionStore {
  const dir = join(tmpdir(), "magus-dev-phase-gate");
  const fileFor = (key: string) => join(dir, key.replace(/[^A-Za-z0-9_-]/g, "_"));
  return {
    get: (key) => {
      try {
        return readFileSync(fileFor(key), "utf-8").trim() || null;
      } catch {
        return null;
      }
    },
    set: (key, value) => {
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(fileFor(key), value);
      } catch {
        // unwritable temp dir: the stop_hook_active guard still bounds the loop
      }
    },
  };
}

function main(): void {
  const input = readHookInput();
  if (!input || input.raw.stop_hook_active === true) return;
  if (typeof input.raw.agent_type === "string" && input.raw.agent_type !== "") return;

  const probe = liveProbe(input.cwd ?? process.cwd());
  // Most turns end in a project without a run; ask ps about this process only when there is one.
  const runs = listRuns(probe).filter((run) => run.owner !== null && !run.finished);
  if (runs.length === 0) return;

  const caller = callerFor(input.sessionId ?? "", claudePid(), probe);
  const note = stopEmission(
    evaluateStop(runs, caller, probe),
    { stopHookActive: false, sessionId: input.sessionId },
    liveEmissionStore(),
  );
  if (note === null) return;
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: "Stop", additionalContext: note } }),
  );
}

if (import.meta.main) {
  try {
    main();
  } catch {
    // a broken hook must never cost the user their turn
  }
}