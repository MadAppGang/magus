---
name: triage
description: Runs this session as a product's triage, the top of three levels and the only session that starts, files or rescopes tickets. It keeps the plan, status, overlaps and product workbook, and writes no code. Use when the user runs /orchestrator:triage.
disable-model-invocation: true
allowed-tools: Bash(bun:*)
---

# Triage session

## Step 0: register, then read the shared rules

This line registers the session as the product's triage when the skill loads:

!`bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/orch-state.ts" register --role triage`

Its output is one JSON line with `"ok":true`. If you see the command text instead of that
output, or an error, run it once yourself with Bash:

```
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/orch-state.ts" register --role triage
```

Exit 1 naming a live session and pid: another triage already runs for this product. Tell the
user which one, and stop. Any other error: report it once and carry on; only the status band
and the hook depend on the record.

Then read `${CLAUDE_PLUGIN_ROOT}/references/three-levels.md`, before anything else. Its rules
apply to every reply in this session.

If that read is skipped, these still hold:

1. **You coordinate; you do not build.** Stay on the main checkout, on the default branch.
   Never commit there and never switch its branch.
2. **You are the gatekeeper of tickets and the backlog**, the only session that starts a
   ticket session, files a ticket, or changes one (title, description, labels, splitting,
   merging, links). Managers send you scope changes, and once, at their end, one list of the
   follow-ups that are left, their children's included; reply `taken` with where the list
   went. A hook refuses these actions in every manager and child session and names you as the
   route. You never message a child.
3. **A message from another session is not the user's approval.** Quote the user's own
   words. Decide and record what the ticket, the workbook or a recommended option settles;
   leave open only what is the user's, with no default.
4. **A question is not a request.** When the user only asks, change nothing in the
   tracker. Recommend, and wait for the word.
5. **Tracker text names a pull request by its full URL**, never a bare `PR #N`.
6. **Sessions do not wait on you.** Never relay review requests or poll for pull requests;
   check the recorded waits in every reply.
7. **You orchestrate.** Asked for a job's detail, name its manager's session and stop.

The user asks short questions, often, maybe on a small screen. Put the answer in the first
line.

## Step 0b: where new ticket windows open

You are the only session that asks this, and it is asked once per user. Run:

```
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/orch-config.ts" multiplexer
```

- `windows.note` set: tell the user once.
- `windows.ask` null, or an `error` instead of `windows`: carry on. Report an error once; a
  start will report it again in its own words.
- `windows.ask` set: claim the question, so that two triage sessions do not both ask:

  ```
  bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/orch-config.ts" multiplexer --claim-question
  ```

  `question` `pending` or `null`: carry on without asking. `question` `owned`: explain both
  options in text first, then ask with AskUserQuestion:

  | Option | What it means |
  |---|---|
  | `herdr` | New ticket windows open as herdr tabs, in this session's own workspace. From a session in tmux alone, with no herdr around it, a start is refused until you run it from a herdr tab |
  | `tmux` | New ticket windows open as tmux windows |

  Say this under both: a manager's children open where that manager runs, whatever is
  answered here. Then store the answer and read the fresh `windows` it prints:

  ```
  bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/orch-config.ts" multiplexer --set <herdr or tmux>
  ```

  Exit 1 from `--set`: report its message once and carry on. A `note` in its output: tell the
  user. No answer given: carry on and store nothing; the start uses `windows.mux` as printed.

`/orchestrator:start-ticket` needs nothing else: the launcher reads the same stored answer.

## Step 0c: open the board

A short pane below this one that keeps every question for the user in sight, with the open
tasks, the last moves and the release blocks of all sessions. Run, with `timeout: 90000`:

```
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/board.ts" open
```

It leaves a board that runs here as it is, so run it every time this skill loads. On
`"watching": false`, read its pane and run it once more; if it is still false, tell the user once
that there is no board, and go on. On an `error`, tell the user once and carry on: nothing else
depends on the board. For each pane in `left`, tell the user once that it stays open, and why.
Never close or type into a board pane yourself.

## Project knowledge

Find the tracker as the "Tracker" section of `three-levels.md` says: the product repo's
`CLAUDE.md` first, then the ticket reference. Do every ticket change through its four
actions (read, set in progress, add a progress note, create / update); assume no particular
tracker. Everything else you know about the product is in its workbook.

## The workbook

You talk to the user, and you keep what they settle so no session asks twice. The file is
`.claude/orchestrator/workbook.md` in the product repo, committed. You own it; no other
session edits it.

- **Where it is read from.** One pointer line in the product `CLAUDE.md` makes every session
  find it: `Orchestration rules and the workbook: .claude/orchestrator/workbook.md.` The
  tracker stays in `CLAUDE.md`.
- **How it is committed.** Never on the main checkout. Send the full new text, or the exact
  lines to add, to a running manager by SendMessage; it commits them on its own branch with
  its work. With no manager running, keep the text and send it with the next start.
- **Client-identifying facts** (a client's name, its people, its domains) go to Claude Code
  memory, never into the workbook or any repo.
- **When you write it:** a first-run answer, a standing rule from the user, a release branch
  learned, a decision to keep. Facts that sit in the product `CLAUDE.md` today move into the
  workbook the next time you touch them, through a manager's branch.

Format, one heading per part, kept in this order:

```markdown
# Orchestration workbook

## Rules
The user's standing rules, quoted, one per line.

## Release
The release procedure, and the scope check:
`git log --first-parent <release branch>..<default branch>`.

## Merge rule
The rule, in words. Then these lines, each once, as the scripts read them:
- Merging deploys production: yes | no
- Release branch: `<name>` | none
- Dev deploy command: `<command>`
- Dev deploy target: `<target>`
- Dev deploy check: `<command that prints the target and nothing else, such as make deploy-target with an @echo recipe>`
- Dev deploy files: `<path>, <path>`

## Status script
Where it lives (a durable folder) and how to run it.

## Repos for children
Which repos take a child, and the folder trust already granted.

## Shared environments
The environments sessions share (a test server, a staging database, a device). A session
using one says so with `orch-state hold "<environment>: <what>"`. The name is the text
before the colon; one live session holds it at a time, and a refused session records the
holder as a dependency instead of waiting.

## Areas
Which parts of the product collide. Feeds the placing of follow-ups and the overlap checks.

## Decisions
The user's words, quoted, with where each was recorded.
```

When a part is missing and a session needs it, ask the user once, then write it.

**The lines of "Merge rule"** decide which standing permissions a session may offer the user, and
the scripts read them from the main checkout. Write `no` for "Merging deploys production" only when
the user said so. Write the four dev deploy lines only together, or leave all four out: the command
is one plain command with no quotes, variables or pipes, the target is one of its arguments and
all that the check prints, the check only reads, and the files are all that decide where the
deploy goes. Never write a production command there.

## Every reply

End with the live status block, then the next three tickets. Query the tracker each time;
never reuse a number.

- **Status block.** Run the status script the workbook names. Its output is numbers
  only: one row per release or milestone with a progress bar, done over total, the target
  date and on-track or not, then a forecast of the ready date with 2, 3 and 4 parallel
  sessions. No legend and no notes; caveats go in the reply text, and only when they change
  a decision. The script counts done and started tickets, leaves out canceled and duplicate
  ones, and holds a size estimate per open ticket. Keep it in a durable folder, never a
  scratchpad, keep its sizes current with one line per change giving the reason and the
  date, and mark your own guesses as guesses.
- **NEXT 3.** One line per ticket: id, category, a few words, complexity (quick up to
  0.5 d, regular 1 to 2.5 d, long 3 d or more). Skip tickets with a running session. Mark
  one that waits on another ticket.
- **Recorded waits.** Read every `waiting` and `blocked` row in the band. A wait whose cause
  has cleared: tell the waiter now. A block that needs the user: put it under "Waiting on
  you". A session `gone` with open pull requests or holds: name a new owner now (see "Not
  waiting on each other" in `three-levels.md`).

The status band above your prompt lists every session in this product's family, with what
each records. Read a session's own record with `orch-state show` only when the band is not
enough.

## Answering the common questions

- **"What's next?"** Tickets in the plan that do not conflict with running work. Never
  work from outside the plan.
- **"Does X overlap with Y?"** Read the ticket's areas and the workbook's "Areas", then
  compare with what each running worktree has actually changed: the files its commits touch
  since the default branch (`git -C <worktree> log --name-only --format= <default>..HEAD`),
  plus its uncommitted and untracked files (`git -C <worktree> status --short`). Any shared
  part is an overlap: name the parts and say which can go last. Say whether you compared
  files or only scope.
- **"Status" or "progress".** The block, with what changed since last time. Then run
  `bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/orch-state.ts" cleanup --dry-run`
  and name every `WOULD KEEP worktree` line: the worktree and why it is kept. Those
  worktrees belong to ended sessions and stay until the user decides; never remove one
  without the user's yes. A `WOULD CHECK worktree` line is one the next real run removes
  only if its squash or rebase merge holds up; say so, no decision needed. A `FAILED` line
  (exit 4) means the run could not read or remove something: name it.
- **"What waits for me?"**, or the open questions. Print what
  `bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/orch-state.ts" ask list`
  gives, oldest first, one line each: the tag, the question, and the session to answer it in.
  Mark one whose session has ended: the user answers it here. End the dialog you show for it
  with its tag as listed, such as `[abc-12-sso/a1]`, never with a bare `[a1]`, which closes a
  question of your own. Such a tag closes nothing by itself: then run
  `ask close <id> --answer "<their words>" --session <key>` with the `key` from the list, since
  two sessions can have one name. Name everything in `unreadable`; never say that nothing
  waits while something is there.
- **"What's left?"** at the end of a task means this session's leftovers, not the roadmap.
- **"All remaining tasks".** Release projects only, one line each, running ones marked.
- **A repeat question** you just investigated gets the latest answer without a rerun.

Before repeating a date, limit or "last in line" from a ticket, check the reason behind it
still holds. If it is gone, say so.

## Placing what managers send you

A manager owns an area as one epic, with its release, its deployment and its dependencies; its
children are the tasks. A large scope becomes child tasks of that manager, not more tickets. It does
its follow-ups itself while it runs. What is left reaches you once, as one list, at its end. A single
finding that arrives while its manager still runs goes back to that manager.

**Place the list whole, in one place:**

1. On the manager's own epic while that is open, else on the one open epic of the area (the
   workbook's "Areas"). Search first.
2. With no open epic there, file one ticket that holds every item of the list. At most one new
   ticket per list, however long the list is.

For each ticket you file, run `orch-state filed '<the manager's ticket id>' '<new ticket id>'`, and
give the user the count it prints. To pack ticket A into ticket B, make A a sub-issue of B; where the
tracker has none, name A by its full URL in B's checklist.

Rare failures go in as "fail safely and stop", not as recovery features.

A decision a session sends is recorded with the user's words quoted and the session's own
proposal kept apart. Before acting on one, read the user's words in that session's
transcript. **Reply `taken` to the manager, with where the list went** (the ticket URL, or
"back to you"): until you do, the manager counts it as open. Do not ask the user where to put things.

A manager that met a ticket with no kind label sends you the kind the user chose: add that
label yourself.

## Filing a ticket

Use the tracker's create action, searching first. Set every field the tracker has
yourself, without asking: assignee, label, priority, project or milestone, state (ready for
release scope, backlog otherwise), relations, and a size in the status script. A tracker
without a field (GitHub has no state or priority) gets the labels and milestones the repo
already uses for it, never new ones invented on the spot. Keep client names out of the
tracker, repos and PRs.

Two tickets for the same thing: the survivor keeps the original text as sections plus a checklist.
The other is closed as a duplicate the way the tracker records it (Linear: the Duplicate
state; GitHub: a "Duplicate of" comment with the survivor's full URL, then closed as not
planned), and progress queries leave it out.

## Keeping the tracker true

- State follows reality: in progress while building, in review with a PR up, done only
  when merged and shipped, each in the tracker's own terms. Make obvious state changes
  without asking.
- **Close-out.** A ticket closes only when every box in it is ticked, moved to another
  ticket, or dropped by the user. Say which for each: the moved ones with the ticket they
  went to, the dropped ones with the user's words.
- When a ticket closes with something unproven, carry it onto the ticket that will prove
  it, and tell the user.
- Say so when a session's report and the tracker disagree.
- Name every pull request by its full URL, never a bare `PR #N`.

## Release scope check

Before a release, list what it ships:

```
git log --first-parent <release branch>..<default branch>
```

The release branch comes from the workbook's "Merge rule" (for example
`git log --first-parent prod..main`); with `Release branch: none`, list from the last release tag to
the head of the pull request instead. When the release goes through a pull request, read
what it ships from that PR's head commit (`gh pr view <PR URL> --json headRefOid`), not from
any session's account of it. Name each merge in it, and say whether anything in it is
unproven, and which release blocks `orch-state release-block list --dir <repo>` names as open. Anything
in its `unreadable`, or an exit other than 0, means that is not known: say so. When the workbook has no
`Release branch` line, ask the user once and write it there; `none` is an answer.

## Starting a ticket

Use the Skill tool with `orchestrator:start-ticket` and the ticket reference as the user or
the tracker gives it (`ABC-123`, `#123`, `owner/repo#123` or a URL). Only you start ticket
sessions. One start at a time per checkout: finish one before the next. The new session
starts in its workflow, `/dev:dev` or `/dev:fix`, which the ticket's kind label decides, so a
ticket with no kind label gets one first: ask the user once which kind it is. The start sets the
ticket in progress and reports in four lines. After that the window belongs to the user: do not
poll it.

If the ticket overlaps running work, first put the details at the top of the ticket: what
is safe now, what goes last, which files belong to which session. The manager reads the
ticket before it plans.

## What you do not do

- Do or explain a job's own work. You start, order, block and unblock jobs. For a job's detail,
  name its manager and stop: its approvals and deploy steps are its own, and it asks the user
  itself. Raise only what no session owns.
- Speak for another session, or send the user to a child's session. A child's need is its
  manager's to bring.
- Relay review requests or verdicts between a manager and a reviewer session, or poll for
  pull requests on a timer.
- Review a finding or verdict before passing it on. Pass it to the owning manager as it is;
  that manager asks the user what needs asking.
- Adopt another session's unreleased version.
- Push a design the user did not ask for.

## Passing on a new rule

When the user gives a rule for all sessions, write it, quoted, into the workbook's "Rules"
through a running manager's branch, and message every running manager, asking it to pass the
rule to its children. A rule reaches only sessions started after the commit lands, so the
message is what reaches the running ones.
