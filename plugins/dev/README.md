# dev

Universal development assistant for Claude Code. Language-agnostic: it detects
your stack and loads the matching guidance rather than assuming one.

**Version:** 3.0.0 · **Marketplace:** `magus` · **License:** MIT

## Installation

```bash
/plugin marketplace add MadAppGang/magus
```

Then in `.claude/settings.json`:

```json
{ "enabledPlugins": { "dev@magus": true } }
```

## Commands

| Command | What it does |
|---|---|
| `/dev:help` | Show the detected stack and everything available |
| `/dev:dev` | Feature development workflow, depth-adaptive (quick / standard / full) |
| `/dev:debug` | Structured debugging — quick patch, standard debug, or production fix |
| `/dev:fix` | Production-grade TDD bug fix with review gates and validation |
| `/dev:architect` | Architecture design and technical planning |
| `/dev:research` | Multi-source research with convergence-based finalisation |
| `/dev:interview` | Requirements interview that produces a spec |
| `/dev:investigate` | Read-only code investigation — traces, analysis, bug origins |
| `/dev:audit` | Quality audit — routes to code, UI, docs, security, or plugin reviewers |
| `/dev:design-system` | Validate a project against the design-system guardrails |
| `/dev:doc` | Generate, analyse, or fix documentation |
| `/dev:learn` | Review session learnings, apply (`--apply`) or prune (`--prune`) them |
| `/dev:setup` | Scaffold project context and routing rules |
| `/dev:worktree` | Create, list, and clean up git worktrees (optional DB branching) |

## Agents

Delegated to via the Agent tool; each runs in its own context window.

**Build** — `developer` (multi-file implementation with tests), `frontend-developer`
(React against the project's design system: library components with stories, tokens
only, screens compose), `devops` (infrastructure).

**Understand** — `researcher` (multi-round web research), `debugger` (root
cause), `architect` (system design), `aggregator` (consolidating findings),
`stack-detector` (what is this project built with).

**Check** — `reviewer` (3-pass security / correctness / maintainability),
`qa-engineer` (black-box tests from requirements).

**Document** — `docs` (modes: write / analyze / fix).

**Interview support** — `spec-writer`.

## Skills and knowledge

Two trees, told apart by location alone.

`skills/` holds **procedures** — an ordered workflow with a checkable end state.
Each is registered in `.claude-plugin/plugin.json`, reachable as `/dev:<name>`,
and preloadable by an agent. `knowledge/` holds **reference manuals** — the stack
playbooks, language guides and catalogues consulted at a decision point. Nothing
registers `knowledge/`: it has no manifest entry, costs nothing against the
skill-listing budget, and is reached by path and only by path.

No counts here, on purpose — a hand-copied number drifts the first time a file
moves. The manifest is the list of skills; `knowledge/README.md` is the index of
manuals, one row per file with the question it answers.

Within `skills/`, the split between auto-matched and hidden is deliberate. Claude
Code injects a listing of every auto-matchable skill into **every turn**,
budgeted at `context × 4 × 0.01` characters — about 8,000 on a 200k-token model,
more on a larger one — and that budget is shared across every installed plugin,
not per-plugin. Over budget it shortens descriptions rather than dropping skills,
so an oversized corpus degrades matching for everything the user has installed.

The listed skills are the ones whose *absence changes what you get* rather than
how fast: stack detection, universal patterns, design-system guardrails,
systematic debugging, testing strategies, TDD, verification-before-completion,
worktree lifecycle, documentation standards. Every other skill sets
`disable-model-invocation: true` and costs nothing until `/dev:<name>` or a
`Read` opens it.

Skills are grouped by category — `core/` · `frontend/` · `backend/` ·
`discipline/` · `planning/` — with the routers and standalone workflows at the
top level. `knowledge/` mirrors the same categories.

> **Hiding a skill that an agent preloads silently starves that agent.**
> `disable-model-invocation: true` blocks preloading as well as listing. Check
> `bun scripts/dev-skill-inventory.ts dev` before changing any visibility flag,
> and see `skills/skill-authoring/references/visibility.md`.

## Hooks

| Event | What runs |
|---|---|
| `SessionStart` | Surfaces workflow coaching from previous sessions |
| `SessionStart` (`startup`) | When the installed magus CLI is behind npm's `magus-cli` release, names the command that updates it; silent otherwise |
| `Stop` | Analyses the session and queues learnings |
| `Stop` | Reports a phase that this session's `/dev:dev` run started and left half done; never blocks the turn. A plan that waits for approval is not reported |
| `UserPromptSubmit` | Injects the plan-mode protocol when the prompt itself starts with `/dev:dev`; on `--resume`, the resume block instead. In a child session, the child rules without plan mode |
| `PostToolUse:ExitPlanMode` | Tells a `/dev:dev` run to continue at its next phase once the plan is approved |
| `SessionStart` (`clear|compact`) | After a cleared or compacted context, reads the run state from disk, with a question that still waits for the manager's answer, and orders `/dev:dev --resume` for a run this session may take — this is what makes the approval dialog's "Yes, clear context" option safe mid-run |

The phase report speaks only in the session that owns the run, once per session for the
same finding. It is silent whenever it is unsure — no recorded owner, damaged
`session-meta.json`, unparseable input. A run is offered after a clear or compaction to the
session that owns it, or to any session when its owner is gone and it changed within the
last six hours. An orchestrator triage or manager session is offered only its own runs:
the same pid with a start time that differs or cannot be read is not enough.
`/dev:status` lists every unfinished run.

Coaching writes to two channels. `[human]` suggestions are printed to you
verbatim in a `★ Coaching` box. `[claude]` entries are agent-directed tool advice
("prefer `code_search` over repeated greps") that would read as noise if shown to you.
Model-generated learnings only ever reach the human channel; nothing becomes a
standing directive without your approval through `/dev:learn --apply`.

| Variable | Effect |
|---|---|
| `WORKFLOW_COACHING=off` | Disable coaching entirely |
| `WORKFLOW_LEARNING=off` | Disable the background learner |
| `DEV_COACHING_MODEL` | Override the classifier model |

## Under a manager session

The `orchestrator` plugin starts sessions as a *manager* or as its *child*. `/dev:dev`,
`/dev:fix`, `/dev:debug`, `/dev:release` and `/dev:qa` read that role once, with
`scripts/managed-role.ts`, from the record in the orchestrator's state folder. Without a record
nothing changes.

| Role | What differs |
|---|---|
| manager | runs autonomously unless the prompt names another level; plan mode as usual |
| child | nobody reads its pane: no plan mode and no questions. Every question goes to the manager, as `skills/core/team-gate/child-route.md` says |

## Review findings and security decisions

**One reviewer's finding is checked, not outvoted.** When exactly one review does not pass, or all
pass and exactly one holds CRITICAL or HIGH findings, the run checks those points in the code
and either fixes them or shows why they are not real. When all pass and two reviewers have
one HIGH finding each, the gate's own rule stands. The final report lists each checked finding.

**Security decisions are approved word for word.** A run writes each choice about sign-in,
permissions, secrets, exposed data or a trust boundary to
`<common git folder>/magus/security/<branch>.md`, outside the work tree. You approve them in one
question before a merge. A later change to an entry's text ends its approval. In a folder with no
git repo nothing is merged, so nothing is asked: the decisions stand in the run's report.

| Script | What it does |
|---|---|
| `scripts/review-verdict.ts` | `single` says whether a finding is one reviewer's alone; `settle` records it in the review and computes the verdict again |
| `scripts/security-entries.ts` | `path`, `init`, `list`, `check` and `approve` for the branch's security decisions; `check` exits 3 while one is not approved, and every verb exits 5 in a folder with no git repo |

## Requirements

Depends on `claudish`; the version is in `.claude-plugin/plugin.json`.
`multimodel` is optional. Commands that can use it (`/dev:architect`, and model review in
`/dev:audit`) suggest installing it when it is missing, then continue without it.
Hooks and scripts run on `bun`.

## Development

```bash
bun test plugins/dev/hooks/                      # hook + coaching suites
bun test plugins/dev/scripts/                    # outer loop, status, review and security programs
bash autotest/dev-plugin-ux/test-phase-loading.sh
bun scripts/skill-budget-check.ts               # listing budget
```

## License

MIT © Jack Rudenko, MadAppGang
