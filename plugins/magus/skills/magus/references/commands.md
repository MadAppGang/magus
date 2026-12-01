# sync, update, doctor — and magus itself

## Which one

| The user wants to | Run |
|---|---|
| set up a fresh clone, or bring the active profile up to date | `magus sync` (applies without asking) |
| switch to another profile and install what it needs | `magus sync <profile>` |
| see what sync would do | `magus sync --dry-run` |
| fail CI when the setup is missing or behind | `magus sync --check` |
| update the magus tool itself | `magus update` |
| find out what is wrong | `magus doctor`, then `magus doctor --fix` |

## `magus sync [profile] [--dry-run | --check] [--yes]`

- Works on the ACTIVE profile: adds the marketplaces it names, installs what it declares
  but this machine lacks, and moves everything behind to the version its marketplace
  publishes. Removes deprecated plugins. Then it installs the CLI tools its plugins require
  that are still missing (lists them and asks once), and asks for required env values,
  saved to LOCAL settings.
- **Applies the plan without asking, forward only** — no downgrade. That includes running
  CLI-tool installers (brew, bun). In a project with no profiles it first saves and uses
  profile `default` from what the project has, without asking (see `profiles.md`).
- With a name: makes that profile active first, then syncs it. It stops without activating
  anything when the profile names a marketplace that is another repository's on this
  machine.
- No profile is active and the project declares none as default: it asks which one in a
  terminal, and fails in CI. Name the profile there.
- Claude Code installs only the newest published version, so a profile version naming an
  older one is reported, not chased.
- `--dry-run` prints the plan, writes nothing, always exits 0. A named profile is planned,
  not activated.
- `--check` writes nothing and exits 1 if anything is missing or behind — the CI gate. With
  `strictVersions: true` in the project, a plugin installed at a version other than the
  profile's also fails it.
- `--yes` asks nothing: installs missing tools, keeps a company plugin's unpublished local
  changes, and lists missing env values instead of asking.
- Afterwards it sets up the repo's other worktrees (see `git.md`).
- Needs the `claude` command on PATH.

## `magus update`

Updates magus itself to the latest `magus-cli`, with whichever of bun or npm owns the
`magus` on PATH; it warns about a second, shadowed install. It takes no arguments.
`magus --version` (or `-v`) prints the version and says when a newer one exists; the TUI
shows an UPDATE banner.

**Installing magus:** `bun add -g magus-cli` (or `npm install -g magus-cli`). The package is
`magus-cli`; the command is `magus`. The `magus` package on npm is unrelated.

## `magus doctor [--fix] [--yes] [--json] [--project <dir>]`

Checks, in order: global settings readable · plugin dependencies (the CLI tools each loaded
plugin `requires`, plus the profile's) · profile state · conventions (gitignore lines and
CLAUDE.md blocks plugins declare) · model routing · which plugin version Claude Code will
actually load · other worktrees with no profile.

- `--fix` repairs what it can: installs missing dependencies (lists them and asks once;
  `--yes` skips), applies profile and convention fixes, registers the model-routing hook.
- It does NOT fix a stale plugin load — `magus sync` or `a` in the Plugins tab does.
- Exit 1 when something is unfixable, or fixable but `--fix` was not given. Clean prints
  "✓ No problems found."
- `--json` is the dependency section only, as one JSON document.

## Env values

A profile names the env variables it needs; values are personal. `magus sync` asks for
missing required ones and saves them to `.claude/settings.local.json`. A plugin's MCP
server variables are set with `e` in the Plugins tab. magus itself reads `.env` and
`.env.local` from the current folder.

## Other flags and variables

- `--theme light|dark` forces the palette; otherwise `MAGUS_THEME`, then `TERM_THEME`, then a
  terminal query, then `COLORFGBG`, then dark.
- `--no-refresh` skips adding marketplaces the project needs but this machine lacks when the
  TUI starts.
- `GITHUB_TOKEN` avoids GitHub rate limits when skills download.
- An unknown word opens the TUI (`magus snyc` is not an error), so check spelling when the
  TUI opens unexpectedly.
- Ctrl+C at a prompt exits 130.
