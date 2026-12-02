---
name: slots
description: Lists the slots this session holds and closes one or all of them. Use to find a slot number after compaction, or to clean up panes left open by /terminal:watch, /terminal:repl, or /terminal:tui.
argument-hint: "list | close <N> | close all"
allowed-tools: mcp__plugin_terminal_mux__list-slots, mcp__plugin_terminal_mux__close-pane
---

# /terminal:slots

> **Advanced command** — `/terminal:run` and `/terminal:repl` close their own slots. Use this command to see what is still open and to close what `/terminal:watch` and `/terminal:tui` leave running.

A slot is a numbered pane (1 to 64) the server places and owns. Each is one of three kinds: **beside** the user (slot 1 by default), a **window** of its own (a tmux window or herdr tab titled `agent:N`), or **isolated** from view. This command is a front for `list-slots` and `close-pane`, and it sees only this session's slots.

## Usage

```
/terminal:slots
/terminal:slots list
/terminal:slots close {N}
/terminal:slots close all
```

## Subcommands

### list — show every slot this session holds

```
mcp__plugin_terminal_mux__list-slots()
→ [{ "slot": 2, "isolated": false, "window": true, "origin": "created", "foregroundCmd": "gh", "isAlive": true },
   { "slot": 3, "isolated": true, "window": false, "origin": "created", "foregroundCmd": "Python", "isAlive": true }]
```

Show the kind of each slot: `window: true` is a window slot, `isolated: true` an isolated one, both false a pane beside the user. An empty array means nothing is open:

```
→ []
```

Use it to recover a slot number after context compaction, to pick a free number before `window: true` or `isolated: true`, and to confirm a close succeeded. It lists this session's slots only: a pane another agent opened, or one an earlier session left on screen, is not listed, and closing it is the user's job.

### close N — close one slot

```
mcp__plugin_terminal_mux__close-pane({ slot: 2 })
→ [{ "slot": 2, "action": "killed" }]
```

Closing interrupts whatever runs in the pane; no exit command is needed first. `close-pane` closes whichever kind of pane the slot holds and accepts neither `isolated` nor `window`. Closing a window slot closes its window or tab too, unless the user split a pane of their own into it; their pane stays.

### close all — close every slot

```
mcp__plugin_terminal_mux__close-pane({ slot: "all" })
→ [{ "slot": 1, "action": "killed" }, { "slot": 2, "action": "killed" }]
```

Closes beside, window and isolated slots alike, this session's only. Useful after a long workflow.

## Examples

```
/terminal:slots              What is still open?
/terminal:slots close 1      Stop the dev server running in slot 1
/terminal:slots close all    Clean up everything
```

## Notes

- Slots live in the server, not in context: they survive compaction, and `list` is how you find them again.
- A slot's kind (beside, window or isolated) is fixed when it is opened, even if the user moves the pane; to change it, close the slot and reopen it.
- Slots are never the user's own pane. There is nothing here that lists or closes the user's tmux or herdr sessions.
