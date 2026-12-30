# Building a feature

`/dev:dev` builds a feature through up to nine phases. It's an orchestrator — it works out
your stack, reads the code your request touches, hands each phase to a specialist subagent,
and checks the result before starting the next one.

## Step 1. Say what you want built

```
/dev:dev add rate limiting to the public API
```

## Step 2. Pick a depth

Depth decides how many of the nine phases run.

| Option | Phases | Pick it when |
|---|---|---|
| **quick** | 0 → 4 → 5 | You could describe the change in one sentence, or you already have a plan |
| **standard** | 0 → 3 → 4 → 5 → 6 → 8 | Normal feature work |
| **full** | all nine | You can't afford to get this wrong |

Every depth includes Phase 5, the code review. Each phase is announced when it starts and
when it ends, so you can see which ones run.

## Step 3. Pick how often it stops

| Option | What happens |
|---|---|
| **interactive** | Asks at every decision |
| **guided** | Asks at the phase boundaries that matter |
| **autonomous** | Runs through, and stops only when it's genuinely stuck |

## Step 4. Answer the setup questions once

Before it asks you anything beyond depth and check-ins, Phase 0 investigates the codebase:
the files your request touches, the patterns to reuse, who calls them, and how the project is
tested and started. So the questions that follow are the ones the code can't answer.

At full depth, Phase 1 asks them upfront — what "done" looks like, how to validate,
which URL to test. One batch, then it runs.

## Step 5. Let it run

![Flow diagram: nine phases from investigating the stack and the code through requirements, research, planning, implementation, review, tests and browser validation to completion, with an arrow from failed validation back to planning](./images/dev-dev-flow.svg)

Watch the arrow from Phase 7 back to Phase 3. A failed browser check doesn't get patched in
place. It goes back to planning, with the failure as input.

`retry_limit` bounds that loop. When it runs out you choose: accept where it got to, add
more iterations, run unbounded, take over yourself, or stop.

## If you already made a plan

Worked something out in plan mode, or ran [`/dev:architect`](./dev-architect.md)? Run
`/dev:dev` at **quick** depth.

Quick detects your stack, reads up to four files the change touches, and goes straight to
implementation. It skips the planning phase entirely and builds from the plan already in your
context, instead of planning the same thing twice. The code review still runs at the end.

## Option: start implementation with a clean context

Planning is the talkative part of a run. By the time the design is approved, the
conversation is carrying every question, every draft and every subagent report from
Phases 0 to 3, and none of it is needed to build. Claude Code can throw all of that away
at the moment of approval and start implementation from the plan alone.

Turn it on once, in `.claude/settings.json`:

```json
{
  "showClearContextOnPlanAccept": true
}
```

The approval dialog then gains a first option, **"Yes, clear context (N% used) and
auto-accept edits"** (the exact wording follows your permission mode). Pick it and Claude
Code clears the conversation, re-submits the approved plan, and `/dev:dev` carries on
from where it stopped: it restores the depth and automation you chose, saves the plan as
the architecture, and runs Phase 4 onward with the same gates as before. You see one line,
"Resuming /dev:dev session … at …", and then the implementation phase starts.

The same recovery runs after `/compact`, and after an automatic compaction on a long
run. In every case the state is read back from the session directory under
`ai-docs/sessions/`, not from memory. If you cleared by hand and change your mind, run
`/dev:dev --resume` and it picks up the open session.

**Percentage in the label.** It is how much of the context window the conversation is
using. Clearing at 20% saves little; at 60% and above it is worth it, because everything
that follows the plan gets that room back.

## How the code review works

At every depth, several models review the finished code. One is the internal reviewer. It runs
in a session of its own, so it judges the code without having seen your conversation. Two more
come from two other model families.

Their findings are merged into one verdict:

| Verdict | Means | What happens |
|---|---|---|
| **PASS** | Nothing critical, and at most two high-severity findings | The run goes on |
| **CONDITIONAL** | Nothing critical, three to five high-severity findings | The findings are fixed and the code is reviewed again |
| **FAIL** | Something critical, or six or more high-severity findings | The same: fix, then review again |

After three reviews without a PASS, it asks you: accept the code as it is, allow more rounds,
cancel, or take over yourself.

You see every reviewer with its own verdict. One that crashed or timed out is listed as FAILED
and never counts as a pass. At least one outside model has to answer, or half of the ones you
named. With fewer than that there is no verdict, and the run stops and asks you.

## Choosing the review models

Name the reviewers in your request, at any depth:

```
/dev:dev add a retry to the uploader, review it with grok
/dev:dev add a retry to the uploader, only the internal reviewer
```

If you name nobody and your preset doesn't either, what happens depends on the depth:

- **Quick and standard** ask nothing. Two models from two other families review the code.
- **Full** asks you **once**, in Phase 1, and shows the names in the live catalog. Other models
  review the plan as well as the code here, and your answer is used for both reviews.

At full depth you can answer:

| Say | You get |
|---|---|
| nothing | Two models from two other families review the code. The internal reviewer checks the plan alone |
| "internal" | The internal reviewer alone, for both |
| "use top tier models" | The flagship models in the live catalog |
| a family — "grok, gemini" | Those resolved to their current IDs |

**Which models exist right now:** <https://models.madappgang.com/recommended>

Names are resolved against that live catalog every run, never from a list baked into the
plugin. Model IDs turn over fast, and a dead one behaves like a slow request rather than an
error — so nothing here is hardcoded. A name the catalog doesn't have is never swapped for
another one. You are told which name it was, and it is listed as a failed reviewer.

To use the same team on every run, pin it in your preset. It applies at every depth, and Phase 1
then skips the question about models:

```json
{ "review_models": ["internal", "grok", "gemini"] }
```

`internal` is the internal reviewer. It always runs, whether you list it or not. On its own,
`["internal"]` means no other model reviews.

## Option: stop it asking the same things every time

Answer once in a preset file and it skips those questions.

Start with the two you'd otherwise answer every run:

```json
{
  "depth": "standard",
  "automation": "guided"
}
```

That's a complete preset. Every key is optional, and anything you leave out, it asks about
as usual.

Add more only when you need them:

| Want | Add |
|---|---|
| Tests only, no browser | `"validation": "unit-tests-only"` |
| Test against your running app | `"validation": "real-browser-test"`, plus `test_url` and `dev_server` |
| Compare against a design | `"validation": "screenshot-comparison"`, plus `design_file` |
| Hit an endpoint instead | `"validation": "api-endpoint-test"`, plus `test_url` |
| Fewer retries before it asks you | `"retry_limit": 3` |
| A fixed review team | `"review_models": ["internal", "grok"]` — see above |
| Work in a fresh directory | `"workspace": "new-directory"` |

So a real one for a web app looks like this:

```json
{
  "depth": "full",
  "automation": "autonomous",
  "validation": "real-browser-test",
  "test_url": "http://localhost:3000",
  "dev_server": "bun run dev"
}
```

## What it needs

Phase 7 drives a real browser through the `chrome-devtools` MCP server, which you set up
yourself. Without it, pick `unit-tests-only` and that phase is skipped.

The plan review and the code review reach other models through `claudish`, which comes with
`dev` when you install it through [magus](./install.md). Without `claudish`:

- The internal reviewer checks the plan alone.
- The code review runs in terminal panes through the `terminal` plugin, using the `codex` and
  `agy` command-line tools you have installed.
- With neither `claudish` nor the `terminal` plugin, the run stops at the code review and names
  what to install. The code it wrote stays as it is.

## Not what you wanted?

| You want | Guide |
|---|---|
| To fix a bug | [Fixing a bug](./dev-debug.md) |
| To decide the design first | [Designing before you build](./dev-architect.md) |
| To understand the code, not change it | [Understanding code](./dev-investigate.md) |
