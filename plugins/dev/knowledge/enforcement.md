---
description: Evidence-based phase completion for /dev:dev — artifacts, validation criteria, outer loops. Use when orchestrating phased feature work with gates.
---

# Phase Completion Enforcement

Prevents a phase being marked done with nothing behind it.

There are two mechanisms, and the difference between them matters:

| | Enforced by | Runs |
|---|---|---|
| **Artifact report** | `hooks/phase-completion-validator.ts` | The runtime, when a turn ends (`Stop`) |
| **Outer loop** | `scripts/outer-loop.ts` | The orchestrator, between phases |

Claude Code runs the first whether or not anyone remembers to, but it is
**advisory**: it reports a half-done phase and never blocks the turn. The check
before you announce a phase complete is yours. The second is bookkeeping the
command drives itself.

## 1. Artifact report (automatic, advisory)

Registered as a `Stop` hook in `hooks/hooks.json`. When a phase of this session's own run
is started and not complete, it adds an `INCOMPLETE PHASE` note to the model's context and
exits 0. It does not block: at Stop time a phase in progress and a phase abandoned look the
same, so a blocking gate would fire on healthy runs.

`hooks/lib/dev-session-state.ts` holds the rules, and every reader of a run uses it. A phase
is complete when:

1. **Its required artifacts exist**, at a minimum size.
2. **They contain what they claim to** — a review reads like a review and states its verdict.
3. **Its extra condition holds**, for the phases that have one in the last column.

An approval or an acceptance is recorded with `run-state.ts accept <run> <phase>`. Files alone
never stand for it.

| Phase | Required artifacts | Also |
|-------|-------------------|------|
| 0 | — | `run-state.ts phase0-done` was run, or a later phase other than 3 has started: an approved plan is written before Phase 0 ends. context.json and iteration-config.json start no phase, because Phase 0 may write them |
| 1 | requirements.md, validation-criteria.md, iteration-config.json | the requirements were approved, `accept <run> phase1` |
| 2 | research.md | — |
| 3 | context.json, architecture.md; at Full depth also reviews/plan-review/consolidated.md and claude-internal.md | Full: the plan was approved, `accept <run> phase3`. No open single finding of the plan review. From the second outer iteration on, architecture.md is newer than the start of the iteration |
| 4 | implementation-log.md | — |
| 5 | reviews/code-review/consolidated.md, reviews/code-review/claude-internal.md, code-changes.diff | `VERDICT: PASS`, or `accept <run> phase5` for this pass; no `review-again` since that pass; and no open single finding of the code review |
| 6 | tests/test-plan.md, tests/test-results.md | the last line of test-results.md is `Status: PASS`, or `accept <run> phase6` for this very result: a changed file is not accepted |
| 7 | validation/result.md | its Status is PASS |
| 8 | report.md | no security sitting is pending |

A `single finding open: <gate> — <finding>` line in `gates.log` opens a finding, whatever the
verdict says. A later `single finding: <gate> — …` line for that gate closes the longest open
finding that it quotes. When it quotes no open one, a line that repeats an earlier closing line, or
quotes only closed findings, changes nothing. Any other closing line closes the oldest open one.

A phase outside the run's depth is reported only when something is open in it. Quick runs 0, 4 and 5; Standard 0, 3, 4,
5, 6 and 8; Full all of them. A phase left out on purpose is recorded with its reason, and
then counts as done:

```bash
bun ${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts skip ${SESSION_PATH} phase7 "no browser here"
```

A skip does not close a phase in which a security sitting, a question to the manager, an unapproved
`plan-approval.json` or a single finding is open. The note of the `Stop` hook gives the skip command
only for the phases that it closes.

Quick depth has no phase 8. Its security sitting is marked as pending before Phase 5 starts, so the
run stays open from the review to the end of the sitting. Until Phase 5 is complete `next` is phase5,
and the hooks do not mention the sitting as something to do. After it `next` is null, `finished` is
false and `sittingPending` is true: the sitting itself is due, and both hooks name it.

Run `run-state.ts review-again <run>` before a developer changes code that was reviewed: before
the first fix of a review pass, and before the fix of an implementation issue in Phase 6. It opens
Phase 5 again until a later pass passes or is accepted, deletes tests/test-results.md and drops an
acceptance of failing tests. Recorded after the change, an interruption in between would leave the
old review and the old test result standing.

`run-state.ts show ${SESSION_PATH}` prints each phase's state and the `next` one. Nothing
stops you from starting a phase out of order, so look there first.

**Two hooks speak about a run, each only where it may.** The run records the session that
owns it: the same session id, or the same process with the same start time.

| Run | After /clear or a compaction | When a turn ends |
|---|---|---|
| metadata missing or damaged, or the run is finished | silent | silent |
| owned by this session | offered | a note naming each partial phase and what it lacks |
| owned by another running session, or by one that cannot be checked | silent | silent |
| nobody's (the owner is gone, or none is recorded), and this is a claudish child session | silent | silent |
| nobody's | offered if it changed in the last 6 hours | silent |

A run whose owner cannot be checked but has this process's own pid counts as nobody's: no
other running session can have that pid. A triage or manager session of the orchestrator plugin
is offered only the runs in the row "owned by this session": the same pid with a start time that
differs or cannot be read is not enough.
`/dev:status` lists every unfinished run, and
`/dev:dev --resume <id>` takes one unless a running session owns it.

## 2. Outer loop (orchestrator-driven)

`scripts/outer-loop.ts` tracks iteration count and Phase 7 results in `<session>/session-meta.json`.

```bash
bun ${CLAUDE_PLUGIN_ROOT}/scripts/outer-loop.ts start-iteration    ${SESSION_PATH}
bun ${CLAUDE_PLUGIN_ROOT}/scripts/outer-loop.ts record-result      ${SESSION_PATH} PASS "all checks passed" 95
bun ${CLAUDE_PLUGIN_ROOT}/scripts/outer-loop.ts check-can-complete ${SESSION_PATH}
bun ${CLAUDE_PLUGIN_ROOT}/scripts/outer-loop.ts get-status         ${SESSION_PATH}
```

Exit codes: `0` proceed · `1` blocked (`check-can-complete`) ·
`2` escalate (iteration budget exhausted) · `3` `session-meta.json` is missing or damaged,
and nothing was changed.

`check-can-complete` exits `0` when Phase 7 is complete, was skipped with a reason, or is not
part of the depth, and `1` otherwise. It takes that from the same state as `run-state.ts show`:
`validation/result.md` and a recorded skip decide, not the results `record-result` stored.

From the second iteration on, `start-iteration` moves the previous one's log, diff, reviews,
tests and validation result into `iteration-<n-1>/`, so that they complete no phase of the new
one. It also drops the acceptances of Phases 3, 5 and 6 and the skips of Phases 3 to 7; the
approval of the requirements stays. architecture.md stays too, and `start-iteration` records when the
iteration began: Phase 3 is `partial` until a plan is written after that. While the last result recorded for the running iteration is
not FAIL or PARTIAL, it changes nothing.

It reports a regression when a score falls between iterations, and in infinite
mode notifies every `notifyEvery` iterations. `iteration-config.json` from Phase 1
sets `maxIterations` (a number, or `"infinite"`) and `notifyEvery`.

## Integration with /dev:dev

At Full depth, call `start-iteration` before Phase 3 and check for exit 2, and `record-result`
after Phase 7. At every depth that has Phase 8, call `check-can-complete` before it and require
exit 0.


### Show-Your-Work Requirement

**Anti-pattern (BLOCKED):**

```markdown
I'll run the tests now.
[Agent tool call to run tests]
Tests passed! Moving to next phase.
```

**Required pattern:**

```markdown
Running tests:

$ bun test
✓ auth.test.ts (5 tests)
  ✓ should authenticate valid user (12ms)
  ✓ should reject invalid password (8ms)
  ✓ should expire session after timeout (15ms)
  ✓ should refresh token correctly (10ms)
  ✓ should logout user (5ms)

✗ payment.test.ts (3 tests)
  ✓ should process valid payment (20ms)
  ✓ should reject invalid card (12ms)
  ✗ should handle timeout (FAILED)
    Error: Expected timeout after 30s, got success

Results: 7 passed, 1 failed

The payment timeout test failure needs investigation before Phase 6 can complete.
```

---

## Graceful Degradation

### Three Completion Statuses

**COMPLETE**: All validation criteria passed
- All artifacts created
- All tests pass
- Real validation passed, at the depth that has it

**PARTIAL**: Some validation done, gaps documented
- Core functionality verified
- Some criteria couldn't be tested (documented why)
- Known limitations listed

**INCOMPLETE**: Blocked, needs user action
- Critical blocker encountered
- Cannot proceed without external input
- Clear description of what's needed

### Session Status in session-meta.json

```json
{
  "status": "partial",
  "completedCriteria": ["builds", "type-checks", "login-flow"],
  "skippedCriteria": [
    {"criterion": "full-auth-flow", "reason": "requires running server"},
    {"criterion": "token-storage", "reason": "depends on auth flow"}
  ],
  "blockers": []
}
```

Any status but `in_progress` ends the run, unless a question, the security sitting or a single finding
is still open: both hooks are silent about it and it is not offered
again. Leave `in_progress` in place when the work goes on later.

### Final Report for PARTIAL Status

```markdown
## Feature Status: PARTIAL

### Completed ✓
- SDK implementation
- Type safety
- Build verification

### Not Verified ⚠️
- End-to-end authentication (requires running server)
- Token storage persistence (depends on auth)

### Recommended Before Production
1. Run integration tests with real server
2. Verify token encryption roundtrip
```
