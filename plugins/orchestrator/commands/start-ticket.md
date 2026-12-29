---
description: Opens a ticket in its own tmux window or herdr tab and worktree, with a manager session running its workflow, then sets the ticket in progress. Use when triage starts a ticket, or the user asks to start or open a ticket.
argument-hint: "<ticket-ref>"
---

# /orchestrator:start-ticket

Start ticket **$ARGUMENTS** in a new tmux window or herdr tab. Do every step yourself, and
never run `git pull`, a plugin update or a worktree command in your own Bash: the window runs
them.

**Only triage runs this.** Triage alone starts ticket sessions; in a manager or child session
the hook refuses it and names triage as the route.

**One ticket at a time.** The window's `git pull`, plugin update and worktree creation all
work on one main checkout, so two starts together race. With several tickets, finish steps
1 to 7 for the first before beginning the next. Never run two launcher calls in parallel,
not as two Bash calls in one message and not as background jobs. The launcher also holds a
lock per checkout, so a start from another session waits for the one before it.

The tracker, its four actions and the script below are specified in the "Tracker" section of
`${CLAUDE_PLUGIN_ROOT}/references/three-levels.md`. Read that section before step 1.

1. **Find the tracker.** Use the one the product repo's `CLAUDE.md` names. Otherwise run

   ```
   bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/ticket-ref.ts" '<ticket-ref>' --dir <the repo's main checkout>
   ```

   with the reference single-quoted: unquoted, `#123` starts a shell comment.

   and take the tracker from its `tracker` field as the Tracker section says. A bare key with
   no single Linear MCP server, or exit 1 (a reference it does not recognise): ask the user
   once and store the answer as that section says.

2. **Read the ticket** through the tracker: title, URL, state, labels. Done or Canceled in
   Linear, or `CLOSED` on GitHub: stop and say so.

3. **Get the colour and name** from the script, with the ticket's labels and 2 to 4 words
   from the title that say what the ticket is:

   ```
   bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/ticket-ref.ts" '<ticket-ref>' --dir <main checkout> \
       --labels "<labels, comma-separated>" --words "<w1> <w2> <w3>"
   ```

   Use its `colour` and `name` as printed. For example, issue `#229` "a slot that writes its
   answer to a file is reported empty", labelled `bug`, gives `red` and
   `gh-229-slot-file-answer`. Exit 1 on the words: choose fewer or shorter ones.

   **A `null` colour means the ticket has no kind label, and it gets one before anything
   opens.** Ask the user once which kind it is: a bug, a feature or an improvement. Add a label
   of that kind through the tracker, one it already has when it has one, and run the script
   again. Never pick the kind or a colour yourself: the colour decides the workflow.

4. **Build the prompt from the colour**, with the script's `id`, the ticket's real URL and its
   title. It is one line, and it is the first thing the new session runs:

   | `colour` | Prompt |
   |---|---|
   | `red` | `/dev:fix <id> <url> — <title>` |
   | `green`, `blue` | `/dev:dev <id> <url> — <title>. Automation: autonomous.` |

   The launcher refuses a prompt that starts with no workflow. Only when the user wants a
   session that manages and changes no code, use `/orchestrator:manager <id> <url> — <title>`
   and add `--management-only` to the call in step 5.

   Then write the ticket's text, as the tracker returned it, to a file in your session's
   scratchpad directory with the Write tool. The new session's brief names a copy of it, for a
   session that cannot reach the tracker.

5. **Open the window** with one foreground Bash call and `timeout: 600000`:

   ```
   bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/ticket-window.ts" --name <name> --colour <colour> \
       --ticket '<id>' --ticket-url '<url>' --ticket-text-file '<file>' \
       --prompt '<the prompt from step 4>'
   ```

   Single-quote the prompt, because a title may hold `"`, `$` or a backtick, and write a `'`
   inside it as `'\''`.

   `--ticket` and `--ticket-url` go into the launch claim, so the new session starts as this
   ticket's manager in your family, with the manager's rules in its first context, and the
   status band lists it at once. Single-quote both.

   When the user gives one session two or three tickets for one branch, start it on the first
   and add `--also-ticket '<id>,<id>'` with the others (up to 5), and name them in the prompt
   too. The claim records them, so the manager may comment on each of them.

   Inside tmux it opens a window in this session's own tmux session; inside herdr, a tab in
   this session's own workspace, whichever one is focused, and it takes no focus. Either way
   it sits at the main checkout of the current repo; pass `--dir <main checkout>` when the
   ticket's repo is another one. `--session <name>` is tmux only, and creates that session when
   it is missing. When both are in play (herdr inside tmux, or tmux with herdr installed) the
   launcher follows the answer triage stored. Set `ORCHESTRATOR_MULTIPLEXER=tmux` (or `herdr`)
   only when the user asks for the other one.

   The window runs `git pull --ff-only`, then `magus sync` when magus is installed, then
   starts Claude Code in a new worktree. The call first waits, up to 16 minutes, while another
   start in the same checkout holds the lock, and returns once the window is open. A detached
   second stage waits for Claude Code to come up, releases the lock, types the prompt, and
   logs `STARTED`, then `WAITING` lines while it waits, then one outcome (`SENT`, `TIMEOUT`,
   `GONE`, `UNTRUSTED`, `FAILED`, `NOT_SENT`, `UNCONFIRMED`, `DUPLICATE` or `CANCELLED`) to the
   launcher's log in its state directory (`$ORCHESTRATOR_STATE_DIR`, else
   `~/.claude/orchestrator/`). `SENT (screen only)` is a sent prompt too: the screen shows it,
   the session's transcript did not. `NOT_SENT` means Enter was never pressed. A
   beginning of the prompt alone in the input box is cleared, and any other text stays: the prompt
   may stand behind the user's own draft, so press no key, clear nothing and tell the user. With an empty box, send
   the prompt by hand, once. `UNCONFIRMED` means Enter was pressed, and nothing shows the
   prompt taken: never type it again, press no key, read the pane.
   The outcome can come up to 43 s after the typing itself would need: up to 20 s for the
   session's record, and up to 23 s for its transcript to show the prompt. The stage is
   detached, so this call does not wait for it; the call itself may take up to 5 s to find the
   pane it runs in. To send the prompt by hand instead, run the same script with only
   `--cancel-deliver <pane>` first and follow its answer: exit 0, type it, once; exit 3, it was
   already typed, never again; exit 4, read the pane first. Never kill the second stage.

   Pass `--model <id>` or `--effort <level>` only when the user asks for one for this
   ticket.

   | Exit | Meaning | Do |
   |---|---|---|
   | 0 | Window or tab open; the launch is typed | Continue |
   | 1 | Bad input, no colour, a prompt that starts with no workflow, an unreadable text file, a plugin folder that is missing or whose path holds a space or another character the launch line cannot carry unquoted (no ticket starts from there until the folder has another path), not inside tmux or herdr, `--session` under herdr, or a tmux, herdr or git error | No kind label: back to step 3. No workflow: back to step 4. Else report the message |
   | 2 | The main checkout is not on its default branch, so the worktree would start from that branch | Report the branch. Never switch it: it may hold uncommitted work. Ask the user |
   | 3 | The worktree already exists | Report its path: the ticket is probably running in another window |
   | 6 | Another start in this checkout still holds the lock and the wait ran out | Report it. Never retry in a loop or open the window by hand. Read the log; a lock whose holder died, or older than 16 minutes, clears itself |
   | 11 | The launcher could not tell which pane this session runs in, or the stored multiplexer has no place for this session. It can also come after a wait for the checkout's lock, when the place is read again. Nothing was opened and no claim is left | When the message names `orch-config.ts multiplexer --set tmux`, ask the user: store `tmux` with that command, or start the ticket from a herdr tab. Otherwise run the same call once more, then report the message. Never open the window by hand |

   An `UNTRUSTED` line in the log means Claude Code was never trusted in that checkout. The
   lock is already free. Tell the user to run `claude` once there and accept the trust
   dialog, then start again; trusting a folder is their decision.

6. **Set the ticket in progress** through the tracker's "set in progress" action, the start's
   part of it in the Tracker section. On GitHub that is where the `in progress` label is
   added, created first when the repo lacks it, because a manager changes no labels; the
   manager assigns itself. If the ticket has no estimate, say so in the report; do not
   invent one.

7. **Report in four lines:** the multiplexer and the window or tab name, the colour and the
   label it came from, the prompt that will be typed, and the ticket's new state. The
   session in that window is the user's to drive: do not poll it.
