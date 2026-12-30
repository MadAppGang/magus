# Security sitting

One step before a merge: the user reads every security decision of the branch, in full, and approves
it or not. An approval holds for the exact words that were shown.

## The file

`$(git rev-parse --path-format=absolute --git-common-dir)/magus/security/<branch>.md`. There is one
per branch. Every worktree of the repo sees it, and it is outside the work tree, so it is never
committed. A `/` in the branch name becomes a folder.

```
# Security decisions: <branch>

## S1: <decision>
Where: <file or contract>
Choice: <what>
Risk: <what it exposes>
Alternative: <what>
Status: draft
```

With no entry, the line `No security decisions` stands under the title. It says that somebody looked
and found nothing to approve.

## Writing an entry

A **security decision** is a choice about sign-in, permissions, secrets, exposed data or a trust
boundary. Whichever phase makes one writes it down at once:

1. Run `init` (below; exit 5: "With no git repo"), then add the entry to the file that `path` prints. The first entry replaces
   the line `No security decisions`.
2. Fill all five fields. Take the next free number; never use one twice.
3. The status is `draft`. Only the program writes `approved <digest>`; never write it yourself.

When the choice changes later, change the entry. Its approval ends by itself, because the digest is
over the entry's whole text.

## The program

```
bun --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/security-entries.ts" <verb>
```

It works on the current branch of the folder it runs in, so run it in the checkout that holds the
work: `(cd "${WORKTREE_PATH}" && bun …)` when the run has a worktree of its own. `--branch <name>`
names another branch. It prints JSON.

| Verb | Does | Exit |
|---|---|---|
| `path` | prints the file's path | 0; 1 git cannot read the repo, or no branch (detached HEAD) |
| `init` | creates the file with `No security decisions` when it is missing, and prints what `list` prints | 0; 1 |
| `list` | each entry with id, title, text, digest and state: `approved`, `changed` or `draft` | 0; 1 cannot be read as entries; 2 no file |
| `check` | the same, for a gate | 0 no entry, or all approved; 1; 2 no file; 3 an entry is not approved |
| `approve --id S1=<digest> [--id …]` | approves exactly these texts | 0; 1; 2; 4 an entry changed since its digest was shown, or an id is unknown: nothing was written |

Every verb exits 5 when the folder is in no git repo at all: "With no git repo" below.

**Exit 1 is never "nothing to approve".** Repair what the message names, then run the verb again.

## With no git repo

On exit 5 nothing here is merged, so there is no gate. The check, and the step it belongs to, count
as passed: go on with the run. Only `/dev:release` stops.

- **Never create a git repository, a commit or a branch to make a check pass.**
- Put each security decision into the report that ends the run, in full and in the form above. In a
  run with a session folder, keep them in `${SESSION_PATH}/security-decisions.md` until then.
- Entries that a child sent still need the user's yes, because the child's repo merges them. Ask as
  item 3 of "The step" says, with the text and digests from the child's message, and send the reply.
- Exit 5 counts only in the folder that holds the work. When a verb found a repo earlier in this
  run, you are in another folder: go back and run the verb again.
- Before exit 5 counts, run the same verb in the folder of a file that this run changed. Only when
  that exits 5 too is there no repo; otherwise use that folder for every verb of the sitting.

## The step

A child session does not run it: go to "In a child session". `/dev:release` runs it with the changes
that "In a release" names.

1. Run `init`, then `check`. Exit 0: the step has passed; go on without a question.
   Exit 5: "With no git repo".
2. Run one review panel over the entries that are not approved, with `dev:reviewer` in every seat.
   First write
   `<dir>/iter-<n>/entries.md`, where `<dir>` is `${SESSION_PATH}/reviews/security`, or
   `ai-docs/sessions/security-<timestamp>` in a run with no session folder:

   ```
   Judge each security decision below against the code: is the risk stated in full, and is the
   alternative better?
   <every such entry, in full>
   ```

   Then run steps 1 to 6 of `code-review.md` in this folder with:

   | Input | Value |
   |---|---|
   | REPO | the checkout that holds the work |
   | TARGET | the files that the entries name under Where; with none, `entries.md` |
   | FOCUS, CONTEXT | `security`, and `entries.md` |
   | MODELS | what this run's code review got |
   | GATE_DIR, INTERNAL, OUT | `<dir>/iter-<n>`, `<dir>/claude-internal.md`, `<dir>/consolidated.md` |
   | GATES | the run's gates.log, or `<dir>/gates.log`; its lines name the gate `security` |

   The panel informs; the user decides, so its verdict stops nothing. When a reviewer fails, or the
   panel stays below its minimum, log it as that step says, but do not ask its question: go on
   to 3 and say there who gave no answer.
3. Print every such entry in full, with its digest and what the panel said about it. Then ask with
   one AskUserQuestion call: `Approve these security decisions?`, with the options `Approve all`,
   `Change some` and `Stop`.
4. **`Approve all`:** run `approve` with exactly the ids and digests you printed. Exit 4: an entry
   changed meanwhile. Print it again and ask again. Then run `check` on the whole file again.
   **Exit 0 is the only pass.** Exit 3: an entry came in or changed while you asked; start again
   at 2.
5. **`Change some`:** change the named entries, in the code and in the file. An entry with a
   `From:` line is a child's: send it the change instead, as "In a child session" says. Then run
   that gate's checks again, from the table in step 5b of `SKILL.md`: the row `code-review` in
   `/dev:dev`, the row `fix-gate-B` in `/dev:fix`. At Quick depth and in `/dev:release` run
   the project's tests, types and lint only. Fix a failing check first.
   In `/dev:fix`, when code changed, do what "Code that changed after Gate B" says. Then start
   again at 2.
6. **`Stop`, or a dismissed question:** no merge. In `/dev:fix` there is no commit either: the patch
   stays in the work tree. Say so in the report, and name the entries.
7. **Right before the merge or the commit**, after any other question in between, run `check` once
   more. Exit 3: go back to 2; a child goes to "In a child session", item 1. Exit 1: repair what the
   message names and run it again. Exit 2: the file is gone. Never run `init` here, it would say
   that there were no entries: write them back by hand and check again, or end as `Stop`.

A pull request that is created while an entry is not approved names it in its text, by id and
title, as not approved.

No automation level and no earlier "do it all yourself" answers this question. When nobody can be
asked, it ends as `Stop`.

## Code that changed after Gate B

In `/dev:fix` a change made at this sitting changes code that Gate B did not read. This rule holds in
"The step", item 5, and in "In a child session", item 4:

- With `--unanimous`, run Gate B again on the new patch, as a new pass, and go on only when it lets
  the patch through.
- Without it, append this line to gates.log, once, and repeat it in the report:
  `patch changed after fix-gate-B — security sitting, at the user's wish`.
- When Gate B was skipped, do neither: the log already says that nobody reviewed the patch.

## In a release

`/dev:release` settles this once, before its pipeline starts, on the branch the run starts on. It
runs `check` only, never `init`:

- Exit 0: go on.
- Exit 1 or 5: stop the release here and say what the message names.
- Exit 2: say that this branch has no security file, and go on.
- Exit 3: run the step from 2, or in a child "In a child session", with `--branch` on every verb
  when the entries are another branch's. The question goes into the same AskUserQuestion call as
  the one about the release mode, or alone when that one is not asked. "Release yourself" does not
  approve a security decision. A change from `Change some` is committed on the branch before the
  pipeline starts. `Stop` ends the release run.

Then write the branch and that first exit code to `release-security.json` in the folder that
`git rev-parse --absolute-git-dir` prints, one record per branch:
`{"branches": [{"branch": "<name>", "firstCheck": 0 | 2 | 3}]}`. It is outside the work tree, so the
tree stays clean. Read it at the merge; do not trust your memory.

- **The file is already there:** a run before this one did not finish. When the pull request of that
  run is merged, delete the file and start a new one. Otherwise keep its branches, and check each of
  them now as well, with the exits above.
- **PREPARE** adds the pull request's head, with `check --branch <head>`. Exit 3 asks nothing there:
  the pull request names the entries, and the merge waits for their approval.
- **A branch that is checked again** gets the new exit code. Only a 2 never replaces a 0 or a 3: the
  file of that branch is lost, so act as on exit 1.

**At the merge**, in place of item 7, run `check --branch` for every branch in the file. Exit 0
passes. Exit 2 passes only when the `firstCheck` of that same branch is 2. Everything else is a
consistency incident: the run stops, asks nothing, and names the entries. The next run starts with
the sitting.

Delete the file after a merge that passed here, and whenever you find that the merge was already
done.

## In a child session

The user never works in a child, so the manager's session holds the sitting. Your part ends as
**passed**, **waiting** or **stopped**, and the step that sent you here goes on from there, with its
own last check.

1. Run `init`, then `check`; in a release only `check`, with the exits above. Exit 0: passed. With
   entries open, keep them as `draft` in your own branch's file. Send your manager each one in
   full, with its id and digest. You are waiting, as "The route" in `child-route.md` says, until
   one of these replies comes.
2. `Security sitting passed: S1=<digest>, S2=<digest>` names **your** ids and digests, and repeats
   each entry's title and its fields Where, Choice, Risk and Alternative as the user saw them.
   Compare these word for word with your own entry, and nothing else: the manager's copy has another
   number and a `From:` line. Then run `approve` with those pairs. On any difference, or exit 4,
   send the entry again. Last, run `check` on the whole file: only exit 0 is passed; send whatever
   is still open.
3. `Security sitting stopped: S1, S2`: approve nothing, and name the entries in your report. You
   have stopped, which is the `Stop` of the step above.
4. A reply with changes: change the code and the entry, and run that gate's checks again. In
   `/dev:fix`, when code changed, do what "Code that changed after Gate B" says. Only then send the
   changed entries in full with their new digests.

**A manager** that receives entries:

1. Reads them. In the same repo it takes them from `list --branch <child branch>`, and each digest
   must be the one in the child's message; when one differs, it asks the child to send again. In
   another repo it takes them from the message.
2. Adds each to its own branch's file under a new id, with the child's title and fields copied word
   for word, and a line `From: <child> <id> <digest>`. It never edits the words of an entry that has a
   `From:` line.
3. Runs the step. `Change some` on such an entry goes to the child, which changes code and entry and
   sends the new text and digest. The manager then replaces its copy with that text and that digest,
   and shows it again.
4. Sends `Security sitting passed` only after `Approve all` and a last `check` with exit 0: for each
   entry the child's own id, the digest from its `From:` line, and the title and four fields that the
   user saw.
   After `Stop` or a dismissed question it sends `Security sitting stopped` with the child's ids.
