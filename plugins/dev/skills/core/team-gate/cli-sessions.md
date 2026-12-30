# The review-session routes

Where a gate's reviewers run. The internal code reviewer is never a subagent of the
session that wrote the code: it runs in a session of its own, tracked and shape-checked
like every other reviewer. Every gate site — the code-review step (`code-review.md` beside
this file), `/dev:fix` gate A, and the `multimodel` plugin's `multi-model-validation`
skill — reads this file and restates none of it. Counting, ballots and the internal-slot copy rule live
in `SKILL.md` beside this file, "The internal slot".

## 1. Pick the route — once per phase

Check top-down; the first row that holds is the route for every gate in the phase. A
deferred tool name counts as registered.

| Condition | Route |
|---|---|
| `mcp__plugin_claudish_claudish__team` is registered in this session | **claudish** — §2 |
| child mode: `list_models` present, `create_session` and `team` absent (the detection in `claudish:claudish-usage`, "Inside a claudish session") | **nested** — §3 |
| neither; the `mcp__plugin_terminal_mux__*` tools are registered and `command -v claude` succeeds | **cli-sessions** — §4 |
| none of the above | **stop** — §5 |

Presence is the registered tool, never the `claudish` binary on PATH: inside a claudish
child the binary is there and `team` is not, so a binary check reads present and the
panel call then fails.

A claudish server the session reports as still connecting is not absent yet: the route
picked here holds for the whole phase, so wait up to 60 s for `team` to appear in the tool
list, re-checking it every 15 s. Still connecting after that, or reported as failed to
connect, counts as absent, and the `gate route:` line names that as the reason.

## 2. claudish — `internal` is a slot

The site writes its brief to `<gate dir>/prompt.md` **always**, whether or not MODELS names
models: the contract lines (`TARGET:`, `FOCUS:`), the reviewer's loadout block from
`context.json` when the site has one, `MODELS: none`, and **no `OUTPUT:` line**, ending
`Return the full report as your answer.` An `OUTPUT:` line makes the reviewer persist
elsewhere and return a summary, which fails `min_output_bytes`.

When the site seats an internal reviewer (the sites listed in §4.1), `internal` goes in
`models` of the site's own `team()` call beside the externals —
`models=["internal"]` when there are none — so it gets the same `require_pattern` and
`min_output_bytes` as every external. Open the call visibly: claudish:claudish-usage,
"Visible sessions". After the panel settles, the site copies
`response-<slots.internal>.md` to its internal path under `SKILL.md`, "The internal slot".

## 3. nested — a claudish child with no `team`

claudish allows one level of nesting, so a session claudish started cannot start a panel.
Launching a CLI from a pane rebuilds that nesting, so this route does not either. The
internal reviewer runs as a foreground subagent, the one place one is allowed; externals
are not launched at any gate.

```
Agent(
  subagent_type: "dev:reviewer",
  run_in_background: false,
  description: "<gate>: internal reviewer (nested claudish child)",
  prompt: "<the site's brief, with its last line replaced by:>
           OUTPUT: <the site's internal path>
           Persist the full report to OUTPUT with a Bash heredoc, then return a brief summary."
)
```

A gate whose call names no agent, `/dev:fix` gate A, dispatches `general-purpose` here with
the same prompt.

Append to `gates.log`, once per gate:
`gate route: <gate> — nested claudish child: internal via Agent, external panel skipped`.
That line is also the gate's skip record. A missing or verdict-less report follows the
site's own missing-report rule.

## 4. cli-sessions — claudish absent

Each reviewer is a CLI session in a terminal slot of its own. The route produces the same
files a `team()` call does — one `response-<slot>.md` per session and a slots map — so the
site's copy, `REVIEWS:` and ballot rules apply unchanged.

### 4.1 Which CLI runs which id

The internal session is launched only when the site seats an internal reviewer — the
code-review step, `/dev:fix` gate A, and `multi-model-validation`. It is `claude --agent
dev:<name>` when the site names an agent, and plain `claude` when it names none, as
`/dev:fix` gate A does. An external-only panel launches no internal session, and its slots
map has no `internal` key.

`multi-model-validation` runs no external CLIs on this route: without claudish it seats the
internal session alone, and the mapping below does not apply to it.

Each external id the site resolved goes to the CLI of its family, **with that exact id**:

| Id | CLI |
|---|---|
| `gpt-*`, `o<digit>*` | `codex -m <id>` |
| `codex`, from the default panel below | `codex` on its configured model, no `-m` |
| `gemini-*` | `agy --model <id>`, the id as `agy models` lists it |
| anything else | `opencode -m <provider/model>`, where `<provider/model>` is the one `opencode models` entry whose part after `/` equals the id; no such entry, or more than one, and the id did not resolve |

**Default panel.** Taken only when no choice was made (`code-review.md` step 1), by the
code-review step and `/dev:fix` gate A alike: `codex` and `agy`, those installed; when one
is missing or fails, `opencode` once, with a model that is not Claude, GPT or Gemini.
`codex` runs its configured model and is recorded as `codex`; `agy` runs the first entry of
`agy models` and is recorded as that id. The ids `/dev:dev` Phase 1 Step 1f stored are a
choice, so they run instead of this panel, and so does an empty list: the internal reviewer
alone.

An id no installed CLI carries does not resolve. It is never launched, never substituted and
never dropped: a version the user named is a hard constraint. Say which name did not resolve and what the
catalog or CLI offers. Keep the name in the list as typed: the gate shows it as a failed
seat, `<id>: FAILED — no installed CLI carries it`. codex has no model-list command, so its
id is passed as given; a dead id surfaces as a FAILED slot, never as a silent substitute.

### 4.2 Slots

Call `list-slots` first and take unused numbers, one per session. Open each beside the user,
from slot 2 upward; slot 1 is for test runs. When no pane can be opened, or in a claudish or
orchestrator child, use `isolated: true` and say which: an isolated slot runs on the terminal
plugin's own private tmux server, so it works where there is no pane to open.
A pane the user can see is also one they can type into. Done and dialogs are read from the
terminal log (§4.7), so the pane changes nothing there, but nothing on this route counts what
the user typed: the report says "typing into a pane is not counted on this route".
Record which slots this run created; close only those. Build the slots map as the panel
would — `{"<id>": "<slot>", …}`, plus `"internal": "<slot>"` only when §4.1 launched the
internal session — and write it to `<gate dir>/cli-slots.json`. `<gate dir>` is absolute
throughout this route: a relative one the site passed is resolved against the
orchestrator's working directory first.

### 4.3 Fresh output

Each session's OUTPUT is `<gate dir>/response-<slot>.md`, absolute, and its terminal log
is `<gate dir>/tty-<slot>.log`. Before launch delete both and any `.partial` beside them
(`rm -f`), so an earlier iteration's file can never satisfy the oracle in §4.7 or answer a
dialog that is no longer on screen.

### 4.4 The brief

Copy the site's brief to `<gate dir>/brief-<slot>.md` and replace its delivery line,
`Return the full report as your answer.`, with one line:
`Write the full report to OUTPUT: <absolute OUTPUT path> with <tool>.`
`<tool>` is `the Write tool, not a shell command` for claude, and `your file-writing tool` for
the others.
A brief with no delivery line gets the same one, with `your answer` for `the full report`.
One delivery instruction, never two that contradict.

In the same copy, rewrite every relative path in the brief — `TARGET:`, context files the
brief names, the loadout paths — to an absolute path, resolved against the orchestrator's
working directory: a CLI starts in another directory (§4.5), where a relative path names the
wrong file or none. Add `REPO: <repo>` when the brief has no such line. `TARGET: BRANCH`
becomes a file, because not every CLI below has a shell to make the capture with: run
`bun <DEV_ROOT>/scripts/capture-review-surfaces.ts --repo <repo>` into
`<gate dir>/branch-changes.diff` and name that file. An empty one means nothing to review.

`<DEV_ROOT>` below is dev's plugin root as an absolute path: the directory that holds
`agents/reviewer.md` — this file's own path minus `/skills/core/team-gate/cli-sessions.md`.
Write it out expanded: the child shell has no `${CLAUDE_PLUGIN_ROOT}` of its own, and a CLI
cannot resolve a `dev:` namespace.

**Security scans.** With `FOCUS: security` the reviewers' CLIs refuse or fail most scanners, so
this session runs them: sections 1 and 2 of `<DEV_ROOT>/knowledge/security-audit.md`, in
`<repo>`, before the first launch. Write each command, its exit code and its output to
`<gate dir>/scans.md`, every secret cut to its first 4 characters, and add
`Read first: <gate dir>/scans.md` to every brief. A scan that could not run is listed there as
`Not scanned: <command> — <reason>`; code-review.md step 6 repeats the line beside the verdict.

The agent preamble is added for external CLIs only when the site's `team()` call names
`agent=`: then the brief's first line is
`You are the agent defined in <DEV_ROOT>/agents/<name>.md; read it first and follow its procedure and report format.`
with `<name>` the agent with its namespace stripped. A site that names no agent sends its
brief to every CLI without the preamble. `claude --agent` loads the agent itself and never gets
the preamble.

The prompt on the command line is a one-line pointer, never the brief:
`Read <gate dir, absolute>/brief-<slot>.md and follow it.`

### 4.5 Launch lines

On this route a reviewer can read everything, and its CLI limits what it can run and where it
can write, as listed under the launch lines. Every line is prefixed with
`CLAUDE_PLUGIN_ROOT=<DEV_ROOT>`, so `${CLAUDE_PLUGIN_ROOT}` in `reviewer.md` expands in the
child's shell. `<repo>` is the repository under review; it, `<gate dir>` and
`<DEV_ROOT>` are absolute. Every CLI runs under `script`, which records its terminal to
`<tty log>`, the absolute `tty-<slot>.log` of §4.3: that log, not the pane, is what §4.6 and
§4.7 read.

```
cd <repo> && CLAUDE_PLUGIN_ROOT=<DEV_ROOT> script -qF <tty log> claude [--agent dev:<name>] --allowedTools Read Grep Glob "Edit(/<gate dir>/**)" "Bash(bun <auditor> *)" --permission-mode dontAsk "<pointer>"
cd <repo> && CLAUDE_PLUGIN_ROOT=<DEV_ROOT> script -qF <tty log> codex -C <gate dir> -s workspace-write -a never [-m <id>] "<pointer>"
cd <repo> && CLAUDE_PLUGIN_ROOT=<DEV_ROOT> script -qF <tty log> agy --sandbox --settings '{"agentMode":"","toolPermission":"proceed-in-sandbox","permissions":{"allow":["read_file(<repo>)","read_file(<gate dir>)","read_file(<DEV_ROOT>)","write_file(<gate dir>)"]}}' --model <id> -i "<pointer>"
cd <repo> && CLAUDE_PLUGIN_ROOT=<DEV_ROOT> OPENCODE_PERMISSION='{"edit":{"*":"deny","*response-<slot>.md":"allow"},"bash":"deny","external_directory":"allow"}' script -qF <tty log> opencode <repo> -m <provider/model> --prompt "<pointer>"
```

`--agent dev:<name>` stands in the claude line only when the site names an agent, as the
code-review step does with `dev:reviewer`.

That is the BSD `script` of macOS. `-F` makes it flush the log on every write: without it,
BSD `script` holds small writes for up to 30 s (`-t`, default 30), so a dialog that drew
one screen and stopped stays out of the log past the 45 s banner deadline. Where
`script --version` succeeds, it is util-linux's, which takes the command as one argument
after `-c`: write `script -qfc '<the CLI part of the line>' <tty log>` instead, with the
same CLI part; its `-f` is the same flush. Every apostrophe in that CLI part, the ones around
the JSON included, is then written `'\''`.

What holds each reviewer to its report (claude 2.1.358, codex-cli 0.180.0, agy 1.6.5,
opencode 1.19.5):

- **claude**: `dontAsk` refuses, without a question, every tool the line does not allow. The
  `Edit` rule covers the Write tool, with which claude makes its report: a rule named
  `Write(<path>)` matches nothing. The file tools write only under `<gate dir>`; the rule needs
  two leading slashes, one of them the path's own. The shell runs plain read-only commands such as
  `cat`, and the design-system auditor: `<auditor>` is
  `<DEV_ROOT>/skills/frontend/design-system-guardrails/scripts/audit-ui.ts`. The rule matches the
  path written out, so claude's brief gets the line
  `Your shell runs this command: bun <auditor> <changed UI files> --json`. The list stands before
  `--permission-mode`, because it would take the pointer for one more tool.
- **codex**: `workspace-write` writes under `-C` and to the temporary directories, so `-C` is
  `<gate dir>`, never `<repo>`. Reading stays open everywhere.
- **agy**: a file write outside `<gate dir>` opens a question nobody answers, and the slot ends
  as `stalled`. The shell is sandboxed too, and git can fail in it.
- **opencode**: no flag for this, so the variable carries the rules. The shell is off, because
  an allowed `git diff` can still redirect its output into a file.

The text under review may be untrusted, such as a contributor's branch under `/dev:audit`.
On this route a reviewer can still read any file and send what it read to its model's provider.
On the claudish route (§2) none of these limits holds: a reviewer runs with permission prompts
turned off and can run any command and read or change any file. Pass an explicit
model to every external CLI: a configured default can be retired. The one exception is a site's
default panel that names `codex` itself, meaning its configured model: that line drops `-m`, and
the report names the model codex's banner showed.

**Consent.** When a phase picks this route, the site tells the user once, in one line, before
the first launch: the reviewers on this route run without permission prompts, can read any file
and send it to their model's provider, and can run commands and write only within the limits
above. `/dev:audit` asks instead, on this route and on the claudish one, when the code is not the
user's own or its origin is not known (its step 3.2), and launches nothing on a no.

### 4.6 Start in two steps

Never `start-and-watch`: it types the command before a fresh shell is ready, and
the line sits unsubmitted.

1. `open-pane` with the slot and kind §4.2 chose
2. `watch-pane({ slot, triggers: "idle:3", timeout: 30 })` — the shell has settled.
3. `send-keys({ slot, keys: "<launch line>", enter: true })`
4. `pane-state({ slot })` until `foregroundCmd` is no longer the shell. On this route it
   reads `script`, the wrapper of §4.5, while the CLI runs. Read the stripped tty log on
   every poll too: a CLI that fails at once can exit before the first poll, so the shell
   is all `pane-state` ever shows, and the log is what says why.
5. Check the banner, for claude and only when the site names an agent: the tty log must
   contain `@dev:<name>` — the banner line `@dev:<name> · <cwd>`. A log that says the agent was not
   found instead, as in `--agent 'dev:reviewer' not found`,
   is FAILED `agent_not_loaded` at once, in step 4 or here, whatever `foregroundCmd` says:
   claude printed that and exited 1 within seconds when dev was not installed in `<repo>`.
   Either way the report names the fix, run `magus sync` in `<repo>`.

**Read the tty log, never the pane.** Strip its escape codes first:
`perl -pe 's/\e\[[0-9;]*[CGH]/ /g; s/\e\[[0-9;?>]*[ -\/]*[@-~]//g; s/\e\][^\a\e]*(\a|\e\\)//g' <tty log> | tr -s ' '`.
The first rule turns a cursor move into a space: claude draws the gaps between words that way,
and without it no text below matches. `capture-pane`
and `screenshot-pane` return nothing on isolated slots, and `watch-pane` output is not
reliable there either: on Claude Code 2.1.309 it missed a CLI's one-line exit message in
two of four launches, while the tty log held that line every time. `watch-pane` is used
on this route to wait, never as a source of text.

### 4.7 Watch until done

The screen is never the done signal; an idle screen fired mid-work. **Done is the OUTPUT
file**: it exists, matches the site's `require_pattern`, is at least `min_output_bytes`,
and its size is the same on two reads 15 s apart (`wc -c`, `grep -E`).

Between reads, wait with `watch-pane({ slot, triggers: "exit,shell", timeout: 15 })`. It
is only a wait: nothing it returns is read.

After each wait, read the stripped tty log for the dialogs below, and `pane-state` for
whether the CLI still runs.

**Dialogs.** Every read of the tty log, for the whole session, checks it for these exact
strings, and only these — generic words fire on the review's own text. The log keeps a
dialog's text after it is answered, so each dialog is answered once per slot.

| CLI | Exact string | Answer |
|---|---|---|
| `agy` | `Do you trust the contents of this project?` | trust: Enter — the highlighted `Yes, I trust this folder` |
| `codex` | `Trust this folder?` | trust: Enter — the highlighted `1. Trust and continue` |
| `claude` | `Trust this folder?`, in older versions `Is this a project you created or one you trust` | trust: `Down`, then `Enter`, each `literal: false`. The options are `No, exit`, highlighted, then `Yes, I trust this folder` below it; Enter on the default exits |
| `claude` | `WARNING: Claude Code running in Bypass Permissions mode` | never answered — the slot is FAILED `launch` and is not retried |

**Trust.** Answer a trust dialog yourself only for a directory this workflow created, or for the
checkout this session runs in. The directory is the one the dialog shows; codex names the
repository root its answer would cover, and that root counts. For any other directory ask the
user first (AskUserQuestion), naming it and saying that the CLI saves the answer; the slot's
deadlines wait for the reply. Without a yes, or when nobody can be asked, the slot is FAILED
`trust` and is not retried.

The bypass warning is a consent gate for a mode no line above asks for, and an agent answering
it would opt the user in on their behalf. Nothing else is treated as a dialog.

A slot that failed at a dialog gets no keys, `/exit` included: Enter would accept the
highlighted answer. `close-pane` ends it.

**Deadlines.** Each runs from the step that starts it; a miss decides the slot. The
reviewer writes OUTPUT once, at the end, so an absent OUTPUT says nothing about progress.
Progress is the tty log: a working CLI redraws its spinner and tool output, and an idle
one at its prompt does not. Measure it as the log's size, `wc -c < <tty log>`, recorded
at each read with the time it last changed.

| State | Deadline | Result |
|---|---|---|
| shell not settled | 30 s | FAILED `launch` |
| `foregroundCmd` still the shell after `send-keys`, and the tty log holds no `not found` line | 30 s | FAILED `launch` (with that line, step 4's `agent_not_loaded` applies instead) |
| `@dev:<name>` banner absent from the tty log (claude, only when the site names an agent) | 45 s | FAILED `agent_not_loaded` |
| OUTPUT not yet done, the CLI still running, and its log size changed in the last 5 min | none until the cap below | still working — keep waiting |
| OUTPUT absent, the CLI still running, and its log size unchanged for 5 min | when seen | FAILED `stalled` — it sits at a prompt nothing here answers, or ended its turn without writing OUTPUT |
| OUTPUT absent or not yet done, and the CLI still running 45 min after `send-keys` | 45 min | FAILED `timeout` — not a ballot; an internal session follows `SKILL.md`, "The internal slot" |
| OUTPUT absent, and the CLI has exited (`foregroundCmd` the shell again) | when seen | FAILED `no_output` |
| OUTPUT present but under `min_output_bytes` or not matching `require_pattern`, and the CLI has exited, stalled or reached the cap | when seen | FAILED `shape_mismatch`, the file kept for the report |

A failed slot's report quotes the last 40 lines of its stripped tty log.

**Finish.** Once every slot has a result — COMPLETED or FAILED with its reason — send
`/exit` (codex: `C-c` twice, `literal: false`) to each that did not fail at a dialog, then
`close-pane` every slot this run created. A slot is never closed while the table above still
says to keep waiting.

### 4.8 Ballots and the record

A session that met the done oracle is COMPLETED — the same ballot as a claudish slot.
Ballots, N and MIN_BALLOTS count external sessions only; the internal session follows
`SKILL.md`, "The internal slot". Append to `gates.log`, once per gate:

```
gate route: <gate> — cli-sessions (claudish absent): internal=claude <model>, codex <model>, …; skipped: <cli>=<reason>
```

`internal=…` appears only when §4.1 launched the internal session. `<model>` is what the
banner or `-m` showed. The gate's report names each CLI and the
model it ran.

### 4.9 The test writer (/dev:qa and Phase 6)

Not a review: one session at a time, no ballots, no verdict. `qa.md` Phase 1 keeps the rules:
the reset before every attempt, `--model` as a hard constraint, and what makes a writer
count. Families in order: `codex`, then `agy`, then `opencode` with a model that is not
Claude, GPT or Gemini, each on the model §4.1's default panel gives it. The first installed
one that writes tests is the writer. An id the user named goes to its CLI by §4.1; a bare
family word goes to that family's CLI, and no other CLI is tried after it.

Launch by §4.5 and §4.6 with these differences:

- The sandbox stands for both `<repo>` and `<gate dir>`: it is the working directory, never
  the repository, and the one place the writer may write. The `opencode` line drops
  `OPENCODE_PERMISSION`, whose rules allow one report file and no tests.
- The brief is the writer prompt, its first line: "You are the agent defined in
  .claude/agents/qa-engineer.md; read it first and follow it." It takes no other preamble and
  no OUTPUT line. Write the brief inside the sandbox, after the reset, as
  `<sandbox>/qa/brief-<slot>.md`: the CLI finds it in its working directory.
- The terminal log is `${SESSION_PATH}/qa/tty-<slot>.log`, absolute, outside the sandbox.

Watch by §4.7: its dialog table, its deadlines and its Finish hold here. Where it reads
OUTPUT, read the files this call must leave: the changed test files and the test plan, or for
an analyst call a fresh `qa/failure-analysis.md`. Done is those files and the terminal log,
all unchanged on two reads 15 s apart, or the files and a CLI that has exited. Finish and
close the slot before the next family starts.

A FAILED row of §4.7 means that family failed: go to the next. The analyst and the fixer use
the writer's CLI and model. The sandbox is a working directory, not a wall, and there is no
record of what the CLI read: check the Files Read section of its own report and write
"blindness self-reported". The report names the CLI and the model its banner showed.

No `codex`, `agy` or `opencode` on PATH, or no terminal tools: stop and name what to
install. The test step has no internal writer to fall back on.

### 4.10 A visible test run

A test command that ends by itself runs in slot 1, beside the user. Reuse the slot if this
session holds it; when a watcher runs there, take the next free one. Wait for the command to
end, and take the result from its exit code, never from the screen. Save the full output to
the file the caller names. No terminal tools or no pane: run it with Bash and say so. In an
orchestrator or claudish child use an isolated slot.

One call does all of it, because it returns when the command ends:

```
execute-command({ slot: 1, command: "bash -c 'set -o pipefail; cd <repo> && <test command> 2>&1 | tee <output file>'" })
```

Both paths are absolute, and an apostrophe in the test command is written `'\''`. `pipefail`
keeps the test command's own exit code behind `tee`. An `exitCode` of `-1`, or
`timedOut: true`, is not a pass: say that the result is unknown.

## 5. stop

No `team`, not a nested child, and no terminal slots with `claude` on PATH: the proper
flow is impossible on this machine. Never fall back to a subagent. Append
`gate not met: <gate> — no review route: claudish, terminal slots and the claude CLI all absent`
to `gates.log` and stop the phase. Say plainly: "No multi-model review ran." Name what to
install: the claudish runtime (`claudish:claudish-usage`, Quick Start), or the `terminal`
plugin with the `claude` CLI on PATH, and `codex` or `agy` for the external reviewers. Code
that was already written stays as it is.
