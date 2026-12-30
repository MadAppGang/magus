# Phase 5: Code Review Loop

**Objective:** Multi-model code review with iteration until pass

**Iteration limit:** `innerLoops.codeReview` in ${SESSION_PATH}/iteration-config.json, 3 when absent

## Steps

### Step 5.1: Announce the phase
Say, in one line: **Phase 5 — starting.**

### Step 5.2: Read the limit
```bash
code_review_limit=$(jq -r '(.innerLoops.codeReview // 3)' "${SESSION_PATH}/iteration-config.json" 2>/dev/null || echo 3)
```
The limit is 3 when the file is absent, as it is at Quick depth.

### Step 5.3: Run the code-review step

Run `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/code-review.md`, which owns the models, the
capture, the launch, the ballots and the consolidated review, with:

| Input | Value |
|---|---|
| REPO, BASE | `repoPath` (`<checkout>` in dev.md) and `baselineCommit`, as `bun "${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" show "${SESSION_PATH}"` prints them |
| START | `${SESSION_PATH}/start-state.json`, the snapshot Phase 0 took |
| GATE_DIR | `${SESSION_PATH}/reviews/code-review/iter-<n>`, a new one for each pass |
| INTERNAL | `${SESSION_PATH}/reviews/code-review/claude-internal.md` |
| OUT | `${SESSION_PATH}/reviews/code-review/consolidated.md` |
| GATES | `${SESSION_PATH}/gates.log` |
| MODELS | the reviewers the user's request named, as ids; `none` when it asked for the internal reviewer alone. After a resume take them from `selectedModels` in `${SESSION_PATH}/iteration-config.json`, when `configured` is true: its `models`, or `none` for an empty list. Nobody chose: leave MODELS out |
| LOADOUT | `context.agent_loadouts.reviewer`, when `${SESSION_PATH}/context.json` exists |

Do not `cd`: `SESSION_PATH` is relative to the main worktree. Copy the capture to
`${SESSION_PATH}/code-changes.diff` before the reviewers start: it is an artifact of this phase, and
the one of an earlier pass must not stand beside a new verdict. When step 7 of code-review.md
fixed something, copy its new capture there before the closing line of the finding is written
(`team-gate/SKILL.md`, step 5b, item 4). A `tests/test-results.md` from an earlier
Phase 6 then holds the test run of that repair (`team-gate/SKILL.md`, step 5b, item 2).

With no git repo `baselineCommit` is null, and "With no git repo" in step 2 of code-review.md holds.
Pass no BASE and no START. Write FILES, `${SESSION_PATH}/changed-files.txt`, from the files that
`${SESSION_PATH}/implementation-log.md` names, the deleted ones included; when the log leaves any
out, ask the developer that wrote them. CONTEXT is that log, because it says what changed in each
file. The artifact `code-changes.diff` is then a copy of `files.txt`.

No verdict means stop. The user may go on without one. First close every finding that is still open
in gates.log for `code-review` with `accepted by the user` (`team-gate/SKILL.md`, step 5b, item 4),
then write the decision down:
`bun "${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" skip "${SESSION_PATH}" phase5 "<reason>"`.

### Step 5.4: Review loop
At most `code_review_limit` passes. A review repeated because Phase 6 changed the code starts a
new count.

Once step 7 of `code-review.md` has ended, read
`${SESSION_PATH}/reviews/code-review/consolidated.md` and act on its last `VERDICT:` line: it alone is
the verdict. That step has checked what only one reviewer found
(`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/SKILL.md`, step 5b); what stands under
`### Settled after review` is closed, a CRITICAL included. This phase applies the verdict; only step
5b recomputes it.

- **PASS** → exit the loop.
- **CONDITIONAL or FAIL, with passes left** → first record that this pass, and any test result,
  no longer cover the code. A run interrupted during the fixes then comes back here and not to a later phase:
  `bun "${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" review-again "${SESSION_PATH}"`.
  Then close every finding of `code-review` that is still open in gates.log with `new round`.
  Only then delegate the fixes to the developer agent, in REPO, and run Step 5.3 again as pass
  n+1, with the same REPO, BASE and START and its own capture.
- **The limit is reached and the verdict is still not PASS** → do not run `review-again` yet: a
  pass it marked cannot be accepted any more. Escalate to the user (AskUserQuestion):

  "Code review has reached maximum iterations ({limit}).

   Remaining Issues (without the settled ones):
   - CRITICAL: {count}
   - HIGH: {count}

   Options:
   1. Continue anyway (accept current state)
   2. Allow {limit} more iterations
   3. Cancel feature development
   4. Take manual control"

  On "Continue anyway" first close every finding of `code-review` that is still open in gates.log
  with `accepted by the user`: an open one keeps the phase open. Then, whatever the answer is and
  before you act on it, write it to `${SESSION_PATH}/gates.log` as
  `answer: phase5-review.md, Step 5.4 — <answer>`.

  "Allow more" starts a new round, as above. "Continue anyway" records the user's decision, so a
  later session does not ask again:
  `bun "${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" accept "${SESSION_PATH}" phase5`.

### Step 5.5: Announce the phase complete
Say, in one line: **Phase 5 — complete**, naming the artifacts you wrote.
Do this only once those files exist. The Stop hook checks for them and reports a
phase started and left half done — it does not block the turn, so a missing artifact
is yours to notice and produce; nothing will hold you to it.

## Quality Gate
Review verdict PASS, or one the user accepted.
Required artifacts:
- ${SESSION_PATH}/reviews/code-review/consolidated.md (with verdict)
- ${SESSION_PATH}/reviews/code-review/claude-internal.md
- ${SESSION_PATH}/code-changes.diff (non-empty)

All three are required by `hooks/lib/dev-session-state.ts`: without them the phase does not
count as complete, and the Stop hook reports it without blocking the turn. The internal review
is listed because a phase must not pass on the consolidation alone, and the capture because a
verdict over an empty capture reviews nothing. The `iter-<n>/` directories hold the raw files
behind them.
