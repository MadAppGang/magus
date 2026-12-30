---
name: terminal-interaction
description: Keeps the user from waiting blind by showing work as it runs. Use when they will wait on a job, a server or an interactive program, even if they ask only for the result. If it is quick or they want it hidden, use Bash.
user-invocable: false
---

# Terminal Interaction Skill

This skill teaches Claude how to use `tmux-mcp` for interactive terminal access: screen reading, keystroke injection, process monitoring, and TUI application navigation.

## 1. Tool selection

Every pane is addressed by a **slot** — an integer 1–64 — and by nothing else. You never hold a pane id; the server keeps the slot→pane map and places panes itself.

**Ask one question first: will the user sit waiting while this runs?** You can read a hidden job's output; they cannot, so to them a hidden job looks the same as a stuck one.

- **Yes, they will wait**: show it in a visible slot. A request for only the final answer ("tell me when", "what is the number") does not mean they want the work hidden; it means they are waiting for it.
- **No, the answer comes back in a few seconds**: use Bash or an isolated slot. A pane that opens and is done at once only disturbs them.
- **They said they do not want to see it**: keep it in Bash or an isolated slot, however long it takes.

**A slot is one of three kinds, chosen when it is created:**

| Kind | How to ask | Choose it when |
|---|---|---|
| **Beside** | omit both flags on an empty slot (slot 1 by convention) | The user works with it while you work: a dev server they open in a browser, a watcher they glance at. It opens in the window they are looking at. |
| **Window** | `window: true` on slot 2 or higher | A job that takes a while and ends by itself, also when the user asked only for its result: a CI run, a deploy rollout, a slow build or test suite, a bench run, an agent CLI. It opens in a window (or tab) of its own, focus does not move, and the window is titled with the slot and the command. |
| **Isolated** | `isolated: true` on slot 2 or higher | The work is quick, the user said they do not want to see it, or it is a REPL only you drive. A pane nobody can see, on a private terminal server. For a quick command that needs no terminal, plain Bash is enough. |

- **Omit `slot` and you get slot 1.** It is beside the user only while it is empty or already beside: a call that states no kind uses whatever kind the slot holds, so a slot 1 opened as a window or isolated pane stays one.
- **Call `list-slots` before choosing a number when you may already hold slots** (after compaction, or when resuming). Reusing a number reuses its pane, whatever its kind.
- **When the user asks for something beside them**, and you may already hold slots, pick from `list-slots` a slot with `window: false`, `isolated: false` and `origin: "created"`, or a number not in the list. A borrowed slot also reports both flags false: its `origin` is `"borrowed"`, and it is the user's pane, never a beside slot. Never close an occupied slot to make room without asking.
- **When the user offers one of their own panes** ("use the pane on the right", "run it in my bottom pane"), call `list-panes`, find the pane they mean, and borrow it with `open-pane({ borrow: "pN" })` (§1d). A fourth kind, `borrowed`, exists only this way.

| Scenario | Tool | Kind |
|---|---|---|
| Quick command, or one the user does not want to see | `execute-command` with `isolated: true`, no slot (or Bash, when it needs no terminal) | creating (ephemeral) |
| One-shot command beside the user | `execute-command` | creating |
| Start a process, block until it is ready | `start-and-watch` | creating |
| Job that takes a while, unless the user does not want to see it | `start-and-watch` with `window: true`, slot 2+ (§9b) | creating |
| Type into a pane (commands, keys) | `send-keys` | creating |
| Multi-step REPL session | `run-in-repl` | creating |
| Show text to the user in a pane | `write-to-display` | creating |
| Get a pane now, run something later | `open-pane` | creating |
| Read the text of a slot | `capture-pane` | reading |
| Render a slot as an image (colors, TUI layout) | `screenshot-pane` | reading |
| Is the process alive / waiting for input | `pane-state` | reading |
| Block until a slot changes, exits, or goes idle | `watch-pane` | reading |
| Which slots do I hold | `list-slots` | registry |
| What panes are in my window, and which one did the user mean | `list-panes` | registry |
| Work in a pane the user offered | `open-pane` with `borrow: "pN"` | creating |
| Finish with a slot, or with all of them | `close-pane` | registry |
| Transient message to the user (not a query) | `notify` | none |

**Decision rule**: if the task involves waiting — for readiness, for output to change, for a REPL to respond — use `start-and-watch`, `watch-pane` or `run-in-repl`. For structural operations (get a pane, send a keystroke, read current state) use the rest.

## 1b. Creating tools return `created`; reading tools never do

The six **creating** tools (`send-keys`, `run-in-repl`, `execute-command`, `start-and-watch`, `write-to-display`, `open-pane`) open the slot if it is empty and answer with `created` **on every call that names a slot** — `true` when the slot is new, `false` when the pane was reused. The one exception is an ephemeral `execute-command` (`isolated: true`, no slot), which has no slot and answers without `created` (§1c):

```
mcp__plugin_terminal_mux__send-keys({ keys: "npm run dev", enter: true })
→ { "slot": 1, "created": true, "submit": "confirmed" }
```

`created: true` on a slot you were already using means the user closed that pane and your process went with it. An agent that ignores the field keeps reporting a server that stopped ten minutes ago. It is also `true` when the server reclaimed one of its own idle helper panes that had lost its slot (§1d); a reclaimed pane is reset first, so nothing carries over. Read it as "new to this slot", not "I made a pane".

**A new pane is not typed into until its shell is ready**, and text typed at a shell prompt is checked: text sent without Enter that the shell provably never read fails the call. A line sent with Enter never fails as "not run"; `submit` says what the server could confirm (§5). Do not send a warm-up command such as `echo ready` first. Key names (`literal: false`) are sent at once, so `C-c` reaches a busy pane.

The four **reading** tools (`capture-pane`, `screenshot-pane`, `pane-state`, `watch-pane`) never return `created` and **error on a slot that was never opened** — they do not create one. Per spec: `slot 2 does not exist; open it with open-pane or by running something in it`. Open the slot with a creating tool first, or use `start-and-watch` to open and watch in one call.

## 1c. Slot kinds

`isolated: true` and `window: true` state a kind. Only the six creating tools accept them, and only the value `true` states anything: `false` and an absent flag both mean "whichever kind the slot already holds, beside when it is empty". So never pass `isolated: false` to mean beside; it is harmless, and it is noise.

- **A kind needs an explicit slot** on every tool except `execute-command` with `isolated: true`. The refusals: `isolated needs a slot number, because a pane you cannot see must be addressable later` and `window needs a slot number, so the window can be addressed later`.
- **`execute-command` with `isolated: true` and no slot is ephemeral**: the pane is created, the command runs, the pane is destroyed, and the answer is `{ output, exitCode, timedOut }` with no slot to track.
- **Both flags at once are refused**: `isolated and window cannot both be true; a slot is one kind of pane`.
- **A slot's kind is fixed at creation, even if the user moves the pane.** Stating another kind for a live slot is refused with one of:
  - `slot 2 is a pane beside the agent; close it or use another slot`
  - `slot 2 is a window slot; close it or use another slot`
  - `slot 2 is an isolated pane; close it or use another slot`

  Close it first, or pick another number. A call that states no kind uses whatever the slot holds.
- **Reading and registry tools refuse the flags.** `capture-pane`, `screenshot-pane`, `pane-state` and `watch-pane`: `window is not accepted here; this tool only reads a slot that already exists`. `close-pane`: `window is not accepted here; close-pane closes whichever kind of pane the slot holds, and slot: "all" closes every kind` (the same for `isolated`). `list-slots` and `notify`: `window is not accepted here; this tool takes no pane argument`.
- **Outside a terminal pane there is no window**, so a beside or window slot cannot open, and `list-panes` fails. A window call is refused with `no window to open: this server is not running inside a terminal pane — use isolated: true`. Do not invent a pane; use an isolated slot.
- **One contract, whatever the multiplexer.** The server finds out at startup which multiplexer holds your session and drives that one; no tool takes a backend argument, and nothing in this skill changes with it. Never branch on which one it is.
- **`borrow` takes a pane as it is.** `isolated`, `window` and `layout` beside `borrow` are refused with `borrow takes a pane as it is; <name> does not apply`.

## 1d. What a slot guarantees, and what it does not

**Slots belong to this agent session.** A Claude Code started inside one of your panes, or a new session started in the same pane after you quit, sees none of your slots: it cannot list, reuse, close or erase them, and you cannot touch its slots either. A `/mcp` reconnect keeps your beside and window slots; isolated slots end with the server process. Panes left on screen by a session that has ended, or by an older tmux-mcp, belong to nobody: they are never listed or reused, and the user closes them by hand. Say so when you see one.

**A slot is never your own pane.** The server enforces this, so no call can feed keystrokes into your own session.

**A slot is never a pane the user opened, unless they lend it.** A beside slot is created beside you, and a window slot in a new window, if it does not exist yet. The server reuses only a pane that carries this session's slot marker; a pane without one belongs to the user and is never taken on its own, however idle it looks. A beside helper of this session that lost its slot is reclaimed only when it is a live shell, owned by the same user, with its line editor reading input. It is then moved to the server's directory and cleared. A busy pane, a REPL or a TUI is never reclaimed; a new pane opens instead.

**`list-panes` shows every pane in your own window or tab**, top to bottom, then left to right. No id appears; each pane has a `ref` such as `"p3"`, which names that pane for the server's lifetime and is never reused (a pane whose process changes gets a new ref).

```
mcp__plugin_terminal_mux__list-panes({ screen: false })
→ [ { "ref": "p1", "role": "self", "state": "agent", "command": "claude", "agent": "claude", "cwd": "/home/dev/shop" },
    { "ref": "p2", "role": "slot", "slot": 1, "kind": "beside", "state": "idle", "command": "zsh", "cwd": "/home/dev/shop" },
    { "ref": "p3", "role": "user", "state": "idle", "command": "zsh", "cwd": "/home/dev/shop/api" } ]
```

`role` is `self` (your own pane), `slot` (one of yours, with `slot` and `kind`: `beside`, `window`, `isolated` or `borrowed`), `other-agent-slot` or `user`. `state` is `idle` (its shell at a prompt), `running` or `agent`. `screen` (left out with `screen: false`) is the pane's visible text, so `list-panes` is also how you look at a pane the user points at. Use it to choose a pane, never as a way to drive one: only a slot takes input.

**Borrowing a user's pane.** `open-pane({ borrow: "p3" })` lends that pane to this session as a slot: the `slot` you name, or the lowest free slot from 2. The answer carries `borrowed: true`; nothing is typed into the pane and its title stays the user's.

- **Borrow only a pane the user named or agreed to.** An idle pane in the list is not an offer. When the user says "use my pane" and two could match, ask which.
- **A borrow is refused** for your own pane, another agent's slot, a pane already one of your slots, a pane running an agent (`only a pane at a shell prompt can be borrowed`), and a busy pane (`pane pN is running …; borrow it when it is back at a prompt`). `pane pN is gone; call list-panes again` means the ref is stale: list again, never guess a new ref.
- **Never send `C-c` into a borrowed pane.** The server never kills it or sends it a key; `close-pane` only releases it (`action: "released"`), and the user's work stays as it was. When a borrowed pane is busy, including with a command you started that timed out, ask the user what to do; do not interrupt it.
- **A command that times out in a borrowed pane keeps running**, also after you release the pane. Tell the user it is still running there, and what it is.

`list-slots` reports `origin: "created"` for a slot the server opened, `"borrowed"` for a borrowed one, and `"adopted"` for a shell of the user's that an older server version took over in this session; closing an adopted slot interrupts it (`C-c`) and releases it. An adopted shell from an ended session belongs to no one, so it is not listed, reused or killed.

**Ids are rejected, not ignored.** Any argument naming a pane, window or session fails the call — the observed answer is that the argument `is not accepted; address the pane by slot`. No response ever returns one either; a `ref` from `list-panes` is not an id and is accepted only by `borrow`.

## 1e. The rest of this plugin

Two skills carry the bulk of this plugin's reference material and are **not** in your skill listing — they cost nothing until you open them. They are files to **read**, not skills to invoke: the Skill tool does not fire for them.

| Open this file (Read, or `cat` via Bash if your tools line has no Read) | When the task involves |
|---|---|
| `${CLAUDE_PLUGIN_ROOT}/skills/framework-signals/SKILL.md` | Deciding whether a test run, build or deploy passed — the pass/fail/running/idle markers for jest, vitest, pytest, cargo, go test, webpack, vite, and the deploy platforms |
| `${CLAUDE_PLUGIN_ROOT}/skills/workspace-setup/SKILL.md` | Building a multi-pane dashboard, a `watch`/`entr` monitor, or a synchronised multi-host session |

Two more are in your listing and you will be offered them normally: `tdd-workflow` (the Red-Green-Refactor state machine) and `tui-navigation-patterns` (key sequences for vim, htop, lazygit, psql, k9s and friends).

## 2. Tool naming

The server key in `.mcp.json` is `mux`, so every tool is `mcp__plugin_terminal_mux__<tool>`: `mcp__plugin_terminal_mux__start-and-watch`, `mcp__plugin_terminal_mux__capture-pane`, `mcp__plugin_terminal_mux__close-pane`, and so on. Prose may name a tool bare; a call never omits the prefix.

## 3. Monitoring tools — start-and-watch and watch-pane

Both are **synchronous and blocking**. The call returns when a readiness pattern matches, a named trigger fires, or the timeout expires — with the pane's state in the result. There is no task id and no polling loop to write.

- **`start-and-watch`** (creating) — start a command and block until it signals readiness or ends. With no `slot` it uses slot 1, which is beside the user only when slot 1 is empty or already beside: with no kind flag, a call takes whatever kind the slot holds, so check `list-slots` first when you may already hold slots (§1). `pattern` is optional: with none, the watch ends on its triggers, which is what a job that ends by itself wants (`triggers: "exit"`).
- **`watch-pane`** (reading) — monitor a slot that already exists. Triggers: `idle:N`, `pattern:REGEX`, `exit`, `error`, `user_input`, `bell`, `shell`. A slot that was never opened is an error.

> **Pair the success pattern with the failure paths.** A `pattern` that matches only the happy path stays silent through a crash, and silence is indistinguishable from "still running". Add `exit,error` to `triggers`, or an `Error|Traceback|FAILED` pattern.

**A watch waits at most 1500 seconds.** A longer `timeout` is clamped, and the result says so with `timeoutClamped: true`; when the watch then ends on `event: "timeout"`, its `detail` names both values. For a job that runs longer, watch the same slot again with `watch-pane` until it ends; every call is one wait, never a loop you write.

**WatchResult**, observed from `start-and-watch({ slot: 2, isolated: true, command: "python3", pattern: ">>>" })`; `watch-pane` returns the same shape without `created`:

```json
{
  "slot": 2, "created": true,
  "event": "pattern:>>>", "detail": "Ready — matched: >>>", "elapsed": 0.51,
  "output": " python3\nPython 3.14.5 …\n>>>",
  "exitStatus": "running", "exitCode": null,
  "totalLines": 3, "hasEarlier": false, "earlierOffset": null,
  "timeout": 60, "timeoutClamped": false,
  "paneState": { "panePid": 17134, "foregroundPid": 17146, "foregroundCmd": "Python",
                 "isAlive": true, "waitingForInput": true }
}
```

| event value | Meaning | Next action |
|---|---|---|
| `"pattern:<regex>"` | Readiness pattern matched | Read `exitStatus`: ready only with `"running"`. The pattern is checked before the other triggers, so a process that printed it and then exited answers `exitStatus: "exited"`: report it as stopped, not ready |
| `"exit"` | The command start-and-watch started ended (`the command exited with code N`), or the pane's process exited | Read `exitStatus` and `exitCode` |
| `"error"` | Error output detected | Report error; show `output` |
| `"idle:N"` | No new output for N seconds | Process may be waiting; use `pane-state` |
| `"shell"` | Shell prompt returned | The command ended; read `exitStatus` |
| `"timeout"` | No trigger fired in `timeout` | Report; watch the same slot again |

### Exit status: how pass or fail is read

`exitStatus` is `"exited"`, `"running"` or `"unknown"`. `exitCode` is a number only when `exitStatus` is `"exited"`, and `null` otherwise.

- **Pass = `exitStatus: "exited"` and the code the task names as success (usually `0`).** A non-zero code is that command's own code; what it means is the command's business (§9b).
- **`"unknown"` is never a pass.** It means the server could not know: the command was typed with send-keys, the pane runs something other than a plain shell (ssh, a REPL, csh), the server restarted, the user typed another command in the slot, or the slot is a borrowed pane whose exit code could not be read (`the command ended; its exit code could not be read`). Judge the result from the output — read it, and `capture-pane` for more — and say the result is unconfirmed. Never claim success from an exit code you do not have. `execute-command` has no `exitStatus`: its unknown is `exitCode: -1` with a note, and it is never a pass either.
- **`exitStatus` and `exitCode` describe the command that the latest start-and-watch started in the slot; they say nothing about a command the user typed later, or about input sent with send-keys.**

### What the pane shows, and where the command runs

`execute-command` and `start-and-watch` normally type only your command, then Enter: the pane shows the command you sent and its output. The result comes back when the command ends, with `exitCode` (`execute-command`) or `exitStatus` and `exitCode` (`start-and-watch`, `watch-pane`).

**That bare path runs the command in the slot's own shell**: `cd`, `export`, `source .venv/bin/activate`, `nvm use`, `set -e` and background jobs change the slot's shell and last into later commands there.

**When the server cannot take the bare path, it falls back to a subshell** behind a helper line of its own, which the pane shows. There `cd` and `export` do not last, though the exit code is still real. The fallback is taken for:

- a multi-line command, a heredoc, a line ending in a backslash, or a line the shell would not parse;
- a shell other than zsh, bash or fish;
- a borrowed pane whose shell's history the server cannot read.

So **name the directory in the command whenever you cannot be sure which path ran**: `cd api && bun test`, not `cd api` in one call and `bun test` in the next. In a slot the server started, with a single-line command in zsh, bash or fish, a `cd` does last. `exit` ends the slot's shell; the result carries the exit code and a note that the pane is gone, and the next call into that slot opens a new one. In a slot you will keep using, never end a command with `exit`. Slots the server starts set `PAGER=cat` and `GIT_PAGER=cat` and turn history expansion off, so `git log` prints straight through and a `!` stays as it is.

**A slot running a command this server started takes nothing new.** A command `execute-command` left running when it timed out, or the one the latest `start-and-watch` started, makes the next `execute-command` or `start-and-watch` into that slot answer `the slot is busy: an earlier command is still running in it, and nothing was typed`. Wait for it with `watch-pane`, interrupt it with `send-keys` `C-c` (never in a borrowed pane: ask the user), or use another slot. `the slot is busy with another call, and nothing was typed; try again` means a second call of yours is still working in that slot: wait for it to return, then retry. In both cases nothing was typed, so a retry is safe.

### Output window: the last 1000 lines

A command result holds at most the **last 1000 lines** of output (wrapped rows joined). Three fields say what lies above:

| Field | Meaning |
|---|---|
| `totalLines` | Lines of output the command printed; `null` once its start is no longer in the pane's history |
| `hasEarlier` | The output began above the lines returned |
| `earlierOffset` | The `capture-pane` `offset` that reads the rows just above; `null` otherwise |

With `hasEarlier`, a text item says `earlier lines: capture-pane offset=N`. **Read the earlier lines by paging with `capture-pane` `offset` (§7); never run the command again to see more of its output.** The one-shot form (`isolated: true`, no slot) returns `totalLines` only: its pane is gone, so there is nothing to page.

**Never start a REPL with `execute-command`.** It waits for the command to exit, and REPLs do not exit — the call hangs. Start it with `start-and-watch` and a prompt pattern, then drive it with `run-in-repl` (the psql section of `tui-navigation-patterns`).

## 4. Tool reference (14 tools)

| Tool | Kind | Arguments (required in bold) | Response |
|---|---|---|---|
| `send-keys` | creating | **keys**, literal (default true), enter (default false), slot, isolated, window | `{ slot, created, submit }` (§5) |
| `run-in-repl` | creating | **input**, **promptPattern**, timeout (default 10, max 1500), slot, isolated, window | `{ slot, created, output, exited }` |
| `execute-command` | creating | **command**, timeoutSeconds (default and max 1500), slot, isolated, window | `{ slot, created, output, exitCode, timedOut, totalLines, hasEarlier, earlierOffset }`; `isolated: true` with no slot: `{ output, exitCode, timedOut, totalLines }` |
| `start-and-watch` | creating | **command**, pattern, triggers (default `exit,error`), mode (default quick), timeout (default 60, max 1500), slot, isolated, window | WatchResult (§3) |
| `write-to-display` | creating | **text**, clear, slot, isolated, window | `{ slot, created }` |
| `open-pane` | creating | slot, isolated, window, label (visible slots, at most 40 characters), layout (beside slots only: with `window: true` or `isolated: true` it is refused with `layout applies to slots beside the agent`), borrow (a `ref` from `list-panes`, §1d) | `{ slot, created, isolated, window, layout, layoutApplied, layoutDetail? }`; a borrow answers `borrowed: true` with `layout: ""` and `layoutApplied: false`, and no `layoutDetail`: a borrowed pane is never laid out |
| `capture-pane` | reading | lines, offset, colors, slot | pane text; structuredContent `{ slot, content }`, and with `lines` or `offset` also `{ offset, rows, totalLines, hasEarlier, earlierOffset, partialFirstLine }`, where `totalLines` counts the rows the pane holds; `lines` with `colors: true` returns no paging fields (§7) |
| `screenshot-pane` | reading | output (browser/html), theme (dark/light), slot | image or html; `{ slot }` |
| `pane-state` | reading | slot | `{ slot, panePid, foregroundPid, foregroundCmd, isAlive, waitingForInput }` |
| `watch-pane` | reading | triggers (default `exit,user_input,error`), mode (default medium), timeout (default 60, max 1500), slot | WatchResult without `created` |
| `close-pane` | registry | slot (integer or `"all"`, default 1) | array of `{ slot, action, detail? }`; `action` is `killed`, `released`, `none` or `error` |
| `list-slots` | registry | none | array of `{ slot, isolated, window, origin, foregroundCmd, isAlive }`; `origin` is `created`, `borrowed` or `adopted` (§1d) |
| `list-panes` | registry | screen (default true) | array of `{ ref, role, slot?, kind?, state, command, agent?, cwd, screen? }` (§1d) |
| `notify` | none | **message**, duration (default 3) | one-way; not a query |

WatchResult also carries `totalLines`, `hasEarlier` and `earlierOffset`, over what the pane printed during the watch (§3).

- **`open-pane` and `list-slots` report a slot's kind** with `isolated` and `window` (at most one is true; both false means beside, unless `list-slots` says `origin: "borrowed"`). `list-panes` names it outright in `kind`: `beside`, `window`, `isolated` or `borrowed`.
- **`label` on `open-pane`** names a beside or window slot. A window slot's window title starts with `agent:N`, then ` · <label>`; a beside slot's pane title becomes `agent · <label>` (slot 1) or `agent:N · <label>`. Titles are written on a best-effort basis, so find a slot by its number, never by its title. The label keeps its first line only, control characters become spaces and whitespace collapses, and the result is refused above 40 characters (`label must be at most 40 characters`). A label on an existing slot renames it. An isolated slot refuses it with `label applies to visible slots`, whether the call stated `isolated: true` or the slot already holds an isolated pane.
- **`exited` and `timedOut` are always present**, so test the value, never the presence. A clamped `timeoutSeconds` (execute-command) or `timeout` (run-in-repl) adds a text item saying it was clamped to 1500 seconds. `start-and-watch` and `watch-pane` report a clamp in `timeoutClamped` instead (§3).
- **`close-pane`** kills panes the server created. A borrowed pane is never killed: it is released (`action: "released"`) with no key sent. Closing a slot that was never opened is not an error. Closing a window slot closes the slot; its window or tab goes only when no pane the user opened shares it, so say "closed slot N", not "closed the window", unless the window is known to be gone. Read each entry's `action`: an `"error"` entry means that slot is still open.
- **`execute-command` never types a command twice.** If the command was not confirmed to start, the call fails and says so; look at the pane before running it again. If the exit code could not be read (a borrowed pane can do this), the command was typed into a program other than the shell (ssh, a REPL), or the pane's shell exited, `exitCode` is `-1` (or the code it recovered) and a second text item says which. Treat `-1` as unknown, never as a failure or a success of the command: judge from the output.
- **`list-slots`** shows what *this agent session* holds — not the user's panes, not another agent's, not a slot an earlier session left on screen. **`list-panes`** shows every pane in your window or tab, yours and the user's.
- **`notify`** tells you nothing about panes. To ask about the terminal, use `pane-state`, `list-slots`, `list-panes` or `capture-pane`.
- **`capture-pane`** — `lines: N` returns the last N lines of the pane's text (at most 1000); `offset` pages further back (§7).

## 5. send-keys keys and `literal`

`literal: true` (default) sends text byte-for-byte. `literal: false` interprets **named keys**: `Enter`, `Escape`, `Tab`, `Space`, `BSpace`, `Up`, `Down`, `Left`, `Right`, `PageUp`, `PageDown`, `Home`, `End`, `F1`–`F12`, `C-<x>` (control: `C-c` interrupt, `C-d` EOF, `C-l` clear, `C-z` suspend) and `M-<x>` (meta). Any other name passes through to the backend unmapped and is not part of the contract.

`enter: true` appends Enter to literal text, so one call replaces the type-then-Enter pair:

```
mcp__plugin_terminal_mux__send-keys({ slot: 1, keys: "bun test --watch", enter: true })
→ { "slot": 1, "created": true, "submit": "confirmed" }
mcp__plugin_terminal_mux__send-keys({ slot: 1, keys: "C-c", literal: false })
→ { "slot": 1, "created": false, "submit": "none" }
```

**`submit` says what the server knows about the Enter:**

| `submit` | Means |
|---|---|
| `none` | `enter` was `false`; nothing was submitted |
| `sent` | the keys went to something other than the pane's shell at its prompt (a REPL, a TUI, ssh, a busy shell), or they were key names (`literal: false`) sent with `enter: true`; nothing to confirm. Key names with `enter: false` answer `none` |
| `confirmed` | the shell showed it accepted the line: a program took over the terminal, or the line moved up. This is evidence, not proof: background output that pushes the line up right after the Enter also reads as `confirmed`. It says the line was taken, never that the command succeeded |
| `unconfirmed` | Enter was sent, but the server could not confirm the shell accepted the line, so it may or may not have run. A second text item says so |

**On `unconfirmed`, read the slot with `capture-pane` before sending anything else. Never resend the line blind: sending it again may run it twice.** A command typed with send-keys has no exit status; its result is whatever the screen shows.

## 6. Slot lifecycle

```
// Open, or get back, a pane. Same number → same pane (created: false the second time).
mcp__plugin_terminal_mux__open-pane({ slot: 2 })
→ { "slot": 2, "created": true, "isolated": false, "window": false, … }

// A window slot, titled for the user.
mcp__plugin_terminal_mux__open-pane({ slot: 3, window: true, label: "ci" })
→ { "slot": 3, "created": true, "isolated": false, "window": true, … }

// What do I hold? (here: an isolated python3 on slot 4)
mcp__plugin_terminal_mux__list-slots()
→ [ { "slot": 2, "isolated": false, "window": false, … },
    { "slot": 3, "isolated": false, "window": true, … },
    { "slot": 4, "isolated": true, "window": false, "origin": "created", "foregroundCmd": "Python", "isAlive": true } ]

// Finish with one slot…
mcp__plugin_terminal_mux__close-pane({ slot: 3 })
→ [ { "slot": 3, "action": "killed" } ]

// …or with all of them, every kind alike.
mcp__plugin_terminal_mux__close-pane({ slot: "all" })
mcp__plugin_terminal_mux__list-slots()
→ []
```

- **After compaction, call `list-slots` before choosing a number.** Your memory of which slots are open is gone; the server's is not.
- **The server decides placement of beside slots.** Slot 1 goes beside you, the next under it, the next under you; later ones split the largest beside helper along its longer side. You never pass a direction or a size. Panes are titled so the user can see whose they are.
- **Window slots are not placed.** Each opens in a window of its own, named `agent:N` (or `agent:N · <label>`), renamed `agent:N · <command>` when start-and-watch or execute-command starts a command there, as long as the slot's pane is alone in that window. Closing the slot closes its window, unless the user split a pane of their own into it; their pane survives.
- **Cleanup is a courtesy, not a required step.** Panes outlive the session otherwise; offer `close-pane({ slot: "all" })` at the end.

## 7. Capturing full output

```
mcp__plugin_terminal_mux__capture-pane({ slot: 2 })               → the visible screen
mcp__plugin_terminal_mux__capture-pane({ slot: 2, lines: 200 })   → the last 200 lines of the pane's text
mcp__plugin_terminal_mux__capture-pane({ slot: 2, offset: 1000 }) → a page of up to 1000 rows ending 1000 rows above the bottom
```

**Long output is read by page, not by running the command again.** A result with `hasEarlier: true` names the next read in `earlierOffset`; each page names the offset of the one above it:

```
mcp__plugin_terminal_mux__execute-command({ slot: 2, isolated: true, command: "bun test" })
→ { slot: 2, output: "…last 1000 lines…", exitCode: 1, totalLines: 4000, hasEarlier: true, earlierOffset: 1000, … }
mcp__plugin_terminal_mux__capture-pane({ slot: 2, offset: 1000 })
→ text of the 1000 rows above; structuredContent { offset: 1000, rows: 1000, totalLines: 4012, hasEarlier: true, earlierOffset: 2000 }
```

- `totalLines` means two things: in a command result it is the command's output lines (4000); in a `capture-pane` read it is the rows the pane holds (4012 here: the output, the command line and earlier prompts).
- `lines` with `offset` sets the page size (default and at most 1000). Offsets count rows, not lines: when a page starts inside a wrapped line, `partialFirstLine` is `true`.
- The note `the pane printed while it was read; offsets may have moved` means the page may overlap or skip a little; read again from the bottom if it matters.
- Offset reads are plain text. An offset read of a full-screen program (vim, htop) is refused: its screen has no history. So is a negative offset. Page only through a slot; the one-shot form leaves no pane to page.
- A pane keeps a limited history. When a command printed more than it holds, the result says the start of its output is gone; then rerun it with output to a file (`… > /tmp/out.log 2>&1`) and read the file — that is a new run, so propose it, do not just do it for a command with effects.

**Output is plain text** — ANSI codes are stripped unless `colors: true`. Look for `✓` / `✗` / `PASS` / `FAIL` / `error:` / a spinner glyph (`⠋ ⠙ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏`), never "is this line red?". A spinner or progress bar means still running, not a result. `$` or `%` at the end of the last line means the shell prompt is back.

## 8. Timing and race conditions

**TUI apps need render time.** After sending keys to a TUI application, use `watch-pane` with a `user_input` or `idle:N` trigger to wait for the redraw before reading state.

**A repainting shell prompt breaks output diffing.** If the prompt redraws every second (powerlevel10k with a clock), `watch-pane` sees "new output" on every poll — `idle:N` never fires and pattern matching gets noisy. Watch a slot with a static prompt, or an isolated slot, which has a plain one.

For framework-specific pass/fail/running/idle markers, **read** `${CLAUDE_PLUGIN_ROOT}/skills/framework-signals/SKILL.md`.

## 9. Workflow examples

### Example A: quick command (ephemeral)

```
mcp__plugin_terminal_mux__execute-command({ command: "npm test", isolated: true })
→ { output, exitCode, timedOut, totalLines }   // no slot: the pane is gone already
```

Editors, REPLs and database shells (vim, psql, python3 …) in an isolated slot are worked examples in the `tui-navigation-patterns` skill, one section per app.

### Example C: dev server in slot 1, beside the user

In a fresh session slot 1 is beside the user. Otherwise call `list-slots` first and use a slot it reports with `window: false`, `isolated: false` and `origin: "created"`, or the lowest free number (§1).

```
mcp__plugin_terminal_mux__start-and-watch({ slot: 1, command: "bun run dev", pattern: "Local:.*http|listening on|ready in", triggers: "exit,error", timeout: 60 })
→ WatchResult { slot: 1, created: true, event: "pattern:…", exitStatus: "running", … }
Report: "Server running in slot 1."   // only with exitStatus "running"; "exited" means it started and stopped
// Later: mcp__plugin_terminal_mux__watch-pane({ slot: 1, triggers: "error,idle:30" })
```

### Example F: run something beside the user

**Use when**: the user says "run it here", "beside me", "in this window", "show alongside".

```
// Start it in a beside slot: slot 1 in a fresh session. When you may already hold slots,
// list-slots first and use one with window: false, isolated: false and origin "created", or a free number.
mcp__plugin_terminal_mux__send-keys({ slot: 1, keys: "bun test --watch", enter: true })
→ { "slot": 1, "created": true, "submit": "confirmed" }

// Read it back — a snapshot, or block until something happens.
mcp__plugin_terminal_mux__capture-pane({ slot: 1 })
mcp__plugin_terminal_mux__watch-pane({ slot: 1, triggers: "idle:3,pattern:PASS|FAIL" })
→ { slot: 1, event: "pattern:PASS|FAIL", detail: "…", paneState: {…} }

// Let go of it when the task is done.
mcp__plugin_terminal_mux__close-pane({ slot: 1 })
```

**Key rules:** name no pane, only a slot; check `created` on every creating response; pass no direction; the pane may hold whatever the user typed into it since (§1d) — only `isolated: true` gives a pane nobody else touches.

### Example G: a long command the user does not want to see, with a notice when it ends

```
mcp__plugin_terminal_mux__start-and-watch({ slot: 2, isolated: true, command: "npm run build", triggers: "exit", timeout: 1500 })
→ WatchResult { event: "exit", exitStatus: "exited", exitCode: 0, … }
// Notify from the result, never before it: exited 0 → "Build complete"; exited non-zero →
// "Build failed (exit N)"; "unknown" → "Build ended, result unconfirmed"; a timeout with
// exitStatus "running" → watch-pane the slot again with triggers "exit", and notify nothing yet.
mcp__plugin_terminal_mux__notify({ message: "Build complete" })
```

`notify` is one-way. It cannot tell you whether the build passed — the WatchResult does, so the message follows it.

### Example H: a job that takes a while, in a window of its own

**Use when**: "watch the CI run", "keep an eye on the deploy", "let me see it while you wait" — and any other job that takes a while, even when the user asked only for the result. Not when they said they do not want to see it.

```
mcp__plugin_terminal_mux__start-and-watch({ slot: 2, window: true, command: "gh run watch 4242 --exit-status", triggers: "exit", timeout: 1500 })
→ { slot: 2, created: true, event: "exit", detail: "the command exited with code 1", exitStatus: "exited", exitCode: 1, … }

// Non-zero is not yet a verdict: ask GitHub what the run concluded.
mcp__plugin_terminal_mux__execute-command({ command: "gh run view 4242 --json status,conclusion", isolated: true })
→ { output: "{\"conclusion\":\"failure\",\"status\":\"completed\"}", exitCode: 0, … }
Report: "CI run 4242 failed. Its window stays open as slot 2."
```

On `event: "timeout"` (the run outlasted 1500 seconds), call `watch-pane({ slot: 2, triggers: "exit", timeout: 1500 })` again. Leave the window for the user to read; close it with `close-pane({ slot: 2 })` when they are done.

### Example I: run it in the pane the user offers

**Use when**: "use the pane on the right", "run the tests in my bottom pane".

```
mcp__plugin_terminal_mux__list-panes({ screen: false })
→ [ { "ref": "p1", "role": "self", … }, { "ref": "p3", "role": "user", "state": "idle", "command": "zsh", "cwd": "/home/dev/shop/api" } ]
mcp__plugin_terminal_mux__open-pane({ borrow: "p3" })
→ { "slot": 2, "created": false, "isolated": false, "window": false, "layout": "", "layoutApplied": false, "borrowed": true }
mcp__plugin_terminal_mux__execute-command({ slot: 2, command: "cd /home/dev/shop/api && bun test" })
→ { slot: 2, output: "…", exitCode: 0, … }          // exitCode -1 = unread: judge from the output
mcp__plugin_terminal_mux__close-pane({ slot: 2 })
→ [ { "slot": 2, "action": "released" } ]           // the pane stays, as the user left it
```

The command names its directory: in a borrowed pane it may run in a subshell (§3). If the pane the user means is `running` or an `agent`, the borrow is refused: tell the user, and offer a slot of your own instead. If a command you ran there times out, it is still running in the user's pane: say so, and ask before doing anything about it.

## 9b. Long visible tasks

These are the jobs a user waits on, so they are visible by default, and the user can opt out: when they say they do not want to see one, run it in Bash or an isolated slot. A job that ends by itself is watched with `triggers: "exit"` only, and pass or fail is read from `exitStatus` and `exitCode`. `error` stays only on jobs that never end on their own, where an error line is the only failure signal. **On every row, `exitStatus: "unknown"` is never a pass: read the screen with `capture-pane` and say the result is unconfirmed.** A watch that times out is re-watched with `watch-pane`, never restarted. Deploy rows follow the deploy rule (§11b): a deploy the user asked for, in so many words, is run; a deploy that is your own idea, or only implied by a broader task, waits for a yes. A waiter that only observes needs no approval.

The Verified column says whether the row's command and reading were checked against a real run. An **unverified** row is the documented behaviour of that tool; confirm it on the first real run before relying on it.

| Task | Kind | Command | start-and-watch arguments | How pass or fail is read | Verified |
|---|---|---|---|---|---|
| GitHub Actions run | window | `gh run watch <id> --exit-status` | `triggers: "exit"`, `timeout: 1500`; re-watch on timeout | exited 0 = the run succeeded. Non-zero is not yet a verdict: run `gh run view <id> --json status,conclusion` with execute-command. `conclusion` `failure`, `cancelled` or `timed_out` = the run failed; any other answer, or an error, = say it is unconfirmed and show the watcher's output | yes |
| ECS deployment, wait | window | `aws ecs wait services-stable --cluster <c> --services <s>` | `triggers: "exit"`, `timeout: 1500` | 0 = stable; non-zero = not stable, or the waiter itself errored: read the last screen lines to tell which. The command that starts the deploy follows the deploy rule (§11b) | unverified |
| Test suite | window when it takes a while or the user asks to watch; isolated when it is quick or the user does not want to see it | `bun test`, `go test ./...`, `npm test`, `pytest` | `triggers: "exit"` | 0 = pass; non-zero = failures, named in `output` (framework-signals has the markers) | yes |
| Build | window when it takes a while; isolated when it is quick or the user does not want to see it | `bun run build`, `go build ./...` | `triggers: "exit"` | 0 = built | yes |
| Dev server | beside | `bun run dev` | `pattern` from framework-signals, `triggers: "exit,error"` | ready = the pattern matched while `exitStatus` is `running`; failed = `exit` with a non-zero code, or `error` | yes |
| Log tail | beside or window | `tail -F <file>`; `kubectl logs -f <pod>` | started with `send-keys`; then `watch-pane` with `triggers: "pattern:<x>"`. It never ends on its own | a pattern match, or a timeout; close the slot when done | `tail -F` yes; kubectl unverified |
| Terraform plan | window | `terraform plan -detailed-exitcode` | `triggers: "exit,user_input"` | 0 = no changes, 2 = changes, 1 = error. `apply` follows the deploy rule (§11b) | unverified |
| Kubernetes rollout | window | `kubectl rollout status deployment/<n> --timeout=10m` | `triggers: "exit"` | 0 = rolled out. `apply` follows the deploy rule; `delete` is always confirmed (§11b) | unverified |
| meroku operation | window | `meroku generate <env>` (the meroku plugin's step before a plan); a deploy runs from `meroku --env <env>`, the meroku plugin's interactive menu | `triggers: "exit,user_input"` | exit code; `user_input` = meroku is asking something, so read the screen and put the question to the user. **Every meroku command that writes follows §11b: `generate`, `migrate`, `update`, `dns setup` and a deploy run when the user asked for that operation, and wait for a yes when they are your own idea or only implied; a destroy is always confirmed.** Deploy and destroy go through the meroku plugin's skills, which prefer that the user runs them; meroku also asks for its own approval | unverified |
| Agent CLI or bench run | window | `madbench <x>.experiment.yaml --trials N`; `claude -p "<task>"` | `triggers: "exit"`, `timeout: 1500`; re-watch | 0 = the run completed; the verdict is in its report, not in the code | madbench yes; `claude -p` unverified |

## 10. Error handling

**Process stuck / command hangs**: `pane-state({ slot: 2 })` → `{ slot: 2, isAlive: true, waitingForInput: true, foregroundCmd: "psql", … }`. Recover with `send-keys({ slot: 2, keys: "C-c", literal: false })`, then `capture-pane({ slot: 2 })` to verify the prompt returned.

**Port already in use**: `start-and-watch` returns `event: "error"` or output containing `EADDRINUSE`. Free the port (`execute-command({ command: "lsof -ti:3000 | xargs kill", isolated: true })`), try another port, or report to the user.

**TUI app stuck**: `watch-pane` fires `idle:N`, or `pane-state` shows `isAlive: true` but nothing draws. Try the app's own exit first — `q`, then `Escape` — then `C-c` (`literal: false`), then `close-pane({ slot })`.

**Password prompt**: `pane-state` shows `waitingForInput: true` and `capture-pane` output contains "password" → **STOP**. Never send credentials through `send-keys`; report to the user and let them authenticate.

**Slot not found**: a reading tool on a slot you never opened is an error, not an empty pane. `list-slots` shows what you hold; reopen with a creating tool. After compaction this is the common case.

**Long-running process (SSH, migration, deploy)**: migrations — on the main thread, confirm with the user first; as a subagent, run only if the dispatching prompt already approved it, else return Blocked. SSH — detect the password prompt with `pane-state` and stop. Deployments — approval follows the deploy rule (§11b); watch the waiter in a window slot with `triggers: "exit"` (§9b); for platforms with no waiter, read `${CLAUDE_PLUGIN_ROOT}/skills/framework-signals/SKILL.md` for their output markers.

## 11. Safety guidelines

1. **Never store credentials**: do not send passwords or API keys through `send-keys`. Use `pane-state` to detect password prompts and stop.
2. **Never run an unconfirmed destructive operation**: database migrations, `DROP TABLE`, anything in the §11b table. On the main thread, confirm with the user. As a subagent there is nobody to ask: run it only when the dispatching prompt says the user already approved it; otherwise close the slot and return Blocked, naming the operation and the missing authorisation. Deploys follow their own rule (§11b).
3. **A user's pane is theirs.** `list-panes` lets you see the panes in your window; only a pane the user named or agreed to is borrowed, and a borrowed pane is released, never killed. The server never takes a user's pane into a slot on its own.
4. **Close what you opened**: `close-pane({ slot })` or `close-pane({ slot: "all" })`.
5. **Slots are the only address.** A slot can never be your own pane, nor a user's pane they did not lend, and the server refuses any id you might pass. Check `pane-state.foregroundCmd` before sending into a slot you have not used this turn — after a user's intervention it may hold a REPL or an editor, and `send-keys` feeds whatever is in the foreground.

## 11b. Approval: deploys, and destructive commands

**Deploys.** A deploy is any command that ships to an environment: `./deploy.sh`, `fly deploy`, `vercel --prod`, `terraform apply`, `kubectl apply`, a meroku deploy.

| The deploy is | Do |
|---|---|
| What the user asked for, explicitly: "deploy the API", "ship it to prod", "run the deploy" | Run it. The request is the approval; do not ask again. Watch it to the end and report the result |
| Your own idea, or implied by a broader task: "fix the bug and finish the job", "get this merged and live", a plan whose natural last step is a deploy | Stop before it. Ask one yes/no question naming the exact command and target ("Run `./deploy.sh prod` now?"), and run it only on a yes |

**A request to deploy approves the deploy, and nothing beyond it.** It is not approval for:

- a plan that destroys or replaces resources (`terraform plan` showing `destroy` or `must be replaced`, `kubectl apply --prune`);
- running migrations, including a deploy whose release step migrates a database;
- `-auto-approve`, `--yes` or any flag that skips the tool's own confirmation, added on your own initiative.

In those cases read the plan first, show the user its destroy and replace counts (or the migration), and ask for a yes to the exact command. A plan with nothing destroyed or replaced and no migration runs on the request.

A subagent follows the same rule against its dispatching prompt: a prompt that relays the user's explicit request to deploy is the approval for the deploy alone; otherwise, or for any case above, return Blocked, naming the command that needs a yes. A deploy that failed is not retried on the original request: say what failed, and ask before deploying again.

**Destructive commands.** Before running any command that cannot be undone, check for explicit approval of that exact command. A main-thread session **stops and confirms** with the user. A subagent has nobody to ask: it proceeds only on approval already in the dispatching prompt, and otherwise returns Blocked.

**RPGAO loop** (for any terminal action):
```
READ    → capture-pane to see current state
PROPOSE → "I plan to run: {command}. Reason: {explanation}"
GATE    → main thread: "Shall I proceed?" (ALWAYS for destructive; for a deploy, when the user did not ask for it, or its plan destroys, replaces or migrates). Subagent: approval must already be in the prompt, else return Blocked
ACT     → launch it ONCE, with one of: start-and-watch (launches and watches), execute-command, or send-keys
OBSERVE → watch-pane or capture-pane on the slot ACT used; never start-and-watch, which launches it again
→ On failure, read what the first run did before any retry; a retry is a new PROPOSE and GATE
```

`start-and-watch` is a launch, not a way to observe: after `send-keys` or `execute-command` has started a command, a `start-and-watch` of the same command runs it a second time.

**Detect these patterns before running — STOP and confirm**:

| Pattern | Regex |
|---------|-------|
| Recursive force delete | `\brm\s+(-[rRf]+\s+\|--recursive\|--force\s+)*[/~]` |
| Git force push | `\bgit\s+push.*(-f\b\|--force)` |
| Git reset hard / clean | `\bgit\s+(reset\s+--hard\|clean\s+-[fd])` |
| DROP TABLE / DATABASE / TRUNCATE | `\b(DROP\s+TABLE\|DROP\s+DATABASE\|TRUNCATE)\b` |
| kubectl delete | `\bkubectl\s+delete\b` |
| Terraform destroy, or apply skipping its prompt | `\bterraform\s+(destroy\b\|apply\b.*-auto-approve)` |
| Curl pipe to bash | `\bcurl\s+.*\|\s*bash\b` |
| dd overwrite | `\bdd\s+.*\bof=` |

The GATE step is always required for any pattern in the table above. For safe, reversible commands, PROPOSE + ACT is sufficient.
