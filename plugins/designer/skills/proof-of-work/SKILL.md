---
name: proof-of-work
description: Builds a page pairing the frozen design with the running app, per screen. Use when a UI change needs approval, or when the user mentions side by side.
disable-model-invocation: true
---

# Proof of work

Build one static page that shows, for every screen and state a UI change touched, the
approved reference design on the left and the real running app on the right, so a human can
approve the change from that page alone.

Use it after `designer:review` has measured the screens, and at the end of a feature's
validation. The page's link or path goes into the final report and the pull request.

## Inputs and outputs

| You need | From |
|---|---|
| the frozen reference: the commit where the design was approved | the user, the plan, or the commit that last changed the reference stories |
| a state list: slug, title, how to reach it in the story, how to reach it in the app | you write it; format in `references/state-list.md` |
| the app's start command, its mock backend and its sign-in helper | the project's e2e setup (its Playwright config and fixtures) |
| notes for agreed differences | the plan, the review, the user |

It produces, in one directory: `<slug>-reference.jpg`, `<slug>-result.jpg` and
`<slug>-pair.jpg` per state, `manifest.json`, and `index.html`. That directory is the whole
deliverable.

Set these once (absolute paths; the run directory sits outside the repo or in an ignored
folder):

```bash
POW="${CLAUDE_PLUGIN_ROOT}/skills/proof-of-work"
RUN="${SESSION_PATH:-$PWD/.designer/runs}/proof-of-work-$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$RUN/page"; mkdir -p "$OUT"
git status --porcelain > "$RUN/git-status-before.txt"
```

When `$PWD/.designer/` did not exist before, write `$PWD/.designer/.gitignore` containing `*`.

## Every capture runs in the foreground

Run every capture and build command in the **foreground**, with the Bash tool's timeout set
(600000 ms for a capture), and check its output files exist before moving on. Never use
`run_in_background` for a capture and never wait on one: a background capture once died
silently and the agent waiting on it waited seven hours. A command that times out has
produced nothing you can trust; look at what it wrote, then rerun only the missing states
with `--only` / `POW_ONLY`.

## 1. Freeze the reference

Never capture the reference from the working tree's Storybook. Stories share components with
the app, so a story rendered from the changed tree already shows the change: the comparison
would be the result against itself.

```bash
git worktree add --detach "$RUN/reference-tree" <approved-ref>
PORT=$(bun "$POW/scripts/free-port.ts")
```

Install the reference tree's dependencies with the project's package manager, then start its
Storybook on `$PORT` with the project's own command (for example
`<pm> storybook dev -p "$PORT" --ci --no-open`, or a static build served on that port). Start it
as a background process, record its PID in `$RUN/pids`, and poll
`http://127.0.0.1:$PORT/iframe.html` until it answers. Record every server you start; you
stop exactly those at the end, never one you found running.

## 2. Write the state list

Write `$RUN/states.json`: one entry per screen and state the change touched, light and dark
where both exist, empty and error states where the design has them, dialogs and tabs as their
own states. Read `references/state-list.md` before writing it. Then validate it:

```bash
bun "$POW/scripts/capture-reference.ts" --check "$RUN/states.json"
```

## 3. Capture the reference

```bash
bun "$POW/scripts/capture-reference.ts" --states "$RUN/states.json" \
  --storybook "http://127.0.0.1:$PORT" --out "$OUT"
```

It opens each story's iframe at the state list's viewport (1280x800), runs the steps, and
writes `<slug>-reference.png` (full page). A state it cannot reach still gets a screenshot
of where it got to, and the reason goes to `reference-notes.json`. Exit 2 means Chromium is
missing: run `bun "${CLAUDE_PLUGIN_ROOT}/scripts/doctor.ts" --fix`, then retry. Exit 3 means
the deadline cut the run; rerun the rest with `--only`.

Fix a step that failed because it was written wrong and rerun that slug. A note that says the
design has no such state is a finding; keep it.

## 4. Capture the result from the real app

The result side is the real app, never its stories. Capture it with a temporary e2e spec in
the project, using the project's own mock backend and sign-in helper:

1. Copy `$POW/assets/live-capture.template.ts` into the project's e2e directory as
   `zz-pow-capture.spec.ts`, and `$POW/scripts/steps.ts` beside it as `zz-pow-steps.ts`.
2. Edit the lines marked `PROJECT:`: the fixture import that starts the mock backend, the
   sign-in helper, any named preparations, and how the app switches to dark. If the fixture
   fails a test on console errors or unexpected requests, switch that off for this spec only.
3. Run it with the project's Playwright, one worker, foreground:

```bash
POW_STATES="$RUN/states.json" POW_OUT="$OUT" <pm> exec playwright test zz-pow-capture --workers 1
```

When the project's config does not pick the spec up, or starts servers you cannot reuse,
write a temporary config in `$RUN` that points `testDir` at the e2e directory and
`testMatch` at the spec, with the project's own `webServer` entries, and pass `--config`.

The spec is a camera, not a test: each case ends in `<slug>-result.png`, and a state it
cannot reproduce is written to `result-notes.json` as "could not reproduce" instead of
failing.

## 5. Pair and build the page

```bash
bun "$POW/scripts/pair.ts" --states "$RUN/states.json" --dir "$OUT"
bun "$POW/scripts/page.ts" --dir "$OUT" --title "<feature>: reference against result"
ls "$OUT"/index.html "$OUT"/manifest.json "$OUT"/*-pair.jpg
```

`pair.ts` scales both sides to 1280 wide, writes each as JPEG q85, and composes one labelled
image per state, "REFERENCE (design)" left and "RESULT (live)" right, no taller than 4000px.
It writes `manifest.json` with each screen's title and note: the agreed difference from the
state list, joined with anything either capture could not reach. `page.ts` writes
`index.html`: each screen as two columns (stacked on a phone), a filter box, an "only screens
with a note" filter, jump chips, and click to zoom. The manifest is inlined, so the page opens
from disk.

## 6. Look before you send

Open at least five `*-pair.jpg` files with the Read tool before handing anything over: the
first screen, every screen with a note, and one dialog or tab state. Check that each side
shows the state its title names, that neither side is a sign-in page, a spinner, an error
overlay or blank, and that the two sides show the same state. Fix the state list and rerun
the affected slugs when they do not. You are not judging the design here; you are making sure
the reviewer will be judging the right pictures.

## 7. Clean up

- Delete `zz-pow-capture.spec.ts`, `zz-pow-steps.ts` and any temporary config.
- Stop the servers whose PIDs are in `$RUN/pids`, and only those.
- `git worktree remove --force "$RUN/reference-tree"`.
- `git status --porcelain` must match `$RUN/git-status-before.txt`. When it does not, find
  what you left and remove it.

## 8. Hand it over

The page lives in `$OUT`. Give the reviewer the path to `index.html` and say what to judge:

> Each screen shows the approved design on the left and the running app on the right. Judge
> layout, wording and controls. The numbers and names are test data; ignore them. Yellow notes
> are differences already agreed.

A remote reviewer cannot open a local path. Publishing the page to a public URL is an
outward-facing step: **ask the user first**, naming what becomes public. On a yes,
`pingfusi publish "$OUT"` hosts the directory and prints its URL. Without a yes, hand over the
local path only.

Put the path or link in the final report and in the pull request description, with the count
of screens and the count with notes.

## Failure modes

| Symptom | Cause | Fix |
|---|---|---|
| Reference already shows the change | captured from the working tree's Storybook | freeze the reference (step 1) |
| Every result is the sign-in page | the spec did not use the project's sign-in helper | edit the `PROJECT:` import |
| One side is blank or a spinner | captured before data loaded | add a `waitFor` step on content the state shows |
| A capture "is still running" an hour later | it was backgrounded and died | foreground with a timeout, always |
| The repo has a new file after the run | the spec, its steps or a config was left | step 7 |
