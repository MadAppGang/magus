# Phase 4: Implementation

**Objective:** Implement feature across all stack layers

**Iteration limit:** 2 fix attempts per implementation phase

## Steps

### Step 4.1: Announce the phase
Say, in one line: **Phase 4 — starting.**

### Step 4.2: Read architecture
Read implementation phases from ${SESSION_PATH}/architecture.md

Quick has no architecture.md and no context.json: there is one implementation phase, its
input is the user's request and what Step 0.6 found, and the commands are the ones Step 0.5
detected. The request stands in full in ${SESSION_PATH}/request.md. Leave the skill and loadout blocks out of its prompt.

### Step 4.3: Read detected stack
Read `repo.detected_stack` from ${SESSION_PATH}/context.json. The commands that check the
work live under `commands.*` in the same document — schema at
`${CLAUDE_PLUGIN_ROOT}/skills/context-detection/references/context-schema.md`.

### Step 4.4: Check for outer loop feedback
If outer_iteration > 1:
  Read previous validation feedback from ${SESSION_PATH}/validation/feedback-iteration-{N-1}.md
  Focus implementation on fixing identified issues

### Step 4.5: Implement all phases

REPO is the run's checkout (`<checkout>` in dev.md): both prompts below, and the fix prompts,
name it, with SESSION_PATH as an absolute path. Quality checks run there.

For each implementation phase in architecture:

a. Determine if phases are independent or dependent:
   - Independent: Can run in parallel (different components/layers)
   - Dependent: Must run sequentially (one depends on another)

b. If independent phases:
   Launch in PARALLEL (single message, multiple Tasks). **Route each phase to the agent
   that owns its surface**: a phase whose files are components, screens, styles or themes
   goes to `dev:frontend-developer` (it preloads the design-system guardrails, and
   `agent_loadouts["frontend-developer"]` marks them MANDATORY); every other phase goes to
   `dev:developer`. Each agent receives ITS OWN entry from `context.agent_loadouts` —
   never the other's, and never one flat list.

   Agent: dev:developer
     Prompt: "SESSION_PATH: ${SESSION_PATH}
              REPO: ${REPO} — the checkout of this run: cd there before you write code or run
              a command

              {if ${SESSION_PATH}/architecture.md exists}
              Read architecture: ${SESSION_PATH}/architecture.md
              {end}
              {if ${SESSION_PATH}/context.json exists}
              Read context: ${SESSION_PATH}/context.json
              {end}
              {if ${SESSION_PATH}/codebase-context.md exists}
              CODEBASE: ${SESSION_PATH}/codebase-context.md — the relevant files, the patterns to reuse, the callers affected
              {end}
              {if depth is quick}
              TASK: {the user's request, verbatim, from request.md}
              CODEBASE: {what Step 0.6 found, with file:line}
              {end}

              **DISCOVERED PROJECT SKILLS** (read first - project patterns):
              {for each skill in context.discovered_skills — every project-local skill the detector found; there is no relevance flag}
              - {skill.path} ({skill.name})
              {end}

              **YOUR LOADOUT** (from context.agent_loadouts.developer.read — at most 5,
              chosen for this agent and this task; read them, mandatory first):
              {for each path in context.agent_loadouts.developer.read}
              - {path}{if path in context.agent_loadouts.developer.mandatory} ← MANDATORY{end}
              {end}
              {if context.agent_loadouts.developer.note}
              Note: {context.agent_loadouts.developer.note}
              {end}

              {If outer_iteration > 1}
              PREVIOUS VALIDATION FAILED:
              {feedback from previous iteration}
              Focus on fixing these specific issues.
              {/If}

              Implement phase: {phase_name}
              PRIORITY: Follow discovered project patterns first.
              Create or edit no test files in this phase, even where requirements.md
              or architecture.md asks for tests — Phase 6 writes them blind. Run the
              existing tests only. An existing test that fails because the feature
              intentionally changes behaviour the spec now requires is not fixed here:
              record it under "## Expected test failures" in implementation-log.md,
              with the test, the requirement, and the observed failure.
              Run quality checks before completing.

              Log progress to ${SESSION_PATH}/implementation-log.md, including your
              Assumptions Made and every deviation from architecture.md: append each
              deviation to its "## Decisions changed" section as
              `Phase 4: {was} → {now} — {why}`
              Return brief summary (max 3 lines)"
   ---
   Agent: dev:frontend-developer
     Prompt: "SESSION_PATH: ${SESSION_PATH}
              REPO: ${REPO} — the checkout of this run: cd there before you write code or run
              a command

              {if ${SESSION_PATH}/architecture.md exists}
              Read architecture: ${SESSION_PATH}/architecture.md
              {end}
              {if ${SESSION_PATH}/context.json exists}
              Read context: ${SESSION_PATH}/context.json
              {end}
              {if ${SESSION_PATH}/codebase-context.md exists}
              CODEBASE: ${SESSION_PATH}/codebase-context.md — the relevant files, the patterns to reuse, the callers affected
              {end}
              {if depth is quick}
              TASK: {the user's request, verbatim, from request.md}
              CODEBASE: {what Step 0.6 found, with file:line}
              {end}

              **DISCOVERED PROJECT SKILLS** (read first - project patterns):
              {for each skill in context.discovered_skills — every project-local skill the detector found; there is no relevance flag}
              - {skill.path} ({skill.name})
              {end}

              **YOUR LOADOUT** (from context.agent_loadouts["frontend-developer"].read — at most 5,
              chosen for this agent and this task; read them, mandatory first. The
              design-system guardrails are listed MANDATORY even though you preload them:
              the marker is what the reviewer checks):
              {for each path in context.agent_loadouts["frontend-developer"].read}
              - {path}{if path in context.agent_loadouts["frontend-developer"].mandatory} ← MANDATORY{end}
              {end}
              {if context.agent_loadouts["frontend-developer"].note}
              Note: {context.agent_loadouts["frontend-developer"].note}
              {end}

              {If outer_iteration > 1}
              PREVIOUS VALIDATION FAILED:
              {feedback from previous iteration}
              Focus on fixing these specific issues.
              {/If}

              Implement phase: {phase_name}
              PRIORITY: Follow discovered project patterns first.
              Create or edit no test files in this phase, even where requirements.md
              or architecture.md asks for tests — Phase 6 writes them blind. Run the
              existing tests only. An existing test that fails because the feature
              intentionally changes behaviour the spec now requires is not fixed here:
              record it under "## Expected test failures" in implementation-log.md,
              with the test, the requirement, and the observed failure.
              Run quality checks before completing.

              Log progress to ${SESSION_PATH}/implementation-log.md, including your
              Assumptions Made and every deviation from architecture.md: append each
              deviation to its "## Decisions changed" section as
              `Phase 4: {was} → {now} — {why}`
              Return brief summary (max 3 lines)"
   ---
   ... (one dispatch per parallel phase, each to the agent that owns its surface)

c. If dependent phases:
   Launch sequentially, waiting for each to complete — same routing by surface, same
   per-agent loadout as in (b)

d. After each phase:
   - Verify quality checks passed
   - An expected failure recorded under "## Expected test failures" does not count as a
     failed quality check.
   - If failed: Delegate fix (max 2 attempts). The fix prompt says: "Create or edit no
     test files in this phase, even where requirements.md or architecture.md asks for
     tests — Phase 6 writes them blind. Run the existing tests only. An existing test that
     fails because the spec now requires other behaviour is not fixed: record it under
     "## Expected test failures" in implementation-log.md, with the test, the requirement
     and the observed failure."
   - If still failing: Escalate to user

### Step 4.6: Track implementation progress
Track all progress in ${SESSION_PATH}/implementation-log.md:
- Phase name
- Start/end time
- Files created/modified
- Quality check results
- Issues encountered
- Outer loop iteration number
- `## Decisions changed` — one line per decision that changed, appended when it changes:
  `{phase}: {was} → {now} — {why}` (a plan deviation, an assumption the developer made, a
  retry with a different approach). Phase 8 reports this section to the user.
- A security decision made while building is no log line: write it down as "Writing an entry" in
  `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/security-sitting.md` says
- `## Expected test failures` — one entry per existing test the spec intentionally breaks:
  the test, the requirement, and the observed failure. Phase 6 updates those tests.

At Quick depth, when the developer has finished the whole request and the quality checks passed,
append its report and then the line `Implementation finished` to that file. A resumed run decides
by this line alone whether anything is left to build. The log without it was cut off in the middle.

### Step 4.7: Announce the phase complete
Say, in one line: **Phase 4 — complete**, naming the artifacts you wrote.
Do this only once those files exist. The Stop hook checks for them and reports a
phase started and left half done — it does not block the turn, so a missing artifact
is yours to notice and produce; nothing will hold you to it.

## Quality Gate
All stacks implemented, quality checks pass
