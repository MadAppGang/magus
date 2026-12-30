#!/usr/bin/env bun
/**
 * PostToolUse:ExitPlanMode — after the user approves the plan, RESUME the pipeline.
 *
 * THE PROBLEM THIS SOLVES.
 *
 * `/dev:dev` enters plan mode at the architecture phase, designs, and calls
 * `ExitPlanMode`. The user picks "Yes, and use auto mode" (or "Yes, manually approve
 * edits"), the session leaves plan mode, and then — nothing. The run stops having
 * produced a plan, because by that point the command's own instructions are many turns
 * back while plan mode's reminder has been re-injected on every one of them. The model
 * has just been told, repeatedly, that its job is to produce a plan. It produced one.
 *
 * WHY POSTTOOLUSE IS THE RIGHT PLACE.
 *
 * It fires per-tool, after success, matched by tool name — so `ExitPlanMode` means
 * exactly "the plan was approved and the session has left plan mode". That is the precise
 * instant the pipeline must be told to carry on, and `additionalContext` is documented as
 * "non-error feedback delivered to the model; the conversation continues so the model can
 * act on it". No other event lands there.
 *
 * WHY IT IS GUARDED.
 *
 * It fires for every `ExitPlanMode` in any session, most of which have nothing to do with
 * this plugin. Without this process's start record it would tell an unrelated plan-mode
 * session to resume a pipeline it never started. See lib/dev-run-marker.ts. The record is
 * used up here: a later ExitPlanMode is the user planning something else.
 */
import { join } from "node:path";
import { readDevRunMarker, removeDevRunMarker } from "./lib/dev-run-marker.ts";
import { callerFor, claudePid, liveProbe, readRun } from "./lib/dev-session-state.ts";
import { planHandoff } from "./lib/plan-handoff.ts";

interface HookInput {
  session_id?: string;
  cwd?: string;
  tool_name?: string;
  toolName?: string;
}

const chunks: Uint8Array[] = [];
for await (const chunk of Bun.stdin.stream()) chunks.push(chunk);

let input: HookInput = {};
try {
  input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as HookInput;
} catch {
  process.exit(0); // malformed payload: stay silent
}

const tool = String(input.tool_name ?? input.toolName ?? "");
if (tool !== "ExitPlanMode") process.exit(0);

const cwd = input.cwd ?? process.cwd();
let runPath: string | null = null;
try {
  const probe = liveProbe(cwd);
  const caller = callerFor(input.session_id ?? "", claudePid(), probe);
  const marker = readDevRunMarker(cwd, caller, probe.now());
  if (marker === null) process.exit(0);
  removeDevRunMarker(cwd, caller);
  if (marker.run !== undefined) {
    runPath = join(cwd, "ai-docs/sessions", marker.run);
    if (readRun(runPath, probe).finished) process.exit(0);
  }
} catch {
  process.exit(0); // a broken hook must never cost the user their turn
}

/**
 * Deliberately imperative and specific about the NEXT action.
 *
 * "Continue the workflow" is too weak here — the model has spent several turns being told
 * it is planning, so the instruction has to name the artifacts and say explicitly that no
 * further approval is needed. The approval that just happened WAS the gate.
 */
const RESUME = `<dev-resume-after-plan>
The plan was approved and the session has left plan mode. **/dev:dev is not finished —
resume it now.** Do not stop here, and do not summarise the plan back; the user has
already read and approved it.

${runPath === null ? "" : `Session directory: ${runPath}\n\n`}${planHandoff(runPath)}

Go on through the remaining phases of this run's depth.

Do NOT ask the user to approve this design again. ExitPlanMode's dialog was the Phase 3.8
gate and the user answered it.

Writing is permitted now.
</dev-resume-after-plan>`;

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: RESUME,
    },
  }),
);
