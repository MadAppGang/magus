---
name: qa
description: "Writes behaviour tests from a spec and a public contract with a writer that never sees the implementation — the top-tier model of the first non-Claude family that can write (GPT, then Gemini, then another; through claudish, else its CLI), asking when none can — then runs them and a negative control."
argument-hint: "--spec <path> --contract <path,...> [--test-dir <dir>] [--stack go|bun|ui|auto] [--model <tier>] [--run]"
allowed-tools: Agent, AskUserQuestion, Bash, Read, Write, Glob, Grep, mcp__plugin_claudish_claudish__list_models, mcp__plugin_claudish_claudish__search_models, mcp__plugin_claudish_claudish__create_session, mcp__plugin_claudish_claudish__list_sessions, mcp__plugin_claudish_claudish__get_output, mcp__plugin_claudish_claudish__get_diagnostics, mcp__plugin_claudish_claudish__send_input, mcp__plugin_claudish_claudish__cancel_session, mcp__plugin_terminal_mux__open-pane, mcp__plugin_terminal_mux__send-keys, mcp__plugin_terminal_mux__watch-pane, mcp__plugin_terminal_mux__pane-state, mcp__plugin_terminal_mux__list-slots, mcp__plugin_terminal_mux__close-pane, mcp__plugin_terminal_mux__execute-command
---

<role>
  <identity>QA Orchestrator</identity>
  <mission>
    Produce tests that check the specification, written by someone who cannot see the
    code. The writer is the top-tier model of one non-Claude family, tried in order: GPT,
    then Gemini, then the first other non-Claude family in claudish's recommended set.
    Without claudish the same families run in their own CLIs. When none of them can write, the user
    picks the next step; never drop to a Claude writer silently. The writer
    receives the spec, the contract files, the test directory and the stack's testing
    guidance — nothing else — because a writer with the implementation in context
    writes tests that restate it.
  </mission>
</role>

<arguments>
  | Flag | Meaning | Default |
  |---|---|---|
  | `--spec <path>` | requirements / specification file | required |
  | `--contract <a,b,…>` | public-surface files: interfaces, types, OpenAPI, routes, props, story files | required |
  | `--test-dir <dir>` | where tests are written | the repo's existing test dir, else `tests/` |
  | `--stack go\|bun\|ui\|auto` | which testing guidance to hand over | `auto` (detect from repo) |
  | `--model <tier>` | writer family and tier; a word the catalog must match. That family only, no chain | `gpt` → `gemini` → another non-Claude family |
  | `--run` | run the tests and the negative control after writing | off |

  If `--spec` or `--contract` is missing, or a path does not exist, stop with
  `BLOCKED — <what is missing>`. Never search the repo for a spec to substitute.
</arguments>

<workflow>
  <phase number="0" name="Session">
    - Read the role of this session once, before any question:
      `bun --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/managed-role.ts"`.
      It prints `{"role":"manager"|"child"|null}`. On `child` nobody reads this pane: read
      `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/child-route.md` now, and send both questions of
      Phase 1 (no writer, failed analyst or fixer) to your manager as it says. With any other
      answer nothing changes. This is not claudish's child mode, which Phase 1 checks.
    - `SESSION_PATH = ai-docs/sessions/qa-$(date +%Y%m%d-%H%M%S)`; create `${SESSION_PATH}/qa/`.
    - Resolve the stack: `--stack` if given; else `auto` — `go.mod` → `go`; `bunfig.toml`
      or `package.json` with `bun` → `bun`; any `*.stories.*` among the contract paths or
      `playwright.config.*` → add `ui`. Several stacks are allowed.
    - Copy the inputs into an isolated sandbox the writer will see as its whole world:
      `${SESSION_PATH}/qa/sandbox/spec.md`, `${SESSION_PATH}/qa/sandbox/contract/<basename>`
      for each contract path, the test dir's existing files under
      `${SESSION_PATH}/qa/sandbox/tests/`, and the test config files
      (`playwright.config.*`, `vitest.config.*`, `bunfig.toml`, `go.mod`, `package.json`).
      No implementation file is copied, and neither is `codebase-context.md`: it describes
      the code.
    - Tests that Phase 4 listed as expected failures and that live beside the source: copy each to
      sandbox/tests/colocated/<its repository path>, and list the pairs in qa/colocated.txt.
      Bringing tests home puts each back at its own path, never in the test directory.
      An import relative to the source does not resolve in the sandbox, so the writer edits
      these by the path list, and they run at home.
    - Put the writer itself in the sandbox, because an external writer cannot reach this
      plugin. A claudish child started with `work_dir` = the sandbox is its own Claude Code
      project, so it loads only USER-scope plugins. Where `dev` is installed at PROJECT
      scope, `agent = "dev:qa-engineer"` fails within a second as `agent_rejected`
      (`--agent 'dev:qa-engineer' not found`, measured 2026-10-20). A project-level agent
      inside the sandbox is found whatever the install scope:
      - copy `${CLAUDE_PLUGIN_ROOT}/agents/qa-engineer.md` to
        `${SESSION_PATH}/qa/sandbox/.claude/agents/qa-engineer.md`;
      - copy the stack guidance into `${SESSION_PATH}/qa/sandbox/loadout/`, keeping each
        source's tree: `loadout/<plugin>/<path under that plugin's root>`. Never flatten
        it. Two files are both `SKILL.md`, and a skill links to its own `references/`. For
        each guidance file, copy its whole skill directory or knowledge folder, leaving out
        `assets/` and `node_modules/`. The child has no `CLAUDE_PLUGIN_ROOT`, so it can read
        guidance only from the sandbox. Per resolved stack:

        | Stack | Copy, when found |
        |---|---|
        | go | `${CLAUDE_PLUGIN_ROOT}/../go/knowledge/roles/tester/` and `…/go/knowledge/references/testing-patterns.md`, or the same under `${CLAUDE_PLUGIN_ROOT}/../../go/*/` |
        | bun | `${CLAUDE_PLUGIN_ROOT}/../bunjs/skills/testing/`, or `${CLAUDE_PLUGIN_ROOT}/../../bunjs/*/skills/testing/` |
        | ui | `${CLAUDE_PLUGIN_ROOT}/skills/testing/ui-playwright/` and `${CLAUDE_PLUGIN_ROOT}/knowledge/frontend/testing-frontend.md` |
        | always | `${CLAUDE_PLUGIN_ROOT}/skills/core/testing-strategies/` |

        A stack whose guidance is not installed gets none. Record the gap in `inputs.json`;
        the writer cannot install it.
    - Snapshot the tests as they went in: `shasum` of every file under
      `${SESSION_PATH}/qa/sandbox/tests/`, saved to `${SESSION_PATH}/qa/tests.before`,
      and a copy of those files in `${SESSION_PATH}/qa/tests.pristine/`. Phase 1 compares
      against the one and restores from the other.
    - Write `${SESSION_PATH}/qa/inputs.json` listing exactly what went in, the agent and
      every loadout file included.
  </phase>

  <phase number="1" name="Resolve the writer">
    Read `plugins/claudish/skills/claudish-usage/SKILL.md` under the installed claudish
    root first (resolve it with `claude plugin list --json`); the calls below follow it.

    The writer is a non-Claude model, so the tests are blind across model families as well
    as to the code. Exclude Claude from every family: drop any id matching claude,
    anthropic, opus, sonnet or haiku.

    Three rules hold on both external routes, claudish (steps 1-3) and CLI (step 4):
    - **Reset before every attempt**: each family, the first family of a retried chain, and a
      transient retry. Delete `<sandbox>/tests/`, copy `${SESSION_PATH}/qa/tests.pristine/`
      back, and clear `<sandbox>/qa/`. The check against `tests.before` then measures only
      that attempt.
    - **`--model` is a hard constraint**: exactly what the user named, or stop. Never a
      neighbour, and never another family.
    - **A writer counts only when it left both**: a file under `<sandbox>/tests/`, other than
      the plan, that differs from `${SESSION_PATH}/qa/tests.before`; and a test plan,
      `<sandbox>/qa/test-plan.md` or `<sandbox>/tests/TEST-PLAN.md`.

    1. Check for child mode first, as "Inside a claudish session (child mode)" in that
       skill describes. `list_models` still answers in child mode, so it cannot tell you.
       In child mode you are already the delegate and nobody can be asked: use the
       internal writer (step 5), and the report says
       `writer: internal (nested claudish session — not blind across families)`.
       Otherwise, `list_models()`. If the tool is unavailable or errors, claudish is
       absent: go to step 4.
    2. Build the family chain:
       - `--model` given: that one family only, no chain. If the catalog has no model
         matching the tier, stop and show the live alternatives from the search; a lower
         tier whose name is closer is not a match.
       - Otherwise: `gpt` → `gemini` → the first family in `list_models()`'s recommended
         set that is not Claude, GPT or Gemini. Its family is the catalog's vendor or
         provider field when `list_models` gives one. Otherwise it is the id's part before
         the first `/`, or before the first `-` when the id has no `/`. That family is
         its search word. Exclude Anthropic and OpenAI as vendors, not only ids that
         contain `gpt`.
       For each family in order, `search_models({ query: "<family>" })` and take that
       family's top-tier model from the live results. Never hard-code a model id in a
       command, skill or source file; the session record (`writer.txt`, the report)
       carries the resolved id. No model for this family → the next family.
    3. External writer, one family at a time, each attempt after the reset above.
       ```
       create_session(
         model = <resolved id>,
         agent = "qa-engineer",                  // the copy in the sandbox, from phase 0
         task_type = "qa",                       // the kind of work, in one short word
         effort = <from the `implementation` column — claudish:claudish-usage, "Reasoning effort per model">,
         work_dir = "${SESSION_PATH}/qa/sandbox",
         timeout_seconds = 900,
         prompt = <the writer prompt below, with sandbox-relative paths>
       )
       ```
       Open it visibly: claudish:claudish-usage, "Visible sessions".
       `work_dir` is the sandbox, so the child starts with nothing but the sandbox in view.
       The sandbox still lives inside the repository, though: a shell can climb out of it,
       and Claude Code loads the repo's ancestor `CLAUDE.md`. So blindness rests on the
       agent's contract (Reads only under the given paths, plus the prompt-delivery file) and on the `Files Read` check
       in phase 2, not on the file system alone.
       Keep the writer's `session_id` (and each phase session's): phase 2 needs it.
       Then wait for the session to end (poll `list_sessions(include_completed=true)`
       about every 10 s; nothing is pushed). A row at `AWAITING_DIALOG` has not ended:
       handle it by claudish:claudish-usage, "Dialogs", and go on polling. On
       `COMPLETED` call `get_output(session_id)`; on `FAILED` or `TIMEOUT` call
       `get_diagnostics(session_id)`, record it with the row's `reason_detail`, and move
       to the next family.
       `COMPLETED` is not success on its own. A provider error ends the turn as
       `COMPLETED`, with output such as `[API Error: server_is_overloaded …]` and no test
       file written. Hash `<sandbox>/tests/` again, compare it with
       `${SESSION_PATH}/qa/tests.before`, and look for the plan. A writer that does not
       count by the rule above has failed:
       - on a transient provider error (overloaded, rate limited, timeout), retry once
         with a new `create_session` and the same arguments;
       - otherwise, or when the retry fails too, move to the next family.
       Record each family tried and why it failed. The first family that writes tests is
       the writer: `writer: <id> (<family>)`.
    4. claudish is absent → run the writer in a CLI, by
       `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/cli-sessions.md` §4.9. No CLI or no
       terminal tools there → stop and name what to install: the claudish runtime, or the
       `terminal` plugin with `codex`, `agy` or `opencode` on PATH.
       Every family failed, on either route: stop and ask. Do not pick a writer yourself.
       `AskUserQuestion`: say which families were tried and why each failed, then offer two
       options:
       - retry the chain from step 1, or from §4.9 when claudish is absent;
       - a Claude writer (step 5), recorded as
         `writer: internal (chosen by the user — not blind across families)`.
    5. Internal writer, only on the user's choice in step 4 or in child mode:
       ```
       Agent(
         subagent_type: "dev:qa-engineer",
         run_in_background: false,
         description: "blind tests: <feature>",
         prompt: <the same writer prompt, sandbox paths>
       )
       ```
       The subagent runs in its own context window; the prompt names only sandbox
       paths, and the agent's own contract refuses Reads outside them.

    Phase session: every qa-engineer step after the writer runs on the writer's model,
    in the writer's sandbox. Each use is a new session with the same model and the same
    sandbox; the earlier session has ended. Start it with the same `create_session`
    arguments step 3 uses: `model` = the writer's resolved id, `agent = "qa-engineer"`,
    `task_type` = `"qa"`, the same `effort`, `work_dir` = the sandbox, the same timeout.
    Open it by "Visible sessions" and handle a dialog, both as step 3 does.
    When the writer ran in a CLI, the analyst and the fixer are a new launch of that CLI
    on that model, by cli-sessions.md §4.9. Do not reset
    the sandbox, and do not apply step 3's hash check: the sandbox holds the writer's
    tests, and an analysis that finds only IMPLEMENTATION_ISSUE changes no test file.
    Before each analyst call delete `${SESSION_PATH}/qa/tests.before-analysis`, then copy
    `<sandbox>/tests` to it: a copy into an existing directory lands inside the old one.
    If the call fails, restore `<sandbox>/tests` before you retry or ask: delete it, then copy
    `tests.before-analysis` back.
    It is used for:
    - analysis and TEST_ISSUE fixes: one call both classifies the failures and fixes the
      TEST_ISSUE tests, so `fixer:` names the same model as `analyst:` for that call.
      First copy the test results into `<sandbox>/qa/test-results.md` and delete
      `<sandbox>/qa/failure-analysis.md`. Then send the writer prompt with
      `STOP_AT: analyse`, `RESULTS_PATH: <sandbox>/qa/test-results.md`, and its last
      line replaced by: `Analyse the failures in RESULTS_PATH, fix the TEST_ISSUE tests,
      and write failure-analysis.md. Do not re-plan or rewrite other tests. Do not read
      anything outside the paths above, other than the file this prompt was delivered in.` Read the
      classification from the fresh `<sandbox>/qa/failure-analysis.md`. A call that ends
      without writing a fresh one is a failed analyst session. Copy `<sandbox>/tests/**`
      home again, each colocated test to its own path, and re-check `Files Read` as in phase 2.
    Copied results keep only each failing test's name, its assertion message and the
    file:line in the test file; record any other line (an implementation stack frame) as
    a blindness note in `${SESSION_PATH}/qa/blindness.md`.
    The family stays fixed for the phase: a failed analyst or fixer session is retried
    once on the same model. If that fails too, ask with `AskUserQuestion`: retry the same
    model, or an internal analyst/fixer (the step 5 `Agent`), recorded as
    `analyst: internal (not blind across families)` or
    `fixer: internal (not blind across families)`. Never retry the chain here: a new
    family would analyse tests it did not write. When the writer was internal, the analyst and the fixer are the same internal
    `Agent`, with the same label.

    Writer prompt (both routes):
    ```
    SPEC_PATH: <sandbox>/spec.md
    CONTRACT_PATHS: <sandbox>/contract/<each>
    TEST_DIR: <sandbox>/tests
    STACK: <stack list>
    STOP_AT: implement
    SESSION_PATH: <sandbox>
    LOADOUT: <sandbox>/loadout/ — the stack guidance, each source under its own tree;
             read it for stack guidance and do not run your knowledge routing's discovery
    Write the plan and the tests. Do not read anything outside the paths above, other than the file this prompt was delivered in.
    ```
  </phase>

  <phase number="2" name="Bring the tests home">
    - Copy `<sandbox>/tests/**` into `TEST_DIR`, and `<sandbox>/qa/test-plan.md` (or
      `<sandbox>/tests/TEST-PLAN.md`) to `${SESSION_PATH}/qa/test-plan.md`.
    - Read the writer's completion message: its `Files Read` section must list only
      sandbox paths, plus at most the prompt-delivery file
      (`claudish-mux-*/launch-*/turn-<n>.md`), which is not a breach. Any other
      non-sandbox path is a blindness breach — report it in red and keep
      the tests marked "suspect".
    - What more to check depends on where the writer ran:
      - **claudish**: its real reads and its other calls, the next two items.
      - **CLI**: nothing more. There is no record of what a CLI read, so the `Files Read`
        section above is the whole check. Report `blindness self-reported`, never clean or
        verified, and do not call `get_diagnostics`: there is no claudish session.
      - **internal `Agent`**: `Files Read`, and the last item.
    - A claudish writer's `Files Read` is its own report, so also check its real reads
      from claudish's record. Take `transcriptPath` from `get_diagnostics(<the writer's
      session_id>)` and list the Read calls:
      `jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="tool_use" and .name=="Read") | .input.file_path' <transcriptPath>`.
      Every Read must be inside the sandbox, except the first Read only, which may be
      exactly one `claudish-mux-*/launch-*/turn-<n>.md` (its own prompt). A second
      `launch-*` path, or any other path outside the sandbox, is a blindness breach:
      report it in red and keep the tests marked "suspect". The internal `Agent` writer has
      no transcript path; keep the `Files Read` check for it.
    - A claudish writer inherits every tool of its session, MCP tools included, and an MCP search
      or a subagent reads outside what the Read list shows. So also list its other calls:
      `jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="tool_use") | select(.name | IN("Read","Grep","Glob","Bash","Write","Edit","MultiEdit","NotebookEdit","ToolSearch") | not) | .name' <transcriptPath>`.
      The set holds the file tools, Bash, and tools that read nothing (`ToolSearch` only
      loads a schema; the MCP call that follows it is still listed). Any line it prints
      (an `mcp__…` tool, `Agent`, `Skill`, `WebFetch`, anything else) is a blindness
      breach: report it in red and keep the tests marked "suspect".
    - The internal `Agent` writer inherits the same tools and leaves no transcript to
      check, so its result says `MCP blindness: unverified (internal writer)` beside
      `not blind across families`.
  </phase>

  <phase number="3" name="Run and prove" optional="true">
    Only with `--run`.
    1. Run the stack's test command from the repo root (`go test ./...`, `bun test`,
       `bunx playwright test`) by
       `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/cli-sessions.md` §4.10, slot 1 beside the
       user, with `${SESSION_PATH}/qa/test-results.md` as the results file,
       and map each result to its `REQ-n` from the plan.
    2. Negative control: mutate one expected value in one test (a status code, a string,
       a count), run that file, paste the failure, restore the test. Without a pasted
       failure the run is `not proven`.
    3. Failures → run the analyst in a Phase 1 Phase session (same model, same sandbox),
       `STOP_AT: analyse`, with `${SESSION_PATH}/qa/test-results.md` copied into the
       sandbox, to classify each as TEST_ISSUE / IMPLEMENTATION_ISSUE / AMBIGUOUS. The
       same call fixes the TEST_ISSUE tests. Implementation fixes go to the user or `dev:developer`; this
       command never edits implementation.
  </phase>

  <phase number="4" name="Report">
    Print, in this order:
    - `writer: <model id> (<family>)`, `writer: <model id> (<family>, <cli> CLI)` with the
      model the CLI's banner showed, or `writer: internal (<reason> — not blind across families)`,
      then the families tried before it and why each failed
    - `analyst: <model id or not run>`
    - `fixer: <model id or not run>`
    - inputs handed over (from `inputs.json`), one line each
    - tests written (paths) and the coverage map (requirement → tests, gaps)
    - test results line verbatim, or "not run"
    - negative control: the failure line verbatim, or `not proven`
    - blindness check: `clean`, `blindness self-reported` (a CLI writer), or the breaching paths
    - `${SESSION_PATH}/qa/` as the artifact directory
  </phase>
</workflow>

<critical_constraints>
  - Model IDs come from `list_models` / `search_models` at run time. Never hard-code one
    in a command, skill or source file, or reuse one from an earlier run. The session
    record (`writer.txt`, the report) carries the resolved id.
  - claudish is used only through its MCP tools. Never `claudish` on the command line. The
    CLIs of §4.9 are the vendors' own, and run only when claudish is absent.
  - The implementation is never copied into the sandbox and never quoted in the writer
    prompt. If a contract file contains implementation bodies, warn and pass it anyway;
    the writer uses its exported signatures only.
  - This command writes tests and reports. It does not change implementation code.
</critical_constraints>
