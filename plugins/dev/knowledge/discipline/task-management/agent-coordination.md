---
description: Splitting work across parallel agents — delegation criteria, task isolation, when an agent launch is warranted at all. Read before launching an agent with the Agent tool; supports knowledge/discipline/task-management.md.
---

# Agent coordination

Reference for `knowledge/discipline/task-management.md`. Read when work is split across parallel agents rather than sequential phases.

# Agent Coordination Discipline

**Iron Law:** "NO AGENT LAUNCH WITHOUT CLEAR DELEGATION CRITERIA"

## When to Use

Read this when:
- Considering launching an agent with the Agent tool
- Evaluating whether a task requires agent delegation
- Selecting between different agent types or external models
- Coordinating multiple agents in a workflow
- Delegating to an external model through claudish
- Debugging agent coordination failures

This reference exists to prevent premature agent launches, redundant agent usage, and poor task isolation that wastes thinking budget and causes coordination failures.

## Red Flags (Violation Indicators)

- [ ] **Agent for single grep** - Launching agent to run one grep/glob command (trivial-task anti-pattern)
- [ ] **Missing model ID** - Delegating to an external model without a model ID resolved from claudish `list_models`
- [ ] **No task isolation** - Agent task description lacks independent context or success criteria
- [ ] **No success criteria** - Task description doesn't define what "done" looks like
- [ ] **Default thinking pattern** - Not considering whether task needs deep thinking vs. fast execution
- [ ] **Multiple agents without coordination** - Launching 2+ agents without clear result routing plan
- [ ] **Result not used** - Launching agent but not routing/validating its output
- [ ] **Agent for trivial decision** - Using agent to make decision you could make directly
- [ ] **No tool exhaustion check** - Launching agent before trying native tools first
- [ ] **Missing timeout consideration** - Not evaluating if task needs extended thinking time
- [ ] **No error handling plan** - Not defining what happens if agent fails or returns partial results
- [ ] **Skill gap unclear** - Not identifying what specific expertise the agent provides

## Key Concepts

### 1. Agent vs. Native Tools Decision Tree

```
Does the task require:
├─ Single tool call (grep, read, edit)?
│  └─ ✗ NO AGENT - Use native tool directly
├─ 2-3 sequential tool calls?
│  └─ ✗ NO AGENT - Use tools directly in sequence
├─ Multi-step investigation with branching logic?
│  └─ ✓ AGENT - Agent tool with developer/architect agent
├─ External model expertise (a model resolved from `list_models`)?
│  └─ ✓ AGENT - claudish `create_session` with that model ID
├─ Parallel exploration of multiple code paths?
│  └─ ✓ AGENT - Multiple Agent calls with coordination
└─ High-risk change needing isolation?
   └─ ✓ AGENT - Agent tool with sandbox/review focus
```

### 2. Task Isolation Requirements

Every agent task must be independently executable:

**Bad (not isolated):**
```
Task: "Fix the bug we discussed earlier"
```

**Good (properly isolated):**
```
Task: "Debug the TypeError in src/components/UserProfile.tsx line 42.
Context: User reports 'Cannot read property name of undefined' when viewing profile page.
Evidence: Error occurs after recent commit abc123 that changed user data structure.
Success criteria: Identify root cause, propose fix, verify with test scenario."
```

### 3. External Model Pattern

When delegating to external models, use claudish MCP tools:

**For single-model tasks:**
```
create_session(model="<model ID from list_models>", task_type="debug",
  effort="<its level in the `debugging` column>",   # claudish:claudish-usage, "Reasoning effort per model"
  prompt="Analyze the React component rendering performance issue in Dashboard.tsx.

  Context:
  - File: src/components/Dashboard.tsx (247 lines)
  - Issue: Component re-renders 40+ times on data updates

  Success Criteria:
  - Identify unnecessary re-renders (provide line numbers)
  - Propose memoization strategy",
  timeout_seconds=180)
```

**For multi-model parallel tasks:**
```
team(mode="run", path=SESSION_DIR,
  task_type="code-review",   # names the kind of work in one short word
  models=["internal", "<model A>", "<model B>"],   # IDs from list_models, never from memory
  efforts=<per model, from the `code_review` column — claudish:claudish-usage, "Reasoning effort per model">,
  input_file=`${SESSION_DIR}/input.md`,
  require_pattern=<regex for the shape PROMPT mandates>)
```

**That call starts the panel and returns a slot map; it does not return answers.** Poll
`team(mode="status", path=SESSION_DIR)` until every slot has ended, by
`${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/SKILL.md` step 4, then read each answer
from `response-<slot>.md`. There is no `timeout` parameter any more — passing one is
silently ignored. Full procedure: `claudish:claudish-usage` → "The three-step lifecycle".
Requires claudish >= 8.0.0.

Native Claude names (`internal`, `default`, `opus`, `sonnet`, `haiku`) are ordinary slots
and belong in `models` beside the external ones. Always pass `require_pattern` when the
prompt mandates a shape, or `min_output_bytes` when it does not: exit code 0 is not a
success oracle, so without one of them a slot that produced nothing is reported as having
succeeded.

## When to Use Agents

### Multi-Step Investigation
**Trigger:** Task requires 5+ tool calls with conditional branching
**Delegate to:** dev:developer, dev:architect
**Example:** "Trace data flow through 3 layers to find where user.email becomes null"

### External Model Expertise
**Trigger:** Need specialized model capabilities (code speed, vision, reasoning)
**Delegate to:** an external model via claudish (see claudish:claudish-usage)
**Example:** "Use a fast coding model from `list_models` to refactor 15 files for consistency"

### Parallel Work
**Trigger:** Multiple independent tasks that can run simultaneously
**Delegate to:** multiple Agent calls with result aggregation
**Example:** "Analyze frontend performance (Task 1) while auditing API security (Task 2)"

### Risk Isolation
**Trigger:** High-risk changes needing review before merging to main workflow
**Delegate to:** dev:reviewer with a checkpoint
**Example:** "Evaluate if this database migration will cause downtime"

### Skill Gaps
**Trigger:** Current agent lacks specific skill that another agent has
**Delegate to:** a specialist (dev:reviewer for security, dev:frontend-developer for accessibility)
**Example:** "Launch accessibility agent to audit ARIA compliance"

## When NOT to Use Agents

### Single Grep/Glob
**Instead:** Use native Grep or Glob tool directly
```
# ✗ DON'T
Task: "Find all files using the deprecated API"

# ✓ DO
Grep("oldApiCall", output_mode: "files_with_matches", type: "js")
```

### Simple Tool Execution
**Instead:** Use tool directly
```
# ✗ DON'T
Task: "Read the config file and tell me the API URL"

# ✓ DO
Read("/path/to/config.json")
// Parse and extract apiUrl field
```

### Decision Already Made
**Instead:** Execute the decision
```
# ✗ DON'T
Task: "I think we should use React Query. What do you think?"

# ✓ DO
// Just implement React Query since decision is made
Write("src/hooks/useApiQuery.ts", reactQueryCode)
```

### Sequential Tool Calls
**Instead:** Chain tools directly
```
# ✗ DON'T
Task: "Find the function, read it, and edit it"

# ✓ DO
Grep("functionName", output_mode: "files_with_matches")
// => result: src/utils/helper.ts
Read("src/utils/helper.ts")
Edit("src/utils/helper.ts", old_string, new_string)
```

### Nuanced Context Required
**Instead:** Handle in current agent
```
# ✗ DON'T
Task: "Based on our earlier discussion about performance vs. maintainability trade-offs, decide if we should cache this"

# ✓ DO
// Current agent already has context, make decision directly
if (performanceIsCritical) {
  implementCaching()
}
```

## Agent Selection Matrix

| Task Type | Best Agent | Model class | Reasoning |
|-----------|------------|-------|-----------|
| **Debugging errors** | developer | deep reasoning | Deep reasoning, context retention |
| **Design review** | architect | deep reasoning | System thinking, trade-off evaluation |
| **Code generation** | developer | fast coding | Speed for repetitive patterns |
| **Multi-codebase analysis** | developer | deep reasoning | Cross-repo understanding |
| **Performance profiling** | developer + external model | fast coding | Fast scanning + specific optimization |
| **Security audit** | security (if available) | deep reasoning | Nuanced threat modeling |
| **Documentation generation** | developer | fast coding | Fast, straightforward task |
| **Refactoring (large scope)** | developer | deep reasoning | Maintain consistency across changes |

A model class is a capability, not an ID. Resolve it to a model ID with claudish
`list_models` (or `search_models` for a named family) when you delegate.

## External Model Delegation Details

### 1. Model Selection

Pick the class from the task, then resolve the ID with claudish `list_models`. Never
write a model ID from memory.

**Fast execution:**
- A fast coding model - code generation, refactoring, simple analysis
- `haiku` (a native Claude slot) - quick decisions, data transformation

**Deep reasoning:**
- `internal` or `opus` (native Claude slots) - complex debugging, architecture design
- The strongest external reasoning model `list_models` recommends - a second opinion

**Specialized:**
- Vision models - Screenshot analysis, diagram interpretation
- Code models - Language-specific optimization

### 2. Context Packaging

**Minimal (< 1000 tokens):**
- File paths only
- Error message
- Success criteria

**Moderate (1000-5000 tokens):**
- Key code snippets (< 50 lines)
- Related file structure
- Recent commit context

**Full (5000+ tokens):**
- Complete file contents
- Related test files
- Architecture documentation

### 3. Success Criteria Definition

**Must include:**
- **Output format** - JSON, markdown, code snippet, report
- **Completeness** - What must be covered
- **Quality bar** - Minimum acceptable quality
- **Constraints** - Time, token, tool limits

**Example:**
```
Success Criteria:
- Output: JSON array of {file, line, issue, suggestion}
- Completeness: All React components in src/ analyzed
- Quality: Each suggestion must include before/after code
- Constraints: Complete within 5 minutes, use only Read/Grep tools
```

### 4. Result Routing

**Pattern:**
```
1. Start a claudish session with the resolved model ID
2. Capture result in variable or file
3. Validate result against success criteria
4. Route to next step:
   - If success: Use result in main workflow
   - If partial: Request clarification
   - If failure: Fall back to native tools
```

**Example:**
```
session = create_session(model="<fast coding model from list_models>", task_type="implement",
  effort="<its level in the `implementation` column>",
  prompt="Refactor 10 components for React 19...")
result = get_output(session.session_id)   # after the completed notification

if (result.contains("Refactored successfully")) {
  // Apply changes to codebase
  applyRefactorings(result.changes)
} else {
  // Fall back to manual refactoring
  manualRefactor()
}
```

## Task Isolation Checklist

Before launching an agent, verify:

- [ ] **Independent understanding** - Task description is self-contained (no "as discussed", "the bug we saw")
- [ ] **Success criteria defined** - Clear definition of what "done" looks like
- [ ] **Dependencies listed** - All required files, services, credentials specified
- [ ] **Result format specified** - Expected output structure (JSON, markdown, code, report)
- [ ] **Error handling clear** - What happens if agent fails or returns partial results
- [ ] **Timeout reasonable** - Time limit matches task complexity
- [ ] **Tool attempts exhausted** - Tried native tools first, agent is not premature
- [ ] **Model selection justified** - Chosen model matches task requirements (speed vs. reasoning)

## Examples

### Example 1: Bad Agent Usage (Python)

```python
# ✗ VIOLATION: Agent for single grep
Task: "Find all files importing the old database client"

# ✓ CORRECT: Use native tool
Grep("from old_db_client import", type: "py", output_mode: "files_with_matches")
```

### Example 2: Good Agent Usage (TypeScript)

```typescript
// ✓ CORRECT: Multi-step investigation with agent
Task: "Debug the race condition in WebSocket message handling.

Context:
- File: src/services/websocket.ts (342 lines)
- Issue: Messages arrive out of order 5% of the time
- Environment: Production only (not reproducible in dev)
- Recent changes: Added message batching in commit a3f9c21

Success Criteria:
- Identify race condition root cause (provide line numbers)
- Propose synchronization strategy
- Verify solution handles edge cases

Constraints:
- Max 10 minutes analysis
- Use Read, Grep, and Bash tools only
- No code changes (diagnosis only)"
```

### Example 3: Delegating to an External Model (Go)

```go
// ✓ CORRECT: Fast refactoring with an external model
// create_session(model="<fast coding model from list_models>", task_type="implement", effort="<its level in the `implementation` column>", prompt=...)

Refactor 15 handler functions in handlers/ to use consistent error handling pattern.

Context:
- Directory: internal/handlers/ (15 files, ~200 lines each)
- Current state: Inconsistent error responses (some use Error(), some use Errorf(), some return raw errors)
- Target pattern: Use custom AppError type with status codes and messages

Success Criteria:
- All 15 handlers use AppError consistently
- Preserve existing business logic (only change error handling)
- Provide git diff summary

Constraints:
- Complete within 3 minutes
- Use Read and Grep tools for analysis
- Return refactored code for all 15 files
```

## Integration with Other Skills

**Works with:**
- **verification-before-completion** - Validate agent results before marking tasks complete
- **systematic-debugging** - Use agents for multi-step debugging investigations

**Prevents:**
- **Premature agent launches** - Check delegation criteria first
- **Agent thrashing** - Avoid launching agents that just launch more agents
- **Budget waste** - Don't use slow models for fast tasks or vice versa

## Anti-Patterns Table

| Anti-Pattern | ✗ Without Discipline | ✓ With Discipline |
|--------------|---------------------|-------------------|
| **Trivial task delegation** | Launch agent to run single grep | Use Grep tool directly |
| **Missing isolation** | "Fix the bug we discussed" | "Debug TypeError in UserProfile.tsx line 42: 'Cannot read property name of undefined'. Context: ..." |
| **No success criteria** | "Analyze the performance issue" | "Identify re-render causes (line numbers), propose memoization, estimate improvement %" |
| **Wrong model selection** | Use a deep-reasoning model for simple refactoring | Use a fast coding model from `list_models` |
| **No result validation** | Launch agent, assume success | Check result against success criteria, have fallback plan |
| **Coordination failure** | Launch 3 agents, hope they coordinate | Define result routing: Agent 1 → validate → Agent 2 → aggregate |

## Enforcement Mechanism

**Detection:**
1. Before Agent tool call, check if task description includes success criteria
2. Before delegating to an external model, verify the model ID came from `list_models`
3. Before agent launch, confirm native tools were attempted first
4. After agent completes, verify result is validated before use

**Correction:**
1. If missing success criteria → Add "Success Criteria:" section to task description
2. If trivial task → Cancel agent launch, use native tool
3. If wrong model → Reconsider model selection based on task requirements
4. If result unused → Add validation and routing logic

**Validation:**
```
Agent Task Checklist (all must be true):
✓ Task requires 5+ tool calls OR external model expertise
✓ Success criteria defined (output format, completeness, quality bar)
✓ Context is self-contained (no references to earlier discussion)
✓ Model selection justified (speed vs. reasoning trade-off considered)
✓ Result routing planned (validation + next steps)
✓ Error handling defined (fallback if agent fails)
✓ Native tools attempted first (or explicitly not applicable)
```

---

**Related Skills:**
- `verification-before-completion` - Validate agent results
- `systematic-debugging` - Multi-step debugging investigations

**Version:** 1.0.0
**Last Updated:** 2026-01-20
