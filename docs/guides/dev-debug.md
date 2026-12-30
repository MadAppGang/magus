# Fixing a bug

The failure mode for a bug fix isn't "unfinished". It's "fixed the symptom and shipped it".

So `/dev:fix` is test-driven, and several models review it twice.

## Which command

| Your situation | Use |
|---|---|
| Something's broken and you know roughly where | `/dev:debug` |
| Something's broken in production, or the cause isn't obvious | `/dev:fix` |
| You only want to understand what's happening | [`/dev:investigate`](./dev-investigate.md) |

`/dev:debug` is the light option — a quick inline patch or a standard debug pass. Several
models review the finished patch before the commit. If they find serious problems, it fixes them
and reviews once more, then asks you. Add `--no-review` to leave the review out.

Everything below is about `/dev:fix`, the full treatment. It costs accordingly.

## Step 1. Describe the bug

```
/dev:fix GET /users/:id returns 500 when the user was deleted
```

Give it the error, the endpoint, whatever you have. It works out the rest.

## Step 2. It reproduces the bug, or it stops

![Flow diagram: reproduce the bug or stop, localize, plan, a first review gate on the theory, patch, validate, a second review gate on the patch, optional monitoring, and a written report, with loop-backs from each gate](./images/dev-fix-flow.svg)

No reproduction, no fix. It won't guess at a cause it can't demonstrate.

If the bug only shows up in production, this is where you find that out — early, instead of
after a patch that fixes nothing.

## Step 3. Gate A checks the theory

Before any code is written, several models check the root cause against the evidence: one
internal reviewer and two models from two other families. The agent that wrote the diagnosis
doesn't review it.

The theory passes when no reviewer has a critical or high-severity finding against it. If it
doesn't pass, you get one new diagnosis that has to answer the findings, and a second review.
If that doesn't pass either, you see each diagnosis with the findings against it, and you pick
one or give the cause yourself.

A wrong theory gets caught while throwing it away is still cheap. That's the whole reason
this gate sits before the patch instead of after it.

## Step 4. The patch is written test-first

RED, verify it's really red, then GREEN.

A test that passes before the fix proves nothing, so it checks the test fails first.

## Step 5. Gate B checks the patch

Once the full test suite passes, the same kind of panel reviews the patch. The reviewers get the
bug, the root cause and the test results. They look for ordinary code problems, for working
behaviour the patch could break, and for changes the root cause doesn't need.

| The review says | What happens |
|---|---|
| The patch could break something that works, at critical or high severity | No commit. You decide |
| The only serious findings are changes the bug didn't need | It makes a narrower patch, validates it, and reviews once more |
| PASS | It goes on to the commit |
| Anything else | You decide: fix and review once more, commit as it is, or stop |

At both gates you see every reviewer with its own verdict. One that crashed or timed out is
listed as FAILED and never counts as a pass. When too few answer, there is no verdict, and
`/dev:fix` stops and asks you.

## Step 6. Read the report

You get `fix-report.md` with the root cause and what changed, plus a commit.

## Options

| Flag | What it changes |
|---|---|
| `--interactive` | You approve after the diagnosis, before any code is written |
| `--models grok,gemini` | These models review at both gates, beside the internal reviewer |
| `--no-review` | Skips both gates |
| `--unanimous` | Every reviewer has to pass, at both gates. A failed one blocks too |
| `--no-monitor` | Skips the deployment watch |

`--no-review` makes it much faster and removes the thing that makes it different from asking
Claude to fix a bug. Use it when you're confident about the cause and just want the
test-first discipline.

## What it needs

Both gates reach other models through the `claudish` MCP server, which comes with `dev` when
you install it through [magus](./install.md). Without it, the reviews run in terminal panes
through the `terminal` plugin, using the `codex` and `agy` command-line tools you have
installed. With neither, `/dev:fix` stops before it starts and names what to install, unless you
pass `--no-review`.

You choose the models with `--models`. Which ones exist right now:
<https://models.madappgang.com/recommended>. A name that isn't available is never swapped for
another one. It is listed as a failed reviewer.

## Not what you wanted?

| You want | Guide |
|---|---|
| To build something new | [Building a feature](./dev-build.md) |
| To find out how the code works first | [Understanding code](./dev-investigate.md) |
