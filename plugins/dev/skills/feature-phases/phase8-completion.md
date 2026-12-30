# Phase 8: Completion

**Objective:** Generate comprehensive report

## Steps

### Step 8.1: Announce the phase
Say, in one line: **Phase 8 — starting.**

### Step 8.2: Check that the run may complete

```bash
bun "${CLAUDE_PLUGIN_ROOT}/scripts/outer-loop.ts" check-can-complete "${SESSION_PATH}"
```

- Exit 0: go on. The line it prints says why: Phase 7 passed, was skipped with a reason, or is
  not part of this depth.
- Exit 1: `${SESSION_PATH}/validation/result.md` is missing or does not say PASS. Write no
  report; go back to Phase 7.

### Step 8.3: Gather all artifacts
Those of the list that this depth writes:
- ${SESSION_PATH}/requirements.md
- ${SESSION_PATH}/validation-criteria.md
- ${SESSION_PATH}/iteration-config.json
- ${SESSION_PATH}/architecture.md
- ${SESSION_PATH}/iteration-*/implementation-log.md (earlier outer iterations, when there were any)
- ${SESSION_PATH}/implementation-log.md
- ${SESSION_PATH}/reviews/code-review/consolidated.md
- ${SESSION_PATH}/tests/test-results.md
- ${SESSION_PATH}/validation/result.md
- ${SESSION_PATH}/validation/screenshot-*.png
- ${SESSION_PATH}/gates.log
- the branch's security decisions: `init`, then `list`, of the program that
  `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/security-sitting.md`, "The program", describes;
  exit 5: "With no git repo" there
- Model performance statistics (if multi-model used)

### Step 8.4: Generate final report
**Before you write the report**, mark the security sitting as pending. A complete report closes
the run, and this mark keeps it open until Step 8.7b removes it:
```bash
META="${SESSION_PATH}/session-meta.json"
jq '.securitySitting = "pending"' "$META" > "${META}.tmp" && mv "${META}.tmp" "$META"
```

Then generate the final report at ${SESSION_PATH}/report.md:

Include:
- Feature summary
- Requirements fulfilled checklist
- Architecture decisions
- Implementation notes (files created, lines added)
- Review feedback summary (consensus analysis if multi-model): the last verdict, its CRITICAL and
  HIGH counts without the settled findings, and how many were settled
- Test coverage and results
- At Full depth: **REAL VALIDATION RESULTS** (with screenshots), or the reason why Phase 7 was
  skipped, and the outer loop iterations used
- Model performance statistics (if applicable)
- Known issues (if any), including the skip and override lines in gates.log and every
  `single finding:` line
- Security decisions that are not approved yet, by id and title, or "None"; after exit 5 in
  Step 8.3, as "With no git repo" says
- Decisions that changed during the run, and why (the "Decisions changed" sections of architecture.md, iteration-*/implementation-log.md and implementation-log.md, in that order)
- Recommendations for next steps

### Step 8.5: Update session-meta.json
Update ${SESSION_PATH}/session-meta.json:
- Record outer loop iterations used

Leave `status` as it is: the run stays open until the security sitting is over (Step 8.7b).

### Step 8.6: Prepare model performance (if multi-model)
If multi-model validation was used, prepare — do not print yet:
- Model performance statistics table
- Historical performance (from ai-docs/llm-performance.json)
- Recommendations for future sessions

They print in Step 8.7, below the four-part report, never ahead of it.

### Step 8.7: Present final summary
Present the summary to the user FIRST, using the `<completion_message>` template in
`commands/dev.md`: its four-part block opens it — **Done**, **How it was checked**,
**Issues**, **Decisions that changed**. Fill the parts from the artifacts gathered in
Step 8.3: the commands and results from `tests/test-results.md` and the validation result,
the skip and override lines and every `single finding:` line from
`${SESSION_PATH}/gates.log`, the security decisions that are not approved yet, and the
"Decisions changed" sections of `architecture.md` (Phase 3), `iteration-*/implementation-log.md`
(earlier outer iterations) and `implementation-log.md` (Phase 4 onward), in that order.
The model performance from Step 8.6, if any, goes below the four-part block.

Print it as text in this same turn, BEFORE any AskUserQuestion call. AskUserQuestion stops
the turn, so the user must already be reading the report when the question appears under
it. Any question comes after the report, through AskUserQuestion where a step names one.

### Step 8.7b: Security sitting
After the summary and before anything is merged:

1. Run `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/security-sitting.md`, "The step". It asks
   nothing when no security decision is waiting. When session-meta.json holds `securityReopened`,
   start at item 7 there, not at 1.
2. When its last `check` passed, or it ended in `Stop`, and only then, remove the mark of
   Step 8.4 and close the run:
   ```bash
   META="${SESSION_PATH}/session-meta.json"
   jq --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      'del(.securitySitting, .securityReopened) | .status = "completed" | .completedAt = $at' "$META" > "${META}.tmp" \
     && mv "${META}.tmp" "$META"
   ```

After a `Stop`, leave out "Merge locally and clean up" below.

### Step 8.8: Worktree cleanup (if applicable)
Right after the summary and the security sitting. If ${SESSION_PATH}/worktree-metadata.json exists,
CALL the AskUserQuestion tool with the four options below. Never ask it as a question in
the text instead: a question in the text gives the user no options to pick, and the cleanup
below runs on the option chosen.
  Use AskUserQuestion:
    question: "Feature complete. What should I do with the worktree?"
    header: "Cleanup"
    options:
      - label: "Create PR from worktree branch"
        description: "Push branch, create PR, keep worktree until merged"
      - label: "Merge locally and clean up"
        description: "Merge to current branch, remove worktree"
      - label: "Keep worktree for now"
        description: "Leave worktree and branch as-is"
      - label: "Discard everything"
        description: "Delete branch and worktree (requires confirmation)"

  Execute chosen option following dev:worktree-lifecycle Phase 6. Commit and push in REPO. A
  local merge, the removal and the branch commands after it run from the original checkout, as
  `<checkout>` in dev.md says.
  A local merge first runs the last `check` of the sitting (its item 7), in REPO. When that is
  not 0, open the run again, do Step 8.7b once more, and merge only when it passed:
  ```bash
  META="${SESSION_PATH}/session-meta.json"
  jq 'del(.completedAt) | .securitySitting = "pending" | .securityReopened = true | .status = "in_progress"' "$META" > "${META}.tmp" \
    && mv "${META}.tmp" "$META"
  ```
  A PR names each security decision that is not approved in its text.

### Step 8.9: Announce the phase complete
Say in one line: **Phase 8 — complete**, naming `report.md`. There are no task-list tools;
the session files are the record.

## Quality Gate
Report generated with the evidence this depth produces.
Required artifact: ${SESSION_PATH}/report.md
