---
description: Tracks phases across a multi-phase workflow in text, since current models have no task-list tools. Use when orchestrating phased work.
---

# Phase Tracking

**There are no task-list tools.** `TaskCreate`, `TaskUpdate`, `TaskList`, `TaskGet` and
`TodoWrite` were removed from Opus 4.8, Sonnet 5, Fable 5, Mythos 5 and newer in Claude
Code 2.1.233. Verified with a control rather than taken from the changelog:

```console
$ claude -p "is a tool named TaskCreate available to you?" --model claude-sonnet-5
no
$ claude -p "is a tool named TaskCreate available to you?" --model claude-sonnet-4-6
yes
```

## What to do instead

Report each transition in **one line of text**, and make the artifacts the record:

```
**Phase 3 — starting.**
...work...
**Phase 3 — complete.** Artifacts: architecture.md, reviews/plan-review/consolidated.md
```

Two lines per phase. No state to keep, nothing to go stale, and it reads the same to a
human watching the run.

## The artifacts ARE the task list

This is the substantive change, not a cosmetic one. A task marked `completed` was only a
claim; a file on disk is evidence. Phase state now lives in `${SESSION_PATH}`, and the
phase's required artifacts are its definition of done — see `${CLAUDE_PLUGIN_ROOT}/knowledge/enforcement.md`.

| question | old answer | now |
|---|---|---|
| which phase am I in? | `TaskList` | the last `**Phase N — starting**` line you wrote |
| is phase N done? | its task status | its artifacts exist, are non-trivial, and its approval or result allows it |
| what checks it? | `PreToolUse:TaskUpdate` | you, before you announce it complete; the `Stop` hook reports what you missed |

## The report

`hooks/phase-completion-validator.ts --stop` runs when the turn ends. In the session that
owns the run, it reports any phase that has **some but not all** of its artifacts, or whose
approval is not recorded, or whose review, test or validation result is neither a pass nor
accepted. It is advisory and never blocks the turn, so the artifact check before you announce
a phase complete is yours:

```
INCOMPLETE PHASE: a phase of this session's /dev:dev run is started and not complete.
Session: ai-docs/sessions/dev-feature-x
  - Multi-Model Planning (phase3): missing reviews/plan-review/consolidated.md
Finish it, or record why it is left out:
  bun "<plugin>/scripts/run-state.ts" skip <session path> <phase> "<reason>"
(Advisory: shown once per session until the incomplete phases change. If the phase is still in progress, ignore it and end your turn.)
```

A phase with **none** of its artifacts was never started and is not a finding. A phase with
all of them is finished once its condition holds too: the table in
`${CLAUDE_PLUGIN_ROOT}/knowledge/enforcement.md` names the condition of each phase.

Its predecessor was a `PreToolUse` hook on `TaskUpdate`, which meant it could not fire at
all once the tool disappeared — the command text kept promising enforcement that had
stopped happening. If you change the trigger again, check the new one actually fires:
a gate that cannot fail is indistinguishable from no gate.

## Abandoning a phase on purpose

Legitimate — skipping browser validation with no browser, for instance. Record it:

```bash
bun "${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" skip "${SESSION_PATH}" phase7 "no browser here"
```

The point is that the decision is recorded, not that every phase runs. The phases and their
files are in `${CLAUDE_PLUGIN_ROOT}/hooks/lib/dev-session-state.ts`.

## Parallel agents

When work is split across concurrent agents rather than sequential phases, read
[`task-management/agent-coordination.md`](./task-management/agent-coordination.md).
