# Phase 0: Session Initialization

**Objective:** Create unique session for artifact isolation

## Steps

### Step 0.1: Announce the phase
Say, in one line: **Phase 0 — starting.**

### Step 0.2: Generate session ID
Extract feature name from user request.
Generate session ID: dev-feature-{slug}-YYYYMMDD-HHMMSS-XXXX
Example: dev-feature-user-auth-20260105-143022-a3f2

### Step 0.3: Create directory structure
```bash
FEATURE_SLUG=$(echo "${FEATURE_NAME:-feature}" | tr '[:upper:] ' '[:lower:]-' | sed 's/[^a-z0-9-]//g' | head -c20)
SESSION_ID="dev-feature-${FEATURE_SLUG}-$(date +%Y%m%d-%H%M%S)-$(head -c4 /dev/urandom | xxd -p)"
SESSION_PATH="ai-docs/sessions/${SESSION_ID}"
mkdir -p "${SESSION_PATH}/reviews/plan-review" "${SESSION_PATH}/reviews/code-review" "${SESSION_PATH}/tests" "${SESSION_PATH}/validation"
```

Then write the user's request to `${SESSION_PATH}/request.md`, in full and word for word, with a
quoted heredoc (`<<'REQUEST_END'`), so that the shell changes nothing in it. Do it before Step
0.4: a run can be resumed as soon as session-meta.json exists, and by then the request must be on
disk. `<request_record>` in dev.md says what is added to this file later.

### Step 0.4: Write initial session-meta.json

`repoPath` and `baselineCommit` are what Phase 5 reviews against. `repoPath` is
**absolute** so later phases can use `git -C` instead of `cd` — a `cd` would
relocate the relative `SESSION_PATH` with it, sending both the read and the write
to a path that does not exist.

```bash
REPO_PATH=$(git rev-parse --show-toplevel)
BASELINE_COMMIT=$(git rev-parse HEAD)
```

When either command fails, "With no git repo" in step 2 of
`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/code-review.md` says whether there really is no repo. If
there is none, go on: `repoPath` is the absolute path of the folder that holds the work and
`baselineCommit` is `null`.

```json
{
  "sessionId": "{SESSION_ID}",
  "createdAt": "{timestamp}",
  "feature": "{feature_name}",
  "depth": "{quick|standard|full}",
  "automation": "{interactive|guided|autonomous}",
  "repoPath": "{REPO_PATH}",
  "baselineCommit": "{BASELINE_COMMIT}",
  "status": "in_progress"
}
```

`depth` and `automation` are the Step 0 selections. A run resumed after a cleared or
compacted context (`<resume_protocol>` in dev.md) restores them from here instead of
asking again.

Then record this session as the run's owner, so that a later session is offered this run
only when it may take it:

```bash
bun "${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" own "${SESSION_PATH}" --pid $PPID
```

If the tree is already dirty at this point, say so in one line. The snapshot at the end of
Step 0.7 keeps those changes out of what Phase 5 reviews.

### Step 0.5: Detect the stack

Quick: read the config files yourself (`package.json`, `go.mod`, `Cargo.toml`,
`pyproject.toml` and the like) and note the stack and the commands that check the work.

Standard and Full: dispatch `dev:stack-detector` in the foreground and wait for it:

```
SESSION_PATH: ${SESSION_PATH}
TASK: {the user's request, verbatim}
```

It writes `${SESSION_PATH}/context.json`. Phase 3 reads that file and does not detect again.

### Step 0.6: Investigate the codebase

Do this before any question except the depth and automation widgets. A question the code
answers is not asked.

**Quick:** no agent, and write no report. Search first for the names in the task: the hits show
the callers without opening them. Then open at most 4 source files, however small the project
is; tests and READMEs count, the config files of Step 0.5 do not. Choose the file to change
first, then code to reuse or a pattern to follow, then a caller whose use its hit does not make
clear. Never print the project in a loop, and do not run the tests here: the developer opens the
rest and runs them, so more would be done twice. Put what you found into the developer's prompt.

**Standard and Full:** dispatch `code-search:analyze` if it is in your agent list, with
`run_in_background: false`. Without it, do the same with Read, Grep and Glob. The prompt:

```
Investigate this repository for the task below. Change nothing. Report exactly these
sections, with file:line for every claim:
## Relevant files
## Patterns to reuse
## Callers affected
## Test and dev commands
## Questions the code cannot answer
TASK: {the user's request, verbatim}
STACK: {repo.stacks from context.json}
```

Wait for the report. Do not go on while it runs. Write it to
`${SESSION_PATH}/codebase-context.md` with a Bash heredoc, paths relative to the repository
root. If the agent fails, investigate yourself.

### Plan mode already active

Steps 0.2-0.4 and 0.7 wait until plan mode ends: there is no session directory yet. Phase 3 Step
3.9 then writes the approved plan to architecture.md before it asks the question of Step 0.7. First write
the user's request into the plan file under `## Request`, in full and word for word, and add there
every answer the user gives, with its question: Phase 3 Step 3.9 makes request.md from it. In Step
0.5 replace the SESSION_PATH line with "Plan mode is active: write no file, return the JSON",
and take STACK from that JSON. In Step 0.6 write the report into the plan file under
`## Codebase context`, its own headings one level deeper. Phase 3 Step 3.9 writes the files
later.

### Step 0.7: Worktree option

Quick: skip the question and work in the current directory.

With no git repo (`baselineCommit` is null) do the same at every depth, because a worktree needs a
repo, and take no snapshot at the end of this step.

**PRESET CHECK:** If preset `workspace` is set (e.g. `"current"` or `"new-directory"`), use that value and SKIP this widget.

Ask about workspace isolation:

Use AskUserQuestion:
  question: "Create an isolated worktree for this feature?"
  header: "Workspace"
  options:
    - label: "No, work in current directory (Recommended)"
      description: "Faster setup, suitable for most features"
    - label: "Yes, create isolated worktree"
      description: "Separate branch + workspace for safe experimentation"

Keyword auto-suggestion: If user's feature description contains
"experiment", "prototype", "risky", "breaking", "parallel", "isolate",
suggest worktree by making it the first option.

If user selects worktree:
  1. Set BRANCH_NAME = "feature/${FEATURE_SLUG}"
  2. Set WORKTREE_DIR = ".worktrees"
  3. Follow the dev:worktree-lifecycle skill phases 1-5:
     - Pre-flight checks
     - Directory selection (use .worktrees/ default)
     - Creation with .gitignore safety
     - Setup (dependency install, baseline tests)
     - Handoff (store metadata)
  4. Record the worktree in **one Bash call**: the skill's command that writes
     ${SESSION_PATH}/worktree-metadata.json, and right after it, in the same call, the move
     of `repoPath` and `baselineCommit` in session-meta.json. Step 0.4 wrote them before this
     worktree existed, so leaving them makes Phase 5 review the wrong checkout:
      ```bash
      R=$(jq -r .absolutePath "${SESSION_PATH}/worktree-metadata.json")
      jq --arg r "$R" --arg b "$(git -C "$R" rev-parse HEAD)" \
         '.repoPath = $r | .baselineCommit = $b' \
         "${SESSION_PATH}/session-meta.json" > "${SESSION_PATH}/session-meta.tmp" \
        && mv "${SESSION_PATH}/session-meta.tmp" "${SESSION_PATH}/session-meta.json"
      ```
      `SESSION_PATH` stays in the main worktree; only `repoPath` moves. A run resumed in this
      phase compares the two files and runs this second command again when they differ.
  5. Every later phase works in that checkout, as `<checkout>` in dev.md says.

If user selects current directory:
  Continue as normal (no changes to existing behavior)

Last, at every depth, with the question answered and `repoPath` and `baselineCommit` final,
record what the chosen workspace holds before any work, then close the phase:

```bash
REPO=$(jq -r .repoPath "${SESSION_PATH}/session-meta.json")
[ -s "${SESSION_PATH}/start-state.json" ] || \
  bun "${CLAUDE_PLUGIN_ROOT}/scripts/capture-review-surfaces.ts" --repo "$REPO" --snapshot "${SESSION_PATH}/start-state.json"
```

The snapshot is taken once: a later one would hide this run's own work from its review. If the
command fails, report the error and stop. Otherwise:

```bash
bun "${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" phase0-done "${SESSION_PATH}"
```

Until this has run, a resumed run comes back to Phase 0.

### Step 0.8: Announce the phase complete
Say, in one line: **Phase 0 — complete**, naming the artifacts you wrote.
Do this only once those files exist. The Stop hook reports a phase started and left half
done — it does not block the turn, so a missing artifact is yours to notice and produce;
nothing will hold you to it.

## Quality Gate
Session created, SESSION_PATH set, validation directory created, `request.md` and
`start-state.json` written (no `start-state.json` with no git repo), `phase0-done` recorded.
At Standard and Full depth, outside plan mode: `context.json` and `codebase-context.md` exist.
