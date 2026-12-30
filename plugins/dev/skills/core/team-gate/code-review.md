# The code-review step

One review of a code change by several models. /dev:dev Phase 5, /dev:fix, /dev:debug,
/dev:release and /dev:audit all run this file and restate none of it. The caller decides
what to do with the verdict. The security sitting (`security-sitting.md`) runs steps 1 to 6 for its
panel and leaves the decision to the user.

## Inputs

| Input | Meaning |
|---|---|
| REPO | the repository under review, absolute |
| BASE | the commit the change starts from. Or TARGET instead |
| TARGET | a file capture-review-surfaces.ts wrote, exact paths, or BRANCH. No capture is made here |
| START | optional, with BASE. The snapshot the caller took before its first edit |
| FILES | only with no git repo, in place of BASE and TARGET: a file that names each path the run created, changed or deleted, one per line, absolute or relative to REPO |
| GATE_DIR | a directory for this pass alone: <name>/iter-<n>, n one above the highest on disk |
| INTERNAL | where the internal report is copied. Outside GATE_DIR |
| OUT | where the consolidated review goes. Outside GATE_DIR |
| GATES | the caller's gates.log. Every gate line of this step goes there |
| MODELS | optional. The ids the user or a preset chose. "none" means the internal reviewer alone |
| FOCUS, CONTEXT, LOADOUT | optional. Review focus (default code); files to read first; stack guidance |

## 1. Choose the models

An explicit choice always wins, an empty one included. First match:
1. the preset's review_models;
2. MODELS, the explicit ids the caller was given;
3. selectedModels.models in iteration-config.json, when selectedModels.configured is true;
4. no choice: the default panel, two models of two different non-Claude families.

Remove "internal" from the list; it always runs and is never counted as external. An empty
list, or "none", is the internal reviewer alone. The skip line, in GATES:
  gate skipped: code-review — <reason>
Here the reason is "internal only, by choice". A caller that skips the whole step writes the
same line with its own reason.
An id that does not resolve is never replaced and never dropped: do not launch it, and carry
it as "<id>: FAILED — not in the catalog".

Pick the route by cli-sessions.md §1, once. On the stop route, stop here: say "No multi-model
review ran", name what to install (claudish, or the terminal plugin with codex or agy), and
give no verdict. The code that was written stays as it is.

Default panel, claudish route: resolve families live as /dev:qa Phase 1 steps 1-2 does (GPT,
then Gemini, then the others) and take the first two that have a model. CLI route:
cli-sessions.md §4.1. Ask nothing. Say in one line which models review.

## 2. Capture

Delete INTERNAL and OUT, so that no earlier pass can stand in for this one. A finding of this gate
that is still open in GATES gets its closing line now, with `new round` (SKILL.md, step 5b, item 4).
With TARGET, make no capture. A capture the caller made (/dev:fix, /dev:release) is accepted
when its first non-blank line begins with "##### SURFACE:". Refuse any other text and say so:
the reviewer would read it as an ordinary file. (The script itself writes a blank line first.)
With BASE:

  mkdir -p "$GATE_DIR"
  printf 'ai-docs/sessions\n' > "$GATE_DIR/exclude.txt"
  bun "${CLAUDE_PLUGIN_ROOT}/scripts/capture-review-surfaces.ts" --repo "$REPO" \
    --baseline "$BASE" --exclude-from "$GATE_DIR/exclude.txt" > "$GATE_DIR/code-changes.diff"

With START, add `--unchanged-since "$START"`. A change that was in the tree before this work
and is still as it was then belongs to somebody else and goes to no reviewer. The script names
each such file on stderr, "LEFT OUT, …": tell the user which, before you launch.

- An empty REPO or BASE: stop, and name the step that should have set it.
- A non-zero exit: stop and report what the script said. It is not an empty change. With a
  START that is missing, never capture without it: ask the user.
- An empty file: stop with "nothing to review", naming REPO, BASE and the files left out. Launch
  nothing and write no verdict: an empty capture usually means a wrong base.
Never replace the script with a plain git diff.

### With no git repo

There is no repo only when this program exits 5, run in the folder that holds the work, and run in
the folder of a file this run changed as soon as there is one:

  bun --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/security-entries.ts" path

Any other failure of git means a repo that cannot be read, or one with no commit yet: stop and
report what git said. **Never create a git repository, a commit or a branch to make this step pass.**

REPO is then the folder that holds the work. There is no BASE, no START and no diff, so the
reviewers read whole files. Make no capture. Write the list of those files instead:

```bash
mkdir -p "$GATE_DIR"
{ echo "No git repo, so there is no diff: read each file whole. Checksum, size and path:"
  while IFS= read -r f || [ -n "$f" ]; do
    case "$f" in "") continue ;; /*) ;; *) f="$REPO/$f" ;; esac
    if [ -f "$f" ]; then cksum "$f"; else printf 'deleted: %s\n' "$f"; fi
  done < "$FILES" | sort -u; } > "$GATE_DIR/files.txt"
```

- An error on stderr: stop and report it. No path in the list: stop with "nothing to review", launch
  nothing and write no verdict.
- In the brief, TARGET is every path in the list that is not deleted, one per line, and files.txt
  is one more "Read first" line. When all are deleted, TARGET is files.txt itself.
- Before the launch, append to GATES: `review without a diff: <gate> — no git repo; <n> files read whole`.
  In step 6 write the same line above `## Panel` in OUT, and in step 8 show it to the user.
- A changed file that nobody named reaches no reviewer, and an edit older than this run cannot be
  told from the run's own. The report that ends the run says both.
- Where a later step asks for a new capture, bring FILES up to date and write this list again.

## 3. Brief

Write GATE_DIR/prompt.md:

  REPO: <REPO>
  TARGET: <the capture, or TARGET>
  FOCUS: <FOCUS>
  MODELS: none
  <CONTEXT, one "Read first: <path>" line each>
  <LOADOUT block, when given>

  Return the full report as your answer.

Every path in it is absolute: a reviewer may start in another checkout of the same project, and
reads supporting files (callers, tests, configuration) under REPO.
No OUTPUT line: with one, the reviewer returns a summary and the slot fails its size check.

## 4. Launch

claudish route, one call, input_file only:

  claudish team(mode="run", task_type="code-review", path=GATE_DIR,
    models=["internal", <ids>],
    efforts=<per model, the code_review column — claudish:claudish-usage, "Reasoning effort per model">,
    agent="dev:reviewer",
    input_file=GATE_DIR/prompt.md,
    require_pattern="\*\*Verdict(?:\*\*)?:(?:\*\*)?\s*\*{0,2}(PASS|CONDITIONAL|FAIL)\b",
    min_output_bytes=400)

Open it visibly: claudish:claudish-usage, "Visible sessions".

cli-sessions or nested route: run the same brief by cli-sessions.md with GATE_DIR as the
gate directory, INTERNAL as the internal path, and the agent, pattern and size above.

## 5. Settle

Follow SKILL.md steps 2-4: poll until every slot has ended, then read every response file.
A dialog stands in the slot's row of team(mode="status").

Default panel only: when a model fails to launch or to answer, run the next family once in
its place, in GATE_DIR/next-family with the same call and no "internal".

Copy the internal report only after every slot has ended, and only when its slot is
COMPLETED:
  cp "$GATE_DIR/response-<slots.internal>.md" "$INTERNAL" && cmp -s "$GATE_DIR/response-<slots.internal>.md" "$INTERNAL"
When cmp fails, the internal review failed. A failed internal review is run once more,
alone, by SKILL.md, "The internal slot". The nested route writes INTERNAL itself: nothing
to copy.

Then write GATE_DIR/ballots.txt, one line per completed review:
  <model><TAB><absolute path of its report>
The internal one stands first, with INTERNAL as its path. After it comes each external slot
that completed, a replacement reviewer in GATE_DIR/next-family included. Write the file again when a
re-run changes who completed. The count below, the consolidation and the `## Panel` list in
step 6, and the caller all read this list, never a directory listing.

The gate is met when the list holds the internal review and enough external ones:

| Panel | External reviews needed |
|---|---|
| default | 1 |
| explicit list of N ids | N/2, rounded up. An id that did not resolve or launch still counts in N |
| internal only, by choice | 0 |
| nested route | 0 |

Otherwise GATE NOT MET: follow SKILL.md step 5, its exception for this step included. On
"proceed on the ballots in hand" continue with step 6 once, and do not ask again.

## 6. Consolidate

OUT is written once, at the end of this step, because its VERDICT line is what the caller acts on.

One completed review: take its text, and compute the verdict from its CRITICAL and HIGH
counts. Two or more: dev:aggregator, foreground:
  REVIEWS: the paths in ballots.txt, in its order
  THRESHOLDS: the three lines under "Apply verdict thresholds" in
              ${CLAUDE_PLUGIN_ROOT}/agents/reviewer.md, quoted, never recalled
  OUTPUT: GATE_DIR/merged.md
  You are given reviews, never code. Do not review.
After the aggregator that file must exist and end in a VERDICT line with one of the three words;
if it does not, this is GATE NOT MET. Take its text without that line.

Before OUT is written, let `review-verdict.ts single` decide by the reports in ballots.txt whether
one reviewer stands alone, and append to GATES the `single finding open:` lines for every finding
that SKILL.md, step 5b, takes (item 1 there), its `Regression:` case at fix-gate-B included. A run
that is interrupted here then leaves the open findings on record, and never a verdict that hides
them. The security sitting has no step 7 and opens nothing.

Then, on both branches, write OUT: the text, and below it the lines that follow, so that OUT holds
one bare VERDICT line and it is the last:

  ## Panel
  - internal (<model>): CONDITIONAL — 0 CRITICAL, 3 HIGH
  - <id>: PASS — 0 CRITICAL, 1 HIGH — not blind: the user typed into this session
  - <id>: FAILED — timeout
  VERDICT: PASS|CONDITIONAL|FAIL

One line per model chosen: the reviews in ballots.txt, and each model that is not there, a
replaced or unlaunched one included. A failed model is listed as FAILED with its reason and
never counts as a pass. "not blind" is for a row whose
human_inputs is above 0. When no external review completed, the line above ## Panel is
"No multi-model review ran: <reason>."; after an override it is "Below the minimum: accepted by the user."
Above that stands every "Not scanned: …" line of GATE_DIR/scans.md, when the CLI route wrote one.

## 7. Check a finding that one reviewer raised

A CRITICAL or HIGH finding that only one reviewer raised is checked in the code before anybody acts
on the verdict. Then it is fixed, shown to be not real, or left open. When this applies and how it
is done is in `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/SKILL.md`, step 5b: run that step on this
review. Count the reports in ballots.txt. The consolidated review is OUT, the log is GATES, and the
gate is `code-review` unless the caller names it otherwise. When `/dev:fix` runs with
`--unanimous`, nothing is settled.

Once it has ended, the last VERDICT line of OUT alone is the verdict.

## 8. Return

Show the user the `## Panel` lines, the lines under `### Settled after review`, any "Not scanned"
line and the CRITICAL and HIGH findings that are still open, and give the caller the verdict. No
verdict means stop: the caller never goes on as if it passed.
