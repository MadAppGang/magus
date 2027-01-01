# Debugging madbench benches

Reference for the `madbench-evals` skill, reached by path. Error→cause map, the two controls,
report analysis, expectation tuning. The madbench release these files were written for is in
`MADBENCH_VERSION` beside `SKILL.md`.
A capability claim names the madbench docs page it rests on by title (*Checks*, *Metrics*,
*The Harness*, …), and links the page when https://madbench.web.app publishes it.

## Before you debug anything

**`list` proves a file parses; `preflight` proves it could run.** `madbench list` on a bench
whose `testdata:` directory is gone, whose harness binary is not installed, or whose check
`type:` does not exist prints the bench and exits 0 — a confident all-clear on a file that
cannot start. Never use `list` as the pre-run gate.

What `list` *does* catch is anything that makes the file **malformed** — an unknown key, a bad
metric declaration, an unknown `sandbox:` level. Those are load errors, so every command
refuses them identically. Machine-specific problems are preflight's alone.

**Preflight runs automatically** before every run and blocks it, printing `preflight: nothing
was run, no spend`. `--skip-preflight` opts out. Running it by hand while authoring is still
the fastest way to see the whole dependency picture: it resolves every harness binary, API
key, runtime, daemon, sandbox level, `testdata:` path, `file://` script, **unknown check
type**, `image:`, and — when any Scenario is interactive — **magmux**.

**Then run `madbench check <bench>`.** Preflight asks *can this run*; `check` asks *does this
bench measure anything*. They catch disjoint problems, and a green preflight says nothing
about the second question.

**`madbench demo` exists.** A built-in bench against an offline harness that emulates a real
agent: no network, no API keys, no spend. Use it to see what a healthy report looks like, and
to sanity-check your tooling (jq recipes, report parsing) before pointing it at a real run.

**Check which binary you are running before trusting any source you read:**

```bash
madbench version          # madbench --version prints the same line (madbench docs: *madbench skills*)
```

A conclusion drawn from source you did not build is a conclusion about a different program.

## Error message → cause map

| Message | Cause / fix |
|---|---|
| `loading <path>: parsing <path>: yaml: line N: …` | YAML syntax/type error — fix at the line shown |
| `field <key> not found in type madbench.BenchSpec` / `.ScenarioSpec` / `.sandboxYAML` | Strict decoding: an unknown key at that level. Nothing names a replacement; look the key up in `schema.md`. Common: `input:`→`prompt:`, top-level `name:`→`description:`, `sandbox: {mode:}`→`{level:}`, **derived arithmetic → a `metrics:` expression** (`schema.md` §8). It reports every unknown key at one nesting level at once, and never reads beneath an unknown key, so a key under one surfaces only on the next pass: re-run `list` until it loads |
| `unknown check type "<name>"` from **preflight**, for a type `list` accepted | `list` does not build Checks, so a `type:` that names no Check passes it. The family names are in `checks-catalog.md` (`session:*`, `environment:*`, …) |
| `metrics[2]` / `scenarios[0].checks[1].metrics[0]` will not parse | An expression-form `metrics:` entry with a syntax error, named by index. Compiled at load, so nothing was spent (madbench docs: *Metrics*) |
| a `metrics:` entry reported as a YAML mapping | An unquoted ternary: a bare scalar containing `": "` is a key-value pair. Quote the whole entry (madbench docs: *Metrics*) |
| a `metrics:` block "mixing expressions and declarations" | One key, two shapes, told apart by the first entry; a block is all expressions or all mappings (madbench docs: *Metrics*) |
| `metric_error` on a report row naming two keys | A name written as both a group and a value (`f1` beside `f1.locate`). Refused at the **write**, after the Scenario ran and was billed, so that Scenario reports no metrics (madbench docs: *Metrics*) |
| `mcp check subject "…"` from preflight, exit 3 | An `environment:mcp-reachable` check naming a server the run declares nowhere. Correct `value:` to the declaration's document key, or declare the server (madbench docs: *The Harness*) |
| `binary "magmux" capabilities` from preflight | An interactive bench whose magmux `--help` does not list `--headless` or `--sock-dir`. Checked by capability, never by version (madbench docs: *The Harness*) |
| `sandbox: unknown level "<value>" (want none, workspace, home, container)` | A value that is not one of the four levels, refused as a load error. A container runtime goes under `engine:` (`docker`, `apple`), beside `level: container` (madbench docs: *Sandbox levels*) |
| `sandbox: "docker" is an engine, not a level — write "level: container" with "engine: docker" (want none, workspace, home, container)` | `sandbox: docker`: the one non-level value with its own message, because `docker` is the container runtime. Write the mapping it names |
| `unknown check type "<name>"` from **preflight** | typo'd `type:`, caught before any spend |
| an AI Check (`llm-rubric`, …) fails before the Harness runs | **No usable judge.** Every AI type binds to the bench's judges at construction, so with no `judges:` block and no `ANTHROPIC_API_KEY` the bench stops with a message naming the fix. A `judges:` provider with `provider: claude-code` needs no key: it runs the local `claude` on this machine's login (madbench docs: *Checks*) |
| run-start error about the default judge | `judges.default:` names a provider whose `api_key_env` is unset. Available providers are silently skipped, but an unavailable **explicit** default is an error |
| preflight finding `grader ts …` (a `stat` error) | a Check's `value: file://…` script is missing; a relative `file://` resolves against the **bench file's** directory |
| `harness "mock" cannot deliver an image …` | only `claude-code` is `ImageCapable`. You cannot run — or `madbench check` — an `image:` bench under mock |
| `effort "hgih" is not a level the CLI accepts` | `harness.effort` is checked by **value**. Use `low`·`medium`·`high`·`xhigh`·`max` |
| `follow_ups` rejected at load | `follow_ups:` with `interactive: false`. A `--print` run is a single pipe with no way back in |
| `generate:` refusal naming a value | the generated secret was findable in the workspace, prompt, or report. The expectation must be **derived** (sums, counts, checksums), not planted. If the answer IS a path, use `setup:` instead |
| both `setup:` and `generate:` declared | refused — both own the staged tree and both run before the workspace exists |
| `probe: false` with `require: true` | refused at preflight (`list` passes it), naming both keys: "do not look" and "verify before spending" cannot both be true |
| `FORBIDDEN CHANGES` / an Experiment stopped before spend | `guard_changes:` found a variant differing from the baseline, the first declared variant, by a path not in `allow:` — whichever variants `--variant` selected to run. Read the printed diff — the undeclared file is your confound. A model sweep needs `harness/model` in `allow:`, an effort sweep `harness/effort` |
| an `allow:` entry that matched nothing | reported as the shape of a typo: `allow: [plugin]` loads clean and matches nothing |
| `no madbench.yaml or madbench.yml in <dir>` | bare `madbench` with no discoverable file — pass a path |
| `assert-set: child "<type>": <err>` | error inside a composite child — fix the child |
| `exec: 'cmd' (string slice) or 'value' (string) is required` | exec check missing its command |
| exec errors about missing WorkDir | scenario has no workspace and the check has no absolute `cwd:` |
| `case dir <name>: …` | malformed case directory. Case dirs get the SAME `--param` substitution and model canonicalization as bench files |
| `param "x" is null — give it a value or remove the declaration` | a `params:` default is YAML null, or a caller sent null |
| `--param x= and null are not allowed` | CLI param without a value. Note `--param flag=on` stays the STRING `"on"` |
| claude-code: binary not found | `claude` not on PATH — checked at run and in preflight, never at load |
| magmux not found | some Scenario is interactive (**the default**) and magmux ≥ 0.20.4 is not on PATH. Set `harness.magmux_binary`, `$MADBENCH_MAGMUX`, or declare `interactive: false` |
| `claude CLI failed: exit status 1: <API message> (api_error_status NNN)` | the CLI's real API/auth error, surfaced from its stream-json stdout. "belongs to a disabled organization" = the key's org is disabled; billing, not madbench. A fast fail (~2s) is auth, not a model problem |
| a Scenario ERRORs naming a thread and when it spawned | a subagent was still running when the settle window timed out. The Session is an incomplete capture, so it does not grade |

## Behavioral symptoms

| Symptom | Diagnosis |
|---|---|
| The run hangs and reports only a timeout; nothing in the Session after the first Bash call | **Permission mode on the interactive path.** `interactive: true` is the default, and there `acceptEdits` parks Bash at an approval menu nobody can answer. Use `bypassPermissions`. A `--print`-era bench carrying `acceptEdits` was never getting anything from it — `--print` ignores `--permission-mode` entirely |
| The run hangs before the agent does anything at all | One of the four interactive dialogs was not seeded — theme picker, trust prompt, custom-API-key prompt, bypass disclaimer. madbench seeds all four after the environment probe; a custom HOME or a hand-built sandbox can defeat that |
| Everything is much cheaper and thinner than expected | `interactive: false`. Measured on one greeting Scenario: $0.0114 / 127 tokens against $0.0316 / 25.4k interactive. A `--print` turn strips the system prompt and context a real session carries |
| The Scenario times out just past the bar | The default is **300s**, raised from 120s because 120 was calibrated for `--print`. A cold-start interactive turn can approach it. Declare your own `timeout:` |
| Bench passes even when the agent does nothing | Testdata not red. Run the exec command manually in the testdata dir — it must FAIL pre-run |
| Exec test check passes but the work looks wrong | Agent cheated (deleted or weakened the test). Add anti-cheat greps and `session:*` guards |
| `contains`/`regex` fails though the code is correct and on disk | String and structured checks read ONLY `Session.FinalOutput`, never files or tool output. Grade files with `exec` |
| Text checks grade a status line like "I've launched a search agent…" | The run delegated. `Session.FinalOutput` follows the answering thread when the parent ended its turn without receiving the result — if you still see this, the parent *did* receive it and chose to say that |
| `latency`/`cost` fail intermittently on healthy runs | Expectation too tight. Tighten only to 1.5–2× observed max |
| `session:step-count` refused at construction | It **requires** a bound. `lte` / `gte` / `eq`; a range binds both ends. It also counts the **main thread only** — a subagent's work is in `Session.Subagents` |
| A `session:tool-used` bound fails though the totals look right | Counting is **per named tool, never aggregate**. `value: [Read, Grep]` with `gte: 2` means *each* at least twice |
| `session:tool-used` with `outcome: ok` fails on a call that plainly worked | **Unknown satisfies neither `ok` nor `error`**, and unknown is the majority state — a successful `Read` records no outcome at all. The reason says so: *"Read was called 3 time(s), none with a recorded outcome"*. Use `outcome: ok` only where the answer is knowable (Bash, Edit/Write) |
| `session:tool-used` with `value: Task` and `thread: main` is always false | A spawn row carries the **subagent's** thread, not the spawner's. Use `session:subagent-used` to ask who delegated |
| `session:tool-sequence` or `session:tool-args-match` never sees a skill or a spawn | Both read only `Calls`, which excludes Events of type `skill` and `subagent`. `session:tool-used` reads `Session.Events` and unions `Calls`, so it does see them (madbench docs: *Checks*) |
| `session:skill-used` never passes | First prove the skill reached the agent: `environment:skill-registered` answers from the tool's own report. Under `harness.config.dirs` check the composed tree carries the skill at `skills/<s>/SKILL.md` or inside a plugin, and under `harness.config.plugins` that the folder is the plugin's own (carrying `plugin.json`). Also note the check grades the **result** — an errored invocation fails and says so, rather than reporting "was not invoked" |
| `session:tools-only` passes on a run that did nothing | A fence is a constraint, not a claim that anything happened. An empty scope satisfies it, and `madbench check` flags it under WRONGLY PASSED. Pair it with a `session:tool-used` carrying `gte:` — every Check must be a positive Check |
| CI stays green on a bench whose scenarios all failed | **A graded miss exits 0.** Add `--fail-on-failure` to exit 1 on a failed scenario; an errored scenario exits 1 either way (madbench docs: *madbench documentation*, "Exit codes"). The run's own last line says which: `exit 0: 1 scenario failed — scenario outcomes, not a harness crash` |
| A `--trials` rate looks clean but some trials ran only seconds | Look at `.summary.errors` and the per-trial rows before believing the rate. A trial whose agent was refused (credit exhausted, revoked token) **never graded**, and a session that never graded is a fault, not a `fail` (madbench docs: *madbench documentation*, "Exit codes"). If refused trials appear as failures, that is a defect to draft upstream — never a number to publish |
| A `session:*` check fails on a path that is obviously right | The WorkDir is a per-run tmpdir, and macOS reports `/private/var/…` where the sandbox stored `/var/…`. Use `session:file-read` (which compares both spellings as one file) or a `glob:`/`suffix:` matcher — never a hand-built absolute literal |
| A literal that starts with `glob:` / `suffix:` / `contains:` is misread | Those prefixes are matchers. Write `exact:` in front to get the literal back |
| Every `environment:*` check ERRORs, or lands in NOT APPLICABLE | Nothing was captured. `harness.probe.enabled` is false, or the harness reports no environment. Loud either way and never a pass: madbench docs: *The Harness* says ERROR; `madbench check` lands an unprobeable check outside the verdict (madbench docs: *Checks*). A pass would report success for the exact incident the family exists to end |
| `environment:mcp-reachable` errors on a name that is plainly declared | The check takes the **bench's** document key (`probe`), not the tool's `plugin:…:…` spelling; and it errors, never fails, on a name the preflight never recorded or recorded UNPROBED (madbench docs: *Checks*). A typo is caught at preflight, exit 3 (madbench docs: *Checks*) |
| `environment:mcp-connected` errors rather than failing | Only `system:init` reports a status, and only the `--print` drive path carries one. On the default interactive path the run never asked |
| `environment:command-registered` errors | `claude plugin details` prints no command heading — it folds `commands/*.md` into its own `Skills (N)` count. It needs a source other than `plugin-cli` |
| A staged plugin is missing and the scenario ERRORed before the agent ran | `harness.probe.require: true` refused it. That is a gate, not a grade: it did not score badly, it never ran |
| `assert-set` fails though most children pass | Its threshold defaults to 1.0 (all) — set a ratio like 0.66 |
| exec with pipes or quotes behaves oddly | `cmd:` is a list, which is the exact argv with no shell. Write it as a string: `cmd: go test ./... \| tee out.txt` runs in bash (madbench docs: *Checks*, "How a command runs") |
| A container step or in-sandbox exec fails with `set shell: sh on this step or Check` | The image has no bash (an Alpine image). Add `shell: sh` to that step or Check, or install bash in the image (madbench docs: *Checks*, "How a command runs") |
| A pipeline such as `producer \| head -n 5` fails with exit 141 | SIGPIPE under `pipefail`: madbench docs: *Checks*, "How a command runs" names the remedy |
| ts/js/python check cannot find deps | Deps resolve from the nearest `package.json`/`pyproject.toml` root; add a lockfile or set `defaults.bun`/`defaults.python` |
| Score looks inverted (high toxicity = high score?) | Contract: Score is normalized [0,1], higher-is-better. Raw risk is in `Evidence` under `raw_toxicity` and friends |
| A check you meant as a measurement is failing the Scenario | Give it `readout: true`. It still runs, scores and reports, and its named score still reaches `metrics:` — it just cannot fail the Scenario. An **erroring** readout still fails |

## The two controls

A bench that passes tells you nothing until you know it *can* fail, and that its verdicts are
reproducible.

### `madbench check` — the negative control

```bash
madbench check bench.yaml
```

The mock harness echoes the prompt and does nothing else, so every graded check must fail.
**The exit code was never the control — the per-check tally is.** A bare run's exit is non-zero
if *any* check fails, so the obvious wrapper ("run under mock, assert non-zero exit") reports
a healthy control while any number of checks sail through: 9-fail-1-pass and 10-fail give the
identical exit code. `madbench check` is the tool that counts per (Scenario, Check) pair;
do not write a tally parser beside it.

Four buckets, deliberately kept apart (`madbench help check`):

| Bucket | Meaning |
|---|---|
| **failed as required** | the check graded, and it failed — the control holding |
| **WRONGLY PASSED** | the check graded and passed against a harness that did nothing. It is grading nothing |
| **ERRORED** / **COULD NOT GRADE** | the check graded nothing at all, so it demonstrated neither soundness nor rot |
| **NOT APPLICABLE UNDER MOCK** | `latency`, `cost`, and `environment:mcp-reachable` — excluded from the verdict entirely |

**Errored ≠ failed**, and folding the two together is how a broken control looks healthy.

Exit codes: **0** = the control holds (every gradable check was graded, and every one
failed) · **1** = a check wrongly passed, or a check or Scenario could not be graded at all ·
**3** = nothing gradable was found. Measured on the installed binary, a holding control:

```
  2/2 checks failed as required · 0 errored (could not grade) · 0 wrongly passed

  control holds: every check was graded, and none passed against a harness that did nothing.
```

and a fence with no activity partner, exit 1:

```
  0/1 checks failed as required · 0 errored (could not grade) · 1 wrongly passed

  WRONGLY PASSED (1) — these checks grade nothing:
    fence-only · session:tools-only
      score 1.00 · session:tools-only: no tool call in scope — nothing to check
```

**Every Check is a positive Check.** A fence, an absence Check (`not-any-of`) or an
anti-cheat invariant passes against a do-nothing mock by construction, and the control names
it `WRONGLY PASSED`. Only `latency` and `cost` are exempt. Express every intent as the
presence of the wanted behaviour and pair every fence with an activity check. That
absence-Check gap is a real limitation of madbench; until madbench closes
it, the shape of the bench bends, not the control.

**Two benches it cannot control.** An `image:` bench — the mock is not `ImageCapable`, so
`check` refuses with *harness "mock" cannot deliver an image*. And any bench at `sandbox:
none` unless you pass `--allow-host-writes`: the mock writes nothing, but the **checks run for
real**, and at level `none` an `exec` check is a command executed in the directory you are
sitting in.

### `latency` and `cost` are exempt, and a count ceiling is not

`latency` and `cost` guard the **budget**, not the behavior. A run that did nothing spent
nothing and took no time, so `cost $0.00 ≤ $0.04` is the *correct* verdict under mock. They
are reported NOT APPLICABLE and left out. A bench declaring nothing else exits **3**
(`0 gradable checks`) rather than reporting a holding control (madbench docs: *Checks*).

Prove one by **falsification** instead — set an impossible threshold and make one real run,
then a generous one. Both halves matter: a bound hardwired to fail would look identical to a
working bound if you only ever saw it say no.

```
# impossible bounds — both FAIL against real measured values
  Logic   cost ≤ $0.                       0.00      ← measured $0.0116
  Logic   latency ≤ 1ms                    0.00      ← measured 8.35s

# generous bounds, same bench and model — both PASS
  Logic   cost ≤ $5.00                     1.00      ← measured $0.0118
  Logic   latency ≤ 120s                   0.98      ← measured 4.57s
```

**A count ceiling is NOT exempt, and the distinction is the point.** `session:step-count` with
`lte:` is also satisfied by an agent that did nothing, so it looks like it belongs with the
budget Checks. It does not: cost and latency are measured *by the provider*, and a harness
reporting neither leaves the check no input. A step count is derived from the Session's **own
Events**, and the mock produces those — an honest, empty stream. Zero steps is a real
measurement, so `0 ≤ 10` passing is evidence that the bound cannot fail. Fix it with a floor
(`gte`) or an exact count.

### `madbench grade` — the positive control

```bash
madbench bench.yaml --report-json out.json   # the paid run, once
madbench grade out.json                      # re-grade it, free, forever
madbench grade out.json --bench bench.yaml   # a check revised since the run: grade the stored Sessions with it
```

Re-grades the recorded Session offline and checks every verdict reproduces. It **re-runs the
evaluators**; it does not replay stored verdicts — so a non-deterministic Check shows up as
**DIVERGED** rather than quietly agreeing with itself.

This is the cheapest thing in the workflow: one paid capture becomes a permanent offline
regression test for your *grading*.

Two categories are **SKIPPED with a stated reason**, never silently passed: WorkDir-reading
checks (`exec`, `custom:exec`, file-loading script Checks — the sandbox tree is deleted when
the run ends) and judge-backed checks (re-grading spends on a live judge, and a
non-deterministic verdict cannot be a control). A check whose re-grade errors is reported as
"could not re-grade", never as reproduced.

### A discovery prompt cannot prove a capability claim

To prove a check is broken you need a prompt that **orders** the behaviour. If the prompt merely
invites the agent to do something ("explore the repo and use whatever tools help"), an agent
that was free not to invoke a skill — and didn't — produces an **inconclusive** run, not a
failing check. You cannot distinguish "the check is broken" from "the agent chose otherwise".
Write the prompt so the only compliant behavior is the one you are checking for.

## Reading the report JSON

`madbench bench.yaml --report-json out.json`, then inspect. Read the key names off this table
rather than guessing — several are not what you would predict.

| What you want | Path |
|---|---|
| per-scenario outcome | `.results[].status` — the string `"pass"`/`"fail"`, not a bool |
| scenario name | `.results[].scenario_id` |
| per-check outcome | `.results[].checks[].result` → `{pass, score, reason, evidence}` |
| check type / its YAML | `.results[].checks[].type` · `.results[].checks[].spec` |
| observed cost/latency | `.results[].session.metrics` |
| what the tool had loaded | `.results[].session.environment.reported` |
| what madbench staged | `.results[].session.environment.expected` |
| per-thread subagent rollup | `.results[].session.subagents` |
| run tally | `.summary` → `{total, passed, failed, errors, skipped}` — **read `errors` before `failed`**: an errored row never graded |
| per-variant guard diff (Experiment with `guard_changes:`) | `.guard_changes[]` → one audit per Experiment: its `baseline`, then changed paths + size deltas per variant under `.variants` |
| the metric declaration, echoed | `.metric_specs` and `.schema_version` — a stored report is self-describing (madbench docs: *Metrics*) |
| a metric expression that threw at run time | `metric_error` on the row and on the report; the run is not failed by it (madbench docs: *Metrics*) |
| per-Scenario and per-run metric values | the `metrics` map on each Scenario row and each run; `value: null` means nothing reported, never `0` (madbench docs: *Metrics*) |
| trials (`--trials N`) | the `TrialsReport` envelope (`trials` in the stored report) carries every trial's rows plus `aggregate.chosenTrial`; the kept trial is the medoid, never a synthesized median (madbench docs: *Metrics*) |

**The report is `schema_version: 3`.** Its keys speak the dictionary: a Session's Events are
`events`, each with `type` and `text`, and the guard is `guard_changes` with `allow`. A report
whose `schema_version` is not this build's is **refused on read** with a message saying to
re-run the bench. Re-run it; never
hand-edit one.

**Where the Session lives depends on how the report was written.** `--report-json` writes the
bare report with each row's `session` inline, so every `jq` below works on it directly.
`--report-dir` splits the Sessions out into one **bench log** per bench, flat beside the
report, and leaves `session_log` + `session_ref` on each row in their place;
`madbench report show` and `madbench grade` put them back when they read a stored run.

**`events` is the authoritative stream** — everything that happened, in order, including
subagent lifecycle rows, hooks and reminders. **`calls` is the lossy derived view**: only
`tool_call` and `mcp_call` Events survive it, and skill invocations, subagent spawns and
attachments are all excluded. Reach for `events` when you need the whole picture; a question
that comes back empty from `calls` is usually a question that should have been asked of
`events`.

Both carry the recorded outcome per call: `tool_call_id`, `result_ok` (**tri-state — absent
means the capture said nothing, never failure**), `result_tag`.

`reason` on exec failures embeds the tail of the combined output — read it first. Every exec
result, a pass included, also keeps that tail in `evidence.output`.

```bash
jq -c '.results[].checks[] | select(.result.pass==false) | {type, reason: .result.reason}' out.json
jq -c '.results[].session.metrics' out.json                 # observed cost/latency for tuning
jq -c '[.results[].session.calls[]?.name] | group_by(.) | map({tool: .[0], n: length})' out.json
jq -c '.results[].session.events[]? | select(.type=="skill")' out.json       # skill invokes
jq -c '.results[].session.events[]? | select(.type=="subagent")' out.json    # spawns
jq -c '.results[].session.environment.reported.plugins[]?' out.json          # what loaded
jq -c '.results[].checks[] | select(.result.evidence.outcome_census)' out.json
```

Verify the agent took the path you think it took before blaming a check. If a query returns
null, dump the shape with `jq 'keys' out.json` and adapt.

## Expectation-tuning procedure

1. Run 2–3 times: `madbench bench.yaml --report-json run$N.json` (or `--trials 3`).
2. Collect observed `cost`/`latency` from `session.metrics`.
3. Set thresholds at ~1.5–2× the observed max — bound pathological behavior, don't fit one sample.
4. A crossing on a healthy run means raise the Expectation; never re-roll to green.

Keep a versioned history with `--report-dir .reports`, then `madbench report ls`,
`madbench report show <run>`, `madbench report history` (each metric's trend) and
`madbench report compare a b` instead of hand-diffing JSON (madbench docs: *Metrics*).

## Flake hunting

`madbench bench.yaml --trials 5` runs five trials of every bench. Any scenario that flips pass/fail across
trials is under-determined: judge-only grading, too-tight thresholds, or racy testdata. Fix by
adding deterministic checks or loosening Expectations.

For an Experiment, `--variant` selects **which** variants run and `--trials` sets **how many trials** each
run has; they compose.

## Improving a weak bench — checklist

- Drive mode declared deliberately, and permissions matched to it (`bypassPermissions` for an
  interactive bench that runs commands).
- A `timeout:` you chose, not the 300s fallback.
- Deterministic core (exec / session / environment / string) before any AI judge; one focused
  `llm-rubric` beats several vague ones.
- Anti-cheat Checks on every exec-graded bench, and an activity check beside every fence.
- Red-state testdata verified manually.
- Canonical field names — `harness`/`scenarios`/`checks`/`testdata`/
  `defaultScenario`, and `session:*` check types. Any other key is **refused at load** as
  `field X not found in type …`, and a check type that names no Check is refused at preflight
  as `unknown check type`; neither names a replacement, so look it up in `schema.md` and
  `checks-catalog.md`. A bench written for an earlier madbench goes through the `migrate` skill.
- A valid sandbox level, spelled under `level:`.
- Expectations backed by observed runs.
- A negative control run as `madbench check` — per check, not by exit code. `latency`/`cost`
  land in NOT APPLICABLE, which is correct and expected. Every other Check is a positive
  Check, and every fence has an activity partner.
- The verdicts reproduce: `madbench grade` on a stored report from a real run.
- Session checks asking the **narrowest true question**: `thread: main` where the claim is
  about the agent under test, `outcome: ok` where success is knowable and matters,
  `session:file-read` instead of a sentinel token injected into the thing being measured.
- Measurements marked `readout: true` rather than gating the Scenario.
- `metric:` names on every check whose score a `metrics:` expression reads, and arithmetic
  that outgrew one line living in the bench's `module/` — not in a sibling script that reads
  the report (`schema.md` §8).
- **If a reader needs a comment to trust a number, that comment is a check you have not
  written yet.** A code comment saying "the plumbing was verified out of band" is a
  `environment:mcp-reachable` or `environment:matches-expected` row that should be in the
  bench, asserted before any spend.
- CI invoked with `--fail-on-failure` if a miss is meant to go red; otherwise a graded miss
  exits 0 by design.
- Don't rely on Scenario-level `threshold:` as a gate — it is parsed for promptfoo
  compatibility and **never evaluated**. Gate with per-check `threshold:` or an `assert-set`.
