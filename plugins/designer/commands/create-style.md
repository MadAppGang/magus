---
name: create-style
description: Sets a project up for designer — shadcn, Storybook 10 with the addons verification needs, the rule-table ESLint config and design ids — or cuts its theme to the designer rules, or reports where it stands
argument-hint: "init | theme [tweakcn-url] | check"
allowed-tools: AskUserQuestion, Bash, Read, Write, Edit
---

<user_request>
  $ARGUMENTS
</user_request>

<overview>
  The project's style is its theme file and its component library; designer keeps no separate
  style guide. This command puts the pieces in place and changes nothing without one
  approval. Every script runs as
  `CLAUDE_PLUGIN_DATA="${CLAUDE_PLUGIN_DATA}" bun "${CLAUDE_PLUGIN_ROOT}/scripts/<script>.ts" …`,
  with `--project "$PWD"` where it takes one. Rule ids and values come from `rules.ts --print`
  only.
</overview>

<action name="init">
  <steps>
    <step>`doctor.ts --check`; exit 2: offer `doctor.ts --fix` once, and stop if declined.</step>
    <step>`project.ts detect`. Exit 0: say the project is already set up, run `check` and the
      "Prove Storybook boots" step below, and stop. Exit 4: say the stack is not supported, with
      the reason, and stop.</step>
    <step>`project.ts init-plan`, then `project.ts init-config` (a dry run: it prints the
      `.claude/designer.json` the layout implies, with `derivedFrom` and `ambiguous`, and writes
      nothing). Ask ONE question listing every entry of `files` (path, create or merge, why),
      every `devDependencies` entry with the package manager command that will install them,
      and the derived `config`. For each `ambiguous` field, list its `candidates` in the same
      question. Options: set up, stop. Nothing is written before a yes.</step>
    <step>shadcn, when `components.json` is missing: take `cli.version` from
      `project.ts registries`, and run `bun x --bun shadcn@<that version> init` in the project
      (or the project's own package runner with the same pinned version). Then merge every
      enabled registry from `project.ts registries` into `components.json`'s `registries`.</step>
    <step>When `.claude/designer.json` is missing: `project.ts init-config --write`, adding the
      flag each answered ambiguity names (`--app-root DIR`, `--screens GLOB`, `--theme FILE`).
      The script derives the file from `components.json` (now present), tsconfig paths, story
      titles and `package.json`, validates it, and never overwrites an existing file. Exit 3
      `ambiguous`: ask the listed field once, then run it again with the flag. Never write
      this file by hand.</step>
    <step>Storybook 10. When `storybook` is not a dependency, or no `<configDir>/main.{ts,js,mjs}`
      exists, run `npx storybook@10 init --yes --no-dev` in the project (or the project's own
      package runner with the same major): it writes a complete `<configDir>/main.ts` — a Vite
      framework and story globs — and example stories. Installing the package alone leaves
      nothing to boot. When it is older than 10, run `npx storybook@10 upgrade --yes`.</step>
    <step>Storybook setup, whether Storybook was just installed or was already there: read
      `${CLAUDE_PLUGIN_ROOT}/data/project-files/storybook-main.json` and merge its `mainTs`
      into the existing `<configDir>/main.{ts,js,mjs}` (create `main.ts` only when none
      exists): the `imports`, the `declarations`, the `addons` (each `{{exempt}}` becomes one
      glob of `.claude/designer.json`'s `exempt`), and the `viteFinal` lines. Keep every entry
      already there; add only what is missing. Install its `devDependencies` that are missing,
      replacing `{{storybook version}}` with the installed Storybook version. Copy each of its
      `files` from `${CLAUDE_PLUGIN_ROOT}/data/project-files/` to its target when the target
      is missing or differs. `project.ts detect` names each item still missing.</step>
    <step>Write `.claude/designer-expect.json` as `{"schema": "designer.expect/1", "entries": []}`
      and `.claude/design-links.json` as
      `{"schema": "designer.links/1", "artifact": null, "components": [], "screens": [], "retired": []}`
      when they are missing.</step>
    <step>`rules.ts --emit eslint --project "$PWD" --out eslint.designer.config.mjs`. Offer to
      install `eslint-plugin-better-tailwindcss` and import the file from the project's ESLint
      config.</step>
    <step>Give every library component a design id: for each component file in the library
      directory, `design-link.ts assign --project "$PWD" --name <Name> --file <path> --story-title <libraryTitle>/<Name>`,
      then `design-link.ts validate --project "$PWD"`.</step>
    <step>`project.ts detect` must now exit 0; if not, report what it says is missing.</step>
    <step>Prove Storybook boots. First note whether `$PWD/.designer/` exists, because the next
      command creates it. Then `storybook.ts ensure --run "$PWD/.designer/runs/init-check" --project "$PWD" --mode dev`,
      then `storybook.ts release --run "$PWD/.designer/runs/init-check"`; when `$PWD/.designer/`
      did not exist before `ensure`, write `$PWD/.designer/.gitignore` containing `*`. Exit 2
      (including a Storybook that lists no stories): report its reason as the init's open item;
      init is not done until a story serves.</step>
    <step>Report the files written and the next steps: `/designer:create-style theme` to cut the
      theme, `/designer:ui <brief>` to design. Say that the shadcn MCP tools load from the next
      Claude Code session in this project.</step>
  </steps>
</action>

<action name="theme">
  <steps>
    <step>`project.ts detect` must exit 0; otherwise say "run /designer:create-style init" and
      stop.</step>
    <step>With a tweakcn URL: make a run directory as /designer:ui does, then
      `project.ts add <url> --run "$RUN_DIR"`. Exit 3 (refused): report the reason and stop.</step>
    <step>`rules.ts --emit theme` prints the theme cut: the text steps and font families the
      rules allow. Show the user which of the theme file's current text steps and families it
      removes, ask once, then merge it into the theme file `.claude/designer.json` names.</step>
    <step>`project.ts hints --phase theme`, and print each hint it returns.</step>
    <step>`verify.ts --static-only --project "$PWD"` and report what the cut leaves to fix.</step>
  </steps>
</action>

<action name="check">
  <steps>
    <step>`project.ts detect`, `project.ts registries`, `design-link.ts validate --project "$PWD"`
      and `storybook.ts status --project "$PWD"`.</step>
    <step>`rules.ts --print`, then `verify.ts --static-only --project "$PWD"`.</step>
    <step>Report: setup state, enabled registries and any unapproved one in
      `components.json`, design-id problems, the Storybook server, and the static findings
      grouped by rule. Change nothing.</step>
  </steps>
</action>

<no_action>
  No action given: ask which of init, theme or check, saying what each does.
</no_action>
