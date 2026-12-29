# Phase 3: Multi-Model Planning

**Objective:** Design architecture under plan mode, get it approved, then validate it with multi-model review

**Iteration limit:** Read from ${SESSION_PATH}/iteration-config.json (default: 2)

## Why this phase has two gates

Design happens under **plan mode**, so nothing can be written to the repo while the
architecture is still being argued about. Plan mode permits exactly one write target —
the session's plan file — so during design the agents **return** their work and the
orchestrator stages it there. Step 3.8 is the first gate: you approve a design
before a single file exists.

Everything file-bound runs *after* that gate, because it cannot run before it:

- `claudish team` **requires** a `path` and writes each model's output into it. There is
  no file-free mode. Multi-model review therefore cannot happen inside plan mode.
- `dev:qa-engineer` may read `architecture.md` and nothing else (see
  `<test_independence>` in `dev.md`). That file is the isolation boundary that keeps
  tests black-box, so it has to exist as a file.
- `phase-completion-validator.ts` refuses to mark this phase complete until
  `architecture.md`, `reviews/plan-review/consolidated.md` and
  `reviews/plan-review/claude-internal.md` all exist at their required sizes.

The second gate (Step 3.11) is the existing consensus gate, unchanged.

## Steps

### Step 3.1: Announce the phase
Say, in one line: **Phase 3 — starting.**

### Step 3.2: Read iteration config
```bash
plan_revision_limit=$(cat ${SESSION_PATH}/iteration-config.json | jq -r '.innerLoops.planRevision')
```

### Step 3.3: Check for outer loop feedback
If outer_iteration > 1:
  Read previous validation feedback from ${SESSION_PATH}/validation/feedback-iteration-{N-1}.md
  Include in architect prompt: "Previous validation failed: {feedback}"

### Step 3.4: Enter plan mode

**In a child session** (the role `child`, read once when `/dev:dev` started) there is no plan
mode and no approval dialog. Follow the sequence in
`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/child-route.md`, "Plan approval in a child". It
names the steps below that a child runs, and replaces Steps 3.4, 3.7b, 3.8, 3.11 and 3.12.
Every other session goes on here.

Call **EnterPlanMode**.

This requires the user's consent, which is the point — from here until Step 3.8 the
session cannot modify the repo. Note the plan file path from the plan-mode system
message; Steps 3.6 and 3.7 write to it, and `ExitPlanMode` reads it.

If the user declines plan mode, skip to Step 3.9 and run the phase file-based as
before. Declining is a valid choice, not an error — say so and continue.

### Step 3.5: Launch stack-detector agent (in-context)
Prompt: "SESSION_PATH: ${SESSION_PATH}

         Detect ALL technology stacks AND discover real project skills.

         1. Detect stacks from config files (package.json, go.mod, etc.)
         2. **DISCOVER REAL SKILLS** in:
            - .claude/skills/**/SKILL.md
            - Enabled plugins from .claude/settings.json
            - .claude-plugin/*/skills/**/SKILL.md

         3. Resolve the task from ${SESSION_PATH}/requirements.md and build a
            per-agent loadout for the agents this feature will dispatch.

         {If in a child session}
         Write the complete context.json v2 document to ${SESSION_PATH}/context.json and
         return it as your final message.
         {Else}
         **Plan mode is active — do NOT write context.json.**
         Return the complete context.json v2 document as your final message instead.
         {/If}"
Output: returned JSON, held in orchestrator context

### Step 3.6: Display discovered skills
From the returned JSON, identify auto-loaded skills. Display to orchestrator:
```
Discovered Skills ({count}):
{for each skill}
- {name} ({source}) - {description}
  Auto-loaded: {if matches feature keywords}
{end}
```

### Step 3.7: Launch architect agent (in-context)
Prompt: "SESSION_PATH: ${SESSION_PATH}

         Read requirements: ${SESSION_PATH}/requirements.md
         Read research: ${SESSION_PATH}/research.md (if exists)
         Read validation criteria: ${SESSION_PATH}/validation-criteria.md

         DETECTED CONTEXT (from stack-detector, no file on disk yet):
         {returned JSON from Step 3.5}

         **DISCOVERED PROJECT SKILLS** (read these first - project-specific patterns):
         {for each skill in discovered_skills — every project-local skill the detector found; there is no relevance flag}
         - {skill.path} ({skill.name} - {skill.description})
         {end}

         **ARCHITECTURE** {if architecture is not null}:
         - {architecture.read[0]}  ← MANDATORY
         Recommendation: {architecture.recommendation} — {architecture.why}
         {end}

         **YOUR LOADOUT** (from agent_loadouts.architect.read):
         {for each path in agent_loadouts.architect.read}
         - {path}{if path in agent_loadouts.architect.mandatory} ← MANDATORY{end}
         {end}

         {If outer_iteration > 1}
         PREVIOUS VALIDATION FAILED:
         {feedback from previous iteration}

         Fix the issues identified above.
         {/If}

         Design architecture for this feature.
         **Priority**: Follow discovered skill patterns first, then bundled skills.

         Include: component structure, data flow, API contracts,
         database schema (if applicable), testing strategy, implementation phases.

         {If the session role is manager}
         End with a `## Child tasks` table, | Part | Repo | Depends on | Contract |: one row
         per part that a child session will build, in the order they start. The contract is
         what the other parts rely on: names, types, messages, versions. With no such part,
         write `None` under the heading.
         {/If}

         {If in a child session}
         Write the complete architecture document to ${SESSION_PATH}/architecture.md and
         return a brief summary.
         {Else}
         **Plan mode is active — no output path is given, so do NOT call Write.**
         Return the complete architecture document as your final message.
         {/If}"

Except in a child session, write the returned document into the plan file, under a
`## Architecture` heading.

### Step 3.7b: End the plan file with the `<dev-flow>` footer

The approval dialog can offer **"Yes, clear context …"** (settings key
`showClearContextOnPlanAccept`). Choosing it denies `ExitPlanMode`, clears the
conversation, and re-submits the plan text alone into a fresh context. That context has
never heard of this run; the footer is how the plan itself tells it. Append, filled in:

```
<dev-flow>
This plan is Phase 3 of a /dev:dev run. Do not implement it directly — resume the
pipeline first: Skill(skill: "dev:dev", args: "--resume {SESSION_ID}")
session:      {SESSION_ID}
session_path: {SESSION_PATH}
feature:      {feature name}
depth:        {quick|standard|full}
automation:   {interactive|guided|autonomous}
plan_file:    {this file's path}
next:         Phase 3 Step 3.9 — write this plan to architecture.md, then continue
</dev-flow>
```

The plan-mode protocol hook carries the same template, so it is present even when this
file was never read. Write it once, after the `## Architecture` section, before every
`ExitPlanMode` call — a revised plan keeps it at the end.

### Step 3.8: GATE 1 — ExitPlanMode

Call **ExitPlanMode**. The user approves or rejects the staged design.

If the user approves with **"Yes, clear context …"**, this conversation ends here and
nothing below runs in it. The `SessionStart` hook (`hooks/resume-after-clear.ts`)
injects the run's on-disk state into the fresh context, the plan arrives with its
`<dev-flow>` footer, and `/dev:dev --resume` picks up at Step 3.9 — which is why 3.9
must be able to run from the plan text alone.

If rejected with feedback, stay in plan mode, re-run Step 3.7 with the feedback, and
call ExitPlanMode again. Count these against `plan_revision_limit`.

Nothing below this line runs until the design is approved.

### Step 3.9: Materialise the approved design

Now that writes are permitted again, persist what was approved (a child has both files already
and runs only the paragraph about security decisions):

- `${SESSION_PATH}/context.json` ← the JSON returned in Step 3.5
- `${SESSION_PATH}/architecture.md` ← the `## Architecture` section of the plan file

These are the same files, with the same content, that this phase has always produced.
Everything downstream — Phase 4, `dev:qa-engineer`, the completion validator — is
unchanged and does not know planning happened under plan mode.

Write down every security decision the design makes that the file does not hold yet, as "Writing an entry" in
`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/security-sitting.md` says.

At Standard depth Phase 3 ends here: when `${SESSION_PATH}/plan-approval.json` exists, set its
`state` to `approved` now. At Full, Step 3.13 does it, after the review of this plan.

### Step 3.10: Multi-model plan review (P1b — READ FROM CONFIG, NO RE-ASKING)

Read model selection from ${SESSION_PATH}/iteration-config.json:
```bash
selected_models=$(cat ${SESSION_PATH}/iteration-config.json | jq '.selectedModels')
```

claudish is present when the `mcp__plugin_claudish_claudish__team` tool is registered in
this session — the tool, never the binary on PATH. Without claudish, Step 1f may have
stored ids for the CLI route; this gate has no CLI route, so those ids do not make a
panel here.

- `selectedModels.configured = true`, `selectedModels.models` non-empty AND the `team`
  tool is registered → externals run beside the internal review. Display:
  "Using pre-configured models: {model list}".
- Otherwise → internal review only. If models were configured but claudish is absent,
  say so once. The internal review runs regardless; it is never optional. The skip is
  one line in `${SESSION_PATH}/gates.log`, `gate skipped: plan-review — claudish absent`
  or `gate skipped: plan-review — MODELS none`, which `dev.md` writes right after Step 1f
  ("Complete the run record"); append it here only when `gates.log` carries no
  `gate skipped: plan-review` line yet, so the gate keeps one. The line is repeated in
  the completion message; silence about a skipped gate is a defect
  (`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/SKILL.md`, step 6).

**The plan-review rule.** This phase owns its own verdict rule, because a plan has no
code reviewer's thresholds to borrow — the architect's output is a design, not a diff:

> FAIL: any CRITICAL · CONDITIONAL: any HIGH · PASS: otherwise

It is stated here, quoted to every reviewer in the brief, and quoted to the aggregator
on `THRESHOLDS:`. Do not substitute `dev:reviewer`'s thresholds — those count HIGHs on
a code-review scale that no plan reviewer was asked to use.

  a. Write the brief to `${SESSION_PATH}/reviews/plan-review/prompt.md`. Every reviewer,
     internal or external, gets this same text:

     ```
     Review the architecture at ${SESSION_PATH}/architecture.md against
     ${SESSION_PATH}/requirements.md and ${SESSION_PATH}/validation-criteria.md.
     Report findings; do not redesign.

     Grade every finding:
     - CRITICAL: the design cannot satisfy a requirement or validation criterion,
       or carries a security, data-loss or data-integrity flaw
     - HIGH: a component boundary, contract or data-flow decision that will produce
       wrong behaviour or force a rewrite during implementation
     - MEDIUM: a gap or ambiguity implementation will have to resolve on its own
     - LOW: naming, structure, presentation

     For each finding: **Location** (the section of architecture.md), **Problem**,
     **Why problematic**, **Impact**, **Suggestion**. Group them under
     `### CRITICAL Issues (n)`, `### HIGH Issues (n)`, `### MEDIUM Issues (n)`,
     `### LOW Issues (n)`, then `### Positive Observations`, then
     `### Verdict Details` with the four counts.

     Open the review with `## Plan Review: {feature}` and a `**Verdict**:` line
     computed by the plan-review rule — FAIL: any CRITICAL · CONDITIONAL: any HIGH ·
     PASS: otherwise.

     This is READ-ONLY analysis. Do not modify any files.
     ```

  b. Launch the internal review, foreground — and, when externals run, the `team`
     call in the SAME message:

     Agent(
       subagent_type: "dev:architect",
       run_in_background: false,
       description: "Review the architecture",
       prompt: "{the brief from step a, verbatim}
                Write the review to ${SESSION_PATH}/reviews/plan-review/claude-internal.md
                and return a brief summary."
     )
     ---
     claudish team(mode="run", task_type="plan-review", path=${SESSION_PATH}/reviews/plan-review,
       models=[{model1}, {model2}, ...],
       efforts=<per model, from the `planning` column — claudish:claudish-usage, "Reasoning effort per model">,
       input_file=${SESSION_PATH}/reviews/plan-review/prompt.md,
       require_pattern="\*\*Verdict(?:\*\*:|:\*\*)\s*\*{0,2}(PASS|CONDITIONAL|FAIL)\b",
       min_output_bytes=400)

     `require_pattern` is the line the brief mandates, so a slot that exited 0 with a
     shapeless response is reported FAILED rather than entering the count as a reviewer
     that found no issues — which reads as agreement. `min_output_bytes` floors the rest.

     Pass `input_file` ONLY — never `input` beside it. The pair is rejected with
     `Pass input_file or input, not both`; on that exact error retry once with
     `input_file` alone. Any other error is a panel with 0 ballots (step c).

  c. Externals only: this gate is **plan-review**, `MIN_BALLOTS` = 2 when N ≥ 3,
     otherwise N. Read `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/SKILL.md` and follow
     its steps 2-5: `run` returned as soon as it started the slots, so poll
     `claudish team(mode="status", path=${SESSION_PATH}/reviews/plan-review)` until no
     slot in `models` has `state === "RUNNING"` (bounded; `idle_seconds_by_slot` and
     `activity_by_slot` tell a slow build apart from a wedged slot), then read every
     `response-<slot>.md` and count ballots. A backgrounded call is unknown until polled.
     **Ballots below `MIN_BALLOTS` is GATE NOT MET**: append the `gate not met:` line to
     `${SESSION_PATH}/gates.log`, do not consolidate, and stop with the skill's three
     options. Requires claudish >= 8.0.0.

  d. Consolidate. `consolidated.md` is a required artifact of this phase. Count the
     reviews that completed first — step c already stopped the run if the panel fell
     below its minimum, so what reaches here is a met gate, full or partial.

     **One review** (no externals ran, or every slot failed) — do not dispatch
     `dev:aggregator`; aggregating one review can only subtract from it. Copy
     `claude-internal.md` to `consolidated.md` unchanged, then append a blank line and
     `VERDICT: <word>`, the word being the review's own `**Verdict**:` checked against
     the plan-review rule. If externals were launched, list each slot that did not
     complete, and why, directly above the `VERDICT:` line.

     **Two or more reviews** — dispatch `dev:aggregator`, foreground. Never inline,
     never the architect:

     Agent(
       subagent_type: "dev:aggregator",
       run_in_background: false,
       description: "Consolidate plan reviews",
       prompt: "REVIEWS: ${SESSION_PATH}/reviews/plan-review/claude-internal.md
                ${SESSION_PATH}/reviews/plan-review/response-<slot>.md   (one line per slot that completed)
                THRESHOLDS: FAIL: any CRITICAL · CONDITIONAL: any HIGH · PASS: otherwise
                OUTPUT: ${SESSION_PATH}/reviews/plan-review/consolidated.md
                Compute the verdict line from your counts against THRESHOLDS.
                You are given reviews, never code. Do not review."
     )

     Either way `consolidated.md` ends in `VERDICT: PASS|CONDITIONAL|FAIL` — the words
     this phase's rule names. Step e reads it.

     Before step e, run the single-reviewer finding step:
     `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/SKILL.md`, step 5b. When its fix changes a
     decision of the plan, record it under `## Decisions changed` as step e says.

  e. Read the last `VERDICT:` line. Once step 5b has ended, it alone is the verdict; what stands under
     `### Settled after review` is closed, a CRITICAL included. If FAIL:
     - Launch the architect to revise the plan, telling it to keep the `## Decisions changed`
       section of architecture.md as it is and only append to it, never rewrite it
     - Append each decision the revision changed to a `## Decisions changed` section at the
       end of ${SESSION_PATH}/architecture.md, one line each:
       `Phase 3: {was} → {now} — {why}`. Phase 8 reports this section to the user. Not
       implementation-log.md: that file existing is what marks Phase 4 as started.
     - Re-run steps a-d (max plan_revision_limit iterations total)
     - If still FAIL after the limit: escalate to the user, and write the answer to
       `${SESSION_PATH}/gates.log` as `answer: phase3-planning.md, Step 3.10 — <answer>`

### Step 3.11: GATE 2 — consensus approval

**PRESET CHECK:** If `./dev-preset.json` exists in cwd and has `automation: "autonomous"` AND the last `VERDICT:` line of `consolidated.md` is not FAIL, skip this widget and auto-approve. Read the preset now if you haven't already this session. If the verdict is FAIL, still escalate to user (autonomous mode doesn't override a critical finding).

Use AskUserQuestion to present the consolidated review — its last verdict, the
counts without the settled findings and how many were settled, with consensus levels when
externals ran.
Options:
1. Approve plan and proceed
2. Request specific changes
3. Cancel feature development

### Step 3.12: Offer to raise the permission mode

Implementation is about to start, and it is edit-heavy. Tell the user once, in one
line, that they can raise the permission mode before Phase 4:

> Plan approved. Phase 4 writes a lot of files — **shift+tab** cycles the permission
> mode if you want to stop approving each edit.

**Suggest it, never set it.** A plugin cannot raise the mode for the user:
`setMode: "bypassPermissions"` is rejected outright unless the session was launched
with `--allow-dangerously-skip-permissions`, and `auto` depends on gates this command
cannot see. The shift+tab cycle from `default` is `acceptEdits → plan → bypassPermissions
(if available) → auto (if available)`, so the user always has a one-keystroke path and
keeps the decision.

### Step 3.13: Announce the phase complete
First compare the security entries with the final architecture.md: a decision that the review changed
gets its entry changed, and a new one gets an entry. Then, when `${SESSION_PATH}/plan-approval.json`
exists, set its `state` to `approved` (a child did both on its manager's yes).
Say, in one line: **Phase 3 — complete**, naming the artifacts you wrote.
Do this only once those files exist; the Stop hook verifies them and reports
if a phase was started and left half done.

## Quality Gate
Design approved at Step 3.8 AND plan approved by consensus AND user. In a child session,
`plan-approval.json` says `approved` instead.
Required artifacts:
- ${SESSION_PATH}/architecture.md
- ${SESSION_PATH}/reviews/plan-review/consolidated.md
- ${SESSION_PATH}/reviews/plan-review/claude-internal.md
