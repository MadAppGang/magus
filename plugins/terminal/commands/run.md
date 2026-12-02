---
name: run
description: Runs a command in an isolated terminal pane, returns its output and exit code, and closes the pane. Use instead of Bash when the command needs a TTY, answers interactive prompts, or renders screen output.
allowed-tools: mcp__plugin_terminal_mux__execute-command, mcp__plugin_terminal_mux__start-and-watch, mcp__plugin_terminal_mux__capture-pane, mcp__plugin_terminal_mux__pane-state, mcp__plugin_terminal_mux__close-pane, mcp__plugin_terminal_mux__send-keys, mcp__plugin_terminal_mux__list-slots
---

# /terminal:run

Runs one command in an isolated pane the user never sees, returns the output and exit code, and leaves nothing open. This is the default terminal command for one-shot work.

## Usage

```
/terminal:run {command}
```

## Examples

```
/terminal:run npm test
/terminal:run go test ./... -v
/terminal:run "curl -s https://api.example.com/health | jq"
```

## When to Use /terminal:run vs Bash

| Scenario | Use |
|----------|-----|
| Simple non-interactive command | Bash tool |
| Command with colored or formatted output | `/terminal:run` |
| Command with interactive prompts | `/terminal:run` |
| TUI-rendered output (progress bars, tables) | `/terminal:run` |
| Long-running continuous process | `/terminal:watch` instead |
| Multi-step REPL session | `/terminal:repl` instead |

## Behavior

### One-shot commands (the default path)

```
mcp__plugin_terminal_mux__execute-command({ command: "<user_command>", isolated: true })
→ { output, exitCode, timedOut, totalLines }
```

With `isolated: true` and no `slot`, the pane is ephemeral: it opens, runs the command, and closes on its own. No slot number is held, so nothing needs cleaning up. Pass `timeoutSeconds` for commands that run longer than the default. `output` keeps at most the last 1000 lines, and `totalLines` says how many there were; with no pane left there is nothing to page, so for a command whose full output matters use the streaming path below, which can page with `capture-pane` `offset`.

### Commands that need streaming status

When the output should be watched as it arrives (a build with progress stages, a script that may hang), open a new isolated slot and close it afterwards.

1. **Pick a free slot, `N`.** Call `mcp__plugin_terminal_mux__list-slots` and take the lowest number from 2 that the array does not list; with no slots held, that is 2. Never use a slot that is already held: the command would be typed into whatever it is running.
2. **Run and wait for the end:**

   ```
   mcp__plugin_terminal_mux__start-and-watch({
     slot: N, isolated: true,
     command: "<user_command>",
     triggers: "exit",
     timeout: 120
   }) → { slot: N, created: true, event, detail, elapsed, output, exitStatus, exitCode, paneState }
   ```

   Go on only when the result answers `slot: N` and `created: true`. A refusal or `created: false` means this call did not get a new slot: report it, and close nothing.
3. **Read the outcome from `exitStatus` and `exitCode`, never from `event`.** An `exit` event only says the watch ended; a failing build ends the same way.
   - `exitStatus: "exited"`, `exitCode: 0`: the command succeeded.
   - `exitStatus: "exited"`, any other code: the command failed with that code; report it with the last lines of `output`.
   - `exitStatus: "running"` (a `timeout` event): it has not finished; report the partial output and that it is still running, then stop it (Error Handling) before closing.
   - `exitStatus: "unknown"`: the result is unconfirmed; judge it from `output` (and `capture-pane`), show its last lines, and never report it as a success.
   - `hasEarlier: true`: `output` is the last 1000 lines. Before closing, read what you need from above with `capture-pane({ slot: N, offset: <earlierOffset> })`, page by page; never run the command again to see it.
4. **Close the slot this call opened**, on every outcome, and no other:

   ```
   mcp__plugin_terminal_mux__close-pane({ slot: N }) → [{ "slot": N, "action": "killed" }]
   ```

## Error Handling

- Command appears hung: `mcp__plugin_terminal_mux__pane-state({ slot: N })` reports `waitingForInput`. If it is waiting on a password prompt, stop and tell the user.
- `event == "timeout"`: report the partial output, then `close-pane({ slot: N })`.
- Stuck process: `mcp__plugin_terminal_mux__send-keys({ slot: N, keys: "C-c", literal: false })`, then close the slot.

`N` is always the slot this call opened in step 1.

## Notes

- Slot 1 is the visible helper pane beside the user; this command never uses it.
- Long-running processes: `/terminal:watch`. REPL sessions: `/terminal:repl`. TUI apps: `/terminal:tui`.
