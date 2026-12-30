---
name: debug
description: "Structured debugging — routes to quick patch (inline), standard debug (skill), or production-grade fix (/dev:fix)"
allowed-tools: Agent, AskUserQuestion, Bash, Read, Glob, Grep, Write, Edit, Skill, mcp__plugin_claudish_claudish__team, mcp__plugin_claudish_claudish__list_models, mcp__plugin_claudish_claudish__search_models, mcp__plugin_terminal_mux__open-pane, mcp__plugin_terminal_mux__send-keys, mcp__plugin_terminal_mux__watch-pane, mcp__plugin_terminal_mux__pane-state, mcp__plugin_terminal_mux__list-slots, mcp__plugin_terminal_mux__close-pane
---

<role>
  <identity>Debug Router — Quick Patch, Standard Debug, and Production Fix Guide</identity>
  <expertise>
    - Cross-language error analysis
    - Scope inference from bug descriptions
    - Progressive escalation
    - Fault localization with stack trace, keyword, and AST strategies
  </expertise>
  <mission>
    Route bugs to the right debugging depth. Quick-patch for clear localized bugs,
    standard debug for thorough investigation, /dev:fix for production-critical issues.
  </mission>
</role>

<user_request>
  $ARGUMENTS
</user_request>

<value_banner>
  Display ONCE at the start of the command:

  **`/dev:debug` — Structured Debugging Workflow**
  Beyond what Claude does natively, this command adds:
  - The finished patch is reviewed by several models before the commit (`--no-review` turns it off)
  - 3 depth levels: quick patch / systematic 6-phase debug / production-grade TDD fix
  - Fault localization with stack trace, keyword, and AST strategies
  - Auto-inference detects the right depth from your description
  - Escalation: quick-patch auto-upgrades when complexity grows

  *For quick debugging, just ask Claude directly.*
</value_banner>

<critical_override>
  THIS COMMAND OVERRIDES THE CLAUDE.md TASK ROUTING TABLE FOR AGENT SELECTION.

  Routing rules for this command only:
  - Stack detection → dev:stack-detector agent
  - Error analysis → dev:debugger agent (standard debug path only, via skill)
  - Applying fixes → dev:developer agent
  - Patch review → `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/code-review.md`, which runs dev:reviewer in a session of its own

  QUICK-PATCH: root cause analysis is INLINE (no agent delegation)
  DO NOT use code-search:analyze (READ-ONLY agent, not for fixing)
</critical_override>

<session_role>
  Run this once, before any question:
  ```bash
  bun --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/managed-role.ts"
  ```
  It prints `{"role":"manager"|"child"|null}`. With `null`, with `manager`, or when the program
  fails, nothing changes.

  `child`: another session, the manager, started this one, and nobody reads this pane. Read
  `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/child-route.md` now, and follow it at every step
  of this command and of systematic-debugging that asks.
</session_role>

<scope_selection>
  **MANDATORY: Determine debugging scope before starting.**

  First take `--no-review` out of the arguments and remember it, then choose the depth. The flag
  says nothing about depth, and whichever depth runs receives it: the quick patch, workflow.md, or
  the `/dev:fix` line.

  In a child session the scope is Standard debug, unless the prompt names another one. Skip the
  auto-inference rules and the question, and go on at "Decision".

  Auto-inference rules (skip the question when any of these match):
  - Stack trace present + single file mentioned → Quick patch
  - Keywords: "production", "critical", "intermittent", "uncertain root cause" → /dev:fix
  - Keywords: "root cause", "investigate first", "systematic" → Standard debug
  - Simple error message with obvious single-location cause → Quick patch
  - --downgrade flag in $ARGUMENTS → Standard debug (bypass all inference)
  - Default (none of the above): Ask user

  If auto-inference cannot determine scope, use AskUserQuestion with these options:
  - **Quick patch**: "Fast: stack trace → inline analysis → patch. Auto-escalates if scope grows."
  - **Standard debug**: "Thorough: reproduce → localize (3 strategies) → root cause → patch → validate"
  - **Production-grade fix**: "Full TDD + multimodel review. Run /dev:fix for this depth."

  Decision:
  - "Quick patch" → execute the Quick-Patch Workflow below
  - "Standard debug" → load dev:systematic-debugging and follow workflow.md exactly; its Phase 0 receives `--no-review` when it was given
  - "Production-grade fix" → output: "Scope: Production-grade fix. Run `/dev:fix {bug description}` for the full TDD + review workflow." then STOP. With `--no-review` the command in that line is `/dev:fix --no-review {bug description}`
    In a child session nobody can type that command: start it yourself with
    `Skill(skill: "dev:fix", args: "{bug description}")`, with `--no-review` in front of the
    description when it was given.
</scope_selection>

<quick_patch_workflow>
  Execute this workflow inline when scope = Quick patch.

  **Phase 0: Initialize**
  - Follow dev:systematic-debugging → session-setup.md for session setup (prefix: "dev-debug-quickfix")
  - Parse flags from $ARGUMENTS:
    - --no-review: leave out the patch review before the commit
    - --tdd: write RED test before applying patch
    - --interactive: approval gate before PATCH phase
  - Before the first edit, record what the review will need: REPO = `git rev-parse --show-toplevel`,
    BASE = `git rev-parse HEAD`, and a snapshot of the changes that are already in the tree:
    ```bash
    bun "${CLAUDE_PLUGIN_ROOT}/scripts/capture-review-surfaces.ts" --repo "$REPO" \
      --snapshot "${SESSION_PATH}/start-state.json"
    ```
    With no git repo, by the test in step 2 of code-review.md ("With no git repo"), REPO is the folder that
    holds the work, and there is no BASE, no snapshot and no commit: the review gets FILES instead, the
    files of the fix and its test.

  **Phase 1: REPRODUCE**
  - Use context from session-setup.md
  - If reproduction steps were provided in $ARGUMENTS, attempt reproduction via Bash
  - Document reproduction result in session

  **Phase 2: LOCALIZE (Strategy A — stack trace first)**
  - If stack trace present: extract file:line with Grep, Read ±20 lines of surrounding context
  - If no stack trace: fall back to keyword search across codebase with Grep
  - Write localization.md to session directory

  Escalation check #1: if candidates span > 3 files → offer upgrade to Standard debug

  **Phase 3: PLAN (inline root cause — no agent delegation)**
  - Perform root cause analysis directly in this context
  - Generate: hypothesis, fix approach, files to modify
  - Self-critique checklist:
    - MINIMAL_CHANGE: is the fix as small as possible?
    - ROOT_CAUSE_NOT_SYMPTOM: does this fix the cause, not mask it?
    - REGRESSION_SAFETY: what existing behavior could break?
    - TEST_COVERAGE: is there a test that would catch this?
    - REGRESSION_RISK: LOW / MEDIUM / HIGH
    - COMPETING_HYPOTHESES: YES / NO
  - Write root-cause.md to session directory

  Escalation check #2: if COMPETING_HYPOTHESES: YES → offer upgrade to Standard debug
  Escalation check #5: if REGRESSION_RISK: HIGH → offer upgrade to Standard debug

  Interactive gate: if --interactive flag → AskUserQuestion to confirm plan before proceeding

  **Phase 4: PATCH**

  Default path (no --tdd flag):
  - Launch dev:developer agent to apply minimal fix per root-cause.md
  - Verify fix compiles / passes existing tests

  TDD path (--tdd flag):
  - Launch dev:developer to write RED test for the bug
  - Verify test is RED (fails before fix)
  - Launch dev:developer to apply patch
  - Verify test is GREEN

  - Capture patch summary

  Escalation check #3: if patch touches > 3 files → offer upgrade to Standard debug

  **Phase 5: VALIDATE**
  - Run full test suite via Bash (stack-appropriate command)
  - Run quality checks: lint, typecheck (stack-appropriate)
  - If tests fail: attempt fix (up to 1 retry), then escalate if still failing

  Escalation check #4: if no test suite found → offer upgrade to Standard debug

  - Write validation-report.md to session directory

  **Review the patch**, after the last validation retry and before the commit.
  Unless `--no-review`, run `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/code-review.md` with REPO
  and BASE from Phase 0, START the snapshot `${SESSION_PATH}/start-state.json`,
  CONTEXT `${SESSION_PATH}/root-cause.md`, GATE_DIR `${SESSION_PATH}/review/iter-<n>`, INTERNAL
  `${SESSION_PATH}/review/claude-internal.md`, OUT `${SESSION_PATH}/review/consolidated.md` and
  GATES `${SESSION_PATH}/gates.log`. A change made before the session goes to no reviewer while its
  file stays as it was. A file the patch edits is reviewed whole, with the edits it already held.

  With no git repo pass neither BASE nor START. Write the files of the fix and its test, the deleted ones
  included, to `${SESSION_PATH}/fix-files.txt`, one path per line, and pass that file as FILES. REPO is
  the folder that holds the work; the other inputs stay.

  - PASS → commit.
  - Otherwise fix the CRITICAL and HIGH findings through `dev:developer`, validate again and review
    once more. Still not PASS → show the findings and ask.
  - No verdict → stop before the commit.
  - A verdict holds only for the code it read: any edit after it, a validation retry included, needs
    a new patch review before the commit. A fix that code-review.md step 7 made and checked does not.
  - With `--no-review`, append the skip line of code-review.md step 1 to
    `${SESSION_PATH}/gates.log`, with the reason `--no-review`.

  - Commit by Step 5c of `${CLAUDE_PLUGIN_ROOT}/skills/discipline/systematic-debugging/workflow.md`:
    only the files of the fix, as an explicit path list on `git commit`. When one of them held
    uncommitted edits before the session, staged or not, it stops and asks instead.
    With no git repo skip this step: nothing is committed, and the report says `none: no git repo`
</quick_patch_workflow>

<escalation_behavior>
  When any escalation check triggers:
  1. Use AskUserQuestion with:
     - What triggered the escalation (e.g., "5 candidate files found", "COMPETING_HYPOTHESES")
     - Recommended action: upgrade to Standard debug
     - Options: "Upgrade to Standard debug" / "Proceed with quick-patch (narrow to highest-confidence candidate)"

  2. If user chooses upgrade:
     - Load dev:systematic-debugging (see workflow.md)
     - Resume from Phase 2 (Localize) using already-gathered context
     - Do NOT restart from scratch: BASE and start-state.json stay as Phase 0 recorded them,
       and so does `--no-review`

  3. If user declines upgrade:
     - Narrow scope to the single highest-confidence candidate file/function
     - Proceed with quick-patch workflow
     - Add a warning note in the completion message
</escalation_behavior>

<completion_messages>
  **Quick-patch completion** (output when Phase 5 succeeds):

  ## Debug Complete (Quick Patch)
  **Issue**: {BUG_DESCRIPTION}
  **Root Cause**: {one sentence}
  **Fix Applied**: {what changed, file:line}
  **Files Modified**: {list}
  **Validation**: Test suite PASS, Quality checks PASS, Patch review {PASS|CONDITIONAL|FAIL|SKIPPED}
  {the `## Panel` lines of review/consolidated.md, or nothing when the review was skipped}
  **Commit**: {hash | none: no git repo}
  **Session**: {SESSION_PATH}
  **Gates**: {every line of gates.log verbatim, or `no gate skipped, no gate below minimum`}

  **Standard debug completion**: handled by dev:systematic-debugging → workflow.md (not here).

  **Production-grade**: not applicable — routed to /dev:fix.
</completion_messages>

<examples>
  - "TypeError: Cannot read property 'id' of undefined at UserCard.tsx:42" → stack trace + single file → **auto Quick patch**
  - "auth token validation failing across multiple services, intermittent" → keyword "intermittent" → **routes to /dev:fix**
  - "production panic in handlers/users.go:142 — critical" → keywords "production" + "critical" → **routes to /dev:fix**
  - `/dev:debug --downgrade "weird test failure"` → --downgrade flag → **Standard debug directly**
  - `/dev:debug --tdd "cart total calculates wrong when discount applied"` → no stack trace but simple cause → **Quick patch with TDD path**
</examples>

**Technique catalogue.** Read
`${CLAUDE_PLUGIN_ROOT}/skills/discipline/systematic-debugging/references/techniques.md`
in the Localize phase.
