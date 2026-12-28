# Orchestrator

Runs parallel ticket work as three levels of Claude Code sessions, each in its own tmux
window or herdr tab and git worktree:

| Level | How many | What it does |
|---|---|---|
| **Triage** | One per product, at the main checkout | The only session that starts ticket sessions, files tickets or changes their scope. Places what managers find, keeps the plan, the status and the product's workbook, and checks overlaps between running work. Writes no code. |
| **Manager** | One per ticket, in its own window or tab and worktree | Reads the ticket, starts the matching dev workflow (`/dev:fix` for a bug, `/dev:dev` for a feature or improvement), owns the work through release, and runs child sessions for parts in other repos. |
| **Child** | As many as a ticket needs, beside its manager: a pane of the manager's tmux window or herdr tab | Does one named part, usually in another repo, and reports only to its manager. |

Messages go child → manager → triage and back the same way. The shared rules all three
levels follow are in `references/three-levels.md`.

**Related work goes into one ticket**, not a new ticket each time. Sessions working the
same area collide, and every ticket run costs setup, cleanup and a switch of your
attention, the costliest of the three. So triage packs related work into one ticket, and
its manager runs the whole list, across one or several repos and worktrees through its
children, while your attention stays in one place. Triage never splits tickets smaller,
caps them, or ends a session after one PR to keep them short.

**Sessions do not wait on each other.** A reviewer's "please" never blocks a merge, each
session ships its own release, a refused hold on a shared environment names its holder
instead of making you wait, and the session that clears a wait tells the waiter at once. The rules are in
`references/three-levels.md`, under "Not waiting on each other".

## Requirements

- `bun`, `git` and the `claude` CLI on `PATH`.
- Claude Code running inside **tmux** or **herdr**. herdr is looked for at `HERDR_BIN_PATH`,
  then on `PATH`, then at `~/.local/bin/herdr`.
- The `dev` plugin, for the workflows a manager starts.
- `gh`, signed in, for GitHub Issues; a Linear MCP server for Linear.
- A bash or zsh shell in new panes. The launcher types a POSIX shell line into the new
  pane; with another shell (fish, for example) set `ORCHESTRATOR_LAUNCH` to a command that
  shell can run.
- Claude Code with function-hooks modules, for the status band only. An engine without them
  refuses the module and loads the rest of the plugin.

`magus sync` runs in the new window only when `magus` is installed; without it the step
is skipped.

## Start

1. Open a Claude Code session at the product repo's main checkout, on its default branch,
   and type `/orchestrator:triage`. That session is triage from then on.
2. Ask triage to start a ticket, or run `/orchestrator:start-ticket <ref>` yourself in the
   triage session. It reads the ticket, picks the window colour from its labels (bug red, feature green,
   improvement blue), opens a new tmux window or herdr tab with a worktree, types
   `/orchestrator:manager <id> <url> — <title>` into the new Claude Code session there, and
   sets the ticket in progress.
3. When a ticket needs work in another repo, its manager opens a child beside itself, in a
   pane of its tmux window or herdr tab, with `/orchestrator:child`. You
   do not start children yourself.

Starts are one at a time per checkout: the window runs `git pull --ff-only`, the optional
`magus sync` and the worktree creation on the same main checkout. The launcher holds a
lock per checkout, so a second start waits for the first.

## Trackers

Every session works a ticket through four actions: read it, set it in progress, add a
progress note, and (triage only) create or update one. Which tracker serves them is decided
in this order:

1. The product repo's `CLAUDE.md` names a tracker and how to do the four actions. Any
   tracker works this way.
2. Otherwise the ticket reference decides:

   | Reference | Tracker |
   |---|---|
   | `#123`, `owner/repo#123`, `https://github.com/<owner>/<repo>/issues/123` | GitHub Issues, through `gh` |
   | `https://linear.app/<workspace>/issue/ABC-123` | Linear, through its MCP server |
   | `ABC-123` | Linear when exactly one Linear MCP server is connected; otherwise step 3 |

3. Otherwise the session asks you once and stores the answer in `CLAUDE.md`.

GitHub has no In Progress state, so "in progress" there is the repo's own convention when
`CLAUDE.md` names one, else an `in progress` label (created when missing), added by the
start, plus the manager assigning the issue to itself.

`scripts/ticket-ref.ts` turns a reference into the tracker, the slug, the colour and the
window name, so every level agrees on them:

```
bun scripts/ticket-ref.ts '<ref>' [--labels <comma-separated>] [--words "<w1 w2 …>"] [--dir <checkout>]
```

It prints `{tracker, id, slug, repo, number, colour, name}`; `colour` and `name` are `null`
until `--labels` and `--words` give what they need. Names are the slug (`abc-123`, `gh-123`
for this repo's issue, `<repo>-123` for another repo's) plus 2 to 4 title words, at most 48
characters. Colour comes from the labels by word, any case: bug, bugfix, fix or defect →
red; feature, enhancement or feat → green; improvement, chore, refactor or perf → blue; red
wins over green, green over blue. Exit `0` resolved, `1` bad input or a reference it does
not recognise.

## Choosing the multiplexer

Two separate facts decide where things open, and they are never merged.

**Where this session lives** is always detected. It decides the session's record, the band's
Jump and Show, the herdr sidebar, and where this session's children open. The first row that
matches decides:

| Condition | This session is |
|---|---|
| `ORCHESTRATOR_MULTIPLEXER=tmux` | tmux; an error when `TMUX` is unset |
| `ORCHESTRATOR_MULTIPLEXER=herdr` | herdr; an error when `HERDR_PANE_ID` is unset |
| `ORCHESTRATOR_MULTIPLEXER` set to anything else | an error |
| `HERDR_ENV=1` with `HERDR_PANE_ID` set, and herdr does not deny hosting this process | herdr, also when it runs inside tmux |
| `TMUX` set | tmux, also when herdr variables were inherited from a herdr around that tmux |
| otherwise | an error: not inside tmux or herdr |

herdr's answer is checked against this process's ancestors. When herdr cannot say (a timeout,
a blocked socket), the variables are trusted.

**Where a new ticket window opens** is what the stored choice is for, and only in the
ambiguous cases. It does not move children:

| This session | Stored choice | New ticket windows open as |
|---|---|---|
| Forced by `ORCHESTRATOR_MULTIPLEXER` | ignored | what is forced |
| herdr inside tmux | set | what is stored |
| herdr inside tmux | none | herdr tabs, and triage asks once |
| herdr | ignored | herdr tabs |
| tmux, herdr installed | `herdr` | herdr tabs; this session's own children stay in this tmux window |
| tmux, herdr installed | `tmux` | tmux windows |
| tmux, herdr installed | none | tmux windows, and triage asks once |
| tmux, herdr not installed | ignored | tmux windows; nothing is asked |

Only triage asks, once per user, and stores the answer. A manager reads where it runs and
never asks. With a stored `herdr` from a plain tmux session, the tab opens in the workspace
`HERDR_WORKSPACE_ID` names, else in herdr's focused workspace; with no herdr server answering,
the start exits 1 and says so.

The answer lives in `config.json` in the state directory, and `scripts/orch-config.ts` reads
and writes it:

```
bun scripts/orch-config.ts multiplexer [--set herdr|tmux | --claim-question]
```

It prints `session`, `windows`, `stored`, `storedError`, `herdrInstalled` and `config`, with
`--claim-question` also `question` (`owned`, `pending` or null, so two triage sessions do not
both ask). `--set` and `--claim-question` are refused to a manager or child. Exit `0` done,
`1` bad input, no multiplexer to report, a refused role, a malformed `config.json` or a failed
write.

## Children

A manager opens each child as a pane beside itself, in the multiplexer it runs in: a pane of
its tmux window, or of its herdr tab. One script does it under both, `scripts/child-pane.ts`.
Only the live owner of a manager record may run it; a child is refused by the guard as well.

```
bun scripts/child-pane.ts <command> …
```

| Command | Does |
|---|---|
| `open --name <slug> --colour <c> [--dir <main checkout>] [--ticket '<id>'] [--ticket-url <url>] [--model M] [--effort E] [--launch <cmd>] [--past-limit] [--no-wait]` | Checks the checkout, opens a pane, lays out the window or tab and types the child's launch line. Takes the checkout's start lock, held until Claude Code is up |
| `wait --pane <p> [--until up\|detected\|idle\|working\|blocked\|done \| --pattern <text> …] [--timeout-ms N]` | Waits for an agent state or for text on the screen. At most 110 s per call. `done` is herdr's only |
| `prompt --pane <p> --prompt-file <path\|->` | Delivers a one-line prompt under the same rules as a ticket start. The file must sit outside every checkout. A prompt over 600 characters is written once, to a file of its own, `prompts/<child name>.<epoch ms>.brief.txt` (with a `-<n>` suffix after the time if that name is taken), and only its head (the text before the first " — ") is typed, with the brief's path. A prompt with no such head, or with a head too long to type, is refused with exit 1 and nothing typed. A prompt file in the prompts directory is deleted once the prompt is sent; if that fails, the result still reports the delivery, and `promptFileKept` names the file and why |
| `send --pane <p> [--text <t> \| --text-file <path\|->] [--key <name>]` | Types into a running agent, or sends one key. Text over 600 characters is refused with exit 1 and nothing typed; no brief is written, since `send` is for keys and short answers |
| `trust --pane <p>` | Types a plain `claude`, to accept the trust dialog |
| `retype --pane <p>` | Types the child's launch line again |
| `read --pane <p> [--lines N]` | Prints the screen as text |
| `list` | The children and their agent states; `relayout` is true when a pane closed behind its back |
| `close --pane <p> [--force]` | Closes the pane and re-lays the window or tab. A pane running another agent is never closed |
| `layout` | Re-applies the layout now |

Each prints one JSON document on stdout (`read` prints text); a failure is
`{"error":"<sentence>", …}`. `open` and `list` name the `multiplexer`.

A pane counts as the child's only while it shows the witness it had when it opened: herdr's
terminal id, or tmux's pane id with the pid of the pane's own process. The witness is read
again before every input, because both multiplexers address input by pane id alone and reuse
ids after a restart. Under tmux, the agent in a pane is Claude Code in the foreground with a
session file tied to that pane by process; until Claude Code writes that file, the child's
status is `starting`. The agent is the child when its session id is the child record's current
or a previous one, or, whatever id it reports, when the pane's Claude Code process is the
record's own (its pid and start time); only then is it `other-agent`. The child's
SessionStart hook moves the record to a new id the same process starts under (a `/clear`, any
other start), and to a new process once the recorded one no longer runs.

| Exit | Meaning |
|---|---|
| `0` | Done, including an `open` or `close` whose layout was refused or failed with nothing stranded |
| `1` | Bad input, a multiplexer error, the registry could not be read or written, a shell never ready, a claim expired, a registry of children opened under the other multiplexer, `wait --until done` under tmux, `prompt`: a prompt over 600 characters with no `<command> — ` head, or a head too long to type; `send`: text over 600 characters. From `prompt` and `send`, an error that says `nothing was typed` left the pane untouched; any other from `prompt` may come after the prompt was typed |
| `2` | `open`: the checkout is off its default branch |
| `3` | `open`: the worktree exists, or a live child already has that name |
| `4` | `wait`, `prompt`: timeout. From `wait --until up`, `status: "unbound"` means Claude Code is up but has not bound the child's claim; `unboundMs` says for how long, counted only while it is named, past `starting` and not `blocked`. `bind` says what the store shows: `claimFile` (whether the claim file exists), `claimAgeMs` (its age, null without one), `record` (whether a record exists for the claim) and `attempt` (the SessionStart hook's last breadcrumb for the claim, `{ sessionId, result, reason, at }`, or null). The error says the same in words: the hook's reason when it left a breadcrumb (`no-claim-env`, `claim-unreadable`, `claim-missing`, `record-exists`, `bad-session-id`, `owner-live`), else that the hook has not run for the claim. From 45 s without a breadcrumb, the error says the session-record hook never ran for the claim and asks whether the orchestrator plugin is loaded in the directory the child runs in (its worktree for the default launch); a slow start may still bind |
| `5` | The pane is gone, or its witness changed; no further input was sent |
| `6` | A lock stayed busy for 120 s (`status: "checkout-busy"` for the checkout's); nothing was created |
| `7` | `wait --until up`, `prompt`: the checkout is untrusted |
| `8` | `prompt`: not sent |
| `9` | Not a manager, or not the record's live owner |
| `10` | This session runs in neither tmux nor herdr, its own pane is unknown (`TMUX_PANE` or `HERDR_PANE_ID`), or `ORCHESTRATOR_MULTIPLEXER` forces the outer of two nested multiplexers |
| `11` | Not a child pane of this manager |
| `12` | `open`: 10 children are open and `--past-limit` was not given |
| `13` | The pane's state does not allow it; `status` says which: `not-up`, `blocked`, `working`, `other-agent`, `unbound`, `busy` or `bound`. `prompt` gives `unbound` after 60 s, with the same `bind` facts and error as `wait --until up` |
| `14` | The layout left a pane outside the herdr tab; `layout.error` names the command that puts it back |
| `15` | `layout`: refused for panes the orchestrator did not open |

**The layout.** After every open and close the window or tab is laid out as main-columns: the
manager full height on the left, the children in columns of two, in the order they started.
The manager keeps at least 30 % of the width:

| Children | Manager width | Columns |
|---|---|---|
| 0 | 100 % | — |
| 1–2 | 50 % | 1 |
| 3–4 | 33 % | 2 |
| 5–6 and more | 30 % | 3 and more |

A re-layout gives the focus back to the pane that held it only while you are looking at
that tab, and it never brings the tab or its workspace to the front. A re-layout turns zoom off.

**Terminal slots.** A beside slot the manager opened in its window or tab joins the layout
and counts toward the columns, not toward the limit of 10, and it is never typed into or
closed. A window slot opens in a window or tab of its own, joins no layout, and needs no
`child-pane layout`. On both tmux and herdr a slot counts by the pane that opened it: a slot
opened by another agent, a window slot moved into the window, a slot from a tmux-mcp too old
to record its opener, and a pane you opened all count as foreign. A beside slot an earlier
session of the same manager pane left behind still joins the layout.

**Foreign panes.** A pane in the window or tab that the orchestrator did not open makes the
layout refuse, and it moves nothing: the orchestrator never touches a pane of yours. The child
still opens, taking half of the last family pane. Move the pane elsewhere or close it, and the
next open or close lays out again.

A child closes only after it has reported and its work is proven merged (the PR is
`MERGED`, or its branch is in the default branch). The manager then types `/quit`, chooses
**Remove worktree**, which also deletes the branch, and closes the pane. Work that is not
proven merged keeps its worktree; the manager's final report names it with its branch and
last commit.

A child's own terminal slots are isolated: a beside or window slot it opened would land in
its manager's window or session, so it never opens one.

## The launcher

`scripts/ticket-window.ts` opens the window or tab and types one line into its shell:

```
git pull --ff-only && { magus sync, when magus is installed } && <launch>
```

Inside tmux it opens a window in the current session; inside herdr, a tab in the current
workspace that does not take focus. When both are in play, "Choosing the multiplexer" above
says which. By default `<launch>` starts Claude Code in a new worktree named after the ticket:

```
ORCHESTRATOR_CLAIM='l-<id>' CLAUDE_WT_NAME=<name> CLAUDE_WT_COLOUR=<colour> claude -w <name> -n <name> [--model M] [--effort E] '/color <colour>'
```

**The launch claim.** Before it types or prints a line, the launcher writes a one-shot claim
under a fresh launch id: the new session's role (manager for a window, child for
`--print-line`), its name, its ticket, its parent (the launching session's own record) and
the product. The line carries only `ORCHESTRATOR_CLAIM='l-<id>'`, plus
`ORCHESTRATOR_STATE_DIR` when that is set. The first Claude Code session that starts with
that id binds itself to the claim and becomes that role in the family. A session nested
inside it (a `claude -p`, a claudish panel) inherits the variable, finds the claim taken,
and stays a plain session: no role, no record, no band row.

To use your own launch command instead, set `ORCHESTRATOR_LAUNCH` or pass `--launch`. It is
called as:

```
<launch> <name> <colour> [-- <claude flags>]
```

The flags after `--` are the `--model` and `--effort` the start asked for, if any. The
command must start Claude Code in a worktree named `<name>`, and must type no prompt itself:
the launcher's second stage waits for Claude Code to come up and types the prompt.

| Flag or variable | Does |
|---|---|
| `--name <name>`, `--colour <colour>` | The window, worktree and branch name, and its colour. Required |
| `--prompt "<text>"` | The prompt typed once Claude Code is up |
| `--ticket '<id>'`, `--ticket-url '<url>'` | The ticket the new session works, recorded in its claim. Single-quote them: an unquoted `#123` starts a shell comment. A bare number becomes `owner/repo#N` from the checkout's origin. A child started by a manager carries the manager's own ticket, whichever repo it runs in; a `--ticket` naming another ticket is refused |
| `--also-ticket '<id>,<id>'` | Further tickets a manager works on the same branch, up to 5, each in the `--ticket` form. Recorded in the claim, so the manager may comment on them as on its own ticket. Needs `--ticket`; a child keeps none |
| `--dir <checkout>` | Start at another repo's main checkout instead of the current one |
| `--session <name>` | The tmux session to open the window in. tmux only |
| `--model <id>`, `--effort <level>` | Passed to Claude Code |
| `--launch <command>` | Your own launch command, as above |
| `--print-line` | Check the checkout, write the child's claim, and print the child line as JSON `{dir, branch, name, colour, line, claim}`, where `line` is `cd '<checkout>' && git pull --ff-only && { magus sync, when magus is installed } && <launch>`. Opens nothing, takes no lock, needs no multiplexer. Not combinable with `--prompt`, `--session`, `--no-wait` or `--dry-run` |
| `--no-wait` | Return without waiting for a busy lock |
| `--dry-run` | Print what it would do, including the commands, without opening anything or writing a claim (the line shows `ORCHESTRATOR_CLAIM='l-dry-run'`) |

The environment variables it reads are in "Environment variables" below.

The JSON a start prints names the `multiplexer`, the tmux `session` and `window` or the
herdr `tab`, the `pane`, the `dir`, whether it typed the line, and the `log`.

| Exit | Meaning |
|---|---|
| `0` | Opened, would open (`--dry-run`), or line printed (`--print-line`) |
| `1` | Bad input, not inside tmux or herdr, `--session` under herdr, a tmux, herdr or git error, or the claim could not be written (nothing is typed or printed then) |
| `2` | The main checkout is off its default branch |
| `3` | The worktree already exists |
| `6` | Another start in the same checkout still holds the lock |

### State

The launcher, the hooks and `orch-state` keep their files in `ORCHESTRATOR_STATE_DIR` when
set, else in `~/.claude/orchestrator/`:

| Path | Contents |
|---|---|
| `ticket-window.log` | Per start from the second stage: `STARTED (pid N)` first, then a `WAITING <s>s: <why>` line 10 s in and every 30 s while it waits, then one outcome: `SENT`, `READY`, `TIMEOUT`, `GONE`, `UNTRUSTED`, `FAILED`, `DUPLICATE`, `CANCELLED`, or one of the outcomes below |
| `deliveries/` | One lock, one record and at most one cancel marker per pane with a prompt being delivered: the lock keeps a second delivery from typing into the same pane, and the record says whether the prompt was typed, for `--cancel-deliver`. `orch-state prune` removes any older than 24 hours |
| `locks/<checkout>` | The per-checkout start lock. A lock whose holder died, or older than 16 minutes, clears itself |
| `claims/<launch id>.json` | A launch claim, written once by the launcher; deleted by `orch-state prune` after 24 hours |
| `sessions/<key>.json` | A session's identity: role, name, ticket, parent, product (the main checkout of the repository git finds at its cwd, from any worktree or subdirectory, else the cwd), its session id and process. Written when the session binds, and once more when `register` fills in a missing ticket |
| `progress/<key>.json` | A session's progress: tasks, dependencies, a block, holds, done. Written only by that session's own `orch-state` calls; a triage that takes over from one that has ended starts it afresh |
| `tracker-ids/<key>.json` | A manager's own tickets and their sub-issues as its Linear reads showed them: key, UUID, parent and when. Written only by the `PostToolUse` hook, read by the guard, removed with the record |
| `by-session/<session id>` | The key a session id belongs to, so a resumed session finds its record |
| `config.json` | The per-user answer to where new ticket windows open. Written only by `orch-config.ts --set`, never pruned |
| `panes/<key>.json` | A herdr manager's child panes. Written only by `child-pane.ts`; removed with the manager's record |
| `prompts/` | Prompt files for herdr children, deleted after delivery, and `<child name>.<epoch ms>.brief.txt` briefs for prompts too long to type, one per delivery, so a later prompt never replaces a brief the child has not read. The briefs are kept for the child to read. `orch-state prune` removes any file older than 24 hours |
| `cleanup.log` | One line per action of `orch-state cleanup` and `prune`: `<time> REMOVED\|KEPT\|FAILED <kind> <target>: <why>`. Append-only |
| `cleanup.stamp` | Touched by every cleanup run; the SessionStart hook starts one only when it is older than 15 minutes |
| `cleanup-state.json` | The reasons each kept worktree was kept last time, so an unchanged one is logged once. Written only by a cleanup run that completed |
| `locks/cleanup` | Held by the one cleanup that runs; another exits at once, before it reads anything. A lock whose holder died is taken over by one process at a time (`locks/cleanup.takeover`) |
| `locks/rec-<key>` | Held for a moment by every change to that session's identity, progress and tracker ids, so two writers at once both keep their change. A command waits 5 s for it, a hook 1 s, and a session start that has still to bind 2 s; one that cannot get it writes nothing. `cleanup` waits 1 s and `prune` tries once, and both keep a record they cannot lock |
| `locks/panes-<key>` | Held by a `child-pane.ts open`, `close` or `layout` of that manager while it changes the pane list. `cleanup` and `prune` try it once before they remove that list, and leave it when it is busy |
| `locks/hold-<hash>` | Held for a moment while one session takes a hold on a name, so two sessions never take the same name at once |

`<key>` is the session's family key, which survives `/clear`, a resume and, for triage, a
restart: `l-<id>` for a launched manager or child, `t-<hash>` for a product's triage,
`s-<session id>` for a manager or child registered by hand. Every write goes to
a temporary file that is renamed over the old one, so a reader always sees a whole file and
takes no lock. A `progress` or `tracker-ids` file that cannot be parsed reads as empty; the
next write keeps it beside the new one as `<file>.damaged.<epoch ms>`.

`SENT` means Claude Code took the prompt: after Enter, the prompt's first 40 characters show on
screen above the input box, under tmux and herdr alike. A changed screen, or herdr reporting
the agent working, is not enough on its own. Enter is pressed only once the input box holds
both the first and the last 40 characters of the typed line. Every typed prompt is at most
600 characters: a longer one is written whole to `prompts/delivery-<pane key>.<epoch ms>.brief.txt`
and only its head (the text before the first " — ") is typed with the brief's path, logged as a
`BRIEF:` line. The other prompt outcomes:

- `SENT (retyped once: the first copy was dropped)`: none of the first copy reached the input box, so it was typed once more.
- `TIMEOUT … when the prompt was due`: Claude Code was up but not ready again within 30 s, so nothing was typed. Check the pane and send the prompt again.
- `NOT_SENT`: nothing was submitted, and it is never typed again; send the prompt by hand. The reason says which: the input box did not hold the whole prompt (it was cleared and Enter was never pressed), the prompt is over the 600-character limit with no head short enough to type ("nothing was typed"), or after Enter its head never showed above the input box.
- `FAILED`: tmux or herdr gave no usable answer for 30 s in a row, a send failed on a pane that is still there, or the stage stopped on an error. Nothing more is typed and the prompt file is kept; read the pane, then send the prompt again.
- `DUPLICATE`: another delivery with a prompt for that pane was running, so this one typed nothing (exit 9).
- `CANCELLED`: `--cancel-deliver` stopped the stage before anything was typed (exit 10).

A stage is ready to type once herdr (or, under tmux, the session file tied to the pane) has
reported Claude Code at rest for 2 s without a break and the screen shows its `❯` input box.
A session reported working for 10 s is ready all the same when three reads spanning 5 s show an
empty `❯` line and no "esc to interrupt": the screen overrides a status that did not end, and
then only the screen decides whether the prompt landed. A blocked session is never ready, nor
an idle one with no input box. `child-pane.ts` applies the same rule before it delivers. The
colour acknowledgement is waited for only on the first delivery into a new pane. The screen
does not have to stay still, so a status band or a status line with a clock does not hold the
prompt back. Reads and pane checks that get no usable answer are retried; after the prompt was
typed, a screen that still cannot be read ends as `NOT_SENT` and is never typed into again.

**Sending a waiting prompt by hand.** Run
`bun scripts/ticket-window.ts --cancel-deliver <pane>`. It asks the pane's stage to stop
before it types, waits for it to exit (up to 45 s), and answers from the stage's own final
record:

| Exit | Answer | Do |
|---|---|---|
| 0 | `typed: false`, or `running: false` | type the prompt into the pane by hand, once |
| 3 | `typed: true` with its outcome | do not type it again; read the pane |
| 4 | stopped without a result, or did not stop in 45 s | read the pane before typing anything |

Never `kill` the second stage: a killed process can leave a multiplexer call it started still
running, which can put a second copy into the pane.

## The status band

A band above the prompt lists the sessions of this session's family, one row each:

| Column | Shows |
|---|---|
| Name | the session's name, else its ticket id |
| Level | triage, manager or child |
| Ticket | the ticket it works |
| Status | `working`, `idle`, `waiting` (on you, or on a recorded dependency), `blocked` (it needs you), `done`, or `gone` (its process ended, shown dim with `–`: a finished session, not a failure) |
| Progress | tasks done over total, from the manager's progress table |
| Waits on | what it waits for or is blocked by, and for how long |

Triage sees its whole family, plus any session of the same product registered by hand,
marked `(no parent)`. A manager sees triage, itself and its children; a child sees triage,
its manager and itself. When the rows do not fit, a `More` button opens the full list.

Each row has four actions:

| Action | Does |
|---|---|
| **Jump** | focuses that session's tmux window and pane, or its herdr tab and pane |
| **Show** | its live screen, read-only, with its task list and dependencies, in a panel beside the chat when the terminal is fullscreen and at least 110 columns wide, else above the prompt |
| **Open** | its ticket URL in the browser |
| **Msg** | prefills a message to that session in your prompt |

A row whose process has ended (`gone`, or `done` with no live process) has no actions: there
is nothing to jump to, show or message. Red is kept for real failures: states the band cannot
read, and a recorded dependency that can never clear.

Rows that are `done` or `gone` fold away 5 minutes after they finished, into one dim closing
line such as `(3 tasks done)`; the header and the list count only the rows still shown. A
row never folds while it is this session, needs you, holds a shared environment, or has a
row below it in the tree that is still shown. A resumed session comes back as its own row.

The band comes from a function-hooks module that loads with the plugin. In a session that
is not part of an orchestrated family it draws nothing and does nothing beyond one file check
every few seconds. Status, what a session waits on, its name and its pane come from Claude
Code's own session files; the plugin's record adds only what those lack. A session whose
process has ended shows as `done` or `gone`, never as working.

**What the session itself is told.** The panel's states are shown to you, not to the model,
so two hooks tell an orchestrated session about its own row. At every start and after every
compaction, the SessionStart hook adds the panel's legend and the session's own row (its
role, ticket, state, tasks, dependencies and holds) to its context. While the session's
record is blocked, a UserPromptSubmit hook adds to each of your prompts that its row shows
`needs you`, with the reason it recorded and the `orch-state unblock` command to run once you
have answered. A session that owns no record is told nothing, with one exception: one whose
record could not be written as it started (another process kept it locked or changed it, or
the write failed) is told that it has no role yet and must run its role skill again before
any tracker call.

## The status record and `orch-state`

`scripts/orch-state.ts` records what the band cannot see for itself. The role skills call
it; you rarely need to.

```
bun scripts/orch-state.ts <verb> [flags]
```

| Verb | Does | Called by |
|---|---|---|
| `register --role triage\|manager\|child [--name N] [--ticket '<id>'] [--ticket-url '<url>']` | binds this session to its record, or creates one | each role skill, as it loads |
| `tasks` | replaces the task list with the markdown table on stdin (`\| # \| Step \| Who \| State \|`) and prints it back, normalised | the manager, in the same step that updates its progress table |
| `dep add <kind>:<ref> [--note T]`, `dep done`, `dep drop` | a dependency on a session of the product or of the family (`session:<name>`), a pull request (`pr:<full URL>`) or a release (`release:"<artifact> <version>"`); `--note` names who clears it | any level, when it starts waiting and when that arrives |
| `block "<reason>"`, `unblock` | the session needs you | any level |
| `hold "<what>" [--wait [--timeout 90]]`, `release "<what>"` | the session is using a shared environment, such as a test server. The name is the text before the colon (`dev cloud: apply` holds `dev cloud`), and one live session of the product or of the family holds it at a time. A gone session's hold does not block, and neither does a hold a resumed session took before it was resumed: it holds the name again only by running `hold` again. `--wait` retries every 5 seconds until the timeout | any level |
| `done` | the session finished, after its final report | manager, child |
| `show [--table]` | prints the record, or its task table | anyone |
| `prune [--days 7]` | deletes records of sessions gone that long with their pane registries (never a record whose worktree is still on disk, nor one on the parent chain of a live session), aliases that name no record, files kept for a record that is gone (tracker ids, a leftover progress file, damaged copies), claims, prompt and delivery files older than 24 hours, and stale temporary files; logs each to `cleanup.log`. A record another process is writing at that moment is kept | anyone |
| `cleanup [--dry-run] [--json] [--background]` | removes what ended sessions left behind (see [Ended sessions](#ended-sessions)), then prunes. `--dry-run` prints `WOULD REMOVE` and `WOULD KEEP` lines and writes nothing anywhere; a worktree only a squash or rebase merge could clear is `WOULD CHECK`, because that proof writes objects. `--json` prints the report as one JSON line, `ok: false` when an item failed; `--background` is what the SessionStart hook starts. A foreground run with a `FAILED` item exits 4 | the hook, every 15 minutes at most; triage runs `--dry-run` in its status round |

The session is `CLAUDE_CODE_SESSION_ID`, so the CLI runs from inside a Claude Code session.
It prints one JSON line (`tasks` and `show --table` print the table on stdout and the JSON
on stderr).

| Exit | Meaning |
|---|---|
| `0` | Done |
| `1` | Bad input: an unknown verb or flag, a bad dependency kind, a `pr:` that is not a full URL, a table with no rows, a role change, or another live triage owning the product |
| `2` | `CLAUDE_CODE_SESSION_ID` is not set |
| `3` | This session owns no record; run its role skill, or `register --role <role>`. Also: another live process of the same session holds the record, or the command cannot find the Claude Code process it runs under while the record's holder is live; it then writes nothing |
| `4` | The write failed; the message names the path. Also when another call held the record for 5 seconds (`another call is writing this record; nothing was changed; run it again`). For `cleanup`: an item failed, and its `FAILED` line says what was not read or not removed |
| `5` | `hold` only: another live session of the product or of the family holds that name. The message names it (name, role, record, session, since, its text) and nothing was written. Run `dep add session:<holder>`, tell the holder once by SendMessage, and go on; or run `hold` with `--wait` |

**How a session gets its role.** A launched manager or child binds to its launch claim as it
starts. Each role skill also runs `register` as it loads, so triage (which no launcher
starts) and a manager or child you started by hand get a record too. That runs through a
`` !`…` `` line in the skill, which Claude Code runs without asking in auto mode and asks
about once in default mode; when it does not run, the skill's Step 0 has the same command
for the session to run. A `/clear` keeps the record (it is matched by the process), and a
resumed session finds it through its session id.

## Triage is the gatekeeper

Only triage starts a ticket session, creates a ticket, or changes a ticket's scope.
Managers and children send findings and scope changes to triage, and triage replies `taken`
with where each went. A `PreToolUse` hook enforces it, reading the role from the session's
own record:

| Session | Refused | Allowed |
|---|---|---|
| **Manager** | `/orchestrator:start-ticket`; the launcher in ticket mode; creating, deleting or transferring a ticket; editing a title or description; every label change; any write to another ticket; any `gh issue` write without `-R <owner/repo>`, or with `GH_REPO` set | On its own ticket, and on each ticket its launch bound with `--also-ticket`: state, assignee, comments, and attached links or files. On a Linear sub-issue of one: comments. Reads of any ticket. The launcher with `--print-line` or `--dry-run`, and `child-pane.ts`, to start a child |
| **Child** | Every tracker write, comments included, every launcher call, and `child-pane.ts` | Reads |
| **Triage**, or a session with no record | Nothing | Everything |

A refusal names triage as the route, and the field, flag or tool that decided it. Progress
goes into comments on the session's own ticket, because a hook cannot tell a progress edit
of the description from a scope edit.

**Bash is judged by an allow-list.** A command that names `gh` together with `issue`,
`label`, `api`, `project` or `alias`, or names the launcher, is refused in a manager or
child session when it holds a command or process substitution anywhere (`$(…)`, a
backtick, `<(…)`, `>(…)`, in an assignment, a redirection or an unquoted `<<EOF` heredoc
body), or anything that runs text it is given (`sh`, `bash`, `eval`, `xargs`, `env -S`, a
`bun` or `node` with `--eval`, `--print`, `--preload`, `--require`, `--import` or `--loader`,
or with no script). To pass a comment body, write it to a file and use `--body-file <file>`,
or `--body-file - <<'EOF'`: a quoted delimiter keeps the body as text.

Each part of the line that names `gh` or the launcher must then be a plain command in an
allowed form: `gh issue view|list|status`, `gh label list|view`, any `gh pr` command,
`gh api` as a GET (no `-X` other than GET, no `-f`, `-F` or `--input`), and for a manager
also `gh issue comment|edit|close|reopen` on its own ticket with `-R <owner/repo>` (comment:
`--body`, `--body-file`, `--attach`; edit: the assignee flags only; close and reopen:
`--comment`, and `--reason completed` or `not planned`), and the launcher with
`--print-line` or a `--dry-run`. A loop, a condition, a group, a variable as the command, a
pager or editor variable in front, or a wrapper such as `env`, `time` or `timeout` is
refused unread. The other parts of the line pass, so `cd ../app && gh issue view 7` and
`gh issue view 7 | head` work. A heredoc under a quoted delimiter that only feeds a command
data (`orch-state tasks`, `gh … --body-file -`, `git commit -F -`, `cat > file`) is not read
as commands; one fed to a shell is. When such a heredoc is the only place the line names
`gh` or the launcher, the line is refused if any of its commands runs a file or text: a
shell, `source` or `.`, `bun` or `node`, a path such as `./x.sh`, or a name the line writes
as a file, so `cat > x.sh <<'EOF' … EOF` followed by `bash x.sh` in the same call is
refused. A command that only mentions `gh` or the launcher
passes: `grep`, `rg`, `cat`, `less`, `echo`, `diff`, `cmp`, a checksum, `sed -n <range>p`,
`bun test`, `git add|commit|status|diff|log|show` with no flag that runs a pager, a diff
driver or a configuration value, and `orch-state`. `cp` and `mv` pass only when the copy
keeps a name the guard knows (its destination names the launcher or `child-pane.ts`, or is a
directory written with a trailing `/`), and with no flag but `-p`, `-f`, `-n`, `-i` or `-v`:
a copy under another name could run later unseen. Every other command is not touched.

Tracker MCP servers are recognised by name: every write of a Linear, Jira, YouTrack,
Shortcut, ClickUp or Asana server, and the issue, label, project and milestone writes of a
GitHub, GitLab or Atlassian server.

**On Jira, YouTrack, Shortcut, ClickUp, Asana, GitHub, GitLab and Atlassian servers** a manager
may edit or delete no comment; a new comment or a reply on its own ticket, an attachment on it
and the file upload that precedes one, a workflow transition of it, and a state change whose
reason is not `duplicate`, pass. A write that names tickets under several keys passes only
when every one of them is its own.

**Linear tools are judged by exact name**, in the `PascalCase` and the `snake_case` spelling.
Every read passes, for a child too. A manager's writes:

| Write | Own ticket | Sub-issue of it | Anything else |
|---|---|---|---|
| a new comment | yes | yes | no |
| an update of the state, the assignee or the links, and no other field | yes | no | no |
| an attachment | yes | no | no |
| a file upload | yes, also with no ticket named | no | no |

Every other Linear write is refused, and so is any field the write is not listed with, by its
name. The state `duplicate` is refused too, because it merges tickets; it is recognised by the
name `Duplicate` or the type `duplicate`, in any case. A tool name on none of the lists
passes only when it starts with a read verb such as `get`, `list` or `search` and holds no
write word after it, nor `and`, `or` or `then`.

**Linear's tools name an issue by its UUID**, and a UUID does not say which ticket it is. So a
`PostToolUse` hook on Linear tools (`hooks/tracker-ids.ts`) keeps, for a manager, the UUIDs of
its own tickets and of their sub-issues as its reads show them, per server. It learns only
from the reads that return Linear's own issue records (`RetrieveEntities`, `SearchEntities`,
`list_issues`, `get_issue`), never from a file or a document somebody wrote. A write by the
key of a ticket the session claimed needs no read. One by a UUID, or by any other key, that
the session has not read is refused, and the refusal gives the read that repairs it: its own
tickets, on the same server, with `identifier`, `parentIssue` and `subIssues`. An own
ticket's UUID is kept for good. A sub-issue counts for 24 hours after it was last seen under
the ticket, and stops counting when a read shows it moved away.

**What passes unchecked.** A session that never ran an orchestrator role skill, and was not
launched by the orchestrator, owns no record, so the hook allows everything after one file
check. A guard that errors, or that Claude Code times out, lets the call through. It gives up
by itself after 3 seconds and Claude Code stops it after 5, so on a machine under heavy load a
tracker write can pass unchecked.

### What the guard does not stop

The guard stops a cooperative model that drifts out of its role and reaches the tracker with
ordinary forms: `gh` in a command line, a substitution, a heredoc, a wrapper, a runtime flag,
a tracker MCP tool. It is not a sandbox against a model that sets out to evade it, and it
does not try to become one by matching more patterns. Known limits:

- Command words built at runtime: a variable set in an earlier call and run in a later one,
  `gh iss${U}ue`, ANSI-C quoting such as `$'\x69ssue'`, a glob such as `ticket-win*.ts`.
- Other HTTP clients reaching the tracker API: `curl`, `wget`, or a tracker API key used
  directly.
- Interpreters reaching it on their own, with no `gh` word or launcher on the line:
  `python -c`, `node -e`, `perl -e`.
- A script file written in one Bash call and run in a later call (written and run in the
  same call is refused), a `gh` alias defined before the session, and a tracker MCP server
  under a name the list above does not hold.
- The same ticket key in two connected workspaces: a record holds a key, and the tools do not
  say which workspace a server serves, so a write to the other workspace's ticket passes.
- A Linear state of the type `duplicate` given by its UUID, or by a name other than
  `Duplicate`: neither says what the state does.

**Other gaps.**

- A GitHub MCP comment on a pull request number is judged as an issue comment and refused;
  use `gh pr comment`, which the hook does not touch.
- `/orchestrator:start-ticket` typed by you in a manager session never passes through the
  Skill tool, but its launcher call is still refused.
- `orch-state register --role triage` in a plain session makes it triage, by design. A
  session that already has a role cannot change it.

## The herdr sidebar

Under herdr, each orchestrated session also publishes its state to herdr's own sidebar
with `herdr pane report-metadata --source orchestrator`: a title (`<role> · <ticket or
name>`, plus `· blocked` when it needs you) and a label for each state herdr shows, for
example `idle=<ticket> 3/5 · waits <PR URL>`. Only the session that owns the record publishes,
after each `orch-state` write and when it starts; when it ends, the title and labels are
cleared. It publishes when the session lives in herdr, as "Choosing the multiplexer" decides.
A failed publish never fails the command.

## The workbook

What the sessions need about a product, apart from the tracker, lives in one committed file
in the product repo: `.claude/orchestrator/workbook.md`. Triage owns it: it asks you once
when something is missing, and writes your answer there so no session asks again. A pointer
line in the product's `CLAUDE.md` makes every session find it.

```markdown
# Orchestration workbook

## Rules                your standing rules, quoted
## Release              release branch, release procedure, merge rule, scope check
## Status script        where it lives, how to run it
## Repos for children   which repos take a child, trust already granted
## Shared environments  what sessions share; one live session holds each at a time
## Areas                which parts collide (feeds the packing rule and overlap checks)
## Decisions            your words, quoted, and where each was recorded
```

Answers are stored by their content:

| The answer | Stored in |
|---|---|
| Anything naming a client | Claude Code memory, never a repo |
| Which tracker, and how to do its four actions | The product repo's `CLAUDE.md` |
| Any other procedure, rule or decision | The workbook |
| A mixed answer | Split sentence by sentence, each part to its own place |

Triage never commits on the main checkout. It sends the workbook text to a running manager,
which commits it on its own branch with its work.

Before a release, the releasing session lists what it ships with
`git log --first-parent <release branch>..<default branch>`, the release branch taken from
the workbook (for example `prod..main`), and says whether anything in it is unproven.

## Environment variables

| Variable | Read by | Does |
|---|---|---|
| `ORCHESTRATOR_STATE_DIR` | launcher, hooks, `orch-state`, band | Where the log, locks, claims and records live (an absolute path). Default `~/.claude/orchestrator/`. The launcher passes it on to the sessions it starts |
| `ORCHESTRATOR_LAUNCH` | launcher | Your own launch command, as `--launch` |
| `ORCHESTRATOR_MULTIPLEXER` | launcher, hooks, `orch-state`, `orch-config`, `child-pane` | `tmux` or `herdr` overrides detection and the stored choice; any other value is an error |
| `ORCHESTRATOR_CLAIM` | hooks, `orch-state` | Set by the launcher on the line it types: the launch claim the new session binds to. Never set it yourself |
| `ORCHESTRATOR_CLEANUP` | hooks | `off` stops the SessionStart hook from starting `orch-state cleanup --background`. That run also does the pruning, so with `off` nothing is swept automatically: old records, aliases, claims, prompts and temporary files stay until you run `orch-state cleanup` or `orch-state prune` by hand |
| `TMUX` | launcher, hooks, `orch-state`, `orch-config`, `child-pane` | tmux detection |
| `TMUX_PANE` | `child-pane`, hooks | In a tmux manager, the main pane its children open beside; set by tmux. Unset or naming no pane, `child-pane` exits 10 |
| `HERDR_BIN_PATH` | launcher, hooks, `orch-config`, `child-pane`, band | The herdr binary, as an absolute path; looked for before `PATH` and `~/.local/bin/herdr` |
| `HERDR_ENV`, `HERDR_PANE_ID` | launcher, hooks, `orch-state`, `orch-config`, `child-pane` | herdr detection, checked against the pane's process tree; the pane to publish to; in a herdr manager also the main pane |
| `HERDR_SOCKET_PATH` | `orch-config`, `child-pane`, hooks | Where terminal-slot records are found, and whether a herdr server can be there at all |
| `HERDR_WORKSPACE_ID` | launcher | The workspace a new ticket tab opens in when this tmux runs inside herdr |
| `XDG_STATE_HOME` | `child-pane` | Where terminal-slot records are found. Default `~/.local/state` |
| `CLAUDE_CODE_SESSION_ID` | `orch-state`, hooks | The session a call belongs to, set by Claude Code |
| `CLAUDE_CONFIG_DIR` | `orch-state`, hooks, band | Where Claude Code's session files are. Default `~/.claude` |

## Ended sessions

A ticket session leaves a worktree, a branch and a record behind. `orch-state cleanup`
removes them once the session has ended and nothing would be lost. The SessionStart hook
starts it in the background at most every 15 minutes; run `orch-state cleanup --dry-run` to
see what it would do.

A manager or child session has ended when its Claude Code process is not running and one of
these holds: it ran `orch-state done` at least 24 hours ago and has not changed since; its
worktree is gone while its repository is there, and its record has not changed for 24
hours; or its record has not changed for 7 days. Triage never ends this way. Not running
alone is never ended: after a reboot every session is not running, and most are resumed.

Its worktree is removed only when every one of these holds, and is otherwise kept and
logged as `KEPT` with the reasons:

- it is `<main checkout>/.claude/worktrees/<name>` and git lists it. Paths are compared as
  real paths, so a symlinked `.claude` or `.claude/worktrees` is followed; a directory there
  that git does not list is never taken for a removed worktree;
- no changed file and no untracked file;
- no ignored file outside the rebuildable directories: a hand-made `.env.local` or a local
  database keeps it, and the `KEPT` line names the files. `node_modules`, `.mnemex`,
  `ai-docs/sessions`, `.next` and `.turbo` count at any depth. `dist`, `build`, `coverage`
  and `.cache`, names you might give a folder of your own, count only directly under the
  worktree root or a directory holding `package.json`, `pyproject.toml`, `Cargo.toml` or
  `go.mod`: `packages/app/dist/` is rebuildable when `packages/app/package.json` exists,
  `secrets/build/` is not;
- no git checkout inside a rebuildable ignored directory (another repository's worktree in
  `.cache/`, say), since `git worktree remove` would delete it with its uncommitted files;
- no rebase, merge, cherry-pick, revert or bisect in progress, and no other worktree inside it;
- every commit is in `origin/<default branch>`, or merging the branch into it would change
  nothing while the branch's own changes are not empty (a squash merge); the remote-tracking
  branch is read as it is on disk, with no fetch. The merge test runs in a scratch
  repository with no git configuration and no attributes, so a merge driver cannot make
  unmerged work look merged;
- no lock naming a running Claude Code, and no lock a person set;
- no running process has its working directory inside it;
- every session recorded in it has ended.

Right before the removal, under the checkout's start lock, every one of these is read again:
the processes, the open directories, the worktree list, the status with ignored files, and
the records inside. Anything that changed in between keeps the worktree.

Removal is `git worktree remove` without `--force`. The branch is deleted with it only when
the merge was proven, never when it is the default branch or another worktree has it checked
out, and only while it still points at the proven commit; the commit is in the log line, so
`git branch <name> <commit>` brings it back. The record (identity, progress, pane list and
every session id naming it) goes when its worktree was removed or was already gone, unless a
running session still waits on it or descends from it, and only while it is the record the run
read: a session resumed during the run keeps it. A running session in another repo reaches
its family only through its parent chain, so every record on that chain stays. While a
worktree is kept, its record stays, so the session can still be resumed there; `prune` never
removes a record whose worktree is on disk, or one on the parent chain of a running session,
however old. The prune at the end of a run also leaves every record that run reported as
`KEPT` or `FAILED`.

When the process list or the open working directories cannot be read, or their output does
not list the cleanup's own process, the run removes no worktree and logs one `FAILED` line.
A dry run writes nothing, not even scratch objects, so it cannot run the squash-merge test:
such a worktree is `WOULD CHECK`. Removing a kept worktree is your call: look at what the
`KEPT` line names, then remove it by hand.

## Resuming a session in another folder

`claude --resume` lists only the current folder's sessions. To resume a manager or child,
`cd` into its worktree first, then resume: it finds its record and its row returns to the
band.

## Known issues

- **A repo Claude Code has never opened.** Claude Code asks whether to trust a folder the
  first time, and `claude -w` refuses outright in an untrusted one. The launcher logs
  `UNTRUSTED` with the fix and releases the checkout's lock at once. Run `claude` once in
  that checkout, accept the trust dialog, and start again. A manager accepts the dialog for
  a child itself only in repos the workbook or you named for children; for any other repo it
  asks you.
- **A prompt logged `SENT` twice.** The log has shown one prompt `SENT` to two panes about
  90 seconds apart, and the cause is not known. Before acting on a `SENT` line, look at the
  pane it names; if a prompt ran twice, stop the duplicate session.
