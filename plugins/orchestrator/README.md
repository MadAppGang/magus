# Orchestrator

Runs parallel ticket work as three levels of Claude Code sessions, each in its own tmux
window or herdr tab and git worktree:

| Level | How many | What it does |
|---|---|---|
| **Triage** | One per product, at the main checkout | The only session that starts ticket sessions, files tickets or changes their scope. Places what managers find, keeps the plan, the status and the product's workbook, and checks overlaps between running work. Writes no code. |
| **Manager** | One per ticket, in its own window or tab and worktree | Reads the ticket, starts the matching dev workflow (`/dev:fix` for a bug, `/dev:dev` for a feature or improvement), owns the work through release, and runs a child session for each isolated task when the ticket holds two or more. |
| **Child** | As many as a ticket needs, beside its manager: a pane of the manager's tmux window or herdr tab | Does one isolated task in its own worktree, in the same repo or another, and reports only to its manager. |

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
- The `dev` plugin, 9.10.0 or later, for the workflows a manager starts and the security sitting
  before a merge.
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
   improvement blue), opens a new tmux window or herdr tab with a worktree, types the ticket's
   workflow into the new Claude Code session there, and sets the ticket in progress. The prompt is
   `/dev:fix <id> <url> — <title>` for a bug, and
   `/dev:dev <id> <url> — <title>. Automation: autonomous.` for a feature or an improvement. A
   ticket with no kind label is not started: triage asks you once which kind it is and sets the
   label first.
3. When a ticket holds two or more isolated tasks, in one repo or several, its manager opens a
   child for each beside itself, in a pane of its tmux window or herdr tab, and gives it a workflow
   and its part as the first prompt. You do not start children yourself.

A started session is not told its role by a skill: the SessionStart hook puts the rules of its
role into its first context, with the paths of the full skill and of the shared rules.
`/orchestrator:manager` and `/orchestrator:child` are for a session you start by hand, and for one
that manages or reads and changes no code.

**Running a script.** The commands below are written the way the sessions run them, with
`${CLAUDE_PLUGIN_ROOT}` for this plugin's folder. In a terminal of your own, put the folder in its
place. `--cwd`, `--env-file=/dev/null` and `--config=/dev/null` keep Bun from reading the `.env` and
`bunfig.toml` of the folder you are in; a relative path you pass still counts from that folder.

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
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/ticket-ref.ts" '<ref>' [--labels <comma-separated>] [--words "<w1 w2 …>"] [--dir <checkout>]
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

**Where this session lives** is always detected, from the pane that runs it now. It decides the
session's record, the band's Jump and Show, the herdr sidebar, and where this session's children
open. The variables a multiplexer sets in a pane never change when the pane moves, and a process
started elsewhere can carry another pane's, so a variable only says which pane to look at first.
The pane is proven when its shell is an ancestor of this process, and its tab, window and
workspace come from what the multiplexer answers now. When panes of both host it, one multiplexer
runs inside the other, and the nearer pane is the place. When that is a tmux pane whose window is in
several sessions and `TMUX` names none of them, the place is `unreadable`, never the herdr pane
around it. Otherwise the first line that gives a pane decides:

1. herdr's variables are set: the panes that carry this session's id and the pane `HERDR_PANE_ID`
   names, until one hosts this process. This is also the answer for herdr inside tmux.
2. `TMUX_PANE` is set: that tmux pane, when it hosts this process. This is also the answer for a
   tmux inside herdr. When herdr's variables are set and herdr gave no usable answer for line 1,
   it is not taken: it may be the pane around herdr. When herdr runs inside that tmux pane, every
   herdr pane is asked first, as in line 3, and the tmux pane is not taken.
3. herdr is installed: every other herdr pane, as in line 1.
4. The one herdr pane that carries this session's id, when its processes could not be read. When the
   pane `TMUX_PANE` names hosts this process or could not be read either, this one is not taken, and
   the place is `unreadable`.

When no line gives a pane, the place is one of:

| Place | Means |
|---|---|
| `none` | in neither tmux nor herdr |
| `unknown` | in one of them, but not which pane |
| `unreadable` | a call failed or ran out of time before anything was proven, or the nearest pane is a tmux one whose session is not known |

It is never guessed from the focused workspace. A failed read leaves the place the session's record
already holds, and the next command that finds the pane corrects it. So a pane you move to another
tab or workspace is followed.

`ORCHESTRATOR_MULTIPLEXER=tmux` or `herdr` forces that one; an unset `TMUX` or `HERDR_PANE_ID` is
then an error, and so is any other value. It does not change which pane is the nearer one: when the
forced pane is the outer of two nested ones, or herdr could not be read to rule that out for tmux,
new ticket windows still open there, but it is not stored as the session's place, and `title` and
`child-pane` refuse it.

**Where a new ticket window opens** is what the stored choice is for, and only in the
ambiguous cases. It does not move children:

| This session | Stored choice | New ticket windows open as |
|---|---|---|
| Forced by `ORCHESTRATOR_MULTIPLEXER` | ignored | what is forced |
| herdr inside tmux | set | what is stored |
| herdr inside tmux | none | herdr tabs, and triage asks once |
| herdr | ignored | herdr tabs |
| tmux, herdr installed | `herdr` | refused with exit 11: this session has no herdr workspace. Start from a herdr tab, or store `tmux` |
| tmux, herdr installed | `tmux` | tmux windows |
| tmux, herdr installed | none | tmux windows, and triage asks once |
| tmux, herdr not installed | ignored | tmux windows; nothing is asked |

Only triage asks, once per user, and stores the answer. A manager reads where it runs and
never asks. The tab opens in the workspace this session's own pane is in, and the window in its
own tmux session. herdr inside tmux with `tmux` stored opens the window in the tmux around it, and
exits 11 when that session cannot be found.

The answer lives in `config.json` in the state directory, and `scripts/orch-config.ts` reads
and writes it:

```
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/orch-config.ts" multiplexer [--set herdr|tmux | --claim-question]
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
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/child-pane.ts" <command> …
```

| Command | Does |
|---|---|
| `open --name <slug> --colour <c> [--dir <main checkout>] [--ticket '<id>'] [--ticket-url <url>] [--model M] [--effort E] [--launch <cmd>] [--past-limit] [--no-wait]` | Checks the checkout, opens a pane, lays out the window or tab and types the child's launch line. Takes the checkout's start lock, held until Claude Code is up |
| `wait --pane <p> [--until up\|detected\|idle\|working\|blocked\|done \| --pattern <text> …] [--timeout-ms N]` | Waits for an agent state or for text on the screen. At most 110 s per call: a longer `--timeout-ms` is cut to that, and the answer says `stillWaiting: true` when only the time ran out. `done` is herdr's only |
| `prompt --pane <p> --prompt-file <path\|-> [--management-only]` | Delivers a one-line prompt under the same rules as a ticket start. The first prompt to a child must start with `/dev:dev`, `/dev:fix` or `/dev:debug`, unless `--management-only` is given; the script adds, before its first " — ", the sentence that names this manager as the one who answers questions, and for `/dev:dev` also `Depth: standard.` and `Automation: autonomous.` when the prompt names none. Later prompts need no workflow. The file must sit outside every checkout. A prompt over 600 characters is written once, to a file of its own, `prompts/<child name>.<epoch ms>.brief.txt` (with a `-<n>` suffix after the time if that name is taken). Then only the head of a first prompt, the text before the first " — ", is typed with the brief's path, and a later prompt becomes one line that tells the child to read the file. A first prompt, or one that starts with `/`, with no such head or with a head too long to type, is refused with exit 1 and nothing typed. A prompt file in the prompts directory is deleted once Enter was sent (exits 0 and 18) and kept after any other exit; if deleting it fails, the result still reports the delivery, and `promptFileKept` names the file and why |
| `send --pane <p> [--text <t> \| --text-file <path\|->] [--key <name>]` | Types into a running agent, or sends one key. Text over 600 characters is refused with exit 1 and nothing typed; no brief is written, since `send` is for keys and short answers |
| `trust --pane <p>` | Types a plain `claude`, to accept the trust dialog |
| `retype --pane <p>` | Types the child's launch line again |
| `read --pane <p> [--lines N]` | Prints the screen as text |
| `list` | The children and their agent states, with the `workflow` each was last asked to run and `step`, the step in progress in its own task table, each null when unknown; `relayout` is true when a pane closed behind its back |
| `close --pane <p> [--force]` | Closes the pane and re-lays the window or tab. A pane running another agent is never closed |
| `layout` | Brings children whose pane was moved to another tab back, and re-applies the layout now |

Each prints one JSON document on stdout (`read` prints text); a failure is
`{"error":"<sentence>", …}`. `open` and `list` name the `multiplexer`. `open` also says whether you
have answered what sessions may do in the child's repo: `"grants": "settled"` or `"unasked"`, with
`grantsNote` when the child starts without the grants there are.

A child whose pane was moved keeps its place in the list: `open`, `close` and `layout` write its
new pane id, and its old id on a command line still means it until then.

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
| `1` | Bad input, a multiplexer error, the registry could not be read or written, a shell never ready, a claim expired, a registry of children opened under the other multiplexer, `wait --until done` under tmux, `prompt`: a first prompt that starts with no workflow and no `--management-only`, a first or a slash prompt over 600 characters with no `<command> — ` head, or a head too long to type; `send`: text over 600 characters. From `prompt` and `send`, an error that says `nothing was typed` left the pane untouched; any other from `prompt` may come after the prompt was typed |
| `2` | `open`: the checkout is off its default branch |
| `3` | `open`: the worktree exists, or a live child already has that name |
| `4` | `wait`, `prompt`: timeout. `wait` adds `stillWaiting: true` and `waitedMs`: only this call's time ran out, so the same call may run again. From `wait --until up`, `status: "unbound"` means Claude Code is up but has not bound the child's claim; `unboundMs` says for how long, counted only while it is named, past `starting` and not `blocked`. `bind` says what the store shows: `claimFile` (whether the claim file exists), `claimAgeMs` (its age, null without one), `record` (whether a record exists for the claim) and `attempt` (the last breadcrumb a hook left for the claim, `{ sessionId, result, reason, at }`, or null). The error says the same in words: the hook's reason when it left a breadcrumb (`no-claim-env`, `claim-unreadable`, `claim-missing`, `record-exists`, `bad-session-id`, `owner-live`), else that the hook has not run for the claim. From 45 s without a breadcrumb, the error says the session-record hook never ran for the claim and asks whether the orchestrator plugin is loaded in the directory the child runs in (its worktree for the default launch); a slow start may still bind. From `prompt`: nothing was typed, and the prompt file is kept |
| `5` | The pane is gone, or its witness changed; or, for `prompt`, another Claude Code session runs in it. No further input was sent |
| `6` | A lock stayed busy for 120 s (`status: "checkout-busy"` for the checkout's); nothing was created |
| `7` | `wait --until up`, `prompt`: the checkout is untrusted |
| `8` | `prompt`, and `send` of a text with `--key enter` to an agent in any state but `blocked` and `starting`, a working one too: the input box did not hold the whole line and nothing beside it, so Enter was not sent, and nobody should press it. A beginning of the line, at least 40 characters and alone in the box, is cleared, and no other text. `inInput` says what is there now. `false`: the box is empty, and the same command may run once more. `true`: text is left: somebody's own draft, this line behind such a draft, a part of this line, or only Claude Code's hint. `null`: the screen showed no input box, or could not be read. After `true` or `null`, press no key, clear nothing and type nothing: read the pane, and tell the user that the line may stand behind their own draft. For `prompt`, `promptFile` names the kept prompt file when it is in the prompts directory |
| `9` | Not a manager, or not the record's live owner |
| `10` | This session runs in neither tmux nor herdr, its own pane is unknown or could not be read, or `ORCHESTRATOR_MULTIPLEXER` forces a multiplexer whose pane is not proven to be this session's own; the error then says to unset it |
| `11` | Not a child pane of this manager |
| `12` | `open`: 10 children are open and `--past-limit` was not given |
| `13` | The pane's state does not allow it; `status` says which: `not-up`, `blocked`, `working`, `other-agent`, `unbound`, `busy` or `bound`. `prompt` gives `unbound` after 60 s, with the same `bind` facts and error as `wait --until up` |
| `14` | The layout left a pane outside the herdr tab; `layout.error` names the command that puts it back |
| `15` | `layout`: refused for panes the orchestrator did not open |
| `16` | `prompt`: another delivery for that pane is running (`outcome: "duplicate"`); nothing was typed |
| `17` | `prompt`: the delivery was stopped by `--cancel-deliver` (`outcome: "cancelled"`); nothing was typed |
| `18` | `prompt`: Enter was sent, and neither the child's transcript nor its screen shows the prompt (`outcome: "unconfirmed"`). Also when the delivery was stopped at its limit of 480 s after it had begun to type; the prompt may then stand in the input box without its Enter. Never send it again and press no key: read the pane |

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

**Session panes.** A pane claudish opened to show a session joins the layout in the same way
when claudish marked it with the manager's pane. One marked with another pane, or with no
mark, is foreign.

**Foreign panes.** A pane in the window or tab that the orchestrator did not open makes the
layout refuse, and it moves nothing: the orchestrator never touches a pane of yours. The child
still opens, taking half of the last family pane. Move the pane elsewhere or close it, and the
next open or close lays out again.

**A triage's board.** A board pane is neither a child nor a foreign pane. A window or tab that
holds one is not laid out at all, because a layout moves every pane there is: `open`, `close` and
`layout` answer with the layout status `skipped` and the reason `board`, and exit as usual, and a
child in another tab is not brought back into it. When a board's file cannot be read, any pane may
be one: nothing is moved, and the reason is `board-unreadable`.

**Children in one repo share the ticket's branch.** The manager pushes its branch first. Each child
starts from it in its own worktree, rebases its commits onto what the others have delivered, and
pushes them to that branch, never with force. The ticket keeps one pull request, which the manager
opens, merges and releases. The commands are in `skills/child/SKILL.md`, under "Delivering into the
ticket's branch".

A child closes only after it has reported and its work is proven: delivered (its commits are in
the ticket's branch on origin), or merged (the PR is `MERGED`, or its branch is in the default
branch). Its worktree must hold no changed or new file. The manager then types `/quit`, chooses
**Remove worktree**, which also deletes the branch, and closes the pane. Work that is not proven,
or a file that is not committed, keeps its worktree; the manager's final report names it with its
branch and last commit.

A child's own terminal slots are isolated: a beside or window slot it opened would land in
its manager's window or session, so it never opens one.

## The launcher

`scripts/ticket-window.ts` opens the window or tab and types one line into its shell:

```
git pull --ff-only && { magus sync, when magus is installed } && <launch>
```

Inside tmux it opens a window in this session's own tmux session; inside herdr, a tab in this
session's own workspace. Neither takes the focus. When both are in play, "Choosing the multiplexer" above
says which. By default `<launch>` starts Claude Code in a new worktree named after the ticket:

```
ORCHESTRATOR_CLAIM='l-<id>' CLAUDE_WT_NAME=<name> CLAUDE_WT_COLOUR=<colour> claude -w <name> -n <name> --plugin-dir <folder> … [--settings <file>] [--model M] [--effort E] '/color <colour>'
```

The `--plugin-dir` folders are this plugin and every plugin it depends on, so the session has them
whatever the repo installs. They are typed without quotes: a folder whose path holds a space, a
quote, `~` or `$` is refused with exit 1 before anything opens, and so is a missing dependency.

`--settings` is there only when you have granted something for the repo (see
[Standing permissions](#standing-permissions)): the file allows exactly those commands. When it
cannot be used, because its path needs quotes, or the grants cannot be read or the file cannot be
written, the session starts without it, and `grantsNote` in the launcher's output says why.

**The launch claim.** Before it types or prints a line, the launcher writes a one-shot claim
under a fresh launch id: the new session's role (manager for a window, child for a line that
`child-pane.ts` asks for), its name, its ticket, its parent (the launching session's own record) and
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

The flags after `--` are the `--plugin-dir` folders, the `--settings` file when there is one, and
the `--model` and `--effort` the start asked for, if any. The
command must start Claude Code in a worktree named `<name>`, and must type no prompt itself:
the launcher's second stage waits for Claude Code to come up and types the prompt.

| Flag or variable | Does |
|---|---|
| `--name <name>`, `--colour <colour>` | The window, worktree and branch name, and its colour. Required. The colour comes from the ticket's kind label, so a start with no colour, or with `null`, is refused and says to set a label |
| `--prompt "<text>"` | The prompt typed once Claude Code is up. It must start with `/dev:dev`, `/dev:fix` or `/dev:debug` |
| `--management-only` | The session runs no workflow, so any prompt, or none, is accepted |
| `--ticket-text-file <file>` | A file with the ticket's text in the tracker. It is copied to `briefs/<claim>.md` in the state directory, and the new session's brief names that copy |
| `--ticket '<id>'`, `--ticket-url '<url>'` | The ticket the new session works, recorded in its claim. Single-quote them: an unquoted `#123` starts a shell comment. A bare number becomes `owner/repo#N` from the checkout's origin. A child started by a manager carries the manager's own ticket, whichever repo it runs in; a `--ticket` naming another ticket is refused |
| `--also-ticket '<id>,<id>'` | Further tickets a manager works on the same branch, up to 5, each in the `--ticket` form. Recorded in the claim, so the manager may comment on them as on its own ticket. Needs `--ticket`; a child keeps none |
| `--dir <checkout>` | Start at another repo's main checkout instead of the current one |
| `--session <name>` | The tmux session to open the window in, created when it is missing. Without the flag the window opens in the caller's own session, and none is ever created. tmux only |
| `--model <id>`, `--effort <level>` | Passed to Claude Code |
| `--launch <command>` | Your own launch command, as above |
| `--no-wait` | Return without waiting for a busy lock |
| `--dry-run` | Print what it would do, including the commands, without opening anything or writing a claim (the line shows `ORCHESTRATOR_CLAIM='l-dry-run'`) |

The environment variables it reads are in "Environment variables" below. `--print-line` is
internal: it is how `child-pane.ts` gets a child's line, and the guard refuses it in a manager's or
child's Bash call.

The JSON a start prints names the `multiplexer`, the tmux `session` and `window` or the
herdr `workspace` and `tab`, `via` (how this session's own pane was found: `process`, `session` or
`variable`; null with `--session`), the `pane`, the `dir`, whether it typed the line, the `log`, and
`grantsNote` when the session's grants need a word.

| Exit | Meaning |
|---|---|
| `0` | Opened, or would open (`--dry-run`) |
| `1` | Bad input, no colour, a prompt that starts with no workflow, an unreadable `--ticket-text-file`, a plugin folder of the launch line that is missing or needs quotes, not inside tmux or herdr, `--session` under herdr, a tmux, herdr or git error, or the claim could not be written (nothing is typed or printed then) |
| `2` | The main checkout is off its default branch |
| `3` | The worktree already exists. This and `2` are checked again once the checkout's lock is held, with `--session` too |
| `6` | Another start in the same checkout still holds the lock |
| `11` | Which pane this session runs in is unknown or could not be read, or the stored multiplexer has no place for this session. The place is read again after a wait for the checkout's lock, so this exit can also come then (`after waiting for the checkout's lock: …`). Nothing was opened |

A start that opened nothing leaves no claim, no settings file and no copy of the ticket's text,
whatever its exit.

The detached second stage that types the prompt has exits of its own: `0` sent or ready, `1`
`FAILED`, `4` `TIMEOUT`, `5` `GONE`, `7` `UNTRUSTED`, `8` `NOT_SENT`, `9` `DUPLICATE`, `10`
`CANCELLED`, `18` `UNCONFIRMED`.

### State

The launcher, the hooks and `orch-state` keep their files in `ORCHESTRATOR_STATE_DIR` when
set, else in `~/.claude/orchestrator/`:

| Path | Contents |
|---|---|
| `ticket-window.log` | Per start from the second stage: `STARTED (pid N)` first, then a `WAITING <s>s: <why>` line 10 s in and every 30 s while it waits, then one outcome: `SENT`, `READY`, `TIMEOUT`, `GONE`, `UNTRUSTED`, `FAILED`, `DUPLICATE`, `CANCELLED`, or one of the outcomes below |
| `deliveries/` | One lock, one record and at most one cancel marker per terminal with a prompt being delivered. They are named by what stays when the pane moves: herdr's terminal id, or tmux's pane id and pane process; by the pane id when that is not known. The lock keeps a second delivery from typing into the same terminal. The record says whether the prompt was typed, for `--cancel-deliver`, and after `NOT_SENT` whether text is left in the input box. `orch-state prune` removes any older than 24 hours |
| `locks/<checkout>` | The per-checkout start lock. A lock whose holder died, or older than 16 minutes, clears itself |
| `claims/<launch id>.json` | A launch claim, written once by the launcher; deleted by `orch-state prune` after 24 hours |
| `sessions/<key>.json` | A session's identity: role, name, ticket, parent, product (the main checkout of the repository git finds at its cwd, from any worktree or subdirectory, else the cwd), its session id and process. Written when the session binds, and once more when `register` fills in a missing ticket |
| `progress/<key>.json` | A session's progress: tasks, dependencies, a block, holds, done. Written only by that session's own `orch-state` calls; a triage that takes over from one that has ended starts it afresh |
| `notes/<key>.json` | A session's notes: the questions it has for you, what moved in its task table, and for triage the tickets filed out of each job. Written by that session's own `orch-state` calls, by the answer hook, and by triage when it closes a question of its product. Each write also stores whose notes they are (name, product, parent), so an open question can still be listed when the record is gone. A triage that takes over from one that has ended keeps the open questions and the filed tickets, and goes on counting the questions, so no id comes back. Removed with the record |
| `release-blocks/<hash>.json` | What must be in place before a repo's next production release, one file per repo: its main checkout, or the git folder itself for a submodule or a bare repo. Written only by `orch-state release-block`, never pruned |
| `grants/<hash>.json` | What you allow the sessions of a repo to do without a dialog, and every offer you have answered, one file per repo. Written only by the answer hook and by `grants.ts revoke`, never pruned |
| `grants/<hash>.pending.json` | The question about a repo's permissions one session is asking now. Written by `grants.ts question`, removed by the answer. One that cannot be parsed is never replaced: `question` exits 4 with the `mv` command that sets it aside, and an answer grants nothing until then |
| `launch-settings/<launch id>.json` | The permission rules a session was started with. Written by the launcher; deleted by `orch-state prune` after 24 hours |
| `tracker-ids/<key>.json` | A manager's own tickets and their sub-issues as its Linear reads showed them: key, UUID, parent and when. Written only by the `PostToolUse` hook, read by the guard, removed with the record |
| `by-session/<session id>` | The key a session id belongs to, so a resumed session finds its record |
| `config.json` | The per-user answer to where new ticket windows open. Written only by `orch-config.ts --set`, never pruned |
| `briefs/` | `<key>.json`: which session last got the start brief of that record, so the next prompt gives it to one that did not. `<launch id>.md`: the ticket's text a start was given. Removed with the record |
| `plugin-root.json` | The folder and version of the newest installed copy of this plugin a session has started with. A session whose own copy an update removed uses that folder |
| `boards/<key>.json` | Which pane holds a triage's board: the pane, its witness, the plugin version, and the token and process of the watcher that draws in it. Written only by `board.ts`. A file that cannot be parsed reads as none, and the next `open` replaces it. `prune` removes it once the triage's record is gone |
| `panes/<key>.json` | A herdr manager's child panes. Written only by `child-pane.ts`; removed with the manager's record |
| `prompts/` | Prompt files for herdr children, deleted after delivery, and `<child name>.<epoch ms>.brief.txt` briefs for prompts too long to type, one per delivery, so a later prompt never replaces a brief the child has not read. The briefs are kept for the child to read. `orch-state prune` removes any file older than 24 hours |
| `cleanup.log` | One line per action of `orch-state cleanup` and `prune`: `<time> REMOVED\|KEPT\|FAILED <kind> <target>: <why>`. Append-only |
| `cleanup.stamp` | Touched by every cleanup run; the SessionStart hook starts one only when it is older than 15 minutes |
| `cleanup-state.json` | The reasons each kept worktree was kept last time, so an unchanged one is logged once. Written only by a cleanup run that completed |
| `locks/cleanup` | Held by the one cleanup that runs; another exits at once, before it reads anything. A lock whose holder died is taken over by one process at a time (`locks/cleanup.takeover`) |
| `locks/rec-<key>` | Held for a moment by every change to that session's identity, progress, notes and tracker ids, so two writers at once both keep their change. A command waits 5 s for it, and a hook 1 s at most; one that cannot get it writes nothing. `cleanup` waits 1 s and `prune` tries once, and both keep a record they cannot lock |
| `locks/panes-<key>` | Held by a `child-pane.ts open`, `close` or `layout` of that manager while it changes the pane list. `cleanup` and `prune` try it once before they remove that list, and leave it when it is busy |
| `locks/blocks-<hash>` | Held for a moment by every change to a repo's release blocks |
| `locks/grants-<hash>` | Held for a moment by every change to a repo's grants, and to the question about them |
| `locks/board-<key>` | Held by `board.ts open` while it finds or opens the board pane, and for a moment by the watcher when it starts, so two calls never open two panes |
| `locks/hold-<hash>` | Held for a moment while one session takes a hold on a name, so two sessions never take the same name at once |

`<key>` is the session's family key, which survives `/clear`, a resume and, for triage, a
restart: `l-<id>` for a launched manager or child, `t-<hash>` for a product's triage,
`s-<session id>` for a manager or child registered by hand. Every write goes to
a temporary file that is renamed over the old one, so a reader always sees a whole file and
takes no lock. A `progress` or `tracker-ids` file that cannot be parsed reads as empty; the
next write keeps it beside the new one as `<file>.damaged.<epoch ms>`. A `notes` or
`release-blocks` file that cannot be parsed is never replaced, because nothing could write its
questions and blocks again: each write to it is refused, with the `mv` command that sets the file
aside, and the band says `notes could not be read` on that session's row. The same holds for a
`grants` file: until it is set aside, nothing counts as granted.

`SENT` means Claude Code took the prompt. After Enter the stage reads the session's own transcript
for up to 23 s: the prompt counts when one user turn begins with the whole typed line. The transcript is
found through the record the session bound to its launch claim, which the stage waits for up to
20 s before it types; without that record it types all the same. When the transcript does not show
the prompt, the screen judges, and the line says `SENT (screen only)`: the prompt's first 40
characters show above the input box, under tmux and herdr alike. A changed screen, or herdr
reporting the agent working, is not enough on its own. Enter is pressed only once the input box
begins with the first 40 characters of the typed line, holds them no second time, and ends with its
last 40. In a low pane Claude Code hides the box's first rows under a line that says "↑ N more".
Enter then needs three things: nobody had typed in the box right before (it was empty, or showed
only a fresh session's own `Try "…"` hint); at least 40 characters of the line's end show, with
nothing after them; and the rest of the line takes exactly N rows. Both waits together can add up to 43 s to a start. Every typed prompt is at most 600 characters: a longer one is written whole to `prompts/delivery-<pane key>.<epoch ms>.brief.txt`
and only its head (the text before the first " — ") is typed with the brief's path, logged as a
`BRIEF:` line. The other prompt outcomes:

- `SENT (needed a second Enter)`: the transcript did not show the prompt, it still stood whole in the input box, and the session was not blocked, so one more Enter sent it. With no transcript the note reads `SENT (screen only; needed a second Enter)`.
- `SENT (retyped once: the first copy was dropped)`: the input box was on screen and held none of the first copy, so it was typed once more.
- `TIMEOUT … when the prompt was due`: Claude Code was up but not ready again within 30 s, so nothing was typed. Check the pane and send the prompt again.
- `NOT_SENT`: Enter was never pressed. The reason says why: the input box did not hold the whole prompt and nothing beside it; the screen showed no input box, looked at again for a few seconds, so whether the prompt arrived is not known and no second copy is typed; the first copy never reached the box and the session was not at rest for a second one; or the prompt is over the 600-character limit with no head short enough to type ("nothing was typed"). A beginning of the prompt, at least 40 characters and alone in the box, is cleared; any other text stays, because it may be somebody's own draft, with the prompt behind it. Read the pane. With an empty input box, send the prompt by hand, once. With text in it, or no input box on screen, press no key, type and clear nothing, and tell the user that the prompt may stand behind their draft.
- `UNCONFIRMED`: Enter was pressed, and neither the transcript nor the screen shows the prompt. It is never typed again, by the stage or by hand, and nobody presses Enter: read the pane.
- `GONE`: the pane closed, Claude Code ended, or another Claude Code session runs in the pane ("another session runs in the pane"). Before the text and before each Enter, the session id the pane reports must be one the launch claim's record names, its current or an earlier one; another id is asked about again for up to 30 s, because a `/clear` changes it before the record follows. With no id reported, or no record, this is not checked. Nothing more is typed; the line says whether the prompt was typed.
- `FAILED`: tmux or herdr gave no usable answer for 30 s in a row, a send failed on a pane that is still there, the stage could not note that it begins to type ("nothing typed"), or it stopped on an error. Nothing more is typed and the prompt file is kept. If the line says the prompt was not typed, send it once; otherwise read the pane first.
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
typed, a screen that still cannot be read is never typed into again: the outcome is `NOT_SENT`
before Enter, and `UNCONFIRMED` after it when the transcript does not show the prompt either.

**Sending a waiting prompt by hand.** This is for the triage session or the user. The guard refuses
it to a manager or child: a manager waits for `child-pane.ts prompt` to answer. Run

```
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/ticket-window.ts" --cancel-deliver <pane>
```

It asks the pane's stage, found also after the pane moved, to stop
before it types, waits for it to exit (up to 45 s), and answers from the stage's own final
record. With no stage running, the answer has `running: false` and comes from the pane's last record:

| Exit | Answer | Do |
|---|---|---|
| 0 | `typed: false`; or `running: false` when the last stage typed nothing, or the pane was identified and has no record | type the prompt into the pane by hand, once, when its input box is empty |
| 3 | `typed: true` with its outcome | do not type it again; read the pane |
| 4 | stopped without a result, also an earlier stage whose record never ended; did not stop in 45 s; or `running: false` when the multiplexer did not identify the pane and no record names its id, as the pane may have moved after a delivery | read the pane before typing anything |

Never `kill` the second stage: a killed process can leave a multiplexer call it started still
running, which can put a second copy into the pane.

## The status band

A band above the prompt lists the sessions of this session's family, one row each:

| Column | Shows |
|---|---|
| Name | the session's name, else its ticket id |
| Level | triage, manager or child |
| Ticket | the ticket it works |
| Status | `working`, `idle`, `waiting` (on you, or on a recorded dependency), `blocked` (it needs you; a child's row waits for its manager), `done`, or `gone` (its process ended, shown dim with `–`: a finished session, not a failure) |
| Progress | tasks done over total, from the manager's progress table |
| Waits on | what it waits for or is blocked by, and for how long. When several things need you, the first and how many more, such as `which region? +1` |

**A child never asks you itself.** When a child is blocked or shows a dialog, the row that needs you
is its manager's, after the manager's own need, with the child's name and its reason:
`api-child: which region?`. When the manager has ended, it is the row of the nearest session above
the child that runs, or of the product's triage. When the band shows none of them, the child's own
row needs you. The child's row still says `blocked` or `waiting`, with its reason.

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
line such as `(3 sessions ended)`; the header and the list count only the rows still shown. A
row never folds while it is this session, needs you, is `done` but still blocked, holds a shared environment, has notes that could not be
read, or has a row below it in the tree that is still shown. A `gone` session folds also when it ended while
blocked: nobody can answer it there any more. A resumed session comes back as its own row.

When a session has started with a newer version of the plugin than the band was loaded from, the
header ends with `plugin <version> installed: run /reload-plugins`.

The band comes from a function-hooks module that loads with the plugin. In a session that
is not part of an orchestrated family it draws nothing and does nothing beyond one file check
every few seconds. Status, what a session waits on, its name and its pane come from Claude
Code's own session files; the plugin's record adds only what those lack. A session whose
process has ended shows as `done` or `gone`, never as working.

**What the session itself is told.** The panel's states are shown to you, not to the model,
so two hooks tell an orchestrated session about its own row. At every start and after every
compaction, the SessionStart hook adds the session's start brief to its context: for a manager or
child the rules of its role (the part of its skill between the `role-rules` marks, at most 6000
characters with the paths it names), then for every role the panel's legend and the session's own
row (its role, ticket, state, tasks, dependencies and holds). A session that did not get the brief
at its start gets it with its next prompt, from the UserPromptSubmit hook. While the session's
record is blocked, that hook also adds to each of your prompts that its row shows
`needs you` (for a child `blocked, with its manager`), with the reason it recorded and the
`orch-state unblock` command to run once you have answered. A session that owns no record is told nothing, with one exception: one that had a
record to bind and could not (another process kept it locked, the write failed, or its launch
claim is missing or cannot be read) is told that it has no role yet, with the full
`orch-state register --role <role>` command to run before any tracker call. A launched session is
also bound again with its next prompt, before the turn starts, so its role, its brief and the guard
are there from its first turn on. A session started inside one that holds the record is told nothing.

## The board

The board is a short pane below triage, with every question that waits for you in sight. Triage
opens it when its skill loads. It reads what `orch-state` recorded and stores nothing itself.

```
2 questions wait for you
[a3] ABC-12 sso: Which region should the pool be in? → abc-12-sso
app-child stopped: permission prompt → abc-12-sso
app release blocked: cut from 1a2b3c4 or earlier until the migration ships (abc-9-billing)
ABC-12 sso  ████▒▒░░░░ 4/9 done · needs you · 1 ticket filed
  running  Bump the app to the new SDK
  next     Final browser run on the released build
5m ago  ABC-12 sso: Migrate the pool · In progress → Done
```

It answers other questions than the status band:

| | Band | Board |
|---|---|---|
| One line per session, its status and buttons | yes | no |
| Questions for you, with the session to answer each in | the first and a count | all |
| Open tasks of every manager, tickets filed, what moved last, release blocks | no | yes |

The first line always counts the questions, and the questions come next. On a pane too short for
all of them, the last question line says how many more there are; on the shortest, the oldest
question is the one shown. When something could not be read, the first line says so, and never
that nothing waits. A question of a session that has ended is marked; answer it in triage.

```
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/board.ts" <command> …
```

| Command | Does |
|---|---|
| `open` | Leaves a board that runs beside triage as it is, or opens a new pane that takes 28 % of triage's height. Prints one JSON line: `action` (`reuse`, `starting`, `replace` or `new`), `multiplexer`, `pane` (null when no board runs or comes), `closed` (the pane of a board that made room for this one) and `left`, a list with `{pane, why}` for each pane that stays open without a board. `watching` is true when the board is proven to run; one that was just started has 8 seconds for it. When it is false, `next` says what to do: read the pane, then run `open` again |
| `show [--columns N] [--rows N]` | Prints the board once |
| `watch --key K --token T` | What `open` types into the pane: draws the board every 5 seconds. `Ctrl-C` ends it and closes its pane, and the next `open` makes a new one |

One triage has one board. After a restart of triage, `open` finds it again and changes nothing.
After an update of the plugin, or when triage has moved to another window or tab, `open` tells the
old board to stop, waits up to 8 seconds for its pane to close, and opens a new one.

The board takes the place of its pane's shell, so no prompt is left behind: when the board ends,
its pane closes. It ends when triage's record is done or gone, or when `open` started another.
`open` types only into the pane it has just opened, and closes only that one, when the board file
cannot be written. Any other pane is yours: it stays as it is, and `left` names it.

Release blocks are shown for each repo a session on the board works in, and for each block that a
session of this product or family has set, also after that session is gone.

| Exit | Meaning |
|---|---|
| `0` | Done; for `watch`, it had to stop |
| `1` | Bad input. `open`: it could not be read which panes there are or whether the board runs, and nothing was opened; the split failed; or the new pane's shell was not ready, so nothing was typed and `left` names the pane. Run `open` again. `show`: the state folder could not be read |
| `3` | This session is not the live triage of its product |
| `4` | The board file could not be locked or written; a pane opened for it was closed again, or `left` names it |
| `10` | This session runs in neither tmux nor herdr, or its own pane is not known or not proven |

## The status record and `orch-state`

`scripts/orch-state.ts` records what the band cannot see for itself. The role skills call
it; you rarely need to.

```
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/orch-state.ts" <verb> [flags]
```

| Verb | Does | Called by |
|---|---|---|
| `register --role triage\|manager\|child [--name N] [--ticket '<id>'] [--ticket-url '<url>']` | binds this session to its record, or creates one | each role skill, as it loads |
| `tasks` | replaces the task list with the markdown table on stdin (`\| # \| Step \| Who \| State \|`) and prints it back, normalised | the manager, in the same step that updates its progress table |
| `dep add <kind>:<ref> [--note T]`, `dep done`, `dep drop` | a dependency on a session of the product or of the family (`session:<name>`), a pull request (`pr:<full URL>`) or a release (`release:"<artifact> <version>"`); `--note` names who clears it | any level, when it starts waiting and when that arrives |
| `block "<reason>"`, `unblock` | the session needs you | any level |
| `ask open "<question>"` | records a question for you, which stays open until it is answered. Prints `{"id":"a3","tag":"[a3]"}`; the session ends the question it shows you with that tag. The same open question asked again keeps its id, and an id never names a second question. A question over 500 characters is refused with its length, and nothing is stored. A child is refused: it asks its manager | triage, manager |
| `ask close <id> --answer "<text>" [--session <key or name>]` | closes a question answered in chat, or dropped. `--session` closes one of another session of the product, also of one that has ended or left only its notes. The key, from `ask list`, names one session; a name that fits more than one is refused with their keys, also when all questions of one of them are closed. While the sessions or the notes folder cannot be listed, a name is refused and only a key works. A question another call closed first is exit 1, with the answer it got | the session that asked; triage for any |
| `ask list [--all]` | `{asks, unreadable}`: the open questions of the product or the family, oldest first, each with its `key`, its `tag` (`[a1]` for a question of the calling session, `[<session>/a1]` for any other) and `ended: true` when its session no longer runs; `--all` adds the closed ones. `unreadable` names what could not be read: a session's notes, a record file, or the whole sessions folder. An empty `asks` means that nothing waits only when `unreadable` is empty too | any level |
| `filed <job> <ticket> [--url U]` | records that a ticket was filed out of what a running job found. Prints `{job, count}` | triage |
| `release-block add "<text>" [--dir <repo>]` | records what must be in place before the repo's next production release. Prints `{id, repo}`. It stays until it is lifted, also after the session ends. `--dir` is any folder of the repo, a worktree too, by default the one this session works in. When git does not say within 3 seconds which repo that is, it is exit 1 and nothing is stored | triage, manager |
| `release-block lift <id> --why "<text>" [--dir <repo>]` | lifts it, and keeps who did and why. One another call lifted first is exit 1, with who did and why | triage, manager |
| `release-block list [--dir <repo>]` | `{repo, blocks, holds, unreadable}`: the open blocks, and the holds of that repo's running sessions that still name a production release, which end with their session. A session is the repo's when its folder is in it, or its recorded product when git gives no answer. `unreadable` names the sessions that run, or may, whose holds or repo could not be read, and a record file or the sessions folder that could not. A release-blocks file that cannot be read is exit 4, and a repo git does not name is exit 1, never an empty list | anyone |
| `hold "<what>" [--wait [--timeout 90]]`, `release "<what>"` | the session is using a shared environment, such as a test server. The name is the text before the colon (`dev cloud: apply` holds `dev cloud`), and one live session of the product or of the family holds it at a time. A gone session's hold does not block, and neither does a hold a resumed session took before it was resumed: it holds the name again only by running `hold` again. `--wait` retries every 5 seconds until the timeout. A name that ends in `production release` is refused: use `release-block add` | any level |
| `done` | the session finished, after its final report | manager, child |
| `title "<words>"` | names this session's own tab or window `<ticket>-<words>`: lower-case letters and digits, the last words dropped over 48 characters. The session keeps the name others address it by | manager |
| `show [--table]` | prints the record, or its task table | anyone |
| `prune [--days 7]` | deletes records of sessions gone that long with their pane registries (never a record whose worktree is still on disk, one on the parent chain of a live session, or one whose notes hold an open question or cannot be read), aliases that name no record, files kept for a record that is gone (tracker ids, a leftover progress file, notes with no open question, the file of its board and that file's lock, damaged copies), claims, launch settings, prompt and delivery files older than 24 hours, and stale temporary files; logs each to `cleanup.log`. A record another process is writing at that moment is kept. A record counts as gone only when its file is not there: when that cannot be looked at, nothing that goes with a missing record is deleted. Prints `{pruned, kept}`; `kept` gives the `key` and the `why` of each record that stays only for its notes, of notes that stay although their record is gone, and of what could not be looked at, a damaged record file among it. While a copy of a record that was set aside lies in `sessions/`, what belongs to its key stays, and `kept` names the copy | anyone |
| `cleanup [--dry-run] [--json] [--background]` | removes what ended sessions left behind (see [Ended sessions](#ended-sessions)), then prunes. `--dry-run` prints `WOULD REMOVE` and `WOULD KEEP` lines and writes nothing anywhere; a worktree only a squash or rebase merge could clear is `WOULD CHECK`, because that proof writes objects. `--json` prints the report as one JSON line, `ok: false` when an item failed; `--background` is what the SessionStart hook starts. A foreground run with a `FAILED` item exits 4 | the hook, every 15 minutes at most; triage runs `--dry-run` in its status round |

The session is `CLAUDE_CODE_SESSION_ID`, so the CLI runs from inside a Claude Code session.
It prints one JSON line (`tasks` and `show --table` print the table on stdout and the JSON
on stderr). `ask`, `filed` and `release-block` change neither the session's place nor the herdr
sidebar.

**Your answer closes the question.** After every question dialog, a `PostToolUse` hook on
`AskUserQuestion` closes the questions named by the tag at the end of its text, `[a3]` or
`[a3, a4]`, with the answer you gave. Without a tag, an open question with exactly that text is
closed. A question you dismiss stays open. The hook closes only questions of its own session: a
tag led by a session's name, `[abc-12-sso/a1]`, is another session's, and triage closes that one
with `ask close a1 --session <key>`. It writes only from the process the record is bound to, as
every `orch-state` call does. When it cannot write, or cannot tell that the
record is its own, it prints the `ask close` command, or names the damaged file. For a record that
is another process's, the command carries `--session <key>` and is triage's to run.

| Exit | Meaning |
|---|---|
| `0` | Done |
| `1` | Bad input: an unknown verb or flag, a bad dependency kind, a `pr:` that is not a full URL, a table with no rows, a role change, another live triage owning the product, a verb the session's role does not have, a question over 500 characters, a question or release block that does not exist or was closed or lifted already, a `--session` that names none or more than one, a `--dir` that is no folder or whose repo git does not name, a `hold` on a production release, or a `title` with no words, no ticket in the record, from a child, or that the multiplexer did not carry out, or one that `ORCHESTRATOR_MULTIPLEXER` points at the outer of two nested multiplexers |
| `2` | `CLAUDE_CODE_SESSION_ID` is not set |
| `3` | This session owns no record: run its role skill, or `register --role <role>`. Also: another live process of the same session holds the record, or the command cannot find the Claude Code process it runs under while the record's holder is live; it then writes nothing. Also when the sessions folder or the session's own record is there and cannot be read or parsed: do not register. The message names the path, and for a damaged record the command that sets it aside; nothing was changed, and `register` refuses too, since it would make a second record |
| `4` | The write failed; the message names the path. Also when another call held the record for 5 seconds (`another call is writing this record; nothing was changed; run it again`), and when a `notes` or `release-blocks` file is damaged. `tasks` also exits 4 when it stored the table and could not store what moved in it: the message says so. For `cleanup`: an item failed, and its `FAILED` line says what was not read or not removed |
| `5` | `hold` only: another live session of the product or of the family holds that name. The message names it (name, role, record, session, since, its text) and nothing was written. Run `dep add session:<holder>`, tell the holder once by SendMessage, and go on; or run `hold` with `--wait` |

**How a session gets its role.** A launched manager or child binds to its launch claim as it
starts, or with its next prompt when that failed, and the hook then gives it the rules of that role. Each role skill also runs `register` as it loads, so triage (which no launcher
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
| **Manager** | `/orchestrator:start-ticket`; the launcher, except as a `--dry-run`; `tmux` and `herdr` commands that open or move a pane, tab, window or session; creating, deleting or transferring a ticket; editing a title or description; every label change; any write to another ticket; any `gh issue` write without `-R <owner/repo>`, or with `GH_REPO` set | On its own ticket, and on each ticket its launch bound with `--also-ticket`: state, assignee, comments, and attached links or files. On a Linear sub-issue of one: comments. Reads of any ticket. The launcher as a `--dry-run`, which opens nothing, and `child-pane.ts`, to start a child |
| **Child** | Every tracker write, comments included, every launcher call, `child-pane.ts`, and the same `tmux` and `herdr` commands. Also `AskUserQuestion` and `EnterPlanMode`: nobody reads its pane, so both go to its manager by message | Reads |
| **Triage** | A question to you that already carries its answers; the same for a manager. Only you answer | Everything else |
| A session with no record | Nothing | Everything |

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
`--comment`, and `--reason completed` or `not planned`), and the launcher as a
`--dry-run`. A loop, a condition, a group, a variable as the command, a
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

**Opening panes.** A manager's children open through `child-pane.ts` and ticket windows through
triage, so that each lands beside its session and is recorded. So the hook refuses, for a manager
or child, `tmux new-window`, `split-window`, `new-session`, `new-pane`, `break-pane`,
`join-pane` and `move-pane` with their short forms, and `herdr tab create`, `pane split`, `pane move`,
`agent start`, `workspace create`, `worktree create` and `worktree open`. It sees them in `$(…)` and
backticks, in `if`, `for` and `{ …; }`, in a `function`, behind `time`, `timeout`, `nohup`,
`nice`, `caffeinate` and `env`, with `$HERDR_BIN_PATH` as the command, and after a `;`
given to tmux. A private server is left alone (`tmux -L <name>`,
`tmux -S <path>`, `herdr --session <name>`) when its name is written out, not in a variable, and is
neither the default one nor the one this session runs in. A command that only mentions the words
passes, and one hidden inside `bash -c` is not seen.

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

## Standing permissions

Some steps come back in every job: push the branch, merge the green pull request, deploy to dev.
You can allow them once per repo, and sessions started there from then on run them without a
permission dialog. A manager asks once, for its own repo at its start and for a child's repo
before it opens the child:

| You allow | What a session may then do | Offered when |
|---|---|---|
| **Push a branch** | Push the branch that is checked out in its folder to the same name on origin | Always |
| **Merge its own green PR** | Merge the pull request of that branch into the default branch | The workbook says `Merging deploys production: no` |
| **Deploy to dev** | Run the one dev deploy command the question shows | The workbook has all four `Dev deploy` lines, and they keep [the rules for them](#the-dev-deploy-lines) |
| **None** | Nothing. Claude Code asks you as before | Always |

Each is one fixed command of `scripts/routine.ts`, with no arguments. A session's settings allow
exactly that text, and the script checks its conditions again on every run. Production is never
offered. An answer in your own words, instead of the options, grants nothing, and neither does a
question that closed by itself while you were away.

Only your answer to that question grants anything: a hook stores it, and only when the question was
shown word for word as the script made it. No command grants. The question comes back only for an
offer you have not answered yet, for example after the workbook's deploy lines changed.

```
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/grants.ts" <command> [--dir <repo>]
```

| Command | Does |
|---|---|
| `question` | Says who asks you: `{"status":"settled"}`, nobody has to; `{"status":"pending","by":<session>}`, that session is asking now; `{"status":"ask","input":…}`, this one does, with `input` for `AskUserQuestion`. A session's question stands for 30 minutes, or until its process ends. For a manager or triage |
| `show` | The offers of the repo and whether each was answered, and the grants, each with its exact command |
| `revoke <id>\|all` | Takes back `push`, `merge-own` or `deploy-dev`. It holds at once, also for sessions that run now |

`--dir` is any folder of the repo; without it, the folder the script is called from. When the workbook
has lines for a power that is not offered, `question` and `show` say why in `notOffered`.

| Exit | Meaning |
|---|---|
| `0` | Done |
| `1` | Bad input, a folder whose repo git does not name, or a workbook that cannot be read. `question`, when an offer is open: this session is a child, owns no record, or another process holds it. `revoke`: that was not granted |
| `4` | Another call held the repo's grants for 5 seconds, or the grants file, or for `question` the pending one, is damaged or could not be read or written. Nothing was changed; for a damaged file the message gives the command that sets it aside |

### The dev deploy lines

They stand in the workbook ([its form](#the-workbook)). The check is a command that prints the
target, exactly as its line has it, and nothing else. The power is not offered when the command or
the check:

- holds a quote, a `$`, a pipe or anything else a shell would read;
- names `prod`, `production` or `live` (the command and the target);
- names an absolute path, or one with `..`;
- is not written in the form its program has below;
- uses a file or folder of the repo that `Dev deploy files` leaves out. Every word that names one
  counts, also after a `=` or a one-letter option. So does the task runner's own file at the root: the
  `package.json`, `Makefile`, `justfile` or `Taskfile.yml`.

| Program | The one form it may have |
|---|---|
| `make`, `just`, `task` | `make <target> …`, then further targets and `NAME=value` words. No word begins with `-`, so no `-C`, `-f` or `-s`; for `just`, none holds a `/` |
| `npm`, `pnpm`, `yarn`, `bun` | `npm run <script> …`, with `run` as the second word. No word begins with `-` before a `--`; what follows the `--` goes to the script: `npm run deploy -- --stage=dev` |
| `node`, `bun`, `deno`, `python3` and other interpreters | `python3 <file> …`. The file is one of the repo, and its word has a `/` or a `.` in it: `python3 deploy.py -e dev`, never `python3 -m deploy` |
| A script file of the repo | `./deploy.sh …`, with any words after it |
| Any other program | No shell and no program that runs another one, such as `bash`, `env`, `sudo` or `ssh`, and none that may fetch the code it runs: `npx`, `pnpx`, `bunx`. A path is a word of its own or stands after a `=`: `terraform -chdir=infra/dev …`, never `-xCinfra/dev` |

To deploy from another folder, add a target or a script at the root that does it, and list both files.

### The routine commands

```
bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/routine.ts" push | merge-own | deploy-dev
```

They work on the repo and the branch of the folder they are called from. The grants and the
workbook are read from the main checkout, never from the session's worktree, so a branch cannot
change its own rules. The default branch is the one origin names at that moment. Directly before the
push, the merge or the deploy, the grant and the workbook's lines are read again, and a line that
changed meanwhile is a refusal. So is what cannot be read.

Give the Bash call a timeout of 600000 ms: a push runs the repo's own hooks, and a deploy takes its time.

| Command | Refused unless |
|---|---|
| `push` | The branch is neither the default branch nor the workbook's `Release branch`. Without that line, a branch with `prod`, `production`, `live` or `release` in its name is refused as well. Origin has one push address, of the repository it is fetched from; https for one and ssh for the other is fine. It never forces |
| `merge-own` | The workbook says `Merging deploys production: no` and has a `Release branch` line; the branch's security decisions are on file and each is approved as it now reads; the open pull request comes from this repo and no fork, has this commit as its head and the default branch as its base; it is no draft, nobody asks for changes, at least one check passed, none failed or still runs, and GitHub would merge it at once. The repository is the one origin's address names, whatever `gh` has as its default. It makes a merge commit, for exactly the commit it checked, at that moment or not at all, never through a merge queue. It says so only when GitHub then calls the pull request merged, also when `gh` reported an error; the JSON line then has a `note` |
| `deploy-dev` | The workbook's four `Dev deploy` lines are those you granted; every listed file is as on the default branch, before the check and again after it, and so is a configuration file of the task runner that nobody has to list (`.npmrc`, `.pnpmfile.cjs`, `pnpm-workspace.yaml`, `.yarnrc`, `.yarnrc.yml`, `bunfig.toml`); the check command exits 0 within 60 seconds and prints the target and nothing else. Both commands run without a shell, from the root of the caller's worktree |

The security decisions of a branch are in `magus/security/<branch>.md` in the repo's common git
folder, one `## S<n>: <title>` entry each. `Status: approved <digest>` holds only for the text it
was given for: an entry edited later counts as not approved.

| Exit | Meaning |
|---|---|
| `0` | Done. One JSON line says what |
| `1` | Refused, with the reason; nothing was pushed, merged or deployed |
| `2` | `git`, `gh` or the deploy command failed, or origin does not name its default branch. `merge-own`: also an origin whose address is no repository on GitHub, a merge that GitHub refused, with its reason, and one of which it is not known whether it happened: look at the pull request's page |
| `3` | Not granted for this repo, taken back, or its grants could not be read. The message says what to do instead: the ordinary command for a push or a merge, a question to you for a deploy |

Limits:

- A session learns of its grants when it starts. One that runs already meets the dialog until its
  next launch; a `revoke` holds at once.
- A session resumed or started by hand has no such settings, and asks as usual.
- A repo that allows only squash or rebase merges answers `merge-own` with exit 2.
- An account that may bypass the rules of the default branch merges past a merge queue: `merge-own` then
  merges at once, where another account is refused.
- The files listed under `Dev deploy files` are what is compared with the default branch. A file that
  only another file names, such as a script a `Makefile` calls, is not noticed, so name them all. Nor
  is a folder that other programs take glued to several one-letter options, as in `-xCinfra`.
- `bun run deploy` and `yarn run deploy` run a file or an installed program of that name when the
  `package.json` has no such script.
- A word that is meant otherwise and is also the name of a folder at the root, such as the `dev` of
  `ENV=dev` beside a folder `dev/`, counts as that folder: list it.
- An ssh alias (`git@work:owner/repo`) is a host of its own, and not GitHub.
- A check that GitHub has not created yet is not seen, unless the repo requires it.
- A pull request whose base branch is changed in the seconds between the check and the merge is merged
  into the new base.

## The herdr sidebar

Under herdr, each orchestrated session also publishes its state to herdr's own sidebar
with `herdr pane report-metadata --source orchestrator`: a title (`<role> · <ticket or
name>`, plus `· blocked` when it needs you, or its manager when it is a child) and a label for each state herdr shows, for
example `idle=<ticket> 3/5 · waits <PR URL>`. Only the session that owns the record publishes,
after each `orch-state` write and when it starts; when it ends, the title and labels are
cleared. It publishes when the session lives in herdr, as "Choosing the multiplexer" decides,
and only to the pane that call or start found it in: when the pane cannot be found, `herdr` in the
answer is `skipped` and the record is written all the same. A failed publish never fails the command.

## The workbook

What the sessions need about a product, apart from the tracker, lives in one committed file
in the product repo: `.claude/orchestrator/workbook.md`. Triage owns it: it asks you once
when something is missing, and writes your answer there so no session asks again. A pointer
line in the product's `CLAUDE.md` makes every session find it.

```markdown
# Orchestration workbook

## Rules                your standing rules, quoted
## Release              release branch, release procedure, scope check
## Merge rule           who merges when, and the lines below
## Status script        where it lives, how to run it
## Repos for children   which repos take a child, trust already granted
## Shared environments  what sessions share; one live session holds each at a time
## Areas                which parts collide (feeds the packing rule and overlap checks)
## Decisions            your words, quoted, and where each was recorded
```

Scripts read these lines of `## Merge rule` ([Standing permissions](#standing-permissions)). Each
stands alone, once, as written here and outside a code block; leave out what the product does not have.
A line written another way, such as `* **Release branch**: prod` or `- The release branch: prod`, is not
taken for a missing one: push and merge are refused, or the power is not offered, and the line is
quoted. The same holds for a line anywhere in the workbook that begins with one of these names, such
as `- Release branches: stable, prod`, and for another heading that says "merge rule", such as
`### Merge Rule` or `## Merge rule (main repo)`.

```markdown
- Merging deploys production: no
- Release branch: `prod`
- Dev deploy command: `make deploy ENV=dev`
- Dev deploy target: `dev`
- Dev deploy check: `make deploy-target ENV=dev`
- Dev deploy files: `Makefile`, `deploy/`
```

`Release branch` is `none` when there is no such branch, else the branch's name without `origin/`.
What the dev deploy lines may hold is in [The dev deploy lines](#the-dev-deploy-lines). `make` prints
each command it runs, so the recipe of such a check begins with `@`: `@echo $(ENV)`.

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
| `ORCHESTRATOR_STATE_DIR` | launcher, hooks, `orch-state`, `board`, `grants`, `routine`, band | Where the log, locks, claims and records live (an absolute path). Default `~/.claude/orchestrator/`. The launcher passes it on to the sessions it starts |
| `ORCHESTRATOR_LAUNCH` | launcher | Your own launch command, as `--launch` |
| `ORCHESTRATOR_MULTIPLEXER` | launcher, hooks, `orch-state`, `orch-config`, `child-pane` | `tmux` or `herdr` overrides detection and the stored choice; any other value is an error |
| `ORCHESTRATOR_CLAIM` | hooks, `orch-state` | Set by the launcher on the line it types: the launch claim the new session binds to. Never set it yourself |
| `ORCHESTRATOR_CLEANUP` | hooks | `off` stops the SessionStart hook from starting `orch-state cleanup --background`. That run also does the pruning, so with `off` nothing is swept automatically: old records, aliases, claims, prompts and temporary files stay until you run `orch-state cleanup` or `orch-state prune` by hand |
| `TMUX` | launcher, hooks, `orch-state`, `orch-config`, `child-pane` | tmux detection; its third field picks the session when the pane's window is linked into several |
| `TMUX_PANE` | launcher, hooks, `orch-state`, `orch-config`, `child-pane` | The tmux pane to check first; set by tmux. It counts only when that pane hosts this process |
| `HERDR_BIN_PATH` | launcher, hooks, `orch-config`, `child-pane`, band | The herdr binary, as an absolute path; looked for before `PATH` and `~/.local/bin/herdr` |
| `HERDR_ENV`, `HERDR_PANE_ID` | launcher, hooks, `orch-state`, `orch-config`, `child-pane` | herdr detection, and the herdr pane to check first. It counts only when that pane hosts this process |
| `HERDR_SOCKET_PATH` | `orch-config`, `child-pane`, hooks | Where terminal-slot and session-pane records are found, and whether a herdr server can be there at all |
| `XDG_STATE_HOME` | `child-pane` | Where terminal-slot records are found. Default `~/.local/state` |
| `CLAUDISH_PANE_ROOT` | `child-pane` | Where claudish's session-pane records are found under herdr. Default `/tmp/claudish-mux-<uid>` |
| `CLAUDE_CODE_SESSION_ID` | launcher, `child-pane`, `orch-state`, `orch-config`, `grants`, hooks | The session a call belongs to, set by Claude Code; also used to find the herdr pane that carries it |
| `PWD` | every script | The folder a script was called from, since `--cwd` makes the plugin's folder its own |
| `CLAUDE_CONFIG_DIR` | `orch-state`, `board`, `grants`, hooks, band | Where Claude Code's session files are. Default `~/.claude` |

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
  unmerged work look merged. A child that delivered into its ticket's branch passes once that
  branch is merged. After a squash merge it is kept when a later commit changed the same lines;
- no lock naming a running Claude Code, and no lock a person set;
- no running process has its working directory inside it;
- every session recorded in it has ended, and none of them left an open question or notes that
  cannot be read.

Right before the removal, under the checkout's start lock, every one of these is read again:
the processes, the open directories, the worktree list, the status with ignored files, and
the records inside. Anything that changed in between keeps the worktree.

Removal is `git worktree remove` without `--force`. The branch is deleted with it only when
the merge was proven, never when it is the default branch or another worktree has it checked
out, and only while it still points at the proven commit; the commit is in the log line, so
`git branch <name> <commit>` brings it back. The record (identity, progress, notes, pane list and
every session id naming it) goes when its worktree was removed or was already gone, unless a
running session still waits on it or descends from it, and only while it is the record the run
read: a session resumed during the run keeps it. A running session in another repo reaches
its family only through its parent chain, so every record on that chain stays. While a
worktree is kept, its record stays, so the session can still be resumed there; `prune` never
removes a record whose worktree is on disk, or one on the parent chain of a running session,
however old. The prune at the end of a run also leaves every record that run reported as
`KEPT` or `FAILED`.

**An open question outlives its session.** While the notes of an ended session hold one, neither
`cleanup` nor `prune` removes the session's record and notes, and `cleanup` keeps its worktree too.
The `KEPT` line names the open questions and the command triage closes them with,
`ask close <id> --answer "<text>" --session <key>`; once none is open, the next run goes on as usual.
Notes that cannot be read are kept in the same way, since nobody knows what they hold, and the line
names the file. This holds for an ended triage as well, whose record only `prune` removes. A
session still on an older version of the plugin can remove a record and leave its notes: `prune`
keeps those while a question is open in them, `ask list` lists them as an ended session, and the
same command closes them.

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
