# Terminal Plugin

Claude gets eyes and hands in the terminal. Screen reading, keystroke injection, TUI navigation, and workspace orchestration under tmux or herdr — via `tmux-mcp`.

Think of it this way: `chrome-devtools-mcp` gives Claude eyes and hands in the browser. This plugin gives Claude the same in the terminal.

Every terminal operation is addressed by a **slot** — a small integer naming a helper pane the server places and owns. A slot is one of three kinds:

| Kind | Where it opens | For |
|---|---|---|
| **Beside** (slot 1 by default) | a pane next to Claude, in the window you are looking at | things you use while Claude works: a dev server, a watcher |
| **Window** (`window: true`) | a tmux window or herdr tab of its own, titled `agent:N`; your focus does not move | a job you would otherwise wait for blind, also when you ask only for its result: a CI run, a deploy, a slow build, a bench run |
| **Isolated** (`isolated: true`) | a private tmux server nobody sees | quick work, REPLs only Claude drives, and anything you say you do not want to see |

Claude never holds a pane id, never takes one of your panes unless you offer it, and only ever holds the slots its own session opened.

---

## Quick start

### 1. Install dependencies

```bash
magus doctor --fix   # installs what plugin.json `requires` declares: tmux, zsh, tmux-mcp
```

### 2. Enable the plugin

Add to `.claude/settings.json`:

```json
{
  "enabledPlugins": {
    "terminal@magus": true
  }
}
```

### 3. Try it

```
/terminal:run npm test
/terminal:watch "bun run dev"
/terminal:repl psql $DATABASE_URL
/terminal:tui lazygit
```

---

## What Claude can do with this plugin

- **Run commands with a real TTY** — tests, builds, docker-compose, anything that needs interactive output
- **Start dev servers and poll for readiness** — launch `bun run dev`, wait for "listening on port", report the URL
- **Watch long jobs in a window of their own** — a GitHub Actions run, an ECS deploy waiter, a bench run — and report pass or fail from the command's exit code
- **Navigate full-screen TUI apps** — vim, nano, lazygit, htop, btop, k9s, tig, less
- **Query database shells** — psql, mongosh, redis-cli, turso with proper prompt detection and LIMIT safety
- **List and read your own slots** — see what is running in each helper pane and capture its output
- **Run TDD loops** — a test watcher in slot 1, iterate red-green-refactor, read results with `capture-pane`
- **Build multi-pane dashboards** — dev server + test watcher + logs side by side
- **Synchronize multi-host deploys** — send one command to N panes simultaneously

---

## Commands

### Intent commands (use these)

| Command | When to use | Where it runs |
|---------|-------------|---------------|
| `/terminal:run {cmd}` | One-shot commands that need TTY, interactive prompts, or rendered output | Ephemeral isolated pane; nothing to close |
| `/terminal:watch {cmd} [--window \| --isolated]` | Long-running processes — dev servers, test watchers, log tailing, CI and deploy waiters | Slot 1 beside you; `--window` → slot 2+ in a window of its own; `--isolated` → slot 2+ out of view |
| `/terminal:observe [slot] [--watch]` | Check on a slot without touching it — read-only, no keystrokes, no closing | Lists your slots, then reads slot 1 or the one named |
| `/terminal:repl {app} [query]` | Interactive database shells and language REPLs, with prompt detection and `LIMIT` safety | Isolated slot, closed when done |
| `/terminal:tui {app} [--beside \| --window]` | Full-screen TUI applications (vim, lazygit, htop, k9s, tig, less) | Isolated slot; `--beside` → slot 1; `--window` → slot 2+ in a window of its own |

### Advanced commands (manual control)

| Command | When to use |
|---------|-------------|
| `/terminal:slots [list \| close N \| close all]` | List the slots Claude holds, or close one or all of them |
| `/terminal:snapshot [slot] [--lines N] [--offset N] [--visual]` | Raw text (or rendered PNG) snapshot of a slot, or an earlier page of its output |
| `/terminal:send [slot] {text or key:Name}` | Inject raw keystrokes into a slot |
| `/terminal:help` | Show all commands with quick examples |

### Which command should I use?

```
"Run my tests"                  → /terminal:run npm test
"Start the dev server"          → /terminal:watch "bun run dev"
"Watch CI, I want to see it"    → /terminal:watch "gh run watch <id> --exit-status" --window
"Check on the server"           → /terminal:observe
"Query the database"            → /terminal:repl psql $DATABASE_URL
"Open lazygit to commit"        → /terminal:tui lazygit
"Check CPU/memory"              → /terminal:tui htop --beside
"Edit a file in vim"            → /terminal:tui vim src/index.ts
"Run it beside me"              → just ask Claude — it uses slot 1, the pane beside you
"Run it in my bottom pane"      → just ask Claude — it borrows that pane, and gives it back without closing it
"What do you have open?"        → /terminal:slots list
```

Use `/terminal:run` instead of the Bash tool when the command needs a TTY, shows progress bars, or produces terminal-rendered output; for plain non-interactive commands, Bash is faster. `/terminal:watch` reports ready (with the URL or success marker), errored (with the error), or still starting (with the slot number to check later via `/terminal:observe`).

---

## Backend: tmux-mcp

All terminal operations run through `tmux-mcp` v2 (a Go binary from [github.com/MadAppGang/tmux-mcp](https://github.com/MadAppGang/tmux-mcp)), registered as the MCP server `mux`. It exposes 14 tools, every pane addressed by `slot`:

| Kind | Tools | Behaviour |
|------|-------|-----------|
| Creating | `send-keys`, `run-in-repl`, `execute-command`, `start-and-watch`, `write-to-display`, `open-pane` | Open the slot on first use, reuse it after; always answer `created: true/false`; accept `isolated` and `window`. `open-pane` also borrows a pane you offer (`borrow`) |
| Reading | `capture-pane`, `screenshot-pane`, `pane-state`, `watch-pane` | Read a slot that exists; error on one that was never opened |
| Registry | `list-slots`, `list-panes`, `close-pane` | What this Claude session holds, with each slot's kind; every pane in Claude's own window, with a `ref` such as `p3`; close one slot or `"all"` |
| Notification | `notify` | One-way message to you |

| Scenario | How tmux-mcp handles it |
|----------|-------------------------|
| Work beside you | Slot 1 is opened beside the agent in your current tmux or herdr window; a pane you opened is never taken unless you offer it |
| Use a pane you offer | Claude lists the panes in its window (`list-panes`) and borrows the one you named. A borrowed pane is never killed or interrupted; closing the slot gives it back as you left it. A pane that is busy or running an agent cannot be borrowed |
| A long job you want to see | `window: true` on slot 2+ opens a new tmux window in your session, or a new herdr tab in your workspace, titled `agent:N` and renamed after the command it runs; your focus stays where it is |
| Running under herdr | Detected at startup; the agent sees the same tools as under tmux |
| A brand-new pane | Nothing is typed until its shell is ready. A line sent with Enter reports whether the shell was seen to accept it (`submit`), never a false "not run" |
| Work out of view | `isolated: true` on slot 2+ opens a pane on a private tmux server with no window |
| One-shot command | `execute-command` with `isolated: true` and no slot is ephemeral — no slot to close |
| What the pane shows | Only the command Claude sent, then its output; the result arrives when the command ends. A multi-line command, a shell other than zsh, bash or fish, or a lent pane whose history tmux-mcp cannot read runs in a subshell behind a helper line of tmux-mcp's, which the pane shows |
| Did a command pass? | `execute-command` reports the command's own `exitCode`; `start-and-watch` reports `exitStatus` and `exitCode`; when it cannot know, `exitCode: -1` (`execute-command`) or `exitStatus: "unknown"` (`start-and-watch`), never a guessed 0 |
| Exit codes in a borrowed pane | Read from Atuin's history when the pane's shell loads Atuin, so the command runs bare. Without it the command runs in a subshell behind a helper line and still returns its real exit code. The result is unknown only when Atuin's record of the command is late or missing; Claude then judges it from the output |
| A wait longer than the client allows | Every wait is capped at 1500 seconds and says when it was clamped; watch the slot again to keep waiting |
| Not inside tmux or herdr | Only isolated slots are available; a beside or window call is an error that says so |
| Long output | A result holds the last 1000 lines and says how many came before (`totalLines`, `hasEarlier`); `capture-pane` `offset` reads the earlier ones a page at a time, and `lines: N` returns the last N |
| Multi-pane dashboard layouts | Beside slots 1, 2, 3 … placed by the server; layout commands via Bash |

A slot's kind is fixed until it is closed, even if you move its pane: an isolated slot stays isolated, a window slot stays a window slot.

**Slots belong to the Claude Code session that opened them.** A Claude Code started inside one of its panes, or a new session started in the same pane, sees none of them. A `/mcp` reconnect keeps the beside and window slots. Panes left on screen by a session that has ended, or by tmux-mcp 2.2.0 or older, belong to nobody: no session lists, reuses or closes them, so close them yourself. After upgrading, the first call may open a new slot 1 beside an old pane titled `agent`; close the old one.

**Commands run in the slot's own shell** when tmux-mcp started the slot and the command is one line in zsh, bash or fish: a `cd` or `export` lasts into later commands in that slot, and an `exit` ends the slot. Otherwise the command runs in a subshell, so Claude names the directory in the command itself (`cd api && bun test`).

**Snapshot rule**: Pane snapshots show what a human sees on screen. For longer output, Claude pages back with `capture-pane` `offset` rather than running the command again, and uses `LIMIT` in SQL.

---

## Skills

Five skills teach Claude the full terminal interaction protocol.

- **`terminal:terminal-interaction`** — the core reference: the 14-tool API, the three slot kinds and when to choose each, borrowing a pane you offer, exit status, a recipe table for long visible jobs (GitHub Actions, ECS waiters, tests, builds, dev servers, log tails, terraform, kubectl, meroku, agent CLIs and bench runs), paging long output, and the approval rules: a deploy you asked for is run, one Claude only infers waits for your yes, and destructive commands are always confirmed.
- **`terminal:tui-navigation-patterns`** — key sequences for 15+ TUI applications (vim, nano, htop/btop, less/man, psql, mongosh, redis-cli, turso, lazygit, tig, k9s, Docker logs, Node/Bun/Python/Ruby REPLs) with prompt detection patterns.
- **`terminal:framework-signals`** — pass/fail/running/idle output markers for 15+ frameworks (Jest, Vitest, Cargo, pytest, Go test, Bun test, RSpec, Gradle, Webpack, Vite, Make, Fly.io, Vercel, Railway, act, docker-compose).
- **`terminal:tdd-workflow`** — red-green-refactor state machine for TDD with a running test watcher: the 5-state loop, timing rules, failure extraction regexes, and watcher lifecycle.
- **`terminal:workspace-setup`** — workspace orchestration under tmux or herdr: four dashboard archetypes (Web Dev Cockpit, Data Pipeline Monitor, DevOps Pod Dashboard, TDD Red-Green Loop), ambient monitoring with `watch` and `entr`, startup scripts, and multi-host synchronize-panes.

---

## Agent

**`terminal:tui-navigator`** handles multi-step interactive terminal workflows. Delegate to this agent when a task requires stateful screen-read-then-keystroke cycles: navigating TUI apps, multi-query REPL sessions, server lifecycle management, deployment monitoring, parallel test runs, or running something in the pane beside you.

```
# Claude delegates automatically when you say things like:
"Open lazygit and commit everything"
"Start the dev server and watch tests beside me"
"Query the production database for the last 5 failed payments"
"Monitor the Fly.io deployment until it goes live"
```

---

## Prerequisites

| Requirement | Install |
|-------------|---------|
| tmux, zsh, tmux-mcp (the release `requires` pins); herdr 0.9.1 or later only if you work in herdr (window slots were tested on 0.9.5) | declared in `.claude-plugin/plugin.json` `requires`; `magus doctor --fix` installs them — see [DEPENDENCIES.md](./DEPENDENCIES.md) |
| Atuin, and sqlite3 on Linux (macOS ships it) | required, declared in `requires`: tmux-mcp reads exit codes in a pane you lend Claude from Atuin's history. Your shell must load Atuin; `magus doctor --fix` installs it and offers to add the `atuin init` line to your shell's startup file — see [DEPENDENCIES.md](./DEPENDENCIES.md) |

tmux stays required even if you work only in herdr: isolated slots always run on a private tmux server.

---

## Troubleshooting

### Commands hang with no output

The MCP server may not have started. Check `which tmux-mcp` and `claude mcp list`. If `mux` is not listed, re-install the `tmux-mcp` binary (see [DEPENDENCIES.md](./DEPENDENCIES.md)) and restart Claude Code.

### Nothing appears beside me

Slot 1 is opened in the tmux window or herdr tab tmux-mcp was launched in, which it reads at startup. If nothing appeared, the shell running Claude Code is probably in neither. Verify with `echo $TMUX_PANE` under tmux, or `echo $HERDR_PANE_ID` under herdr — if the one for your multiplexer is empty, you are not in one of its panes, and only isolated panes are available: Claude runs the work out of view and reports the output.

A window slot opens a new tmux window or herdr tab without switching to it. Look for a window or tab named `agent:N`.

### An old pane titled `agent` stays open

It was left by a Claude Code session that has ended, or by tmux-mcp 2.2.0 or older. Slots belong to the session that opened them, so no later session lists, reuses or closes it. Close it yourself.

### Claude will not use a pane I am using

Claude sees the panes in its own window (`list-panes`), but works only in its slots. To have it work in one of yours, say so ("run it in my bottom pane"): it borrows that pane while it sits at a shell prompt, and closing the slot gives it back untouched. A pane that is running a command or an agent cannot be borrowed until it is back at a prompt.

### Database queries return partial results

Pane snapshots show only the visible screen. For large result sets, Claude adds `LIMIT` automatically via `/terminal:repl`. For queries you run manually, add `LIMIT` explicitly or ask for `capture-pane` with a larger `lines` count.

### `watch` command not found on macOS

macOS does not ship `watch` by default: `brew install watch`.

### Port already in use when starting a dev server

`/terminal:watch` detects `EADDRINUSE` and reports it. Find the occupying process with `lsof -ti:3000 | xargs kill`, then retry.

### Mouse/scroll stops working in iTerm2 after using terminal plugin

TUI apps (htop, lazygit, vim) enable mouse reporting via escape sequences. If one exits without cleaning up, iTerm2 asks "should I stop mouse reporting?" — choosing "Yes" silently disables mouse reporting for that tab and all future tabs.

Quick fix for the affected tab: `printf '\e[?1000h\e[?1002h\e[?1006h'`. Permanent fix — stop iTerm2 from silently disabling it, then restart iTerm2 and choose "Keep" next time it asks:

```bash
defaults write com.googlecode.iterm2 NoSyncTurnOffMouseReportingOnHostChange -bool false
defaults write com.googlecode.iterm2 NoSyncTurnOffFocusReportingOnHostChange -bool false
defaults write com.googlecode.iterm2 NoSyncNeverAskAboutMouseReportingFrustration -bool false
```

---

**Terminal Plugin** · MIT License
[MadAppGang](https://madappgang.com) · [Jack Rudenko](mailto:i@madappgang.com)
