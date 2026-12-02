---
name: review
description: Measures a built screen against its reference — image, HTML, URL, Storybook story or Claude Design component — then has a vision model judge the differences. Give one source for a single-screen usability and accessibility review.
argument-hint: "<reference> <implementation> [--viewport WxH] [--dpr N] [--masks masks.json] [--panel m1,m2] [--expect expect.json] [--codia] | <implementation> [--scope usability|accessibility|comprehensive]"
allowed-tools: Agent, AskUserQuestion, Bash, Read, Write, Artifact
---

<user_request>
  $ARGUMENTS
</user_request>

<overview>
  You resolve the inputs only this session can resolve, then hand the review to the
  designer:review agent and return its report. Every script runs as
  `CLAUDE_PLUGIN_DATA="${CLAUDE_PLUGIN_DATA}" bun "${CLAUDE_PLUGIN_ROOT}/scripts/<script>.ts" …`.
</overview>

<workflow>
  <phase number="1" name="Arguments">
    <steps>
      <step>Two sources: the first is the reference, the second the implementation. One source:
        a single-screen review of it. No source: ask for one.</step>
      <step>Make `RUN_DIR="${SESSION_PATH:-$PWD/.designer/runs}/designer-review-$(date -u +%Y%m%dT%H%M%SZ)-$(openssl rand -hex 2)"`,
        absolute; when `$PWD/.designer/` did not exist before, write `$PWD/.designer/.gitignore`
        containing `*`. OUTPUT_DIR is `RUN_DIR/review`.</step>
      <step>`doctor.ts --check`. Exit 2: ask once whether to install the missing items, then
        `doctor.ts --fix`. Declined or still missing: stop and name them.</step>
    </steps>
  </phase>

  <phase number="2" name="Resolve each source">
    <steps>
      <step>`story:<id>`: `storybook.ts ensure --run "$RUN_DIR" --project "$PWD" --mode dev` → `url`. The
        source becomes `<url>/iframe.html?id=<id>&viewMode=story`, trust `trusted-local`.
        Remember to release the lease after the agent returns.</step>
      <step>`claude-design:<url>[#<Component>]`: `SIDE` is `reference` for the first source and
        `impl` for the second, so two Design Systems never share a tree or an artboard. Read
        the Design System with the Artifact tool (`{action: "read", url, path}` for
        `project/design-system.json`, then each file under the named component,
        `project/tokens.json`, `project/components/bundle.js`, `project/components/bundle.css`
        and each `libraries[].file`). Before writing any of them, run
        `design-link.ts paths --read-dir "$RUN_DIR/read-$SIDE" -- <each path>`, every path after
        the `--` and each one quoted as a single argument, and write each file, with the Write
        tool, only to the `dest` it prints for that path. Any nonzero exit: stop, and name each
        `refused` path with its reason; write nothing for this source. Then
        `design-link.ts artboard "$RUN_DIR/read-$SIDE" <Component> --out "$RUN_DIR/artboard-$SIDE-<Component>.html" --url <url>`;
        the source is that HTML file, trust `offline`. Without `#<Component>`, list the
        components in `design-system.json` and ask which one.</step>
      <step>A Figma link: say "Figma frames cannot be captured; export the frame as PNG or HTML
        and pass the file" and stop.</step>
      <step>Anything else (an image, an HTML file, a URL) passes through as given, trust
        `untrusted`.</step>
    </steps>
  </phase>

  <phase number="3" name="Review">
    <steps>
      <step>Dispatch designer:review in the foreground (`run_in_background: false`) with one
        line each:
        ```
        REFERENCE_SOURCE: <resolved reference, if any>
        REFERENCE_TRUST: <its trust>
        IMPL_SOURCE: <resolved implementation>
        IMPL_TRUST: <its trust>
        VIEWPORT: <--viewport, if given>
        DPR: <--dpr, if given>
        MASKS_FILE: <--masks, if given>
        EXPECT_FILE: <--expect, if given; else .claude/designer-expect.json when it exists and a source is a story>
        PANEL_MODELS: <--panel, if given>
        CODIA: <yes when --codia was given; omit otherwise>
        REVIEW_SCOPE: <--scope, single mode only>
        OUTPUT_DIR: <RUN_DIR/review>
        ```
      </step>
      <step>`storybook.ts release --run "$RUN_DIR"` when a story was resolved.</step>
      <step>Write `RUN_DIR/review/summary.md` with the Write tool: the agent's report from its
        `# Design Review` heading to the end. The agent cannot write it, because Claude Code
        refuses a report file written by a subagent. A BLOCKED or ERROR return measured
        nothing: write no `summary.md`, and return its reason as the result.</step>
      <step>Return the agent's report as it came, with the path of `summary.md`. The measured
        severity is the verdict; the judge's verdict sits beside it.</step>
      <step>When a person must approve the change across several screens, read
        `${CLAUDE_PLUGIN_ROOT}/skills/proof-of-work/SKILL.md` and follow it: it builds one page
        pairing the frozen reference with the running app for every screen.</step>
    </steps>
  </phase>
</workflow>
