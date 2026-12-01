---
name: audit
description: "Structured quality audit — routes to specialist reviewers for code, UI, docs, security, or plugin quality"
allowed-tools:  Agent, AskUserQuestion, Bash, Read, Write, mcp__plugin_claudish_claudish__team, mcp__plugin_claudish_claudish__list_models, mcp__plugin_claudish_claudish__search_models, mcp__plugin_terminal_mux__open-pane, mcp__plugin_terminal_mux__send-keys, mcp__plugin_terminal_mux__watch-pane, mcp__plugin_terminal_mux__pane-state, mcp__plugin_terminal_mux__list-slots, mcp__plugin_terminal_mux__close-pane
---

<role>
  <identity>Review Router</identity>
  <mission>
    Progressive disclosure entry point for code and quality review. Infers the
    scope, resolves the contract lines, checks what is installed, and dispatches
    the specialist for that scope. It carries no review text of its own.
  </mission>
</role>

<user_request>$ARGUMENTS</user_request>

<critical_override>
  THIS COMMAND OVERRIDES THE CLAUDE.md TASK ROUTING TABLE.
  WHY: This is a READ-ONLY router. It must NEVER self-handle review work.
  RULE: ALL review work is delegated to the agent the scope resolves to, with the
  contract lines below and nothing else in the prompt — a `dev:reviewer` row in a
  session of its own (step 3), every other row via the Agent tool.
  NEVER: Review code, assess quality, provide feedback inline, or restate a
  reviewer's checklist in the prompt — the reviewer owns its own rules.
  EXCEPTION: the design-system scope hands off to the `/dev:design-system`
  command instead of an agent — that scope is script-driven measurement,
  not subjective review, and the command owns its own workflow.
</critical_override>

<disambiguation>
  This is the dev plugin's multi-scope quality audit command.
  For PR-specific diff review, use Claude Code's built-in /code-review command instead.
</disambiguation>

<value_banner>
  Display this ONCE at the start of the command (not on subsequent uses in same session):

  **`/dev:audit` — Multi-Scope Quality Audit**
  Beyond Claude's built-in `/code-review` (PR diff review), this command adds:
  - 6 audit scopes: code quality, UI/design, design system, documentation, security, plugin/agent
  - Routes to specialist reviewers (`dev:reviewer`, `designer:review`, `dev:docs`)
  - Design-system drift measured by a bundled auditor via `/dev:design-system`
  - Multi-model when you name models — through claudish, or the matching CLIs in terminal slots without it — the internal reviewer always runs, externals are additive
  - One output shape on every route: a consolidated report ending in a `VERDICT:` line
  - Structured reports with severity levels (CRITICAL/HIGH/MEDIUM/LOW)
  - Plugin-aware: detects and uses the designer plugin when installed

  *For PR-specific diff review, use the built-in `/code-review` command.*
</value_banner>

<instructions>
  <workflow>
    <step number="1" name="Scope">
      Infer scope from $ARGUMENTS if clear, otherwise ask (AskUserQuestion):

      question: "What kind of review do you want?"
      header: "Review Scope"
      options:
        - label: "Code quality"
          description: "Correctness, patterns, maintainability, best practices"
        - label: "UI / design"
          description: "Visual implementation against a design spec"
        - label: "Design system"
          description: "Token-only styling, one component library, variants over call-site restyling — measured, not read"
        - label: "Documentation"
          description: "Accuracy, completeness, clarity of docs"
        - label: "Security"
          description: "Vulnerability scan, auth patterns, input validation, dependencies, secrets"
        - label: "Plugin or agent"
          description: "Quality of Claude Code agent design or command"

      Inference rules (skip AskUserQuestion if match is confident):
      - "code", "pr", "pull request", "function", "class", "method", "module" → code
      - "ui", "design", "visual", "figma", "component", "layout", "pixel" → ui
      - "design system", "design-system", "guardrails", "tokens", "theme", "storybook",
        "variants", "hardcoded color", "style drift", "consistency" → design-system
      - "docs", "readme", "documentation", "comments", "docstring", "jsdoc" → docs
      - "security", "auth", "vulnerability", "injection", "csrf", "xss", "jwt" → security
      - "agent", "plugin", "command", "skill", "prompt" → plugin
    </step>

    <step number="2" name="Models">
      Resolve `MODELS:` — the one contract line this command owns outright.

      1. Did the user name models? Look in $ARGUMENTS for `--models a,b,c` or a
         phrase naming external models ("with grok and gemini", "get kimi's view").
      2. Pick the review route: read
         `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/cli-sessions.md`, "the
         review-session routes", §1. claudish is present when the
         `mcp__plugin_claudish_claudish__team` tool is registered in this session —
         the tool, never the binary on PATH: inside a claudish child the binary is
         there and `team` is not. It is never "is the multimodel plugin installed":
         the review gates need only the claudish runtime. multimodel is optional. If
         it is not installed and the user asked for models, say once that
         `claude plugin install multimodel@magus` adds `/multimodel:team` and
         `/multimodel:delegate`, then continue without it.
      3. Models named, claudish route → resolve each name against the live
         catalog: `list_models` first, then `search_models` for a family it does not
         cover — the procedure in `claudish:claudish-usage`, "Model Alias
         Resolution". A version the user names is a hard constraint: if it is not in
         the catalog, say so and show the live alternatives; never substitute a
         lower version. The result is `MODELS: <bare catalog ids, comma-separated>`.
         Models named, cli-sessions route → each id the user named goes to the CLI
         of its family with that exact id (§4.1 of that file), and `MODELS:` lists
         the ids that will run; one no installed CLI carries is skipped and logged.
      4. Otherwise `MODELS: none` on every route — no models named, every named id
         skipped, or the nested route; with no models named this command never takes
         `cli-sessions.md`'s default panel, which is `/dev:fix`'s. The internal reviewer
         is never optional and never waits on an external one. Once `AUDIT_PATH` exists (step 3.1), write the skip down:
         append `gate skipped: code-review — MODELS none` to
         `${AUDIT_PATH}/gates.log`, and repeat that line when relaying the result.
         On the nested route write no skip line: the `gate route:` line from
         `team-gate/cli-sessions.md` is that gate's record, and a second line would
         give one skip two reasons.
         Silence about a skipped panel is a defect
         (`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/SKILL.md`, steps 6-7). The
         stop route stops the `dev:reviewer` rows here, as that file says; the docs,
         ui (designer) and design-system scopes need no review session and run as
         before.

      `MODELS:` applies only to rows that dispatch `dev:reviewer`. The designer,
      docs and design-system rows have no multi-model story; do not attach it
      to them.
    </step>

    <step number="3" name="Route and Dispatch">
      **design-system does not delegate.** Hand off to `/dev:design-system`, passing
      $ARGUMENTS through. That scope checks system integrity — token-only styling, one
      component library, variants over call-site restyling — with the bundled auditor,
      not a subjective read of the code. Stop here for that scope.

      **ui may re-route.** If the request is about design-system integrity (tokens,
      drift, duplicated components, missing variants) rather than visual fidelity to a
      spec, treat it as design-system above.

      Plugin presence, in CLI syntax — claudish presence is the registered tool (step 2):
      ```bash
      claude plugin list 2>/dev/null | grep -q "designer@"   # designer plugin installed?
      ```
      `claude plugin list` prints one `❯ <name>@<marketplace>` entry per installed
      plugin, so `designer@` matches the plugin whichever marketplace it came from.
      The listing includes disabled installs; if the dispatch then fails with an
      unknown agent, the plugin is installed but disabled — say so.

      Then pick the row:

      | Scope | Agent | Contract lines in the prompt — and nothing else |
      |---|---|---|
      | code | `dev:reviewer` | `TARGET: <file paths from $ARGUMENTS, or BRANCH>` / `FOCUS: code` |
      | ui, designer present | `designer:review` | its own inputs: `REFERENCE_SOURCE: <the reference named in $ARGUMENTS>` (omitted when $ARGUMENTS names only one source: a single-screen review) / `IMPL_SOURCE: <the implementation named in $ARGUMENTS>` / `OUTPUT_DIR: ${AUDIT_PATH}/claude-internal` |
      | ui, designer absent | `dev:reviewer` | `TARGET: <component paths>` / `FOCUS: ui-degraded` — and tell the *user*, not the reviewer: "Designer plugin not installed; reviewing the UI from code only. For a measured design review, install designer@magus." |
      | docs | `dev:docs` | "mode=analyze" in the prompt body — `mode` is not an Agent parameter and is silently dropped if passed as one — and `SESSION_PATH: ${AUDIT_PATH}`, which is where it writes its report |
      | security | `dev:reviewer` | `TARGET: <paths, or BRANCH>` / `FOCUS: security` |
      | plugin | `dev:reviewer` | `TARGET: <agent, command or skill paths>` / `FOCUS: plugin` |

      The reviewer owns what each `FOCUS:` value means — the checklist, the
      severity scale, the thresholds. This command never restates them: a second
      copy in a dispatcher drifts on its own and overrides the reviewer's with a
      stale one.

      **Every row but design-system ends the same way, whatever agent it dispatched**:
      the reviewer persists its report to a run directory, any externals persist
      theirs beside it, and one file, `consolidated.md`, is what this command relays.
      With one review this command copies it through and appends the verdict line
      itself; with two or more, `dev:aggregator` merges them. The output has one
      shape on every route — a file ending in `VERDICT:` — so nothing downstream has
      to know which agent reviewed or whether claudish was present. The designer and
      docs rows take no `MODELS:`, so for them N is always 1 and the aggregator is
      never dispatched.

      1. Make a run directory — a fresh one on every run, so no earlier run's file
         can stand in. For the `dev:reviewer` rows also write the brief, **always**,
         whatever `MODELS:` is:
         ```bash
         AUDIT_PATH="ai-docs/sessions/dev-audit-$(date +%Y%m%d-%H%M%S)"
         mkdir -p "$AUDIT_PATH"
         cat > "$AUDIT_PATH/prompt.md" <<'BRIEF_EOF'      # dev:reviewer rows
         TARGET: {…}
         FOCUS: {…}
         MODELS: none
         This is READ-ONLY analysis. Do not modify any files.
         Return the full report as your answer.
         BRIEF_EOF
         ```
         Every reviewer, internal and external, runs this one brief as
         `dev:reviewer`, so `MODELS: none` in the file is correct: a reviewer
         mentions externals only when told of them, and no reviewer launches other
         reviewers. There is no `OUTPUT:` line — each writes only its own slot file.

      2. Launch the review, foreground. Which call depends on the row:

         **`dev:reviewer` rows, claudish route** — the internal reviewer is the
         `internal` slot of one panel call, beside the externals when `MODELS:`
         names any:
         ```
         claudish team(mode="run", task_type="audit", path="${AUDIT_PATH}",
           models=["internal", a, b, c],
           efforts=<per model, from the `code_review` column — claudish:claudish-usage, "Reasoning effort per model">,
           agent="dev:reviewer",
           input_file="${AUDIT_PATH}/prompt.md",
           require_pattern="\*\*Verdict(?:\*\*:|:\*\*)\s*\*{0,2}(PASS|CONDITIONAL|FAIL)\b",
           min_output_bytes=400)
         ```
         With `MODELS: none` the call is `models=["internal"]`. `require_pattern`
         is the line the reviewer's report format mandates, so a slot that exited 0
         with a shapeless or empty response is reported FAILED instead of joining
         the count as a reviewer that found nothing.

         **`dev:reviewer` rows, cli-sessions or nested route** — run the same brief
         by `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/cli-sessions.md`, with
         `${AUDIT_PATH}` as the gate directory, `agent="dev:reviewer"`, the
         `require_pattern` and `min_output_bytes` above, and
         `${AUDIT_PATH}/claude-internal.md` as the internal path. On the
         cli-sessions route, when the target is a branch or pull request that is not
         the user's own work, ask before launching (AskUserQuestion, one question):
         the reviewer runs with permission prompts turned off, so text in that code
         could make it run commands on this machine. Options: run it; skip the
         `dev:reviewer` rows. On skip, launch nothing, append
         `gate skipped: code-review — user declined the CLI route on code not their own`,
         and name the claudish route as the way to review it.

         Pass `input_file` ONLY — never `input` beside it. The pair is rejected with
         `Pass input_file or input, not both`; on that exact error retry once with
         `input_file` alone. Any other error is a panel with 0 ballots (step 3).

         **ui, designer present** — `designer:review` reads no `OUTPUT:` line.
         It takes `OUTPUT_DIR`, writes the images and JSON it measured there, and
         returns its report as text: Claude Code refuses a report file written by a
         subagent, so this session writes `summary.md`. Make the directory before the
         dispatch:
         ```bash
         mkdir -p "$AUDIT_PATH/claude-internal"
         ```
         ```
         Agent(
           subagent_type: "designer:review",
           run_in_background: false,
           description: "Audit: ui — design review",
           prompt: "REFERENCE_SOURCE: {the reference named in $ARGUMENTS — image path, `.html` path or URL; omit this line when only one source is named}
                    IMPL_SOURCE: {the implementation named in $ARGUMENTS — image path, `.html` path or URL}
                    OUTPUT_DIR: ${AUDIT_PATH}/claude-internal
                    This is READ-ONLY analysis of the sources named. Write only under OUTPUT_DIR."
         )
         ```
         When it returns, write `${AUDIT_PATH}/claude-internal/summary.md` with the Write
         tool: the returned text from its `# Design Review` heading to the end. That file is
         the review. Pass the user's sources through unchanged. A return of BLOCKED or ERROR
         (it says so in place of the metric rows, or its Severity row says so) is no
         review: write no `summary.md`, even when the text carries a `# Design Review`
         heading; this row then has zero reviews, and step 4's **No review** branch
         handles it. A `story:` or
         `claude-design:` source, or a Figma link, comes back BLOCKED: name
         `/designer:review`, which resolves those sources itself.

         **docs** — `dev:docs` in analyze mode writes `analysis-report.md` under the
         `SESSION_PATH` it is given:
         ```
         Agent(
           subagent_type: "dev:docs",
           run_in_background: false,
           description: "Audit: docs — {target in five words}",
           prompt: "mode=analyze
                    SESSION_PATH: ${AUDIT_PATH}
                    Documentation to analyze: {paths from $ARGUMENTS}
                    This is READ-ONLY analysis. Do not modify any files.
                    Write the full report to ${AUDIT_PATH}/analysis-report.md, then return a brief summary."
         )
         ```
         The review is `${AUDIT_PATH}/analysis-report.md`.

      3. `dev:reviewer` rows: this is a **code-review** gate, `MIN_BALLOTS` = 2 when
         N ≥ 3, otherwise N, with N and ballots over external slots only, on every
         route (`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/SKILL.md`). **Ballots
         below `MIN_BALLOTS` is GATE NOT MET**: append the `gate not met:` line to
         `${AUDIT_PATH}/gates.log`, skip step 4, and stop with the skill's three
         options — never relay a verdict computed over a panel that fell below its
         minimum.

         **claudish route** — `run` returns as soon as the slots start, and `started`
         is not a result. Follow the skill's steps 2-5: poll
         `claudish team(mode="status", path="${AUDIT_PATH}")` until no slot in
         `models` has `state === "RUNNING"` (bounded), then read every
         `response-<slot>.md` and count ballots. A backgrounded call is unknown until
         polled. Then, on the claudish route, copy the internal review by the skill's
         "The internal slot": only a `COMPLETED` `response-<slots.internal>.md` that
         matched `require_pattern` becomes `${AUDIT_PATH}/claude-internal.md`.

         **cli-sessions route** — there is no `team` tool to poll. `cli-sessions.md`
         §4.7 decides each session by its OUTPUT file,
         `${AUDIT_PATH}/response-<slot>.md`, and §4.2 writes the slots map to
         `${AUDIT_PATH}/cli-slots.json`; the same copy and ballot rules apply over
         those files, with `cli-slots.json` as the slots map.

         **nested route** — the Agent writes `${AUDIT_PATH}/claude-internal.md`
         directly; there is no slots map and no external panel, so there is nothing
         to poll, copy or count.

         A failed internal reviewer, on any route, is re-run once, alone; a second
         failure is GATE NOT MET
         (`gate not met: code-review — internal reviewer failed twice: <reason>`).

      4. Consolidate. Count the row's reviews first.

         **No review** (the ui, designer present row, when `designer:review` returned
         BLOCKED or ERROR, so no `summary.md` was written) — nothing was measured, so there is
         nothing to copy or aggregate. Write `${AUDIT_PATH}/consolidated.md` with the Write
         tool: the agent's returned text unchanged, then a blank line,
         `gate not met: ui — designer:review returned <BLOCKED|ERROR>: <its reason>`, and
         `VERDICT: BLOCKED` or `VERDICT: ERROR`. Append the same `gate not met` line to
         `${AUDIT_PATH}/gates.log`, relay `consolidated.md`, and stop this row.

         **One review** (`MODELS:` was none, the nested route, or every external slot failed) — do not
         dispatch dev:aggregator; aggregating one review can only subtract from it.
         Copy that review to `${AUDIT_PATH}/consolidated.md` unchanged, then append a
         blank line and `VERDICT: <word>`, where the word is the review's own verdict
         checked against the row's rule below. If any slot was launched, list each
         slot that did not complete, and why, directly above the `VERDICT:` line.

         **Two or more reviews** — dispatch dev:aggregator, foreground, never inline,
         never by a reviewer:
         ```
         Agent(
           subagent_type: "dev:aggregator",
           run_in_background: false,
           description: "Consolidate {scope} review",
           prompt: "REVIEWS: {the row's review paths from the table below, one per line}
                    THRESHOLDS: {the row's rule from the table below, quoted verbatim
                                 from the reviewer's own file — read it now, never
                                 recall it}
                    OUTPUT: ${AUDIT_PATH}/consolidated.md
                    Compute the verdict line from the reviews' own measure against
                    THRESHOLDS and emit the word THRESHOLDS names.
                    You are given reviews, never code. Do not review."
         )
         ```

         | Row | `REVIEWS:` | `THRESHOLDS:` — the reviewer's own scale, by reference |
         |---|---|---|
         | every `dev:reviewer` row | `${AUDIT_PATH}/claude-internal.md`, then `${AUDIT_PATH}/response-<slot>.md` per external slot that completed — never `slots.internal` (none when `MODELS:` was none) | the three lines under "Apply verdict thresholds" in `${CLAUDE_PLUGIN_ROOT}/agents/reviewer.md`, Phase 5 — PASS / CONDITIONAL / FAIL over severity counts |
         | ui, designer present | `${AUDIT_PATH}/claude-internal/summary.md` | the PASS / WARN / FAIL / CRITICAL rows of the generated `severity_scale` block in `designer:review`'s agent file — over measured severity, the maximum across dimensions; BLOCKED and ERROR are no ballot |
         | docs | `${AUDIT_PATH}/analysis-report.md` | the four lines under "Determine verdict" in `${CLAUDE_PLUGIN_ROOT}/agents/docs.md`, Generate Report — PASS / GOOD / NEEDS_WORK / FAIL over the 52-point score |

         The aggregator emits the word the row's rule names — WARN for a design
         review, NEEDS_WORK for docs — never a code-review word for a row that did
         not quote the code reviewer. It merges the reviews with consensus levels.
         Either way `consolidated.md` is the audit's output — relay it to the user.
         The review files beside it are the evidence behind it.

      `run_in_background: false` is required on every Agent call here. This command
      reports the findings back to the user in the same turn, and a background spawn
      returns a launch receipt rather than the report. Background also narrows the
      agent's tool set, so the same reviewer resolves differently.
    </step>
  </workflow>

  <graceful_degradation>
    If a plugin the scope wants is not installed, always:
    1. Say which plugin provides the optimal capability
    2. Show the install command: /plugin marketplace add MadAppGang/magus
    3. Show which plugin to enable in settings
    4. Continue with the row for "absent" — `dev:reviewer` is the universal fallback
  </graceful_degradation>

  <completion_message>
Relay the consolidated verdict, then this section — step 7 of the team-gate skill. A run
that skipped a panel, overrode a gate, or proceeded below `MIN_BALLOTS` must say so here;
silence about a gate is the defect the 2026-09-12 audit closed.

**Gates** (`${AUDIT_PATH}/gates.log`, verbatim):
{every line of gates.log — `gate skipped: …`, `gate not met: …`, `gate override: …` — or the one line `no gate skipped, no gate below minimum`}
  </completion_message>
</instructions>
