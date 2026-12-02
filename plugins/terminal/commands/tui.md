---
name: tui
description: Launches a TUI application such as vim, lazygit, htop, k9s, or tig in a slot and navigates it with keystrokes and screen reads. Delegates multi-step interaction to the tui-navigator agent.
allowed-tools: mcp__plugin_terminal_mux__open-pane, mcp__plugin_terminal_mux__start-and-watch, mcp__plugin_terminal_mux__watch-pane, mcp__plugin_terminal_mux__send-keys, mcp__plugin_terminal_mux__capture-pane, mcp__plugin_terminal_mux__screenshot-pane, mcp__plugin_terminal_mux__pane-state, mcp__plugin_terminal_mux__close-pane, mcp__plugin_terminal_mux__list-slots
---

# /terminal:tui

Launches a full-screen terminal application and drives it interactively: send keys, read the screen, repeat until the task is done, then quit and close the slot.

## Usage

```
/terminal:tui {application} [arguments]
/terminal:tui {application} [arguments] --beside
/terminal:tui {application} [arguments] --window
```

- **Default**: an isolated slot (2 or higher) the user does not see.
- **`--beside`**: a visible pane beside the user, so they can watch: slot 1 when it is empty or already beside.
- **`--window`**: slot 2 or higher with `window: true`, a window of its own (a window or tab) the user can switch to; their focus does not move.

`--beside` and `--window` are refused together; ask which one the user meant.

## Examples

```
/terminal:tui vim src/index.ts
/terminal:tui lazygit --beside
/terminal:tui htop
/terminal:tui k9s
/terminal:tui "nano config.yaml"
```

## What It Does

1. **Picks one slot number, `N`, and its kind flag**, then uses that same `N` in every later step. Call `mcp__plugin_terminal_mux__list-slots` first whenever slots may already be held.
   - **Default (isolated)**: `N` is the lowest number from 2 that `list-slots` does not list; the flag is `isolated: true`.
   - **`--window`**: `N` is the lowest free number from 2; the flag is `window: true`.
   - **`--beside`**: `N` is a slot `list-slots` reports with `window: false`, `isolated: false` and `origin: "created"`, or the lowest free number from 1; no flag. A call with no kind reuses whatever kind the slot holds, so a slot already held as a window or isolated pane is not beside.

   Never close an occupied slot to make room without asking.
2. **Launches** the app in slot `N` with the step 1 flag, and blocks until it has drawn. For the default, with `N` = 3 because `list-slots` showed slot 2 held:
   ```
   mcp__plugin_terminal_mux__start-and-watch({ slot: 3, isolated: true, command: "vim src/index.ts", pattern: "~" })
   ```
   With `--window` the flag is `window: true`; with `--beside` there is none. Go on only when the result answers `slot: N`, `created: true`, and a pattern event with `exitStatus: "running"`. A refusal, an `exit` event or `exitStatus: "exited"` means the app did not open there: report it and stop, sending no keys.
3. **Navigates** slot `N` with `mcp__plugin_terminal_mux__send-keys({ slot: N, keys: "…", literal: false })` for named keys, `literal: true` for typed text.
4. **Reads** slot `N` after each action: `capture-pane({ slot: N })` for a quick read, `screenshot-pane({ slot: N })` when layout matters, or `watch-pane({ slot: N, triggers: "user_input,idle:2", timeout: 5 })` to wait for the app to settle.
5. **Reports** findings.
6. **Quits** with the app's own quit sequence, then `mcp__plugin_terminal_mux__close-pane({ slot: N })`, the slot this command opened and no other.

## Supported Applications

| Application | Category | Load `pattern` |
|-------------|----------|----------------|
| vim / neovim | Text editor | `"~"` |
| nano | Text editor | `"GNU nano"` |
| lazygit | Git TUI | `"Commit list\|Files\|Branches"` |
| tig | Git browser | `"main\|master"` |
| htop / btop | System monitor | `"CPU\|Mem"` |
| k9s | Kubernetes TUI | `"Pods\|Deployments\|Nodes"` |
| less / man | Pagers | `":"` |

### Application detection from `capture-pane`

- `~` column with a status bar: vim
- `GNU nano` in the top bar: nano
- Commit list with a branch panel: lazygit
- CPU bars and a process list: htop
- Kubernetes resource table: k9s

## Error Handling

| Situation | Recovery |
|-----------|----------|
| App not installed | `event: "error"` or `"exit"`; report and suggest the install command |
| TUI unresponsive (`watch-pane` fires `idle:N`) | Send `q`, then `Escape`, then `C-c` with `literal: false` |
| Wrong mode (vim) | Send `Escape` with `literal: false` |
| Confirmation dialog | Pause and ask the user before confirming |
| Password prompt (`pane-state.waitingForInput: true`) | Stop; never send credentials |

## Notes

- Isolated panes have no fixed terminal size. An app that needs a specific width or height belongs in a visible slot: `--beside` or `--window`.
- A slot's kind is fixed when opened; `slot 2 is an isolated pane; close it or use another slot` (or `a window slot`, `a pane beside the agent`) means close it or pick a different number.
- For multi-step tasks, delegate to the `terminal:tui-navigator` agent, which preloads the navigation patterns.
- For simple commands, `/terminal:run`; for database REPLs, `/terminal:repl`; for long-running processes, `/terminal:watch`.
