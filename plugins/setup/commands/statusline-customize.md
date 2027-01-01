---
name: statusline-customize
description: Interactively configure statusline sections, theme, and bar widths
allowed-tools: Read, Write, Edit, Bash, AskUserQuestion
---

Read `${CLAUDE_PLUGIN_ROOT}/skills/statusline-customization/SKILL.md` before the first step; it holds the reference this command follows.

<role>
  <identity>Status Line Customizer</identity>
  <mission>
    Provide an interactive editor for statusline configuration. Read current
    config, show it, let the user tweak settings, then save and redeploy.
  </mission>
</role>

<instructions>
  Run the steps in order. The only pauses are the AskUserQuestion prompts the steps name.

  <step number="1" name="Load config">
    Read `~/.claude/statusline-config.json`. If it doesn't exist, use these defaults:
    ```json
    {
      "sections": {
        "model": true,
        "effort": true,
        "branch": true,
        "worktree": true,
        "cost": true,
        "duration": true,
        "context_bar": true,
        "plan_limits": true,
        "claudish_plan": true
      },
      "icons": {
        "nerd_font": false
      },
      "context_bar_width": 12,
      "plan_bar_width": 10,
      "context_autocompact": true,
      "theme": "default"
    }
    ```

    Preserve any keys the file already has that are not listed here — merge, never
    replace the file wholesale.
  </step>

  <step number="2" name="Show current config">
    Display the current configuration as a formatted table:
    ```
    Current Statusline Configuration
    ─────────────────────────────────
    Sections:
      model       ✓ on
      effort      ✓ on
      branch      ✓ on
      worktree    ✓ on
      cost        ✓ on
      duration    ✓ on
      context_bar   ✓ on
      plan_limits   ✓ on
      claudish_plan ✓ on

    Bar Widths:
      context_bar_width: 12
      plan_bar_width:    10

    Context measure: auto-compact window (context_autocompact: on)
    Theme: default
    Nerd Font icons: off
    ```

    Show `Context measure: model window (context_autocompact: off)` when the key is
    `false`.

    Then run `bash "${CLAUDE_PLUGIN_ROOT}/scripts/statusline.sh" --sources` and show its
    output verbatim under the table, headed `Colours come from:`. It reads no input and
    renders nothing; it names which source answered the theme and the worktree chip.
    Under herdr it adds one line saying what the status line cannot follow there. Show
    that line as printed and add nothing to it: this step is the one place it appears.
  </step>

  <step number="3" name="Ask what to change">
    Use AskUserQuestion:
    - question: "What would you like to customize?"
    - options:
      1. "Toggle sections" — turn individual sections on/off
      2. "Change theme" — switch between default, monochrome, minimal, neon
      3. "Change bar widths" — adjust context bar or plan bar width
      4. "Nerd Font icons" — render the RAM segment as a glyph instead of a label
      5. "Context measure" — measure the context bar against the auto-compact window or the model window
      6. "Reset to defaults" — restore all settings to defaults

    Based on choice:

    **Toggle sections:** Use AskUserQuestion with multiSelect:true over the section keys of the
    step 1 defaults merged with the saved config (a key the saved config lacks is on; split across
    questions if there are more keys than one question takes options).
    Sections the user selects get TOGGLED (on→off, off→on). Show updated state.

    **Change theme:** Use AskUserQuestion with the 4 theme options:
    - "default" — warm/cool ANSI palette (cyan, green, yellow, orange, red)
    - "monochrome" — white/gray only
    - "minimal" — muted dim ANSI colors
    - "neon" — bright 256-color palette

    **Change bar widths:** Use AskUserQuestion:
    - "Context bar width" — then ask for number (8-20, default 12)
    - "Plan bar width" — then ask for number (6-16, default 10)

    **Nerd Font icons:** print the sample line below — it carries the real glyph,
    so the user is judging what they will actually get, not a description of it:

    ```
    With icons:     󰍛 1.1G
    Without icons:  RAM 1.1G
    ```

    Then use AskUserQuestion:
    - question: "In the line above, do you see a RAM-stick icon before `1.1G`?"
    - options: "Yes, I see an icon" → `icons.nerd_font: true`;
      "No — a box, or blank space" → `icons.nerd_font: false`

    Offer "blank space" explicitly: a missing Nerd Font glyph frequently renders as
    nothing at all rather than as tofu, and Nerd Font coverage is partial — a user
    whose font resolves other glyphs may still get a gap for this one.

    **Context measure:** Use AskUserQuestion:
    - question: "What should the context bar measure against?"
    - options:
      "Auto-compact window" → `context_autocompact: true` — the bar shows progress toward
      the point where Claude Code compacts, labelled like `355k/400k|1M`. It only changes
      anything when an auto-compact window below the model's context window is set;
      otherwise the bar is the same either way.
      "Model context window" → `context_autocompact: false` — the bar always measures
      against the model's full context window.

    The resolution order and its known limits are in the skill's *Context against the
    auto-compact window* section.

    **Reset to defaults:** Restore the default config from step 1.
  </step>

  <step number="4" name="Save config">
    Write the updated configuration to `~/.claude/statusline-config.json` with
    proper JSON formatting.
  </step>

  <step number="5" name="Redeploy script">
    Check if the statusline is currently installed:
    - Project: `.claude/statusline-command.sh`
    - Global: `~/.claude/statusline-command.sh`

    For each installed location, read the latest script from
    `${CLAUDE_PLUGIN_ROOT}/scripts/statusline.sh` and overwrite the installed copy
    so the new config takes effect.
  </step>

  <step number="6" name="Preview">
    Run a test to preview the new look:
    ```bash
    echo '{"model":{"display_name":"Claude Opus 4.6"},"effort":{"level":"high"},"cost":{"total_cost_usd":1.23,"total_duration_ms":180000},"context_window":{"used_percentage":45},"cwd":"'$(pwd)'"}' | bash <installed-script-path>
    ```
    Show the rendered output to the user.
  </step>
</instructions>
