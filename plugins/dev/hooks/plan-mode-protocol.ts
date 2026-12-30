#!/usr/bin/env bun
/**
 * UserPromptSubmit — tell /dev:dev how to use plan mode, and mark the run as started.
 *
 * TWO REQUIREMENTS, and the first one is the feature.
 *
 *   1. `/dev:dev` should ENTER plan mode at the architecture step, so the user sees and
 *      approves the design before any file is written.
 *   2. When the user approves and the session flips to auto or accept-edits, the pipeline
 *      must CARRY ON into implementation rather than stopping with a plan in hand.
 *
 * Requirement 2 is not handled here — it needs a signal at the moment of approval, which
 * is `PostToolUse:ExitPlanMode`. See resume-after-plan.ts. This hook writes the marker
 * that one consumes.
 *
 * WHY A HOOK RATHER THAN TEXT IN dev.md.
 *
 * Plan mode re-injects its reminder on EVERY turn ("Plan mode still active … Read-only
 * except plan file"). A slash command is expanded ONCE. By the architecture phase the
 * reminder has been repeated several times and dev.md has been repeated zero times, so
 * whatever dev.md said about plan mode has been out-lasted rather than out-ranked.
 *
 * An earlier revision put this protocol inline in dev.md. DPM-1 measured it: across five
 * sessions its language appeared ZERO times and the fixed tree was indistinguishable from
 * the unfixed one. Moved to this hook, the same words appeared in 5 of 5 (p=0.004).
 * **Do not move it back.**
 *
 * It speaks only for a /dev:dev that was typed. The Skill tool starts the command without
 * a UserPromptSubmit event, so nothing is said on that path; the command text and Phase 3
 * name the role and plan mode themselves.
 */
import { homedir } from "node:os";
import { typedDevCommand } from "./lib/dev-command.ts";
import { writeDevRunMarker } from "./lib/dev-run-marker.ts";
import { callerFor, claudePid, liveProbe } from "./lib/dev-session-state.ts";
import { childRules, managedRole } from "./lib/managed-role.ts";
import { planHandoff } from "./lib/plan-handoff.ts";

interface HookInput {
  prompt?: string;
  session_id?: string;
  cwd?: string;
}

const chunks: Uint8Array[] = [];
for await (const chunk of Bun.stdin.stream()) chunks.push(chunk);

let input: HookInput = {};
try {
  input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as HookInput;
} catch {
  process.exit(0); // malformed payload: stay silent rather than inject noise
}

const command = typedDevCommand(String(input.prompt ?? ""));
if (command === null) process.exit(0);

const isChild = managedRole(input.session_id, process.env, process.env.HOME || homedir()) === "child";

// The marker announces a plan approval still to come. A child never has one.
if (!isChild) {
  const cwd = input.cwd ?? process.cwd();
  const probe = liveProbe(cwd);
  writeDevRunMarker(cwd, callerFor(input.session_id ?? "", claudePid(), probe), probe.now());
}

const CHILD_START = `<dev-child-protocol>
/dev:dev was just invoked. ${childRules()}

Say in one line: "Child session — running the pipeline from Phase 0, without plan mode."
Depth is Standard and automation is Autonomous, unless your prompt names others. Phase 3
writes its files directly, and your manager approves the plan. That approval ends the
planning, it does not end the run: go on with the implementation.
</dev-child-protocol>`;

const CHILD_RESUME = `<dev-resume-invocation>
/dev:dev was invoked with --resume. This is a RESUME, not a new run. Follow the command's
<resume_protocol> BEFORE Step 0: restore depth and automation from session-meta.json,
and continue at the next phase that run-state.ts gives. Say in one line which session and
phase you are resuming.

${childRules()}
A plan whose approval says pending is sent again, never planned again.
</dev-resume-invocation>`;

const RESUME_INVOCATION = `<dev-resume-invocation>
/dev:dev was invoked with --resume. This is a RESUME, not a new run. Follow the command's
<resume_protocol> BEFORE Step 0: restore depth and automation from session-meta.json,
derive the next phase from the artifacts on disk, and continue there. Do not enter plan
mode unless the derived next phase is Phase 3 with no approved design in context — a plan
carrying a <dev-flow> footer was approved already and is materialised as architecture.md,
never re-planned. Say in one line which session and phase you are resuming.
</dev-resume-invocation>`;

/**
 * Appended to the plan file before every ExitPlanMode. When the user approves with
 * "Yes, clear context …", the plan text is the only thing that reaches the next
 * context, and this footer is how that context learns it is inside a /dev:dev run.
 * Same words in phase3-planning.md Step 3.7b; this copy is the one measured to arrive.
 */
const DEV_FLOW_FOOTER = `<dev-flow>
This plan is Phase 3 of a /dev:dev run. Do not implement it directly — resume the
pipeline first: Skill(skill: "dev:dev", args: "--resume {SESSION_ID, or omit it when not-created}")
session:      {SESSION_ID, or not-created when plan mode was adopted before Phase 0}
session_path: {SESSION_PATH, or -}
feature:      {feature name}
depth:        {quick|standard|full}
automation:   {interactive|guided|autonomous}
reviewers:    {the reviewers the request named, or none for the internal one alone; no such line when it named none}
plan_file:    {this file's path}
next:         Phase 3 Step 3.9 — write this plan to architecture.md, then continue
</dev-flow>`;

/**
 * The NOT-active branch leads, because that is the normal case and the requested feature.
 * The adopt branch is second: it handles the collision where plan mode was already on
 * when the command was typed.
 *
 * The protocol does not branch on a detected mode, because this hook cannot reliably know
 * one — `permission_mode` is not a documented UserPromptSubmit field. The model can see
 * its own plan-mode reminder, so the condition is written for it to resolve.
 */
const PROTOCOL = `<dev-plan-mode-protocol>
/dev:dev was just invoked. Plan mode is part of this workflow. Resolve it explicitly
before Step 0, and STATE WHICH BRANCH YOU TOOK IN ONE LINE. Silence is the bug this
exists to prevent: the banner prints, no phase runs, and nothing reports it.

Plan mode is ACTIVE if a system reminder in this conversation says "Plan mode is active"
or "Plan mode still active" and names a plan file path.

── IF PLAN MODE IS NOT ACTIVE (the normal case) ──────────────────────────────
Say: "Plan mode not active — running the pipeline from Phase 0. Architecture will be
designed in plan mode."

Run Phases 0-2 normally. Phase 0 investigates the codebase before it asks anything.
**Then, at Phase 3 (architecture), enter plan mode:**

  1. Call \`EnterPlanMode\`. It takes no arguments, is read-only, and opens no dialog —
     it flips the session's permission mode directly. ONLY YOU may call it: inside a
     subagent it throws "EnterPlanMode tool cannot be used in agent contexts".
  2. Write the design checklist into the plan file immediately. It is the only file plan
     mode lets you write and the only thing it re-reads every turn.
  3. Delegate read-only exploration to Agent(subagent_type: "dev:architect").
  4. End the plan file with the <dev-flow> footer (below), filled in.
  5. Call \`ExitPlanMode\` with the design. **Its dialog IS the Phase 3.8 approval gate** —
     do not also ask with AskUserQuestion.
  6. Write the run's files only AFTER it returns, never during, as BOTH BRANCHES says.

── IF PLAN MODE IS ALREADY ACTIVE (adopt it) ─────────────────────────────────
Say: "Plan mode is active. /dev:dev is adopting it as Phase 3."

  1. The plan file IS the Phase 3 artifact. Do not re-derive an approved architecture.
  2. Write the user's request into the plan file first, word for word and in full, under
     "## Request", and add there every answer the user gives. Then run Phases 0-3 read-only, in
     order: stack (the detector returns its JSON), codebase investigation, questions, design.
     Write the investigation into the plan file under "## Codebase context", at Standard
     depth what phase3-planning.md Step 3.3b asks for under "## Requirements", then the
     design under "## Architecture". Write nothing else, and create no session directory yet.
  3. End the plan file with the <dev-flow> footer (below), \`session: not-created\`.
  4. Call \`ExitPlanMode\`. Its dialog is the Phase 3.8 gate; do not ask twice.
  5. After it returns, turn the plan into the run's files as BOTH BRANCHES says.

── BOTH BRANCHES ─────────────────────────────────────────────────────────────
When the user rejects the plan with feedback that changes the behaviour, write the whole
updated requirements into the plan under "## Requirements" before you present it again
(phase3-planning.md Step 3.8).

Approval ENDS the planning, it does not end the run. When ExitPlanMode returns, /dev:dev
continues in the same turn. Do not stop and wait, and do not ask whether to proceed — that
approval was the gate. Then:

${planHandoff(null)}

Plan mode permits writing exactly ONE file, the plan file, so the phase artifact gates
cannot be satisfied while it is active. Exit first; never route around a gate that is
only temporarily unsatisfiable.

── THE <dev-flow> FOOTER (both branches, before every ExitPlanMode) ──────────
The plan-approval dialog can offer "Yes, clear context …" (settings key
showClearContextOnPlanAccept). Choosing it DENIES ExitPlanMode, clears the conversation,
and re-submits the plan text alone into a fresh context. Nothing you know now survives
that except this file, so end it with:

${DEV_FLOW_FOOTER}

The SessionStart hook injects the run's on-disk state into that fresh context; the
footer is what makes the plan itself say the same thing when there is no session
directory yet, or when the hook is disabled.
</dev-plan-mode-protocol>`;

/**
 * `--resume` is a different invocation: the design is on disk or in the plan being
 * handed over, so entering plan mode again would plan the same thing twice. The full
 * procedure is <resume_protocol> in dev.md — it sits at the top of the command, before
 * Step 0, so it is read while the expansion is fresh. This block only stops the
 * plan-mode protocol from firing over it. The marker above is still written: a resumed
 * run whose next phase is 3 enters plan mode and needs the ExitPlanMode hint.
 */
const fresh = isChild ? CHILD_START : PROTOCOL;
const resumed = isChild ? CHILD_RESUME : RESUME_INVOCATION;

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: command.resume ? resumed : fresh,
    },
  }),
);
