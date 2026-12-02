# Terminal Plugin Dependencies

This plugin requires one MCP server to be installed and available on your system.

---

## Required: tmux-mcp

The release is pinned in `.claude-plugin/plugin.json` `requires`, with one sha256 per platform.

**What it does**: terminal MCP server (Go binary). Gives Claude numbered helper slots of three kinds — panes beside you in your tmux or herdr window, window slots in a tmux window or herdr tab of their own, and isolated panes on a private tmux server nobody sees — and runs commands, REPLs and TUI apps in them, captures their output, reports the exit code of a watched command, and closes them. Claude addresses every slot by number and never holds a pane id. The slots belong to the Claude Code session that opened them. The plugin's `.mcp.json` declares:

```json
{
  "mux": {
    "command": "tmux-mcp",
    "args": ["-shell-type", "zsh"]
  }
}
```

**Source**: [github.com/MadAppGang/tmux-mcp](https://github.com/MadAppGang/tmux-mcp)
**Platform**: macOS and Linux (requires tmux to be installed)

**herdr**: optional. When Claude Code runs inside herdr, tmux-mcp detects it at startup and opens beside slots as herdr panes and window slots as herdr tabs in your workspace; the tools are the same. It needs herdr 0.9.1 or later, with `herdr` on PATH or `HERDR_BIN_PATH` set; window slots were tested on herdr 0.9.5. `tmux-mcp --backend tmux|herdr` overrides the detection.

**Why tmux stays required under herdr**: isolated slots always run on a private tmux server, whichever multiplexer you work in, so tmux is needed even if you never open a tmux window yourself.

**Launch it directly**: `.mcp.json` starts the `tmux-mcp` binary itself. A slot belongs to the Claude Code process that started the server, so a wrapper script in between would make the wrapper that process, and a `/mcp` reconnect would lose the slots.

**Shell**: `-shell-type zsh` in `.mcp.json` is a fallback only. tmux-mcp reads the shell each pane really runs, so bash, sh, dash and ksh panes work as well as zsh.

**Atuin** (required, declared in `requires`): how tmux-mcp reads exit codes in a pane it did not start, such as one you lend Claude ("run it in my bottom pane"). A pane tmux-mcp starts reports each command's end itself. In a lent pane the command runs bare and its exit code comes from Atuin's history database, when that pane's shell loads Atuin (`eval "$(atuin init zsh)"`, or the bash or fish equivalent, in your shell's startup file) and `atuin` and `sqlite3` are on the PATH Claude Code starts with. `magus doctor --fix` installs Atuin and offers to add that line for you. In a lent pane whose shell does not load Atuin, the command runs in a subshell behind a helper line of tmux-mcp's, which the pane shows, and still returns its real exit code. The result is unknown only when Atuin's record of the command is late or missing; Claude then judges it from the output. Install with `brew install atuin`, your distribution's `atuin` package, or the official installer at [atuin.sh](https://atuin.sh).

**sqlite3**: tmux-mcp reads Atuin's history database with it. macOS ships it; on Linux it is declared in `requires` and installed with your package manager (`apt install sqlite3`).

### Install

`.claude-plugin/plugin.json` declares everything this plugin needs in `requires`:
Bun (its hooks), tmux, zsh (the shell `.mcp.json` starts panes with), Atuin (exit codes
in a lent pane), sqlite3 on Linux (Atuin's database) and tmux-mcp, pinned to a GitHub release with one sha256 per platform. A session start reports any
that are missing, with the command for each; one command installs them all:

```bash
magus doctor --fix
```

No magus-cli yet? `bun add -g magus-cli`, then `magus doctor --fix`. tmux-mcp lands in
`~/.local/bin`, which must be on the PATH Claude Code starts with.

### Verify

```bash
which tmux-mcp
tmux-mcp --version   # the tag pinned in requires
```

---

## Verify It's Working

After installation, confirm the MCP server is registered with Claude Code with `claude mcp list`. You should see `mux` in the list. Then start a Claude Code session and run `/terminal:slots list` — an empty list means the server is up and Claude holds no slots yet.

---

## What Runs Locally

Slot placement, pane capture, keystroke injection and exit status are handled entirely by the tmux-mcp Go binary. The plugin itself is skills, an agent and commands, plus three Bun hooks in `hooks/`:

- `block-tmux-kill.ts` (PreToolUse on Bash) refuses a raw `tmux` or `herdr` command that would kill the server, or type into, split or close a pane whose foreground is not a shell;
- `deps-check.ts` (SessionStart) reports anything `requires` declares that is missing;
- `magus-version-check.ts` (SessionStart) says when the magus CLI is behind its latest release.
