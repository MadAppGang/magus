# Phase 2: Research (Optional)

**Objective:** Gather external information if needed

## Steps

### Step 2.1: Announce the phase
Say, in one line: **Phase 2 — starting.**

### Step 2.2: Analyze requirements for research needs
- External APIs or libraries
- Design patterns for similar features
- Performance benchmarks
- Security best practices
- Technology compatibility

### Step 2.3: Research (conditional)

This phase is for knowledge from outside the repository. Phase 0 investigated the code; call
`code-search:analyze` again (or use Read, Grep and Glob without it) only for a gap that a
research finding opened.

If research needed:
  a. Ask user (AskUserQuestion): "Would you like me to research [topics]?"
  b. If yes: Identify specific questions to research
  c. Delegate each question (libraries, APIs, standards, best practice) to
     Agent(subagent_type: "dev:researcher"). Hand it the decision the research feeds, the
     sub-question, and SESSION_PATH; it writes its findings there. Independent questions
     run in parallel. Do not use general-purpose agents for research.
  d. Write ${SESSION_PATH}/research.md, merging the agents' findings

If not needed, or the user declines, record the skip and its reason, and go on to the next
phase:

```bash
bun "${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" skip "${SESSION_PATH}" phase2 "<reason>"
```

### Step 2.4: Announce the phase complete
Say, in one line: **Phase 2 — complete**, naming the artifacts you wrote.
Do this only once those files exist. The Stop hook checks for them and reports a
phase started and left half done — it does not block the turn, so a missing artifact
is yours to notice and produce; nothing will hold you to it.

## Quality Gate
`research.md` written, or the phase skipped with a recorded reason
