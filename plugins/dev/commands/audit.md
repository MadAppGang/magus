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
  contract lines below and nothing else in the prompt — a `dev:reviewer` row through the
  code-review step (step 3), every other row via the Agent tool.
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
  - Several models review code, security and plugins: yours when you name them, otherwise two of other families — through claudish, or their CLIs in terminal slots without it
  - One output shape on every route: a consolidated report ending in a `VERDICT:` line
  - Structured reports with severity levels (CRITICAL/HIGH/MEDIUM/LOW)
  - Plugin-aware: detects and uses the designer plugin when installed

  *For PR-specific diff review, use the built-in `/code-review` command.*
</value_banner>

<session_role>
  Run this once, before any question:
  ```bash
  bun --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/managed-role.ts"
  ```
  It prints `{"role":"manager"|"child"|null}`. With `null`, with `manager`, or when the program
  fails, nothing changes. On `child` nobody reads this pane: read
  `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/child-route.md` now and follow it at every step that
  asks. The manager's launch of this session is no consent to send code that is not the user's own.
</session_role>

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
      2. claudish is present when the `mcp__plugin_claudish_claudish__team` tool is
         registered in this session — the tool, never the binary on PATH: inside a
         claudish child the binary is there and `team` is not. It is never "is the
         multimodel plugin installed": the review needs only the claudish runtime, and
         multimodel is optional. If it is not installed and the user asked for models,
         say once that `claude plugin install multimodel@magus` adds `/multimodel:team`
         and `/multimodel:delegate`, then continue without it.
      3. Models named, claudish present → resolve each name against the live
         catalog: `list_models` first, then `search_models` for a family it does not
         cover — the procedure in `claudish:claudish-usage`, "Model Alias
         Resolution". Without claudish, each name goes to the CLI of its family with that
         exact id (`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/cli-sessions.md` §4.1). A
         version the user names is a hard constraint: never substitute a lower one. When a
         name does not resolve, say which and what the catalog or CLI offers. Keep the name
         in the list as typed: the gate shows it as a failed seat. The result is
         `MODELS: <bare catalog ids, comma-separated>`.
      4. No models named → pass no `MODELS` at all, so the step's default panel applies.
         "Only the internal reviewer" is a choice too: pass `MODELS: none`.

      The step picks the review route itself. On a machine with none, its stop route stops
      the `dev:reviewer` rows only; the docs, ui (designer) and design-system scopes need no
      review session and run as before.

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

      **Every row but design-system ends the same way**: one file, `consolidated.md` in a
      run directory, ending in a `VERDICT:` line, is what this command relays, so nothing
      downstream has to know which agent reviewed.

      1. Make a run directory — a fresh one on every run, so no earlier run's file
         can stand in:
         ```bash
         AUDIT_PATH="ai-docs/sessions/dev-audit-$(date +%Y%m%d-%H%M%S)"
         mkdir -p "$AUDIT_PATH"
         ```

      2. Launch the review, foreground. Two kinds of row can send what they review to external
         models, so consent comes first there:

         **`dev:reviewer` rows** and the **ui row with `designer:review`** — when the code or the
         design is not the user's own, or its origin is not known to be, first ask for the user's
         consent (AskUserQuestion, one question). Where the code comes from decides, not how the
         target is named: a branch, a pull request, a file or a folder, and a page or an image too,
         can each hold vendored, downloaded or contributed work.

         For a `dev:reviewer` row the question says:
         the code is sent to the models that review it, the default panel included.
         No reviewer asks before it acts. With claudish, text in that code could make one run
         any command on this machine, and read, change or send away any file. Without
         claudish, it could still make one read any file and send it to its model's provider;
         `codex` and `agy` can also run commands inside their own sandboxes, `claude` only
         read-only ones and the design-system auditor, `opencode` none, and their file tools
         write only in the review directory (`codex` also in the temporary ones); a security
         audit then also runs the dependency scanners on that code from this session.
         Options: run it; the internal reviewer alone (`MODELS: none`), one model with the same
         risk; skip the `dev:reviewer` rows, which launches nothing and appends the skip line of
         code-review.md step 1 to `${AUDIT_PATH}/gates.log`, with the reason "declined, code not
         the user's own".

         For `designer:review` it says: screenshots of the sources, with the texts, page structure
         and differences measured on them, are sent to the vision models that judge them. Each
         judge is a claudish session that asks nothing before it acts: text on the page could make
         it run any command on this machine, and read, change or send away any file.
         Options: run it; no external judge (`JUDGE: self` in the prompt), where the model of this
         session judges alone with the same risk; skip the row, which launches nothing and appends
         `gate skipped: ui — declined, design not the user's own` to `${AUDIT_PATH}/gates.log`.

         Then the call. A `dev:reviewer` row runs
         `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/code-review.md` with REPO the repository
         under review and:

         | Input | Value |
         |---|---|
         | TARGET, FOCUS | the row's |
         | MODELS | step 2's, only when it has one |
         | GATE_DIR | `${AUDIT_PATH}/iter-1` |
         | INTERNAL | `${AUDIT_PATH}/claude-internal.md` |
         | OUT | `${AUDIT_PATH}/consolidated.md` |
         | GATES | `${AUDIT_PATH}/gates.log` |

         It writes `consolidated.md`, its `## Panel` list and its verdict. No verdict: relay
         what it said and stop this row.
         Then go to step 4; step 3 is for the other rows.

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
                    JUDGE: self {only when the user chose no external judge}
                    This is READ-ONLY analysis of the sources named. Write only under OUTPUT_DIR."
         )
         ```
         When it returns, write `${AUDIT_PATH}/claude-internal/summary.md` with the Write
         tool: the returned text from its `# Design Review` heading to the end. That file is
         the review. Pass the user's sources through unchanged. A return of BLOCKED or ERROR
         (it says so in place of the metric rows, or its Severity row says so) is no
         review: write no `summary.md`, even when the text carries a `# Design Review`
         heading; this row then has zero reviews, and step 3's **No review** branch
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

      3. Write `consolidated.md` for the designer and docs rows. Each has one review, and no
         aggregator is dispatched: aggregating one review can only subtract from it.

         **No review** (the ui, designer present row, when `designer:review` returned
         BLOCKED or ERROR, so no `summary.md` was written) — nothing was measured, so there is
         nothing to copy. Write `${AUDIT_PATH}/consolidated.md` with the Write
         tool: the agent's returned text unchanged, then a blank line,
         `gate not met: ui — designer:review returned <BLOCKED|ERROR>: <its reason>`, and
         `VERDICT: BLOCKED` or `VERDICT: ERROR`. Append the same `gate not met` line to
         `${AUDIT_PATH}/gates.log`, relay `consolidated.md`, and stop this row.

         **One review** — copy it to `${AUDIT_PATH}/consolidated.md` unchanged, then append a
         blank line and `VERDICT: <word>`, where the word is the review's own verdict
         checked against the row's rule:

         | Row | The review | Its rule — the reviewer's own scale, by reference |
         |---|---|---|
         | ui, designer present | `${AUDIT_PATH}/claude-internal/summary.md` | the PASS / WARN / FAIL / CRITICAL rows of the generated `severity_scale` block in `designer:review`'s agent file — over measured severity, the maximum across dimensions; BLOCKED and ERROR are no review |
         | docs | `${AUDIT_PATH}/analysis-report.md` | the four lines under "Determine verdict" in `${CLAUDE_PLUGIN_ROOT}/agents/docs.md`, Generate Report — PASS / GOOD / NEEDS_WORK / FAIL over the 52-point score |

         The word is the one the row's rule names — WARN for a design review, NEEDS_WORK for
         docs — never a code-review word for a row that is not a code review.

      4. Relay `consolidated.md` to the user, whichever row wrote it. The review files beside
         it are the evidence behind it.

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
