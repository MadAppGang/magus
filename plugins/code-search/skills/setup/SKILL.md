---
name: setup
description: "Sets up code-search in a project (search engine, index and settings) through its setup CLI, asking before every change. Use when code-search setup is incomplete, or the user asks to set up, reconfigure or upgrade code search."
disable-model-invocation: true
---

# Setting up code-search

Goal: the project ends in a state the user chose, and they know whether to restart.

| End state | Meaning |
|---|---|
| ready | an engine is installed, configured and indexed, and `verify` passed |
| none | no engine, by choice; `code_search` stays but says so, and Grep, Glob and Read work as they come |
| dismissed | "ignore for this project"; nothing prompts again until `/code-search:setup` is run |

Done when the step 10 report is printed.

**Every change goes through the setup CLI.** Never edit a settings file or type an install
command yourself. The CLI refuses the unsafe cases a hand edit walks into: a malformed
settings file, a value another settings layer overrides.

Setup installs nothing for ripgrep and never sets `USE_BUILTIN_RIPGREP`. The one ripgrep
change it can make is removing the `rg` shim code-search 8.1 shipped, and only when the user
says yes (step 8).

## Names used below

- `<root>`: the plugin root, two directories above this file (this file is
  `<root>/skills/setup/SKILL.md`). Use the absolute path you read it from.
- `<project>`: the project root, the directory this Claude Code session was started in.
- `<cli>`: `bun --env-file=/dev/null --config=/dev/null "<root>/scripts/setup.ts"`

Every CLI call passes `--project "<project>"`. Steps that say `--json` read the fields they
name. Exit codes: 0 done, 1 failed or refused, 2 usage error or nothing measured.

**On exit 1:** show the user `failure.message` and `failure.remedy` verbatim, plus, for a
process failure, `failure.process` (command, exit code or signal, stderr tail). Stop that
step. Do not retry with other flags, work around a refusal, or run a remedy without asking.

## How to ask

- **Explain first, then ask.** Before every AskUserQuestion, say in text what is being
  decided, what each option does, and what it costs. The widget is not the explanation.
- One decision per question, with the options the step names.
- A step with nothing to decide (already installed, already indexed) gets one line in the
  conversation and no question.

## 1. Read the state

```
<cli> status --deep --check-updates --json --project "<project>"
```

Read `data.report`: `headline`, `findings[]` (`code`, `level`, `message`, `remedy`),
`engine`, `setup`, `enabledIn`, `defaultLayer`, `worktree`, `engineReport` (with
`indexed`, `mainIndexed`, `indexComplete`). It runs the engine's version probe and looks up
the latest releases, so allow about 30 seconds.

When `report.worktree` is set, this session is in a git worktree of the main checkout at
`report.worktree.mainProjectDir`. Setup run here also sets up the main checkout, so the
main checkout, this worktree and every later worktree are covered and none of them asks
again.

Keep `data.grepRoute` for steps 8 and 10: `gate` (`open`, or why the Bash `grep` route is
off), `summary`, `oracleUnavailable`, `rgShim` and `ripgrepEnv`. Every later `status` call
returns it again; use the latest.

## 2. Decide where to start

| `headline` | Do |
|---|---|
| `settings_invalid` | Show each `settings_invalid` finding's path and message, and stop. The user fixes that file; the CLI will not write into it. |
| `dismissed` | Say the project is set to "ignore", and that finishing setup undoes it. Continue at step 3. |
| `none` | Say the project is set to "no engine" by choice, and that choosing an engine replaces it. Continue at step 3. |
| `ready`, in a worktree, with `report.worktree.mainConfigured` false or `engineReport.indexComplete` false | This worktree was set up on its own, so later worktrees would still ask. Say so, then continue with `report.engine` (skip steps 3 and 4): at step 5 when `mainConfigured` is false, else at step 6. |
| `ready` | Say so, then go to step 7, then 8. |
| anything else | Say in one or two sentences what is missing (the matching finding's message), then step 3. |

## 3. Choose the engine

Read `<root>/mcp/adapters/catalog.ts`. Each of its four entries (`codegraph`, `graphify`,
`mnemex`, `serena`) has `about.what`, `about.pros`, `about.cons`, `packageManager`, and a
`projectStep.cost` (serena has no project step). Quote those; do not describe an engine
from memory.

Find which are installed with `<cli> install <id> --dry-run --json --project "<project>"`
for each of the four. `data.installed: true` means installed. A dry run only reads PATH and
uv's tool receipt; it installs nothing.

Present every engine in text, one short block each: what it is, pros, cons, installs
through, installed or not. Then present the fifth choice, **No engine**: `code_search` stays
registered and answers "no engine configured, by choice"; nothing is installed or indexed;
Grep, Glob and Read work as they come; no prompt appears again.

Mark one engine **recommended**:

1. the engine `report.engine` already names, if it is one of the four;
2. otherwise an installed engine (nothing to install), preferring one with no paid step;
3. otherwise `codegraph`: free, offline, and it answers callers, callees and impact.

AskUserQuestion takes at most four options, so ask in two steps:

- First: `<recommended> (Recommended)` (or `Keep <engine>` when one is configured),
  `Another engine`, `No engine`.
- Only on `Another engine`: a second question with the other three engines.

On **No engine**, go to step 5 with `none` and skip steps 4 and 6.

## 4. Install the engine

If step 3 found it installed, say so in one line and go to step 5.

Otherwise run `<cli> install <id> --dry-run --json --project "<project>"`.

- `failure.code: prerequisite_missing` (exit 1): the package manager (bun, npm or uv) is not
  on PATH. Show the remedy; it links the manager's install page. Stop here: this plugin
  never pipes an installer into a shell, and the user installs the manager themselves.
- Otherwise `actions[0]` is the exact command.

Say in text: the command, that it installs a global package through `<packageManager>`
(machine-wide, not only this project), and that it can take a few minutes. Ask: `Install`
or `I'll install it myself`. On yes, run with a Bash timeout of 600000:

```
<cli> install <id> --json --project "<project>"
```

| `failure.code` | Tell the user |
|---|---|
| `install_failed` | the command, exit code and stderr tail from `failure.process` |
| `extras_missing` | the remedy (uninstall, then install); ask before running either |
| `not_on_path` | it installed, but the binary directory is not on PATH; the remedy names the directory to add. Stop: Claude Code must be restarted with the new PATH |

## 5. Choose where the setting is written, and configure

Settings are read from three files; the later one wins where both set the same key.

| Layer | File | Who it affects |
|---|---|---|
| `user` | `~/.claude/settings.json` | every project on this machine |
| `project` | `<project>/.claude/settings.json` | everyone who clones the project, once committed |
| `local` | `<project>/.claude/settings.local.json` | only you, only this project; normally not committed |

The recommended layer is `report.defaultLayer`. Outside a worktree it is the layer where
the plugin is enabled (the most specific of local, project, user), or `local` when none is.

In a worktree, say this before asking: this session is in a worktree of
`report.worktree.mainProjectDir`. A `local` setting is written to the main checkout's local
settings, which the main checkout, this worktree and every later worktree read, so none of
them asks again. Nothing committed in the main checkout changes, and its `git status`
stays clean: when git does not already ignore the file it writes there, setup adds one line
for it to the repository's own untracked exclude file (`info/exclude` in the git directory
every worktree shares). A `project` setting is
written to this worktree's committed settings instead; it reaches the main checkout and
later worktrees only when this branch is merged, and it becomes part of this branch's
changes.

If `<project>/.claude/profiles.json` exists, the project is managed by magus profiles, and
say so before asking: in this project, `.claude/settings.json` is generated by magus. The
`project` layer is therefore written to the profile active in this checkout in
`.claude/profiles.json`, which is committed and shared with the team, and magus then
regenerates settings.json; this needs magus on PATH. Switching to a profile without the
setting removes it, and setup then reads as incomplete for that profile. The `local` and
`user` files are not generated by magus and are written directly.

Explain the three layers in text as above, then ask: `<report.defaultLayer> (Recommended)`
and the other two. Then:

```
<cli> configure <id|none> --layer <layer> --json --project "<project>"
```

For an engine this writes `engine`, `"setup": "active"` and the catalog's `engines.<id>`
block in one write. For `none` it writes `engine: false` and `"setup": "active"`. Either
way it clears an earlier dismissal.

| `failure.code` | Do |
|---|---|
| `engine_block_differs` | The file already has a different `engines.<id>` block, probably a hand edit. Show both blocks from the message. Ask: `Keep mine` (stop, show the remedy) or `Use the catalog block` (run again with `--replace`). |
| `layer_shadowed` | Another settings file sets the same key and wins, so the write would have no effect, and nothing was written. Show which file. Ask whether to run again with the `--layer` or `--checkout` the remedy names, or whether the user removes the setting from the file it names (the user does that, not you). |
| `settings_invalid` | A settings file (any of the three, not only the target) is not valid JSON or has a wrong-shaped `code-search` block, and nothing was written. Show `failure.message` and the remedy. Stop: the user repairs the file. |
| `settings_malformed`, `settings_not_regular_file`, `settings_unreadable` | Show the path. Stop: the user repairs the file. |
| `settings_changed_concurrently` | Something else wrote the file meanwhile, and nothing was written. Say so and ask before running it again. |
| `profile_not_active` | The project uses magus profiles, but no profile is active in this checkout (or the active one is not in profiles.json), and nothing was written. Show the message and remedy. Stop. |
| `magus_missing` | The project uses magus profiles and magus is not on PATH, so nothing was written. Show the message and remedy. Stop. |
| `profile_render_failed` | magus could not regenerate settings.json; `failure.process` has its command and stderr. The message says whether the profile was written. Show the message, remedy and process. Stop. |
| `profile_not_rendered` | The profile was written, but settings.json does not carry the value after magus regenerated it. Show the message and remedy. Stop. |

After a successful configure, refresh the state with the fast check (no `--deep`):

```
<cli> status --json --project "<project>"
```

## 6. Build the index

Skip with one line when `engineReport.indexMarker` is absent (serena has no project step)
or `engineReport.indexComplete` is true.

Run `<cli> index <id> --dry-run --json --project "<project>"`. `actions` lists the commands
in order; quote each. `data.cost` is what it costs, `data.gitignore` (when present) the
directory it creates.

In a worktree, say this before asking. codegraph and graphify: the index is built in the
main checkout too, and this worktree gets its own: codegraph copies the main checkout's
index and brings it up to date with this branch, as it does for each later worktree at
start; graphify builds this worktree's from its files, and builds each later worktree's in
the background at start. mnemex: only this worktree is indexed; mnemex indexes each later
worktree itself on its first search. The index directory built in the main checkout is kept
out of its `git status` the same way as the local settings: a line in the shared exclude
file when git does not already ignore it. No tracked file in the main checkout changes.

Say in text what indexing does and costs, quoting `data.cost`:

- **mnemex** embeds every file through a paid embedding provider: it needs an API key and
  spends money on each full index, and the index must be rebuilt as the code changes. If
  the index fails, mnemex's own stderr (shown in the failure) names what it is missing.
- **codegraph** and **graphify** parse the project locally, with no network and no key, and
  add a directory to the project.

Ask: `Index now` or `Later`. On yes, run with a Bash timeout of 600000:

```
<cli> index <id> --json --project "<project>"
```

| `failure.code` | Do |
|---|---|
| `index_failed`, `index_marker_missing` | Show the message, the command and the stderr tail from `failure.process`. The message says whether it was the main checkout or this worktree. |
| `index_copy_failed` | The main checkout has its index, but this worktree's copy did not finish. Show the message; ask whether to run the remedy. |

On success, when `data.excluded` is present, say in one line which paths setup kept out of
the main checkout's `git status`, and through which file (the `Kept out of git status`
line in `details`).
When `details` says a path still shows in git status, or that the exclude file was left
alone, pass that line on as it stands: the main checkout's `git status` is not clean.

Skip this paragraph when `data.gitignore` is absent (the engine's own ignore file covers
the directory's contents). Otherwise `data.gitignore` is one of this plugin's convention entries
(`conventions.gitignore.project` in `<root>/.claude-plugin/plugin.json`). magus also writes
those entries on install and on `magus doctor --fix`. If `data.gitignore` is not already a
line in `<project>/.gitignore`, explain that the directory is generated and
machine-specific, and ask whether to add it. On yes, append that one line exactly as
`data.gitignore` spells it. In a worktree that is this worktree's `.gitignore`, committed
with the branch; never edit the main checkout's.

Serena has no index step. Its cache entry, `.serena/cache/`, is covered by the conventions.

## 7. Verify

```
<cli> verify --json --project "<project>"
```

Use a Bash timeout of 300000: it starts this plugin's own MCP server with the settings now
on disk and asks `code_search` one question, and mnemex can take two minutes to answer
cold. The live session's server read its settings when it started, so this is the only way
to test them before a restart.

On `not_served`, show the notes from the message. The usual cause is a missing index.

## 8. Offer upgrades, and removing the 8.1 rg shim

For each `info` finding from step 1 (skip the rest):

| Code | Offer |
|---|---|
| `engine_behind` | `upgrade <id>` |

Run the dry run first (`<cli> upgrade <id> --dry-run --json --project "<project>"`)
and show `actions[0]`. Say what changes, ask, then run it without `--dry-run`, with a Bash
timeout of 600000. `installed_elsewhere` means the binary was installed some other way:
show the remedy and do not force it.

**The 8.1 rg shim.** Skip this, with no line, unless `data.grepRoute.rgShim` is set. Then
say in text: code-search 8.1 shipped an `rg` shim at `~/.local/bin/rg`, ahead of every other
`rg` on PATH, for every Claude Code session and terminal on this machine. It never reached an
engine, and this version neither ships nor maintains it. Removing it deletes that file and,
only because the shim was removed, the `USE_BUILTIN_RIPGREP: "0"` that pointed the Grep tool
at it in `~/.claude/settings.json`. Show `actions` from the dry run:

```
<cli> remove-rg-shim --dry-run --json --project "<project>"
```

Ask: `Remove it` or `Leave it`. On yes:

```
<cli> remove-rg-shim --json --project "<project>"
```

| `failure.code` | Do |
|---|---|
| `rg_shim_foreign` | Another tool owns `~/.local/bin/rg`; the message says why it is not ours. Nothing changed, and setup never touches it. |
| `rg_shim_changed`, `settings_changed_concurrently` | Something changed the file meanwhile. Say so and ask before running it again. |
| `rg_shim_remove_failed`, or any `settings_*` code | Show the path and message, and stop. A message starting `Removed` means the shim is gone and the setting was not deleted. |

On success the summary ends "restart sessions that use the Grep tool"; carry that to step 10.

If `data.grepRoute.ripgrepEnv` is set instead, show that line verbatim and change nothing:
someone set `USE_BUILTIN_RIPGREP` without a code-search shim, and it is theirs.

## 9. Project CLAUDE.md

Say in text: `<root>/templates/claude-md-conventions.md` documents the code-search tools and
the routing rule for every session in this project. It is the same section magus keeps
current for this plugin. Without it the tools still work, but sessions get no routing
guidance. Ask: `Add to CLAUDE.md` or `Skip`.

On yes, write the block exactly as magus writes it. `<version>` is
`conventions.claudemd.version` in `<root>/.claude-plugin/plugin.json`:

```
<!-- BEGIN magus:code-search v<version> -->
<the template file, verbatim>
<!-- END magus:code-search -->
```

Work through `<project>/CLAUDE.md` in three passes:

1. **Broken markers.** If the `code-search` markers are unbalanced, duplicated or inside a
   code block, write nothing. Tell the user to run `magus doctor --fix`, which repairs them.
   Report `skipped` and stop.
2. **An earlier setup's copy.** Look outside any marked block for a `## Code Search` heading
   whose next lines include "Added by the `code-search` plugin.". An earlier setup wrote it.
   The section starts at that heading and ends at the line starting
   "- Centrality is tiers, not a threshold.", the last bullet of its `### Discipline` list.
   It never extends past a `<!-- BEGIN magus:` or `<!-- END magus:` line, a `---` line or
   a `## ` heading. If one of those, or the end of the file, comes before the end line, the section was edited by
   hand: leave it, and tell the user it is there.
   Otherwise, if a marked `code-search` block also exists, delete the section. If none
   exists, replace the section in place with the marked block. Either way, report
   `replaced`. The same line inside a marked block does not count: the template carries it.
3. **The marked block.**

   | Found | Do | Report |
   |---|---|---|
   | a marked `code-search` block with the same version | leave it | already present, or `replaced` if pass 2 changed the file |
   | a marked `code-search` block with an older version | replace it, from the BEGIN line through the END line, with the new block | replaced |
   | a marked `code-search` block with a newer version | leave it; the installed plugin is older than the block | already present |
   | no marked block | append the block at the end of the file, after one blank line | added |

A `## Code Search` heading without the "Added by" line is the user's own section. Leave it.

## 10. Report

```
Engine      <id> | none (by choice) | dismissed          layer: <layer> (main checkout | this worktree)
            installed: <path> | already installed | skipped
Index       built | already present | not needed | skipped | failed: <code>
Verify      served by <id> | not served: <reason> | not run
Grep route  on | off: <reason>
Upgrades    <what was upgraded, or "none offered">
rg shim     removed | left in place | none
CLAUDE.md   added | replaced | already present | skipped
```

The `layer` suffix appears only in a worktree; it is the configure result's `data.checkout`.
In a worktree, `Index` reads from the index result's `data.worktreeIndex`: `copied` is
"built in main checkout, copied here"; `built` is "built in main checkout and here";
`engine` is "built in this worktree (mnemex indexes each later one itself)"; `own` is "main
checkout indexed, this worktree's own kept". For the main checkout, say "built in" only when
`data.root.built` is true, "already present in" otherwise; `engine` has no `data.root`.

`Grep route` is `on` when `data.grepRoute.gate` is `open`. When `data.grepRoute.summary` is
set, print it verbatim as its own line. It reads:

> Bash `grep` appends related locations from the index, starting with your next session. To start now: reconnect `ca` in `/mcp`, then run `/clear`. Turn it off with `grep.route: false` in settings, or `CODE_SEARCH_MERGE=0` on one command. It does not run inside Claude Code's Bash sandbox. The block may name files that a Read deny rule hides from the Grep tool.

When `data.grepRoute.oracleUnavailable` is set, print it too, and say that Bash `grep` gets
nothing appended until a native `claude` or an `rg` binary is reachable.

Then one line on what applies the change:

- the engine settings or the index changed: restart Claude Code, or reconnect the
  code-search `ca` server in `/mcp`. The running server read its settings at startup.
- the 8.1 rg shim was removed: restart sessions that use the Grep tool.
- nothing changed: nothing to do.

If setup began from the session-start prompt, go back to the user's original task. Until
the restart, `code_search` still answers with the old settings, so do that task with Grep,
Glob and Read.

## Dismissing instead

If the user says at any point to stop asking about setup in this project:

```
<cli> dismiss --json --project "<project>"
```

It writes `"setup": "dismissed"` for this project, never to the user file: to the project
layer when the plugin is enabled there, otherwise to the local file. In a worktree it is
written to the main checkout's local settings, so the main checkout and every worktree stop
asking. In a project with magus profiles the project layer is the active profile, as in
step 5. Say that
`/code-search:setup` undoes it. On `settings_invalid` nothing was written: show the message
and remedy; the user repairs that file first. The step 5 profile codes apply here too.
