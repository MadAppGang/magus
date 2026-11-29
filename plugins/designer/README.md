# designer

Storybook-first UI design for Claude Code. Screens are built from the project's own shadcn
component library, every component state and every screen state is a Storybook story, and
each iteration is measured against one rule table before it counts as done.

## Commands

| Command | What it does |
|---|---|
| `/designer:create-style init` | Sets a project up: shadcn with the approved registries, Storybook 10 with the a11y, pseudo-states and coverage addons, `.claude/designer.json`, an ESLint config generated from the rules, and a design id for every library component. One question lists every file first. |
| `/designer:create-style theme [tweakcn-url]` | Cuts the theme to the text steps and font families the rules allow. |
| `/designer:create-style check` | Reports setup, registries, design ids and the static rule findings. Changes nothing. |
| `/designer:ui <brief>` | Plans the screens, builds them in Storybook, and verifies each round until it passes or runs out of rounds. `--implement`, `--review` and `--claude-design` continue after a pass; `--verify` only verifies. |
| `/designer:review <reference> <implementation>` | Measures an implementation against a reference (image, HTML, URL, `story:<id>` or `claude-design:<url>#<Component>`), then a vision model judges the measured differences. One source gives a single-screen review. |

## Agents

| Agent | Role |
|---|---|
| `designer:ui` | Plans and builds: reuse, variant, recipe, registry item, or a new library component, with stories. |
| `designer:verify` | Runs the rule check on Sonnet after every build and fix, decides the findings that need judgement, and returns PASS or FAIL. |
| `designer:review` | Captures, measures and judges; the measured severity is the verdict. |

## How it measures

- **One rule table.** `bun scripts/rules.ts --print` prints every rule, its limit and whether a
  verifier may clear it. The agents quote it; nothing restates it.
- **Verification.** `scripts/verify.ts` checks source, stories, design ids, registry
  provenance, rendered styles, computed layout and axe per story, and writes one
  `verify.json` per round. The verifier annotates it; the command accepts only a document for
  the current round.
- **Review.** `scripts/capture.ts` captures both sides under one contract (viewport, DPR,
  colour scheme), `scripts/compare.ts` measures pixels, SSIM, blocks and per-element
  properties, and `scripts/judge-input.ts` builds the vision model's input and merges its
  answers. The judge is resolved live from claudish's catalog, limited to image-capable
  models.
- **shadcn.** `scripts/project.ts add|search|view` runs the pinned shadcn CLI against approved
  registries only and records what each add wrote. The vendored `shadcn` skill
  (`skills/shadcn`, MIT, from shadcn-ui/ui) carries upstream's guidance with the CLI pinned;
  `bun scripts/sync-shadcn-skill.ts --check` proves the copy matches its `SOURCE.json`, and
  `--upstream` reports drift.
- **Claude Design.** `scripts/design-link.ts` builds a native Design System from the library
  and theme, reads page edits back as token, variant and story changes, and refuses a
  publish over edits it has not seen.

## Requirements

- Bun. The SessionStart check names it when it is missing.
- Chromium and the npm packages: `bun scripts/doctor.ts --check` reports them and `--fix`
  installs them into the plugin's data directory.
- On Linux, unprivileged user namespaces, for Chromium's sandbox: reviews of URLs, HTML files
  and Claude Design components never render without it. `doctor.ts --check` reports the host
  under `sandbox`, with the fix (on Ubuntu 23.10 and later,
  `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`; in a container, a non-root
  user).
- On macOS, a process outside any OS sandbox. Chromium cannot start its own sandbox inside
  `sandbox-exec` or an app sandbox, and `doctor.ts --check` reports that under `sandbox`.
  When that outer sandbox is what confines the pages designer renders, as it does in a
  benchmark harness, set `DESIGNER_OUTER_SANDBOX=1`: untrusted and offline captures then
  launch Chromium with its own sandbox off, say so on stderr, and record
  `"sandbox": "outer"` in `capture.json`. Without the variable they never render unsandboxed.
- The `claudish` plugin, for the vision judge. Without a reachable image-capable model the
  review falls back to a local read and says so.

## MCP

`.mcp.json` starts the shadcn MCP server through `scripts/shadcn-mcp.ts`, using the pinned
CLI, when the project has a `components.json`. Elsewhere it serves no tools.

## License

MIT. `skills/shadcn` is vendored from shadcn-ui/ui under its MIT license
(`skills/shadcn/LICENSE.md`).
