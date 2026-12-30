---
name: team-gate
description: "Runs a multi-model review gate to a verdict: start the claudish team panel with input_file only, poll until settled, read every ballot, apply the minimum ballot count, log every skip. Use at any plan-review, code-review, verify or fix gate."
disable-model-invocation: true
---

# Team gate: a gate is passed when its ballots have been read

The 2026-09-12 transcript audit (`ai-docs/dev-workflow-gate-audit-2026-09-12.md`) found
that a `team` run returning `{"started": true}` was being treated as the gate
passing, that panels which came back `partial` (`1/4`, `2/5` succeeded) were treated as
complete, and that gates were skipped without a word. This procedure closes all three.
Every gate site follows it: `/dev:dev`'s plan review, `/dev:fix`'s root-cause gate, and the
code-review step (`code-review.md` beside this file) that `/dev:dev`, `/dev:fix`, `/dev:debug`,
`/dev:release` and `/dev:audit` run. None restates it.

## The minimum ballot table

`N` is the number of external models chosen for the gate: every slot launched, plus every id
that did not resolve or launch, which counts as a failed slot. A **ballot** is an external slot
whose `status` state is `COMPLETED` and whose `response-<slot>.md` matched
`require_pattern`. FAILED, EMPTY, SHAPE_MISMATCH, not ended at the poll ceiling, and never-started
slots are not ballots. Count both by slot identity: walk the slots map, leave out the id
`slots.internal`, and count the rest — never derive either from the summary's `succeeded`,
which includes the internal slot when it completed and omits it when it failed.

| Gate | Where | `MIN_BALLOTS` |
|---|---|---|
| plan-review | `/dev:dev` Phase 3 Step 3.10 | 2 when N ≥ 3, otherwise N |
| code-review | the code-review step, whoever runs it | as `code-review.md` step 5 |
| verify | any verification panel (`verify*` session dirs) | 1 |
| fix-gate | `/dev:fix` gate A, the root cause | as `code-review.md` step 5 |
| security | the security sitting, `security-sitting.md` | as `code-review.md` step 5 |

The plan review's internal voter, `dev:architect` at `/dev:dev` Phase 3, is dispatched
through the Agent tool and is never a ballot in this count: it is always required, is not
covered by `require_pattern`, and the phase's own rule says what a missing internal report
means.

## The internal slot

The internal code reviewer runs in a session of its own — the `internal` slot of the
gate's `team()` call, a CLI session, or, in a nested claudish child only, a foreground
subagent. Which one is decided once per phase by
`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/cli-sessions.md`, "the review-session routes";
read it before the first gate of a phase.

- **Copy on COMPLETED only, after every slot has ended.** Copy
  `response-<slots.internal>.md` to the site's internal path only when that slot is
  `COMPLETED` and matched `require_pattern`, then compare the two with `cmp -s`: when they
  differ, the internal review failed. Delete the internal path before the panel starts, so
  an earlier iteration's copy never stands in.
- **A failed internal slot is re-run once**, alone: `team(models=["internal"], …)` in a
  fresh sub-path `<gate dir>/internal-retry/`, or one CLI session. A second failure
  is **GATE NOT MET** — append
  `gate not met: <gate> — internal reviewer failed twice: <reason>` and stop with the
  options in step 5.
- **A slot that failed at a dialog is not retried**: FAILED `launch` on Claude Code's
  bypass warning, or FAILED `trust` without the user's yes (`cli-sessions.md` §4.7). The dialog
  shows again on every launch, so it counts as that second failure at once. The report names the
  dialog and the directory, and offers claudish as the other route.
- **A `timeout` is not re-run either.** An internal CLI session still working at the
  45-minute cap (`cli-sessions.md` §4.7) is FAILED `timeout`; a re-run meets the same cap
  on the same diff, so it counts as the second failure at once, and the report names the
  cap and suggests a narrower `TARGET:` or the claudish route. A `stalled` session — idle
  for 5 minutes with no OUTPUT — is re-run once like any other failure.
- **Never twice on `REVIEWS:`.** The internal path stands for the internal review; list
  `response-<slot>.md` for each external slot that completed and never
  `response-<slots.internal>.md`. "One review" and "two or more reviews" count distinct
  reviewers.

## The procedure

**1. Start with `input_file` only.** Write the brief to `<path>/prompt.md` (or the gate's
named input file) and call:

```
team(mode="run", path=<gate dir>, models=[...], input_file=<gate dir>/prompt.md,
     task_type=<the site's task_type>,
     efforts=<per model, from the site's column — claudish:claudish-usage, "Reasoning effort per model">,
     require_pattern=<the line the brief mandates>, min_output_bytes=400, agent=<if any>)
```

Each gate site passes its own `task_type`, and takes its `efforts` from the column of the
live **Recommended effort by task type** table that matches it:

| `task_type` | Column |
|---|---|
| `plan-review` | `planning` |
| `code-review` | `code_review` |
| `root-cause-review` | `debugging` |

A re-run of a failed slot passes the same `task_type` and the same `efforts`.

Never pass `input` beside `input_file`. The tool rejects the pair with
`Pass input_file or input, not both`, and the audit counted 32 gate calls lost to exactly
that. If the tool_result carries `is_error` with that text, retry ONCE with `input_file`
alone and nothing else changed. Any other error, or a second failure: the panel has
0 ballots. Record the error text and go to step 5.

**2. `started` is not a result.** The `run` response holds a `slots` map and nothing
else. Keep the map; it addresses the files in step 4.

**3. If Claude Code backgrounds the call** (the tool_result says the call exceeded the
120-second limit and was moved to a task), wait for the task notification. A notification
that carries a `TEAM_RESULT` block is a settled-status shortcut; one that carries none
tells you nothing. In both cases still run steps 4 and 5. Backgrounded is unknown until
polled.

**4. Poll, then read.** Call `team(mode="status", path=<gate dir>)` until every slot is
COMPLETED, FAILED, TIMEOUT, CANCELLED, EMPTY or SHAPE_MISMATCH. A slot at `AWAITING_DIALOG`
waits at a Claude Code dialog and will not go on by itself: handle it by
claudish:claudish-usage, "Dialogs", then go on polling. Bound the loop by wall clock (10 minutes is the
default ceiling for a review panel; a gate may state its own). Use `idle_seconds_by_slot`
with `activity_by_slot` to tell a slot running tests from a wedged one; cancel a wedged
slot with `team(mode="cancel", path, slot)` rather than waiting on it. When settled, read
every `response-<slot>.md` named by the `slots` map. A ballot is read from that file, never
from the `run` response and never from memory of what a model usually says.

**5. Count ballots against `MIN_BALLOTS`.**

- **ballots ≥ MIN_BALLOTS, all slots succeeded** — gate met. Proceed to step 5b.
- **ballots ≥ MIN_BALLOTS, some slots failed** — gate met on a partial panel. Proceed to step 5b, but
  list every failed slot and its `error.reason` in the gate's report and directly above
  the `VERDICT:` line of `consolidated.md`. A partial panel is never reported as a full one.
- **ballots < MIN_BALLOTS** — **GATE NOT MET.** Do not consolidate, do not compute a
  verdict, do not continue to the next phase. In the code-review step, when the internal
  report is complete and the user chose to proceed on the ballots in hand, consolidate once.
  Without a complete internal report that option is not offered. Append to `${SESSION_PATH}/gates.log`:

  ```
  gate not met: <gate> — <ballots>/<N> ballots, minimum <MIN_BALLOTS>; failed: <slot>=<reason>, ...
  ```

  then stop and ask (AskUserQuestion) with exactly these options: re-run the failed
  slots; proceed on the ballots in hand (the choice is recorded in `gates.log` as
  `gate override: <gate> — user accepted <ballots>/<N>`); stop the run. A
  child routes this question to its manager (`child-route.md`), and a manager asks the user,
  whatever the automation level. Only an `automation: autonomous` run with neither role, or a
  preset with no answer for this widget, stops with GATE NOT MET as the reason; a gate is the
  one thing autonomy does not skip.

**5b. Single-reviewer finding.** When exactly one reviewer rejects, or nobody rejects and
exactly one holds CRITICAL or HIGH findings, those points are checked in the code before
anybody acts on them. They are neither followed nor outvoted. When nobody rejects, two reviewers
with one HIGH finding each are not this case: the gate's own rule stands. The step runs at the
gates plan-review, code-review, fix-gate-A and fix-gate-B, once the gate is met: item 1 opens the
findings before the report gets its verdict, and the rest follows once the report is written, but
**before** the phase acts on the verdict, also when that verdict is PASS. No other
gate runs it, and `/dev:fix --unanimous` switches it off. The code-review step runs it for every
caller (`code-review.md` step 7).

Let the program decide whether it applies:

```bash
bun --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/review-verdict.ts" single \
  --approve <A> --reject <R> --abstain <X> --severe-from <S> [--unanimous]
```

- **A, R, X** count every reviewer whose report is complete, the internal one included, each by
  the verdict of its own report. PASS counts as approve and FAIL as reject. CONDITIONAL counts as
  reject too, except at plan-review, where it counts as abstain. A failed review counts nowhere.
- **S** is the number of reviewers whose own report holds a CRITICAL or HIGH finding.

`{"single":false}`: the gate's own rule stands; go on with it. One thing is still checked: at
fix-gate-B, without `--unanimous`, a CRITICAL or HIGH `Regression:` finding that only one report
holds. `{"single":true}`: take every CRITICAL or HIGH finding that has exactly one source,
whichever reviewer that is, the internal one included. A point that two reviewers raised is not
taken: it stays open under the gate's own rule.

With fewer than two complete reviews nothing is taken, a `Regression:` finding included: one
reviewer alone is no outlier, and the caller's own fix and review loop stands.

The log of this step is the caller's GATES where `code-review.md` runs it, and
`${SESSION_PATH}/gates.log` otherwise. For each finding taken:

1. Append `single finding open: <gate> — <finding>` to that log, on one line. All these lines
   are written **before** the consolidated review gets its `VERDICT:` line; `code-review.md` does it
   in its step 6. A finding that is already open in gates.log, from a run that was interrupted, gets
   no second line. Once the review is written, check each one in the code; at plan-review, in the
   plan and the code the plan names.
2. **Not real:** say what proves it. **Real:** fix it, then run that gate's checks once, with
   no new reviewers. It is settled only when they pass. While they fail, repair and run them
   again, for at most the gate's own number of rounds, then ask the user as that gate does at its
   limit. Until they pass the gate is not passed, whatever its verdict line says. In
   `/dev:fix` a test that now fails goes to Step 5c.

   | Gate | Fixed by | Checks |
   |---|---|---|
   | plan-review | the architect, in `architecture.md` | the changed contract is read against the finding |
   | code-review | the developer | a new capture with the same inputs (in `/dev:dev` those of Step 5.3), then the project's tests, types and lint |
   | fix-gate-A | the debugger, who corrects `root-cause.md` | the evidence the finding asks for is reproduced |
   | fix-gate-B | the developer | Step 4e again, then Steps 5a and 5b of `/dev:fix` and the comparison in Step 5d |

   The repair at fix-gate-B never deletes `patch-review.md` or `patch-review-internal.md`: they are
   the review it settles.

   At code-review, when `${SESSION_PATH}/tests/test-results.md` exists, it describes the code before
   the repair. The test run of the repair becomes its new content: run it by "Run tests" in
   `${CLAUDE_PLUGIN_ROOT}/skills/feature-phases/phase6-testing.md`, Step 6.5, which deletes the old
   result first and writes the `Status:` line last.

   `/dev:audit` and `/dev:release` change no code at this point: there a real finding is not
   fixed, it stays open and counts.
3. When the fix would change a decision the user made, or the check settles nothing either
   way, ask the user. The finding stays open until the answer. `/dev:audit` and `/dev:release` do
   not ask: the finding stays open and their own rule applies. At fix-gate-B ask with the options
   that Gate B of `/dev:fix` has for this finding. The answer is Gate B's answer too: it is not
   asked twice.
4. Save the result, then close the finding. Its closing line is the last thing written for it, so an
   interrupted run never goes on from a result that was not saved:

   a. Record the settled findings, those fixed or not real, in the consolidated review. Write one line
      for each to a file,
      `- <severity> <finding> [<reviewer>]: <fixed|not real>, <file:line>, <check and result>`.
      Then run the program once, with the counts of the consolidated review **minus** the settled
      findings. `--gate` is `plan` at plan-review and fix-gate-A, and `code` at the other two:

      ```bash
      bun --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/review-verdict.ts" settle --file <the consolidated review> \
        --gate <plan|code> --critical <N> --high <N> --lines <the file with the lines>
      ```

      It adds `### Settled after review` and replaces the last `VERDICT:` line. The reviewers'
      own text and counts stay. Exit 1: nothing was written; repair what it names and run it
      again, and never edit the verdict by hand. The phase then reads the last `VERDICT:` line
      as always, so a run whose only blocker is settled goes on with no new round.
   b. At code-review in `/dev:dev`, copy the newest capture of this pass to
      `${SESSION_PATH}/code-changes.diff`.
   c. Close each finding with one more line in the same log, the finding in the same words:

      ```
      single finding: <gate> — <reviewer>: <finding>; <fixed|not real>: <file:line>
      ```

   After an interruption repeat the step. On a resumed run a repair may have begun before the
   interruption. Before you close any open finding, run the checks of its gate from the table above,
   also when the finding now looks not real; at code-review and fix-gate-B that starts with a new
   capture. When the new capture differs from the one the reviewers read, judge each open finding
   against that difference before you call it not real.

   A finding that already stands under `### Settled after review` is not settled again: after those
   checks and after b, which may run twice, it gets only its closing line. An opening line that
   already has its closing line gets no second one.

   Every opening line gets exactly one closing line, however the finding ends. When it was neither
   fixed nor shown to be not real, the last part is one of these:

   | Last part | When |
   |---|---|
   | `accepted by the user` | the user takes it as it is, or goes on without this gate. Write it before that decision is recorded anywhere else |
   | `new round` | the gate runs again, or the work goes back to an earlier step. Write it at the latest before the next reviewers start |
   | `left open` | it stays open in `/dev:audit` or `/dev:release`, or the user stops `/dev:fix` or `/dev:debug` here |

   Only when the user stops `/dev:dev` here is nothing written: the finding is still open, and a
   resumed run comes back to it.

   Example: two reviewers of a patch name the same HIGH regression, and one of them also names
   another HIGH. The first point is shared, so it is not taken and still blocks.

**6. Skipping is written down.** Whenever a gate does not run its external panel — internal
only by choice, claudish absent at a gate with no CLI route (plan-review), `--no-review`, a
downgrade offer accepted — append one line to `${SESSION_PATH}/gates.log` at the moment the decision is made:

```
gate skipped: <gate> — <reason>
```

One line per gate, with one reason. Reasons are short and literal: `MODELS none`,
`preset review_models empty`, `claudish absent` and `depth <depth>` (plan-review only),
`--no-review`, `downgrade accepted`. When the
code-review step runs with the internal reviewer alone, `code-review.md` step 1 writes its
line, and no caller writes a second one. An id that did not resolve is not a skip: it is a
failed slot, listed in the gate's report. With `--no-review` nothing runs; in the other
cases the internal reviewer still does, and only the external panel is skipped. Which route ran is its own line, `gate route: …`, written by `cli-sessions.md`.

**7. The final report repeats `gates.log`.** Every completion message of a command that
owns gates carries a `**Gates**:` section with the file's lines verbatim, every
`single finding:` line included, or the single line `no gate skipped, no gate below
minimum`. Silence about a gate is a defect.

## The run record

Commands that choose a depth or a panel write `${SESSION_PATH}/run.json` when the choice
is made, and print one transcript line so an audit can attribute every gate call to a run:

```json
{ "command": "/dev:dev", "depth": "full", "automation": "guided",
  "models": ["<id>", "<id>"], "started_at": "<ISO 8601>" }
```

```
Run: depth=full automation=guided models=<id>,<id>
```

`/dev:fix` writes the same file with `"depth": "production-grade"`, its parsed flags, and
`models` from `config.json`. When models are resolved after the file was first written
(`/dev:dev` resolves them in Phase 1 Step 1f), rewrite `models` and print the line again.
Session scratch, git-ignored, never cited.
