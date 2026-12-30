# Phase 7: Real 3rd Party Validation

**Objective:** Verify feature ACTUALLY works using browser automation

## Steps

### Step 7.1: Announce the phase
Say, in one line: **Phase 7 — starting.**

### Step 7.2: Read validation config
Read validation config from ${SESSION_PATH}/validation-criteria.md

### Step 7.3: Deploy Application

Read the deploy command from the validation config. It runs in REPO, the run's checkout
(`<checkout>` in dev.md), as one shell command, so `cd web && bun run dev` and
`PORT=3000 bun run dev` work as written.

When ${test_url} already answers, that server may run another version. Run the block of Step 7.10,
which stops a server this run started. If the address still answers, ask the user to stop that
server.

Execute in background:
```bash
V="$(cd "$SESSION_PATH" && pwd -P)/validation"
rm -f "$V/dev-server.pid"
# The command stands between the two DEPLOY lines exactly as the config has it.
{
  # The process records its id, start time and command itself: Step 7.10 checks them.
  echo '{ echo $$; LC_ALL=C TZ=UTC0 ps -ww -o lstart= -o command= -p $$; } > "${0%/*}/dev-server.pid"'
  cat <<'DEPLOY'
{deploy command}
DEPLOY
  echo wait
} > "$V/dev-server.sh"
# set -m gives the server and all its children one process group of their own
(cd "$REPO" && bash -c 'set -m; bash "$0" < /dev/null > "${0%.sh}.log" 2>&1 &' "$V/dev-server.sh")

# Wait for server to be ready (max 30 seconds)
READY=no
for i in {1..30}; do
  if curl -s ${test_url} > /dev/null 2>&1; then READY=yes; break; fi
  sleep 1
done
echo "server ready: $READY"
```

If the server is not ready:
- Save the end of ${SESSION_PATH}/validation/dev-server.log to ${SESSION_PATH}/validation/deploy-error.md
- Run Step 7.10
- Return FAIL with deploy error

### Step 7.4: Navigate to Test URL

Use Chrome MCP tools:
```
mcp__chrome-devtools__new_page(url: ${test_url})
// OR if page exists:
mcp__chrome-devtools__navigate_page(url: ${test_url})
```

Wait for page load (check for expected elements)

### Step 7.5: Take Screenshot (Before Action)

```
mcp__chrome-devtools__take_screenshot(
  filePath: "${SESSION_PATH}/validation/screenshot-before.png"
)
```

If reference design exists:
- Compare screenshots using vision analysis
- Calculate similarity percentage
- If below threshold (default 85%): Note in validation result

### Step 7.6: Perform Real User Actions

Read test actions from validation criteria.
Execute each action:

```
// Example: Login flow
mcp__chrome-devtools__take_snapshot()  // Get element UIDs

mcp__chrome-devtools__fill(
  uid: {email_field_uid},
  value: "test@example.com"
)

mcp__chrome-devtools__fill(
  uid: {password_field_uid},
  value: "password123"
)

mcp__chrome-devtools__click(
  uid: {login_button_uid}
)
```

Log each action result to ${SESSION_PATH}/validation/action-log.md

### Step 7.7: Verify Expected Behavior

Read expected behavior from validation criteria.
Verify each expectation:

If "Redirect to another page":
```
mcp__chrome-devtools__take_snapshot()
// Check current URL matches expected
```

If "Content updates on page":
```
mcp__chrome-devtools__take_snapshot()
// Check for expected elements
```

Take final screenshot:
```
mcp__chrome-devtools__take_screenshot(
  filePath: "${SESSION_PATH}/validation/screenshot-after.png"
)
```

### Step 7.8: Generate Validation Result

Write to ${SESSION_PATH}/validation/result-iteration-{N}.md:
```markdown
# Validation Result - Iteration {N}

## Summary
- **Status**: PASS / FAIL
- **Timestamp**: {timestamp}
- **Test URL**: {url}

## Checks
| Check | Result | Details |
|-------|--------|---------|
| Deploy | PASS/FAIL | Server started in {time}s |
| Navigation | PASS/FAIL | Page loaded successfully |
| Screenshot (before) | PASS/FAIL | {similarity}% match |
| User Actions | PASS/FAIL | {passed}/{total} actions |
| Expected Behavior | PASS/FAIL | {description} |
| Screenshot (after) | PASS/FAIL | {details} |

## Evidence
- Before: ${SESSION_PATH}/validation/screenshot-before.png
- After: ${SESSION_PATH}/validation/screenshot-after.png
- Action Log: ${SESSION_PATH}/validation/action-log.md

## Issues Found (if FAIL)
{detailed description of what went wrong}

## Rejection Rules Applied
- [x] No "should work" assumptions accepted
- [x] No "tests pass" as final proof
- [x] No "pre-existing issue" excuses
- [x] Screenshot evidence captured
```

Also write to ${SESSION_PATH}/validation/result.md (always overwrite with latest):
Same content as result-iteration-{N}.md (allows validator to find the latest result).

### Step 7.9: Handle Result

Run Step 7.10 first, on PASS and on FAIL: the next iteration starts its own server.

If PASS:
- Say in one line: **Phase 7 — complete**, naming `validation/result.md`
- Exit outer loop
- Proceed to Phase 8

If FAIL:
- Generate feedback for next iteration:

  Write to ${SESSION_PATH}/validation/feedback-iteration-{N}.md:
  ```markdown
  # Validation Feedback - Iteration {N}

  ## What Failed
  {specific failures with evidence}

  ## Required Fixes
  1. {fix 1 with exact details}
  2. {fix 2 with exact details}

  ## Evidence
  - Actual screenshot: {path}
  - Expected: {description or reference path}
  - Diff: {what's different}
  ```

  - Check if outer loop should continue (based on iteration-config.json)
  - If continuing: Return to Phase 3 with feedback
  - If limit reached: Escalate to user

### Step 7.10: Cleanup
Stop the server this run started, whatever the result is:
```bash
V="$(cd "$SESSION_PATH" && pwd -P)/validation"; P="$V/dev-server.pid"
if [ -s "$P" ]; then
  PID=$(sed -n 1p "$P")
  NOW=$(LC_ALL=C TZ=UTC0 ps -ww -o lstart= -o command= -p "$PID")
  if [ -z "$NOW" ]; then
    echo "NOT STOPPED: the server process $PID has already ended"
  elif [ "$NOW" != "$(sed 1d "$P")" ]; then
    echo "NOT STOPPED: process $PID is not the one this run started: $NOW"
  else
    # The whole group: the server and all its children
    kill -TERM -- "-$PID"
    for i in {1..10}; do kill -0 -- "-$PID" 2>/dev/null || break; sleep 1; done
    kill -KILL -- "-$PID" 2>/dev/null
    echo "stopped: $PID and its children"
  fi
  rm -f "$P"
fi
```
On `NOT STOPPED` stop nothing yourself: show the user the line. Tell the user too when ${test_url}
still answers afterwards.

### Step 7.11: Announce the phase complete
Say, in one line: **Phase 7 — complete**, naming the artifacts you wrote.
Do this only once those files exist. The Stop hook checks for them and reports a
phase started and left half done — it does not block the turn, so a missing artifact
is yours to notice and produce; nothing will hold you to it.

## Quality Gate
All validation checks pass with screenshot evidence.
Required artifact: ${SESSION_PATH}/validation/result.md (status: PASS)
