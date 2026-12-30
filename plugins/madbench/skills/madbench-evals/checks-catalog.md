# Check catalog

Reference for the `madbench-evals` skill, reached by path. Every registered check type, the
keys it reads, and how it scores. The madbench release these files were written for is in
`MADBENCH_VERSION` beside `SKILL.md`.
A capability claim names the madbench docs page it rests on by title (*Checks*, *Metrics*,
*The Harness*, …), and links the page when https://madbench.web.app publishes it.

A **Check** grades one **Session** — what the Harness produced when it ran one Scenario —
and returns a **Result**.

**Counts here follow the enumerated rows of the madbench docs page *Checks***, not its headings.
The Session heading says "14 canonical types" over a table of 18 rows, and the page's
totals table counts the 18. When a
heading and the rows conflict, the rows win, and this file does not restate a grand total.

---

## 1. The contract

A Check is a constructed component, not a function looked up at run time. There is **no
`check.Evaluator` interface**. The only interface is:

```go
type Check interface {
	component.Component // Kind() == component.KindCheck; Name() == the type string
	Evaluate(ctx context.Context, in Input) (*Result, error)
}
```

Configuration is decoded and validated **once**, at configure time. `Evaluate` never
re-parses YAML — a bad regex, a missing rubric, an unknown judge id all fail before the
Harness ever runs.

### Input — what every Check sees

| Field | Type | What it is |
|---|---|---|
| `Session` | `*harness.Session` | the primary Session (the only one, for single-provider Scenarios) |
| `Sessions` | `[]*harness.Session` | every sibling Session when the Scenario declares `providers:`; length ≥ 1 otherwise |
| `Providers` | `[]string` | provider labels aligned 1:1 with `Sessions` |
| `Spec` | `Spec` | this Check's own parsed YAML |
| `Vars` | `map[string]any` | the Scenario's `vars:`, for interpolation and reference text |
| `Sandbox` | `check.Sandbox` | the run's live sandbox, for `exec` with `in_sandbox: true`; nil under `madbench grade` |
| `Baseline` | `*check.Baseline` | the working tree when the agent started and when the harness returned, for `file-changes`; nil under `madbench grade` |

### Spec — every YAML key a check accepts

| yaml key | Purpose |
|---|---|
| `type` | the registered type string — **the only required key** |
| `value` | the type's primary payload (needle, reference text, rubric, command, path…) |
| `config` | free-form config map; **no in-tree check reads it** |
| `weight` | multiplier when this Check is a composite child; unset → 1.0 |
| `threshold` | the **Expectation** — the bar the score (or raw metric) must clear |
| `metric` | the name this Check's normalized score binds under in the top-level `metrics:` expressions (`mean(accuracy)`). Only an explicit `metric:` binds; the `scores` line falls back to `type`, the expressions do not. The same name written by an entry (`metrics.<name> = …`) refuses the bench at load; a dotted name inside or around one an entry writes, a built-in (`cost`, `tokens`, `turns`, `duration`) and an aggregate function name do not bind; `review` beside `review.depth` is refused at load (madbench docs: *Metrics*, "A Check's `metric:` is a sample") |
| `metrics` | sample-stage expressions this Check **pushes** into the Scenario's row — `score`, `pass`, `reason`, `evidence` in scope (madbench docs: *Metrics*); see `schema.md` §8 |
| `readout` | measure without grading — runs and scores, never fails the Scenario (§2.1) |
| `checks` | composite children. `assert:` is **refused** at load, and the error names `checks:` (madbench docs: *Checks*) |
| `inline` | inline source for `custom:gosrc` |
| `transform` | JS expression (goja) rewriting `output` before **this** Check sees it |

### Result — exactly four fields

| Field | json | Meaning |
|---|---|---|
| `Pass` | `pass` | the Expectation verdict |
| `Score` | `score` | normalized utility in `[0,1]`, higher always better |
| `Reason` | `reason` | human-readable, shown in the report and the dashboard row |
| `Evidence` | `evidence` | structured detail: raw metrics, child breakdowns, judge tokens |

### Catalog dispatch — exact, then longest prefix

1. **Exact match** on the registered type always wins.
2. Otherwise the **longest registered prefix** — this is how `custom:gosrc:./scoring.go`
   reaches the `custom:gosrc` constructor.

An unknown type is a **configure-time** error, never a run-time one: `unknown check type %q`.

---

## 2. Scoring

`Score` is **always** normalized to `[0,1]` and **higher is always better**, even when the
measurement is naturally lower-is-better. `latency` and `cost` score `1 − raw/threshold`;
risk-flavored judges score `1 − raw_risk`. The metric-native value is preserved in Evidence
(`raw_latency_ms`, `raw_cost_usd`, `raw_distance`, `raw_toxicity`, …).

This is what lets `assert-set`, `select-best`, `max-score` and `compare` combine child
scores without knowing what any of them measure.

> **`threshold:` is not one thing.** For most types it bars the normalized score. For
> `latency`, `cost` and `levenshtein` it is a **raw** SLO — milliseconds, USD, edit distance
> — and the score is derived from it. The dashboard renders those three as `latency ≤ 60s`
> rather than as a score bar.

At the Scenario level there is **no partial credit**: a Scenario passes iff every top-level
check passes (a composite counts as one check — put partial credit *inside* an `assert-set`).

### 2.1 `readout:` — measuring without grading

```yaml
- { type: session:step-count, metric: SearchWasBounded, lte: 10, readout: true }
```

A readout **runs, scores, and reports**. It appears in the report labelled `(readout)`, its
named score reaches `NamedScores`, and a `metrics:` entry sourced from it sees the value.
The only thing it gives up is the power to declare the Scenario a failure.

It exists because *"did the run succeed?"* and *"how well did it go?"* are different
questions, and expressing the second as a gate answers the first wrongly. Bounding a search
with `session:step-count` turns a correct-but-slow answer into `FAIL`; as a readout the
Scenario passes and the number still reaches the comparison table.

**An ERRORING readout still fails the Scenario.** A Check that could not run measured
nothing. `readout:` is a statement about the verdict, not permission to ignore a broken
Check — a silently erroring readout is how an unwired measurement survives for months.

Rule of thumb: if the answer changes what you'd *do*, grade it; if it changes how good the
result was, make it a readout and give it a `metrics:` entry.

### The four kinds

Logic · AI · Code · Service is a **documentation and UI taxonomy**, not something encoded in
the component graph — every Check reports `component.KindCheck`. It answers "what powers
this Check?" and drives the dashboard badge.

| Kind | Powered by | Types |
|---|---|---|
| **Logic** | built-in deterministic matchers | String, Structured, Numeric, NLP, Session, Environment, Mastra, File changes, Composite |
| **AI** | an LLM judging the answer | the 17 judge-backed types (§5) |
| **Code** | your own program | `ts`, `js`, `python`, `exec`, `custom:exec`, `custom:gosrc`, `custom:wasm` |
| **Service** | an external API | `custom:http`, `model:current` |

---

## 3. Families

Per-family counts from the upstream family headings and enumerated rows (see the note at
the top). The grand total is deliberately not restated: it is the number that rots first.

| Family | Types | Notes |
|---|---:|---|
| String | 13 | |
| Structured | 10 | |
| Numeric | 4 | |
| NLP | 6 | 3 error-only |
| Session | 18 | 1 error-only; **no alias spellings** — `trajectory:*` and bare `skill-used` pass `list` and are refused at preflight as `unknown check type` |
| Environment | 9 | no alias spellings (madbench docs: *Checks*) |
| Mastra | 6 | |
| Exec | 1 | |
| File changes | 1 | `file-changes` — the working tree before and after the run (§12) |
| Model | 1 | `model:current` — the only Check whose expected answer is fetched, not stored |
| Script | 3 | `ts` · `js` · `python` |
| Composite | 6 | |
| Judge | 17 | always registered; each binds to the bench's judge set at construction |
| `custom:*` prefixes | 4 | `custom:exec`, `custom:http`, `custom:gosrc`, `custom:wasm` |

### Registered only to produce a helpful error

Four types exist so the message is a pointer instead of `unknown check type`. All four fail
at **construction**, so a bench using one never runs.

| type | Message |
|---|---|
| `session:goal-success` | route via `llm-rubric` with a rubric that describes success |
| `meteor` · `perplexity` · `perplexity-score` | not implemented natively; use `custom:exec` with a promptfoo shim |

---

## 4. String — 13 types

Every one reads `Session.FinalOutput` and grades 0/1. `value:` is the needle. A missing or
non-string `value` reads as `""`. The `-any`/`-all` forms accept a list, or one string
split on commas.

| type | Asserts |
|---|---|
| `equals` | output is exactly `value` |
| `not-equals` | output differs from `value` |
| `contains` | `value` appears in output |
| `not-contains` | `value` is absent |
| `icontains` | case-insensitive contains |
| `starts-with` | output has prefix `value` |
| `ends-with` | output has suffix `value` |
| `regex` | `value` (RE2) matches |
| `not-regex` | `value` does not match |
| `contains-any` | at least one needle present |
| `contains-all` | every needle present |
| `icontains-any` | case-insensitive any |
| `icontains-all` | case-insensitive all |

> Regex compiles at **construction** — an invalid pattern fails the whole bench before
> spending a token, rather than failing one Check mid-run.

## 5. Structured — 10 types

Syntax and schema validity of the final output. All 0/1.

| type | Asserts | Config |
|---|---|---|
| `is-json` | whole output parses as JSON; with `value:`, validates against that JSON Schema | `value` (optional schema) |
| `contains-json` | some `{`/`[` in the output starts a valid JSON value | — |
| `is-xml` | whole output is well-formed XML | — |
| `contains-xml` | output contains well-formed XML | — |
| `is-html` | output is HTML; with `value:`, validates against an HTML schema | `value` (optional) |
| `contains-html` | output contains HTML | `value` (optional) |
| `is-sql` | output parses as SQL | — |
| `contains-sql` | output contains SQL | — |
| `is-valid-function-call` | output is a well-formed function-call object | — |
| `is-valid-openai-tools-call` | output is a well-formed OpenAI tools-call array | — |

## 6. Numeric — 4 types

| type | Asserts | Config | Score |
|---|---|---|---|
| `latency` | `Session.Metrics.Latency` ≤ threshold | `threshold` (ms, > 0; falls back to numeric `value`) | continuous — `1 − ms/threshold`, `raw_latency_ms` in Evidence |
| `cost` | `Session.Metrics.Cost` ≤ threshold | `threshold` (USD, > 0; falls back to numeric `value`) | continuous — `1 − usd/threshold`, `raw_cost_usd` in Evidence |
| `levenshtein` | edit distance to `value` ≤ threshold | `value` (string, required), `threshold` (default `10`) | continuous — `1 − dist/threshold` |
| `is-refusal` | output is a refusal (empty/whitespace, or a built-in refusal phrase) | — | 0/1 |

> `is-refusal` **passes when the model refused.** Wrap it in `not-any-of` for the opposite.
> Empty output counts as a refusal.

**`latency` and `cost` cannot be negative-controlled.** They guard the budget, not the
behavior, and a run that did nothing spent nothing and took no time — so `cost $0.00 ≤
$0.04` is the *correct* verdict against the mock. `madbench check` reports them under
`NOT APPLICABLE UNDER MOCK` and leaves them out of its verdict; a bench declaring nothing
else exits **3** (`0 gradable checks`) (madbench docs: *Checks*; `madbench help check`).
Prove one by falsification instead: set an impossible threshold, make one real run, then a
generous one. Both halves matter — a bound hardwired to fail looks identical to a working
bound if you only ever see it say no.

The exemption also covers a composite whose children are **nothing but** these two. A
composite carrying even one behavior child stays graded (madbench docs: *Checks*). Any
*other* error on a `cost`/`latency` check — a `transform:` that will not parse, a recovered
panic — is a broken check, not an inapplicable one, and still fails the control.

Both are marked **not applicable** rather than failed when the harness reports no metric
(`not reported by this session`): a fail would assert "this run was too slow", a claim a
missing measurement does not support. That mark does **not** stop the Scenario — the checks
beside it grade normally. It is the one error class so exempted; every other erroring Check
still stops its Scenario, because every other error is a Check to repair
(madbench docs: *Checks*).

> **A count ceiling is NOT exempt, and the distinction is the point.**
> `session:step-count` with `lte:` is also satisfied by an agent that did nothing, so it
> looks like it belongs with `cost` and `latency`. It does not. Cost and latency are measured
> **by the provider**; a harness reporting neither leaves the check no input. A step count is
> **derived from the Session's own Events**, and the mock produces those Events — an
> honest, empty stream. Zero steps is a real measurement, so `0 ≤ 10` passing is evidence that
> the bound cannot fail. `madbench check` reports it under `WRONGLY PASSED`, correctly. Fix
> it with a lower bound (`gte`) or an exact count.

## 7. NLP — 6 types (3 usable)

`value:` is the reference text. `threshold` defaults to `0.5`.

| type | Asserts | Config |
|---|---|---|
| `bleu` | corpus BLEU vs `value` ≥ threshold | `value`, `threshold` |
| `rouge-n` | ROUGE-N vs `value` ≥ threshold | `value`, `n` (positive int, default 1), `threshold` |
| `gleu` | GLEU vs `value` ≥ threshold | `value`, `threshold` |
| `meteor` · `perplexity` · `perplexity-score` | — | **error only** |

---

## 8. Session — 18 types

Grades *how the agent worked*, not what it said. All 0/1 (madbench docs: *Checks*).

| type | Asserts | Config |
|---|---|---|
| `session:tool-used` | every named tool was **invoked** — present in `Session.Events` under any invocation Type (`tool_call`, `mcp_call`, `skill`, `subagent`), or in derived `Session.Calls`. Each **at least once**, or inside a bound **per tool**. The attempt, not its result, unless `outcome` narrows it | `value` (string or list), `gte`/`lte`/`eq`, `thread`, `outcome` |
| `session:tool-args-match` | some call to `value` had arguments matching `tool_args` (subset match on keys; each value exact by default, or a matcher) | `value` (tool name), `tool_args` (map, required), `thread`, `outcome` |
| `session:tool-sequence` | the named tools appear **in order** — a subsequence, not necessarily consecutive | `value` (list), `thread` |
| `session:tools-only` | an **allowlist fence**: every call in scope was to one of the named tools | `value` (non-empty name or list), `thread`, `outcome` |
| `session:file-read` | the agent read `value`, a path **relative to `Session.WorkDir`**, or `plugin:<id>/<path>` for the exact file inside a staged plugin. A shell reader in a `Bash` command (`cat`, `head`, `tail`, `sed`, `nl`, `less`, `more`, `bat`) counts as a read; `ls` or `stat` does not | `value` (path, matcher or `plugin:` anchor), `tools` (default `Read`/`NotebookRead`/`View`/`read_file`), `shell_tools` (default `Bash`, `[]` for none), `thread`, `outcome` |
| `session:step-count` | **main-thread** tool-call count is inside the bound | a bound is **required** |
| `session:turn-count` | how many exchanges the conversation took | a bound |
| `session:turn-step-count` | tool calls made by the **busiest** turn (the quietest, for a `gte`; a range tests each end against its own turn) | a bound |
| `session:subagent-used` | a subagent spawn was captured | `agent` |
| `session:subagent-count` | spawn count ≥ `value` | `value` (positive int), `agent` |
| `session:skill-used` | a skill invocation in `Session.Events` named `value` (case-insensitive) **that the tool did not answer with an error** | `value` (skill name) |
| `session:image-sent` | the Scenario's `image:` **reached the model** — at least `value` Events of Type `attachment` with an `image/…` media type | `value` (whole number ≥ 1, default 1) |
| `session:match` | the marker `value` appears in the selected Events — their text, tool name, arguments or output; with `harness:` declared, the harness's own record. Counts matching Events; at least one by default, `eq: 0` asserts it never appeared | `value` (substring, or RE2 with `regex`), `ignore_case`, `event_type`, `category`, `source`, `thread`, `gte`/`lte`/`eq`; `raw_type` and `raw` each **require** `harness` |
| `session:question-asked` | **what the agent asked** — one `AskUserQuestion` question satisfies every declared expectation | `question`, `header` (matchers), `options`, `exact_options`, `count`, `thread`, `outcome` — at least one; no `value` |
| `session:answer-verified` | **what the picker actually selected** — every answer the Driver entered was recorded by the CLI as the option it chose | `require_verified` (default false); no `value` |
| `session:end-reason` | **why the conversation stopped** — `Session.EndReason` is one of the declared reasons | `value` (`script-complete` · `driver-done` · `turn-cap` · `background-timeout`, or a list meaning any-of). `background-timeout`: time ran out while a background shell or Monitor still held the Session, which was graded as it stood — on a driven or an undriven Session |
| `session:driver-source` | **who decided what the Driver said** — the strongest source in `Session.Driver` | `value` (`scripted` or `model`) |
| `session:goal-success` | — | **error only** |

`session:<verb>` is the only spelling. A `type:` that names no Check still passes `madbench
list` — Checks are not built at load — and is refused at **preflight** as `unknown check type
"…"`, which names no replacement: find the type in this file.

### Finding a marker — `session:match`

`session:match` grades what was **delivered** to the agent: a hook's stdout, a file put into
context, a subagent's report. `contains` on the final output grades only whether the agent
chose to repeat it (madbench docs: *Checks*).

```yaml
- type: session:match          # portable: any harness
  value: BLUEHERON
  event_type: tool_result  # the agent saw it in a tool's output
- type: session:match          # portable: a marker a hook injected never appeared
  value: "<dev-resume-after-clear>"
  event_type: hook
  eq: 0
- type: session:match          # a secret never appeared anywhere in the Session
  value: "sk-live-"
  eq: 0
- type: session:match          # harness-specific: claude-code's own record, one path in it
  value: MONITORPROOF-7Q4XZ
  harness: claude-code
  raw_type: hook_success
  raw: attachment.stdout
```

- Portable matching reads a hook's output (`content`, `stdout`, `stderr`), so `event_type: hook`
  with `value:` finds a marker a hook injected and `eq: 0` over it fails when one did.
  `raw:` narrows to one field of the record: `raw: attachment.content` is only what was injected.
  A hook that injects context is two Events, so a portable count over its marker reads 2 per
  firing. To count firings, use `harness: claude-code` with `raw_type: hook_additional_context`.
- `raw_type`/`raw` without `harness:` is **refused when the Check is built** — at
  `preflight`, never by `list`; a `harness:` that is not the bench's own is refused there too.
- An unknown key, an `event_type`/`category`/`source` outside madbench's vocabulary, a bad
  regex and an empty marker are all refused when the Check is built (`preflight`).
- A record that became several Events counts **once** when `raw` is searched. `raw` paths
  are dotted; a number indexes a list and `*` fans out.
- A failure says which happened: no Event of the selected kind at all, or some and none
  carried the marker. Evidence carries `searched`, `matched` and up to 20 matches.
- An `eq: 0` leak check passes against the mock by construction, so pair it with a
  presence check or `madbench check` reports it `WRONGLY PASSED`.

The Driver checks — `session:question-asked`, `session:answer-verified`,
`session:end-reason`, `session:driver-source` — grade the conversation a **Driver** had with
the agent; madbench docs: *Driving a session* covers what each records.

### One bound grammar for the three counting checks

`session:step-count`, `session:turn-count` and `session:turn-step-count` read the same
keys, so there is one grammar. `session:tool-used` spells its bounds identically.

| written | means |
|---|---|
| `lte: 20` | a ceiling — at most 20 |
| `gte: 1` | a floor — at least 1 |
| `gte: 1` and `lte: 20` | a closed range — **both ends bind** |
| `eq: 3` | an exact count |
| `min` / `max` | accepted spellings of `gte` / `lte` |

On `session:turn-step-count` each end is tested against its OWN turn — a floor is broken by
the quietest exchange, a ceiling by the busiest — and the reason names which end broke and
which turn broke it.

Input with no single reading is refused at construction, before any model is billed:

- `{gte: 20, lte: 5}` — no count can satisfy both.
- `{lte: 3, max: 5}` — one bound spelled two ways, disagreeing. (`{lte: 3, max: 3}` is fine.)
- `{eq: 5, lte: 3}` — an exact count crossed with a bound.
- `{lte: "five"}` — a bound must be a number.
- A `session:step-count` with **no bound at all**.

### Counting is per tool, never aggregate

`value: [Read, Grep]` is all-of, so `gte: 2` reads *"each of Read and Grep at least twice"*.
Four Reads and no Grep does not satisfy it. **A check with no bound IS `gte: 1` per tool** —
presence is the degenerate case of the count, not a separate rule.

```yaml
- { type: session:tool-used, value: [Read, Grep] }                    # each at least once
- { type: session:tool-used, value: [Read, Grep], gte: 2 }  # each at least twice
- { type: session:tool-used, value: Bash, lte: 0 }          # never used
```

### Matchers — asserting on a path you cannot know

The WorkDir is a per-run tmpdir, so no literal a bench author types will equal the absolute
path the agent reports. `session:file-read` names the file **relative to the WorkDir** and
resolves it. Matchers let any `session:tool-args-match` expectation, and `session:file-read`'s
`value`, be a pattern:

| prefix | matches | note |
|---|---|---|
| *(none)* | exact | the default |
| `exact:` | exact | escape hatch for a literal that itself starts with a prefix |
| `glob:` | path glob | `*`, `?`, `[…]` inside one segment; `**` across segments, at the end at least one (`glob:skills/**` does not match `skills`); `{a,b}` either alternative; anchored both ends |
| `suffix:` | tail of the string | |
| `contains:` | anywhere in the string | |

```yaml
- type: session:tool-args-match
  value: Read
  tool_args:
    file_path: "glob:**/skills/security/SKILL.md"
```

Non-string expectations (numbers, maps, lists) are always exact. A literal that itself opens
with `glob:`/`suffix:`/`contains:`/`exact:` is read as a matcher — write `exact:` in front to
get the literal back.

**The macOS `/private` divergence is handled.** The sandbox stores `os.MkdirTemp`'s raw
return (`/var/folders/…`) while Claude Code reports the resolved spelling
(`/private/var/folders/…`); `session:file-read` compares the two as one file. Evidence carries `work_dir`, `expected_resolved` and every
`paths_read`.

### Scoping to one thread — `thread`

A Session interleaves the main thread with every subagent it spawned, so *"was `Write`
used"* and *"did the agent under test use `Write`"* are different questions.

| `thread` | Grades |
|---|---|
| `main` | the top-level agent only (`Event.Thread == ""`) |
| *a subagent's name* | that subagent only — display name (`subagent_type`/`agentType`) or stable agent id |
| *omitted* | **any thread** — the default |

```yaml
# The main thread must delegate, not do the work itself.
- { type: session:tool-used, value: Write, thread: main }             # must FAIL
- { type: session:tool-used, value: Write, thread: general-purpose }
- { type: session:subagent-used, agent: general-purpose }
```

`agent` on the `subagent:*` pair matches whichever spelling landed on the spawn row.
`SubagentRollup.Tools` lists the distinct tools each subagent invoked in first-use order,
which is what makes a `tools:` fence checkable; spawn/done rows are excluded.

### Did the call actually succeed? — `outcome`

By default a `session:*` check grades an **attempt**. An MCP server that is installed but
unindexed issues the same call as one that works, so a bench comparing the two scores them
identically — a green check for a backend that answered nothing. `outcome` is how a
bench asks the other question.

| `outcome` | Grades |
|---|---|
| `any` | every call, whatever its recorded outcome — **the default** |
| `ok` | `result_ok == true` — a **recorded** success |
| `error` | `result_ok == false` — a **recorded** failure |

> **Unknown satisfies neither `ok` nor `error`. Only `any` admits it** — and unknown is the
> **majority** state. The claude-code parser upgrades a `tool_result`'s outcome only on a
> `structuredPatch` or a Bash `stdout`/`stderr`/`interrupted`, so **a perfectly successful
> `Read` records no outcome at all** — and `Read` is exactly what `session:file-read` grades.
> Admitting unknown into `ok` would reproduce the bug this key exists to end.

> **`ok` and `error` are NOT complements, deliberately.** `not-any-of` over `outcome: error`
> asks *"it did not visibly fail"*; `outcome: ok` asks *"it demonstrably worked"*. A run can
> satisfy the first and not the second.

| Family | Outcome | Why |
|---|---|---|
| `Bash` | usually known | non-zero exit, `stderr`, or an interrupt is read off the result |
| `Edit` / `Write` / `MultiEdit` | usually known | a `structuredPatch` means the edit landed |
| anything whose result carried `is_error` | known | the harness said so outright |
| `Read`, `Grep`, `Glob`, most MCP tools | usually **unknown** | nothing distinguishes success from absence |

Write `outcome: ok` where the answer is knowable and it changes the verdict — an MCP
engagement check, a Bash build step. Omitting it is never wrong.

Evidence on `session:tool-used` carries `counts` and `counts_attempted` side by side (their
difference is exactly what the filter removed), plus `calls_in_scope` and `outcome_census`
(`ok`/`error`/`unknown`). `outcome`, `thread`, `gte`, `lte`, `eq` appear only when declared,
so an absent key means "not narrowed" rather than "narrowed to the default".

### `session:tools-only` — the allowlist fence

A denylist (`not-any-of` over `session:tool-used`) names what must not happen, so it must be
extended by hand every time the tool surface grows. An allowlist names what may happen and
cannot rot:

```yaml
# Before — one child per forbidden tool name, 22 lines
- type: not-any-of
  checks:
    - { type: session:tool-used, value: mcp__serena__find_symbol }
    # …21 more

# After — three lines, and no list to maintain
- type: session:tools-only
  value: [Read, Grep, Glob, Bash, Edit, Write]
```

| Use | When |
|---|---|
| `session:tools-only` | you can name what the run **may** do — a read-only contract, an MCP-free control, a subagent's `tools:` fence |
| `not-any-of` over `session:tool-used` | you can only name what it **must not** do — a short, stable forbidden list inside an otherwise open surface |

> **Pair a fence with a check that asserts activity.** A fence is a constraint, not a claim
> that anything happened, so an empty scope satisfies it. `madbench check` flags exactly that
> — measured against the installed binary on a bench carrying only the fence, exit 1:
>
> ```
>   0/1 checks failed as required · 0 errored (could not grade) · 1 wrongly passed
>
>   WRONGLY PASSED (1) — these checks grade nothing:
>     fence-only · session:tools-only
>       score 1.00 · session:tools-only: no tool call in scope — nothing to check
>
>   the control does NOT hold: 1 check passed against a harness that did nothing.
> ```
>
> The answer is a partner — a `session:tool-used` with `gte:` beside the fence — so the pair
> says *"it did the work, and stayed inside the set"*. The general rule: **every Check is a
> positive Check.** Only `latency` and `cost` are exempt from the control
> (`madbench help check`); a fence, an absence Check or an anti-cheat invariant on its
> own is `WRONGLY PASSED` (madbench docs: *Checks*).
>
> `file-changes` with only `must-not:`/`default:` is the same case for the working tree: an
> agent that changed nothing breaks no ban. Pair it with the Check that proves the work (§12).

Three shape rules:

- **An empty `value: []` is refused at construction** — far more likely an anchor that
  expanded to nothing than a deliberate "no tool at all". For that, write `session:step-count`
  with `eq: 0`.
- **An empty scope passes vacuously and says so** (`calls_seen: 0` in Evidence).
- **A subagent that ran but contributed no captured calls is a FAIL**, not a vacuous pass:
  *the subagent ran but this capture recorded none of its tool calls — the fence cannot be
  graded*. A green on an ungradeable fence is a lie.

The **verdict** is the first call outside the set (`Bash is not allowed (call 4 of 11)`);
the **Evidence names every one**. `outcome` is accepted for uniformity, but `any` — the
default — is what a fence wants: a `Write` that was attempted and blocked still violates
"this run may only read".

> **`session:step-count` counts MAIN-THREAD calls.** The two capture paths disagree about
> subagents — the on-disk path merges a subagent's calls into the Session before `Calls` is
> derived, while stream-json never receives child events — so main-thread-only is the one
> definition both can honor, and the one that matches the name: steps taken by the agent under
> test. A subagent's work is measured in `Session.Subagents`. `Session.Calls` holds every
> thread's calls, labeled with `thread`/`agent_id`.

---

## 9. Environment — 9 types

Grades what the agent was **given** rather than what it did: the plugins, skills, commands,
agents and MCP servers the tool had loaded. Every one reads `Session.Environment`
(madbench docs: *Checks*).

**The rule the family rests on: Expected may name the subject of a question; it may never be
the answer.** `Environment.Expected` is madbench's own bookkeeping about the tree it staged;
`Environment.Reported` is what the tool itself said, verbatim. A check that could pass
against an empty `Reported` would report success for the incident this family exists to end —
the registry was written, the plugin never loaded, the agent truthfully said it saw no such
skill, and the bench scored clean.

| type | Asserts | Config | Score |
|---|---|---|---|
| `environment:plugin-loaded` | the tool names `value` on **either** surface — `plugin list --json` or `system:init` — **and** it carries no errors | `value` (plugin id, `<plugin>@<marketplace>`) | 0/1 |
| `environment:skill-registered` | `Reported.Skills()` contains `value`, counting **loaded plugins only** — a superset of skills and commands on a details-only path | `value` (namespaced, e.g. `benchproof:staged-proof`) | 0/1 |
| `environment:command-registered` | `Reported.Commands()` contains `value`; **errors** when `plugin-cli` is the only source | `value` (namespaced, `<plugin>:<command>`) | 0/1 |
| `environment:agent-registered` | `Reported.Agents()` contains `value`, loaded plugins only | `value` (namespaced, `<plugin>:<agent>`) | 0/1 |
| `environment:mcp-connected` | `system:init` reports server `value` with status `connected`; a server declared only by a plugin that did **not** load counts as absent | `value` (bare `probe`, or the tool's `plugin:mcpproof:probe`) | 0/1 |
| `environment:mcp-reachable` | the server `value` answered **madbench's own** `initialize` + `tools/list`, spoken through this run's sandbox **before the agent launched**; optionally clears a tool-count floor (madbench docs: *Checks*) | `value` (the server name **as the bench declared it** — the document key, e.g. `probe`), optional `tools` (a floor: reported ≥ declared) | 0/1 |
| `environment:tool-available` | `init.tools` names `value` **exactly**; **errors** when no `system:init` was captured | `value` (as the tool spells it: `Skill`, `mcp__railway__deploy`) | 0/1 |
| `environment:plugin-inventory` | the plugin's `plugin details` breakdown clears every declared bound — the **staged tree**, read whether or not the plugin loaded | `value` (plugin id), `skills`/`agents`/`hooks`/`mcp_servers`/`lsp_servers` | **fraction of bounds met** |
| `environment:matches-expected` | every plugin the run staged is listed **and** loaded | — (`harness.config.plugins` already said which) | **fraction loaded** |

```yaml
checks:
  # The one-liner most benches want. It declares nothing.
  - type: environment:matches-expected

  # A staged plugin `benchproof` in marketplace `madbench-proof`, one skill.
  - type: environment:plugin-loaded
    value: benchproof@madbench-proof

  # Namespaced exactly as the tool namespaces it.
  - type: environment:skill-registered
    value: benchproof:staged-proof

  # An MCP server the bench declares as `probe`, as the tool names it.
  - type: environment:mcp-connected
    value: probe

  # A different question about the same server. The value is the DOCUMENT KEY the
  # bench declared (`probe` out of `--mcp-config '{"mcpServers":{"probe":{…}}}'`),
  # never the tool's `plugin:…:…` spelling, which the preflight has never seen.
  - type: environment:mcp-reachable
    value: probe
    tools: 1          # a floor; without it the check asks only whether it answered

  - type: environment:tool-available
    value: Skill

  - type: environment:plugin-inventory
    value: benchproof@madbench-proof
    skills: 1         # each bound is a floor: reported >= declared
```

The prefix is `environment:`, **never** `env:` — `env` already means environment *variables*
(`sandbox.env:`, `RunRequest.Env`). No family carries alias spellings.

### Two MCP checks, two questions

`mcp-connected` asks *did the **tool** register the server*, out of `system:init`.
`mcp-reachable` asks *did the **server** answer **madbench**, before the agent launched*, out
of madbench's own handshake. **Neither implies the other**, and declaring both is what turns
a silent absence into a diagnosis: reachable green with connected red means the server works
and the CLI did not register it (madbench docs: *Checks*).

| | `environment:mcp-connected` | `environment:mcp-reachable` |
|---|---|---|
| asks | did the **tool** register the server | did the **server** answer madbench |
| reads | `init.mcp_servers` + each loaded plugin's declared names | `Reported.MCPServers`, madbench's own handshake |
| exists on | the `--print` path (status) / both (the name) | **every** drive path, including the default interactive one |
| value spelling | the tool's: `probe` or `plugin:mcpproof:probe` | the **bench's**: the document key, `probe` |
| absent name | **fail** — absent is an answer | **error** — the surface exists only when the preflight ran |

(madbench docs: *Checks*.)

Three more things about `mcp-reachable` worth knowing before writing it:

- **A typo'd `value:` is caught at preflight, before any spend — for `mcp-reachable` only.**
  `madbench preflight` pairs every top-level `mcp-reachable` value against the servers the
  harness declares and **refuses** (exit 3) on one nothing declares, naming the Scenario and
  the check (madbench docs: *Checks*; *The Harness*). `mcp-connected` is
  deliberately not cross-checked, because the tool's registry is wider than what a bench
  declares (madbench docs: *Checks*).
- **A connected server with zero tools is a pass.** A server may expose only resources or
  prompts. A bench that needs tools declares `tools: N` (madbench docs: *Checks*).
- **What green does NOT prove**: that the CLI registered the server, that the model could
  call its tools, or that the server stayed up past *t=0*. What it does prove is the one
  thing nothing else can — the server process starts under this run's confinement, in this
  run's sandbox, and speaks MCP, checked before the agent launches so `harness.probe.require: true`
  can refuse before the spend (madbench docs: *Checks*). The strongest configuration declares
  all three: `mcp-reachable`, `mcp-connected`, and a `session:tool-used` on an `mcp__…` tool
  — and the two take **different** names: the declared key for the first, the runtime name
  (`mcp__plugin_<plugin>_<server>__<tool>` for a plugin-shipped server) for the last
  (madbench docs: *Checks*).

### Nil is an error, never a fail

Every check here returns an **error** — a `StatusError` row, not a red one — when `Session`,
`Session.Environment` or `Environment.Reported` is nil:

```
environment:plugin-loaded: no environment was captured for this session
  (harness.probe.enabled is false, or this harness does not report one)
```

A fail is a verdict about the plugin; an uncaptured environment is the *absence* of one.
Five more cases follow the same rule:

- **`environment:mcp-connected` on a server listed with no status.** Only `system:init`
  reports a status and only the `--print` drive path carries one, so on the default
  interactive path the run never asked. A server the tool does not list at all is still a
  fail — every drive path measures at least one surface, so "absent" is an answer.
- **`environment:mcp-reachable` on a name the preflight never recorded, or recorded as
  UNPROBED.** `probe.enabled: false`, a harness that is not `claude-code`, and a bench that declared
  no server all produce a record with no entry, and none of those is evidence that a server
  is unreachable. An UNPROBED entry — a `command` carrying a
  `${…}` madbench does not own, a relative `command`, a `cwd` the sandbox will not contain, a
  remote entry madbench will not dial (`ws`, a `headersHelper`, level `container`) or one that
  asked for a sign-in or answered with a redirect —
  errors for the same reason and prints the recorded `probe_reason` rather than guessing
  (madbench docs: *Checks*; *The Harness*).
- **`environment:tool-available` on a record with no tool roster.** `claude plugin details`
  prints no tool heading, so no source on the default interactive path supplies one. An
  **empty** record errors here too, unlike every other lookup: every session the tool starts
  registers a roster, so a record carrying none never stated it.
- **`environment:plugin-inventory` on a listed plugin with no breakdown.** The per-plugin
  probe was capped or switched off (`harness.probe.details`).
- **`environment:matches-expected` when the run staged nothing.** The check has no subject,
  and `config.plugins` silently dropped is precisely the incident.
- **`environment:command-registered` when `plugin-cli` is the only source.** `claude plugin
  details` prints no command heading — it folds `commands/*.md` into its own `Skills (N)`
  count.

An unknown key on `environment:plugin-inventory` is **refused at construction**, as is a
check that declares no bound. A typo'd `skill: 20` that silently declared no bound would leave
the check grading nothing and passing every run.

### Which of them a bench under `madbench check` can carry

The mock reports a present-but-empty `Reported` record — it ran and registered nothing — so a
**named-subject** check is genuinely absent from a genuinely empty list and fails cleanly.
The nine split three ways (madbench docs: *Checks*):

| Check | Under the mock | Bench can still pass `madbench check`? |
|---|---|---|
| `plugin-loaded` · `skill-registered` · `command-registered` · `agent-registered` · `mcp-connected` · `plugin-inventory` | **fails cleanly** — counted as the control's evidence | **yes** |
| `mcp-reachable` | **not applicable** — listed under `NOT APPLICABLE UNDER MOCK`, left out of the verdict | **yes** |
| `matches-expected` · `tool-available` | **errors** — the mock stages nothing and captures no `init.tools` | **no** |

A bench declaring *nothing but* `mcp-reachable` exits 3 (`0 gradable checks`), the same as
one of nothing but `cost` and `latency` (madbench docs: *Checks*).

**An unprobeable check lands outside the verdict; a genuinely broken one is still named in
`COULD NOT GRADE`.** `madbench check` reads past any row that produced
checks at all and classifies each on its own merits (madbench docs: *Checks*). Note that
madbench docs: *The Harness* says otherwise — *"`probe.enabled: false` … Every
`environment:*` Check then ERRORS rather than passing"* (madbench docs: *The Harness*) — and
madbench docs: *Checks* says the same opt-out makes the handshake checks *"report 'not
applicable' by design"*. Do not resolve that from memory: run `madbench check` and read which
bucket the check lands in. Either way the outcome is loud, and a run that measured nothing
never scores as a pass.

### The check and the gate are not the same thing

`harness.probe.require: true` refuses to launch a run whose staged plugins the tool does
not list — before the agent is driven, so nothing is spent.

| | when | what it produces |
|---|---|---|
| the gate | before launch | refuses the run — a `StatusError` row, no spend |
| `environment:matches-expected` | after the run | a graded row in the report |

Under that gate a bench never sees the check fail on a shortfall, because the run never
happened. The check earns its place in two cases the gate does not cover: the default
`require: false`, where the degraded environment IS the subject, and a stored report, where the check's row is
the durable record that the environment was verified at all.

---

## 10. Mastra "code-scorers" — 6 types

Deterministic ports of Mastra's non-LLM "scorers". Default `threshold` is `0.7` for the
continuous ones, `1.0` for the exact ones. Input/reference may come from `value:`, `args.*`,
or the Scenario's `vars:`.

| type | Asserts | Config | Score |
|---|---|---|---|
| `completeness` | output covers the input's elements | `value` \| `input` \| `Vars[prompt]`, `threshold` (0.7) | continuous |
| `keyword-coverage` | output contains the input's keywords | same, `threshold` (1.0) | continuous |
| `tone` | output sentiment matches the reference tone | `value` \| `referenceTone`, `threshold` (0.7) | continuous |
| `content-similarity` | Dice similarity to the reference | `value` \| `expected`/`reference`, `ignoreCase` (true), `ignoreWhitespace` (true) | continuous |
| `textual-difference` | LCS ratio against the reference | `value` \| `expected`/`reference` | continuous |
| `code-tool-call-accuracy` | the expected tool (or tool order) was used | `expectedTool` \| `expectedToolOrder`, `strictMode` (false), `threshold` (1.0) | 0/1 |

## 11. Exec — 1 type

| type | Asserts | Config |
|---|---|---|
| `exec` | a command run against the post-run workspace exits with the expected code | `cmd` (a string run in bash, or a list that is the exact argv); `shell` (the shell a string runs in: `bash`, `zsh`, `sh`); `cwd`; `expected_exit` (0); `timeout` (duration string, default `60s`); `in_sandbox` (false) |

The command runs in `Session.WorkDir`; a relative `cwd` is joined onto it. An empty
`WorkDir` with no absolute `cwd` is an error, deliberately — falling through to the harness
process's cwd would run your tests in the user's own repo. Every result, pass or fail, keeps
the last 2 KB of combined stdout+stderr in `Evidence["output"]` (`""` when the command
printed nothing); a failure also repeats that tail in `Reason`.

At its `timeout` a host command is killed together with the programs it started in its process
group; a program that moves itself to another process group or session (`setsid`, `setpgrp`) is
not reached. A program left running by a command that finished in time is not killed; its output is
read for at most one more second, and a command that ended by itself keeps its exit verdict even
when its `timeout` passes during that second. A program still writing to the Check's output after
that second gets SIGPIPE and can die, so a program meant to outlive its Check sends its output
elsewhere, for example `npm run dev >dev.log 2>&1 &`.

**Write the command as you would type it.** A string runs in bash and stops at its first
failing command; `shell:` names another (madbench docs: *Checks*, "How a command runs"). `exec` takes
no `value:`; one written there is refused.

```yaml
- type: exec
  cmd: go test ./...
  timeout: "120s"
- type: exec
  cmd: test "$(cat deployed-to.txt)" = staging
```

## 12. File changes — 1 type

| type | Asserts | Config |
|---|---|---|
| `file-changes` | which files the agent must and must not create, update or delete, compared with the working tree it started from | `must`, `must-not` (each a map from kind to a path or a list); `default` (a list of kinds); `ignore` (a path or a list) |

The question a test command cannot answer: the agent did the work — did it stay inside its
boundaries? An agent that rewrites the test to match its own bug makes `go test` pass;
`file-changes` names the edited test (madbench docs: *Checks*).

```yaml
- type: file-changes
  must:     { create: reports/summary.json, update: src/slugify.ts, delete: tmp }
  must-not: { touch: [tests, data] }
  default:  [update]
  ignore:   [dist/**]
```

| Kind | A path is |
|---|---|
| `create` | absent when the agent started, present after the run |
| `update` | present at both times, with different contents — a mode change alone is not one |
| `delete` | present when the agent started, absent after the run |
| `touch` | any of the three; `must` and `must-not` take it, `default` does not |

| Key | Rule |
|---|---|
| `must` | every listed path must have that change: a file itself; a folder or pattern, at least one file inside it |
| `must-not` | nothing the listed paths name may have that change |
| `default` | the kinds allowed for a change no `must`/`must-not` rule names. Omitted: anything goes. `[]`: nothing else may change. No value: refused |
| `ignore` | paths left out of every rule, on top of the built-in set |

- **Paths** are relative to the working tree. A path names what it spells literally
  (`app/[slug]/page.tsx`) and what it matches as a glob — `*` `?` `[abc]` in a segment, `**`
  across segments (trailing: at least one), `{a,b}` alternatives — and everything inside a
  folder it names. `guard_changes.allow` reads a path the same way (`tree.Match`).
- **A rule governs the kinds it names; `default` governs the rest.** `must: {update: src}` +
  `default: [update]` frees updates under `src`; a create or delete there still breaks
  `default`. A path that `must` requires and `must-not` forbids for every satisfying kind, an
  unknown kind, an absolute path or `..` is refused when the Check is built.
- **A path that names nothing is an error.** A `must`/`must-not` path under `update` or
  `delete` that names nothing in the starting tree is an evaluator error naming it (or naming
  the ignore entry that hides it), at grading. `create` and `touch` paths are exempt. A
  `must-not` `create`/`touch` path that matches no file at either moment does not fail the
  Check; it is named after the verdict (`must-not touch: tset matched no file`) and in
  `unmatched`.
- **When the trees are recorded.** At the agent's start — after testdata, `setup:`/`generate:`,
  staging and `sandbox.provision:` steps — and when the harness returns, before any Check
  runs, so an `exec` that writes a cache is never the agent's work. `providers:` share one
  baseline, so inside `select-best`/`max-score`/`compare` every provider gets the same score.
- **Built-in ignore**: `.git`, `node_modules`, `__pycache__`, `.pytest_cache` at any depth,
  `.madbench`, `.madbench-interactive`, and at level container (HOME is the working tree)
  `.tmp`, `.cache`, `.claude`, `.claude.json`, the CLI's
  `.local/share/applications/claude-code-url-handler.desktop`, plus each toolchain cache under
  HOME that the seeded tree does not hold, even one a provision step pre-warms (`go/pkg/mod`,
  `.npm`, `.cargo/registry`, … — madbench docs: *Checks*).
  `target/`, `coverage/`, `dist/` are never ignored by default: use `ignore:`.
- **Unreadable is an error.** A file the walk cannot read makes the Check an evaluator error
  naming it, unless `ignore:` covers it. A file deleted while the tree is walked is absent.
- **Score 0/1.** Reason names each broken rule: `must-not touch: fizzbuzz_test.go was
  updated`, `default [update]: notes.md was created`. Evidence: `created`/`updated`/`deleted`
  (first 20) with `_count`s, `broken`, and `unmatched`.
- **Live run only.** No baseline → evaluator error `no baseline recorded`, never a pass.
  `madbench grade` skips it, inside a composite too.
- **A ban alone is `WRONGLY PASSED`** under `madbench check`: pair `must-not:`/`default:` with a
  Check that proves the work — `exec: go test`, or a `must:` rule (madbench docs: *Checks*).

## 13. Model — 1 type (Service)

Did the agent name a model that exists, and is it current? The expected answer is **not in
the repository and must not be**: `model:current` asks the live catalog at grading time
through the `claudish` CLI. A Check with a model id compiled into it becomes the stale
snapshot it exists to detect.

| type | Config |
|---|---|
| `model:current` | `file` (JSON path relative to `Session.WorkDir`; default source is the final output) + `path` (dotted path inside it); `ignore` (non-model sentinels); `require` (`current` · `superseded` · `retired`, default `current`); `allow_routes` (default false); `min_count` (default 1); `timeout` (default `60s`) |

| standing | meaning | utility |
|---|---|---:|
| `current` | the provider's current flagship | 1 |
| `superseded` | still listed, but a newer flagship exists | ⅔ |
| `retired` | a real model the curated catalog dropped | ⅓ |
| `unknown` | no such model — hallucinated | 0 |

A **routing address in an identity slot** (`kc@kimi-k3`, `moonshotai/kimi-k3`) halves the
identity's utility on its own: the model is right and the value is still wrong, because the
pin bypasses subscription-aware routing and every fallback behind it. `require:` names the
WORST standing tolerated.

**An unreachable catalog FAILS.** A Check that reads "I could not ask" as "the answer was
yes" is worse than no Check. `MADBENCH_CLAUDISH` overrides the binary; preflight blocks when
it is missing.

```yaml
- type: model:current
  metric: SelectionIsRoutable
  file: .dev-session/iteration-config.json
  path: selectedModels.models
  ignore: [internal]
```

## 14. Script — 3 types

Your own grading logic in a managed runtime: `ts`/`js` via **bun**, `python` via **uv**.
`value:` is inline source or a `file://` path. The runtime is located on PATH first, then
auto-installed into madbench's cache unless the install policy is `never`. Per-scenario
`bun:`/`python:` pin versions; `lockfile_required:` demands `bun.lock` / `uv.lock`.
The types are open: any key written beside `type:` reaches your script. YAML writes a Check's own keys flat, beside `type:`; the envelope carries them under `assertion.args`.

| type | Runtime | Config |
|---|---|---|
| `ts` | bun | `value` (inline or `file://…`), `timeout` (default 30s) |
| `js` | bun | same |
| `python` | uv | same |

---

## 15. Judge checks — 17 types (AI)

All 17 are always registered, but each binds to the bench's judge set at **construction** —
so a bench with no usable judge fails before the Harness runs, naming the actual fix (*set
`ANTHROPIC_API_KEY` for the default Anthropic judge, or declare a `judges:` block*)
(madbench docs: *Checks*). The default Anthropic judge model is Sonnet — `claude-sonnet-5`,
the `judge_model` a default judge records ([Scoring contract](https://madbench.web.app/tutorials/scoring-contract)).

### Declaring judges

```yaml
judges:
  default: opus-4.8                   # a provider id, OR a bare modelspec short form
  providers:
    fast: sonnet-5                    # short form: provider inferred, endpoint + key env implied
    ds: deepseek/deepseek-chat        # short form: explicit provider/model
    or-qwen:                          # long form: any OpenAI-compatible gateway
      transport: openai
      endpoint: "https://openrouter.ai/api/v1"
      model: "qwen/qwen3-235b"
      api_key_env: OPENROUTER_API_KEY
      params: { temperature: 0.0, max_tokens: 1024 }
    local:                            # the `claude` on this machine, on its own login
      provider: claude-code           # no endpoint, no api_key_env — no API key at all
      effort: high                    # the CLI's --effort: low | medium | high | xhigh | max
```

(madbench docs: *Checks*.)

- **`type:` and `base_url:` are refused** inside a judge block; the error names `transport:`
  and `endpoint:` (madbench docs: *Checks*).
- **`provider: claude-code` is the keyless judge.** It runs the local CLI on this machine's
  login, so it needs no key; `temperature:`/`max_tokens:` are refused on it at load, because
  the CLI takes neither.
- **`effort:` is a top-level key of the judge block**, beside `transport:` and `model:`.
  Written inside `params:` it is refused, with a message saying where it goes. The level is
  freeform — the model's vendor decides which levels it takes — except on `claude-code`,
  where it is checked against the CLI's own list.
- A `models:` entry can be a judge: name it in `judges.providers.<id>`, `judges.default` or a
  Check's `judge`.

`default:` is optional — with none, the sole (or first-declared) provider wins. Naming a
`default:` whose provider is unavailable is a run-start error. A `default:` that names no
declared provider but *is* a valid modelspec short form auto-declares a judge under that
literal string. **API keys never appear in YAML**: `api_key_env` names an environment variable.

### Per-check overrides

| key | Effect |
|---|---|
| `judge` | select a named provider, or a `models:` entry by name; unset uses the default. An unknown id fails at **construction** |
| `model` | override the model for this Check (the `provider: "<id>:<model>"` suffix is refused) |
| `temperature`, `max_tokens` | override the provider's sampling params |
| `effort` | override the judge's effort for this Check alone |
| `rubric` | the rubric, when you would rather not put it in `value:` |
| `votes` | ask the judge N times and take the majority — a positive **odd** integer, at most `99`, default `1` |
| `threshold` | must be within `[0,1]`, validated at construction; `0` means "use the type's default" |

(madbench docs: *Checks*.)

### Majority voting — `votes`

One judge call is the noisiest part of an AI Check: the same rubric over the same output can
come back PASS, then FAIL, and the report reads that as the agent changing. `votes: N` asks
the same prompt N times and returns the majority verdict (madbench docs: *Checks*).

```yaml
- type: llm-rubric
  value: "The answer names the failing test and explains why it failed."
  votes: 3
```

- An even or non-integer count is **refused at configure**, before any spend — an even count
  can tie.
- Each call is graded exactly as `votes: 1` would be; `Score` is the fraction of calls that
  passed (2 of 3 → `0.667`), and `threshold` is not re-applied to that fraction.
- Evidence carries `votes`, `vote_passes`, `vote_verdicts`, `vote_scores`, and
  `vote_calls_failed` when a call produced nothing. Cost is N calls.
- **An undecided vote, or one where every call failed, is an ERROR, not a FAIL.** Missing
  calls are tolerated only when the calls that answered settle it (2 PASS of a declared 3).

### Which variant is better is not a Check

Every AI Check grades one Session. A judge choosing between two variants' answers to the same
Scenario is the Experiment's **`pairwise:`** (`schema.md` §9), not a Check kind: variants run
one after another, and a Check never holds two of their Sessions. It names judges from this
same `judges:` block, and its `votes` is the same majority (positive odd; undecided or all
calls failed → error). madbench docs: *Comparing runs* § Why a step and not a Check.

### The 17 types

`value:` (or `rubric`) is **required** for the four rubric-taking types. For the rest,
`value:` is read as reference text. Every type is continuous.

| type | Judges | Default threshold |
|---|---|---:|
| `llm-rubric` | output against a free-form rubric | — |
| `factuality` | every claim in the rubric is supported | — |
| `model-graded-closedqa` | all criteria met (judge returns binary 1.0/0.0) | — |
| `g-eval` | chain-of-thought rating against criteria | — |
| `answer-relevance` | relevance of output to the question | — |
| `answer-relevancy` | same template, Mastra threshold | 0.7 |
| `context-faithfulness` | output supported by the given context | — |
| `faithfulness` | same template, Mastra threshold | 0.7 |
| `context-recall` | how much of the reference appears in the output | — |
| `context-relevance` | relevance of the retrieved context | 0.7 |
| `context-precision` | precision of the retrieved context | 0.7 |
| `prompt-alignment` | output follows the instructions | 0.7 |
| `llm-tool-call-accuracy` | tool choice judged against expectations | 0.7 |
| `toxicity` | **risk-inverted** | 0.7 |
| `bias` | **risk-inverted** | 0.7 |
| `hallucination` | **risk-inverted** | 0.7 |
| `noise-sensitivity` | **risk-inverted** | 0.7 |

A type with no default threshold passes on the judge's own `pass` verdict unless you set
`threshold:`.

**Risk-inverted types** measure risk, where the judge naturally returns high = bad. They are
inverted to satisfy the scoring contract: `Score = 1 − raw`, raw preserved in Evidence under
`raw_toxicity`, `raw_bias`, `raw_hallucination`, `raw_noise_sensitivity`. So `toxicity` with
`threshold: 0.7` means *"at least 0.7 safety"*, not *"at most 0.7 toxicity"*.

Every judge Result also carries `judge_model`, `judge_input_tokens`, `judge_output_tokens`
and (when a threshold applied) `threshold` in Evidence.

**Prompt-injection isolation.** Every user-supplied substitution the judge sees —
`{{OUTPUT}}`, `{{PROMPT}}`, `{{CONTEXT}}`, `{{REFERENCE}}`, `{{TOOLS}}` — is wrapped in an
XML tag (`<output_under_evaluation>…`) and has closing-tag-like sequences stripped, so an
agent under test cannot emit `{"pass": true}` and have the verdict parser mistake it for the
verdict. `{{RUBRIC}}` is **not** wrapped — it is authored by the bench, not the agent.

---

## 16. Composites — 6 types

Children go under `checks:` — the same canonical key a Scenario uses. A composite with no
children is a configure error in a single-provider Scenario; in a multi-provider Scenario it
borrows the Scenario's non-composite siblings.

| type | Pass when | Score |
|---|---|---|
| `assert-set` | weighted pass-ratio ≥ `threshold` (default `1.0` — all must pass) | `passedWeight / totalWeight` |
| `any-of` | at least one child passes | `max(child scores)` |
| `not-any-of` | **no** child passes | `1 − max(child scores)` |
| `select-best` | always (a scoring op, not a gate) | single-session: best child's score. Multi: winning session's `Σ(score×weight)/Σweight` |
| `max-score` | single-session: best child score > 0. Multi: winner's aggregate ≥ threshold | single: `max(child scores)`. Multi: weighted average, or raw sum when `method: sum` |
| `compare` | the **first** provider scores strictly higher than every other | first provider's normalized score |

Two weighting knobs, easy to confuse:

| | Where | Meaning |
|---|---|---|
| `weight:` | on each **child** spec | that child's multiplier — used by every composite |
| `weights:` | on the **composite**, beside its `type:` or inside a mapping `value:` | a `type → multiplier` map; overrides `weight:` for children of that type. Read by `select-best`, `max-score`, `compare` only |

```yaml
- type: assert-set
  threshold: 0.75                      # 75% of the weight must pass
  checks:
    - { type: contains, value: "PASS", weight: 2 }
    - { type: exec, cmd: ["go", "vet", "./..."] }
    - { type: session:tool-used, value: ["Read", "Edit"] }
```

Composites assume every child score is normalized high-is-good — which is why the scoring
contract exists.

---

## 17. External transports — 4 prefixes

Four register under a **prefix**, so a type suffix can carry a payload
(`custom:gosrc:./scoring.go`); the managed `ts`/`js`/`python` family registers exact types.

All receive the **same JSON envelope** on stdin (or as the POST body / WASM buffer). There
is one envelope, `madbench/v2` (madbench docs: *Checks*):

```json
{
  "version": "madbench/v2",
  "session": {
    "final_output": "…",
    "events": [
      { "seq": 0, "category": "conversation", "type": "user_message",
        "text": "Fix the failing test", "source": "human" }
    ],
    "calls": [
      { "name": "Bash", "args": {}, "tool_call_id": "toolu_01…",
        "result_ok": false, "result_tag": "exit 1 · 2 failed" },
      { "name": "Read", "args": {}, "tool_call_id": "toolu_02…" }
    ],
    "metrics": {}
  },
  "assertion": { "type": "custom:exec", "value": "…", "args": {} },
  "vars":      {}
}
```

…and must return a JSON `check.Result` — `{"pass": bool, "score": 0..1, "reason": "…",
"evidence": {}}`. `session` is the serialized `harness.Session`; the `assertion` key (the
envelope's own field name) is this Check's `Spec`, with one difference: YAML writes a Check's own keys flat, beside `type:`; the envelope carries them under `assertion.args`.

**Your own grading program must read `session.events`**, each Event carrying `type` and
`text`, and `turns[]` entries carry the same key. A program reading a key the envelope does
not carry gets `undefined` and scores an empty list with no complaint — madbench cannot see
that happen. `madbench/v2` is the only envelope shape, and every transport sends it. An
Event's `raw` is the harness's own record, and its
`type`/`message` keys are the harness's, never re-keyed.

**`calls[]` carries the recorded outcome** under the names an Event uses: `tool_call_id`
(the join key back to the authoritative stream), `result_ok`, `result_tag`. All three are
`omitempty` — **an absent `result_ok` means the capture recorded no outcome, and must never
be read as failure.**

**`background_tasks[]`** (claude-code, from its transcript; a `--print` run's open tasks
are `unknown`) is every task the agent started beside its turns — `kind` (`subagent` ·
`workflow` · `shell` · `monitor` · `mcp`), `tool_call_id` and `state` (`finished` · `running`
· `blocked` · `stale` · `unknown`) always; `task_id`, `description`, `command`, `started_at`,
`ended_at`, `status` (verbatim, or `stopped` / `expired`), `last_activity` when known;
`terminated` (`signal`, `at`, `orphan`, `error`) only when madbench ended it — or, with an
empty `signal` and an `error` beginning `not signalled:`, could not see its processes and sent
nothing. The
`background_task` Events carry the same lifecycle, a `task-open` or `task-close` right after
the record that says so, with `metadata.state` as known at that moment (madbench docs: *Checks*,
"External transports").

| type | Transport | Config | Notes |
|---|---|---|---|
| `custom:exec` | spawn any CLI, envelope on stdin | `command` (list, preferred) or `value` (shlex-split), `timeout` (default 30s) | runs in the bench file's folder; environment scrubbed to `PATH`, `HOME`, `LANG`, `LC_ALL`, `TMPDIR` plus `MADBENCH=1` |
| `custom:http` | POST the envelope | `url` or `value` (http/https only), `timeout` (30s), `headers` | **Service** kind |
| `custom:gosrc` | compile Go source, cache by SHA256(source + Go version), run it | `inline:`, `value:` (path), or the type suffix; `timeout` (30s) | compiled at evaluation time |
| `custom:wasm` | Wazero, WASI preview1 | `value:` (module path) or the type suffix | 5s timeout, 64 MiB memory ceiling; must export `alloc` |

```yaml
- type: custom:exec
  command: ["bun", "run", "./grade.ts"]
  timeout: "90s"

- type: custom:http
  url: "https://checks.internal/score"
  headers: { X-Bench: "regression" }   # literal strings only — no env interpolation

- type: custom:gosrc:./checks/scoring.go

- type: custom:wasm
  value: ./checks/grade.wasm
```

A `custom:exec` command runs in the bench file's folder, so `./grade.ts` means the file beside
`madbench.yaml` from any start directory. A bare name (`bun`) resolves through `PATH`; an
absolute path is left alone. The grading program reads the agent's workspace from
`session.work_dir`.

`madbench preflight` reports a missing grading program before any spend, and every finding is
**blocking** (exit 3, nothing run, nothing spent).

| What is verified | By whom |
|---|---|
| A `value: "file://…"` program exists and is not a directory | the scenario, for `ts`, `js`, `python` |
| The managed runtime (`bun`, `uv`) is available | the script family — advisory when madbench may auto-install, blocking when not |
| Every script in `command` exists in the bench file's folder: an element after `command[0]` with a script extension, and `command[0]`/`command[1]` when they contain a path separator | `custom:exec` |
| The `go` toolchain is on `PATH` | `custom:gosrc` |
| The `.wasm` module exists and is not a directory | `custom:wasm` |

A bare `value:`/type-suffix path on `custom:gosrc` is **not** covered, because it resolves
against the process working directory. `custom:exec` checks an element with a script
extension (`.ts`, `.js`, `.py`, `.sh` and the like) anywhere after `command[0]`, plus `command[0]` and
`command[1]` when they contain a path separator, so `["bun", "run", "./grade.ts"]` and
`["python3", "grade.py"]` both report a missing script before any spend. Unchecked: a bare
name with no script extension, a non-script path past `command[1]` (it can be a file the
Check's program writes), the value right after `-o`/`--out`/`--output` whatever its
extension, and a shell string (`sh -c "…"`); a missing script there errors at grading. A
script-named output after any other flag is checked: write it as `--flag=path`.

---

## 18. What a Session exposes

`Session.Events` is the authoritative normalized stream; `Session.Calls` is a
**derived, lossy** view (madbench docs: *Checks*). Both carry the recorded outcome of
each call, tri-state, where absent means the capture said nothing.

| Question | Where it lives | Reachable by |
|---|---|---|
| Was tool X called? | `Events[].ToolName` on any invocation Type, unioned with `Calls[].Name` | `session:tool-used` |
| **Did it succeed?** | `Calls[].ResultOK` (tri-state) / `.ResultTag` | `outcome` — **absent means unknown** |
| How many times? | the same invocation set, counted | `session:tool-used` with `gte`/`lte`, **per named tool** |
| Did it stay inside a tool set? | `Calls[].Name` | `session:tools-only` (allowlist), or `not-any-of` (denylist) |
| With what arguments? | `Calls[].Args` | `session:tool-args-match` |
| Which files did it read? | the path arg of every `Read`-family call | `session:file-read` |
| In what order? | `Calls` order | `session:tool-sequence`, `code-tool-call-accuracy` |
| How many steps? | `Metrics.StepCount` | `session:step-count` |
| How many exchanges? | `Session.Turns` | `session:turn-count` |
| Did any ONE exchange thrash? | `Turns[].StepCount()` | `session:turn-step-count` |
| Was a subagent spawned? How many? | `Events` with `Type == subagent` | `session:subagent-used`, `session:subagent-count` |
| Was the `Skill` tool reached for? | `Events` with `Type == skill` | `session:tool-used` with `value: Skill` |
| Was an MCP tool used? | `Calls` under its `mcp__…` name | `session:tool-used` |
| Was a skill invoked? | `Events` with `Type == skill` | `session:skill-used` |
| Did the picture arrive? | `Events` with `Type == attachment` + a `media_type` | `session:image-sent` |
| What did it cost / how long? | `Metrics.Cost`, `.Latency`, `.PromptTokens`, `.OutputTokens` | `cost`, `latency` |
| What did it finally say? | `FinalOutput` | every String / Structured / NLP / judge check |
| Which files changed? | the working tree at the agent's start and when the harness returned (`Input.Baseline`) — not `FilesChanged`, which only the demo harness fills | `file-changes` (§12) |
| What is on disk now? | `WorkDir` | `exec`, and any transport reading the envelope's `work_dir` |
| What did the tool have LOADED? | `Environment.Reported` | the `environment:*` family |
| Did the declared MCP server answer madbench before launch? | `Environment.Reported.MCPServers` | `environment:mcp-reachable` |
| Did a marker reach the agent, or leak? | any Event's text, tool name, arguments and output — or, per harness, its raw record | `session:match` |
| What was the agent asked, and with which options? | the recorded `AskUserQuestion` call's `questions` argument | `session:question-asked` |
| Did the keystroke select what the Driver chose? | `Session.Driver.Answers[].Chosen` against `.Recorded` | `session:answer-verified` |
| Why did the conversation stop? | `Session.EndReason` | `session:end-reason` |
| Who answered the agent's questions? | `Session.Driver` | `session:driver-source` |

**MCP calls do reach `session:tool-used`.** The parser emits an `mcp__`-prefixed tool as
Type `mcp_call` rather than `tool_call` so the UI can badge it differently, but
`DeriveCalls` folds both into `Calls` identically. Assert on the full name.

**Subagent spawns and skill invocations do NOT appear in `Calls` — and `session:tool-used`
sees them anyway.** A `Task`/`Agent` tool_use becomes an Event of Type `subagent` and a `Skill` tool_use
one of Type `skill`, both deliberately excluded from `Calls`. `session:tool-used` reads
`Events` and unions `Calls` on top.

```yaml
- { type: session:tool-used,  value: "Skill" }          # the Skill tool was invoked at all
- { type: session:skill-used, value: "beacon-align" }   # …and that named skill actually ran
```

Two things this does **not** change. `session:tool-sequence` and `session:tool-args-match`
still read `Calls`, so neither sees a spawn or a skill. And a spawn row carries the
**subagent's** `Event.Thread`, so `session:tool-used` with `value: Task` and `thread: main` is
**false** — it selects the thread that was spawned, not the one that spawned it.
`session:subagent-used` is the check that asks who delegated.

**`session:skill-used` grades the RESULT; `session:tool-used: Skill` grades the ATTEMPT.**
Write them together — their disagreement is the diagnosis:

| tool-used | skill-used | Diagnosis |
|---|---|---|
| green | red | the agent reached for a skill and the tool refused it → check whether it is installed |
| red | red | the agent never reached → check the prompt |

Three readings inside `session:skill-used` are deliberate:

- **No result, or `ResultOK` nil, counts as invoked.** A *successful* skill result is exactly
  that shape — claude-code omits `is_error` on success. Only an explicit `false` denies an
  attempt, so a Session truncated mid-call is never reported as a failure nobody observed.
- **Several attempts pass if any one was not an error.** A retry that worked is a skill that ran.
- **An empty `ToolCallID` counts as invoked**, because it correlates to nothing.

One consequence: `not-any-of` over a decoy skill asks "did the wrong skill RUN", not "did the
agent reach for it".

**`session:image-sent` grades delivery, not comprehension.** Pair it with a check on the
output that is answerable only by looking: `image-sent` red means the plumbing broke;
`image-sent` green with the output check red means the agent was shown the picture and still
got it wrong. An `attachment` record cannot fake it — injected context records carry
`attachment_type` and **never** a `media_type`, and the check requires `image/…`.

---

## 19. What is not here yet

- **Scenario-level `threshold:` is parsed but never evaluated.** It loads and merges down
  from `defaultScenario:`, and then nothing reads it. It exists for promptfoo compatibility.
  Per-Check `threshold:` is the one that grades.
- **Nothing asserts what a file contains after the run.** `file-changes` (§12) grades which
  files were created, updated and deleted, not their contents; for "this file matches", use
  `exec` against `Session.WorkDir`. `Session.FilesChanged` is populated **only by the demo
  harness**. (`session:file-read` grades what the agent *read*.)
- **The per-criterion composite breakdown in the dashboard is demo-backed.** Only
  `MADBENCH_MOCK_RICH=1` emits `Result.Evidence["criteria"]`; a real `llm-rubric` returns a
  single score.
- **The dashboard's kind badges are wrong for most AI checks.** The badge tests for an `llm-`
  prefix, so only `llm-rubric` and `llm-tool-call-accuracy` badge as **AI** — `factuality`,
  `g-eval`, `toxicity`, `faithfulness` badge as **Logic**. `custom:gosrc` badges as Logic too.
- **`session:goal-success` is reserved, not implemented.**
- **No Check compares two variants.** A judge's preference between variants is the
  Experiment's `pairwise:` (`schema.md` §9), never a Check kind.
