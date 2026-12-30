# Auditing quality

`/dev:audit` is a read-only quality review. You describe what you want checked, it
picks a scope, and it hands the work to the specialist reviewer for that scope.

It never edits your code.

## Step 1. Say what you want reviewed

```
/dev:audit the new payment handler
/dev:audit check the login screen for accessibility problems
/dev:audit are there security holes in the auth middleware
```

You do not pick a scope from a list unless your wording is ambiguous. The command
reads how you asked and routes accordingly.

## Step 2. It picks one of six scopes

| Scope | What it looks for | Reaches |
|---|---|---|
| **Code quality** | correctness, patterns, maintainability | `dev:reviewer` |
| **UI / design** | an implementation measured against its reference design, or one screen on its own for usability and accessibility | `designer:review`, or `dev:reviewer` if the designer plugin is not installed |
| **Design system** | token-only styling, one component library, variants over call-site restyling | the `/dev:design-system` command |
| **Documentation** | accuracy, completeness, clarity | `dev:docs` |
| **Security** | OWASP Top 10, auth bypass, injection, exposed data | `dev:reviewer` |
| **Plugin or agent** | description clarity, frontmatter, skill boundaries | `dev:reviewer` |

**All six appear on the menu.** If your wording is ambiguous the command offers the
six-option list above. A UI request that turns out to be about system integrity —
tokens, drift, duplicated components, missing variants — is re-routed to design
system.

Design system behaves differently from the other five: it hands off to the
`/dev:design-system` command instead of dispatching a reviewer, because it is
script-driven measurement rather than a subjective read.

## Step 3. Choose the reviewers, or don't

For the scopes that reach `dev:reviewer` — code, security, plugin, and UI without the
designer plugin — several models review. One is the internal reviewer, which always runs, in a
session of its own. Two more come from two other model families. To choose them yourself, name
them:

```
/dev:audit --models grok,gemini the new payment handler
```

Ask for "only the internal reviewer" and no other model runs. Otherwise every model gets
the same review brief, and `dev:aggregator` merges every review — internal and external —
into one consolidated report, with a consensus level (unanimous, strong, majority,
divergent) on every finding and a verdict computed from the merged counts.

Four things to know:

- Model names are resolved against claudish's live catalog. A version that is not
  in the catalog is reported, with what the catalog offers. It is never quietly
  swapped for a lower one, and it is listed as a failed reviewer.
- A reviewer that crashes or times out is listed as FAILED and never counts as a pass.
  At least one outside model has to answer, or half of the ones you named. With fewer
  than that there is no verdict, and the command stops and asks you.
- Without claudish, the reviews run in terminal panes through the `terminal` plugin, using
  the `codex` and `agy` command-line tools you have installed. With neither, the command
  says that no review ran and names what to install.
- When the code is someone else's branch, the command asks first, because the code goes to
  every model that reviews it. You can run it, use the internal reviewer alone, or skip it.

## Step 4. Read one report, whatever the scope

Every scope except design system ends the same way, whichever specialist it
reached. The reviews go into a run directory under `ai-docs/sessions/`, and the
command relays one file to you: the findings, then a closing `VERDICT:` line. For the
scopes that reach `dev:reviewer`, a list of every reviewer with its own verdict comes
right before that line. That is the shape on every route — code, security, plugin, UI
with or without the designer plugin, and documentation — so you never need to know
which agent did the reading. The individual reviews stay beside the report as the
evidence behind it.

With exactly one review, the report is that review unchanged, plus the closing lines.
No consensus levels, because there is nothing to agree or disagree with. That is
always the case for the UI-with-designer and documentation scopes, which take no
`--models`, and for any other scope when only the internal reviewer runs.

The verdict is in the specialist's own vocabulary. A design review or a
documentation review is judged on its own reviewer's scale, not the code
reviewer's; the word comes from the review's own measure, and one scale is never
substituted for another.

A design review's verdict is its measured severity — PASS, WARN, FAIL or CRITICAL —
and the vision model's opinion sits beside it without replacing it. When nothing could
be measured the verdict is BLOCKED or ERROR, with the reason. A Storybook story or a
Claude Design link comes back BLOCKED from an audit: run `/designer:review`, which
resolves those sources itself. A Figma frame needs exporting as PNG or HTML first.

For the scopes that reach `dev:reviewer`, findings carry a severity — **CRITICAL**,
**HIGH**, **MEDIUM**, **LOW** — and every finding cites a file and a line.

## Which tool for which question

`/dev:audit` is one of four ways to get code looked at. They are not
interchangeable.

| You want | Use | Why |
|---|---|---|
| A scoped review of specific code, routed to a specialist | `/dev:audit` | One scope, one report, structured findings |
| A whole-codebase health assessment | `code-search:deep-analysis` | Seven dimensions, centrality-driven, finds what you did not know to ask about |
| Independent opinions on one question | `/multimodel:team` | Several models answer separately under a task type; a review runs as `judge`, a blind vote where disagreement is the signal |
| Review of a pull request diff | the built-in `/code-review` | `/dev:audit` deliberately leaves PR diff review to the host |

The short version: **`/dev:audit` when you know what to look at, `deep-analysis`
when you do not, `/multimodel:team` when you want a second opinion rather than a
deeper one.**

## What it will not do

- It will not modify files. Every scope is read-only. If you want fixes applied,
  take the findings to `/dev:fix` or `/dev:dev`.
- It will not review a GitHub pull request by number. That is `/code-review`.
- It will not tell you a design system is healthy without measuring it — the
  design-system scope runs a bundled auditor rather than reading the code.

## Related

- [Fixing a bug](./dev-debug.md) — take audit findings and act on them
- [Building a feature](./dev-build.md) — `/dev:dev` runs a code review as one of its phases
- [Understanding code](./dev-investigate.md) — read-only tracing, not quality judgement
- [multimodel: step by step](./multimodel.md) — one task across several models under a task type, such as a blind vote, when you want disagreement rather than one consolidated report
