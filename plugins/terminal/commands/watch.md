---
name: watch
description: Starts a long-running process in a numbered slot, waits for readiness or its end, and reports the slot. Use for dev servers, test watchers, log tailing, builds, and CI or deploy waiters.
allowed-tools: mcp__plugin_terminal_mux__start-and-watch, mcp__plugin_terminal_mux__watch-pane, mcp__plugin_terminal_mux__capture-pane, mcp__plugin_terminal_mux__pane-state, mcp__plugin_terminal_mux__close-pane, mcp__plugin_terminal_mux__list-slots, mcp__plugin_terminal_mux__execute-command
---

# /terminal:watch

Starts a long-running process, blocks until it is ready, fails or ends, and reports which slot it runs in. The slot stays open for later observation.

## Usage

```
/terminal:watch {command}
/terminal:watch {command} --window
/terminal:watch {command} --isolated
```

`--window` and `--isolated` are refused together: a slot is one kind of pane. Say so and ask which one the user meant.

## Examples

```
/terminal:watch "bun run dev"
/terminal:watch "npm test -- --watch"
/terminal:watch "docker-compose up"
/terminal:watch "gh run watch 4242 --exit-status" --window
/terminal:watch "go run ./cmd/server" --isolated
```

## Slot Choice

- **Default: beside the user**, so they can see the server log as it scrolls, next to their work. A call with no kind reuses whatever kind the slot holds, and a new slot opened with no kind is beside.
- **`--window`: slot 2 or higher with `window: true`**, a window of its own (a new window or tab) whose title starts with `agent:N` (the server adds ` · <command>` on a best-effort basis, only while the slot's pane is alone in its window or tab). The user's focus does not move. Use it for a long job they want to look at, but not in the window they type in: a CI run, a deploy waiter, a bench run.
- **`--isolated`: slot 2 or higher with `isolated: true`**, a pane the user does not see.

**Pick a free slot, `N`.** Call `mcp__plugin_terminal_mux__list-slots` first whenever you may already hold slots (a second watch, or after context compaction), and take the lowest number not in the array: from 1 for the default, from 2 for `--window` and `--isolated`. With no slots held, that is slot 1 or slot 2. Use that same `N` in every later step.

A held slot is never the default choice: a second watch sent to a slot still running a command the server started answers `the slot is busy` and starts nothing, and one sent to a slot running a REPL or an editor is typed into that program. Reuse a held slot only when the user names it, and only when its `list-slots` entry shows `isAlive: true`, the kind the command asks for, `origin: "created"` (a `borrowed` slot is the user's pane), and a shell (`zsh`, `bash`, `fish`, `sh`) as `foregroundCmd`. Anything else in the foreground (`node`, `gh`, `Python`, an editor) means the slot is busy: pick a free number instead, and never close an occupied slot to make room without asking.

Report the slot number with the outcome from "Reading the Result" below, and remind the user that `/terminal:observe N` and `/terminal:slots close N` address it later. For a window slot, also name the window: `agent:N`. Say "running" or "ready" only when the result shows `exitStatus: "running"`: a readiness match from a process that has since exited is not running.

## Approval Before Launch

Decide this before anything starts. The rule is §11b of `${CLAUDE_PLUGIN_ROOT}/skills/terminal-interaction/SKILL.md`.

- **A deploy** (`./deploy.sh`, a meroku deploy, `aws ecs update-service`, `terraform apply`, `kubectl apply`). When the user asked for this deploy explicitly — typed `/terminal:watch ./deploy.sh`, or said "deploy it", "ship it to prod" — that request is the approval: launch it. When the deploy is your own idea, or only implied by a broader task, ask one yes/no question naming the exact command and target, and launch only on a yes. As a subagent, launch only when the dispatching prompt relays the user's request for this deploy; otherwise return Blocked, naming it.
- **The request approves the deploy, nothing beyond it.** A plan that destroys or replaces resources (read `terraform plan` first), a deploy that runs migrations, and an `-auto-approve` or `--yes` you would add yourself all need their own yes: show the destroy and replace counts, or the migration, and ask for a yes to the exact command.
- **A destructive write** (`kubectl delete`, a database migration, `terraform destroy`, anything in the §11b table): propose the exact command and its target, ask, and wait for a yes to that command, even when the user asked for the task. As a subagent, go on only when the dispatching prompt already approves that exact command.
- **A command that only observes** needs no approval and launches at once: a CI watcher (`gh run watch`), a deploy waiter (`aws ecs wait`, `kubectl rollout status`), a dev server, a test watcher, a log tail, a build.

Then launch it, once, as below.

## What It Does

One blocking call starts the process and waits for a readiness signal or its end; no polling loop. It launches the command: call it once per approved command, never again to observe a command already started (that is `watch-pane`).

```
mcp__plugin_terminal_mux__start-and-watch({
  slot: N,
  command: "<user_command>",
  pattern: "<readiness_regex>",
  triggers: "exit,error",
  mode: "quick",
  timeout: 60
}) → { slot: N, created: true, event, detail, elapsed, output, exitStatus, exitCode, timeout, timeoutClamped, paneState }
```

With `--window`, add `window: true`; with `--isolated`, add `isolated: true`. `created: true` means this call opened slot `N`. `created: false` means the slot already existed, and only says that: the command was typed into whatever held its foreground. If you did not pick that slot as an idle shell, or `exitStatus` is `"unknown"`, the command may never have started: read the slot with `capture-pane` and report the result as unconfirmed.

A command that ends by itself (a CI watcher, a deploy waiter, a build) needs no `pattern`: pass `triggers: "exit"` and `timeout: 1500`, the longest one call can wait. The recipes, and how each one's pass or fail is read, are in §9b of `${CLAUDE_PLUGIN_ROOT}/skills/terminal-interaction/SKILL.md`.

### Pattern Selection by Command Type

| Command type | Pattern |
|-------------|---------|
| Bun/Node dev server | `"Local:.*http\|listening on\|ready in"` |
| Go server | `"listening on\|started on\|server running"` |
| Test watcher (Vitest/Jest) | `"press a to rerun\|Waiting for file changes"` |
| Bun test watcher | `"Ran [0-9]+ tests? across"` (bun prints no idle marker; this line ends every run) |
| docker-compose up | `"healthy\|started"` |
| Log tail | any line, then `watch-pane({ slot, triggers: "idle:5" })` |
| CI watcher, deploy waiter, build | none; `triggers: "exit"` |

### Reading the Result

| `event` | Meaning | Next action |
|---------|---------|-------------|
| `"pattern:…"` | Readiness pattern matched | Branch on `exitStatus` (below): "running in slot N" only with `"running"` |
| `"error"` | Error output detected | Report the error with `output`; `exitStatus` (below) says whether it still runs |
| `"exit"` | The command ended, or the pane's process exited (`detail` says which) | Branch on `exitStatus` (below) |
| `"timeout"` | No signal within `timeout` | Branch on `exitStatus` (below); a timeout alone proves nothing about the command |

**Branch on `exitStatus` first, for every event, then read the code through the command's recipe.** The server checks the readiness pattern before the other triggers, so a server that prints its ready line and then dies answers a pattern event with `exitStatus: "exited"`.

- **`"exited"`**: the command ended with `exitCode`, whatever the event. After a readiness match, that means it started and then stopped: report it as not running, with the last lines of `output`. What the code means is the command's business, in §9b: usually `0` is a success, but `terraform plan -detailed-exitcode` exits `2` for "changes", and a non-zero exit from `gh run watch` is not yet a verdict: run `gh run view <id> --json status,conclusion` and read `conclusion`. Report the outcome the recipe gives, not "failed" for every non-zero code.
- **`"running"`**: the command is still running in slot N; report that, as "ready" when the readiness pattern matched. On a timeout, a job that ends by itself (a CI watcher, a deploy waiter, a build) is watched again with `mcp__plugin_terminal_mux__watch-pane({ slot: N, triggers: "exit", timeout: 1500 })`, the triggers it started with (keep `user_input` when its recipe has it). A server or watcher that never ends is reported as running.
- **`"unknown"`**, or `detail` `the pane's process exited`: the server cannot say what became of the command, or the pane's shell itself is gone. Read the slot with `capture-pane`, show the last lines, and say the result is unconfirmed. Never report "running" or "passed" from it.

A clamped timeout (`timeoutClamped: true`) means the user asked for more than 1500 seconds; say so.

## Error Handling

- **Port conflict**: `EADDRINUSE` in `output` — report the conflict and suggest alternatives.
- **Command not found**: arrives as `"error"`, or `"exit"` with code 127 — report it. Close the slot with `mcp__plugin_terminal_mux__close-pane({ slot: N })` only when this call answered `created: true`; a slot that already existed was open before this command and stays open.
- **Process hangs**: on `"timeout"`, `mcp__plugin_terminal_mux__pane-state({ slot: N })` shows whether it is alive or waiting for input.
- **Wrong kind**: `slot N is a window slot; close it or use another slot` (or `a pane beside the agent`, `an isolated pane`) — the number is taken by another kind. Pick another number, or close it first.
- **Not in a multiplexer**: `no window to open: this server is not running inside a terminal pane — use isolated: true` — run it with `--isolated` instead and say why.

## Notes

- Unlike `/terminal:run`, the slot is not closed on success; `/terminal:slots close N` closes it. A window slot's window or tab goes with it, unless a pane the user opened shares it.
- A single-line command in a slot the server started (zsh, bash or fish) is typed bare and runs in the slot's own shell, so a `cd` or `export` lasts and an `exit` ends the slot. A multi-line command, another shell, or a borrowed pane whose history the server cannot read runs in a subshell behind a helper line, where a `cd` does not last: name the directory in the command (`cd api && bun run dev`).
- `output` holds at most the last 1000 lines. With `hasEarlier: true`, read the earlier lines with `mcp__plugin_terminal_mux__capture-pane({ slot: N, offset: <earlierOffset> })`, page by page; never start the command again to see them.
- `/terminal:observe N` captures the slot later; `/terminal:slots` lists every slot you hold. One-shot commands: `/terminal:run`.
