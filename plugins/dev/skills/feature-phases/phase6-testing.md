# Phase 6: Black Box Unit Testing

**Objective:** Test architect creates tests from requirements only

**Iteration limit:** Read from ${SESSION_PATH}/iteration-config.json (default: 5)

## Steps

### Step 6.1: Announce the phase
Say, in one line: **Phase 6 — starting.**

### Step 6.2: Read iteration config
```bash
tdd_limit=$(jq -r '(.innerLoops.unitTestTDD // 5)' "${SESSION_PATH}/iteration-config.json" 2>/dev/null || echo 5)
```

### Step 6.3: Build the writer sandbox (blindness by file system, not by prompt)
REPO is the run's checkout (`<checkout>` in dev.md). In this phase "the repository" always means
REPO: copies are made from there, tests come home there, and every command runs there.

The writer sees one directory and nothing else. Create `${SESSION_PATH}/qa/sandbox/` and
copy into it:
- `${SESSION_PATH}/requirements.md` → `sandbox/spec.md`. When it is missing, write it first, as
  Phase 3 Step 3.3b says: without a spec no writer can work
- the API-contracts section of `${SESSION_PATH}/architecture.md` → `sandbox/contract/architecture-contracts.md`
- every public type / interface / story file that architecture.md names as the contract → `sandbox/contract/`
- REPO's existing test directory and test config (`bunfig.toml`, `vitest.config.*`,
  `playwright.config.*`, `go.mod`, `package.json`) → `sandbox/tests/` and `sandbox/`
- each path in `context.agent_loadouts.qa-engineer.read` → `sandbox/loadout/<plugin>/<path>`,
  keeping each source's tree, never flattened, by qa.md Phase 0's rule (these are testing
  guidance, never implementation)

Then build what `/dev:qa` Phase 1 needs, as qa.md Phase 0 does:
- copy `${CLAUDE_PLUGIN_ROOT}/agents/qa-engineer.md` to `sandbox/.claude/agents/qa-engineer.md`;
- snapshot `sandbox/tests/` to `${SESSION_PATH}/qa/tests.before`, and keep the pristine
  copy qa.md Phase 0 names.

No implementation file is copied, and neither is `${SESSION_PATH}/codebase-context.md`: it
describes the code. Write `${SESSION_PATH}/qa/inputs.json` listing exactly what went in; the
final report prints it.

Tests that Phase 4 listed as expected failures and that live beside the source: copy each to
sandbox/tests/colocated/<its repository path>, and list the pairs in qa/colocated.txt.
Bringing tests home puts each back at its own path, never in the test directory.
In outer iteration 2 or later first add the pairs of iteration-<n-1>/qa/colocated.txt to this
list, one line for each repository path (`sort -u`), leaving out files that no longer exist.
Then copy every listed test from REPO. Finish the list and the copies before the
snapshot above, and add nothing to sandbox/tests/ after it. This holds for Step 6.5 and for
every copy home in Step 6.6. An import relative to the source does not resolve in the sandbox,
so the writer edits these tests by the path list, and they run at home.

### Step 6.4: Resolve the writer and write plan + tests
Follow `/dev:qa` Phase 1 (`plugins/dev/commands/qa.md`), which is the one place the
writer-resolution procedure lives. Use the Step 6.3 sandbox and the prompt fields below.

In outer iteration 2 or later start-iteration has moved qa/ and tests/ into iteration-<n-1>/.
Build the sandbox again by Step 6.3; the repository already holds the tests written so far, so
tests.before and tests.pristine/ are taken from them. Copy back only
iteration-<n-1>/qa/writer.txt. When requirements.md or the API contracts in architecture.md
changed since that iteration, run the writer again on writer.txt's model and do all of Step 6.5. Otherwise copy
back tests/test-plan.md too, because it is still the plan of these tests, and start at
Step 6.5, "Run tests". Either way the tests run fresh: Step 6.6 reads only that result.

Prompt (sandbox-relative paths only):
```
SPEC_PATH: <sandbox>/spec.md
CONTRACT_PATHS: <sandbox>/contract/*
TEST_DIR: <sandbox>/tests
STACK: {from context.repo.stacks: golang→go, bunjs→bun, react/vue→ui}
STOP_AT: implement
SESSION_PATH: <sandbox>
LOADOUT: <sandbox>/loadout/*   (mandatory first: {context.agent_loadouts.qa-engineer.mandatory})
Write the test plan and the tests. Do not read anything outside the paths above, other than the file this prompt was delivered in.
```
Write the three-line record to `${SESSION_PATH}/qa/writer.txt` — `writer:` as `/dev:qa`
reports it, then `analyst: not run` and `fixer: not run` (Step 6.6 fills them) — and say
the `writer:` line in the transcript.

### Step 6.5: Bring the tests home, run them, prove they can fail
A run resumed with ${SESSION_PATH}/tests/test-plan.md on disk starts here: the copy also undoes a
change that an interrupted negative control left in a test.

Copy `sandbox/tests/**` into REPO's test directory and
`sandbox/qa/test-plan.md` (or `sandbox/tests/TEST-PLAN.md`) to
`${SESSION_PATH}/tests/test-plan.md`. Check the writer's `Files Read` section: it must
list only sandbox paths, plus at most the prompt-delivery file
(`claudish-mux-*/launch-*/turn-<n>.md`), which is not a breach. Any other non-sandbox
path is a blindness breach — record it in the report and mark the tests "suspect".
What more to check depends on where the writer ran, as `/dev:qa` Phase 2 says.
A CLI writer (no claudish): nothing more. Its `Files Read` section is the whole check, there is
no session to call `get_diagnostics` on, and the report says `blindness self-reported`, never
clean or verified.
For a claudish writer, also check its real reads as `/dev:qa` Phase 2 does (the jq
command is there): take `transcriptPath` from `get_diagnostics(<the writer's
session_id>)` and list its Read calls. Every Read must be inside the sandbox, except the
first Read only, which may be exactly one `claudish-mux-*/launch-*/turn-<n>.md` (its own
prompt). A second `launch-*` path, or any other path outside the sandbox, is a blindness
breach: record it and mark the tests "suspect". Also list its other tool calls with
`/dev:qa` Phase 2's second jq command: any call that is not Read, Grep, Glob, Bash,
Write or Edit, or one of the tools that read nothing it also allows (an MCP tool,
`Agent`, `Skill`), is a blindness breach too, because the writer inherits its session's
MCP tools and those read outside the sandbox unseen. The internal `Agent` writer has no
transcript path; keep the `Files Read` check for it, and record
`MCP blindness: unverified (internal writer)`.

Negative control (mandatory): mutate one expected value in one test, run that file,
paste the failure into `${SESSION_PATH}/tests/negative-control.md`, restore the test.
No pasted failure → the phase report says `not proven`.

Run tests by `${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/cli-sessions.md` §4.10, slot 1
beside the user, in REPO. A repair in the code review runs them the same way when a result
already stands there (`team-gate/SKILL.md`, step 5b, item 2):
- Delete ${SESSION_PATH}/tests/test-results.md and ${SESSION_PATH}/tests/test-output.log
- Execute `commands.test_runner_command` from ${SESSION_PATH}/context.json, with
  ${SESSION_PATH}/tests/test-output.log as the output file
- Then run the `commands.quality_checks` entries for the surfaces this feature touched, and
  append their output to that log
- When all of them have ended, and not before, write the result once. The status is PASS if the
  test command and every quality check exited 0, otherwise FAIL. An unknown result or a timeout
  is FAIL. Only the last line of the file counts; a Status line above it is output:

  ```bash
  T="${SESSION_PATH}/tests"
  { cat "$T/test-output.log"; printf '\nStatus: %s\n' "<PASS|FAIL>"; } > "$T/test-results.tmp" \
    && mv "$T/test-results.tmp" "$T/test-results.md"
  ```

Expected failures: copy the `## Expected test failures` section of
`${SESSION_PATH}/implementation-log.md` to `${SESSION_PATH}/tests/expected-failures.md`.
Keep each test's name, its assertion message and the test-file file:line, by qa.md's copy
rule, plus the requirement that changed it. Step 6.6 hands this file to every analyst
call. The analyst, on the writer's model, updates those tests from the spec.

### Step 6.6: TDD loop
TDD Loop (max tdd_limit iterations):

If tests fail (an expected failure from Phase 4 goes to the analyst like any other
failure):

  a. Analyse the failures in a `/dev:qa` Phase 1 Phase session (same model, same sandbox):
     the writer's model from `writer.txt`, in the Step 6.3 sandbox, `STOP_AT: analyse`.
     Build `<sandbox>/qa/test-results.md` fresh for each call: the latest
     `${SESSION_PATH}/tests/test-results.md` filtered by qa.md's copy rule, then the
     contents of `${SESSION_PATH}/tests/expected-failures.md` when it exists.
     Before each call delete `${SESSION_PATH}/qa/tests.before-analysis`, then copy
     `<sandbox>/tests` there, and put it back when the call fails, by qa.md's "Phase session".
     That one call classifies the failures and fixes the TEST_ISSUE tests. Read
     `<sandbox>/qa/failure-analysis.md` and copy it to
     `${SESSION_PATH}/tests/failure-analysis.md`. Write the `analyst:` line in `writer.txt`.

  b. For TEST_ISSUE failures:
     - Bring home the tests that call fixed, as in Step 6.5. Write the `fixer:` line in
       `writer.txt`; it names the same model as `analyst:`.

  c. For IMPLEMENTATION_ISSUE failures:
     - First record that the last review and test result no longer cover the code, so that an
       interrupted fix cannot leave them standing:
       `bun "${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" review-again "${SESSION_PATH}"`.
     - Only then launch `dev:developer`, in REPO, to fix the implementation. Its prompt says:
       edit no test files.

  d. Run the tests and the quality checks again as in Step 6.5. The next analyst call reads the
     new `${SESSION_PATH}/tests/test-results.md`

  e. Iteration counter++

  f. If max iterations reached:
     Escalate to user (AskUserQuestion):
     "Testing has reached maximum iterations ({limit}).

      Failing Tests:
      {list of failures}

      Analysis: {summary from failure-analysis.md}

      Options:
      1. Continue anyway (document known failures)
      2. Allow {limit} more iterations
      3. Cancel feature development
      4. Take manual control"

     "Continue anyway" records the user's decision, so that a later session does not ask again.
     It holds for this result only; after another test run the question is open again:
     `bun "${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" accept "${SESSION_PATH}" phase6`.

**Review the fixes.** Once the tests pass, or their failures are accepted, and
`run-state.ts show` gives phase5 as `next`, read `phase5-review.md` and run a new pass of
Phase 5 before Step 6.8. When that pass led to fixes, their `review-again` deleted the test
result: run the tests again as in d, and if they fail, go on with this loop and its counter.

### Step 6.7: Track iteration history
Track iteration history in ${SESSION_PATH}/tests/iteration-history.md:
- Iteration number
- Test results
- Failure analysis
- Fixes applied

### Step 6.8: Announce the phase complete
Say, in one line: **Phase 6 — complete**, naming the artifacts you wrote.
Do this only once those files exist. The Stop hook checks for them and reports a
phase started and left half done — it does not block the turn, so a missing artifact
is yours to notice and produce; nothing will hold you to it.

## Quality Gate
`tests/test-results.md` ends in `Status: PASS`, or the user accepted the failures and that is
recorded. The last review pass covers the code as it is now.

**IMPORTANT:** Unit tests passing does NOT mean the feature works!
Real validation happens in Phase 7.
