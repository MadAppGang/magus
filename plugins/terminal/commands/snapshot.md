---
name: snapshot
description: Captures the current screen of a slot as text, its last N lines or an earlier page of its history, or renders it as an image. Use to read raw pane content from a slot this session opened.
allowed-tools: mcp__plugin_terminal_mux__capture-pane, mcp__plugin_terminal_mux__screenshot-pane, mcp__plugin_terminal_mux__list-slots
---

# /terminal:snapshot

> **Advanced command** — for most tasks, use `/terminal:observe` instead; it lists slots and captures them in one step. Use this command for raw capture control.

Reads the current screen content of a slot exactly as a person would see it in that terminal.

## Usage

```
/terminal:snapshot [slot] [--lines N] [--offset N] [--visual]
```

- `slot` defaults to 1.
- `--lines N` returns the last N lines of the pane's text, wrapped rows joined (at most 1000).
- `--offset N` returns a page of earlier rows that ends N rows above the bottom; `--lines` sets its size (default and at most 1000).
- `--visual` returns a rendered image of the pane instead of text.

## How to Use

### Snapshot a slot

```
/terminal:snapshot 2
→ mcp__plugin_terminal_mux__capture-pane({ slot: 2 })
→ text content; structuredContent { "slot": 2 }
```

### The last N lines, and earlier pages

```
/terminal:snapshot 1 --lines 200
→ mcp__plugin_terminal_mux__capture-pane({ slot: 1, lines: 200 })
→ text, plus structuredContent { offset, rows, totalLines, hasEarlier, earlierOffset }
/terminal:snapshot 1 --offset 200
→ mcp__plugin_terminal_mux__capture-pane({ slot: 1, offset: 200 })   // the page above; its earlierOffset names the next
```

### Visual snapshot

```
/terminal:snapshot 2 --visual
→ mcp__plugin_terminal_mux__screenshot-pane({ slot: 2 })
```

Renders the pane as an image, useful for TUI layouts where text capture loses structure.

## Errors

A slot that was never opened is an error (`slot 2 does not exist; open it with open-pane or by running something in it`, per spec). `capture-pane` is a reading tool: it never creates a pane. `mcp__plugin_terminal_mux__list-slots` shows which slots exist.

## Notes

- For output longer than the screen, `--lines 200`; for more, follow `earlierOffset` with `--offset`. Offset reads are plain text, and are refused for a full-screen program such as vim.
- For monitoring that waits for a change, use `/terminal:observe {slot} --watch` instead.
