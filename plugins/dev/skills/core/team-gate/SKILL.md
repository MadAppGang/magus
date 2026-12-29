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
Every gate site in `/dev:dev`, `/dev:fix` and `/dev:audit` follows it; none restates it.

## The minimum ballot table

`N` is the number of external slots the gate launched. A **ballot** is an external slot
whose `status` state is `COMPLETED` and whose `response-<slot>.md` matched
`require_pattern`. FAILED, EMPTY, SHAPE_MISMATCH, still-RUNNING at the poll ceiling, and never-started
slots are not ballots. Count both by slot identity: walk the slots map, leave out the id
`slots.internal`, and count the rest — never derive either from the summary's `succeeded`,
which includes the internal slot when it completed and omits it when it failed.

| Gate | Where | `MIN_BALLOTS` |
|---|---|---|
| plan-review | `/dev:dev` Phase 3 Step 3.10 | 2 when N ≥ 3, otherwise N |
| code-review | `/dev:dev` Phase 5 Step 5.5, `/dev:audit` reviewer rows | 2 when N ≥ 3, otherwise N |
| verify | any verification panel (`verify*` session dirs) | 1 |
| fix-gate-A, fix-gate-B | `/dev:fix` Phase A, Phase B | N (every launched slot) |
| security | the security sitting, `security-sitting.md` | 2 when N ≥ 3, otherwise N |

The internal voters still dispatched through the Agent tool — `dev:architect` at Phase 3,
`dev:debugger` at `/dev:fix` Phase A — are never a ballot in this count: each is always
required, is not covered by `require_pattern`, and the phase's own rule says what a
missing internal report means.

## The internal slot

The internal code reviewer runs in a session of its own — the `internal` slot of the
gate's `team()` call, a CLI session, or, in a nested claudish child only, a foreground
subagent. Which one is decided once per phase by
`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/cli-sessions.md`, "the review-session routes";
read it before the first gate of a phase.

- **Copy on COMPLETED only.** Copy `response-<slots.internal>.md` to the site's internal
  path only when that slot is `COMPLETED` and matched `require_pattern`. Delete the
  internal path before the panel starts, so an earlier iteration's copy never stands in.
- **A failed internal slot is re-run once**, alone: `team(models=["internal"], …)` in a
  fresh sub-path `<gate dir>/internal-retry/`, or one CLI session. A second failure at a
  code-review gate is **GATE NOT MET** — append
  `gate not met: <gate> — internal reviewer failed twice: <reason>` and stop with the
  options in step 5. `/dev:fix` Phase B instead maps the missing report to ABSTAIN, as
  its tally step says.
- **A FAILED `launch` on the bypass warning is not retried.** It is Claude Code's
  bypass-permissions consent screen (`cli-sessions.md` §4.7), and it shows on every launch
  until the user opts in, so it counts as that second failure at once. The gate's report
  leads with the opt-in step: run `claude --dangerously-skip-permissions` once,
  interactively, or use claudish.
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
| `audit` | `code_review` |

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

**4. Poll, then read.** Call `team(mode="status", path=<gate dir>)` until no entry in
`models` has `state === "RUNNING"`. Bound the loop by wall clock (10 minutes is the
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
  verdict, do not continue to the next phase. Append to `${SESSION_PATH}/gates.log`:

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
gates plan-review, code-review, fix-gate-A and fix-gate-B, once the gate is met and its report is
written, and **before** the phase acts on the verdict or the tally word, also when that word is
PASS or STRONG. No other gate runs it, and `/dev:fix --unanimous` switches it off.

Let the program decide whether it applies:

```bash
bun --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/review-verdict.ts" single \
  --approve <A> --reject <R> --abstain <X> --severe-from <S> [--unanimous]
```

- **A, R, X** count every reviewer, the internal one included. In `/dev:fix` they are the
  tally's counts. At the other two gates PASS counts as approve, FAIL as reject, CONDITIONAL
  as abstain.
- **S** is the number of reviewers whose own report holds a CRITICAL or HIGH finding. A vote
  file grades nothing, so in `/dev:fix` only the Phase B internal report can count.

`{"single":false}`: the gate's own rule stands; go on with it. `{"single":true}`: take every
CRITICAL or HIGH finding that has exactly one source, whichever reviewer that is, the internal
one included. Of the rejecting vote take also its root cause (fix-gate-A), or its
`KEY_ISSUES`, HIGH regression risk and too broad scope (fix-gate-B). A point that two
reviewers raised is not taken: it stays open under the gate's own rule. Then, for each one:

1. Append `single finding open: <gate> — <finding>` to `${SESSION_PATH}/gates.log`, then check it in
   the code; at plan-review, in the plan and the code the plan names.
2. **Not real:** say what proves it. **Real:** fix it, then run that gate's checks once, with
   no new reviewers. It is settled only when they pass. While they fail, repair and run them
   again, for at most the gate's own number of rounds, then ask the user as that gate does at its
   limit. Until they pass the gate is not passed, whatever its verdict line or tally word says. In
   `/dev:fix` a regression goes to Step 5c.

   | Gate | Fixed by | Checks |
   |---|---|---|
   | plan-review | the architect, in `architecture.md` | the changed contract is read against the finding |
   | code-review | the developer | the Step 5.3 capture, then the project's tests, types and lint |
   | fix-gate-A | the debugger, who corrects `root-cause.md` | the evidence the vote asked for is reproduced |
   | fix-gate-B | the developer | Steps 5a and 5b of `/dev:fix` |

3. When the fix would change a decision the user made, or the check settles nothing either
   way, ask the user. The finding stays open until the answer.
4. Close it with one more line, the finding in the same words. When the user accepts it as it is, or
   the gate starts a new round, the last part is `accepted by the user` or `new round`:

   ```
   single finding: <gate> — <reviewer>: <finding>; <fixed|not real>: <file:line>
   ```
5. Record it where the phase reads its verdict:
   - **Plan review and code review.** Write one line per settled finding to a file,
     `- <severity> <finding> [<reviewer>]: <fixed|not real>, <file:line>, <check and result>`.
     Then run the program once, with the counts of `consolidated.md` **minus** the settled
     findings:

     ```bash
     bun --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/review-verdict.ts" settle --file <consolidated.md> \
       --gate <plan|code> --critical <N> --high <N> --lines <the file with the lines>
     ```

     It adds `### Settled after review` and replaces the last `VERDICT:` line. The reviewers'
     own text and counts stay. Exit 1: nothing was written; repair what it names and run it
     again, and never edit the verdict by hand. The phase then reads the last `VERDICT:` line
     as always, so a run whose only blocker is settled goes on with no new round.
   - **`/dev:fix`.** Put the same line in `root-cause-review.md` or `patch-review.md`. The
     action is `SETTLED_SINGLE`, which proceeds like `PROCEED`, only when all three hold:
     - every point taken here is settled;
     - the gate's checks passed after the last fix;
     - nothing else is open from any reviewer, shared points included: no CRITICAL or HIGH
       finding, no rejecting point, no HIGH regression risk, no too broad scope.

     Otherwise the tally word's own action applies to what is left. It applies too when R is 0,
     an external vote abstained and the word is DIVERGENT: the user decides.

     Example: A=1, R=1, and both reviewers name the same HIGH regression risk. `single` is
     true, and the rejecting reviewer's other points can be settled. The shared risk stays
     open, so REJECT's own action applies.

**6. Skipping is written down.** Whenever a gate does not run its external panel — MODELS
is `none`, claudish is absent at a gate with no CLI route (plan-review), `--no-review`, a
downgrade offer accepted, internal-only by preset — append one line to `${SESSION_PATH}/gates.log` at the moment the decision is made:

```
gate skipped: <gate> — <reason>
```

One line per gate, with one reason. Reasons are short and literal: `MODELS none`, `claudish absent` (plan-review only),
`--no-review`, `downgrade accepted`, `preset review_models empty`. A gate that runs but
drops one id writes the same line with the slot named, one per id:
`gate skipped: <gate> slot <id> — <reason>` (`cli-sessions.md` §4.1). The internal reviewer still runs, as the `internal` slot or
a CLI session; only the external panel is skipped, and the line says so by naming the
gate. Which route ran is its own line, `gate route: …`, written by `cli-sessions.md`.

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
