---
name: delegate
description: |
  Delegate a task to an external AI model via a claudish MCP session.
  The model runs a full Claude Code session with all plugins and skills loaded.
  Interactive: when the model asks questions, they're forwarded to you.

  Usage: /multimodel:delegate [model] [/plugin:command] <task>
  Examples:
    /multimodel:delegate grok implement authentication
    /multimodel:delegate gemini /dev:architect design payment service
    /multimodel:delegate /dev:research rate limiting patterns
args:
  - name: task
    description: Model ID (optional), optional /plugin:command, and task description
    required: true
---

## Rules

- **CHILD MODE: YOU ARE THE DELEGATE** — check for child mode as
  `claudish:claudish-usage` → "Inside a claudish session (child mode)" describes. In child
  mode, claudish allows no session below this one. Say so in one line, then do the task
  yourself: the rules and phases below describe launching a session, so skip them, and run
  any `/plugin:command` the user named yourself. If claudish has no tools at all, that is
  not child mode: report it as a failure under NO AUTO-RECOVERY.
- **NO AUTO-RECOVERY** — on failure, report verbatim and stop. No retries, no substitution.
  **Resolution may default when nothing was named; recovery never substitutes a named
  model.** Picking a model the user did not specify is a documented, announced default
  (Step 1c.4). Swapping a model the user *did* specify, after it failed, is substitution
  and stays forbidden.
- **NO PRE-SOLVING** — do not read project files before launching. The external model investigates itself.
- **FORWARD A QUESTION TO USER** — Phase 2 starts the session with a `prompt`, so with
  claudish 10.4.0 or later it never waits for input. If a question arrives anyway
  (`needs-input … next: send_input`, or `state` `AWAITING_INPUT` in `list_sessions`), use AskUserQuestion whenever it
  is available. Never auto-answer. Where it is unavailable (`claude -p`), see Phase 3 —
  cancel the session and report the question rather than hanging on an answer that cannot
  arrive.
- **NEVER add provider prefixes** — no "openai/", "google/", "mm@", "or@". Claudish resolves internally.

## Phase 1: Parse and Resolve

**Step 1a — Load alias table:** Follow the `claudish:claudish-usage` skill → "Model Alias Resolution" procedure to build ALIAS_TABLE from the live catalog (`list_models`) + `.claude/multimodel-team.json` `customAliases`.

**Step 1b — Parse arguments** left-to-right:
- First token with no `/` or `--` prefix → MODEL_ARG
- Token starting with `/` and containing `:` → resolve it before deciding what it is:
  - matches a **command or skill** → EXPLICIT_COMMAND (inlined into the prompt)
  - matches an **agent** (`plugins/<ns>/agents/*.md` frontmatter `name:`) → EXPLICIT_AGENT
  - matches neither → say so and ask; do not inline an unresolvable token
- Remaining tokens → TASK_DESCRIPTION

**An agent is not slash-invocable, and the ambiguity bites.** A name can be both:
<!-- doc-refs: off -->
`dev:architect` is an agent AND a command, so `/dev:architect` resolves. `dev:reviewer`
is agent-only, so `/dev:reviewer` silently does not — it is named here as the
counter-example, which is why this passage is exempt from the reference gate.
<!-- doc-refs: on -->
Resolving the token tells you which you have. Agents travel by flag, not by prompt
text — see Step 1d.

**Step 1c — Resolve MODEL** (in order, resolve each via ALIAS_TABLE):
1. MODEL_ARG if parsed → resolve via ALIAS_TABLE
2. **First entry of `preferences.defaultModels` that is not `internal`** → resolve via
   ALIAS_TABLE, announce "Using saved model: {id}"
3. AskUserQuestion: "Which model?" — list available aliases from ALIAS_TABLE.
   Use this whenever the tool is available.
4. **No model named, no usable preference, and AskUserQuestion unavailable**
   (a non-interactive `claude -p` session) → take the first entry of the `list_models`
   recommended set that is not `internal`. Announce, as its own line, before dispatch:

   > No model specified or saved; delegating to **{id}** (live-catalog default).
   > Pin one with `defaultModels`, or pass `/multimodel:delegate <model> <task>`.

   Then proceed. Do not stall.
5. Catalogue unreachable → stop with exactly:
   `No model named and the model catalogue is unreachable. Pass one explicitly:`
   `/multimodel:delegate <model> <task>`

**Why step 2 skips `internal`.** Not because it cannot run: since `claudish >= 7.65.0` it
can, and an explicit `/multimodel:delegate internal <task>` (step 1, MODEL_ARG) works and is
meant to. The skip governs what an UNNAMED default should be. `defaultModels` is the `/team`
panel list, where `internal` means "seat the host model on the panel", and it is
`defaultModels[0]` in an ordinary configuration — including this repository's own
`.claude/multimodel-team.json`. Honouring it here would send a bare
`/multimodel:delegate <task>` to the model the caller is already running, when the reason to
delegate is a second opinion from a different one. Asked for by name, it runs; inherited
silently, it is not what was wanted.

The skip predates that reasoning: it was added when `internal` reaching claudish was a hard
failure, which no bench caught because the bench stages a workspace with no preferences file
at all. That failure is fixed. The skip stays on the ground above — a policy about defaults,
not a capability limit.

**Why step 4 comes AFTER the question, not before.** A single delegation has no other votes
to balance a wrong pick, so an interactive user must still be asked. Step 4 exists only
where asking is impossible. Ordering it earlier would fire a default ahead of every
interactive question — which `/team` can afford, having composed a diversified panel, and
this command cannot.

**Why a default here is not "auto-recovery".** The rule below forbids substituting after a
failure. Choosing when the user named nothing is a different act, and the announcement is
what keeps them different: a silent pick is the anti-pattern, an announced one is a
documented default with the override syntax attached. Measured 2026-08-19: with no default
specified, agents facing this dead end did not stop — two of them invented a model argument
(`Model resolved: gemini → <an ID it made up>`) from a prompt containing no such word.

**Step 1d — Build CLAUDE_FLAGS and AGENT.** CLAUDE_FLAGS is `preferences.claudeFlags`
(may be empty). Keep the parsed agent OUT of it and pass it as `create_session`'s
first-class `agent` argument instead (claudish >= 7.65.0). `agent` is equivalent to
putting `--agent <name>` in `claude_flags` and wins over one placed there, so setting both
is redundant rather than harmful.

Underneath, `--agent` is a **Claude Code** flag (`claude --agent <agent>`, "Agent for the
current session"). Claudish does not implement it; it forwards any flag it does not
recognise straight through, and its own `--help` gives `--agent` as the worked example
under `CLAUDE CODE FLAG PASSTHROUGH`. Verified on claudish 7.48.0.

Either route hands the external model the REAL agent — its system prompt, its frontmatter
tools, its preloaded skills, its reference tree. Naming the agent in the prompt text gets
you a role description and none of that.

**One trap in `claude_flags`:** it is split on whitespace, so a flag whose VALUE contains a
space (`--append-system-prompt "two words"`) cannot be expressed through it at all.

## Phase 2: Start the session

Build prompt: `{EXPLICIT_COMMAND} {TASK_DESCRIPTION}` (omit EXPLICIT_COMMAND if not set).

Call the claudish `create_session` MCP tool:
- model: MODEL
- effort: from the column that matches the delegated task (`implementation`, `debugging`,
  `code_review`, `planning`, `research`, …) — claudish:claudish-usage, "Reasoning effort per model"
- prompt: TASK_PROMPT
- timeout_seconds: 300
- agent: EXPLICIT_AGENT from Step 1d (omit if no agent was parsed)
- claude_flags: CLAUDE_FLAGS from Step 1d (omit if empty)

Open it visibly: claudish:claudish-usage, "Visible sessions".

Store the returned `session_id` as SESSION_ID.

## Phase 3: React to Session Events

**The second dead end, and why it is fixed in the same change as Step 1c.4.** Step 1c.4
makes a non-interactive session reach dispatch. That moves the interactivity problem
downstream rather than removing it: a question also forwards through AskUserQuestion, so a
delegated session that asks one under `claude -p` would hang on an answer that cannot
arrive — turning a free pre-dispatch stall into a **paid session stranded mid-flight**.
Cancelling and reporting the question keeps the failure cheap and legible.

claudish pushes nothing into the conversation; a `<channel>` block never arrives. Three
sources report the session:

- the claudish plugin's wake-up notice, a prompt naming the session when it ends or starts
  waiting for input or a permission (interactive sessions only; it needs the plugin's mod);
- the bounded wait below, which fires only when the session ends, never when it waits;
- `list_sessions(include_completed=true)`, polled about every 10 seconds: the SESSION_ID row
  carries `state`, `activity`, `idle_seconds`, `recent` (the turn's last steps), and on a
  failed or timed-out row `reason_detail`.

Act on whichever reports first. A session waiting on a question or at a dialog is reported by
the wake-up notice or a poll, never by the wait: read the row once after the start.

**Before ending a turn with the session in flight, start the bounded wait** from the
`claudish:claudish-usage` skill, "Waiting for a run to end", with a ceiling of
`timeout_seconds` plus two minutes: `timeout_ms: 420000` on the `Monitor` tool, or
`timeout: 420000` on `Bash` with `run_in_background`. Never `sleep` in the foreground. When
the wait fires, call `get_output(SESSION_ID)`: its `status` says which
row below applies.

| `list_sessions` row / wake-up notice / wait | Action |
|-------|--------|
| row present, `RUNNING` | Log: "Delegating to {MODEL}..." |
| `activity` or `recent` changes | Optional log: "{MODEL}: {activity}", or the newest `recent` step's `tool` and `summary` |
| `AWAITING_INPUT` or `AWAITING_PERMISSION`, or the wake-up notice says the session is waiting | **AskUserQuestion available** → forward the question (`get_output(SESSION_ID)` shows it) → `send_input(SESSION_ID, answer)` → resume waiting. **Unavailable** (`claude -p`) → `cancel_session(SESSION_ID)`, then report: `The delegated session asked a question and this session cannot answer it. Question: {question}. Re-run interactively, or restate the task so it needs no clarification.` Stop. |
| `AWAITING_DIALOG` | The session waits at a Claude Code dialog, which is not a question from the model: handle it by claudish:claudish-usage, "Dialogs", then start the wait again |
| `COMPLETED` / the wait fires → `get_output` status `completed` | Call `get_output(SESSION_ID, tail_lines=200)` → proceed to Phase 4 |
| `FAILED`, `TIMEOUT` / the wait fires → `get_output` status `failed` or `timeout` | Call `get_diagnostics(SESSION_ID)` → report error (first 20 lines, plus the row's `reason_detail` when it is not null) → see Error Reporting below → stop |

### Error Reporting (on failure)

When the session fails:

1. Call `get_diagnostics(SESSION_ID)` — show first 20 lines to user. If the reason is
   `prompt_not_accepted`, follow claudish-usage, "Every slot failed with
   `prompt_not_accepted`", before step 2.
2. Ask: "Would you like to report this error to claudish developers? (Data is sanitized.)"
3. If yes, call `report_error`:
   - `error_type`: `"provider_failure"` (model failure) or `"adapter_error"` (claudish crash)
   - `model`: MODEL
   - `session_path`: working directory
   - `stderr_snippet`: first 500 chars of error output
   - `additional_context`: "Delegated via /delegate command"
4. Stop (no retry, no substitution per rules)

## Phase 4: Present Results

- Output ≤ 50 lines → display inline
- Output > 50 lines → display first 50 lines, then: `[Output truncated. Full result available via session {SESSION_ID}]`

Always show footer:
```
---
Model: {MODEL} | Session: {SESSION_ID}
```

<knowledge>
  <model_aliases>
    See `claudish:claudish-usage` skill → "Model Alias Resolution" for the full procedure.
    ALIAS_TABLE built in Phase 1a. NEVER resolve from memory. NEVER add prefixes.
    Special: `internal` / `default` select the host Claude tier, `opus`/`sonnet`/`haiku`
    a specific one. They ARE sent to claudish and run through its native passthrough —
    no API key, no provider prefix. They are not catalog IDs, so `list_models` will not
    list them and a catalog check must not reject them. Step 1c.2 skips them only when
    choosing an UNNAMED default; named explicitly, they run.
  </model_aliases>

  <preferences_schema>
    File: `.claude/multimodel-team.json`
    ```json
    {
      "schemaVersion": "2.1.0",
      "defaultModels": ["model-id-1", "model-id-2"],
      "claudeFlags": "--effort high --max-budget-usd 0.50"
    }
    ```
    For delegation: the first non-`internal` entry of `defaultModels` is the default
    (single model). `claudeFlags` is passed through as `claude_flags`.

    **`claudeFlags` is also the cost guard.** It reaches Claude Code unmodified, so
    `--max-budget-usd 0.50` caps a delegated session's spend. Step 1c.4 can pick a model
    the user did not name; setting a budget here bounds what that can cost. No separate
    budget mechanism is needed or should be added.
  </preferences_schema>

  <argument_parsing_examples>
    Aliases below are illustrative — actual resolution comes from `list_models` (live catalog).

    `grok implement authentication`
    → MODEL=(ALIAS_TABLE entry for "grok"), TASK="implement authentication"

    `gemini /dev:architect design payment service`
    → MODEL=(ALIAS_TABLE entry for "gemini"), EXPLICIT_COMMAND=/dev:architect, TASK="design payment service"

    `/dev:research rate limiting patterns`
    → EXPLICIT_COMMAND=/dev:research, TASK="rate limiting patterns" (model from preferences)

    `<full-model-id> implement login` (a full ID from `list_models`, not an alias)
    → MODEL=<full-model-id> (verbatim), TASK="implement login"
  </argument_parsing_examples>
</knowledge>
