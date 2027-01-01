# Bench and Experiment file schema

Reference for the `madbench-evals` skill, reached by path. Every key of a bench file and an
Experiment file, its type and its default. The madbench release these files were written for
is in `MADBENCH_VERSION` beside `SKILL.md`; no file here restates a version.
A capability claim names the madbench docs page it rests on by title (*Checks*, *Metrics*,
*The Harness*, …), and links the page when https://madbench.web.app publishes it.

**Both file kinds are strictly decoded at every nesting level** — scenario, check and sandbox
block alike. An unknown key is a hard load error naming the file, line and type:

```
Error: loading bench.yaml: parsing /abs/path/bench.yaml: yaml: unmarshal errors:
  line 5: field input not found in type madbench.ScenarioSpec
```

---

## 1. Bench file — top level

```yaml
description: "what this bench measures"
harness: {type: claude-code}  # the Harness block — §1a; harness-and-sandbox.md §2
models: {fast: sonnet-5}     # named model definitions (modelspec union)
params: {model: fast}        # the bench's interface — declared names + defaults
judges: {}                   # judge providers for AI Checks
driver: {}                   # who answers the agent's questions mid-run — §2a
metrics: []                  # the report: aggregate expressions over sample names — §8
defaults: {}                 # scenario-level defaults
defaultScenario: {}          # a whole ScenarioSpec merged into every scenario
budget: 1.50                 # informational gauge only — NOT enforced
token_estimate: 200000       # informational gauge only — NOT enforced
# unproven: "…"              # the premise is not established — the bench refuses to load
scenarios:                   # §3; every Scenario needs an id: a name:, or a description:
  - name: first-scenario
    prompt: "…"
```

| Key | Type | Notes |
|---|---|---|
| `description` | string | shown as the bench name in reports |
| `harness` | block, or a bare type string | the Harness and its settings — §1a. Every key under it is validated |
| `models` | map[string]modelspec | named model definitions; same union as `judges:` |
| `params` | map[string]any | declared names + defaults — **the bench's interface** |
| `judges` | {default, providers} | judge providers for the 17 AI Check types |
| `driver` | DriverConfig, or `false` | who answers the agent's questions mid-run; claude-code only — §2a |
| `metrics` | []string expressions, **or** the older []mapping form — never mixed in one block (madbench docs: *Metrics*) | the report's numeric schema — §8 |
| `defaults` | ScenarioDefaults | see §2 |
| `defaultScenario` | ScenarioSpec | a whole scenario merged into every entry, except `harness:`, which is an unknown key there |
| `budget` | float | **informational only, never enforced** |
| `token_estimate` | int | **informational only, never enforced** |
| `unproven` | string | why this bench's premise is not established. **Every command refuses to load the bench** and prints the text — below |
| `scenarios` | []ScenarioSpec | the work |

**Two keys that look right and do not load.** Measured against the installed binary with a
minimal bench (`madbench list`, exit 1):

```
line 1: field name not found in type madbench.BenchSpec
```

and the identical `field … not found in type madbench.BenchSpec` refusal for any separate
key that declares derived metrics.

- **There is no top-level `name:`.** The bench's identifier is `description:`; `name:` is a
  *Scenario* key (§3). Strict decoding refuses it at the top level.
- **There is no separate derived-metrics key.** Every metric is declared in one `metrics:`
  key, and arithmetic over named scores is an *expression* in that key — §8. Look there
  before drafting a feature request for a metric (SKILL.md, "A gap").

And one key that loads and should not be written here: **`guard_changes:` belongs to the Experiment
file** (§9). A bench file that writes it still loads — nothing refuses it — but one run has
nothing to be compared against. **`pairwise:` is Experiment-only too**, and stricter: in a
bench file it fails as an unknown key.

### 1a. `harness:` — the Harness block

```yaml
harness:
  type: claude-code            # REQUIRED: claude-code | mock | demo
  binary: claude               # the executable (default "claude"; e.g. claudish)
  magmux_binary: ./magmux      # the terminal host for interactive runs
  model: "{{model}}"           # string | model block {provider, model, effort} | a `models:` name
  effort: max                  # low | medium | high | xhigh | max
  provider: anthropic          # normally filled from a model block
  use_subscription: required   # optional (default) | required | api_usage
  config:                      # what the tool is GIVEN before it starts
    dirs: [./config/base, "{{overlay}}"]   # composed, in order, into the tool's ~/.claude
    edits:                                 # marked blocks of composed files, replaced after dirs
      - {file: commands/dev.md, between: ["<x>", "</x>"], with: ./fragments/x.md}
    plugins: [../../plugins/dev]           # plugin FOLDERS; identity is derived
    system_prompt: "…"
  args: ["--permission-mode", "bypassPermissions"]   # extra CLI flags, appended last
  probe: {enabled: true, details: 8, require: false}  # ask the tool what actually loaded
```

- **Bare string shorthand.** `harness: mock` is `harness: {type: mock}`. Only `type` may be
  given that way; anything else needs the block.
- **Strict keys.** An unknown key anywhere under `harness:` is a load error naming the full key
  path — `harness.config.dir`, `harness.efort`. `type` missing or unknown is an error listing
  the known types.
- **Per-type keys.** `type: mock` accepts only `type` and `model`; `type: demo` accepts only
  `type`. Every other key above is claude-code's.
- **`config.dirs`** — directories relative to the bench file, copied in order into the run's
  configuration directory; a later file at the same relative path replaces the earlier one, and
  an `""` entry is skipped. When declared, the composed tree is the user scope
  (`--setting-sources user`) and nothing from the host's own `~/.claude` loads.
- **`config.edits`** — after the dirs compose, each entry replaces one marked block of a file
  in the tree: `file` (a path INSIDE the tree), `between` (the START and END marker lines, each a
  whole line exactly once, START first) and `with` (the fragment, relative to the bench file,
  opening and closing with those marker lines). `with: ""` skips the edit; `edits` without
  `dirs` is an error; all three keys are required and no other is accepted
  (`harness.config.edits[0].replace: unknown key`).
- **`config.plugins`** — plugin folder paths (a folder carrying `plugin.json` at its root or
  under `.claude-plugin/`), relative to the bench file. `<name>@<marketplace>` is derived from
  the folder's `plugin.json` and its enclosing marketplace checkout; two entries resolving to
  the same identity are an error.
- **`probe`** — `enabled` (default true), `details` (default 8; 0 = off), `require` (default
  false). `{enabled: false, require: true}` is an error.
- **`{{param}}` placeholders** work anywhere under `harness:` (§9).
- **`--harness <type>`** overrides `harness.type` for every bench.
- **A Scenario's own `harness:`** holds one key, `args:`, appended after these `args` for that
  Scenario only (§3). Nothing else in this block can be set per Scenario.

The keys' full effect is `harness-and-sandbox.md` §2 and §5–§7.

### Unknown keys are refused

madbench accepts exactly one spelling of each key. A key the schema does not declare fails at
load like any typo, with the strict decoder's message, every unknown key at that level in one
pass:

```
line 3: field scenarioz not found in type madbench.BenchSpec
```

Nothing names a replacement. Look the key up in this file, make the change, re-run
`madbench list`, repeat. Bringing a file written for an earlier madbench forward is
`../migrate/SKILL.md`, which applies the changes its `changes.md` records.

A check type is not a key, and `list` does not build Checks: a `type:` that names no Check
passes `madbench list` and fails at `preflight` as `unknown check type`. The family names are
in `checks-catalog.md`. The declarative metrics form is checked the same way: a key outside
`MetricSpec` fails as `field … not found in type madbench.MetricSpec`, and an aggregate
outside §8's list fails as an unknown aggregate, with the known list printed.

### `unproven:` — a bench that must not run yet

A bench whose premise is not established states why, in its own words, and the loader
refuses it on **every** path — a run, `--trials`, an Experiment naming it, `list` and `preflight`
alike — printing that text:

```
Error: loading e.yaml: …/e.yaml declares unproven: — its premise is not established, so it does not run.

premise unmeasured against CLI 2.1.259

Fix the premise, prove it with a measurement, then delete the `unproven:` key and move the bench to tests/. …
```

It is not a disabled flag or a TODO. Write it only when a run would grade something other
than what the bench is named after, name the tool version the premise was measured
against, and delete it when a **measurement** — never an argument — shows the premise holds.
Such benches live in `unproven/`.

---

## 2. `defaults:` — scenario-level defaults

| Key | Type | Default | Effect |
|---|---|---|---|
| `sandbox` | SandboxConfig or string | `home` | bare level, or the long form |
| `interactive` | bool-ish | **true** | how the agent is driven — see harness-and-sandbox.md §3 |
| `driver` | DriverConfig, or `false` | the default Driver | who answers the agent's questions — §2a |
| `cwd` | string | *(root)* | where inside the workspace the agent starts |
| `timeout` | string | `300s` | a positive duration with a unit (`90s`, `5m`); `600`, `7sec`, `0s` or a negative value is refused at load |
| `capture` | string | `log` | `log` · `proxy` · `log+proxy` |
| `staging_timeout` | string | | budget for `generate:`/`setup:` |
| `bun` | string | | pin the Bun version for `ts`/`js` checks |
| `python` | string | | pin the Python version for `python` checks |
| `lockfile_required` | bool | false | demand `bun.lock` / `uv.lock` |

---

## 2a. `driver:` — who answers the agent's questions

Declared at the top level, under `defaults:`, under `defaultScenario:`, or on one Scenario —
merged field by field, the nearest declaration of each key winning, so a Scenario that writes
only `instructions:` keeps an inherited `answers:` script. Only `answers: []` clears it: a bare
`answers:` is null and inherits, and an empty string or `0` never overrides
(madbench docs: *Driving a session*, "field by field"). With no
block, an interactive claude-code Scenario gets the **default Driver**: it answers questions
and nothing else, and runs the `claude` on this machine on its own login — no API key
(madbench docs: *Driving a session*).

```yaml
driver:
  # model: omitted — the local claude CLI, no key. Name one to bill a key instead.
  instructions: |
    You are the engineer who owns this service. Prefer the safest option.
  answers:                    # tried in order, before the model; first match wins
    - match: "Deploy target"
      choose: staging         # an option label, or a 1-based index
    - match: "Proceed"
      say: "No, do not do that"  # typed text instead of an option; needs no allow_free_text
    - match: "ExitPlanMode"   # the plan dialog: say: is feedback, and it keeps planning
      say: "Split the change into two steps first"
      times: 1                # answers this many questions, then the next entry is tried
    - match: "ExitPlanMode"
      choose: 2               # "Yes, manually approve edits": default mode; 1 is auto mode
    - match: "*"              # a catch-all closes the script: no model, no key, no network
      choose: 1               # never answers the plan dialog: only match: "ExitPlanMode" does
  steer: false                # true: the Driver may write prompts of its own
  max_turns: 8                # default: declared prompts + 3
  max_blocked_wait: 120s      # added to timeout:, so the worst case is stated
  allow_free_text: false
  commands: [/clear, "/compact *"]  # default: the Harness's (claude-code: /clear, /compact)
```

| Write | Means |
|---|---|
| no `driver:` | the default Driver answers; the conversation is exactly the declared prompts |
| `driver: false` | no Driver: a question fails the Scenario at once, by name |
| `answers:` with `match: "*"` | a closed script — deterministic, offline; `session:driver-source` proves it |
| `answers: []` on a Scenario | the inherited script is cleared; that Scenario's questions go to the model |
| `times: N` on an entry | it answers the first N questions it matches in each trial, then the next entry is tried; a catch-all with `times:` does not close the script |
| `match: "ExitPlanMode"` | the only entry that answers the plan dialog (a phrase of the plan, `match: "*"` and the model never do; a script without it fails the Scenario by name, with or without a model): `choose: 1` approves in auto mode, `choose: 2` in default mode, `say:` sends feedback (madbench docs: *Driving a session*, "The plan dialog") |
| `steer: true` | the Driver may add turns once the declared prompts run out |
| `commands: [...]` | the slash commands a steering Driver may type, replacing the Harness's default; each entry begins with `/`, a trailing ` *` takes one line of argument, and matching is exact and case-sensitive. `commands: []` allows none. Never used for a picker answer, and `!` or `#` is never allowed (madbench docs: *Driving a session*, "Typing a slash command") |

A Driver speaks **inside** the Session, so what it says is part of what the Checks read; a
Judge grades a finished Session from outside. `driver:` on any harness but claude-code passes
`list` and is refused at `preflight`. In an Experiment, the Guard hashes the whole block, so
variants whose Drivers differ need a matching `allow:` entry (`driver`, `driver/instructions`,
or `driver/commands`).

---

## 3. Scenario keys

```yaml
scenarios:
  - description: "fix the failing test"
    name: bugfix-add                 # stable id for --scenario filtering and reports
    prompt: "The test fails. Fix it."
    follow_ups:                      # interactive only — rejected with interactive: false
      - "Now add a test for the negative case."
    testdata: ./testdata/repo        # copied fresh into the sandbox
    repo: {url: …, ref: …, path: …}  # third-party checkout, pinned
    setup: ./stage.sh                # build testdata; keeps NO expectation
    generate: ./gen.sh               # build testdata AND compute the answer
    image: ./shots/dashboard.png     # delivered with the prompt
    cwd: packages/api                # moves the AGENT only
    harness:                         # this Scenario's own argv, after the bench's harness.args
      args: [--code-mode, "off"]
    vars: {reference: "…"}
    sandbox: {level: container}
    interactive: false
    driver: false                    # a question fails the Scenario at once — §2a
    timeout: 600s
    capture: log
    staging_timeout: 120s
    bun: "1.3.10"
    python: "3.12"
    lockfile_required: true
    providers: [a, b]                # multi-provider fan-out
    transform: "output.trim()"       # JS rewriting output before checks
    metadata: {owner: platform}
    threshold: 0.8                   # PARSED BUT NEVER EVALUATED — see §9
    options:
      transform: "…"
      disableDefaultChecks: true
    checks: [{…}]
    metrics:                         # sample-stage entries belonging to no single check — §8
      - 'metrics.passed = status == "pass" ? 1 : 0'
```

| Key | Type | Notes |
|---|---|---|
| `description` | string | |
| `name` | string | the Scenario's id; without it the id is `description`. The id files the Scenario: one segment of its guard paths, its report row, its Session in the bench log. So a bench where a Scenario has no id (neither key, or both empty), where two Scenarios share one, or where one contains `/` or is `.`/`..`, is a **load error** that says to give that Scenario a `name:` (madbench docs: *Glossary*, Scenario, "In code") |
| `prompt` | string, or a list of parts | **required** — typed into an interactive session as keystrokes, never a paste. As a list, `- type:` · `- paste:` · `- image:` (+ `clipboard: true`) are delivered in order, interactive only (madbench docs: *The Harness*, "A turn written as parts"). Written here, inherited from `defaultScenario:`, or read from a case directory's `input.md`. An explicit `prompt: ""` is a choice and is kept; never writing one is a **load error**, because an empty prompt otherwise reaches the agent and spends a real run on nothing |
| `follow_ups` | []string or lists of parts | each entry takes either shape `prompt:` does. One send, one turn, one `Session.Turns` entry. A Scenario that writes none gets the whole `defaultScenario:` list; a Scenario that writes its own gets only its own. **Rejected at load with `interactive: false`** |
| `testdata` | string | directory copied fresh into the sandbox per scenario |
| `repo` | {url, ref, path} | see §4 |
| `setup` | string | staging program that keeps no expectation — §5 |
| `generate` | string | staging program that computes the answer — §5 |
| `image` | string or []string | delivered in the same first user message as the prompt — §6 |
| `cwd` | string | relative only, no `..`; must exist after seeding. **Moves the agent only** |
| `harness` | {args} | **only `args:`** — argv appended after the bench's `harness.args`: a single-value flag in both takes this value, a list-valued one such as `--tools` adds to the bench's (madbench docs: *The Harness*, "A Scenario's own `args`"). Not inherited: a Scenario without it gets the bench's args only, and `defaultScenario.harness` is an unknown key. Shape-checked like the bench's (`scenario "x": harness.args[1] must be a string, got int`); `{{param}}` substitutes inside it. claude-code only — refused on a bench that declares `mock`/`demo`; a claude-code bench moved onto either with `--harness` runs without them. Cannot hold `--mcp-config`: declare MCP servers in the bench's `harness.args` |
| `vars` | map | reachable as check `Vars` |
| `sandbox` | SandboxConfig or string | overrides `defaults:` |
| `interactive` | bool-ish | overrides `defaults:` |
| `driver` | DriverConfig, or `false` | overrides the bench's and `defaults:` — §2a |
| `timeout` · `capture` · `staging_timeout` · `bun` · `python` · `lockfile_required` | | as `defaults:` |
| `idle_wait` | string | a duration (`45s`): once the agent's work has settled, keep the Session open until no turn the agent was woken into — a plugin's monitor, an MCP push — has begun for this long; each one restarts the window, expiry is a graded end, `timeout:` still bounds the run (madbench docs: *The Harness*, "When a run's background work is finished"). **This Scenario's own key**: unknown under `defaults:` and `defaultScenario:`. Refused at load when not a duration, negative, on a Scenario that is `interactive: false`, or on any harness but claude-code. `{{param}}` substitutes inside it |
| `providers` | []string | multi-provider fan-out; makes `Sessions`/`Providers` plural |
| `transform` | string | JS (goja) rewriting `output` before checks see it |
| `metadata` | map | free-form, carried into the report |
| `threshold` | float | **parsed, merged, and never read** — promptfoo compatibility |
| `options` | {transform, disableDefaultChecks} | |
| `checks` | []check.Spec | see `checks-catalog.md` |
| `metrics` | []string | sample-stage expressions scoped to this Scenario's row; in scope: `status`, `duration`, `session` (madbench docs: *Metrics*) — §8 |

---

## 4. `repo:` — a third-party checkout, pinned

```yaml
repo: {url: https://github.com/go-chi/chi, ref: v5.1.0, path: middleware}
```

The declarative form of "run the agent against somebody else's code". Vendoring that code
makes the subject drift silently and bloats the repository; a `setup:` script shelling out to
git works, but the pin then lives in a shell script nothing reads back, so the report cannot
say what the agent ran against. This key can.

**It COMPOSES with `testdata:` rather than replacing it**: the checkout is the base and
`testdata:` is copied over it, so a bench can add its own `CLAUDE.md`, its own broken test or
its own `.claude` tree to a repository it does not own. `generate:`/`setup:` stage on top of both.

The workspace gets **no `.git`**, submodules are **not** initialized, and Git-LFS content is
**not** fetched.

---

## 5. `setup:` vs `generate:` — two staging programs

Both run **once per run, before the workspace is seeded**, on the host, with the staged tree
as working directory, under the same `staging_timeout:`, with the same six environment names.
**Once per run means once per bench** — every Scenario of the bench is seeded from the one
tree the program left, not one staging per Scenario (madbench docs: *Sandbox and testdata*).
Relative paths resolve against the bench file. The tree each leaves behind replaces
`testdata:` as the seed source.

**Every staged path resolves against the bench file's directory, never the cwd** —
`testdata:`, `generate:`, `setup:`, a local `repo:`, `harness.config.dirs`, `harness.config.plugins` and each
`harness.config.edits[].with` alike,
with `{{param}}` substitution applied first (madbench docs: *Sandbox and testdata*). That
includes a `testdata:` a Scenario *inherits* from `defaultScenario:`, so a bench runs
identically from its own folder, the repo root, or a multi-bench `madbench a/ b/` sweep.

| | `setup:` | `generate:` |
|---|---|---|
| keeps an expectation | **no** | **yes** — stdout `NAME=VALUE` lines |
| stdout is | diagnostics | the run's **secrets**, read as check Vars |
| leak refusal | none | **madbench refuses the run** if a printed value is findable in the staged tree, the prompt, or the report |
| use for | a clone at a pinned SHA, an indexer, a per-run config, a code-navigation bench | a bench whose answer must be unguessable |

**Declaring both on one scenario is refused** — both own the staged tree and both run before
the workspace exists, so there is no order between them that is not a pipeline nobody asked for.

Two consequences before reaching for `generate:`:

- **The expectation must be derived, not planted.** "Find the row where…" is refused as a
  leak, because the answer is literally in the file. Sums, counts and checksums pass —
  computing them *is* the task. An expected answer that IS a file path could never survive it;
  that is what `setup:` is for.
- **Per-run means per Experiment variant.** `--trials N` deliberately reuses one staged tree,
  so each trial re-measures the *same* task and the spread it reports is the agent's, not the data's.

---

## 6. `image:` — asking about a picture

Pictures delivered to the agent **alongside the prompt**, as part of the same first user
message. Relative paths resolve against the bench file. An image that is missing, is a
directory, or is not a format the model accepts **blocks at preflight**, before anything is spent.

**An image is NOT testdata.** `testdata:` seeds the working tree, so the agent has to open a
file to see it and could just as well ignore it; `image:` is in the message the model is
answering, so it is seen before the agent does anything at all. A bench that wants both
declares both.

**An `image:` works on both drives.** On `--print`, declaring `image:` flips `--input-format`
from `text` to `stream-json` and the picture rides with the prompt; on an interactive Scenario
(the default) madbench pastes it at the start of turn 1 and waits for `[Image #1]` before
typing the prompt (madbench docs: *The Harness*). Verify delivery with `session:image-sent`, which
grades transport, not comprehension.

> **An `image:` bench cannot be negative-controlled.** The mock harness is not `ImageCapable`:
> `madbench check` refuses with *harness "mock" cannot deliver an image*. Grade the rest of the
> bench under mock and keep the image Scenario's proof to a real run.
>
> **`image: generated:<name>`** names a picture the Scenario's `generate:` program writes
> into `$MADBENCH_IMAGE_DIR` — a sibling of the workspace, never seeded into it, so the
> pixels that *are* the answer cannot be read off disk (madbench docs: *The Harness*). That is
> the native home for any bench-owned image generator; do not wire one around madbench.

---

## 7. `sandbox:` block

```yaml
sandbox:
  level: container           # none | workspace | home | container (default home)
  workdir: ./repo            # level `none` ONLY — rejected above it
  image: node:22             # container only; XOR dockerfile
  dockerfile: ./Dockerfile   # container only
  network: none              # container only
  user: root                 # container only; ownership sweep at cleanup on Linux
  env: {CI: "1"}             # literal values — never secrets
  share:
    env: [GITHUB_TOKEN]           # forwarded BY NAME from resolved settings
    secret_env: [MY_VENDOR_KEY]   # forwarded AND redacted from the Session
    paths:
      - {from: ~/.cache/uv, to: ~/.cache/uv, access: rw}
      - {from: ./golden,    to: /opt/golden, access: copy}
      - {from: /srv/corpus, to: /srv/corpus, access: ro}   # absolute to: = container only; ro also at home on macOS
```

At level `container` a `to:` on, above or inside a path root trusts (the one list:
madbench docs: *Sandbox levels*, *The paths root trusts*) is refused, whatever the `access:` — as
written, before the container is created, and where it lands through the image's symlinks,
before the agent starts. Share tools under `/usr/local/bin` or `/opt` instead.

`user: root` runs the container's processes as root, on every OS: for a command madbench starts in the container that must run as root (an `in_sandbox` Check or a provision command that needs root), or an image whose `setpriv` cannot take `--reuid`. On Linux its
files in the workspace stay root's until the ownership sweep at cleanup. Claude Code refuses `--dangerously-skip-permissions` and `--permission-mode bypassPermissions` as root (measured on CLI 2.1.282), so a claude-code bench that uses either must not set `user: root`.

Levels and what each protects: `harness-and-sandbox.md` §4.

---

## 8. `metrics:` — expressions, and the bench's own `module/`

A check returns higher-is-better **utility** and *grades* a Scenario; a metric *measures* it
and never grades (madbench docs: *Metrics*). There is **one** declaration key, `metrics:`, and
it appears at three levels. Which stage an entry runs in is decided by **where it is
written**, never by inspecting the expression (madbench docs: *Metrics*).

```yaml
scenarios:
  - name: dev-under-plan-mode
    prompt: "…"
    checks:
      - type: ts
        metric: accuracy                     # the score, under a name you choose
        value: "file://./verify-transition.ts"
        metrics:                             # SAMPLE stage: this Check's own contribution
          - metrics.bytes = evidence.size_bytes
          - "metrics.wins += score > 0.6 ? 1 : 0"
    metrics:                                 # SAMPLE stage: belongs to no single Check
      - 'metrics.passed = status == "pass" ? 1 : 0'

metrics:                                     # AGGREGATE stage: the report — arrays in
  - metrics.accuracyMean = mean(accuracy)
  - metrics.accuracyP50  = p50(accuracy)
  - metrics.passRate     = mean(passed)
  - 'metrics.spend = { value: sum(cost), unit: "usd", better: "lower" }'
```

The language is JavaScript — property access, arithmetic, comparison and the ternary are
themselves. There is no `source:` catalog to learn and no `aggregate:` enum: a path is a
path and `mean` is a function (madbench docs: *Metrics*).

| Stage | Declared at | In scope | Lands in |
|---|---|---|---|
| sample | a Check's or a Scenario's `metrics:` | `score`, `pass`, `reason`, `evidence`; then `status`, `duration`, `session` | that Scenario's row |
| aggregate | the top-level `metrics:` | every sample name, as the **array** of its per-Scenario values | the run — what the charts read |

(madbench docs: *Metrics*.)

**A Check pushes.** A central `source: check.score, check: accuracy` matches on a string, so
renaming a Check silently empties its metric. The push form has no name to get wrong
(madbench docs: *Metrics*). The one name the report reads back is a Check's own `metric:`: it
binds that Check's score at aggregate stage, but only when a report entry reads it and no
entry writes it, it is not a built-in or operator name, and (with a `module/`) below the
module's exports (madbench docs: *Metrics*, "A Check's `metric:` is a sample").

Rules that decide what a number means:

- **`metrics` is one live object per Scenario, shared by its Checks** — that is what makes
  `+=` mean "across the Checks of this Scenario". An unset key reads `0`, so `+=` works on
  the first write (madbench docs: *Metrics*).
- **Missing is not zero.** Writing `undefined`, `null`, `NaN` or `Infinity` records the
  metric as *missing* and the report prints `n/a`; a genuine `0` prints `0`. An expression
  cannot launder "nothing happened" into "zero" (madbench docs: *Metrics*).
- **`mean`, `min`, `max`, `last` of nothing are missing; `sum` and `count` of nothing are a
  real `0`.** A percentile over fewer than 5 samples is missing rather than an interpolated
  guess (madbench docs: *Metrics*).
- **A dot in a name groups it.** Write `metrics["f1.locate"]` (bracket form); at aggregate
  stage `mean(f1.locate)` reads one leaf and `mean(f1)` folds every leaf. `metrics.f1.locate
  = …` throws by design (madbench docs: *Metrics*).
- **Built-ins need no declaration**: `cost`, `tokens`, `turns` bind at sample stage, plus
  `duration` at aggregate stage — as bindings, not writes, so they appear in the report only
  when an expression puts them there (madbench docs: *Metrics*).
- **Quote a ternary.** A bare scalar containing `": "` is a YAML mapping, and madbench says
  so rather than reporting a mystery about `MetricSpec` (madbench docs: *Metrics*).
- **Every expression compiles at load**, so a typo fails before a model is billed. A
  run-time throw is recorded on the report as `metric_error` and does **not** fail the run —
  a metric measures, it does not grade — and it is never silent (madbench docs: *Metrics*).

Aggregate functions: `sum` · `mean` · `min` · `max` · `count` · `last` · `p50` · `p90` ·
`p95` · `p99` (madbench docs: *Metrics*). Anything else is ordinary JavaScript — `filter`,
`reduce`, your own arithmetic — or an export from the module below.

### The bench's own `module/`

Arithmetic that outgrows one line belongs in code, **beside the bench, not around it**. Put
a `module/` directory next to the bench file and every export is in scope, by name, in every
one of that bench's expressions (madbench docs: *Metrics*):

```
benches/<name>/
  madbench.yaml
  module/
    index.ts          # exports become bindings in every metrics: expression
    package.json
    bun.lock          # only when the module has dependencies
```

```ts
// module/index.ts
export function scaleBytes(bytes: number, unit: "kb" | "mb" = "kb"): number {
  return bytes / (unit === "mb" ? 1024 * 1024 : 1024);
}
```

```yaml
checks:
  - type: ts
    metric: bundle
    value: "file://./measure.ts"
    metrics:
      - metrics.kb = scaleBytes(evidence.size_bytes)
metrics:
  - 'metrics.size = { value: mean(kb), unit: "kb", better: "lower" }'
```

**Convention, not configuration.** No YAML key selects it: the directory is `module/`, the
entry point is `index.ts` or `index.js`, and a `module/` holding neither is ignored. Its
dependencies are `bun install`ed into a project copy named by the hash of its files, which
every Scenario of the invocation shares. Files git ignores are left out of the copy. When the
invocation ends, every copy no madbench process uses is deleted; `--keep-project-copies` (or
`MADBENCH_KEEP_PROJECT_COPIES=true`) keeps them (madbench docs: *Metrics*, "Convention, not
configuration"; [Tutorial 6 — Managed TS, JS, and Python Checks](https://madbench.web.app/tutorials/06-managed-runtime-assertions), "The project copy").

**The module chooses the runtime.** Without one, expressions run in-process on goja, an
ES5.1+ interpreter that can neither import TypeScript nor resolve an npm package. With one,
madbench spawns `bun` — one subprocess per Scenario plus one per run — with the module
imported once and every entry evaluated in a shared scope. The expression source is
identical either way, so adding a module never means rewriting an expression
(madbench docs: *Metrics*). Two consequences: `await` is available on an async export only
with a module, and a **module-backed block stops at the first throwing entry** (the
in-process one keeps going), so put an entry that can throw last (madbench docs: *Metrics*).
A bench with a `module/` gets its runtime checked at **preflight** — a missing `bun` or a
module with no `package.json` is named before any spend (madbench docs: *Metrics*).

**Aggregation stops at the run, by design.** Nothing is summed or averaged across runs, and
there is no field in which a consumer could find cost summed across two different agent
setups (madbench docs: *Metrics*). A cross-run statistic is therefore a post-hoc module
over `--report-json` — not a feature request. Upstream refused Experiment-level metrics in
writing: *"the statistic belongs to the bench's own `module/`, and `--report-json` is the
path. Adding a stage would turn a structural guarantee into a sentence in the docs."*

### The declarative form still loads

The older shape is a list of mappings under the same key. One key, two shapes, told apart by
whether the first entry is a scalar or a mapping; a block is all expressions or all
mappings, never a mix. New benches should use expressions (madbench docs: *Metrics*).

```yaml
metrics:
  - {name: cost,   source: session.cost,   aggregate: sum,  unit: usd,    better: lower}
  - {name: steps,  source: session.steps,  aggregate: mean, unit: steps,  better: lower}
```

Its `source:` catalog is closed (madbench docs: *Metrics*). The same names are what an
expression's `session` binding exposes, so this table still tells you what is measurable:

| Source | Scope | Reads |
|---|---|---|
| `scenario.duration` | scenario | `ScenarioResult.Duration` — present even on an error row |
| `session.latency` | scenario | `Metrics.Latency` |
| `session.cost` | scenario | `Metrics.Cost` |
| `session.tokens` | scenario | prompt + output tokens; present when both sides were reported, missing when only one was |
| `session.prompt_tokens` | scenario | `Metrics.PromptTokens`, one side of the above, with its own reported flag |
| `session.output_tokens` | scenario | `Metrics.OutputTokens`, the other side: what the **main thread's** answered `llm_call`s produced, summed from the Event stream; on the `--print` stream-only fallback, the `result` envelope's main-thread count. Its own reported flag: missing, not 0, when no response reported usage |
| `session.steps` | scenario | `Metrics.StepCount` — **main-thread tool calls, not turns** |
| `session.turns` | scenario | one **exchange** — `prompt:` plus each `follow_ups:` entry |
| `session.model_requests` | scenario | one **request→response**: the answered **main-thread** `llm_call`s, counted from the Event stream on every Harness. Missing only for a Session with no Events |
| `session.cache_read_tokens` / `session.cache_creation_tokens` | scenario | main-thread prompt tokens read from / written to the provider's cache |
| `session.cache_hit_rate` | scenario | read ÷ (input + read + creation), in `[0,1]`; `input` excludes cached tokens |
| `session.cache_marked_requests` | scenario | main-thread requests that asked for caching, retries included, so it can exceed `model_requests`. Missing unless the Harness records its requests |
| `session.tool_calls` | scenario | `len(Session.Calls)` — **every** thread, so it exceeds `session.steps` when a subagent ran |
| `session.steps.main` | scenario | the same number as `session.steps`, named for the threads it counts |
| `session.steps.all` | scenario | the same as `session.tool_calls` — the whole job |
| `session.steps.agent` + `key:` | scenario | one subagent's `SubagentRollup.ToolCalls`. An agent that never spawned is **missing**, not `0` |
| `session.plugins_reported` | scenario | error-free entries in `Environment.Reported.Plugins` |
| `session.plugins_failed` | scenario | entries carrying `errors` |
| `session.skills_registered` | scenario | `len(Reported.Skills())`, loaded plugins only |
| `event.duration` | event | `Event.DurationMs`, one sample per Event that reported one |
| `event.tokens` | event | `Event.Tokens`, likewise |
| `check.score` | check | each Check's normalized score |
| `check.pass_rate` | scenario | passed ÷ graded Checks |
| `check.evidence` + `key:` | check | `Result.Evidence[key]`, numeric values only |

`aggregate:` accepts `sum`, `mean`, `min`, `max`, `count`, `last`, `p50`, `p90`, `p95`,
`p99` (madbench docs: *Metrics*), and nothing else: any other name is refused as an unknown
aggregate, with the known list printed. A `source:` outside the table above is refused as an
unknown source the same way, and a key outside `MetricSpec` as `field … not found in type
madbench.MetricSpec`.

**No `metrics:` block at all** reports a built-in schema — `cost`, `duration`, `tokens`,
`turns` — so every bench reports comparable numbers with no edit; declaring `metrics:`
replaces that schema entirely, and order is priority order for a narrow dashboard column
(madbench docs: *Metrics*).

**"How many steps" is three questions** — main thread, whole job, one named subagent. Pick the
one you mean; `session.steps` is the main thread.

---

## 9. Experiment files

An **Experiment** tests one hypothesis: it runs the same **Bench** once per **variant**, each
variant overriding only the params it names. **There is no cross-product** — what you list is
what runs.

```yaml
# my-models.experiment.yaml (any .yaml works — detection is by keys, not filename)
description: "sonnet vs opus"
bench: ./mybench/madbench.yaml       # relative to THIS file
models:
  fast: sonnet-5
  smart: opus-4.8
metrics: [{name: cost, source: session.cost, aggregate: sum, unit: usd, better: lower}]
guard_changes:
  allow: [harness/model]             # the variants sweep the model; anything else is FORBIDDEN CHANGES
variants:
  - name: defaults                   # the bench as-is; the first variant is the baseline
  - name: fast-greedy
    params: {model: fast, temp: 0.0}
  - name: smart
    params: {model: smart}
```

Known keys are exactly `description`, `bench`, `models`, `metrics`, `guard_changes`,
`pairwise`, `variants`. **Anything else is an unknown-field error** — `matrix:` and `variations:` are not
part of the format. Every variant has a `name:`; a run is named by its variant.

| Error | Cause |
|---|---|
| unknown field | `matrix:`, `variations:`, or a typo |
| missing `bench:` | required |
| empty `variants:` | required |
| unnamed variant | a `variants:` entry with no `name:` |
| duplicate variant name | two variants with the same `name:` |
| undeclared param | a variant param the bench does not declare in `params:` |
| experiment-runs-experiment | a `bench:` pointing at another Experiment file |
| bad `allow:` pattern | empty, absolute, or escaping the staged root |

An Experiment's `metrics:` **replaces** the bench's own for all variants rather than merging —
one declaration across the runs is what makes their numbers comparable.

### Params and placeholders

- **Effective value** per param: incoming override (variant / CLI `--param`) > bench
  `params:` default.
- A param value that exactly matches a `models:` key resolves to that model's canonical id
  before substitution. The Experiment's `models:` wins over the bench's own on a name
  collision.
- `harness.model` additionally accepts inline modelspec notation with zero declaration.

`{{name}}` (whitespace-tolerant) is substituted in every string the bench writes: `harness:`
values including nested slices/maps; every Scenario and `defaults:` key (`prompt`,
`follow_ups`, `timeout`, `testdata`, all three of `repo:`, `generate`, `setup`, `cwd`,
`staging_timeout`, `idle_wait`, `transform`, `options.transform`, `image`, `capture`, `bun`,
`python`, `providers`, `vars` and `metadata` values); every `sandbox:` value; the `driver:`
block including `max_blocked_wait` and `answers:`; every key of a long-form model block under
`driver.model:` or `judges.providers:` (decoded once substituted, so the provider's row, number
types and the effort check apply as when written in place); and every check
key (`type:`, `metric:`, `value:`, `inline:`, `transform:`, own keys, `config:`) recursively
including nested children. Left as written: the bench's `description:`, a Scenario's
`name:`/`description:` (identities), `params:` and `models:` (declarations; a `models:` entry
that holds a placeholder is a load error), and `unproven:`.
An undeclared placeholder is a load error wherever it appears.

- A value that is **exactly** one placeholder keeps the param's **native type**
  (`temp: "{{temp}}"` → the float `0.0`).
- An **embedded** placeholder renders as text (`"at {{temp}}"` → `"at 0"`).
- Substitution runs **before** path resolution, so a param expanding to `./corpora/chi` still
  resolves against the bench file.

**Strictness both ways.** A placeholder naming a param that is neither declared nor supplied
is a load error; an incoming param the bench does not declare is also a load error. The
declaration IS the interface, so this catches typos on both sides.

### `guard_changes:` — what the variants may differ by

An Experiment whose variants differ in their **instructions** is only interpretable if
everything else is identical. `guard_changes:` declares that claim so madbench can check it.

The **baseline** is the first declared variant. Before any sandbox is provisioned or any model
billed, madbench walks each variant's staged inputs — every scenario's `testdata:` root and
the `harness` source, whose paths are the YAML paths under `harness/`: `harness/model`,
`harness/provider`, `harness/effort` and the other scalar keys by resolved value (the model
canonicalised), `harness/args/<i>` (one entry per argv position),
`harness/config/system_prompt`, `harness/config/files/<relative path>` (each file of the tree
`config.dirs` composes, by content, a file `config.edits` changed with its edited regions masked),
`harness/config/regions/<relative path>/<start marker>` (one edited region, START through END)
and `harness/config/plugins/<id>/…` (each staged plugin), plus each scenario's own
`harness.args` in the same source as `scenario/<id>/harness/args/<i>` (claude-code only;
`allow: [scenario/*/harness/args]` covers them, `allow: [harness]` does not) —
diffs them against the baseline, and:

- **reports** the changed paths and byte delta, in the console's `── GUARD ──` section and
  under the report's `guard_changes` key;
- **stops the Experiment** when a variant differs somewhere `allow:` does not cover, naming the
  path. Nothing runs, nothing is spent;
- **names a declaration that covered nothing** while the variants plainly differed — the shape
  of a typo, since `allow: [plugin]` loads clean and matches nothing.

**Every declared variant is audited, whichever `--variant` selects to run.** The audit reads
staged inputs, never a Session, so it costs nothing: a subset without the first variant runs
and is diffed against it, and a confound in a variant that is not selected stops the run too.
Several Experiments in one invocation are audited one by one, each against its own first
variant. The diff is reported with or without the block; only the guard is opt-in. Variants
that stage the same root are not audited.

### `pairwise:` — which variant answered better

A **Pairwise comparison** is an Experiment step that runs after every trial finishes: a judge
reads the baseline's and a **challenger**'s final message for the same Scenario and trial,
blinded, in both orders, and must choose one and give a reason. The exact rules (every
refusal text, the blinding steps and their limits, the not-comparable reasons) live in
madbench docs: *The Experiment file* § Pairwise comparison; reading the result and exporting it,
madbench docs: *Comparing runs* §4. This is the summary.

```yaml
pairwise:
  judges: [sonnet, gpt]   # ids from the bench's judges: block; omitted → see the reference
  rubric: |               # optional; else "Which response better accomplishes the task?"
    Prefer copy that is clear, short, and tells the user what to do next.
  votes: 1                # optional; positive odd, per order (null → 1) — the AI Check's parser and rule
```

A bare `pairwise:` declares every default and runs.

- **Only the final message (`Session.FinalOutput`) is compared; workspace files are not.** A
  bench that has the agent write copy to files must tell it to end with the final copy in its
  last message.
- **Outcomes per pair and judge:** `challenger_win` / `baseline_win` (the same variant's
  response chosen in both orders), `tie_position` (the choice followed the position), `error`, `not_judged`
  (cancelled). A pair is **not comparable** (counted, never judged, never exported) when a
  side has no row (or none with an origin recorded in this invocation), errored, has no Session, has a blank answer, or was driven (the default
  Driver answered, or it took more than one prompt).
- **Blinding is one pass:** secrets → `[REDACTED:custom]`; every spelling of the workspace →
  `<workspace>` and of HOME → `<home>`; recorded model ids (exact substring, ≥ 6 characters) →
  `<model>`. Overlaps merge and a secret wins; the built-in patterns run after. Stored pair text
  is the blinded text before prompt framing. Variant names are
  never rewritten; an output naming its own skill stays visible. The exact rules and their
  limits are in the reference, § Pairwise comparison, Blinding.
- **Result:** one block per **contrast** (a challenger against the baseline), one row per
  judge plus `pooled`, tie-adjusted win rate `(wins + ties/2) / (wins + losses + ties)`, spread
  across trials at `--trials` > 1. Never changes the exit code.
- **Export for human raters:** `madbench report pairs <run-id|file> --out <new dir>
  [--challenger <name>]` → `pairs.jsonl` + `key.jsonl`, shuffled alike, one challenger per
  export per Experiment (several need `--challenger`). Join ratings on `pair_id` **and** `export_id`.

| Refused at load | Cause |
|---|---|
| votes | below 1, even, fractional, above 99, or not a number |
| variant name in shared text | the rubric or any Scenario prompt names a variant (whole word, any case) |
| not single-prompt | `follow_ups:`, a parts prompt, `image:`, or an authored driver (Scenario, `defaultScenario:`, `defaults`, or bench-wide) |
| `providers:` | several rows per Scenario id, so its pairs would be ambiguous |
| Scenario sets differ | a Scenario one variant runs and another does not |
| prompt differs | a Scenario's prompt differs from the baseline's after substitution |

| Refused at configure | Cause |
|---|---|
| unknown judge | a `judges` id the bench does not declare |
| listed twice | the same id twice in `judges` |
| `pooled` | a judge with the id `pooled`, the name of the summed row |
| no judge | `judges` omitted and the bench declares none |

### CLI

```bash
madbench list my-models.experiment.yaml             # lists each expanded bench + scenarios
madbench my-models.experiment.yaml                  # per-run results, then a side-by-side comparison
madbench my-models.experiment.yaml --variant smart  # execute only the named variant(s), repeatable
madbench my-models.experiment.yaml --trials 5       # run 5 trials of EACH variant to measure flake
madbench --param temp=0.0 ./mybench/                # override a declared param
```

`--variant` selects **which** variants run; `--trials` sets **how many trials** each run has.
They compose. A `--variant` name selects that variant in every Experiment that declares it.
`--scenario` is repeatable and any-of, like `--variant`; it narrows what runs, never what the
guard audits: the guard compares every declared variant, whole. `--param` splits on the FIRST `=`, so a value may contain `=`.

There is no separate `run` subcommand and no file-kind flag: the bare command auto-detects a
bench vs an Experiment **by content**, and a directory expands every `*.yaml` in it.

---

## 10. Case directories

A Scenario can also be a **case directory** — discovered when a directory is passed to
`madbench`. Only two files in it are read: `assert.yaml` and an optional `input.md` (the
prompt). A `setup.sh` or an `expected/` beside them is inert (madbench docs: *Sandbox and testdata*).

---

## 11. Gotchas the loader cannot catch

Strict decoding checks key **names**, not value **semantics**. These load clean and misbehave:

| Write this | Not this | Why it slips through |
|---|---|---|
| `config:` | your own keys beside `type:` on `ts`/`js`/`python` | The script types take any key, and one written beside `type:` reaches the envelope as `assertion.args.<key>`. The shims bind `config` as the parameter, so such a key reaches your function only if it reads `assertion.args` itself |

**Strict decoding covers the `harness:` block too.** An unknown key anywhere under it is a load
error naming the full key path:

```yaml
harness:
  type: claude-code
  model: claude-sonnet-5
  temperature: 0.2        # ← refused at load: harness.temperature
```

`claude-code` reads a closed set of keys (`harness-and-sandbox.md` §2 lists them). There is no
`temperature` key — pass CLI flags through `args:`, and only if your installed `claude`
accepts them. A known key with the wrong *type* is a hard error too. See
`harness-and-sandbox.md` §2.
