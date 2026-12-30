# What a child session does at a question

A **child** is a session that another session, its **manager**, started for one part of a job.
Nobody reads its pane, so it never calls AskUserQuestion, EnterPlanMode or ExitPlanMode; the
orchestrator's guard refuses the first two. This file says what a child does instead, at every step
of `/dev:dev`, `/dev:fix`, `/dev:debug`, `/dev:release`, `/dev:qa` and `/dev:audit` that asks.

You are a child when `bun --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/managed-role.ts"` prints
`{"role":"child"}`. The command that started this run reads it once, before any question. With any
other role this file does not apply.

## The route

"Route" in the table means these five steps:

1. In a run with a session folder, write the question to `${SESSION_PATH}/waiting.json`, so that
   it survives a cleared context:
   `{"step": "phase5-review.md, Step 5.4", "question": "<text>", "options": ["<option>", …], "to": "<manager session>"}`.
   `step` names the phase file you are in, also when a gate asks. While the file is there, the
   run does not go past that step.
2. Send your manager **one** message with SendMessage: the question, the options, and the option
   you recommend with your reason. Put every question of the step into that one message.
3. Record the wait: `orch-state dep add session:<manager>`, in the full form your child rules give.
4. End the turn. The manager's reply starts the next one.
5. On the reply, run `orch-state dep done session:<manager>` in the same form. Then, in this order:
   write the answer down where a resumed run reads it, delete `waiting.json`, and do the work. One
   exception: for the questions of `phase3-planning.md`, Step 3.10, and `phase5-review.md`, Step 5.4,
   close the open findings first, as that step says, then write the `answer:` line, and only then
   delete `waiting.json`. The
   record is one line in `${SESSION_PATH}/gates.log`, `answer: <step, as in waiting.json> — <answer>`;
   for a plan it is what "Plan approval in a child" says.

Never guess the answer because the reply is slow, and never put the question in your own text.

**"Never asks"** in the table means: take the answer the row gives, say it in one line, and go on.
A value that your prompt names wins over both kinds of row.

## The steps

Files are named without their folder. `dev.md`, `fix.md`, `debug.md`, `release.md`, `qa.md` and
`audit.md` are in `commands/`, the `phase…` files in `skills/feature-phases/`, `team-gate/` in `skills/core/`, and
`systematic-debugging/` in `skills/discipline/`.

| Step | File: heading or tag | A child |
|---|---|---|
| several runs to resume, or a run with no stored depth | `dev.md`: `<resume_protocol>` | route. A run that belongs to a session that is still running: never asks, stops and tells the manager |
| depth, automation, a missing preset | `dev.md`: `<scope_selection>` | never asks: Standard and Autonomous, unless the prompt names others |
| interactive or guided stops | `dev.md`: `<scope_selection>`, the automation levels | route, when the manager's prompt named that level |
| workspace | `phase0-init.md`: Step 0.7 | never asks: the current worktree |
| requirements, validation, limits, tools, models, approval | `phase1-requirements.md`: Step 1a, Step 1b, Step 1c, Step 1d, Step 1f, Step 1.7 | route, all in one message |
| extra research | `phase2-research.md`: Step 2.3 | never asks: decides |
| plan approval, both gates | `phase3-planning.md`: Step 3.4, Step 3.7b, Step 3.8, Step 3.9, Step 3.11 | no plan mode; "Plan approval in a child" below |
| plan review still FAIL at its limit | `phase3-planning.md`: Step 3.10 | route, together with the plan |
| permission mode tip | `phase3-planning.md`: Step 3.12 | never asks: skips the step |
| quality checks still failing | `phase4-implementation.md`: Step 4.5 | route |
| a gate below its minimum | `team-gate/SKILL.md`: The procedure, step 5; `team-gate/code-review.md`: 5. Settle | route, with the same three options |
| the start snapshot of a review is missing | `team-gate/code-review.md`: 2. Capture | route |
| a CLI reviewer stands at a trust question | `team-gate/cli-sessions.md`: §4.7 | route |
| a single-reviewer finding that the check cannot settle | `team-gate/SKILL.md`: The procedure, step 5b | route |
| review limit | `phase5-review.md`: Step 5.4 | route |
| test limit | `phase6-testing.md`: Step 6.6 | route |
| stop another server that holds the test address | `phase7-validation.md`: Step 7.3 | route |
| validation limit, recovery | `dev.md`: `<outer_validation_loop>`, `<outer_loop_escalation>`, `<recovery>`; `phase7-validation.md`: Step 7.9 | route |
| final report | `phase8-completion.md`: Step 8.7; `dev.md`: `<completion_message>` | never asks: prints it, and sends it to the manager at the end |
| security sitting | `team-gate/security-sitting.md`: The step, In a release | sends its entries: "In a child session" there |
| worktree cleanup | `phase8-completion.md`: Step 8.8 | never asks: keeps it, the manager closes it |
| more context for a bug | `fix.md`: `<decision_point>`; `<failure_handling>`, "Cannot reproduce bug" and "LOCALIZE finds 0 candidates" | route |
| `--no-review` given together with `--unanimous` | `fix.md`: step `flag-parsing` | route |
| the options of `--unanimous`, at both gates | `fix.md`: `<critical_constraints>`, and its row in `<failure_handling>` | route, with the same three options |
| Gate A: still not PASS after its second pass | `fix.md`: "Gate A — root cause", and its row in `<failure_handling>` | the single-reviewer step first; what is left: route |
| confirm the plan, `--interactive` only | `fix.md`: `<human_gate>` | route |
| changed files that the developer did not name | `fix.md`: step `4e-capture-diff` | route, all files in one message |
| returns exhausted | `fix.md`: step `5c-regression-handling` | route |
| the patch changed a second time during the checks | `fix.md`: step `5d-compare-patch` | route |
| shorter path after clean checks | `fix.md`: step `5e-downgrade-offer` | never asks: full review |
| more than 3 files in the patch | `fix.md`: `<failure_handling>`, ">3 files changed in patch diff" | never asks: names the files in its report |
| Gate B: a regression, or not PASS | `fix.md`: `<phase number="6" name="REVIEW-B">`, and its rows in `<failure_handling>` | the single-reviewer step first; what is left: route |
| whether the fix is deployed | `fix.md`: `<phase number="8" name="MONITOR">` | never asks: polls nothing, and its report says `Monitoring: pending — not deployed` |
| a file of the fix held earlier edits | `fix.md`: step `git-commit`, and its row in `<failure_handling>`; `systematic-debugging/workflow.md`: Phase 5: Documentation, Step 5c | route, with the same three options |
| release mode | `release.md`: `<authorization>` | never asks: autonomous if the prompt allows a release; otherwise it does not release, and says so to the manager. A production deploy: route |
| a release that depends on unmerged work | `release.md`: `<phase_1_preflight>` | route; the version bump it decides itself |
| a CONDITIONAL review before a release | `release.md`: `<phase_1_preflight>` | never asks in autonomous mode: goes on and lists the findings. When the prompt named the gated mode: route |
| test writer or analyst unavailable | `qa.md`: Phase 1 "Resolve the writer" | route |
| debug scope | `debug.md`: `<scope_selection>` | never asks: Standard debug, unless the prompt names another |
| debug plan, `--interactive` only | `debug.md`: `<quick_patch_workflow>` | route |
| patch review still not PASS after its second pass | `debug.md`: `<quick_patch_workflow>`; `systematic-debugging/workflow.md`: Step 4e | route |
| debug escalation | `debug.md`: `<escalation_behavior>` | never asks: takes the next deeper path and tells the manager |
| root cause confirmed | `systematic-debugging/workflow.md`: Step 2c | route |
| the bug outlives its retries | `systematic-debugging/workflow.md`: Phase 4: Validation | route |
| audit scope | `audit.md`: step `Scope` | never asks when the prompt settles it; otherwise route |
| consent before a review of code or a design that is not the user's own | `audit.md`: step `Route and Dispatch` | route, with the whole text of the question; the prompt that started you is no consent. Until the yes nothing is launched |

## Plan approval in a child

The state is one file in the session folder, `${SESSION_PATH}/plan-approval.json`:

```json
{"schema": 1, "state": "planning", "at": <milliseconds since 1970>}
```

| `state` | Means | On a resume |
|---|---|---|
| `planning` | the plan of this iteration is not ready; a damaged file means the same | at Full, with an `architecture.md` newer than this file, go on from item 3 below, but with a plan-review finding still open in `gates.log` where `dev.md`, `<resume_protocol>`, says for that log; otherwise redo Phase 3 from Step 3.4. Never send an old plan |
| `pending` | the plan is ready and the question went out | wait for the reply, or send the same question again with the same document; do not plan again |
| `approved` | the manager said yes | Phase 4 |

Until it says `approved`, Phase 3 is not complete and you write no code. The sequence:

1. Write `planning`, in place of Step 3.4.
2. Run Steps 3.5 to 3.7 without plan mode. The agents write their files themselves:
   `${SESSION_PATH}/context.json` stands since Phase 0, and the architect writes
   `${SESSION_PATH}/architecture.md`.
3. Write down the security decisions of the design, as item 4 of Step 3.9 says.
4. Run the plan review (Step 3.10) at the depths that have one.
5. Write `pending`, then take the route once, as `phase3-planning.md, Step 3.11`, with the absolute
   path of `architecture.md`, the decisions in it, the review verdict, and every finding that is still
   open, with its severity and its reviewer. This one question stands for Step 3.8 and Step 3.11.
6. On the manager's yes, do items 1 and 2 of Step 3.11. The yes covers the plan and its review, so
   first close every plan-review finding that is still open in `gates.log` with
   `accepted by the user`. Then bring the security entries in line with the plan. When the
   review verdict was FAIL, write the `answer:` line too. Then write `approved`, delete
   `waiting.json` and start Phase 4. On changes, add
   them to `requirements.md` so that a resumed run keeps them, close every plan-review finding that
   is still open in `gates.log` with `new round`, as Step 3.10e does, write `planning` and delete
   `waiting.json`. Only then have the architect revise the document, and go on from item 3.
