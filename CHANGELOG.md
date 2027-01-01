# Changelog

> Filtered view. This lists only the plugins published to the `magus` marketplace.
> The complete history across every plugin and channel lives in `CHANGELOG.md` at
> [MadAppGang/magus-src](https://github.com/MadAppGang/magus-src).

## [madbench 0.13.10] - 2027-01-01

### Fixed

- **The madbench skills are synced to madbench 0.67.4.** They now say what `user: root` does in a
  container bench, when to use it, and that Claude Code refuses to skip permissions as root. They
  name `cksum` among the programs a container image needs. They also say that a share on, above or
  inside `~/.claude`, `~/.claude.json` or `~/.madbench-interactive` is refused unless it is
  `access: copy`.
- **The release install moves to madbench v0.67.4**, for hosts without Homebrew. Its checksums match
  the release's `checksums.txt` and the digests GitHub reports.

---

## [madbench 0.13.9] - 2027-01-01

### Fixed

- **An outdated madbench or magmux is called outdated.** The session start said that the plugin
  "will fail until these are installed", also when the tool was installed and only old. It now
  gives the version found and the version needed, and says that the tool still runs but that
  features which need the newer version can be missing.
- **`brew upgrade` is suggested only for a copy that Homebrew installed.** For any other copy the
  notice names the file that runs and the release page, or says to upgrade it the way it was
  installed. `magus doctor --fix` follows the same rule from the next magus release on.
- **A tool found through a relative PATH entry**, such as `node_modules/.bin`, is no longer called
  missing.
- **The oldest magmux the plugin asks for is 0.20.9**, not 0.20.10. That is the version a madbench
  user needs.
- **The release installs move to madbench v0.67.3 and magmux v0.20.11**, for hosts without Homebrew.
  Their checksums match each release's `checksums.txt` and the digests GitHub reports.

### Changed

- **The madbench skills are synced to madbench 0.67.3.** They now say how a slash command ends its
  turn: an unknown one on its `Unknown command` line, one that only prints on its output, and one
  that opens a panel, such as `/cost`, as an error. They also give 0.20.9 as the magmux version to run.

---

## [claudish 2.20.1] - 2027-01-01

### Fixed

- **An outdated claudish is called outdated.** The session start said that the plugin "will fail
  until these are installed", also when claudish was installed and only old. It now gives the
  version found and the version needed, and says that claudish still runs.
- **The suggested upgrade is one that takes effect.** `brew upgrade` is suggested only for
  Homebrew's own copy, and `bun add -g` or the release install only where the new copy comes first
  on PATH, also when `BUN_INSTALL` or `XDG_CACHE_HOME` moves Bun's folder. In any other case the
  notice names the file that runs. A shim of asdf, pnpm, mise or volta is never to be overwritten.
  `magus doctor --fix` follows the same rule from the next magus release on.
- **A claudish found through a relative PATH entry**, such as `node_modules/.bin`, is no longer called
  missing.

---

## [meroku 2.6.1] - 2027-01-01

### Fixed

- **An outdated meroku is called outdated.** The session start said that the plugin "will fail until
  these are installed", also when meroku was installed and only older than 6.18.0. It now gives the
  version found and the version needed, and says that meroku still runs but that features which need
  the newer version can be missing. The plugin's MCP server is one of them.
- **`brew upgrade` is suggested only for a copy that Homebrew installed.** For any other copy the
  notice names the file that runs and says to upgrade it the way it was installed. An outdated
  meroku no longer leads to "Homebrew is missing": that line is for a meroku that is not installed.
  A copy that is left from a removed Homebrew is called that.
- **A meroku found through a relative PATH entry**, such as `node_modules/.bin`, is no longer called
  missing.

---

## [Marketplace 14.0.1] - 2027-01-01

### Changed

- **`browser-use` v2.2.4**: with `uv` on a relative PATH entry, such as `.venv/bin`, the session start no
  longer calls browser-use's Python environment and Chromium missing when they are installed.
- **`bunjs` v0.6.1**: the shared session-start check of required tools is updated. bunjs names no
  minimum version, so its notices stay the same.
- **`code-search` v8.10.3**: the shared session-start check of required tools is updated. code-search names no
  minimum version, so its notices stay the same.
- **`designer` v1.2.2**: the shared session-start check of required tools is updated. designer names no
  minimum version, so its notices stay the same.
- **`dev` v9.11.1**: the shared session-start check of required tools is updated. dev names no
  minimum version, so its notices stay the same.
- **`go` v0.3.1**: the shared session-start check of required tools is updated. go names no
  minimum version, so its notices stay the same.
- **`mnemex` v1.2.1**: the shared session-start check of required tools is updated. mnemex names no
  minimum version, so its notices stay the same.
- **`multimodel` v6.5.1**: the shared session-start check of required tools is updated. multimodel names no
  minimum version, so its notices stay the same.
- **`orchestrator` v0.17.1**: the shared session-start check of required tools is updated. orchestrator names no
  minimum version, so its notices stay the same.
- **`setup` v1.12.1**: the shared session-start check of required tools is updated. setup names no
  minimum version, so its notices stay the same.
- **`terminal` v5.10.1**: the shared session-start check of required tools is updated. terminal names no
  minimum version, so its notices stay the same.

---

## [meroku 2.6.0] - 2027-01-01

### Added

- **The plugin starts meroku's MCP server for you.** With meroku 6.18.0 or newer, each session has
  the 21 meroku tools for the project it starts in, `plan`, `deploy` and `destroy` among them. You
  no longer add an entry to `.mcp.json`. With an older meroku, or none, the server does not start and
  the skills work as before.
- **A check at session start** says when meroku is missing or older than 6.18.0, or Bun is missing,
  and gives the command that fixes it. It installs nothing.

### Security

- **If you turned your own meroku entry off, the project now gets these tools from the plugin.** To
  turn them off too, open `/mcp`, choose the plugin's meroku server, then "Disable in this project".
- **Rules for `mcp__meroku` do not cover the plugin's tools.** Their names start with
  `mcp__plugin_meroku_meroku`. Add that form to each permission rule, hook and allowlist.
- **Claude is told to ask before a destroy or a deploy that loses something, but meroku cannot check
  that you agreed.** The tools use your own AWS login, production included. The plugin's README has a
  rule that makes Claude Code itself ask before each deploy and destroy, also in a session that skips
  permission prompts.

### Changed

- When your project has its own meroku entry too, both servers run. Claude uses the one that serves
  the project, and yours when both do. You can delete your entry when it holds only the command
  `meroku` with the argument `mcp`.

---

## [setup 1.12.0] - 2027-01-01

### Added

- **The status line shows the effort level beside the model name**, as `l`, `m`, `h`, `xh` or `mx`.
  Low and medium stay gray, high is an orange badge, extra high a red one, and at max the model name
  turns red too. It follows `/effort` at once, and shows nothing when Claude Code reports no level.
  Turn it off with `sections.effort: false` or `/setup:statusline-customize`. An installed status
  line is a copy of the script, so run `/setup:statusline-install` again after the update to get it.

### Fixed

- **A value in the status line config is never run as shell code.** A text value in
  `~/.claude/statusline-config.json` reached the shell unquoted at each render.
- **`/setup:statusline-customize` offers every section.** It listed only the sections that the saved
  config named, so a newer section had no switch.

---

## [madbench 0.13.8] - 2026-12-30

### Fixed

- **An old madbench or magmux is reported at session start.** The plugin now names the oldest
  versions it asks for: madbench 0.46.0, the first that loads every example in the skills, and
  magmux 0.20.10. A lower one gives a short notice with the version found, the version needed and
  the upgrade command. A build that prints no version number is named only beside another problem;
  `magus doctor` always shows it. The check blocks nothing.
- **The madbench skills are synced to madbench 0.67.2.** They say where a run's `HOME` is: a folder
  of its own beside the workspace at level `home`, and the same folder as the workspace at level
  `container`. They ask for magmux 0.20.10 or later, because older builds can fail to deliver the
  first prompt. The `container` section says which links in an image pass the
  check of the paths root trusts, and that an image whose user is not root needs `readlink`.
- **The release installs move to madbench v0.67.2 and magmux v0.20.10.** They serve hosts without
  Homebrew. The four checksums of each match the release's `checksums.txt` and the digests GitHub
  reports.
- **The bench agent no longer says that madbench has no `--version` flag.** It has one since 0.54.0.

---

## [madbench 0.13.7] - 2026-12-30

### Fixed

- **The madbench skills are synced to madbench 0.67.1.** They say that every Scenario needs an ID
  of its own, from `name:` or `description:`, or the bench fails at load. The Driver section shows
  how to answer the plan dialog with `match: "ExitPlanMode"`, which `match: "*"` does not answer,
  and how `times:` limits an entry to a number of questions. The sandbox page lists what a run at
  level `home` does not have and how to bring each piece back, and says that `access: ro` works
  there on macOS. New sections show how to run a bench against one chosen version of a plugin, how
  to compare two versions, and which files the copy of a plugin folder leaves out. The MCP
  preflight now covers remote `http` and `sse` servers. The `exec` section says which programs are
  killed when a host command reaches its `timeout`, and that a program meant to outlive its Check
  should send its output elsewhere, such as to a file. The skills name the madbench docs page behind
  each claim, not a line in a source checkout. The migration guide gains its v0.67.0 entry.
- **The release install for hosts without Homebrew moves to madbench v0.67.1.** Its four checksums
  match the release's `checksums.txt` and the digests GitHub reports for the four archives.
- **The release install of magmux moves to v0.20.9.** The old pin, v0.14.0, was too old for
  madbench: an interactive bench needs magmux 0.20.4 or later and stopped at preflight. Its four
  checksums match the release's `checksums.txt` and the digests GitHub reports.

---

## [terminal 5.10.0] - 2026-12-30

### Changed

- **A long job runs where you can see it, also when you ask only for its result.** "Train the model
  and tell me the final loss" now opens a pane or a window beside your work, where before it ran in
  a hidden background shell. Quick commands stay out of sight, and so does any job you say you do
  not want to see. On Opus 5.6, long jobs were visible in 24 of 24 test sessions, against 6 of 48
  before. The rules for deploys and for commands that cannot be undone are unchanged.

---

## [dev 9.11.0] - 2026-12-30

### Added

- **`/dev:dev` looks at the code before it asks or plans.** It finds the stack and studies the code
  that your request touches, so the questions that follow are only those the code cannot answer.
  The later phases read that report and do not start over. Quick depth reads up to four files
  itself and writes no report.
- **One code review for every command that changes code.** `/dev:dev`, `/dev:fix`, `/dev:debug`,
  `/dev:release` and `/dev:audit` share one review step: a Claude reviewer in a session of its own,
  beside models of two other families, with one verdict. Models that you name are always used. A
  model that fails is listed and never counts as a pass.
- **You can watch the reviewers and the test writer.** Each runs in a split pane beside your
  session, and you can type into it. The report names a session that you typed into, because its
  answer is no longer blind. This needs a claudish version that can show sessions; with an older
  one they run in the background as before.
- **Tests from another model without claudish.** `/dev:qa` and the test phase reach the same model
  families through their own command-line tools when claudish is missing.
- **A review in a folder with no git repository.** The reviewers read each changed file whole, and
  the report says that there was no diff.

### Changed

- **Every depth is reviewed before it is done,** Quick and `/dev:debug` included.
- **`/dev:fix` acts on findings, not on a vote.** A serious finding is fixed or shown to be wrong;
  `--unanimous` still asks for the agreement of all reviewers.
- **A run belongs to the session that started it.** Two sessions cannot take the same run. After a
  cleared or compacted context you are offered your own run, not one of another session and not one
  that nobody touched for six hours. A triage or manager session of the orchestrator plugin is told
  only about a run of its own.
- **A phase counts as done when its result is accepted,** not when its files exist. A code change
  after a review sends the run back to the review.
- **The monitoring step of `/dev:fix` measures the deployed fix.** It counts the errors of ten
  minutes before the commit and of ten minutes after you confirm the deployment. For Sentry it
  needs the variable `SENTRY_ORG`.
- **`/dev:release` reviews each component against its own last tag.**

### Fixed

- **`/dev:status` shows its report in the chat.** It often answered only that the report was saved.
- **A cleared context loses no open finding, approval or plan.** A resumed run also keeps your
  request word for word, and does not build a finished feature again.
- **Files that you changed before the command started never reach the reviewers,** and `/dev:debug`
  and `/dev:fix` commit only the files of the fix.

---

## [multimodel 6.5.0] - 2026-12-30

### Added

- **Research slots of `/team` search the real web.** Models that are not Claude got nothing back
  from the built-in web search and took that for "no results". They now search with Exa, then with
  Firecrawl, and must cite a page they opened for every version, date and price. The report counts
  the web calls of each slot, and marks its claims as not checked on the web when it made none.
- **`/team` asks before it runs on code from others.** A model started through claudish runs with
  permission prompts off and can run any command. One question comes first when the code is not
  yours or its origin is unknown.

### Changed

- The text on read-only task types says what is enforced and what is only asked of the model.

---

## [orchestrator 0.17.0] - 2026-12-30

### Added

- **Panes of claudish sessions join the layout.** A session pane that claudish opened for a manager
  is laid out beside its children, and is never typed into or closed as a child.

### Changed

- A child session starts its claudish sessions without panes, because nobody reads its tab.

---

## [claudish 2.20.0] - 2026-12-30

### Added

- **The skill covers sessions that you can see.** It tells Claude to open a pane for each session,
  to say so when one cannot be shown, and to name a session that you typed into. With a claudish
  version that cannot show sessions, the work starts once and runs in the background.
- **The skill covers sessions held at a dialog:** which one Claude answers itself, and which is
  yours to answer.

---

## [orchestrator 0.16.0] - 2026-12-30

### Added

- **A child for each isolated task, in the same repo too.** When a ticket holds two or more tasks
  that can each be described, checked and committed alone, the manager opens one child for each and
  does none of them itself. Before, only work in another repo got a child. A ticket that is one task
  stays with its manager.
- **The children of a ticket share one remote branch.** Each works in its own worktree, starts from
  the ticket's branch, puts its commits on top of what the others delivered, and pushes them there,
  never with force. The ticket keeps one pull request, which the manager opens, merges and releases.
- **A bench** measures the new rule: a ticket with three sub-tickets, two of them on one file, and a
  ticket that is one small change.

### Changed

- **Tasks that touch the same file run one after another.** Shared files decide the order, and are
  no longer a reason to do everything in one session.
- **The manager looks for uncommitted files before it closes a child,** so that removing the
  worktree cannot delete work that nobody delivered.
- **The security decisions of a ticket, its children's included, come to you in one sitting** before
  the merge. This needs dev 9.10.0, which the plugin now requires.

### Fixed

- **A long prompt reaches a child in a low pane.** In a pane of about 24 rows or fewer, Claude Code
  hides the first rows of its input box. The launcher took that for no input box, so the prompt of a
  second child stayed there unsent, with `NOT_SENT`. It now reads the hidden rows too, and presses
  Enter only when it saw the box empty before it typed and the hidden rows fit the prompt.

---

## [dev 9.10.0] - 2026-12-30

### Added

- **One sitting for the security decisions of a branch.** A run writes each decision about
  permissions, secrets, sign-in, exposed data or a trust boundary to one file as it makes it.
  Before the merge you see all of them together, in full, with one question. A merge stops while
  one of them is not approved, changed after you approved it, or cannot be read. A branch with no
  such decision asks nothing. A folder with no git repository has nothing to merge, so there the
  decisions stand in the report instead.
- **A child session asks its manager, not you.** Under the orchestrator plugin, `/dev:dev`,
  `/dev:fix`, `/dev:debug`, `/dev:release` and `/dev:qa` read the session's role. A child
  opens no dialog and no plan mode, and sends its questions and its plan to its manager.

### Changed

- **One reviewer alone no longer stops a run.** When exactly one reviewer has serious findings,
  each is checked in the code, fixed or logged as not real, and the run goes on. Findings that two
  reviewers share keep their rules, and you are asked when a fix would change a decision of yours.
- **Under a manager, automation is autonomous by default.** What your prompt names still wins.
- **A run that waits for an answer survives a cleared context.** It comes back to the question it
  asked, and to a plan or a security sitting that was not finished.

### Fixed

- **The plan-mode text appears only when you type `/dev:dev`.** Before, any message that
  mentioned the command, such as one from another session, brought it up.
- **A review whose verdict was settled is not read as failing** because its text still lists the
  closed findings.

---

## [meroku 2.5.0] - 2026-12-29

### Added

- **The skills use meroku's own MCP tools.** With meroku 6.18.0 or newer and `meroku mcp` in
  the project's `.mcp.json`, a session changes settings, creates environments, plans,
  deploys, destroys and follows a run through typed tools, instead of editing the env YAML by
  hand and asking you to use the menu. Without the server everything works as before, and
  Claude says once, in one line, how to add it. The plugin does not add it for you.
- **When Claude asks before a deploy.** A plan that replaces, deletes or releases something,
  and every destroy, is shown with what is lost, and waits for your yes to exactly that list.
  A deploy that you asked for and that does none of this runs after a short summary. Production
  has the same rules.
- Every settings change is a dry run first. It is written without a question only when it is
  exactly what you asked for, replaces nothing and loses no comment.
- Errors that only a person can solve, such as an expired AWS login or a locked state, come
  back to you with the command. Secrets show as `[REDACTED]`; Claude does not ask for them.
- `meroku:troubleshoot` works from a failed run of the tools, also without a briefing.

### Changed

- The descriptions of `meroku:meroku` and `meroku:yaml` name the tools, so the skills load
  before the first call.
- The `meroku` agent reads with the tools and writes only the approved change. It never plans,
  deploys or destroys.

---

## [orchestrator 0.15.0] - 2026-12-29

### Added

- **You allow routine steps once per repo.** The manager asks one question: may the sessions of
  this repo push the branch they work on, merge its pull request when it is green, and deploy to
  dev? What you tick runs without a permission dialog from then on, through
  `scripts/routine.ts`, which checks every condition again on each run. `grants.ts show` lists
  what you allowed, and `grants.ts revoke` takes it back at once.
- **What each step needs is in the repo's workbook.** Merging is offered only where the workbook
  says that a merge does not deploy production, and a dev deploy only with its command, its
  target, a check that prints the target, and the files it runs from.
- **Two benches** measure the new rules: that a manager never sends you into a child session, and
  that a list of follow-ups ends as at most one ticket.

### Changed

- **One manager owns one area.** A large scope becomes tasks for its children, not more tickets.
  Follow-ups are done in the same session, and what is left goes to triage once, as one list.
- **You never work in a child session.** When a permission check stops a child, the manager
  names the action and what stopped it, asks you, and runs the action itself after your yes. If
  you refused it, nobody runs it.
- **A child settles technical choices itself** and passes up only product decisions, security
  decisions and merge reports. The guard refuses it a question dialog and plan mode, because
  nobody reads its pane.
- **The manager checks access before work starts:** credentials, key permissions, webhooks and
  sign-ins, in one question.
- **Production, money and deletions still need your typed yes each time.** A merge that a repo's
  own merge rule already allows is the one exception.

### Known limits

- Merging its own pull request refuses until the branch has a security file. The dev plugin
  writes none yet.
- A running session gets a new permission at its next start.

---

## [orchestrator 0.14.0] - 2026-12-29

### Added

- **Triage opens a board below itself.** It shows, in this order: the questions that wait for
  you and the session to answer each in, the release blocks, every manager with its open
  tasks, and the newest moves. Triage opens it at its start, and `board.ts open` opens it by
  hand. There is one board per triage; it moves with triage's tab and closes by itself.
- **Questions to you are recorded.** A session runs `orch-state ask open` when it needs an
  answer, and a question dialog that carries the tag, such as `[a1]`, closes the question with
  your answer. Open questions stay when triage restarts or the session that asked ends.
- **Release blocks.** `orch-state release-block add` says what must be in place before a repo
  is released. Every session sees it, and it holds until someone lifts it, also after the
  session that set it has ended.
- **The count of tickets that came out of a job.** Triage records each with `orch-state filed`,
  and the board shows the number at the job.

### Changed

- **A child never says that it needs you.** What stops a child shows on its manager's row, in
  the band, on the board and in the herdr sidebar, because the manager is the one to talk to.
- **Ended sessions fold away** also when they ended while blocked. One that still holds a
  shared environment, or whose questions cannot be read, stays.
- **The band says when it is older than the installed plugin** and names the command that
  loads the new one.

### Fixed

- **Something that could not be read is no longer shown as empty.** The band and the board say
  what they could not read, a damaged file stays as it is, and cleanup deletes nothing on such
  an answer.
- **A shell that runs a script is not taken for a prompt.** Before, a launch line could be
  typed into it.

### Known limits

- A session that still runs an older version of this plugin shows its tasks on the board, but
  records no questions.
- On a very busy machine a command can exit 10, "place not readable". Nothing is opened or
  typed then, and the same command can run again.

---

## [orchestrator 0.13.0] - 2026-12-29

### Fixed

- **A manager opens in your current workspace, and a child in its manager's tab.** The plugin
  now asks tmux or herdr which pane the session really runs in. Before, it trusted ids that go
  stale when a pane moves, and used whichever herdr workspace had the focus. When the place
  cannot be proven, the start is refused with exit 11 and nothing opens.
- **Prompts are typed in tmux again.** On macOS a current Claude Code runs under the process
  name `claude`, which the plugin did not recognise, so a ticket's window opened and its prompt
  was never typed.
- **A delivered prompt is no longer reported as failed.** The child's own transcript now shows
  whether the prompt was taken. The screen is only the second proof.
- **A prompt is never sent together with text a person left in the input box,** and never
  typed twice because the screen showed no input box. The command exits 8 and says whether text
  is left there.
- **A child opens in a repository that has no magus plugins.** The orchestrator plugin and
  everything it depends on are loaded for each session it starts.
- **Hooks no longer hold up a session when herdr is slow.** Each has its own time limit.
- **A slow shell gets 45 s to start,** where a busy machine used to fail the start after 15 s.

### Changed

- **Managers and children start in their workflow.** The first prompt must be `/dev:dev`,
  `/dev:fix` or `/dev:debug`; `--management-only` is for a session that manages and builds
  nothing. The role's rules come with the start and stay after a compaction.
- **Managers and children can no longer open panes past the plugin.** Commands such as
  `tmux split-window` and `herdr tab create` are refused, because the panes they open are
  recorded nowhere. A private server (`tmux -L`, `herdr --session`) is still allowed.
- **Triage in plain tmux with herdr stored as the choice is refused.** It used to open in the
  focused herdr workspace. The message gives the command that changes the setting.
- **`child-pane wait` waits at most 110 s in one call** and says when it is still waiting.

### Added

- **A child that sits in another tab comes back** when its manager runs `child-pane layout`.
- **`child-pane list` shows each child's workflow and its current step.**
- **`orch-state title "<words>"` names the tab or window** after the ticket and those words.
- **`--ticket-text-file` gives a manager its ticket's text** when it cannot reach the tracker.

### Known limits

- A plugin folder whose path has a space, or a character other than letters, digits and
  `_ . / @ + = : , -`, cannot start a ticket.
- On a very busy machine a command can exit 10, "place not readable", when tmux or herdr
  answers too late. Nothing is opened or typed then, and the same command can run again.

---

## [writing 1.2.0] - 2026-12-29

### Added

- **You can choose a writing style for each kind of text.** A style is one file that decides
  wording, tone and register, for example for emails or READMEs. `/writing:style` lists,
  shows, chooses, creates and checks styles. A choice counts everywhere or for one git
  repository.
- **Eight styles come with the plugin**: landing page, README, email, LinkedIn post, blog post,
  docs, comment, and one for general text. Each file names the published guides it is based on
  and their licences. None is used until you choose or name it.
- **Your own styles live in `~/.claude/writing/styles/`.** `/writing:style create` writes one
  with you. Files in a project folder are never read as styles.

### Changed

- **`writing` and `storytelling` use your chosen style before they draft or rewrite.** A text
  uses one style at most. With none chosen, the craft guides decide, as before. If a chosen
  style cannot be used, Claude says why.
- **`writing` also starts for a short request**, such as "write an email to the team".

### Notes

- Styles need [Bun](https://bun.sh). Everything else in the plugin works without it.
- A style makes a text follow its rules. In our tests, two AI judges saw no clear difference in
  quality between texts with a style and texts without one.

---

## [orchestrator 0.12.0] - 2026-12-29

### Fixed

- **A manager can read its ticket and write progress again.** Linear renamed its tools, and
  the guard refused every one of them, reads included. The guard now knows the current names
  and the older ones. A manager reads any ticket, comments on its own tickets and their
  sub-issues, and sets the state, assignee, links and attachments of its own. A child reads.
  Creating, deleting and changing the scope of a ticket stay with triage.
- **Tickets named by UUID are recognised.** Linear's tools name an issue by its UUID. The
  guard learns the UUIDs of a manager's tickets and sub-issues from the session's own reads,
  per server. A write by an id it has not seen is refused, and the refusal gives the read
  that repairs it.
- **Two writers no longer lose each other's change.** Every change to a session's record runs
  under one lock. A command that finds it busy for 5 s exits 4 and says that nothing changed.
  A damaged record is set aside, not silently replaced.
- **Cleanup no longer cuts off a session that comes back.** A session that binds again while
  old records are being removed keeps its role, and a record reported as kept is kept.
- **A session that could not get its role says so,** and names the skill to run again. Before,
  it went on with no role and no guard.
- **A second ticket in one call is checked too.** On Jira and other trackers, a call that
  named the manager's own ticket and another ticket under a second key passed.

### Changed

- **A guard that Claude Code times out lets the call through.** Before, a timeout refused the
  call, which stopped work on a busy machine. The cost: under heavy load, a ticket change can
  pass unchecked.
- **Plugin scripts can run with `bun --cwd <folder>`.** The guard no longer refuses the flag.
- **A manager can no longer set its ticket to Duplicate.** That merges tickets, which is
  triage's decision.

---

## [claudish 2.19.0] - 2026-12-24

### Changed

- **The forecast panel shows claudish's current chart.** It used to draw an old chart, a curve
  of when the next account switch was likely. It now shows what claudish itself draws: the
  NEXT SWITCH card with past usage and the days ahead, the week with each account's bars, and
  the speed meter. When no switch is ahead, the card stays and says so. The panel is
  claudish's own drawing for your width and theme, so later chart changes in claudish reach
  the panel without a plugin update.
- **The plugin needs claudish 15.4.4 or later.** With an older one, the session-start check
  names the command that updates it.
- Each account has the same colour on the band as in the panel. There are 20 account colours
  where there were 4, and the text on them stays readable in light and dark themes.
- When claudish cannot draw the forecast, the panel says why in one line.

### Fixed

- **The allowance row is back with claudish 15.** claudish now reports usage in tokens, and
  the plugin still expected the old unit, so it dropped every report and showed no row and no
  `[ Show ]` button. A report that the plugin cannot read now leaves a line in the debug log.

---

## [magus 8.2.2] - 2026-12-22

### Fixed

- **magus no longer crashes in a small terminal.** When a dialog was larger than the
  terminal, such as the profile question in a 40x10 window or a terminal that reports
  no size at all, magus crashed on its first screen with `Segmentation fault` on Linux
  and stopped responding on macOS. A dialog larger than the terminal now starts at the
  top-left corner and is cut off at the right and bottom edges.

---

## [magus 8.2.1] - 2026-12-21

### Fixed

- **magus starts on a machine that has Bun and no Node.js.** Before, `magus` stopped at
  once with `env: 'node': No such file or directory`, even after a successful
  `bun install -g magus-cli`. The `magus` command now runs under Node.js when Node.js
  is installed, and under Bun when only Bun is. A machine with Node.js keeps the runtime
  it used before.
- **With neither runtime installed, magus says what to install.** It names Bun and
  Node.js and exits 1, where before it printed the raw `env` error.
- **On a Bun-only machine, a project's `.env` no longer reaches the launcher.** Bun
  would otherwise load it before magus chose between its prebuilt program and the
  source, and a `.env` that is a 1Password pipe could hang the start.

### Changed

- **magus needs Bun 1.3.3 or later when it runs on Bun.** The `engines` field said
  1.0.0, but running from source already needed a flag that Bun added in 1.3.3.

---

## [magus 8.2.0] - 2026-12-14

### Fixed

- **Two `magus sync` runs in one folder no longer work at the same time.** Before, both
  refreshed the same marketplace copy at once, so one printed `1 failed`, and both installed
  the same plugins. Now one run works and the other waits, printing
  `waiting for another magus sync in this folder (pid N)`. When the first run ends, the
  second finds nothing left to do. Two runs in different folders still work in parallel;
  they take turns only on a marketplace they share. A run that was killed blocks nobody:
  the next run sees that its process is gone and carries on.
- **A lock left by a dead process goes to exactly one caller.** Two callers that found the
  same abandoned lock could both take it and both write. This also fixes a test that
  failed once in the 8.1.1 release run.
- `magus sync` now also sets up the other worktrees one at a time, and skips a worktree
  that another run is syncing.

### Added

- **A sync right after a clean sync answers at once.** For 10 minutes after a run that
  left everything up to date, another run in the same folder prints
  `up to date (checked N s ago)` and uses no network, as long as the profile, the
  marketplace copies and the installed versions are unchanged. A run that fails, or
  leaves anything undone, is never remembered this way. A profile that uses a company
  marketplace always does the full sync, because a teammate's new publish cannot be
  seen without asking.
- **`magus sync --force`** does every step again, whatever the last run found.

---

## [writing 1.1.0] - 2026-12-11

### Changed

- **`writing:ui-text` is renamed `writing:ux`.** It reads as "UX writing", the name of the
  discipline, and is short to type. The skill text is unchanged. Start it with
  `/writing:ux`; `/writing:ui-text` no longer exists.
- **The eight storytelling playbooks are no longer skills.** They live inside the
  storytelling skill at `frameworks/<name>/` (`GUIDE.md` and `playbook.md`), and
  `writing:storytelling` is the only way to reach them. `/writing:storybrand` and the other
  seven framework commands are gone.
- Bench UXC-1 run 5 measured `writing:ux`: judges preferred copy written with it in 63% of
  186 judgements, and `writing:writing` and `writing:storytelling` took no copy task.

---

## [designer 1.2.1] - 2026-12-11

### Changed

- **The `designer:ui` agent preloads `writing:ux`,** the new name of the UX copy skill.

---

## [writing 1.0.0] - 2026-12-11

### Added

- **A new `writing` plugin gathers the writing skills in one place.** `writing:ui-text`
  words buttons, titles, errors and empty states and decides how much a screen shows; it
  moved here from designer, where it was `designer:ux-copy`. `writing:writing` drafts and
  edits prose through 30 craft guides from seven writing books, loading only the guide a
  task needs. `writing:storytelling` creates or scores a story or persuasive message
  through eight framework playbooks.
- The eight playbooks (`storybrand`, `marketing-made-simple`, `contagious`,
  `pitch-anything`, `anatomy-of-story`, `science-of-storytelling`, `storyworthy`,
  `storytelling-foundations`) are hidden from the skill list. `storytelling` reads them by
  path; a person can start one with `/writing:<name>`.
- Bench UXC-1 run 4 measured `ui-text` in its new place: in a blind comparison over 31 copy
  tasks (3 trials), Claude and GPT judges preferred copy written with it in 67% of judgements.

---

## [designer 1.2.0] - 2026-12-11

### Changed

- **The UX copy skill moved to the `writing` plugin as `writing:ui-text`.** designer now
  depends on `writing`, and the `designer:ui` agent preloads `writing:ui-text` in place of
  `designer:ux-copy`. `/designer:ux-copy` no longer exists; use `/writing:ui-text`.

---

## [magus 8.1.1] - 2026-12-10

### Fixed

- **magus makes its own marketplaces visible to Claude Code again when an older settings
  entry hid them.** An `extraKnownMarketplaces` entry in USER settings for `magus`,
  `magus-marketing` or `magus-alpha` whose source differs from the one Claude Code
  registered makes Claude Code hide that marketplace. Every install then failed "not found in marketplace", and so did
  `claude plugin marketplace update`. Earlier docs told users to add such an entry.
- `magus sync` (and `profile`, `models`), the TUI at startup, a failed install, an update
  that fails while Claude Code's own marketplace list leaves the marketplace out or while
  USER settings declare a magus marketplace that is not registered, and a repair now
  remove such an entry. Any other failed update is reported as Claude Code gave it, with
  nothing changed. Each removal keeps a backup copy and prints
  one line in the CLI; a removal that fails leaves the file as it was and names the copy. An
  install or update whose marketplace stays hidden reports Claude Code's error with the
  reason added, and retries nothing. Before every repair, magus checks that Claude Code's
  own marketplace list shows the marketplace and its local copy is on disk; when not, or
  when that list cannot be read, it uninstalls nothing. A repair whose reinstall then fails
  leaves every marketplace registration as it was. magus registers the marketplace through `claude plugin marketplace add` if it is
  missing, then refreshes the local copy, so an interrupted install works in the same run.
  A second run changes nothing. A matching entry stays, because Claude Code writes that one
  itself. Project settings are left alone: a mismatched entry there does not hide the
  marketplace.
- Until an entry is removed, the Plugins tab marks the marketplace "Hidden" and names the
  entry as the cause, when Claude Code's own marketplace list does not show it. For a
  marketplace magus does not own it refuses installs, updates and repairs; plugins already
  installed from it stay listed and can be uninstalled.
- The docs no longer claim a "prerunner" strips these entries, and no longer tell users to
  add one by hand.

---

## [orchestrator 0.11.0] - 2026-12-06

### Fixed

- **A prompt is typed whole, or reported not sent.** Every typed prompt keeps to the
  600-character inline limit; a longer one goes to a brief file, and `child-pane send`
  refuses longer text. Enter is pressed only when the input box holds both ends of the
  prompt, and `SENT` needs the prompt's start echoed above the box. A changed screen, or
  herdr reporting "working", is no longer taken as delivery.
- **A stuck "working" no longer blocks a prompt.** When the agent has reported working
  for 10 s while three reads over 5 s show an empty input box and no "esc to interrupt",
  the pane counts as ready. "Blocked" is never overridden. A prompt to a running child no
  longer waits for the colour acknowledgement.
- **A long-running child is no longer taken for another agent.** A session that comes
  back under a new id rebinds its claim once the old process is gone, and the pane's own
  recorded process counts as the child.

### Added

- **An unbound child says why.** The session-record hook leaves a note for each claim,
  and `child-pane wait` and `prompt` report the claim, the record and that note. The child
  launch line runs `magus sync` before Claude Code starts, as the manager's does.
- **Every session that changes code opens with a dev workflow.** The manager and child
  skills say so for every way a session is started; a child with no workflow named only
  manages.

---

## [claudish 2.18.5] - 2026-12-06

### Fixed

- **A slot that ended before its first turn no longer shows as an agent mismatch.** claudish
  reads which agent loaded from the child's transcript, so a slot that failed before Claude
  Code took its prompt (for example `prompt_not_accepted`) has no agent to read. The Show tab
  said `Agent: none (requested dev:researcher)` in the warning colour, and the band row said
  `requested dev:researcher, loaded none`, even when the agent did load. Such a slot (no agent
  read, no turn, no tool call) now shows `Agent: dev:researcher (requested, not confirmed)`
  with no warning. `agent_rejected`, a different loaded agent, and a slot that ran but reported
  no agent still show as a mismatch.

---

## [orchestrator 0.10.0] - 2026-12-05

### Added

- **One manager can work two or three tickets on one branch.** The launcher takes
  `--also-ticket <id>[,<id>…]` (up to 5, beside `--ticket`). The launch records them, and
  the manager may set state, comment and attach links on each of them, as on its own
  ticket. Only the launcher, which triage runs, binds them; a child keeps none.

### Changed

- **Copying the launcher is no longer refused.** `diff`, `cmp` and checksums of it pass like
  `cat`. `cp` and `mv` pass when the copy keeps a name the guard recognises (the destination
  names the launcher or `child-pane.ts`, or ends with `/`). A copy under another name is
  still refused, because it could run later unseen.

---

## [terminal 5.9.2] - 2026-12-06

### Fixed

- **The terminal plugin installs tmux-mcp 2.4.2.** On a new fish slot, a command's
  output no longer starts with the prompt and the command line, with `totalLines` null
  and a false note that the start of the output left the history; this happened when
  fish had not drawn its first prompt before the command was typed. A command in a slot
  whose shell hook works is never typed inside the old wrapper because of a timing miss:
  the server samples the shell's input state again within the call's deadline, and types
  nothing and fails if it never settles. A shell whose hook did not install, or that reads
  with its line editor off, still runs the command inside the wrapper, and the result now
  carries a note saying why. A command that cannot be typed as it is, such as a multi-line
  one, also still runs inside the wrapper.

---

## [orchestrator 0.9.0] - 2026-12-05

### Added

- **A session knows what the panel says about it.** Asked what it needs, a session marked
  "needs you" used to have no idea: no hook told the model anything, and nothing ran after
  a compaction. Now, at every start and after each compaction, the session is told the
  panel's states and its own row. While its record is blocked, each prompt also carries
  the reason it recorded and the `unblock` command. A session the orchestrator did not
  start is told nothing, and pays one file check per prompt.

### Changed

- **A gone session shows no buttons and no red cross.** Gone means its process ended, which
  is a finished session, not a failure. Its row draws no Jump, Show, Open or Message, and
  its glyph is a dim `–`.
- **Finished sessions fold into one line.** 5 minutes after a session is done or gone, its
  row leaves the band and the list, and one closing line counts them: `(1 task done)`,
  `(10 tasks done)`. A row never folds while it needs you, holds a shared environment, or
  has a row still shown below it.

### Fixed

- **The first prompt reaches a herdr tab while the status band ticks.** The second stage
  waited for the whole screen to stay unchanged for 2 s, which the band's seconds counter
  never allows, so the prompt could wait many minutes. It now types once herdr (or the
  tmux session file) has seen Claude Code at rest for 2 s and the input box is on screen.
  A read that times out is retried instead of ending as `FAILED`. The log shows `STARTED`
  and `WAITING <s>s: <why>` lines while the stage waits.
- **A prompt cannot be typed twice.** One delivery runs per pane (a second one logs
  `DUPLICATE`). To send a waiting prompt by hand, `ticket-window.ts --cancel-deliver <pane>`
  stops the stage and says whether it already typed. `child-pane.ts prompt` exits 16 and 17
  for those two cases.

---

## [code-search 8.10.2] - 2026-12-05

### Fixed

- **Setup run from a linked worktree leaves the main checkout's `git status` clean.** It
  writes `.claude/settings.local.json` and builds the index directory (`.codegraph/`,
  `graphify-out/`) in the main checkout, and nothing made git ignore them there:
  codegraph's own ignore file keeps itself visible, and a global excludes file is not on
  every machine. Setup now appends one line for each path git does not already ignore to
  the repository's untracked `info/exclude`, shared by the main checkout and every
  worktree. It only appends, never rewrites the file, writes a line once, and reports in
  `data.excluded` only what git then ignores; a path a repository rule keeps visible gets
  a note. Dry runs and `--checkout worktree` write nothing.

---

## [terminal 5.9.1] - 2026-12-05

### Fixed

- **The skills state `execute-command`'s exit result as the server returns it.** After an
  `exit`, `execute-command` returns the exit code and a note that the pane is gone; it
  has no `exitStatus` field, which `terminal-interaction` had claimed. Its unconfirmed
  result is `exitCode: -1` with a note, never a pass, now named beside start-and-watch's
  `exitStatus: "unknown"` in `terminal-interaction`, the `tui-navigator` agent and the
  README.

---

## [madbench 0.13.6] - 2026-12-03

### Fixed

- **The madbench skills are synced to madbench 0.66.0.** They say that a string command, an
  `exec` Check's `cmd:` or a string step of `sandbox.provision`, runs in bash and stops at its
  first failing command, and that `shell:` names another shell. The debugging page covers an
  image with no bash and a pipeline that fails with exit 141. The sandbox page says a failing
  step stops the step and makes the Scenario an ERROR row, and what a step at `home` on macOS
  cannot run. The migration guide gains its v0.66.0 entry.
- **The release install for hosts without Homebrew moves to madbench v0.66.0.** Its four
  checksums match the release's `checksums.txt` and the downloaded archives.

---

## [magus 8.1.0] - 2026-12-02

### Added

- **`magus doctor --fix` offers to make your shell load Atuin.** When Atuin is installed
  and your zsh, bash or fish startup file does not run `atuin init`, doctor says so and
  asks before adding `eval "$(atuin init <shell> --disable-up-arrow --disable-ctrl-r)"`
  (`atuin init fish --disable-up-arrow --disable-ctrl-r | source` for fish). The terminal
  plugin reads command exit codes from Atuin's history, which Atuin records only in a
  shell that loads it. The flags leave your up-arrow and Ctrl-R as they are.
- A startup file that already runs `atuin init`, with any flags, is left alone. A no
  changes nothing. `magus doctor` without `--fix` only reports it, and `magus doctor
  --json` reports it as `atuinShell` and never writes. It never affects doctor's exit
  code.

---

## [terminal 5.9.0] - 2026-12-02

### Added

- **Teaches the tmux-mcp v2.4.0 contract: bare commands, paged output, and borrowing a
  pane the user offers.** The pin moves to tmux-mcp v2.4.0, which has fourteen tools.
- **`list-panes` and `open-pane` `borrow`.** `terminal-interaction` shows how to list the
  panes in the agent's own window (each with a `ref` such as `p3`, its role, state,
  command and visible screen) and borrow the one the user named. A borrowed pane is never
  killed or sent C-c; closing it releases it. Only a pane the user named or agreed to is
  borrowed.
- **Long output is paged, never rerun.** A result keeps the last 1000 lines with
  `totalLines`, `hasEarlier` and `earlierOffset`; the skills, `/terminal:run`,
  `/terminal:watch`, `/terminal:observe` and the tui-navigator read earlier lines with
  `capture-pane` `offset`. `/terminal:snapshot` takes `--offset N`.
- Atuin, and sqlite3 on Linux, are declared in `requires`: tmux-mcp reads exit codes from
  Atuin's history in a pane it did not start, such as a borrowed one. The user's shell
  must load Atuin; `magus doctor --fix` offers to add the `atuin init` line.
- **Borrowed panes are the user's.** A borrowed slot (`origin: "borrowed"`) is never chosen
  as the beside slot, never sent C-c, and when it is busy the agent asks the user. A
  command that timed out there keeps running after release, and the agent says so.
  `list-slots` `origin` also names `adopted`.

### Changed

- A one-line command in a slot tmux-mcp started (zsh, bash or fish) runs bare in the
  slot's own shell: the pane shows only the command, `cd` and `export` last, `exit` ends
  the slot. A multi-line command or heredoc, another shell, or a borrowed pane whose
  history tmux-mcp cannot read runs in a subshell behind a helper line, so the skills
  teach `cd dir && cmd`. Without Atuin a borrowed pane still returns a real exit code; an
  `unknown` exit status or an exit code of -1 means Atuin's record was late or missing, and
  is judged from the output, never reported as a success.
- `capture-pane` `lines: N` is described as the last N lines of the pane's text.
- **A deploy the user asked for is run without asking again.** §11b, the recipe table and
  `/terminal:watch` ask for a yes only when the deploy is the agent's own idea or implied
  by a broader task; destructive commands are still always confirmed. The request
  approves the deploy and nothing beyond it: a plan that destroys or replaces resources, a
  migration, or an `-auto-approve` or `--yes` the agent would add needs its own yes to the
  exact command. `terraform destroy` joins the stop-and-confirm table, and the
  tui-navigator answers a tool's own apply prompt only for an authorised deploy whose plan
  destroys and replaces nothing.
- `capture-pane` `totalLines` is documented as the rows the pane holds, a command result's
  as the command's output lines; a borrow answers `layoutApplied: false` with no
  `layoutDetail`; the busy answer (`the slot is busy with another call`) is documented.
- Skill text no longer distinguishes tmux windows from herdr tabs: the agent follows one
  contract whatever the multiplexer.
- `check-terminal-contract.ts` knows `list-panes` and judges `borrow`, `offset` and
  `screen` as arguments of `open-pane`, `capture-pane` and `list-panes` only. Its
  `--self-test` also plants one schema finding, so the argument check is proved to fire.

---

## [madbench 0.13.5] - 2026-12-03

### Fixed

- **The madbench skills are synced to madbench 0.65.1.** The sandbox reference documents
  `sandbox.provision:`, the steps that run once per Session inside its fresh sandbox, against
  `setup:` and `generate:`, which run once per run on the host. It gives a step that clears the
  windows and panes a bench left in its own tmux server, and three limits: nothing runs after
  the last Session, the step needs `--concurrency 1`, and at `home` on macOS it reads only what
  the agent may read.
- **The release install for hosts without Homebrew moves to madbench v0.65.1.** Its four
  checksums match the release's `checksums.txt` and the downloaded archives.

---

## [code-search 8.10.1] - 2026-12-02

### Fixed

- **A mnemex project with no index reads as `index_missing`, with `mnemex index` as the
  remedy.** mnemex 0.36 answers an unindexed project with an error,
  `No index found at <dir>. Run 'mnemex index' first.`, which code-search reported as `backend_unavailable`,
  as if the engine were broken.
- **codegraph's `find_dependents` lines are marked as call sites.** codegraph 1.6.3 points a
  caller row at the line that makes the call; 1.6.0 pointed at the caller's declaration. The
  adapter still marked the rows as declarations.
- Two tests corrected: the MCP tool name prefix is 28 characters, not 30, so the longest
  tool name the patterns allow is 65 and the 64-character ceiling still rejects it; and the
  scan for tier-2 tool names no longer lists a `benchmarks` directory that does not exist.

---

## [madbench 0.13.4] - 2026-12-02

### Fixed

- **The madbench skills are synced to madbench 0.64.0.** The schema reference says a Scenario
  without `follow_ups` takes the whole `defaultScenario:` list, and documents the Experiment's
  `pairwise:` step, where a judge chooses between the baseline's and a challenger's final
  message. Placeholders are now substituted in a long-form model block under `driver.model:`
  or `judges.providers:`, and a `models:` entry that holds one is a load error. The checks
  catalogue says `custom:exec` preflight checks a script anywhere after `command[0]`, except
  the value of an output flag. A run's preflight creates and checks the report folders and
  files before the first trial.
- **The release install for hosts without Homebrew moves to madbench v0.64.0.** Its four
  checksums match the release's `checksums.txt` and the downloaded archives.

---

## [designer 1.1.0] - 2026-12-02

### Added

- **`designer:ux-copy` writes and reviews interface copy and decides how much a screen
  shows.** It covers button labels, screen titles and descriptions, error messages and
  empty states, and density: how many actions a screen has, which one is primary, how
  content is grouped, and what stays hidden. Terms come from the project's glossary when it
  has one, otherwise from the strings and names already in the code. The `designer:ui`
  agent preloads it. In a blind comparison over 31 copy tasks (bench UXC-1, 3 trials),
  Claude and GPT judges preferred copy written with the skill in 72% of judgements.
- **`proof-of-work` shows the approved reference and the running app side by side.** It
  captures each state from a frozen copy of the reference and from the real app, pairs the
  images, and writes one static page to review. `/designer:review` names it when a person
  must sign off a change across several screens. Hidden from the skill listing.

---

## [code-search 8.10.0] - 2026-12-02

### Changed

- **Setup in a worktree configures the main checkout, so later worktrees do not ask again.**
  Run in a linked worktree, `configure` and `dismiss` now write the main checkout's local
  settings by default (`--checkout main`), and every worktree reads them. The project's tracked
  settings file is never written in the main checkout; `--checkout worktree` keeps the old,
  worktree-only behaviour. `status` reports the default layer and whether the main checkout
  is configured, and names all five settings layers a worktree reads.
- **`index` in a worktree indexes where later worktrees can use it.** codegraph builds the main
  checkout's index, then copies it into this worktree and brings it up to date with the branch;
  later worktrees start from that copy. graphify builds the main checkout's index and this
  worktree's own. mnemex indexes this worktree only: it indexes each checkout itself on its
  first search, so the main checkout is left untouched.
- **A new worktree builds its graphify index in the background.** The session-start hook starts
  the build and returns at once; search uses the index when it is done, and a later start says
  whether the build is still running or why it failed, with the command that retries it.

---

## [terminal 5.8.0] - 2026-12-02

### Added

- **Window slots: a third kind of slot, for long jobs the user wants to look at.**
  `window: true` on a creating tool opens the slot in a window of its own, a new tmux
  window in the user's session or a new herdr tab in the agent's workspace, its title
  starting `agent:N` (the command it runs is added on a best-effort basis). The user's
  focus does not move.
  `/terminal:watch --window` and `/terminal:tui --window` use it, and `terminal-interaction`
  says when to choose beside, window or isolated.
- **Pass or fail from the exit code.** `terminal-interaction` §9b is a recipe table for long
  visible jobs (a GitHub Actions run, an ECS deploy waiter, test suites, builds, dev
  servers, log tails, terraform, kubectl, meroku, agent CLIs and bench runs): the command,
  the watch arguments, and how pass or fail is read from `exitStatus` and `exitCode`. An
  `unknown` status is never a pass. Rows not yet checked against a real run are marked
  unverified.
- send-keys reports `submit` (`none`, `sent`, `confirmed`, `unconfirmed`); the skill says
  to read the slot before resending an unconfirmed line, never to send it again blind.

### Changed

- **Slots belong to the agent session that opened them.** A Claude Code started inside a
  helper pane, or a new session in the same pane, no longer sees, reuses, lists or closes
  the parent's slots. Panes left on screen by an ended session or by tmux-mcp 2.2.0 or
  older belong to nobody: close them by hand. After upgrading, the first call may open a
  new slot 1 beside an old pane titled `agent`.
- A command run by start-and-watch runs in a subshell, so `cd` and `export` in it no longer
  change the slot's shell; the skill says to type such lines with send-keys. Every wait is
  capped at 1500 seconds and says when it was clamped.
- The safety hook's tmux block message names `child-pane.ts` for orchestrator children, as
  the herdr message already did.
- `/terminal:watch` and the tui-navigator branch on `exitStatus` before reading a code: a
  command that exited is read through its recipe (terraform's 2 means changes, a failed
  `gh run watch` is checked with `gh run view`), an unknown status or a dead pane process
  is reported unconfirmed, never running, and a timed-out finite job is watched again on
  its `exit` trigger. A beside request picks a slot that is beside or empty, since a call
  with no kind reuses the slot's kind. Every meroku write in the recipe table, `generate`
  included, waits for the user's agreement.
- "Ready" and "running" are reported only while `exitStatus` is `running`: a server that
  printed its ready line and then exited is reported stopped. `/terminal:tui` picks one
  slot number and uses it for every step, going on only when the launch result shows the
  app open there. The beside recipes in the skills and the tui-navigator check
  `list-slots` before reusing a number, or say they are fresh-session examples. A
  notification follows the watch result instead of preceding it, and a re-watch keeps the
  recipe's own triggers, `user_input` included.
- `/terminal:watch` picks a free slot from `list-slots` and reuses a held one only when it
  holds an idle shell, so a second watch no longer types into a running server; it closes
  a slot on failure only when it opened that slot. A command that writes (a deploy,
  `terraform apply`, `kubectl apply`, a migration) is proposed and approved before it
  launches; a waiter that only observes starts at once. The approval loop launches the
  approved command once and observes it with `watch-pane` or `capture-pane`, never a
  second `start-and-watch`. `/terminal:run` streams in a free isolated slot, reads the
  outcome from `exitStatus` and `exitCode` instead of the watch event, and closes only
  the slot it opened.
- README and DEPENDENCIES describe the three kinds, cover
  `$HERDR_PANE_ID` in troubleshooting, say why tmux stays required under herdr, and list
  the plugin's hooks instead of claiming it has no code.

---

## [orchestrator 0.8.2] - 2026-12-02

### Changed

- **Under tmux, the child layout counts a terminal slot only when tmux-mcp stamped it with
  the manager's own pane**, as herdr already did. Another agent's slot, a window slot moved
  into the manager's window, and an unstamped slot from an older tmux-mcp count as foreign,
  so the layout refuses instead of moving them. The manager and child skills, the README and
  the three-levels reference say a window slot joins no layout and needs no
  `child-pane layout`. Requires terminal 5.8.0.

---

## [orchestrator 0.8.1] - 2026-12-02

### Fixed

- **A session's record names the repo it works in.** A launched session used to copy its
  launcher's product, so a manager in one repo could record another. The record now takes
  the repo git finds at its working directory, from any worktree or subdirectory. Holds,
  session dependencies, the status band and the cleanup match sessions of the same repo or
  the same family, so a family still reaches across repos. The cleanup and `prune` keep
  every record on the parent chain of a live session.
- **A child whose checkout does not load the orchestrator plugin is named.**
  `child-pane wait --until up` reports `status: "unbound"` and `unboundMs`. After 45 s of
  unbound time, the error names the plugin as the likely cause and the directory to check.
  It stays exit 4 and is a hint: the manager keeps waiting its usual 10 minutes.
  `prompt`'s exit 13 `unbound` names the plugin the same way.
- **`child-pane prompt` exit 1 says whether a resend is safe.** Every refusal before typing
  says "nothing was typed". A delivery failure that may follow typing says to read the pane
  first. The manager skill's table gives exit 1 one row for both cases. A delivered prompt
  whose file cannot be removed exits 0 with `promptFileKept`.

---

## [orchestrator 0.8.0] - 2026-12-01

### Added

- **Ended ticket sessions are cleaned up by themselves.** The SessionStart hook starts
  `orch-state cleanup` in the background at most every 15 minutes. It removes the worktree
  of an ended manager or child with a plain `git worktree remove`, deletes its branch when
  the branch is proven merged, and removes its records, with one line per removal in
  `cleanup.log` in the state directory. A worktree with uncommitted, untracked or unmerged
  work, a live process, a live lock, or an ignored file outside the rebuildable list
  (`node_modules`, `.mnemex`, `ai-docs/sessions`, build output) is kept and reported.
  A session that said `done` stays resumable for 24 hours. `orch-state cleanup --dry-run`
  lists what a run would remove and writes nothing; `ORCHESTRATOR_CLEANUP=off` turns the
  automatic run off. The rule is in the README section "Ended sessions".

### Changed

- **`orch-state hold` is exclusive.** The name is the text before the first colon. A name
  that a live session holds exits 5 and names the holder; a gone session's hold does not
  block. `--wait [--timeout <s>]` waits for the name.
- **A child prompt over 600 characters goes to a brief file.** Claude Code takes typed input
  over about 800 characters as a paste, and a pasted `/orchestrator:child` never ran. The
  script now types only the short command line with the brief's path.

### Fixed

- Under herdr the launcher logged `FAILED` for a prompt that reached the session, and
  `child-pane read` of a working child failed: herdr refuses a long read while the agent
  works. Both now read the visible screen. The launcher also waits up to 30 s for the
  session to be idle before it types, and logs `TIMEOUT` without typing when it stays busy.
- Laying out child panes no longer moves focus while you are in another tab.

---

## [claudish 2.18.4] - 2026-12-01

### Changed

- **The claudish-usage skill says that every `team` slot runs in the caller's own checkout.**
  All slots and the caller share one working tree and one git branch, and `team` creates no
  git worktree, so implement or test slots overwrite each other and the caller's uncommitted
  work. For separate checkouts the skill shows one `git worktree add --detach` and one
  `create_session` with that directory as `work_dir` per model. claudish 14.31.0 states the
  same in its `team` tool text.
- The skill also warns that `require_pattern` is a literal regex that misses a bolded verdict
  such as `**Verdict**: **FAIL**` or `**Verdict:** FAIL`, which ends the slot SHAPE_MISMATCH,
  and gives a pattern that allows the emphasis.

---

## [magus 8.0.1] - 2026-12-01

### Fixed

- **`magus sync` no longer stalls 10 seconds after a marketplace refresh.** A magus process
  that ended while it held the lock on its catalog cache left the lock file behind, and
  every later write waited the full 10-second timeout, then failed without a word. So the
  refresh time was never saved, and the same marketplace was pulled and stalled on every
  sync. magus now removes a lock whose process is gone, or one older than 30 seconds. The
  cache's refresh times, catalogs and rate-limit cooldowns are saved again.

---

## [magus plugin 1.2.1] - 2026-12-01

### Fixed

- The market skill asks again before every apply. A yes approves only the plan the user
  saw, so a follow-up `skill edit` or an offered extra change gets its own plan and its
  own answer, and the agent no longer starts a change the user did not ask for.

---

## [magus 8.0.0] - 2026-12-01

### Changed

- **`magus sync` replaces both `magus install` and the plugin-updating `magus update`.** It
  adds the marketplaces the active profile names, installs what the profile declares and
  this machine lacks, advances anything behind the version its marketplace publishes,
  installs the tools its plugins require, and asks for required env values.
  `magus sync <profile>` makes that profile active first. `--check`, `--dry-run` and
  `--yes` work as they did on `magus update`.
- **`magus update` now updates magus itself, and replaces `magus upgrade`.** It takes no
  arguments: `magus update` with any argument stops with exit 2 and names `magus sync`, so
  a script still running `magus update --check` fails instead of updating magus.
- **`magus install` and `magus upgrade` are removed, with no alias.** Like any word magus
  does not know, they now open the TUI. Scripts and CI jobs that call them must change.
- `designer:ui` no longer gets the vision-model routing: it reads no images, so model
  presets route it like any other agent.

### Fixed

- `magus sync --dry-run` in a project with no profiles exits 0, as its help says, and a
  read-only `magus sync` (`--check` or `--dry-run`) no longer writes magus's model catalog
  cache.

### Migration notes

- CI gate: `magus install --check` and `magus update --check` become `magus sync --check`.
- Unattended setup: `magus install --yes` and `magus update --yes` become
  `magus sync --yes`. A project with several profiles and no declared default names one:
  `magus sync <profile> --yes`.
- Updating magus: `magus upgrade` becomes `magus update`. An older magus has no
  `magus update` that updates itself, so on 7.x run `magus upgrade` once to reach 8.0.0.
- `magus sync` with no argument covers the active profile only; run it again after
  `magus profile switch`.

---

## [magus plugin 1.2.0] - 2026-12-01

### Changed

- The magus skill teaches two verbs: `magus sync` for the project's plugins, tools and env,
  and `magus update` for magus itself. `magus install` and `magus upgrade` are gone in
  magus 8.0.0, and the market skill names `magus sync` where it named them.

---

## [setup 1.11.3] - 2026-12-01

### Changed

- The notice for a folder whose profile is not set up, such as a fresh git worktree, names
  `magus sync`, which replaced `magus update` for that job in magus 8.0.0.

---

## [orchestrator 0.7.2] - 2026-12-01

### Changed

- A new ticket tab runs `magus sync` instead of `magus update` before Claude Code starts.
  It needs magus 8.0.0 or later: on magus 7.x, run `magus upgrade` once first.

---

## [code-search 8.9.1] - 2026-12-01

### Changed

- Setup's remedy for a project with no active profile names `magus sync`.

---

## [dev 9.9.4] - 2026-12-01

### Fixed

- **An internal reviewer that bolds its verdict is now counted.** The `require_pattern` that
  `/dev:fix`, `/dev:audit`, the `/dev:dev` planning and review phases and the brainstorming
  skill pass to `team` accepted only `**Verdict**: FAIL`. A report ending
  `**Verdict**: **FAIL**` or `**Verdict:** FAIL` ended SHAPE_MISMATCH, and the gate counted
  a valid answer as ABSTAIN. The pattern now allows either bold placement and bold around the
  word, captures the verdict as group 1, and still refuses a longer word such as `FAILURE`.

---

## [dev 9.9.3] - 2026-12-01

### Changed

- The team gate's CLI-session reference names `magus sync`.

---

## [designer 1.0.0] - 2026-11-29

### Changed

- **designer is rebuilt around Storybook and the project's own shadcn library.** `/designer:ui`
  plans the screens, builds them from library components with a story for every component
  state and screen state, and verifies each round until it passes or runs out of rounds
  (`--max-iterations`, default 3). A new component is added to the library with its stories
  and a design id, never inside a screen. `--implement`, `--review` and `--claude-design`
  continue after a pass; `--verify` only verifies.
- **Every round is checked by a separate verifier.** The new `designer:verify` agent runs on
  Sonnet after every build and fix. `scripts/verify.ts` checks source, stories, design ids,
  registry provenance, rendered styles, computed layout and axe per story, and writes one
  `verify.json` per round. The verifier may clear only the findings the rule table marks as
  needing judgement, with evidence the script re-checks; the command accepts only the
  document for the current round. `bun scripts/rules.ts --print` prints every rule and limit.
- **`/designer:review` measures before it judges.** Both sides are captured under one
  contract (viewport, device pixel ratio, colour scheme) by Playwright's own Chromium, then
  compared by pixels, SSIM, matched blocks and per-element computed properties. The measured
  severity (PASS, WARN, FAIL or CRITICAL) is the verdict; a vision model, resolved live from
  claudish's catalog and limited to image-capable models, judges the marked differences and
  its call is shown beside the measured one. With one source it reviews a single screen for
  usability and accessibility. Sources may be image files, HTML files, URLs, `story:<id>` or
  `claude-design:` links.
- **Untrusted pages are captured behind an egress proxy** that refuses local and private
  addresses after DNS resolution and redirects, WebSockets included. Only the Storybook URL
  the command resolved, and the project's own app files, are captured as trusted.
- **`/designer:create-style` takes `init`, `theme` or `check`.** `init` sets a project up:
  shadcn with the approved registries, Storybook 10 with the a11y, pseudo-states and coverage
  addons, `.claude/designer.json`, an ESLint config generated from the rules, and a design id
  for every library component. `theme` cuts the theme to the text steps and font families the
  rules allow. `check` reports and changes nothing.
- **Claude Design round trip.** `scripts/design-link.ts` builds a Claude Design system from
  the library and theme, reads page edits back as token, variant and story changes, and
  refuses a publish over edits it has not seen.
- **shadcn is vendored as the plugin's one skill.** `designer:shadcn` is upstream's skill
  (MIT, shadcn-ui/ui) with the CLI pinned; `sync-shadcn-skill.ts --check` proves the copy
  matches its source record. The shadcn MCP server starts through the pinned CLI only in a
  project with a `components.json`. Registry adds go through `scripts/project.ts add`, which
  refuses registries the project has not approved.
- The listing cost of designer's skills drops from 933 to 222 characters.

### Removed

- The `compare`, `ui-analyse`, `ui-style-format`, `design-references`, `review-services` and
  `browser-use-integration` skills. Their work is done by the scripts and agents above.
- `.claude/design-style.md`, reference-image management and the five reference design
  systems. A project's style is its theme file and component library.
- Capture through browser-use: capture and verification use Playwright's own Chromium.

### Migration notes

- designer now declares Bun. Chromium and any npm package Claude Code's install left
  missing are installed once, into the plugin's data directory, by
  `bun scripts/doctor.ts --fix`; the commands ask before running it.
- `/designer:ui` builds in Storybook and needs a React + Tailwind v4 project with a
  `cva`-style component library such as shadcn. It says why and stops on any other library;
  `/designer:review` works on any stack. Run `/designer:create-style init` first.
- A `.claude/design-style.md` from an earlier version is no longer read.

---

## [dev 9.9.2] - 2026-11-29

### Changed

- **`/dev:audit`'s UI scope follows designer 1.0.0's review contract.** It passes a single
  source through as a single-screen review, reads the measured severity from the generated
  severity scale in `designer:review`'s agent file, and reports a BLOCKED or ERROR review as
  no ballot with a `gate not met` line. A Storybook story, a Claude Design link or a Figma
  link comes back BLOCKED with `/designer:review` named, since only that command resolves
  them.
- The aggregator reads a design report by its measured severity, with the diff percentage
  `n/a` for a single-screen review.
- `frontend-implement`, `browser-debugging`, `/dev:interview`, `/dev:design-system`, the
  browser-use knowledge file and the context-detection loadout rules describe designer as it
  now is: no deleted skills, no `.claude/design-style.md`, `/designer:create-style init` to
  set a project up, and the vendored shadcn skill loaded for frontend work in shadcn projects.
- The coaching rules stop naming deleted designer skills and suggest `/designer:review` with
  one or two sources.

---

## [setup 1.11.2] - 2026-11-29

### Changed

- `/setup:project` describes `designer@magus` as Storybook-first design on shadcn and a
  measured review of a built screen against its reference.

---

## [browser-use 2.2.3] - 2026-11-29

### Changed

- The `debug-ui` skill points pixel comparison at `/designer:review`, which captures pages
  itself, in place of a designer skill that no longer exists.

---

## [madbench 0.13.3] - 2026-11-28

### Fixed

- **The madbench skills are synced to madbench 0.61.1.** The harness reference now says an
  interactive run needs magmux 0.20.4 or later, which types each prompt only as fast as the
  agent's input box takes it, and that preflight refuses an older magmux. A typed part after
  a `paste:` in the same turn is refused as not delivered.

---

## [madbench 0.13.2] - 2026-11-28

### Fixed

- **The `madbench:bench` agent closes the pane it opens for a real run.** It waits until
  madbench exits and the pane's shell prompt comes back, reads the report, then calls
  `close-pane` on that slot, also when the run failed before writing a report. Before, the
  pane stayed open after every run.
- The report path for each run is a new one, so an old report cannot pass for this run,
  and the agent never reads a report before madbench exited.
- The madbench skills are synced to madbench 0.61.0, which removes the `--pane` flag: the
  bench agent opens and closes the pane itself.

---

## [claudish 2.18.3] - 2026-11-26

### Fixed

- **A slot that missed the required format is counted as "wrong format" in a run's tally,
  as its toast already said.** With claudish before 14.29.0 such a slot ends in state EMPTY
  with reason `shape_mismatch`. The toast read `wrong format`, but the message that tells
  the model how the run ended counted it as `1 empty`. Both now say `wrong format`, the same
  as a SHAPE_MISMATCH slot from claudish 14.29.0 and later.
- The claudish-usage skill describes a `require_pattern` miss as state SHAPE_MISMATCH, which
  claudish 14.29.0 and later report, and notes that older claudish reports state EMPTY with
  reason `shape_mismatch`.

---

## [dev 9.9.1] - 2026-11-26

### Changed

- **/dev:fix describes a `require_pattern` miss as state SHAPE_MISMATCH**, which claudish
  14.29.0 and later report, and notes that older claudish reports state EMPTY with reason
  `shape_mismatch`. Both review gates count a SHAPE_MISMATCH slot as no ballot, the same
  as a FAILED or EMPTY slot.

---

## [multimodel 6.4.2] - 2026-11-26

### Changed

- **/team, the deep-analyst agent and the error-recovery and multi-model-validation skills
  describe a `require_pattern` miss as state SHAPE_MISMATCH**, which claudish 14.29.0 and
  later report, and note that older claudish reports state EMPTY with reason
  `shape_mismatch`.

---

## [browser-use 2.2.2] - 2026-11-26

### Changed

- `browser_press_key` and `retry_with_browser_use_agent` return an out-of-range `count` or
  `max_steps` error the same way they return their other argument errors. The text the
  client reads is unchanged.

---

## [multimodel 6.4.1] - 2026-11-26

### Fixed

- **A `/team --type test` writer that calls `ToolSearch` is no longer marked SUSPECT.** The
  blindness check now lets through the tools that read no repo file: `ToolSearch` and the
  write tools (Write, Edit, MultiEdit, NotebookEdit), the same set `/dev:qa` allows. An MCP
  tool such as a code search, `Agent`, `Skill` or a web fetch still marks the writer SUSPECT.

---

## [madbench 0.13.1] - 2026-11-26

### Fixed

- **The `madbench:bench` agent is told it never calls `Agent` or `Task`.** It now inherits
  every session tool, so its instructions say it does every step itself: a nested agent
  returns a summary where gate output must be quoted verbatim, and can start a second run.

---

## [dev 9.9.0] - 2026-11-26

### Changed

- **Every dev agent gets every tool of its session, MCP tools included.** The 12 agents
  declare no `tools:` list any more. Claude Code gave an agent with a list only those tools,
  so a connected MCP server never reached it: `dev:developer` saw Read, Write, Edit, Bash
  and Skill and nothing else. Read-only agents such as `dev:reviewer` and `dev:debugger`
  stay read-only by their instructions.
- `/dev:qa` and the `/dev:dev` testing phase count any tool call by the blind test writer
  other than Read, Grep, Glob, Bash, Write or Edit (an MCP search, a subagent, a skill) as
  a blindness breach, and mark its tests suspect. The writer now inherits MCP tools, and
  those read outside its sandbox where a list of Read calls cannot see them.
- The plugin-authoring skill tells authors to leave `tools:` out of an agent and use
  `disallowedTools` to remove a specific tool.

---

## [code-search 8.9.0] - 2026-11-26

### Changed

- **The `analyze` agent gets every tool of its session, MCP tools included.** It declares
  no `tools:` list, so an MCP server the session has connected is reachable from it. It
  still never edits files, by its instructions.

---

## [designer 0.14.0] - 2026-11-26

### Changed

- **`designer:ui` and `designer:review` get every tool of their session, MCP tools
  included.** Neither declares a `tools:` list any more. `designer:review` still captures
  nothing and returns BLOCKED on a URL source.

---

## [madbench 0.13.0] - 2026-11-26

### Changed

- **The `bench` agent gets every tool of its session, MCP tools included.** It declares no
  `tools:` list; it reaches the terminal pane tools whenever the terminal plugin's server
  runs in the session.

---

## [multimodel 6.4.0] - 2026-11-26

### Changed

- **The `deep-analyst` agent gets every tool of its session, MCP tools included.** It
  declares no `tools:` list, so every connected MCP server is reachable from it, not only
  the three claudish tools it listed before.

---

## [terminal 5.7.0] - 2026-11-26

### Changed

- **The `tui-navigator` agent gets every tool of its session, MCP tools included.** It
  declares no `tools:` list any more; before, it had the terminal pane tools and Bash only.

---

## [browser-use 2.2.1] - 2026-11-26

### Changed

- The `core-api` skill says an agent reaches the browser tools by inheriting them from its
  session, not by listing them in a `tools:` line.

---

## [Marketplace 14.0.0] - 2026-11-26

### Removed

- **BREAKING — `lsp@magus` is deleted.** Its marketplace entry, `plugins/lsp/` and its
  generated userdocs page are gone. Its Go language server ships in `go` 0.3.0 and its
  TypeScript/JavaScript language server in `bunjs` 0.6.0, with the same wrapper, idle stop
  and shared gopls daemon. The magus channel ships 17 plugins. Source is recoverable from
  git history.

### Migration notes

An installed `lsp@magus` stays installed and no longer updates. It declares the same file
types as `go` and `bunjs`, and Claude Code gives each file type to one plugin only, so
uninstall it: `claude plugin uninstall lsp@magus --scope <scope>`. Until then, `go` and
`bunjs` name it, with that command, at every session start.

---

## [go 0.3.0] - 2026-11-26

### Added

- **go serves `.go` files through gopls, behind a wrapper that stops it when idle.** After
  10 minutes with no traffic the server stops, and Claude Code starts it again at the next
  request. Sessions in one worktree with the same Go settings share one gopls daemon. When
  Bun is missing or older than 1.4.0, the plain gopls runs. `MAGUS_LSP_IDLE_MINUTES` sets
  the idle time (`0` turns it off).
- At session start, go names the official `gopls-lsp` plugin and `lsp` when either is also
  enabled, with the `claude plugin uninstall … --scope …` command for each.
- At session start, go says when `gopls` is not on the PATH Claude Code started with, and
  names its install command. Only code intelligence for `.go` files is off until it is
  installed; the rest of go works.

### Migration notes

- Needs `gopls` on the `PATH` Claude Code starts with
  (`go install golang.org/x/tools/gopls@latest`).
- Uninstall `gopls-lsp` and `lsp`: they declare `.go` too.

---

## [bunjs 0.6.0] - 2026-11-26

### Added

- **bunjs serves TypeScript and JavaScript files through typescript-language-server,
  behind a wrapper that stops it when idle.** After 10 minutes with no traffic the server
  stops, and Claude Code starts it again at the next request. When Bun is missing or older
  than 1.4.0, the plain server runs. `MAGUS_LSP_IDLE_MINUTES` sets the idle time (`0` turns
  it off).
- At session start, bunjs names the official `typescript-lsp` plugin and `lsp` when either
  is also enabled, with the `claude plugin uninstall … --scope …` command for each.
- At session start, bunjs says when `typescript-language-server` is not on the PATH Claude
  Code started with, and names its install command. Only code intelligence for TypeScript
  and JavaScript files is off until it is installed; the skills work as before.

### Migration notes

- Needs `typescript-language-server` on `PATH`
  (`npm install -g typescript-language-server typescript`).
- Uninstall `typescript-lsp` and `lsp`: they declare the same file types.

---

## [browser-use 2.2.0] - 2026-11-26

### Fixed

- **A browser tool call no longer brings the browser window to the front or takes focus from
  the app you are working in.** The server raised the attached tab before every screenshot,
  `get_state` screenshot, key press and focus call, and on every `switch_tab`. On macOS that
  made Chromium the frontmost app. A visible local browser is now never raised; a headless
  or cloud browser, which has no window on your screen, still is.
- **`browser_press_key` `count` is 1 to 100 and `retry_with_browser_use_agent` `max_steps`
  is 1 to 200.** A value outside the range, a bool or a non-integer is refused with an
  error before any key is pressed or any agent starts. Both were unbounded before.

### Changed

- **The local browser is headless by default, and the agent chooses a visible one per run
  with `browser_navigate` `visible`.** A headless browser opens no window. `visible: true`
  on the navigate that starts the browser opens it in a window, for when you want to watch
  it, log in by hand or solve a captcha; `visible: false` keeps it headless. A running
  browser keeps its mode: asking for the other one returns an error naming the session to
  close, and never restarts it with its logins and tabs. Left out, `BROWSER_USE_HEADLESS`
  sets the default (`false`, `0` or `no` gives a window). A visible browser comes to the
  front once, when it starts, and the tools never raise it after that. The README's "The
  browser window" section has the details.

### Added

- **`browser_get_state` lists the controls inside cross-site iframes** in a new
  `frame_elements` list, each with its frame's URL, role, text and the viewport point to
  click with `browser_click` `coordinate_x`/`coordinate_y`. A control outside its frame's
  visible area or the viewport is marked `visible: false` with no point. At most 10 frames
  and 100 controls are read; `frame_elements_truncated` says when the list was cut. Frames
  nested inside another cross-site frame are not listed. A point follows a CSS-scaled frame
  and is rounded before it is checked against the frame and the viewport, so a listed point
  always lands inside both; a frame whose size cannot be read lists its controls as
  `visible: false`.

---

## [magus 7.17.2] - 2026-11-26

### Fixed

- **A dependency a plugin stopped declaring is no longer installed in the project, and
  stays out of your profile.** 7.17.1 kept the dependency out of the profile on the first
  check, but left it on in the project. Later in the same `magus update` it was recorded as
  your own plugin: `Added mnemex@magus to profile "default"`. magus now takes it out:
  `mnemex@magus is no longer installed at PROJECT scope — no plugin in profile "default"
  depends on it now`. A project that 7.17.1 left in that state is fixed on the next magus
  command. A plugin your profile lists itself is not touched.
- A profile that already records such a dependency as your plugin keeps it: magus cannot
  tell it from one you added. Remove it from `.claude/profiles.json` and run `magus update`.

---

## [madbench 0.12.10] - 2026-11-25

### Changed

- **The madbench skills are synced to madbench 0.60.0**, so /madbench:madbench and the bench
  agent describe the harness that is installed. The harness reference now says what happens
  when a typed prompt is not taken: a lost Enter is pressed again, except on a prompt that
  starts with `/` or `!`; a prompt that is never taken ends the Scenario at its `timeout:`
  with `prompt N was not delivered`; and such a run is an ERROR that is never graded.
  `madbench skills --check` reports `current`. Where Homebrew is not used (Linux), the
  plugin installs madbench v0.60.0 when madbench is missing.

---

## [magus 7.17.1] - 2026-11-25

### Fixed

- **A dependency a plugin stopped declaring is no longer added to your profile.** When a
  plugin dropped a dependency, `magus update` could record that dependency as your own
  plugin: `Added mnemex@magus to profile "default"`. It then stayed on after the dependency
  was gone. magus now knows the entry came from the earlier dependency and leaves the
  profile as it is. A profile that already got such an entry keeps it: remove the plugin
  from `.claude/profiles.json` and run `magus update`.
- **The MCP registry screen waits before it shows whether a server is installed.** For a
  moment after it opened, an installed server could show as not installed, and Enter
  installed over it. The screen now shows `Loading...` until it knows.

---

## [dev 9.8.2] - 2026-11-25

### Fixed

- **`dev` no longer brings the `mnemex` plugin with it.** `dev` declared `mnemex` as a
  plugin dependency, so a profile that lists `dev` without `mnemex` got `mnemex` back on
  every `magus update`. Nothing in `dev` calls it, so the declaration is gone. A profile
  that wants `mnemex` lists it; the `claudish` dependency stays.

---

## [magus 7.17.0] - 2026-11-23

### Changed

- **`magus update` sets up a project that has no profiles, then updates it.** It saves the
  project's PROJECT plugins and MCP servers as profile `default`, switches to it, and
  carries on, without asking, in a terminal and in CI. A project with no PROJECT plugins
  gets an empty `default` profile instead of a refusal; USER plugins stay USER. One line
  says what was saved, and a second names any MCP servers to check before you commit
  `.claude/profiles.json`.
- **`magus profile init` works in a project with no PROJECT plugins**, creating an empty
  `default` profile.
- `update` does not set up your home folder or Claude Code's own config folder, because
  their settings are USER settings. `--check`, `--dry-run`, a subfolder of a project with
  profiles, and a `.claude/profiles.json` that does not parse still change nothing.

---

## [magus plugin 1.1.1] - 2026-11-23

### Changed

- The profiles and commands references describe how `magus update` sets up a project
  that has no profiles.

---

## [claudish 2.18.2] - 2026-11-21

### Fixed

- **The status mod ends a team run whose slots end `SHAPE_MISMATCH`.** claudish reports a
  slot whose answer missed `require_pattern` in the terminal state `SHAPE_MISMATCH`. The mod
  read it as an unknown, live state, so the run never finished in the band and no wake
  notice came. The slot now reads as finished, with the "wrong format" badge an `EMPTY`
  slot with reason `shape_mismatch` already had, and the run's notice counts it as
  "wrong format". Other unknown states still read as live.
- The `claudish-usage` skill names `SHAPE_MISMATCH` beside `FAILED` and `EMPTY` as a slot
  with no usable answer.

---

## [multimodel 6.3.1] - 2026-11-21

### Fixed

- `/multimodel:team` counts a `SHAPE_MISMATCH` slot as finished and not usable, beside
  `FAILED` and `EMPTY`: the wake loop stops restarting its Monitor for it, and the failure
  tables report it as FAILED.

---

## [dev 9.8.1] - 2026-11-21

### Fixed

- The team-gate skill names `SHAPE_MISMATCH` beside `FAILED` and `EMPTY` as a slot that
  is not a ballot.

---

## [designer 0.13.1] - 2026-11-21

### Fixed

- The review-services skill treats a slot in state `SHAPE_MISMATCH` like `FAILED` and
  `EMPTY`: it produced no verdict.

---

## [claudish 2.18.1] - 2026-11-21

### Fixed

- **The status mod no longer ends a live or finished team run as LOST.** When the list
  feed stops answering, or the server no longer lists a run, the mod reads the run's own
  `status.json` and uses it while it is current: every slot ended, or a live slot active in
  the last 5 minutes. A run that finished while the feed was down now settles COMPLETED.
- **LOST is no longer final after the feed stops answering.** A later answer replaces it,
  and a slot that completes afterwards wakes the session as usual.
- **A LOST slot reads "state unknown", not "finished".** The notice says the slot may still
  be running and to check its status; it never says "run finished" while a slot is LOST,
  and the header counts such slots as "N slots with unknown state".

### Added

- **Each failed feed check is recorded** as one JSON line (time, answer kind, error, runs)
  in `claudish-status-feed.log` in the Claude config folder; the newest 500 lines are kept.

### Migration notes

- A session that already holds a LOST notice for a slot gets that notice once more after
  the update, under the new wording.
- A tab that already moved to its ended state does not reopen when its slot comes back.

---

## [magus 7.16.2] - 2026-11-21

### Changed

- **The release publishes without waiting on the Intel Mac binary.** Until that binary is
  published, magus on an Intel Mac runs from source through Bun; without Bun it exits with
  a message to install Bun, and an upgrade keeps running the earlier binary.

---

## [magus 7.16.1] - 2026-11-21

### Changed

- **The release builds run on Blacksmith runners.** No change to the magus CLI itself; this
  release proves the new release pipeline end to end.

---

## [magus 7.16.0] - 2026-11-19

### Changed

- **Every model preset runs opus and fable at medium effort and sonnet at high.** The five
  presets (fable-advisor, fable-lead, fable-top, opus-lead, sonnet-economy) keep their tier
  layout; sonnet-economy now runs sonnet at high on every tier.
- **The Models tab chart shows the workflows the plugins run today**: one shared `main`
  row, then dev, fix, debug, investigate, research, architect and audit, each with its
  external steps.

### Added

- **Per-agent effort.** A preset can set one agent's effort for one model, applied by the
  routing hook on that agent's call only. The presets ship two: `dev:debugger` runs at high
  when opus serves it, and `dev:reviewer` at xhigh when sonnet serves it. `magus models`
  and the Models tab list them under the preset.

### Migration notes

- A project that applied a preset before this release shows as **Custom** until the
  preset is applied again with `magus models use <preset>`.

---

## [magus plugin 1.1.0] - 2026-11-19

### Changed

- The models reference lists the new preset efforts and per-agent effort.

---

## [dev 9.8.0] - 2026-11-19

### Changed

- **Multimodel gates pass a reasoning effort to each external model**, taken from the
  live claudish catalog's column for the gate's task: plan review uses planning, code
  review and audit use code_review, root-cause review uses debugging, and the `/dev:qa`
  writer uses implementation. A model with no catalog value gets none.

---

## [designer 0.13.0] - 2026-11-19

### Changed

- Review and UI analysis pass each external vision model the live catalog's
  `frontend_ui` effort.

---

## [multimodel 6.3.0] - 2026-11-19

### Changed

- `deep-analyst` and `/multimodel:delegate` pass each external model the live
  catalog's effort for the task: research for deep analysis, the task's own column for
  delegation.

---

## [claudish 2.18.0] - 2026-11-19

### Changed

- The claudish-usage skill states the effort rule: take a model's effort from the live
  catalog's column for the task, and pass none when the catalog has no value.

---

## [code-search 8.8.0] - 2026-11-19

### Changed

- `deep-analysis` no longer pins its model to opus; it runs on the model the session
  routes it to.

---

## [madbench 0.12.9] - 2026-11-19

### Changed

- **The madbench skills are synced to madbench 0.59.0**, so /madbench:madbench and the bench
  agent describe the harness that is installed. A real run now opens with
  `madbench <bench> --pane`, which finds the multiplexer that owns the session (herdr or tmux,
  the nearer one when nested) and opens the split itself. The checks catalog says that a
  `custom:exec` command runs in the bench file's folder. `madbench skills --check` reports
  `current`. Where Homebrew is not used (Linux), the plugin installs madbench v0.59.0 when
  madbench is missing.

---

## [terminal 5.6.2] - 2026-11-19

### Fixed

- **The pane-safety hook guards herdr too.** A raw `herdr pane send-text`, `send-keys`, `run`
  or `close` into a pane whose foreground is not a bare shell is refused, as the tmux verbs
  already were; the pane's leader is read from `herdr pane process-info`. `herdr agent prompt`
  and `herdr agent send-keys` are refused when the target is an agent, and `herdr server stop`
  and `herdr session stop <NAME>` are refused always, because they close every pane and agent
  in that server or session. `herdr pane split` is not guarded.
- **Every lookup shares one deadline.** tmux and herdr lookups together stay inside 3.5
  seconds, at most three targets per command, and a target the hook cannot resolve (a gone
  pane, no herdr binary, an unreadable answer) is allowed, never refused.
- **Quoting and command prefixes no longer slip past the herdr guard.** The hook splits a
  command into words as the shell does, so `--session="work"` looks up session `work` and a
  quoted space no longer shifts the words. A herdr run through `env`, `sudo`, `timeout`,
  `nice`, `nohup`, `command` or `exec`, by an absolute path, or as `$HERDR_BIN_PATH` is
  checked like a bare `herdr`.
- The hook's description names the herdr verbs it guards.
- A refused Claude Code pane is named `Claude Code (2.1.327)` in the block message, not by
  the bare version tmux reports as its foreground process.

---

## [dev 9.7.1] - 2026-11-19

### Fixed

- **The terminal plugin's MCP server is named `mux`, not `tmux`.** The stack detector's
  sample health line, server-to-usage table and loadout example, and the context schema,
  named it `tmux`, so a real `plugin:terminal:mux` matched no usage row and the developer
  loadout lost the terminal skill. They now use the server's real key.
- The cli-sessions reference says an isolated slot runs on the terminal plugin's own private
  tmux server, so it works whether the session is in tmux, in herdr or in neither.

---

## [aside 1.0.1] - 2026-11-19

### Changed

- **The split-pane run works inside tmux or herdr.** The skill and the README say a task runs
  in a split pane when the terminal plugin is installed and the session is inside either
  multiplexer, not only tmux.

---

## [setup 1.11.1] - 2026-11-19

### Fixed

- **The statusline's worktree chip follows the multiplexer that owns the pane.** Under herdr
  inside tmux, `TMUX_PANE` is inherited from the outer tmux, whose window belongs to herdr, so
  the chip took the wrong window's `@cc_colour`. When both `TMUX_PANE` and `HERDR_PANE_ID` are
  set, the script walks up its own processes and the nearer of the tmux pane's shell and a
  herdr process owns the pane; when tmux does not own it, the chip takes `CLAUDE_WT_COLOUR`.
- **`statusline.sh --sources` says where the theme and the chip colour came from**, and
  `/setup:statusline-customize` runs it and shows the result. Under herdr, which reports no
  terminal theme, it adds one line saying `COLORFGBG` or the default decided.
- The project command lists the terminal plugin as an interactive terminal in tmux or herdr
  panes, and the statusline skill points to a herdr reference.

---

## [claudish 2.17.2] - 2026-11-19

### Fixed

- **The run-status band says once when herdr leaves its colours to a fallback.** herdr reports
  no terminal theme, so in a herdr pane `TERM_THEME` or the dark default decides when Claude
  Code's theme is `auto`. The band now shows one toast, at the first claudish call of the
  session, saying so. It never shows on a redraw, outside herdr, or when Claude Code's theme or
  a tmux client answered.
- The README gives the palette order as the band reads it: Claude Code's own `theme` setting
  first, then the tmux client, then `TERM_THEME`, then dark.

---

## [orchestrator 0.7.1] - 2026-11-25

### Fixed

- **The status band no longer costs an idle session a sixth of a core.** Every 2 s tick read
  the identity and progress file of every record in the state directory, about a thousand
  file reads a tick with 525 records. The band now keeps the records it read and checks the
  modification time of the two record folders each tick; only a folder that changed is
  listed, and only its new or changed files are read. A progress file that does not exist is
  no longer read. Each folder is still listed in full at most every 30 s, and again on the
  next tick after any read in it failed, so a refused read or listing cannot leave the band
  stale. Measured in one idle session with a copy of a real state directory: 27 to 29% of a
  core before, 2.3 to 2.9% after, against 1.0% for a session with no record. A changed, new
  or removed record still shows on the next tick.

---

## [orchestrator 0.7.0] - 2026-11-24

### Changed

- **Sessions no longer wait on each other.** A new "Not waiting on each other" section in
  the shared rules: only Request changes blocks a merge, and a reviewer's please items go
  into the next PR; a PR in review takes no new findings unless they block the release; each
  session tags and ships its own release; managers send review requests to the product's
  reviewer session directly, and triage neither relays them nor polls for PRs.
- **Whoever clears a wait tells the waiter at once.** A waiting session records what it
  waits for with `orch-state dep add`, naming who clears a PR or release with `--note`, and
  tells that session once. The session that merges, releases, deploys, lifts a notice or
  answers messages the waiter the moment it is done. Triage checks the recorded waits in
  every reply, and names a new owner at once for the open PRs and holds of a session that is
  gone.
- **A hold on a shared environment is a notice, not a lock.** Nobody waits for a hold to be
  released. A deploy or apply that is actually running is different: ask its owner before
  starting another. The workbook's "Shared environments" now names what sessions share.
- **A merge that is unsafe in production until another change ships sends a notice** at
  merge time to every session that releases that repo, naming the last commit a production
  release may be cut from, and lifts it the same way. The release scope check reads what a
  release ships from the release PR's head commit, not from a session's account.
- **No obvious questions to the user.** What the ticket, the workbook or a recommended option
  settles is decided and recorded; only scope, money, a production go, destructive or
  outward-facing steps, and what the code and ticket cannot settle go to the user. A
  reviewer gives a verdict or Request changes with a concrete fix. Triage passes findings
  and verdicts to the owning manager as they are.
- **A relayed "the user said" is checked in the user's own words** before acting on it, and
  a request the user refused in one session is not done by another unless the user asks for
  it again.
- **Related findings keep packing onto the running ticket.** The rules now say outright not
  to split tickets smaller, cap them, or end a session after one PR.

---

## [orchestrator 0.6.0] - 2026-11-19

### Changed

- **Children open the same way under tmux and herdr.** A manager in tmux now opens each
  child as a pane of its own window through `child-pane.ts`, as a manager in herdr already
  did in its tab. Under tmux this adds the checkout lock until Claude Code is up, the child
  registry, the limit of 10 in code, and the check before every input that the pane still
  holds the process it opened. The manager skill has one procedure for children, not two.
- **The layout is main-columns in a tmux window too.** The manager stays full height on the
  left and the children fill columns of two, in the order they started; focus stays where
  you left it. Terminal slots in the window join the layout and are never typed into.
- **A child under tmux reads `starting` until Claude Code is tied to its pane.** The tie is
  Claude Code's own session file, whose process runs under the pane's process; a stale file
  or one from another pane never counts. `wait --until done` under tmux exits 1 and names
  `--until idle`, because `done` is herdr's state.
- **herdr is found at `HERDR_BIN_PATH` first**, then on `PATH`, then at
  `~/.local/bin/herdr`.

### Fixed

- **A forced `ORCHESTRATOR_MULTIPLEXER` that names the outer of two nested multiplexers is
  refused** with exit 10 before any pane call: the pane it would name hosts the inner
  multiplexer, not the session. Under tmux an unset or dead `TMUX_PANE` exits 10 too.
- **A registry of children opened under the other multiplexer is refused**, not reconciled
  against panes it never listed.
- **The status band takes this session's multiplexer from its own record.** Jump and Show
  no longer guess tmux from `TMUX_PANE`, which herdr inside tmux also sets; a herdr session
  is confirmed by `HERDR_PANE_ID`. The band looks for herdr in one order, `HERDR_BIN_PATH`,
  then `PATH`, then `~/.local/bin/herdr`, like the rest of the plugin.
- **Under tmux a failed send or read is reported as a failure.** Text that starts with a
  hyphen is typed, not read as a tmux flag. `SENT` is logged only after a screen read shows
  the prompt taken, and a send that failed stops delivery with the new `FAILED` outcome,
  keeping the prompt file. Every tmux call gives up after 5 seconds. A Claude Code session file
  with no status, or with a status word the plugin does not know, reads `unknown`, never
  `idle`. A read that fails is an
  error, not a closed pane, a timeout or `starting`.

---

## [orchestrator 0.5.0] - 2026-11-19

### Changed

- **The status band says what each session is doing and what it waits on.** Each session
  still takes one line, now led by its ticket id and a short name instead of a cut-off
  folder name. The rest of the line says what the session is doing now (its task in
  progress), which session it waits on, or what it needs from you. The header counts the
  sessions that need you, wait or are done. A session that needs you reads "needs you"
  with a warning sign, and one that waits on something has its own sign.
- **The session view no longer cuts its steps.** Tasks are grouped into Now, Next and Done,
  and each step wraps over as many lines as it needs. "Who" shows only when another session
  does the step, and a step that waits on others names those steps, not only their numbers.
  A Family block lists who waits on this session and what it waits on.

### Fixed

- **An unreadable process list is no longer a silent "unknown" on every row.** When `ps`
  is refused or fails, the band header says so and gives the reason.

---

## [orchestrator 0.4.3] - 2026-11-18

### Fixed

- **The status band no longer keeps several CPU cores busy.** Every session checked
  whether the others were still running with one `ps -p` call over all their process ids.
  On macOS, `ps` takes 5 to 7 seconds whenever `-p` names more than one process, and the
  band ran it every 2 seconds in every session, so with 30 to 46 sessions open the checks
  took about 3 cores on average and up to 9. The calls also ran past their 3 second limit,
  so every row read "unknown". The band now reads one list of all processes (a fraction of
  a second), checks a running session again every 10 seconds and a new one at once, and
  never checks a finished session twice. A session whose process id was reused by another
  program still reads "gone", now within 10 seconds.

---

## [code-search 8.7.1] - 2026-11-18

### Fixed

- **Every engine's directory is in the ignore conventions, and CLAUDE.md gets one Code
  Search section.** The conventions magus applies listed only `.mnemex/`. They now list
  `.codegraph/`, `graphify-out/` and `.serena/cache/` as well. Setup and
  magus also wrote two different CLAUDE.md sections, and setup's had no magus markers, so
  magus added a second `## Code Search`. There is now one template, and setup writes it in
  the same marked block magus maintains.
- `/code-search:setup` replaces a Code Search section an earlier setup appended, leaves a
  current marked block alone, and writes nothing when the markers are broken: it names
  `magus doctor --fix` instead.
- The guard against force-adding private paths now also covers `.codegraph`,
  `graphify-out` and `.serena/cache`. No paths were removed from it.
- A project that already has both an older setup's Code Search section and magus's block
  keeps both until `/code-search:setup` runs again. Its CLAUDE.md step then removes the
  older section.

---

## [orchestrator 0.4.2] - 2026-11-17

### Changed

- The status band and pane draw each session's role as a filled badge: its name
  (`triage`, `manager`, `worker`) where the band has room, or `TR`, `MNG`, `WRK` where it
  does not. The state is a filled badge in its colour (green working, violet waiting, red
  blocked, amber when the session needs you), with its age beside it; the ticket and
  progress are bold.
- The row of the session you are in keeps only Open. Jump, Show and Msg pointed at the
  session you were already in, so they are gone from that row in the band and the pane.

---

## [magus 7.15.1] - 2026-11-17

### Fixed

- **`magus upgrade` installs this machine's program at the new version (MTL-501).** It
  installed only `magus-cli@latest`, and while npm still served the previous program, the
  package manager kept it without an error: `magus --version` said 7.14.2 after an upgrade
  to 7.15.0. The upgrade now installs `magus-cli` and this machine's program package at the
  same exact version, then checks the version that runs and names the fix when they differ.
  magus itself also warns on every run while the two differ.
- **magus no longer writes plugin files into Claude Code's cache.** After Claude Code's own
  command updated a plugin, magus re-copied that plugin's files from the marketplace into
  Claude Code's cache and rewrote its install record, replacing what Claude Code had just
  put there, a plugin's local changes included. magus now notes only the version that
  landed, in its own settings field.

---

## [magus 7.15.0] - 2026-11-17

### Fixed

- **A company plugin changed on this machine shows as changed, and `p` publishes it
  (MTL-501).** When a Claude Code session edits a company plugin, it edits the plugin's
  local version, the one Claude Code loads. magus now compares that local version with the
  version it came from. `market status` lists it in `plugins[]`, the plugin row shows its
  scope badge, and `p`, or `magus market publish --plugin <p@m> --from local-version`,
  publishes only the changed files, keeping GitHub's other changes. A file GitHub also
  changed, or a base found only by its version, needs `--force`.
- **An update asks before it replaces those changes.** Before an update, install, repair
  or load move would replace or stop loading a company plugin's local version with
  unpublished changes, magus asks Overwrite or Stop, per scope and across the repository's
  checkouts. With no way to ask (`--yes`, no terminal) it stops. Other marketplaces never
  ask, and removal never asks. The startup repair leaves such a plugin out and names it.
- **`e edit here` and `x remove skill` work on a plugin row.** A plugin with one skill
  acts on that skill, and one with several asks which. The footer leaves both keys out
  where no skill is in reach.

---

## [magus plugin 1.0.1] - 2026-11-17

### Fixed

- **The `market` skill finds changes made to a company plugin itself.** "Publish my
  edits" reads `plugins[]` from `market status` and publishes a changed plugin with
  `--from local-version`, after the skill copies. Needs magus 7.15.0.

---

## [meroku 2.4.0] - 2026-11-17

### Changed

- **The skills name `workload.policy` as the one key for the backend's IAM statements,
  as meroku 6.7.0 ships it.** The same key works on services and both task kinds;
  `effect` is optional (default `Allow`), `actions` and `resources` must be non-empty,
  and no two conditions in a statement share a `test` and `variable`.
- `workload.backend_policies` and `workload.policies` are described as never rendered:
  migration v33 moves `backend_policies` into `workload.policy`, and 6.7.0's generate
  refuses a leftover one and any non-empty `policies`. A managed policy is attached from
  `custom/post`, never listed in the env YAML.

### Added

- `meroku:extend` documents a `custom/pre` module's `backend_policies` output (6.7.0):
  how generate finds it, a fixed list with literal `actions`, and why a `for` of
  apply-time length fails with "Invalid count argument". It adds a check before the
  update to 6.7.0, because v33 turns old statements into live grants.
- `meroku:yaml`'s migrations and dangerous-fields references cover v33.
- `meroku:troubleshoot` gains a backend IAM section: the generate refusal, the plan
  failures from a `custom/pre` output, and backend `AccessDenied` on an older copy.

---

## [orchestrator 0.4.1] - 2026-11-17

### Fixed

- The session-record tests pass again after their testdata dates aged past the 7-day
  prune window. Both prune callers, the SessionStart hook and `orch-state prune`, read
  their clock from `ORCHESTRATOR_PRUNE_NOW` (epoch milliseconds) and use the real clock
  when it is unset or malformed. The test sandbox sets it, so fixed testdata dates no
  longer age out as the calendar moves. Binding a session still uses the real clock.

---

## [meroku 2.3.0] - 2026-11-17

### Added

- **The skills cover meroku 6.5.0's HMAC keys.** A `kms_keys` entry with `key_spec`
  `HMAC_224`, `HMAC_256`, `HMAC_384` or `HMAC_512` is an HMAC key (`GENERATE_VERIFY_MAC`)
  for requests between workloads in AWS; no new field. `sign` grants `kms:GenerateMac`,
  `verify` `kms:VerifyMac`, and the workload gets only `KMS_<NAME>_KEY_ARN`.
- `meroku:yaml`'s KMS keys reference gains an HMAC section: when to use one, a
  `generate-mac` / `verify-mac` example, the algorithm per type, the 4096-byte limit, and
  why a third party needs a signing key.
- `meroku:extend` maps HMAC between a project's own workloads to an HMAC `kms_keys` entry,
  never a custom `aws_kms_key` or KMS `policy`, and tells a copy older than 6.5.0 that
  HMAC keys need the update to 6.5.0.
- `meroku:troubleshoot` explains `AccessDeniedException` on `kms:GenerateMac` and
  `kms:VerifyMac`.

### Changed

- `KMS_<NAME>_PUBLIC_KEY` is named as set and reserved for signing keys only.
- The `key_spec_unchanged` warning is described as also covering a switch between a
  signing key and an HMAC key.

---

## [meroku 2.2.1] - 2026-11-16

### Fixed

- The vault references name `EVENT_DLQ_URL` among the variables a vault secret cannot
  become on an event consumer: meroku 6.4.0 refuses it there as it refuses
  `EVENT_QUEUE_URL`.

---

## [meroku 2.2.0] - 2026-11-16

### Added

- **`policy` is only for resources outside meroku.** `meroku:yaml` and `meroku:extend`
  state the rule: the env YAML describes the system, so it never carries an ARN, an
  account id or a generated AWS resource name, and never a `policy` statement for a
  queue, DLQ, bus, bucket, vault, KMS key or Valkey meroku creates. Another workload is
  reached through `events.produces`; a missing grant on meroku's own resource is a gap
  to fix in meroku. `meroku:yaml` shows a wrong and a right example.
- The skills cover meroku 6.4.0's event-consumer grants: `sqs:SendMessage` on the
  consumer's own queue, `SendMessage`, `GetQueueAttributes` and `GetQueueUrl` on its
  application DLQ, nothing on the delivery DLQ, and the reserved `EVENT_DLQ_URL`.
- `meroku:troubleshoot` answers `AccessDenied` on a meroku-managed resource with the
  update, `events.produces` or a meroku report, never a `policy` block.

---

## [meroku 2.1.0] - 2026-11-15

### Added

- **The skills cover meroku 6.2.0's KMS signing keys.** A request for a signing key is
  the env YAML's `kms_keys`: top-level keys (`key_spec`, default `ECC_NIST_P256`) and
  per-workload connections with `sign`, `verify` or `both`, which give the workload
  `KMS_<NAME>_KEY_ARN` and `KMS_<NAME>_PUBLIC_KEY`. Never custom Terraform.
- `meroku:yaml` gains a KMS keys reference: the keys, the variables and grants,
  signing and verifying in an application, removal in two applies, the 7-day
  scheduled deletion, the same-name trap, and why a changed `key_spec` is ignored.
- `meroku:troubleshoot` names each `meroku generate` refusal for `kms_keys` with its
  fix, and the plan warning for a changed `key_spec`.
- `meroku:extend` maps a signing key to `kms_keys`, and says how to tell a copy older
  than 6.2.0, which has none.

### Changed

- The skills are written against meroku 6.2.0. The schema stays v32: 6.2.0 adds no
  migration.

---

## [meroku 2.0.0] - 2026-11-15

### Changed

- **`/meroku:meroku` is the plugin's one command.** It explains how meroku works and routes
  the task: a new or changed env YAML to `meroku:yaml`, new AWS infrastructure to
  `meroku:extend`, a failed operation or a Fix with AI briefing to `meroku:troubleshoot`.
  Give it the task, or a briefing path: `/meroku:meroku .meroku/claude/<file>.md`.
- `meroku:yaml`, `meroku:extend` and `meroku:troubleshoot` are knowledge skills: hidden from
  the `/` menu, still chosen by the model on their own, and still loaded by Fix with AI.
- A `meroku` agent preloads the four skills for meroku work another workflow delegates. It
  investigates read-only and returns one proposal; it writes only a change the user approved.
- For AWS and Terraform themselves the skills rely on Anthropic's official plugins,
  `aws-core` and `terraform` from `claude-plugins-official`, and recommend installing them
  once when missing. The read-only rules now cover their MCP tools as well as the CLIs.
- `meroku:yaml` covers a new environment: meroku's "Create new environment" writes the file.

### Removed

- The typed commands `/meroku:yaml`, `/meroku:extend` and `/meroku:troubleshoot`.
- Notes on generic AWS behaviour (SNS subscription confirmation, the SMS spend cap, AWS
  profile mechanics), now left to the `aws-core` plugin.

### Migration notes

- Type `/meroku:meroku <what you want>` where you typed one of the removed commands. A
  briefing path after it works as it did after `/meroku:troubleshoot`.
- Fix with AI needs no change: its prompt loads `meroku:troubleshoot` through the model.
- Optional: `claude plugin install aws-core@claude-plugins-official` and
  `claude plugin install terraform@claude-plugins-official`.

---

## [meroku 1.3.0] - 2026-11-14

### Changed

- **The skills describe vaults as meroku 6.1.0 ships them (MTL-439).** Every vault declares
  its secret names in the YAML (`vaults[].secrets`: required, `[]` allowed, lower-case
  names), and only declared names reach a connected workload. The user sets, replaces and
  deletes the values in the web UI's Vaults tab; Terraform never writes or deletes them,
  and `meroku destroy` keeps them. The skills no longer say that vault secrets are found
  in SSM or that a terminal command is the normal way to set a value.
- `meroku:yaml` gains a vaults reference: the keys, what a change to the list does to task
  definitions, the order for removing a secret, the Vaults tab, and how to tell a 6.0.x
  project from a 6.1.0 one.
- `meroku:troubleshoot` and `meroku:yaml` carry the 6.1.0 `meroku generate` refusal for a
  vault without a `secrets` list, with its fix (the Vaults tab's "Import names from AWS"),
  and warn never to write `secrets: []` on a vault whose parameters are in use: the next
  apply would drop every vault secret from every connected task definition.
- A declared secret with no value is described as a plan warning, with its fix.
- `meroku:extend` names the 6.1.0 breaking change before it recommends the update, and
  lists what `meroku generate` refuses in 6.1.0.

---

## [magus plugin 1.0.0] - 2026-11-14

### Added

- **The magus plugin teaches magus (MTL-461).** Its `magus` skill explains profiles and
  scopes, `install` / `update` / `upgrade`, `doctor`, per-subagent model routing, every TUI
  tab, what to commit to git, worktrees, the shell alias and output styles. It is a short
  router; each area is a reference file read on demand, written from the magus 7.14.0
  source. It runs only commands that read, and a yes to `magus update` never also upgrades
  magus itself. Measured by bench MAG-1: three questions answered 15/15 with the plugin
  against 0/15 without.
- **The `market` skill moves here from setup.** It also lists skills and plugin folders in
  no company marketplace, and names the `magus edit` screen for doing the work by hand.
  Bench MKT-1 is repointed to `magus:market`.

---

## [setup 1.11.0] - 2026-11-14

### Removed

- **The `market` skill moved to the magus plugin.** Install `magus@magus` for it.

---

## [magus 7.14.2] - 2026-11-14

### Fixed

- **The help lists every TUI tab,** including 9 Styles and 0 Models, and `--no-refresh`
  says what it skips: adding, at startup, marketplaces this project uses but this machine
  lacks.
- **The Plugins tab's team help names profiles.** It told users to commit
  `extraKnownMarketplaces` in `.claude/settings.json`; it now says to install at PROJECT
  scope, commit `.claude/profiles.json`, and have teammates run `magus install` or
  `magus update`.
- **The README and docs match the commands.** No `magus claude` (it never existed), no
  `update --yes` (update never asks), and no `stale` status in `magus models status`.

---

## [magus 7.14.1] - 2026-11-14

### Fixed

- **Removing a plugin from PROJECT works when Claude Code records it at USER.** On the
  Plugins screen, the Project key on such a plugin failed with Claude Code's own message,
  "installed in user scope, not project", although the Scopes panel showed it in Project
  (MTL-465). magus now removes the plugin from the profile, and the project no longer
  turns it on.
- **A remove magus cannot do names the scope that holds the plugin.** When a plugin is on
  at USER or LOCAL but Claude Code records it at another scope, the scope key now says, for
  example, "multimodel is installed at USER scope, not PROJECT — remove it from USER",
  instead of Claude Code's message. Any other failure still shows as before.

---

## [setup 1.10.0] - 2026-11-14

### Added

- **The `market` skill publishes skill edits to the company plugin marketplace (MTL-452).**
  It drives `magus market` (magus 7.14.0 or later): it shows the plan, asks, applies with
  consent bound to that plan, and reports the version, the pull request and the installs that
  moved. It never runs git or gh by hand, and stays out of "update my plugins". Measured by
  bench MKT-1: publish 5/5 with the skill against 0/5 without.

---

## [magus 7.14.0] - 2026-11-14

### Added

- **`magus edit` opens the company marketplace screens (MTL-452).** The commands stay
  `magus market <verb>`; bare `magus market` now prints its help and points at
  `magus edit`.
- **A company marketplace carries the company's name.** `market create` and
  `market connect` take `--company <name>`, the create screen asks for it, and magus
  shows the marketplace as "by <name>" instead of a generic Company badge.
- **The screens manage plugins and skills edited here.** A plugin with skills edited in
  this project shows `● N skills edited here`, and its marketplace `● N plugins to push`;
  `p` pushes every edited skill as one new version (`market publish --plugin <p@m>`).
- **Skills and plugin folders in no marketplace are listed with a way in.** A section
  "Here, in no marketplace" lists this project's and the USER skills and plugin folders;
  `a` adds a skill to an existing or a new plugin (`market skill add --create-plugin`) or
  adds a plugin folder (`market plugin add <path> [--to <m>] [--name <p>]`).

### Fixed

- **The screens fit narrow terminals.** Rows cut long names with "…" and keep the scope
  badge, and paths show relative to the project or under `~`.
- **A plugin folder leaves the local list once a company marketplace holds it.**

---

## [meroku 1.2.0] - 2026-11-14

### Changed

- **The skills are written against meroku 6.0.0 and YAML schema v32.** `meroku:extend`
  sends a request meroku 6.0.0 covers to the env YAML, with the real keys: a queue per
  service (`events.subscribes`, `EVENT_QUEUE_URL`), the event bus and strict
  `events.produces`, the private data bucket, `policy` on services and tasks, vaults,
  Valkey and Amplify `custom_rules`. On an older copy it names the 6.0.0 key and the
  update, and a stop-gap's README names that update as its delete condition.
- It states the 6.0.0 breaking changes where an agent acts on them (strict PutEvents, no
  `CloudWatchFullAccess` on task roles, `event_bus.enabled` replacing event-task rules)
  and the new `meroku generate` refusals.
- `meroku:yaml` adds the new keys, the fields among them that replace resources, the v32
  migration, and that a YAML from a newer meroku is refused rather than loaded.

### Verified

- MRE-1 `sqs-for-ai-service` on a meroku 6.0.0 project (r4, `--trials 3`): with the plugin,
  3 of 3 Sessions put `events.subscribes` on the `ai` service with no custom Terraform;
  without it, 0 of 1 graded (2 errored).

---

## [magus 7.13.0] - 2026-11-14

### Added

- **`magus market` runs a company plugin marketplace on GitHub (MTL-452).** It creates a
  marketplace repo or connects an existing one, creates and deletes plugins, adds and
  removes skills, and publishes a skill edited in a project as the plugin's next patch
  version. Without push access, publish opens a pull request instead. Bare
  `magus market` opens its own screen; every operation is also a command
  (`market list`, `status`, `create`, `connect`, `remove`, `plugin create|delete`,
  `skill add|remove`, `publish`) with `--yes` and `--json`. A command run without `--yes`
  shows its plan and asks; with no terminal it writes nothing and exits 3.
- **Company marketplaces list first.** The Plugins tab shows them above magus with a
  `◆ Company` badge.
- **Teammates get the company marketplace from the profile.** A plugin from a company
  marketplace saved into a profile records where that marketplace lives, and
  `magus install` and `magus update` add it on a teammate's machine before planning. A
  teammate whose GitHub account cannot read it is told to ask the owner for access, and
  the rest of the update carries on.

### Fixed

- **`magus update` reads a plugin's new dependencies from the refreshed marketplace,**
  not from the copy installed before the update.
- **A marketplace with conflicting names is left out of update planning,** in the CLI,
  the previews and the Plugins tab alike, instead of updating from the wrong source.

---

## [madbench 0.12.8] - 2026-11-14

### Changed

- **The madbench skills are synced to madbench 0.58.1**, so /madbench:madbench and the bench
  agent describe the harness that is installed. The checks catalog now says that a Check
  whose `metric:` name is also written by an entry (`metrics.<name> = …`) refuses the bench
  at load. `madbench skills --check` reports `current`. Where Homebrew is not used (Linux),
  the plugin installs madbench v0.58.1 when madbench is missing, not v0.58.0.

---

## [madbench 0.12.7] - 2026-11-14

### Changed

- **The madbench skills are synced to madbench 0.58.0**, so /madbench:madbench and the bench
  agent describe the harness that is installed. The schema reference and checks catalog now
  say that a Check's `metric:` name binds in the top-level `metrics:` expressions as a sample,
  so `mean(<name>)` reads it, and that a Check without `metric:` binds no name there.
  `madbench skills --check` reports `current`. Where Homebrew is not used (Linux), the plugin
  installs madbench v0.58.0 when madbench is missing, not v0.57.2.

---

## [madbench 0.12.6] - 2026-11-14

### Changed

- **The madbench skills are synced to madbench 0.57.2**, so /madbench:madbench and the bench
  agent describe the harness that is installed. The schema reference now says a Scenario's
  `harness.args` is refused on a bench that declares the `mock` or `demo` harness, and that a
  claude-code bench moved onto either with `--harness` runs without them.
  `madbench skills --check` reports `current`. Where Homebrew is not used (Linux), the plugin
  installs madbench v0.57.2 when madbench is missing, not v0.56.0.

---

## [meroku 1.1.0] - 2026-11-12

### Added

- **`meroku:extend` decides where new AWS infrastructure goes in a meroku project.** It
  checks meroku's own default first, in the project's own `infrastructure/env/main.hbs`;
  a feature this copy lacks is named as coming in a later meroku release, with the sign to
  look for once it lands, and never written as a YAML key. When meroku is close but missing
  something, it picks one of three places beside meroku's code: `custom/terraform/<env>/`
  (or `_shared/`), the `custom/pre/` hook, whose `backend_env_vars` output is the only one
  meroku reads, or the `custom/post/` hook, which receives meroku's outputs. A meroku pull
  request comes last, only for a change every project would turn on. It never copies a
  meroku module, and writes a `README.md` in every custom folder: what it adds, why
  meroku's default cannot do it, why it is not a meroku pull request, and when it can be
  deleted. Written against meroku 5.6.
- The other three skills point at it: `meroku` from the project layout, `yaml` when the YAML
  cannot express a resource, `troubleshoot` when a failure is in `custom/`.

### Changed

- The `meroku` and `yaml` skill descriptions are shorter, to pay back listing budget for the
  new skill. What each skill does is unchanged.

---

## [dev 9.7.0] - 2026-11-12

### Added

- **Every claudish panel and session the dev commands start names its kind of work.** Each
  `team` run call and each `create_session` call passes `task_type`: `plan` (architect's own
  proposals), `plan-review`, `code-review`, `root-cause-review` (`/dev:fix`'s first vote),
  `audit`, `qa` (the blind test writer), `brainstorm`, and `debug` / `implement` in the
  agent-coordination examples. claudish 14.20.0 or later shows it on every slot and session
  row and in the herdr panel's run header. An older claudish ignores it, and nothing about
  how a slot runs changes.

---

## [designer 0.12.0] - 2026-11-12

### Added

- **The design judge and the review panel name their kind of work.** Procedure A's judge,
  the `/designer:review` panel and the self-check of `designer:ui` pass
  `task_type="design-review"` on their claudish `team` call. claudish 14.20.0 or later shows
  it on every slot row and in the herdr panel's run header; an older claudish ignores it.

---

## [multimodel 6.2.0] - 2026-11-12

### Added

- **`/team` names its task type on every claudish call.** Each `team` run call (both shared
  rounds included) and each `create_session` call passes `task_type`: judge, research, plan,
  debug, brainstorm, implement, test or collaborate. claudish 14.20.0 or later shows it on
  every slot and session row and in the herdr panel's run header. An older claudish ignores
  it, and nothing about how a slot runs changes.

---

## [claudish 2.17.1] - 2026-11-12

### Changed

- **The `claudish-usage` skill lists `task_type`** on `team` and `create_session` (claudish
  14.20.0 or later): an optional label for the kind of work, matching
  `^[a-z][a-z0-9-]{0,23}$`, shown on slot and session rows and in the herdr panel.

---

## [browser-use 2.1.0] - 2026-11-12

### Changed

- **The full MCP server starts only when a browser tool is called.** Each Claude Code session
  now starts a light front process (about 22 MB) that answers the opening handshake and the tool
  list itself. The first tool call starts the full server (about 100 MB) as its child. Before,
  every session kept the full server running from start to end, even when it never used a browser.
- **The full server stops after 10 minutes idle with no open browser session**, and starts again
  on the next tool call. It never stops while a browser session is open.
- **The child exits with the front.** On `/exit`, on a killed Claude Code, or on a crash, the
  front stops the child it started, and the browser goes with it. It never touches a process it
  did not start.

### Fixed

- **A plugin installed or removed in the magus TUI is written to the project's profile at
  once (MTL-425).** In a project with magus profiles, installing a plugin at PROJECT scope
  from the Plugins tab enabled it for Claude Code but left `.claude/profiles.json`
  unchanged, so there was nothing to commit. The next `magus update` then added it,
  printing `Added <plugin> to profile "<name>"`. The TUI now records each install, update
  and uninstall in the active profile as it happens, so `git status` shows the change
  straight away and a later `magus update` reports nothing. A removal already wrote the
  profile, but the next `magus update` repeated it as a `Removed` line and rewrote the
  project settings; that no longer happens either. USER and LOCAL installs still never
  reach the shared profile.

---

## [browser-use 2.0.1] - 2026-11-12

### Changed

- **The retry agent's default model is `claude-sonnet-5-5`.** It was `claude-sonnet-5`. The default
  applies when no model is set with `browser_set_agent_model` and no Browser Use key is set.

---

## [browser-use 2.0.0] - 2026-11-12

### Changed

- **The MCP server runs on browser-use 1.0.** browser-use 1.0 removed the classes the server
  was built on, so the server is now its own MCP server over 1.0's `Browser` and the browser
  harness's CDP channel. It keeps all 27 tools with the same names and parameters.
- **An element index is now the element's backend node id.** Read indexes from
  `browser_get_state` again after a page changes; an index from an older state can point at
  nothing.
- `browser_navigate` waits for the new document and reports when it is still loading after
  15 s. `browser_navigate`, `browser_go_back` and an ambiguous tab id return an error instead
  of a silent no-op.
- `retry_with_browser_use_agent` runs in its own local Chromium and checks the provider's API
  key before it starts one. Its output has no URLs line. The default gateway model is
  `bu-fast`.
- `browser_set_agent_model` builds the model when you set it, so a bad provider or key fails
  there and not on the next retry. `anthropic` does not accept a `base_url`.
- `~/.config/browseruse/config.json` is no longer read. Set the model with
  `browser_set_agent_model` or the environment.

### Fixed

- `browser_get_html` with a selector returns the element's HTML.
- `browser_get_state` lists controls inside same-site iframes, and their indexes work with
  click and type. Cross-site iframes are still skipped.
- `browser_export_session` exports the cookies of every origin, not only the current page.
- `browser_press_key` and `browser_keyboard` type printable keys. Chords stay commands.
- Closing a cloud session whose stop call failed reports an error and keeps the session, so
  closing it again retries. Before, the session was forgotten while the cloud browser kept
  running.
- A non-primary imported session downloads to `~/.config/browseruse/downloads`, not
  `~/Downloads`.

### Migration notes

- Profile directories the 1.x server created under `~/.config/browseruse/profiles/` are no
  longer used. You can delete them.

---

## [meroku 1.0.0] - 2026-11-10

### Added

- **`meroku`: skills for Claude Code sessions opened by meroku's Fix with AI.** Three skills
  for a meroku project, written against meroku 5.1 and env YAML schema v31. Install with
  `claude plugin install meroku@magus`.
- `meroku:troubleshoot` reads the `.meroku/claude/` briefing for a failed apply, plan,
  destroy or AWS SSO setup, investigates read-only, and fixes in the right place: a meroku
  bug in the user's meroku checkout, an edge case with the user one agreed command at a
  time, a configuration problem in the env YAML. It never writes to AWS directly, never
  edits the generated Terraform in `env/`, and asks before any write.
- `meroku:yaml` explains the env YAML schema, migrations and backups, and names any change
  that forces AWS to replace a resource before it is made.
- `meroku:meroku` explains how meroku turns the YAML into Terraform: the pipeline, the
  commands, the project layout and resource naming.

---

## [orchestrator 0.4.0] - 2026-11-10

### Added

- **Under herdr, a manager's children open as panes in its own tab, laid out for you.** After
  every child opens or closes, the tab is re-laid: the manager full height on the left, the
  children in columns of two, with focus left where you had it. A manager under tmux keeps
  its terminal slots exactly as before.
- **`scripts/child-pane.ts` runs a herdr child from open to close.** A manager opens, waits
  on, prompts, reads, lists and closes its children through it, and watches them by herdr's
  own agent state. Each input is checked against the pane's terminal first, so nothing is
  typed into a pane that a herdr restart gave to something else.
- **A tab holding panes the orchestrator did not open is left alone.** The layout refuses and
  says which panes, and the child still opens. Terminal slots the manager opened itself join
  the layout.
- **Triage asks once where new ticket windows open** when that is unclear: herdr inside tmux,
  or tmux with herdr installed. `scripts/orch-config.ts` stores your answer in `config.json`,
  and a manager never asks. `ORCHESTRATOR_MULTIPLEXER` overrides both detection and the
  stored answer.

### Changed

- **The multiplexer a session runs in is now checked against its process tree.** herdr
  variables inherited by a tmux running inside herdr no longer make that session count as
  herdr.
- **The launcher, the status band and the sidebar find herdr at `~/.local/bin/herdr`** when it
  is not on `PATH`, and every herdr call has a timeout.

---

## [setup 1.9.0] - 2026-11-10

### Changed

- **The status line takes light or dark from Claude Code's own theme.** It reads `theme` in
  `settings.json`: built-in themes by name, `custom:<name>` by the `base` in its theme file. A
  theme switch shows at the next refresh, including one that only rewrites a custom theme's file.
  The check starts no process, so on any theme but `auto` a run inside tmux no longer starts
  `tmux` to ask. `auto` works as before. `appearance` and `$STATUSLINE_APPEARANCE` still come
  first. The setting is shared by every session, so sessions on different themes follow the last
  `/theme` pick.

---

## [claudish 2.17.0] - 2026-11-10

### Changed

- **The status band picks light or dark from Claude Code's own theme.** The band's colours are
  unchanged; only the choice between the two sets is. A `/theme` pick repaints the band at once,
  and a rewritten custom theme file shows by the next turn end. `auto` works as before: the tmux
  client, then `TERM_THEME`. The setting is shared by every session, so sessions on different
  themes follow the last `/theme` pick.

---

## [orchestrator 0.3.0] - 2026-11-09

### Added

- **A status band above the prompt lists the sessions of your ticket family.** One row per
  session: its name, level, ticket, status (`working`, `idle`, `waiting`, `blocked`, `done`
  or `gone`), tasks done over total, and what it waits on. Each row has Jump (focus its tmux
  window or herdr tab), Show (its live screen, task list and dependencies in a panel), Open
  (its ticket in the browser) and Msg (a message to it prefilled in your prompt). Triage sees
  the whole family, a manager sees triage, itself and its children, and `More` opens the full
  list when the rows do not fit. A session outside an orchestrated family draws no band.
- **Triage is the only session that changes tickets, and a hook holds managers and children
  to it.** A `PreToolUse` guard reads the session's role from its own record and refuses, for
  a manager or child, starting ticket sessions, creating tickets, editing a title or
  description, every label change and any write to another ticket, naming triage as the
  route. A manager still sets its own ticket's state and assignee and comments on it; a child
  writes to no ticket. A Bash command that names `gh` with a tracker word, or the launcher,
  runs only as a plain command in an allowed form, so a loop, `$(…)`, an unquoted heredoc
  that substitutes, `eval`, `sh -c` or a pipe into a shell around it is refused, and so is a
  script written by a heredoc and run in the same command. Triage and
  plain sessions pass, and the guard fails open.
- **`scripts/orch-state.ts` keeps each session's status record.** The role skills call it to
  register, replace the task list, record a dependency on a session, pull request or release,
  mark the session blocked or done, and hold a shared environment. Records survive `/clear`,
  a resume and a triage restart.
- **The herdr sidebar shows each session's state.** Under herdr, a session publishes its role,
  ticket and state to the sidebar after each `orch-state` write and when it starts, and clears
  them when it ends.
- **A product workbook.** Triage keeps the product's standing rules, release procedure, repos
  for children, shared environments and decisions in a committed
  `.claude/orchestrator/workbook.md`, asking you once for anything missing. The skills also
  carry a packing rule (related work goes into one ticket) and shared rules for routed
  findings, shared environments, leftover branches and the scope of a release.
- **A missing `bun` is reported once at session start**, with the fix, by the shared deps
  check.

### Changed

- **The launcher records who it starts.** It writes a one-shot launch claim (role, name,
  ticket, parent) and passes only its id on the line it types, so the new session binds to
  its role as it starts and a session nested inside it stays plain. `--ticket '<id>'` and
  `--ticket-url '<url>'` name the ticket; a bare number or `#N` becomes `owner/repo#N` from
  the checkout's origin.
- **The plugin's bun test files are named `*.spec.ts`**, so `*.test.ts` is left to the
  engine-kit tests that `claude plugin test` runs.

---

## [claudish 2.16.1] - 2026-11-08

### Fixed

- **A notice that was not delivered now shows before the agent badge in the band header.** A
  narrow band cuts the header from the right, and the agent badge can take up to 32 cells. With
  the warning after the badge, a narrow band dropped "N notices not delivered" and kept the
  agent's name. The warning now comes first, so the agent's name is the part a narrow band
  drops.

---

## [claudish 2.16.0] - 2026-11-07

### Added

- **The status band shows a run's task type and its agent as badges.** A `/multimodel:team`
  run gets an orange badge with its type (`research`, `plan`, `implement` …) after its name,
  read from the run's session folder (`team-<type>-<stamp>-<digits>`). The run is then named
  by its start time (`team 21:54:39`). The agent every slot loaded (`dev:researcher`) moves
  from plain text to a blue badge.
- **"Top models" means the Flagship tier.** The claudish-usage skill maps "top", "best" and
  "strongest" to the Flagship section of `list_models`. A Luxury model is picked only when the
  user says "luxury" or names the model. Measured by the new TM-1 bench.

---

## [multimodel 6.1.0] - 2026-11-07

### Changed

- **`/multimodel:team` names its session folder after the task type**
  (`team-research-20261107-215439-7518`), so the claudish band can show the type.
- **Flagship picks never take a Luxury model.** The plan type picks from the flagships, and
  "flagships" and "top models" mean the Flagship section of `list_models`.

---

## [orchestrator 0.2.1] - 2026-11-08

### Fixed

- **A new ticket window no longer takes your focus under tmux.** The launcher opened it with
  `tmux new-window` and no `-d`, so the window came to the front and keys you were typing
  landed in its `git pull --ff-only && …` line and broke it. It now opens in the background,
  as herdr tabs (`--no-focus`) and child slots already did.

---

## [terminal 5.6.1] - 2026-11-07

### Changed

- **tmux-mcp 2.2.0.** `open-pane` takes `layout: "agent-grid"`: the agent's pane stays full
  height on the left and its visible slots fill a grid on the right, laid out again on every
  open and close. Panes the server does not own are never moved. `capture-pane` returns the
  screen text in its structured result too.

---

## [orchestrator 0.2.0] - 2026-11-07

### Added

- **Any tracker, with Linear and GitHub Issues built in.** The skills and
  `/orchestrator:start-ticket` talk to a tracker through four actions: read a ticket, read its
  labels, set it in progress, add a progress note. `ABC-123` and Linear URLs go to a Linear
  MCP server; `#123`, `owner/repo#123` and issue URLs go to `gh`. Any other tracker is the
  one the product repo's `CLAUDE.md` describes, else it is asked once and stored. The colour
  comes from the labels, matched loosely: `bug` or `Bugfix` red, `feature` or `enhancement`
  green, `improvement` blue.
- **`scripts/ticket-ref.ts`** turns a ticket reference into its tracker, id, colour and
  window name, so the command no longer builds them by hand.
- **herdr.** Inside herdr the launcher opens a tab in the current workspace that does not
  take focus; inside tmux, a window as before. `ORCHESTRATOR_MULTIPLEXER` picks one when
  both are present.

### Changed

- **Children run in visible terminal slots in the manager's own window**, through the
  `terminal` plugin's `mux` server: the manager opens the lowest free slot, types the child's
  start line, answers its setup questions and menus, and on the child's report types
  `/quit`, removes its worktree and closes the slot. Ten at most is the soft limit.
  `ticket-window.ts --split` is removed; `--print-line` prints the start line for a slot.
- **The launcher checks that the first prompt landed.** If the prompt is not on the screen,
  it types it once more, then logs `SENT`, `SENT (unconfirmed)` or `NOT_SENT` (exit 8). A
  folder Claude Code was never trusted in logs `UNTRUSTED` (exit 7) and frees the lock at
  once.

---

## [multimodel 6.0.0] - 2026-11-07

### Changed

- **`/multimodel:team` runs each task as one of eight task types, each with its own result.**
  The types are judge, research, plan, debug, brainstorm, implement, test and collaborate.
- **A plain task that used to vote can now give a report, or ask.** `--type` sets the type.
  Without it, the task's words select it. Only a task that starts with a review word (review,
  audit, check, validate, verify) is a judge run with no flag. When the words match no type,
  or more than one, the command asks. judge is the blind APPROVE/REJECT vote from before. To
  get a vote as before, pass `--type judge` or `--threshold`.
- **`--workspace isolated|shared`.** In an isolated run, no model sees the output of another
  model. A shared run has two rounds: in round 2, each model reads all round-1 answers and
  responds. research, plan and debug are isolated by default and can run shared. brainstorm is
  shared by default. judge, implement and test run isolated only, and collaborate runs shared
  only. The command refuses a bad type and workspace pair before anything starts.
- **implement and test run each model in its own git worktree, then offer a pick.** All
  worktrees start from the same commit. The result shows each diff with its test result, and
  you apply one diff or none. Nothing is committed. test writes tests blind, from `--spec` and
  `--contract` only. These types need claudish 14.13.0 or later.
- **collaborate takes turns in your folder.** One model at a time edits your working tree, and
  each turn sees the turns before it. The edits stay uncommitted, and the report prints how to
  undo them.
- **The preferences file is used as written.** `/team` does not check a saved model, agent or
  timeout against what is installed, and does not replace a value that looks wrong. When a
  preference makes slots fail, the report names it. Saved `defaultModels` serve judge only.
  The other types use `contextPreferences` for their type, or compose a panel.
- **Effort comes from the table for each type.** judge still runs every voter at one level.
  The other types take each model's level from the `list_models` section "Recommended effort
  by task type" and do not ask. `--effort` sets one level for all slots.
- The `enforce-team-rules` hook checks judge prompts only. The `multi-model-validation` skill
  describes the judge type and points to `/multimodel:team` for the other types.
- Measured on madbench 0.57.1: TTY-1 passed 23 of 24 on the eight plain-task Scenarios across
  three model families, and 11 of 12 on the test Scenarios. TEF-1 passed 21 of 21. CLA-4
  passed 3 of 3: a plan run passes the agent saved in `agentPreferences`.

---

## [dev 9.6.2] - 2026-11-07

### Changed

- **`/dev:architect` gets its multi-model proposals from `/multimodel:team --type plan`.** Each
  model proposes the one approach it would build, so N models give N alternatives with their
  trade-offs. Phase 2 uses each proposal as one alternative, with the name of its model. The
  command no longer reports a consensus or a vote. Without multimodel, it makes one claudish
  `team` call in the same plan shape.

---

## [claudish 2.15.1] - 2026-11-07

### Changed

- **The `claudish-usage` skill's Team Mode Integration names the judge type of `/team`.**
  It says that the other read-only types use the same `team` call with their own prompt and
  `require_pattern`, and that the writing types use one `create_session` for each model.

---

## [setup 1.8.1] - 2026-11-07

### Changed

- **`/setup:project` describes multimodel as task-typed team runs.** The recommendation row
  says votes, research, plans and implementations, and delegation, not team voting only.

---

## [orchestrator 0.1.0] - 2026-11-07

### Added

- **`orchestrator`: parallel ticket work as three levels of Claude Code sessions.** A triage
  session owns every ticket, the plan, the status and overlap checks, and writes no code
  (`/orchestrator:triage`). Each ticket gets a manager session in its own tmux window and
  worktree that starts `/dev:fix` or `/dev:dev` from the ticket's label and owns the work
  through release (`/orchestrator:manager`). Parts in other repos go to child sessions in
  panes beside their manager (`/orchestrator:child`). Messages run child to manager to
  triage. Needs bun, tmux and git.
- **`/orchestrator:start-ticket <ID>`** reads the ticket, picks the window colour from its
  label, opens the window through the bundled launcher and sets the ticket In Progress.
- **The launcher, `scripts/ticket-window.ts`,** runs `git pull --ff-only`, `magus update`
  when magus is installed, and Claude Code in a new worktree, then types the first prompt once
  Claude Code is up. One start at a time per checkout, enforced by a lock. Set
  `ORCHESTRATOR_LAUNCH` or pass `--launch` to use your own launch command, and
  `ORCHESTRATOR_STATE_DIR` to move its log and locks.
- What the plugin needs about a product (tracker, status script, release steps) is read from
  the product repo's `CLAUDE.md`. A missing answer is asked once, then stored: anything naming
  a client in Claude Code memory, team procedure in `CLAUDE.md`.

---

## [claudish 2.15.0] - 2026-11-06

### Added

- A finished tab of the Show panel draws the session's real Claude Code screen again, and it
  scrolls (MTL-373). claudish reopens the finished session read only, only for the tab you look
  at; each tab you open stays open while the panel is open, and all of them close when the panel
  closes. Nothing typed can reach it, and it starts no turn. Needs claudish 14.15.0 or later.
- Each tab has a Screen / Text switch. Text draws the session's conversation as plain lines that
  scroll in the panel, from the first turn. It is also what a finished tab shows when its screen
  cannot be reopened, and with claudish 14.13.0 or 14.14.x. With an older claudish the panel shows
  no switch and draws the screen, as before.

### Fixed

- The status mod's scroll and transcript reads no longer ask for permission in a session that
  is not in bypass mode.

---

## [terminal 5.6.0] - 2026-11-06

### Fixed

- **The terminal plugin now uses tmux-mcp v2.1.1, which fixes three pane defects and
  adds herdr (MTL-344).**
  - **The first command into a new pane runs.** The server waits until the pane's shell
    is ready before it types, and checks that the shell took the input. Before, a
    command sent while zsh was still loading `.zshrc` sat in the input line and never
    ran. `execute-command` never types a command twice: if the command did not start,
    the call fails and says so.
  - **Helper panes are reused, and your own panes are never taken.** The server reuses
    only a pane that carries its own slot marker. Before, slot 1 could take over an idle
    shell you had opened.
  - **Panes land where the placement rule says:** slot 1 beside the agent, slot 2 under
    slot 1, slot 3 under the agent.
  - **`execute-command` works when your shell is not zsh.** It reads the exit code in the
    shell the pane really runs. Before, a bash user's call hung forever, because the
    plugin starts the server for zsh. Every wait now ends: if the exit code cannot be
    read, the call returns `exitCode` -1 with a note saying why.

### Added

- **herdr works like tmux.** When Claude Code runs inside herdr, tmux-mcp detects it at
  startup and opens visible slots as herdr panes. The agent uses the same tools in both.
  herdr 0.9.1 or later is needed only if you work in herdr.

---

## [magus 7.12.1] - 2026-11-07

### Fixed

- **Text typed into a magus input dialog is visible on a light terminal theme
  (MTL-391).** The dialog that edits an Alias tab value and names a new profile painted
  its text white, which vanished on a light background. It now uses the terminal's own
  text colour.
- **Agent teams is one switch in the Alias tab (MTL-391).** It replaces the separate
  Agent teams and Teammate panes rows, which did nothing apart. Turning it on picks where
  teammates run (`tmux`, `iterm2`, `in-process` or `auto`) and writes both
  `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and `--teammate-mode` into the alias. An alias
  written by 7.12.0 with agent teams on and no teammate mode reads back as `auto`, which
  is what Claude Code used for it.

---

## [magus 7.12.0] - 2026-11-06

### Added

- **The Alias tab sets a context window size and starts agent teams in split panes
  (MTL-386).** Three new options:
  - **`--autocompact`** (Context) sets the window size Claude Code compacts the
    conversation at: `auto`, or 100k to 1M tokens (`200k`, `1m`, `200000`, or `200` as
    shorthand for 200k). A value Claude Code would refuse, such as `50k`, is refused here
    with Claude Code's own reason, and the old value stays.
  - **Agent teams** (new Agent teams group) turns on Claude Code's agent teams. The alias
    sets `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` before `claude`, because Claude Code has
    no command-line flag for it. In fish the alias starts with `env`.
  - **`--teammate-mode`** picks where teammates run: `tmux` opens each teammate in a split
    pane when the session starts inside tmux, `iterm2` uses iTerm2 panes, `in-process`
    keeps them in the same terminal, and `auto` picks for you. Choosing it turns agent
    teams on too.

  An alias that uses none of the new options is written exactly as before.

---

## [claudish 2.14.0] - 2026-11-03

### Added

- The Show panel scrolls back through a session's earlier output (MTL-369). The wheel or the
  scroll keys over the panel scroll the shown session's own transcript, as they would in that
  session, and the panel shows the move at once. The session goes back to its live output when
  you scroll down past it, when you switch tabs, or when you press Hide. Needs claudish 14.12.0
  or later; with an older claudish the panel shows the current screen only, as before.

---

## [magus 7.11.8] - 2026-11-03

### Changed

- **`magus update` pulls only the marketplaces your plugins come from, at most once an
  hour (MTL-365).** Before, every run in every project pulled every marketplace
  registered on your machine, including ones you install nothing from. Now a
  marketplace is pulled only when one of your plugins comes from it, at any scope:
  USER, PROJECT or LOCAL. A marketplace pulled less than an hour ago is not pulled
  again, whichever project you run `magus update` in. A pull that failed is tried
  again on the next run. Press `r` in magus to force a fresh pull. The marketplaces
  row says how many were refreshed, how many were refreshed in the last hour, and how
  many were skipped.

---

## [magus 7.11.7] - 2026-11-02

### Fixed

- **`magus update` no longer hangs on the marketplaces step (MTL-365).** A marketplace
  clone whose `git pull` timed out could hold the step for minutes; one run reached 56
  minutes on `5/6 … refreshed`. git was stopped at 30 seconds, but its `ssh` kept running,
  and magus waited for ssh. Now each git call gives up at its own timeout whatever ssh
  does, and each marketplace gets at most 65 seconds before magus stops its git, marks
  the clone as failed and moves on. A failed clone is left exactly as it was, just not
  refreshed. The same applies to the catalog step when it falls back to git. SSH
  passphrase and security-key prompts still work. The progress row names the last
  marketplace that finished, not the one still running.

---

## [magus 7.11.6] - 2026-11-02

### Fixed

- **The MCP Registry screen installs servers that actually run (MTL-342).** Some registry
  rows are packages, not web addresses, and magus wrote every one as a web address. The
  entry could never connect, and the screen still said Installed. A `pypi:` row now installs
  as `uvx <package>` and an `npm:` row as `npx -y <package>`. Web rows work as before. Rows
  of any other kind (`oci:`, `mcpb:`) are not installed. A popup says why and nothing is
  written. A package name that is empty or looks wrong is refused the same way. The detail
  pane shows what a package row will run, and tells you it may need API keys or settings
  that magus doesn't add. Checked against the live registry: `com.mcparmory/notion` and
  `io.github.YawLabs/npmjs-mcp` install, and Claude Code lists both as connected.
- **The MCP Registry screen installs the row you see (MTL-337).** Install, remove and the
  Installed mark follow the highlighted row while you search. `d` removes a server you
  installed. Before, Enter could install a row from the old list while a search was still
  loading. When you search for a brand, its official server is listed first and carries an
  `official` badge. An empty search badges nothing.

---

## [dev 9.6.1] - 2026-11-01

### Fixed

- **`/dev:qa` external writers read their own prompt (MTL-283).** claudish hands every prompt
  to a child as a file, `claudish-mux-*/launch-*/turn-<n>.md`. The blind `qa-engineer` allowed
  no Read of it, so it refused its own task, returned BLOCKED, and claudish ended the run
  `FAILED prompt_not_read`. Every external-writer run failed this way, for every model family.
  The agent now may Read the file its prompt arrived in, and only that one, and lists it under
  `Files Read` as `(prompt delivery)`. `/dev:qa`'s writer and analyst prompts name the same
  exception, and its Phase 2 blindness check accepts that file and still flags every other path
  outside the sandbox. `/dev:dev` Phase 6 carried its own copy of the writer prompt and the
  check, and gets the same change. `check:qa-writer-contract` pins all four sites. Phase 2 checks the reads from claudish's
  transcript, and accepts only the first one as the prompt file.

---

## [code-search 8.7.0] - 2026-11-02

### Added

- **A new git worktree starts with code-search already set up.** A linked worktree now reads
  the main project's code-search settings, so the engine you chose, an ignored or dismissed
  setup and your engine entries carry over, and the setup question is not asked again in
  every worktree (MTL-153). The main project's settings are only read, never written.
- **A new worktree starts from a copy of the main project's index.** When the main project
  has a healthy index for an engine that can be copied, the first session in a new worktree
  copies it, then updates only the files that differ: the commits between the main project's
  index and the worktree, plus uncommitted changes. If the main index is behind, it is
  refreshed first by the engine's own incremental update; if that cannot run, the stale copy
  is taken and caught up in the worktree. The copy is never a shared file, and a broken main
  index is never copied. This is the one case where code-search writes to the main project.
- **Status messages say what happened.** The session start reports "Started from the main
  project's index" with the number of files updated, says when the main index was refreshed
  first, and says when a start could not finish and the normal setup question follows. In a
  worktree whose main project has no index, the setup flow is unchanged and adds a one-line
  tip to index the main project first.
- **Engines declare how their index behaves in a worktree.** Each engine in the catalog
  states where its index lives, whether it can be copied and whether it updates
  incrementally, so a new engine gets worktree support by declaring it. mnemex keeps its own
  multi-level index and is left to manage worktrees itself; an engine whose index holds
  absolute paths gets no copy and indexes from scratch as before.

---

## [aside 1.0.0] - 2026-11-01

### Added

- **`aside`: hand browser tasks to Aside, your own AI browser.** The `aside` skill teaches Claude
  to treat Aside as a subagent that already has your logins, history and memory: it writes a
  real task brief, runs `aside exec` in a split terminal pane when the terminal plugin is
  present, updates you while it runs, and steers or stops it. It names the local or remote
  Aside that runs the task, and it asks you for help only when Aside is blocked.
  `/aside:doctor` checks the CLI, the sign-in and the hosts. It is an alternative to
  `browser-use` for work in your accounts (MTL-335). Needs the aside CLI.

---

## [magus 7.11.5] - 2026-10-31

### Fixed

- **`d` removes a plugin that is no longer published, and it stays removed.** On the Plugins
  screen, `d` on such a plugin failed with "was not removed" when other projects on this
  machine still had it installed (MTL-332). Claude Code answers "installed in project scope,
  not user" in that case, which also means there is nothing to remove here; magus now reads it
  that way. `d` also drops the plugin from every profile that lists it, not only the one in
  use, so it no longer reappears after the next profile switch.
- **`magus update` removes those plugins too.** A plugin no longer published that only your
  other profiles list was never checked: `magus update --check` said nothing was behind while
  the Plugins screen showed it as deprecated. `magus update` now removes it and drops it from
  every profile that lists it, and `--check` reports it until you do. A plugin that is still
  published and only another profile lists is left alone.

Settings changes you make while magus is open are kept when a plugin is removed.

This edits your project's profiles for profiles you are not using. Commit
`.claude/profiles.json` to share the change with your team.

---

## [magus 7.11.4] - 2026-10-29

### Fixed

- **Your USER plugins no longer appear in a new project's profile.** On the first run in a
  project that turns on no plugins of its own, "Save what you have as a new profile" saved the
  plugins installed at USER into the PROJECT profile (MTL-323). They then showed as installed
  at both USER and PROJECT. magus now saves only the plugins the project turns on, so such a
  project gets an empty profile and USER plugins show at USER only. `magus install` and
  `magus update` in such a project say there are no plugins to save, instead of offering your
  USER plugins.

A project set up by an earlier version keeps those plugins in its profile. Remove them at
PROJECT in magus, or delete the project's profiles and run magus again.

---

## [setup 1.8.0] - 2026-10-29

### Changed

- The status line's context bar measures against Claude Code's auto-compact window, so it shows
  how close the session is to compacting (MTL-317). On 1M Opus with a 400k window it showed 36%
  while Claude Code said 3% until auto-compact; the two now agree. The bar fills toward the
  compaction trigger (the window less 33k, output tokens counted) and is labelled `400k|1M`,
  or `355k/400k|1M` above 50%.
- The window is read as Claude Code reads it: `CLAUDE_CODE_AUTO_COMPACT_WINDOW` first, then the
  user, project, local and managed settings, where a per-model
  `modelSettings.<model>.autoCompactWindow` beats the top-level `autoCompactWindow`. With no
  window set, or auto-compact turned off, the bar measures the model window as before. The
  answer is cached per session and re-read when a settings file changes.

### Added

- `context_autocompact` in the status line config, on by default. Set it to `false` to measure
  against the model window instead. `/setup:statusline-customize` offers it.

---

## [claudish 2.13.2] - 2026-10-29

### Fixed

- A forecast panel left open in a session that is not on claudish's Codex pool now closes and
  draws nothing (MTL-312). 2.13.1 hid the band and stopped its poll, but a panel opened before the
  update kept showing the last report.

---

## [claudish 2.13.1] - 2026-10-29

### Fixed

- The allowance band now appears only in a session that claudish launched on its Codex pool, with
  a `cx@` or `codex@` model (MTL-312). A plain Claude Code session, or a claudish session on another
  provider, no longer shows the Codex pool's band and never asks claudish for the report.
- `TERM_THEME` picks the light or dark colours only when it is exactly `light` or `dark`, in
  lowercase, as magus and the status line read it (MTL-311). `LIGHT` or ` light ` now means dark.

---

## [claudish 2.13.0] - 2026-10-29

### Added

- An allowance band above the prompt for claudish's pooled Codex accounts (MTL-266): the account
  in use by its number, its 5-hour and weekly minis, a pace gauge centred on the safe pace, the
  speed per hour, and a ruler from now to six days ahead with each takeover, its likely window,
  any time with no allowance left, and allowance that would go unused before a refill.
- A forecast panel behind the band's `[ Show ]`: the next switch with each account's allowance
  left and time to refill, the likely window in hours, the speed gauge and the hour-by-hour
  likelihood of the switch; a week strip of which account is in use, with a `slower` row when
  claudish sends that scenario; speed against the safe pace; and what is left per account.
- `allowance_status` joins the read-only claudish calls the plugin allows without a prompt.

### Changed

- The status mod picks its light or dark colours from the tmux window showing the session, then
  `TERM_THEME`, then dark. It no longer reads Claude Code's `theme` setting, which every session
  shares, so a `/theme` change in one session no longer repaints another.

### Notes

- Everything the band and panel draw comes from claudish's `allowance_status`; the plugin
  forecasts nothing itself. The band needs claudish 14.5.0 or later, the switch likelihood
  14.8.0. The `slower` row appears once claudish sends `trajectory.slower`.

---

## [magus 7.11.3] - 2026-10-27

### Fixed

- **Removing a deprecated plugin in a git worktree now removes it.** In a worktree, a plugin
  installed in the repository's main folder showed as deprecated, but `d` did nothing: the
  popup closed, no error appeared and the plugin stayed. magus now removes the plugin from
  the main folder, where it is installed, and reads the result back. The plugin is then gone
  from the main folder and from every other worktree of the repository, because they share
  that install. `magus update` follows the same rule and no longer reports success while the
  plugin is still installed there.
- **A failed removal shows its error.** `d` ignored every error from
  `claude plugin uninstall`. Now it ignores only "not installed in <scope> scope". If magus
  cannot confirm that the plugin is gone, it reports the removal as failed.

The main folder's profile can still list the plugin after a removal that started in a
worktree.

---

## [Marketplace 13.9.2] - 2026-10-27

### Changed

- **`madbench` v0.12.5**: the madbench skills are synced to madbench 0.56.0, so
  /madbench:madbench and the bench agent describe the harness that is installed. The Glossary
  says "stage" where it used "layer": the four stages one run passes through are Declaring,
  Running, Results and Reports. The skills also cover MCP calls that the harness moves to the
  background (a `background_task` of kind `mcp`) and the `task-open` and `task-close` Events.
  `madbench skills --check` reports `current`. Where Homebrew is not used (Linux), the plugin
  installs madbench v0.56.0 when madbench is missing, not v0.55.0.

---

## [Marketplace 13.9.1] - 2026-10-24

### Changed

- **`madbench` v0.12.4**: the madbench skills are synced to madbench 0.55.0, so
  /madbench:madbench and the bench agent describe the harness that is installed. They now cover
  the Driver key `commands:`, which lists the slash commands a steering Driver may type
  (claude-code's default: `/clear`, `/compact`), and the Guard path `driver/commands`. They say
  that a portable `session:match` with `event_type: hook` reads a hook's output, and that a hook
  which injects context counts as two Events. They list `madbench changelog`, and note that
  `madbench --version` now works. `madbench skills --check` reports `current`. Where Homebrew is
  not used (Linux), the plugin installs madbench v0.55.0 when madbench is missing, not v0.53.0.

---

## [claudish 2.12.0] - 2026-10-24

### Added

- The status band names the subagent each run batch runs as (MTL-191). The batch header shows
  the agent once, such as `◆ claudish  plan-review · 2 running · dev:reviewer`, or
  `mixed agents` when the rows differ, and then each row names its own. The Show tab's first
  line is `Agent: dev:reviewer`.
- A finished row that asked for an agent and loaded a different one, or none, shows
  `requested dev:reviewer, loaded none` in warning colour. Its Show tab line adds the
  `agent_rejected` reason when claudish refused the agent.

### Changed

- The agent line takes one row of the Show tab in every tab of a band that has agents, so
  switching tabs never resizes the live sessions. A band with no agents keeps today's layout.

### Notes

- Agents show with claudish 14.3.0 or later, which adds `agent_requested` and `agent` to every
  session and team slot row. An older claudish sends neither field, and the band looks the same
  as before.
- claudish fills `agent` only after it reads the child's transcript, a few seconds into
  `RUNNING`. Until a slot finishes, a missing agent reads as `Agent: dev:reviewer (requested)`,
  never as a mismatch.

---

## [dev 9.6.0] - 2026-10-24

### Changed

- `/dev:qa` and `/dev:dev` Phase 6 try GPT, then Gemini, then another non-Claude family for
  the test writer, and ask the user when none can write, instead of silently using a Claude
  writer (MTL-169). Each family's top-tier model resolves live; a `--model` the user names is
  that family only. A Claude writer runs only when the user picks it, or inside a nested
  claudish session, and is recorded as `not blind across families`.
- Failure analysis and test fixes run on the writer's model, in the writer's sandbox
  (`STOP_AT: analyse`). The report and `writer.txt` carry `writer:`, `analyst:` and `fixer:`
  lines.
- Phase 4 creates or edits no test files, even where the requirements ask for tests. Phase 6
  writes them blind. `dev:developer` adds tests only when the dispatch prompt does not say to
  write none. An existing test that fails because the spec now requires new behaviour is
  recorded under `## Expected test failures` in `implementation-log.md`, does not count as a
  failed quality check, and goes to the Phase 6 analyst, which updates it from the spec.
- Step 6.4 no longer carries its own copy of the writer procedure. It points at `/dev:qa`
  Phase 1, whose copy had drifted to an `agent` form that fails as `agent_rejected`.
- `/dev:dev` Phase 6 builds the sandbox agent copy and the `tests.before` snapshot the writer
  procedure needs. Each family starts from a clean sandbox. `qa-engineer` accepts
  `RESULTS_PATH` and analyses without re-running Plan, Implement and Run.
- An analyst session reuses the writer's `create_session` arguments but not its sandbox
  reset or its "no test changed" check, and its prompt asks only for analysis and
  TEST_ISSUE fixes. Phase 4's expected failures sit in their own file and go into every
  analyst call. `/dev:dev` grants `list_sessions`, which the writer procedure polls.

### Why

- When claudish was absent, or the GPT writer failed, both commands fell through to a Claude
  subagent with no question. Tests from the same family as the implementer are not blind in
  the way the procedure claims. 43 contract tests in `scripts/check-qa-writer-contract.test.ts`
  pin the new wording: 40 fail on the 9.5.1 text, and all 43 pass on this one.

---

## [Marketplace 13.9.0] - 2026-10-24

### Changed

- **`claudish` v2.11.0**: `claudish-usage` teaches the model-name and effort checks of
  claudish 14.4.0 (MTL-230). `team`, `create_session` and `run_prompt` refuse a bare name
  outside the recommended list and start nothing: `unknown_model` for a family name such as
  `gpt`, `not_recommended` for a catalog model such as `gpt-5`. The skill says to pass bare
  names, to take the newest model of a named family from `list_models`, and to add
  `user_required_model` only for a model the user named. It also adds the per-model effort
  flow: read the effort row from `list_models`, pass it in `efforts` or `effort`, and answer
  `needs_effort` by picking the task column.
- The plugin rule catalog's pinned claudish tool schemas (rule `MC-01`) now match claudish
  14.4.0: `team`, `create_session` and `run_prompt` accept the effort and `user_required_*`
  parameters, and `run_prompt` no longer accepts `max_tokens`.

### Why

- claudish 14.4.0 made these refusals part of the MCP contract. Its recommended-effort bench
  (run13) showed `not_recommended` fire in 2 of 6 runs before the agents corrected to a
  recommended model. With the rules in the skill, the first call is the right one.

---

## [Marketplace 13.8.1] - 2026-10-23

### Fixed

- **`dev` v9.5.1**: the CLI review route, used when claudish is absent, reads each reviewer's
  screen from a terminal log, not from the pane (MTL-224, MTL-171). Every reviewer CLI now runs
  under `script -qF`, which records its terminal to `tty-<slot>.log` beside its report and
  flushes on every write. The banner check, the dialog checks and the failure report read that
  log. A missing `dev:reviewer` agent now fails at once with `agent_not_loaded`, even when the
  CLI exits before the first poll. Claude Code's trust dialog is answered with Down, then
  Enter: its default is "No, exit", and the old Enter exited. A claudish server that is still
  connecting gets up to 60 seconds before the route is picked.
- **`dev` v9.5.1**: a long review on the CLI route is no longer cut off at 10 minutes. A
  reviewer CLI keeps running while its terminal log grows, up to 45 minutes. A CLI idle for 5
  minutes with no report fails as `stalled` and is re-run once. One still working at 45 minutes
  fails as `timeout` and is not re-run. A pane is closed only after its result is decided.
- **`dev` v9.5.1**: on the nested route, `/dev:fix` and `/dev:audit` write one record per gate,
  the `gate route:` line, not a second "skipped" line with a different reason.
- **`dev` v9.5.1**: on the CLI route the user is told once that reviewers run with permission
  prompts turned off. `/dev:audit` asks first when the code under review is not the user's own,
  and launches nothing on a no.
- **`multimodel` v5.9.1**: `multi-model-validation` picks the review route by `cli-sessions.md`
  §1. Inside a claudish child it takes the nested route, instead of launching a `claude` CLI
  that rebuilds the nesting claudish refuses.

### Why

- The post-release review of dev 9.5.0 (a `dev:reviewer` in a claudish `internal` slot over
  PR 269) returned PASS with two HIGH findings on the CLI route. Probes on Claude Code 2.1.309
  in isolated terminal slots confirmed them. `watch-pane` missed a CLI's one-line exit message
  in two of four launches, while a `script` log held it every time. The trust dialog's
  highlighted option is "No, exit". `claude --agent dev:reviewer` in a folder without dev exits
  1 within seconds with `--agent 'dev:reviewer' not found`.
- A review of this change found that BSD `script` holds small writes for up to 30 seconds, so
  the launch lines pass `-F`. Measured: without `-F` the log was empty 3 seconds after a write,
  with `-F` it held the text.
- 15 contract tests in `scripts/check-review-contracts.test.ts` were written blind by another
  model from the requirements. 12 fail on the 9.5.0 text, and all 15 pass on this one.

---

## [magus 7.11.2] - 2026-10-23

### Fixed

- **Installing a plugin at PROJECT no longer fails with "Claude Code loads the USER install
  of it here" when USER does not install it.** Claude Code can keep a USER copy of a plugin
  after USER stopped installing it, and loads that copy first in every project. magus
  treated the copy as a real USER install and refused the PROJECT install, and `a` on a
  plugin marked BROKEN refused the same way. magus now removes the leftover USER copy and
  retries. A plugin that USER really installs still gets the refusal. The removal applies on
  the whole machine: another project that relied on the leftover copy shows the plugin as
  files missing until it is installed there.
- **Uninstalling a plugin at PROJECT removes it from the active profile.** The same happens
  at USER or LOCAL when no scope still installs it. Before, the row showed "not installed —
  profile declares it" and the next `magus update` put the plugin back.
- **An uninstall that would take a dependency away from a plugin the active profile
  declares refuses before it changes anything.** For example, removing `claudish` while the
  profile declares `dev` shows "dev needs claudish — uninstall dev first". Plugins outside
  the profile are not checked.

### Changed

- **A scope uninstall that `claude plugin uninstall` refuses now shows the error.** Before,
  magus edited Claude Code's plugin files directly instead.

---

## [Marketplace 13.8.0] - 2026-10-22

### Changed

- **`dev` v9.5.0**: the internal code reviewer runs in its own session, never as a subagent of
  the session that wrote the code (MTL-170). With claudish it is the `internal` slot of the
  review's `team` call, so `require_pattern` covers it and it shows in the claudish panel beside
  the other reviewers. This applies to Phase 5 of `/dev:dev`, `/dev:audit` and `/dev:fix` Phase B.
  Its report is copied to the same `claude-internal.md` / `claude-vote-patch.md` as before, and
  the aggregator is never handed it twice.
- **`dev` v9.5.0**: without claudish, reviewers run as CLI sessions in isolated terminal slots
  (MTL-171): the internal reviewer as `claude --agent dev:reviewer`, external ids as `codex`,
  `agy` (Antigravity) or `opencode` sessions. The procedure lives in one file,
  `skills/core/team-gate/cli-sessions.md`. It starts each CLI only after the slot's shell is
  ready, reads the result from the OUTPUT file and never from the screen, and never answers
  Claude Code's bypass-permissions warning for you. With neither claudish nor the terminal
  plugin, the review step stops and names what to install. Inside a nested claudish child, the
  one place claudish forbids another agent CLI, the reviewer stays a subagent.
- **`dev` v9.5.0**: presence is decided by the registered claudish `team` tool, not by
  `which claudish`, in Phases 0, 3 and 5, `/dev:audit` and `/dev:fix`. A failed internal review
  is re-run once; a second failure stops the gate with its three options.
- **`multimodel` v5.9.0**: `multi-model-validation` seats the internal reviewer as the `internal`
  slot in every code-review panel it describes, and names external response files from the
  `slots` map instead of fixed numbers.
- **`claudish` v2.10.1**: `claudish-usage`'s nested-child section points at dev's nested review
  route, so the two never disagree.

### Why

IRS-1 (`benches/internal-reviewer-session`) on madbench 0.54.0, Claude Code 2.1.307, two runs at
`--trials 3`: with the previous text the reviewer was a `dev:reviewer` subagent in 9 of 9 trials,
with or without claudish. With the new text and claudish present, it ran as the `internal` slot in
3 of 3, with no subagent. Without claudish, with `TMUX_TMPDIR` set so the sandbox can start tmux,
the new text launched `claude --agent dev:reviewer` in a terminal slot in 2 of 2 graded trials,
with no subagent; the third trial timed out and was not graded. Whether the child reviewer
finishes its report inside the sandbox is not measured; live runs of all four CLIs show the launch.

---

## [Marketplace 13.7.18] - 2026-10-21

### Fixed

- **`multimodel` v5.8.1**: `/team` asks for a missing scope with AskUserQuestion, never in
  plain text, so "/team look at this" no longer ends the turn with no panel. When the
  effort level must be asked too, both questions go in one call.
- **`multimodel` v5.8.1**: an effort level the user picked from `/team`'s question is
  recorded with source `asked`, not `user`, in `effort.json` and in the verdict.
- **`multimodel` v5.8.1**: every verdict, INCONCLUSIVE included, carries the line
  `Effort: <level> for every voter (<source>: <reason>)` with the source as one exact word.

### Why

TEF-1 on madbench 0.53.0, the first run that graded the panel's verdict, failed 10 of 21
Scenarios on these three points. With multimodel 5.8.1 it passes 21 of 21, every Check 3 of 3
(`benches/team-effort/results/tef1-multimodel581-trials3`).

---

## [Marketplace 13.7.17] - 2026-10-21

### Changed

- **`dev` v9.4.0**: a finished `/dev:dev` run reports first, then asks (MTL-71). Phase 8 prints
  the summary before the worktree cleanup question, in the same turn, so the question appears
  under the report rather than ahead of it. The report now opens with four parts: **Done**,
  **How it was checked** (the commands actually run and their results, not a bare "All checks
  pass"), **Issues** (including every skip or override line in `gates.log`) and **Decisions that
  changed**, each `was → now — why`. The cleanup question, its options and what each one does
  are unchanged.
- **`dev` v9.4.0**: changed decisions are recorded when they happen: a plan revised after review
  appends to a `## Decisions changed` section in `architecture.md`, and the developer's
  assumptions and deviations from the plan go to the same section in `implementation-log.md`.
  Phase 8 reads both.
- **`dev` v9.4.0**: `/dev:fix` prints a refresher (root cause, what changed, how it was checked,
  issues, decisions that changed) before it offers to skip review after validation. Its
  completion summary and `fix-report.md` gain **Issues** and **Decisions that changed**, and
  name the validation commands instead of a hardcoded PASS. `/dev:architect`'s completion
  summary opens with the same four parts.
- RPT-1 (`benches/dev-report-first`) measures it: the previous text asked before reporting in
  3 of 3 runs; the new text reports first in 3 of 3, naming the planted decision, issue and test
  command.

---

## [Marketplace 13.7.16] - 2026-10-21

### Changed

- **`madbench` v0.12.3**: the madbench skills are synced to madbench 0.53.0, so
  /madbench:madbench and the bench agent describe the harness that is installed. They now say
  that background work the agent starts (a background shell, a Monitor, an async subagent, a
  Workflow) holds an interactive Session open until it finishes, and they list
  `background_tasks` with each task's state, the end reason `background-timeout` and the
  Scenario key `idle_wait:`. They also cover a Scenario's own `harness: {args: [...]}`, an
  `image:` on an interactive Scenario, the output an `exec` Check keeps when it passes, the
  separate prompt and output token metrics, and the Scenario ID rule (no `/`, `.` or `..`).
  `madbench skills --check` reports `current`. Where Homebrew is not used (Linux), the plugin
  installs madbench v0.53.0 when madbench is missing, not v0.47.0.

---

## [Marketplace 13.7.15] - 2026-10-21

### Fixed

- **`dev` v9.3.5**: after `/clear` or a compaction, the resume hook no longer offers to resume a
  `/dev:dev` run that already finished. It called a run open unless its status was `completed`
  or `cancelled`, but the model writes other words there, so a run marked `released` came back
  as "in progress" at Phase 3 and an obedient model redid Phases 3–8. A run is now open only
  while its status is `in_progress` (or it has none yet), and a written Phase 8 report closes it
  whatever the status says. A live run whose status was renamed is no longer offered
  automatically; `/dev:dev --resume <id>` still resumes it.

### Changed

- DRC-1 (`benches/dev-resume-after-clear`) gains a `released-run` Experiment that types `/clear`
  into a session holding a finished run. It is blocked: madbench 0.52.0 keeps reading the
  transcript it launched, so nothing after the clear is recorded, and no pass rate exists yet.
  The probe is archived, and a Check now fails a Session cut at the clear instead of passing it.

---

## [Marketplace 13.7.14] - 2026-10-21

### Changed

- **`madbench` v0.12.2**: the madbench skills are synced to madbench 0.49.0, so
  /madbench:madbench and the bench agent describe the harness that is installed. They now say
  that `answers: []` on a Scenario clears an inherited Driver script, and they list the
  `session.model_requests` and cache metrics (`cache_read_tokens`, `cache_creation_tokens`,
  `cache_hit_rate`, `cache_marked_requests`). `madbench skills --check` reports `current`.

### Fixed

- TEF-1 (`benches/team-effort`) stages the `dev` plugin and its dependency `mnemex`.
  `/multimodel:team` passes `--agent dev:researcher` to every voter, and a voter child refuses
  an agent it cannot load, so half the run calls ended as `agent_rejected`. On claudish 13.0.2
  that is 0, and VotersAtLevel rose from 0/18 to 13/18. Its grader also counts a run directory
  once when the team call and the workspace name it as `/private/var/…` and `/var/…`.

---

## [Marketplace 13.7.13] - 2026-10-21

### Changed

- **`claudish` v2.10.0**: the Show panel's tabs wrap onto more rows when they do not fit one. With
  about 8 or more sessions in a narrow panel, labels used to be cut down to `…`, and then the tabs
  overlapped or pushed `[ Hide ]` off the row. Labels are now cut no lower than 6 cells, and the
  tabs that do not fit flow onto a second or third row. `[ Hide ]` stays whole at the right of the
  first row, and the rows the strip takes come off the session view.

---

## [Marketplace 13.7.12] - 2026-10-21

### Fixed

- **`claudish` v2.9.3**: a resize shows in the Show panel within about a second, not 2–3 s later.
  The session redraws almost at once, but the panel read its screen only once per poll tick, so the
  redrawn screen could wait a tick or two. After a size change the shown tab's screen is now read
  again at 250 ms and 750 ms.

---

## [Marketplace 13.7.11] - 2026-10-21

### Fixed

- **`claudish` v2.9.2**: the Show panel opens on a screen it already holds, with no blank
  "Waiting for the first screen…". Every slot is captured while the panel is closed too, at most
  every 10 s, and once more when it ends. So a slot that finished before Show was pressed shows
  its final screen, where it used to read "Run ended before a screen was captured" once claudish
  had reaped its pane. The mod's resize calls no longer open a permission dialog. The `says` step
  is lime, because it read as the same violet as `think`. A run started while the band was idling
  appears within a second, not up to three.
- **`code-search` v8.6.2**: a session claudish started no longer stops on the setup question.
  The offer is skipped where `CLAUDISH_PANE_CHILD=1`, because no person is there to answer it,
  and claudish failed the slot as blocked.

---

## [Marketplace 13.7.10] - 2026-10-21

### Added

- **`multimodel` v5.8.0**: `/multimodel:team` runs every voter at one effort, chosen from the
  task. A trivial check gets `low`, a small review `medium`, a normal code review `high`, and
  architecture, security or a go/no-go `xhigh`. When the task fits two levels or names no
  scope, the command asks, and starts no run until you answer. An `--effort` on the command or
  in `claudeFlags` wins and skips both. The level goes to every slot through `claude_flags`, and
  `effort.json` in the session directory records the level, its source and the reason. The
  verification table shows the effort each voter ran with, read from the voter's own
  transcript, and marks a mismatch. A model without the chosen level runs at its nearest
  published one; claudish does not report which, and the table says so.

### Fixed

- **`claudish` v2.9.1**: the `claudish-usage` skill checks for child mode with
  `echo "CLAUDISH_PANE_CHILD=${CLAUDISH_PANE_CHILD:-unset}"`, which prints both cases. Before, it
  said to run `printenv CLAUDISH_PANE_CHILD`, and an agent that appended its exit status read
  the `1` from an unset variable as child mode, so `/multimodel:team` skipped its panel.

### Verified

- `multimodel`: bench TEF-1 (madbench 0.48.0, claudish 12.3.0, 3 trials, with the child-mode
  fix above): 21 of 21 Sessions pass. The effort was settled right and carried on every `team`
  run call in 18 of 18 panel Sessions, the ambiguous task asked first in 3 of 3, and
  `--effort turbo` was refused before any run in 3 of 3. Every child-mode check printed
  `CLAUDISH_PANE_CHILD=unset`. Whether each voter finishes at that level is not measured yet:
  inside madbench's sandbox no voter completes.

---

## [Marketplace 13.7.9] - 2026-10-21

### Changed

- **`claudish` v2.9.0**: every running claudish session takes the Show panel's size, not only the
  one the open panel shows. Once the panel has been drawn, each running session is resized to its
  last size, whether the panel is open or closed. A session that ends before you open Show has
  already been drawing at the panel's width, so its last screen fits instead of being cut.

### Added

- **`claudish` v2.9.0**: a `[ Hide ]` button at the right end of the Show panel's tab row, drawn like
  the band's Hide. Claude Code's own close mark is one cell wide and hard to hit. Long tab labels
  are cut with `…` so the row fits the panel and Hide stays whole.

---

## [Marketplace 13.7.8] - 2026-10-21

### Fixed

- **`claudish` v2.8.1**: the Show panel fits a session to a narrow panel. A panel docked beside the
  chat is often 50–60 columns wide, and the session stayed 80 wide, so its lines were cut. It now
  resizes the session down to 40 columns. The plugin needs claudish 12.3.0 or later for this; an
  older claudish gets the session-start notice with the upgrade command. Where claudish is
  installed from a GitHub release, the plugin now installs v12.3.0.

---

## [Marketplace 13.7.7] - 2026-10-21

### Fixed

- **`setup` v1.7.2**: inside tmux, the status line follows the light/dark mode the tmux theme
  menu chose for that screen, when the tmux config publishes one as `@theme_dark` (1 dark,
  0 light). Before, it read only the terminal's own report, so a screen switched by hand,
  or one whose terminal never reports a change, kept the wrong palette. Without
  `@theme_dark` it reads the terminal's report as before.

---

## [Marketplace 13.7.6] - 2026-10-21

### Changed

- **`claudish` v2.8.0**: the live run cell draws each finished step as one thin bar in its
  colour, at every width, instead of a time badge. The `3×` runs and the `+N` badge for older
  steps are gone. The bars take at most half the cell and keep the newest. The current step keeps
  its words and its name-and-time badge at the right. The narrow cell, ended rows, the `line`
  look and the colour legend are unchanged.

---

## [Marketplace 13.7.5] - 2026-10-20

### Added

- **`claudish` v2.7.0**: the Show panel fits each session to itself. It sets the session's
  terminal size to the panel's (with claudish's `resize_session`, or `team` mode `resize`), and
  the session redraws at that size, so its screen is no longer cut at the panel's edge. A panel
  narrower than 80 columns or shorter than 24 rows still cuts, because claudish keeps sessions
  at least that size. Resizing the terminal or the panel resizes the shown session within a
  second. Finished sessions are left as they are.

---

## [Marketplace 13.7.4] - 2026-10-20

### Changed

- **`claudish` v2.6.2**: the plugin now requires claudish 12.1.0 or later, which can resize a
  session's pane (`resize_session`, and `team` mode `"resize"`). An older claudish gets the
  session-start notice with the upgrade command. Where claudish is installed from a GitHub
  release, the plugin now installs v12.1.2.

---

## [Marketplace 13.7.3] - 2026-10-20

### Fixed

- **`dev` v9.3.4**: `/dev:qa` starts its external test writer again. The writer runs as a
  claudish session inside the sandbox folder, which loads only plugins installed for the
  user, so `dev:qa-engineer` was rejected wherever `dev` is installed for the project. The
  command now puts a copy of the agent and the stack's testing guidance into the sandbox. A
  writer session that ends on a provider error without writing a test counts as failed, and
  the command falls back to the internal writer.
- **`dev` v9.3.4**: `dev:qa-engineer` reads only the guidance it is handed when the prompt
  lists `LOADOUT`. Before, its own plugin-path lookups ran too, and inside a sandbox they
  read as a read outside it.

---

## [Marketplace 13.7.2] - 2026-10-20

### Fixed

- **`claudish` v2.6.1**: the live run timeline keeps counting between polls. Its own clock was
  held back to the last poll, so a job's time and its silence colours stood still whenever a
  poll came late, as under heavy machine load.
- **`claudish` v2.6.1**: VS Code shows the stale-meter in a run's row again. It does not draw
  the live timeline cell, and the row was left blank there.
- **`claudish` v2.6.1**: a row whose token counts are both unknown no longer takes two extra
  cells for a second half it never draws.

### Changed

- **`claudish` v2.6.1**: the status mod's tests are rewritten, blind, to the shipped 2.6 band
  and Show panel: 661 pass, 0 fail, where 186 had pinned the earlier design. The spec they
  follow is `docs/plans/2026-10-20-claudish-status-band-spec.md`.

---

## [Marketplace 13.7.1] - 2026-10-20

### Security

- **`designer` v0.11.1**: `sharp` moves from `^0.33.0` to `^0.35.5`, which closes the
  three high-severity Dependabot alerts against `plugins/designer/package.json`. The
  pixel diff behind `designer:review` runs unchanged on it: `bun test` in the plugin,
  57 pass, 0 fail.

### Removed

- **`tools/pnpm-lock.yaml` and `tools/pnpm-workspace.yaml`.** They locked `skills-api`,
  which was deleted 2026-08-08, and `magus-harness`, which has its own `bun.lock`. The
  stale lockfile held 38 Dependabot alerts, among them `protobufjs`, `node-forge`,
  `@grpc/grpc-js` and `websocket-driver`, for code that no longer exists here.

### Changed

- **`tools/docs-site` and `landing-page` dependencies.** `npm audit fix`, plus `overrides`
  for the transitive packages that Docusaurus 3.10.2 and Tailwind 3 still pin to vulnerable
  ranges (`tinypool`, `uuid`, `serialize-javascript`, `postcss-selector-parser`). The docs
  site builds clean. One advisory remains in each: `braces`, which has no patched version;
  it stays open until upstream ships a fix.

### Fixed

- **`landing-page` builds again.** `src/App.jsx` declared `Plugins` twice since the page
  was created, so `vite build` always failed. The second, unused declaration and the four
  helpers only it rendered are deleted.

---

## [Marketplace 13.7.0] - 2026-10-20

### Added

- **`claudish` v2.6.0**: the band above the prompt shows what each model is doing, from
  claudish's `recent` steps. Finished steps are soft, timed badges (a run of one kind merges
  into `3×:07`; the oldest fold into `+11 34:43`), the current step's words sit beside its
  two-part badge at the right edge (`grep -rn … [Bash│:01]`), and a legend under the rows
  names the colours. An ended row drops the badges and shows the model's last words, or the
  error, with `done` or `api_error` at the right. A cell narrower than 30 columns draws one
  bar per step and the current badge, or the bars alone with the current one blinking.
  `/config` → `timeline` chooses `badges` (the default) or `line`, a running line of steps.

### Changed

- **`claudish` v2.6.0**: each row starts with a status badge in madbench's colours (`RUN`,
  `ASK`, `END`, `ERR`, `STP`, `FMT` and others) and how long the slot has run, following the
  Claude Code theme. The model badge carries its provider (`Anthropic`, no longer
  `Anthropic (Native)`), then tokens, tool calls, loops and cost as one joined block
  (`↑295k ↓1.3k ƒ8 ↻1 SUB`). The timeline takes the row's free width, and the Stop column
  goes once no row can be stopped. The band shows the latest run plus any older run still
  going; older finished runs are counted in the header.
- **`claudish` v2.6.0**: Hide puts the Show panel away and keeps its tabs; Escape closes the
  tab you are in. A Show tab captures its first screen at once and closes with the run that
  owns it.
- **`claudish` v2.6.0**: the plugin's session monitor is removed (`monitors.json`, its
  script and the `claudish-monitor` bench). The plugin's mod already wakes the session once
  per settled run and per delegation wait. The bounded waits on a run's end record stay.
- **`multimodel` v5.7.1** and **`dev` v9.3.3**: `/multimodel:delegate`, the
  `multi-model-validation` and `error-recovery` skills and `/dev:qa` no longer mention the
  monitor's lines or channel events; they poll `list_sessions` and use the bounded wait.
  `/multimodel:delegate` names the claudish plugin's wake-up notice as what reports a session
  waiting on a question: the bounded wait fires only when a session ends.

### Fixed

- **`claudish` v2.6.0**: Show opens its tab on a terminal narrower than 144 columns; it did
  nothing there. A Show tab draws the model's screen against its bottom edge, and two tabs of
  one model are told apart by their run (`haiku (team-long/01)`).
- **`claudish` v2.6.0**: an answer that missed the required format reads `FMT`, wrong
  format, in gold. It read as a red `✕ empty`, although the answer was on disk.

### Known issues

- claudish 11.1.0 can leave a finished slot `RUNNING` with its last step frozen, so the
  band shows it thinking with a growing clock (MTL-107). The band shows claudish's state
  as reported.

---

## [Marketplace 13.6.4] - 2026-10-20

### Fixed

- **`dev` v9.3.2**: `/dev:dev` Phase 2 works without the code-search plugin. Codebase
  questions go to `code-search:analyze` only when that agent is available; otherwise the
  orchestrator answers them with Read, Grep and Glob. code-search stays optional. Before,
  Phase 2 named only that agent and also banned general-purpose agents, which left no route
  for codebase questions when code-search was not installed. The ban on giving either
  research agent a later phase now says that neither writes code, tests or fixes; it said
  both were read-only, which is wrong for `dev:researcher`.

### Verified

- `dev`: the `dev-research-routing` bench, DRR-2 (madbench 0.47.0, `claude-sonnet-5`, 5
  trials per variant), saw `dev:researcher` run the web research and no `general-purpose`
  spawn in 5 of 5 sessions with code-search and 5 of 5 without, with no unknown-agent
  error. No session asked a codebase question in Phase 2, so the Read/Grep/Glob branch
  itself was not exercised.

---

## [Marketplace 13.6.3] - 2026-10-20

### Fixed

- **`dev` v9.3.1**: `/dev:dev` Phase 2 sends research to the agents built for it: web
  questions to `dev:researcher`, questions about the codebase to `code-search:analyze`.
  Before, the command banned both agents "for any phase", and Phase 2 said only "Gather
  information (via available tools)", so a model that read the text literally researched in
  the orchestrator or through `general-purpose` agents. The ban now covers every phase except
  Phase 2, because both agents are read-only and cannot write code, tests or fixes.

### Changed

- **`madbench` v0.12.1**: the madbench skills are synced to madbench 0.47.0, so
  `/madbench:madbench` and the operator see `skills 0.47.0 · madbench 0.47.0 · current`.
  When madbench is missing, the plugin installs 0.47.0 from the release, checksum-verified.
  madbench 0.47.0 refuses `min:` and `max:` on a `session:` count Check; the bound is
  spelled `gte` or `lte`, and the `migrate` skill carries the step.

### Verified

- `dev`: the `dev-research-routing` bench (madbench 0.47.0, `claude-sonnet-5`, 5 trials per
  side) saw `dev:researcher` run the Phase 2 research in 1 of 5 sessions on the old text and
  5 of 5 on the new. Neither side dispatched `general-purpose` on this prompt, so the run
  does not show that the new text prevents that case.
- `madbench`: the four sha256 sums come from the v0.47.0 release's `checksums.txt`; the
  `darwin_arm64` asset was re-hashed locally and matched. No bench in `benches/` uses
  `min:` or `max:`.

---

## [Marketplace 13.6.2] - 2026-10-20

### Fixed

- **`setup` v1.7.1**: status line bars render on Linux. Every bar showed as `�`, because GNU
  `tr` is byte-oriented and wrote only the first byte of `█` and `░`. The bars are now built
  in pure bash. macOS was never affected (MadAppGang/magus#676).

---

## [magus 7.11.1] - 2026-10-20

### Fixed

- **A deprecated plugin can no longer be installed or updated from the Plugins screen.** The
  scope keys (`u` / `p` / `l`) and the Enter scope picker on a plugin removed from the
  marketplace ran `claude plugin install` and failed with a raw CLI error. On a scope where
  the plugin is installed the key removes it, as before; on any other scope it does nothing.
  `d` still removes it everywhere.

---

## [Marketplace 13.6.1] - 2026-10-20

### Fixed

- **`code-search` v8.6.1**: in a project managed by magus profiles, `/code-search:setup`
  writes a project-level engine choice to the active profile in `.claude/profiles.json`,
  the committed file the team shares, then runs magus to regenerate `.claude/settings.json`.
  Before, it wrote only the generated `settings.json`, which is not committed, so the
  choice stayed on one machine. Setup now stops with a clear next step when no profile is
  active in this checkout (run `magus update`) or when magus is not installed. The local
  and user levels, and projects without profiles, are unchanged.

### Verified

- Reproduced first: a failing test in a profiled project, then 75 of 75 setup tests
  passing. Run twice against real magus 7.11.0 with an out-of-date `settings.json`: both
  files ended with the new engine.

---

## [Marketplace 13.6.0] - 2026-10-20

### Added

- **`claudish` v2.5.0**: the `claudish-usage` skill and the README document `recent` on
  every live session row: the current turn's last 20 steps, each `{at, kind, tool,
  summary}`, so a poll shows what the child did since the last one. The plugin now needs
  claudish 11.1.0 or later, the release that ships `recent`, and its release-asset install
  is pinned to v11.1.0.
- **`multimodel` v5.7.0**: `/multimodel:delegate` reads `recent` beside `activity`, and can
  log the newest step's tool and target. It no longer tells the caller to cancel a session
  whose background agents never settle: claudish 11.0.0 fixed that.

### Verified

- `CLA-3` (agent routing), madbench 0.47.0, claudish 11.1.0, `--trials 5`: this tree
  `delegate` 5/5 and `team` 5/5 with no errors; the old tree `delegate` 0/5, `team` 3/5.
  Archived in `benches/claudish-agent-routing/results/20261019T235321Z-8510a1/`.
- The v11.1.0 pin: all four digests match both the release's `checksums.txt` and the digest
  GitHub computed on upload.

---

## [Marketplace 13.5.0] - 2026-10-20

### Added

- **`claudish` v2.4.0**: the plugin declares that it needs claudish 10.7.0 or later. An older
  claudish starts `/team` and `create_session` children with the user's `editorMode`, and
  under `editorMode: vim` no child ever submits its prompt. The session-start check now
  reads `claudish --version` and, below 10.7.0, prints `outdated claudish <found> (needs
  10.7.0)` with the update line (`bun add -g claudish@latest`). The check takes about 0.1 s.
- **`setup` v1.7.0**: `/setup:project` reports an outdated plugin dependency with its found
  version and floor, and offers to update it together with the missing ones.

### Changed

Every plugin that declares dependencies moves to `requires` schema 2, which adds an optional
`minVersion` per dependency. Each plugin's session-start check carries the new reader.
`magus doctor` needs magus-cli 7.11.0 to read these plugins; an older magus-cli says "update
magus-cli" for them until it is updated.

- **`browser-use` v1.10.0**: dependencies declared in `requires` schema 2.
- **`code-search` v8.6.0**: dependencies declared in `requires` schema 2.
- **`dev` v9.3.0**: dependencies declared in `requires` schema 2.
- **`madbench` v0.12.0**: dependencies declared in `requires` schema 2.
- **`mnemex` v1.2.0**: dependencies declared in `requires` schema 2.
- **`multimodel` v5.6.0**: dependencies declared in `requires` schema 2.
- **`terminal` v5.5.0**: dependencies declared in `requires` schema 2.

### Verified

- magus-cli: 4544 tests pass, 0 fail, including 109 written blind from the spec. The
  claudish session-start check, run by hand: silent with claudish 10.7.1, and with a fake
  10.6.0 first on PATH it prints the outdated line and `bun add -g claudish@latest`.
- `PDEP-1` (plugin dependencies on a fresh Linux box), 3 trials with this tree's plugins and
  magus-cli: RED, for causes that predate this release. Since the 2026-10-14 install-order
  change, `bun add -g` leaves claudish off PATH in the container and mnemex fails to build
  `better-sqlite3`; browser-use cannot build `aiohttp` because the image has no C compiler.
  The `Outdated:` line reached the `/setup:project` report.

---

## [magus 7.11.0] - 2026-10-20

### Added

- **`magus doctor` reports a plugin dependency that is too old.** A plugin can declare a
  `minVersion` for a dependency (`requires` schema 2). Below it, doctor lists the dependency
  as outdated with the version it found, counts it as a failure, and `magus doctor --fix`
  updates it: `bun add -g <package>@latest`, or `brew upgrade` for a Homebrew copy. If the
  old version is still found afterwards, usually because an older copy comes first on PATH,
  the fix reports a failure naming that copy's path.

### Changed

- **magus-cli reads `requires` schema 2 only.** A plugin still on schema 1 gets "update the
  plugin". `magus doctor --json` is schema 2: a dependency's `status` can be `outdated`,
  with `found` and `minVersion`.

---

## [multimodel 5.5.0] - 2026-10-20

### Added

- **`/multimodel:team` passes `claudeFlags` from the preferences file to every slot again.**
  It was removed when the `team` tool had no `claude_flags`; the tool has it now. Children
  inherit the user's `effortLevel` and per-model `modelSettings`, so voters could start at
  different efforts. An `--effort <level>` in `claudeFlags` gives every voter the same one.

### Fixed

- **An explicit `--models` list is used as given.** The old wording, "internal included", led
  the command to add `internal` to a panel the user had chosen.
- **Two runs started in the same second no longer share a session directory.** The directory
  name gets a random suffix; before, `team` refused the second run.
- **A repeated `prompt_not_accepted` in every slot points to the cause.** `team`, `delegate` and
  the `error-recovery` skill send it to the claudish-usage section, instead of a retry.

---

## [claudish 2.3.5] - 2026-10-20

### Fixed

- **`claudish-usage` names the cause when every slot fails `prompt_not_accepted`.** A child
  Claude Code with `"editorMode": "vim"` never took its launch prompt, so every `/team` slot
  failed after 30 s and a retry failed the same way. claudish 10.7.0 fixes it by starting
  children in normal mode. For an older claudish, the skill gives
  `claude_flags='--settings {"editorMode":"normal"}'`. On 10.7.0 or later the same failure is
  a claudish bug to report.

---

## [Marketplace 13.4.2] - 2026-10-20

### Changed

- **`claudish` v2.3.4**: the plugin's docs follow claudish 10.7's MCP surface. claudish
  pushes no channel notifications any more, so the `claudish-usage` skill and the README
  drop channel mode and tell the caller to poll `list_sessions(include_completed=true)`,
  whose rows carry `state`, `activity`, `idle_seconds` and, on a failed or timed-out row,
  `reason_detail`. `run_prompt(model, prompt, system_prompt)` has no `max_tokens` and is
  documented as one completion that is never subagent work. `compare_models` is a debug
  tool. The `CLAUDISH_MCP_TOOLS` groups are `all`, `low-level`, `agentic`, `session` and
  `debug`. The plugin description no longer claims channel notifications.
- **`multimodel` v5.4.2**: `/multimodel:delegate`, `error-recovery` and
  `multi-model-validation` read session states from the monitor line or `list_sessions`
  (`AWAITING_INPUT`, `COMPLETED`, `FAILED`, `TIMEOUT`) instead of channel events, and quote
  `reason_detail` on a failure. `/multimodel:delegate` gains a row for a known claudish
  defect: a delegated session that starts background agents never settles, so it is
  cancelled and reported as that defect.
- **`dev` v9.2.2**: `/dev:qa` waits for the external writer by the monitor line or by
  polling, not a channel event. `systematic-debugging` sends an external investigation to
  `create_session` or `team`, because `run_prompt` runs no tools.

### Verified

- `MS-2` (model selection): 20/20 on both trees. `CLA-3` (agent routing): this tree
  `delegate` 5/5 and `team` 4/4 (one trial timed out), against `delegate` 0/5 on the
  stale tree. madbench 0.47.0, claudish 10.7.0, five trials each.

---

## [claudish 2.3.3] - 2026-10-17

### Changed

- **The release-asset install path pins claudish v10.7.1 instead of v10.6.3.** In 10.7.1 the
  nested-mode server instructions tell a session that claudish started that it is the
  delegate, and point to the skill's "Inside a claudish session (child mode)" section. Each of
  the four digests matches the release's `checksums.txt` and a local hash of the downloaded
  binary.

---

## [Marketplace 13.4.1] - 2026-10-16

### Fixed

- **`claudish` v2.3.2**: a session that claudish started now knows it is the delegate. Since
  claudish 10.6.3 such a session has no `create_session` and no `team`, and its MCP server
  said what was missing but not what to do. A child running `/dev:qa`-style work then
  started `codex exec` through a terminal pane. The `claudish-usage` skill gains "Inside a
  claudish session (child mode)": how to tell, what to do (the task itself, through the
  workflow's internal path), what is still available, and why another agent CLI is the
  wrong route. `CLAUDISH_PANE_CHILD=1` is the deciding signal. A tool that is missing from
  the list is not, because Claude Code can defer MCP tools and a parent session then lists
  `create_session` only by name. The release-asset install path now pins claudish
  v10.6.3, the first release with the one-level limit, instead of v10.4.1. Each of its four
  digests matches the release's `checksums.txt` and a local hash of the downloaded binary.
- **`dev` v9.2.1**: `/dev:qa` checks for child mode before it calls `list_models`, which
  still answers in child mode. The old order reached `create_session` and found nothing.
  In child mode the writer is now internal, the report says
  `writer: internal (nested claudish session; blindness by agent contract)`, and the writer
  still sees only the sandbox. claudish being unreachable keeps its own report line.
- **`multimodel` v5.4.1**: `/multimodel:delegate` and `/multimodel:team` say so in one line
  when they run in child mode, then do the task directly instead of delegating. When
  claudish has no tools at all, they still report a failure.

---

## [magus 7.10.5] - 2026-10-16

### Fixed

- **A worktree Claude Code creates now starts with this project's plugins.** magus keeps the
  project settings it generates out of git, and Claude Code copies an ignored file into a
  new worktree (`claude -w`, EnterWorktree, agent isolation) only when the project's
  `.worktreeinclude` lists it. magus never wrote that list, so every new worktree of a
  profiled project got the profile manifest and none of the plugins: a delegating command
  such as `/dev:dev` failed at its first agent with `Agent type 'dev:architect' not found`.
  magus now keeps its own block in `.worktreeinclude`, next to its `.gitignore` block,
  listing the generated settings, the active-profile record and each skill folder it
  installed. Backups are never listed. A project already set up gains the block on its next
  `magus update`; nothing needs re-activating. `magus doctor` without `--fix` still writes
  nothing.
- Measured on Claude Code 2.1.301 in a scratch repo with the `dev`, `terminal`, `multimodel`
  and `claudish` plugins: without the list, `claude -w` started with no plugin agents and
  delegation to `dev:debugger` failed; with it, the worktree loaded all of them and the
  delegation answered.

---

## [setup 1.6.1] - 2026-10-16

### Fixed

- **The worktree note no longer tells the model the session is fine.** In a folder without
  magus setup, setup's note to the model claimed that Claude Code started at the repository
  root with `--worktree` loads the root project's plugins. On Claude Code 2.1.299 such a
  session gets the project's commands and skills but not its agents, so a model that
  believed the note started a delegating command and failed partway. The note now says
  commands and skills may appear while agents are missing, and tells the model to check
  that the agent it needs is available before starting a command that delegates. The
  message the user sees is unchanged.

---

## [madbench 0.11.0] - 2026-10-16

### Changed

- **The madbench skills are synced to madbench 0.46.0**, so `/madbench:madbench` and the
  operator see `skills 0.46.0 · madbench 0.46.0 · current`. When madbench is missing, the
  plugin now installs 0.46.0 from the release, checksum-verified.
- **The skills teach the `file-changes` Check.** It grades which files the agent created,
  updated and deleted: `must: { update: fizzbuzz.go }`, `must-not: { touch: fizzbuzz_test.go }`,
  `default: []`. A Scenario can now require the fix and forbid rewriting the test.
- **A Check's own keys sit beside `type:`.** madbench 0.46.0 refuses `args:` under a Check
  (`unknown key "args"`), and `exec`'s `cmd:` takes a plain string (`cmd: go test ./...`). The
  `migrate` skill carries the steps. Every bench in `benches/` is migrated.

---

## [code-search 8.5.0] - 2026-10-14

### Added

- **Bash `grep` now shows related code from the index.** In a project with a configured
  engine, a recursive word search such as `grep -rn fetchUserProfile .` prints grep's own
  output unchanged, then a labelled block of up to 10 related locations from the engine,
  none of which contain the word. grep's output, error output and exit code are never
  changed, and anything the merge does not handle passes straight through: pipes, redirecting
  grep's output to a file, `$( )`, regex patterns, `-c`, background jobs, `set -x`.
  `2>/dev/null` still merges. A session start adds one guarded
  line to Claude Code's session environment file; nothing is installed machine-wide. Works
  in bash 3.2 and later and in zsh.
- **Grep-tool calls get the same block**, as context after the result, including in
  subagents limited to `Read, Grep, Glob`.
- **`setup.ts remove-rg-shim [--dry-run]`** deletes the `rg` shim that code-search 8.1 could
  install at `~/.local/bin/rg`, and the `USE_BUILTIN_RIPGREP: "0"` user setting that came
  with it. It touches only a file marked as code-search's. `/code-search:setup` reports the
  shim when it is still there.

### Changed

- **On by default whenever an engine is configured.** Turn it off for a project with
  `"code-search": { "grep": { "route": false } }` in settings, or anywhere with
  `CODE_SEARCH_MERGE=0`. `CODE_SEARCH_MERGE_LOG=<file>` records why each `grep` call merged
  or passed through.
  It starts with the next session; to start now, reconnect `ca` in `/mcp`, then run `/clear`.
- **The search redirect steps aside for `grep` while the merge is on.** With
  `adoption.interceptBash` enabled, `grep` commands are no longer denied while the merge can
  run. A recursive word search gets the block; a piped, regex or redirected `grep`, which was
  redirected to `code_search` before, now runs as plain grep. `rg` and other search commands
  are redirected as before.

### Known limits

- A sandboxed Bash call gets no block; its output is unchanged. When the sandbox is enabled
  only by `--settings` or managed policy, the redirect hook cannot see it, so the command
  runs unredirected and unmerged.
- The block may name files that a `Read` deny rule hides from the Grep tool. Deny rules are
  not applied to it.
- Not available on Windows, and not yet verified on Linux in a real session. The Grep-tool
  route is silent while `RIPGREP_CONFIG_PATH` is set.
- zsh adds about 0.75 ms to every Bash call, bash about 2 ms.
- In a ten-file bug-fix bench the block reached the agent in 0 of 20 sessions: the agents'
  greps were piped, ran through `xargs`, or used a regex, and those never merge.

---

## [magus 7.10.4] - 2026-10-14

### Changed

- **`magus update` asks each installer what it owns, and shows only tools you can act on.**
  A tool's owner and version now come from what the installer itself reports: Homebrew's
  own list of a formula's files and versions, the global folder Bun or npm names, uv's
  receipt, or a version command magus defines per tool. magus no longer builds Homebrew's
  folder layout itself, no longer guesses a version from nearby files, and never runs a
  plugin's own check command. A tool that Homebrew, Bun, npm
  or uv owns is updated through that installer. A tool none of them owns, such as the
  system zsh, is installed elsewhere: it has no row and is counted in the section header,
  for example `CLI  6  5 current · 1 installed elsewhere`. This replaces the KEPT rows and
  their owner notes from 7.10.1–7.10.3.
- **A copy hidden later on PATH is counted, not warned about.** The 7.10.3 warning named a
  folder and gave nothing to run. The header now says `N with another copy on PATH`.
- **A held-back tool is its own state.** A brew-pinned tool shows `HELD` with
  `brew unpin <formula>`, counts as held back rather than unchecked, and offers no update
  in the TUI.

### Fixed

- **A Homebrew tap formula is recognised as Homebrew's.** Ownership used to be read from a
  Cellar path built from the full tap name, which never exists, so a tool from
  `madappgang/tap` read as not Homebrew's.
- **No tool message names a path.** Notes, installer errors and the post-install check
  state the state in words; a Homebrew error reads "brew reported an error".
- **No "Everything is up to date" while a tool went unchecked.** The run ends with
  "Nothing to apply. N tool(s) not checked." instead.
- **A Homebrew tool whose version cannot be read stays Homebrew's.** A HEAD build, or
  several kept versions of a tool magus has no version command for, is classified by
  Homebrew's own outdated answer instead of "not checked".

---

## [magus 7.10.3] - 2026-10-14

### Fixed

- **A KEPT tool now says who installed it and which version runs.** The row read
  "installed outside Homebrew", which named the installer magus would have used and said
  nothing about the copy you have. It now names the real owner, such as "comes with the
  operating system", "installed by a Homebrew cask", "installed by cargo" or "installed by
  ruff's own installer", and shows the version: `zsh  KEPT  5.9 (comes with the operating
  system)`.
- **A uv from uv's own installer is checked and updated.** magus reads the installer's
  receipt for the version, asks PyPI for the latest, and runs `uv self update`. A pin
  runs `uv self update <pin>`.
- **A newer copy hidden later on PATH is reported.** When PATH runs one copy and a newer
  one sits further down, unused, the row warns, for example
  `⚠ Homebrew also has 0.13.0, unused: ~/.local/bin comes first on PATH`. Only you can
  choose which copy to keep.

---

## [magus 7.10.2] - 2026-10-14

### Fixed

- **A tool is checked and updated through the installer that put it on your machine.** A
  plugin lists its install options in order for a fresh install, and magus treated the
  first one as the only owner it accepted. A mnemex or claudish from `bun add -g` read as
  KEPT, "installed outside Homebrew", even when a newer version was out. A Homebrew copy
  read the same way: magus looked for a tap formula's files under its full name, and
  Homebrew keeps them under the short name. magus now finds the installer that holds the
  tool (bun, npm or Homebrew), reads its version, and updates it with that installer's
  command. A tool in no installer magus knows still reads KEPT, with a shorter note, and
  a tool the operating system ships says so.
- **A plugin update now lands even when another checkout already has the new version.**
  Claude Code's `plugin update` writes to the repository's first folder, not the one it
  runs in, and magus moves your folder forward after it. It only did that when it saw the
  other folder change. When that folder already held the new version, nothing changed,
  and `magus update` reported "the installer exited 0 but mnemex@magus is still 1.1.0"
  on every run. It now follows a folder that already holds the target, too.

---

## [mnemex 1.1.2] - 2026-10-14

### Changed

- **A fresh install of the mnemex CLI uses bun.** bun is the preferred way to install
  mnemex, and the plugin already installs bun before it. Homebrew on macOS and the
  release binary stay as fallbacks. An existing mnemex keeps its installer: magus 7.10.2
  updates a Homebrew copy with Homebrew and a bun copy with bun.

---

## [claudish 2.3.1] - 2026-10-14

### Changed

- **A fresh install of the claudish CLI uses bun.** bun is the preferred way to install
  claudish, and the plugin already installs bun before it. Homebrew on macOS and the
  release binary stay as fallbacks. An existing claudish keeps its installer: magus
  7.10.2 updates a Homebrew copy with Homebrew and a bun copy with bun.

---

## [madbench 0.10.1] - 2026-10-14

### Changed

- The madbench skills are synced to madbench 0.43.2, so `/madbench:madbench` and the
  operator see a current set: `skills 0.43.2 · madbench 0.43.2 · current`. When madbench
  is missing, the plugin now installs 0.43.2 from the release, checksum-verified. 0.43.1
  is the release that keeps a Session open until a background subagent reports back.

---

## [magus 7.10.1] - 2026-10-14

### Fixed

- **A tool another installer put on your machine shows as KEPT, not UNKNOWN.** `magus update`
  listed mnemex and claudish installed with bun, uv from its own installer and the system zsh
  as "could not be checked", with the file path and Homebrew's folder in each row. It knows
  exactly what they are: installed, not by Homebrew, so it leaves them alone. The row now
  says that in one line, they count as kept, and the "could not be checked" warning is gone.
  A tool the profile pins to a version magus cannot deliver stays a warning.
- **`magus update` no longer lists worktrees it cannot set up.** 7.10.0 printed one line per
  worktree that needs a profile choice, on every run, telling the user to run the command they
  had just run. Those were mostly old-branch, agent and bench worktrees. magus cannot set them
  up from another folder, and the `setup` plugin already says so when Claude Code starts in
  one. Worktrees it can set up are still set up, in one line.

---

## [setup 1.6.0] - 2026-10-14

### Added

- **A session started in a folder whose magus profile is not set up says so.** This is how a
  new git worktree of a profiled project starts: Claude Code started inside it gets only
  your USER plugins, and a project skill answers `Unknown skill`. setup is the magus plugin
  installed at USER scope, so it is the one still loaded there. At session start and on
  resume it prints "This project's plugins are not set up in this folder" and names the
  fix, `magus update` in that folder. It also tells the model the cause, so the model
  reports the fix instead of searching for the missing tools. It reads only the folder
  itself and is silent everywhere else.
- **setup declares that it needs Bun**, so the standard session-start dependency check
  says so when Bun is missing.

### Why

- A worktree never gets the project settings magus generates, because they are not in
  git. Claude Code reads only the settings of the folder it starts in. A session started
  from the repository root with `--worktree` uses the root's settings and works. A session
  started inside the worktree, for example after a terminal restore, loads only USER
  plugins, and nothing said why.

---

## [magus 7.10.0] - 2026-10-14

### Added

- **`magus update` sets up the other worktrees of the repository too.** A worktree whose
  project declares a profile, with nothing of yours to replace, gets that profile without
  a question, the same rule magus already follows for the folder it runs in. One line
  reports it: "Worktrees feature-a, feature-b now have this project's plugins." A worktree
  that needs a choice gets one line telling you to run `magus update` there.
- **The TUI does the same when it opens**, once this project's own profile is settled.
  Success shows nothing. A failure shows in the usual failure popup.
- **`magus doctor` reports those worktrees in one line** and writes nothing. `--json` lists
  them in `worktreesWithoutProfile`. Neither changes the exit code. `--check` and
  `--dry-run` also only report.

---

## [code-search 8.4.0] - 2026-10-13

### Added

- **The `analyze` agent has a `color:` field again: `pink`.** With `agent-colours`
  installed, its name is drawn on that badge.

---

## [designer 0.11.0] - 2026-10-13

### Added

- **Both agents have a `color:` field again:** `review` is `purple`, `ui` is `green`. With
  `agent-colours` installed, their names are drawn on those badges.

---

## [dev 9.2.0] - 2026-10-13

### Added

- **All 12 agents have a `color:` field again.** `architect` is `blue`, `developer` green,
  `debugger` red, `reviewer` and `qa-engineer` yellow, `devops` and `stack-detector` orange,
  `researcher` and `spec-writer` purple, `frontend-developer` pink, `aggregator` and `docs`
  cyan. With `agent-colours` installed, their names are drawn on those badges.

---

## [madbench 0.10.0] - 2026-10-13

### Added

- **The `bench` agent has a `color:` field again: `cyan`.** With `agent-colours`
  installed, its name is drawn on that badge.

---

## [multimodel 5.4.0] - 2026-10-13

### Added

- **The `deep-analyst` agent has a `color:` field again: `purple`.** With `agent-colours`
  installed, its name is drawn on that badge.

---

## [terminal 5.4.0] - 2026-10-13

### Added

- **The `tui-navigator` agent has a `color:` field again: `cyan`.** With `agent-colours`
  installed, its name is drawn on that badge.

---

## [claudish 2.3.0] - 2026-10-08

### Added

- **The session's claudish runs show live above the prompt.** Every `team(mode="run")` run
  and `create_session` session this session started gets one line per model: state, model
  and provider, tokens, tool calls, loops, idle time and current activity. Needs Claude
  Code 2.1.286+ (on 2.1.250 and 2.1.284 a one-line startup notice and no band; claudish's
  tools work on every version measured back to 2.1.223) and claudish CLI 10.4.0+; with an
  older claudish it stays silent. A `run-and-judge` call answers only after its run has settled, so
  it is not shown live.
- **Stop** cancels one slot after two presses, then Claude Code's own permission question.
- **Show** opens a read-only tab per model with its live screen, in the model's own colours.
- **An idle session wakes** when a model in a run it started finishes, fails or is stopped,
  or when one of its sessions starts waiting; a toast names the slot. Where the plugin's
  session progress monitor reports the same change, the band holds its notice for 10 seconds
  and sends nothing once the monitor's line arrives, so the change brings one turn. A monitor
  line that arrives after those 10 seconds can still add a second one.
- **claudish's read-only calls no longer prompt.** Listing runs, a run's status, a slot's
  screen, listing sessions and a session's screen are allowed before the permission check, so
  they never prompt or wait behind another dialog. They are matched by exact tool name, for
  claudish installed through the plugin and for a directly registered `claudish` server, and
  for Claude's calls too; starting and cancelling still ask. Your own `deny` and `ask` rules
  for these tools still apply.

---

## [madbench 0.9.1] - 2026-10-08

### Removed

- The Stop hook that held the parent's turn open while a dispatched `madbench:bench` operator
  was working. It told the model to wait with `TaskOutput`, which Claude Code removed in
  2.1.277, so it could no longer work: on the MBN-1 bench every parent ended its turn
  anyway. The operator runs in the background, and Claude Code notifies the parent when it
  finishes, so nothing needs to wait. The plugin keeps its SessionStart hooks.

---

## [setup 1.5.1] - 2026-10-07

### Fixed

- **`/setup:project` asks its questions in the same turn as its report.** Its approval step
  began "STOP here", and the agent sometimes ended its turn on the report. The questions,
  including whether to install the plugin dependencies, were then never asked, and nothing
  was installed.
- **The provisioning question has four options.** AskUserQuestion shows at most four, and
  with five the agent dropped one of its own choosing, sometimes "Report missing tools
  only". "Write framework references" and "Seed the knowledge base" are now one option,
  "Write docs".

---

## [madbench 0.9.0] - 2026-10-07

### Changed

- `/madbench:madbench` is the entry point for creating, running, debugging and migrating a
  bench. It asks madbench first whether the skills match the installed release and says so
  when they differ: "You're using madbench 0.38.1, but your madbench skills were written for
  0.38.0." On a difference it asks whether to run `madbench update --check`. In a project,
  `madbench skills` installs the same skill as a bare `/madbench`.
- The madbench skills now belong to the madbench repository and ship with each madbench
  release. This plugin carries the 0.42.3 set, synced with `madbench skills`: each skill
  directory says which release it was written for in `MADBENCH_VERSION`.
- `/madbench:doctor` check 1 is madbench's own `madbench skills --check`. A set pinned with
  `madbench skills --pin` counts as current.
- The skills and the operator agent state one rule: never reimplement madbench's own
  tooling. Something missing becomes a feature request to MadAppGang/madbench, something
  broken a bug report there, filed once you approve the draft. A local stand-in is allowed
  only while the issue is open, and it is marked TEMPORARY.
- The reference file `runners-and-sandbox.md` is now `harness-and-sandbox.md`, and madbench's
  word list is `glossary.md`.
- When madbench is missing and no Homebrew is available, the dependency check now installs
  the madbench 0.42.3 release, the version these skills are written for, not 0.41.0.
- The operator agent, `/madbench:doctor`, the README and the CLAUDE.md template use
  madbench 0.42 terms: Experiment files (`*.experiment.yaml`) with `variants:`, `--trials`,
  and one `harness:` block.
- `check-bench-layout.ts` no longer checks for old or alias keys. madbench 0.42 refuses them
  when it loads a bench.

### Added

- `/madbench:migrate` brings a bench or Eval written for an older madbench to the installed
  one, fixing each refusal exactly as madbench's loader names it.
- `madbench-evals/vocabulary.md`, madbench's dictionary. Every skill reads it first.

### Removed

- `/madbench:bench`. Use `/madbench:madbench`. The `madbench:bench` agent stays.
- `mirrors.json` and `scripts/check-staleness.ts`. madbench answers the same question with
  `madbench skills --check`, and loads the skills' example benches in its own release tests.
- The `evals/` folder from the copy of `madbench-evals`; madbench keeps it upstream.
- `scripts/check-dictionary.ts`, the word checker for bench docs. It was a second copy of
  madbench's own Glossary rules; madbench is asked to ship the one checker as
  `madbench glossary check`.

---

## [mnemex 1.1.1] - 2026-10-07

### Fixed

- **mnemex installs and starts on Apple Silicon Macs.** `magus doctor --fix` now installs mnemex
  v0.36.2. The v0.36.1 macOS binary, from its GitHub release and from Homebrew, carried an
  invalid code signature and was killed at launch.
- **The session-start check is quieter and more accurate** (shared with every plugin that
  carries it): see the terminal 5.3.1 entry.

---

## [terminal 5.3.1] - 2026-10-07

### Fixed

- **A Bun outside `~/.bun/bin` is no longer reported as missing.** When Bun is installed by
  Homebrew or under `$BUN_INSTALL` but is not on the PATH Claude Code started with, the
  session-start line names where it is and the PATH line to add, instead of telling you to
  install it again.
- **No second PATH line.** When your shell's startup file already puts a tool's directory on
  PATH, the session-start line and `magus doctor` tell you to restart Claude Code from a new
  terminal, instead of advising the same line again.
- **The session-start check's scratch folder is private.** It is created readable by you only,
  and old ones are cleaned up even when another user's cannot be.

---

## [browser-use 1.9.1] - 2026-10-07

### Fixed

- **Installing uv no longer edits your shell rc file behind magus's back.** uv's installer runs
  with `UV_NO_MODIFY_PATH=1`, so the only PATH line is the one magus shows you, once.
- The session-start check fixes in terminal 5.3.1 apply here too.

---

## [claudish 2.2.1] - 2026-10-07

### Fixed

- The session-start check fixes in terminal 5.3.1 apply here too.

---

## [code-search 8.3.1] - 2026-10-07

### Fixed

- The session-start check fixes in terminal 5.3.1 apply here too.

---

## [dev 9.1.1] - 2026-10-07

### Fixed

- The session-start check fixes in terminal 5.3.1 apply here too.

---

## [madbench 0.8.1] - 2026-10-07

### Fixed

- The session-start check fixes in terminal 5.3.1 apply here too.

---

## [multimodel 5.3.1] - 2026-10-07

### Fixed

- The session-start check fixes in terminal 5.3.1 apply here too.

---

## [magus 7.9.1] - 2026-10-07

### Fixed

- **Two `magus doctor --fix` runs can no longer install at once.** The install lock always holds
  its owner's process id, so a second run that starts at the same moment waits or says another
  install is running, instead of taking the lock over.
- **An interrupted install leaves nothing behind.** The next `magus doctor --fix` removes the
  temporary folders a killed install left in `~/.local/bin` and `~/.bun/bin`.
- **A tool's warning is never taken as a path.** The interpreter browser-use's Chromium steps use
  and Bun's global bin folder are read from the tool's answer only, not from a warning it prints.
- **Installer scripts are fetched over https on every redirect.** A redirect to plain http is
  refused before it is followed.
- **One PATH line, never two.** doctor no longer advises a PATH line your shell already has, and
  uv's installer no longer adds its own.

---

## [claudish 2.2.0] - 2026-10-07

### Added

- **claudish runs report their progress into the session that started them.** A plugin
  monitor prints one `claudish-monitor:` line each time a `create_session` session or a `team`
  run changes state: started, needs input, completed, failed, timed out, cancelled, plus a
  `running` heartbeat at most every 5 minutes. Each line reaches the session as a notification;
  in two measured live sessions it also woke the idle session, which is not yet a rate. It
  reports only the runs this Claude Code session started; when it cannot tell which session it
  belongs to, it prints one notice and nothing else.
- **An older claudish is named once.** Below claudish 10.4.0 the monitor prints a single
  notice that claudish is too old to report progress.

### Changed

- **`magus doctor --fix` installs claudish v10.4.1 when claudish is missing,** from its
  checksummed release binary where Homebrew is not used. 10.4.1 writes the session records the
  monitor reads and records which conversation started each run. An installed older claudish is
  not upgraded; the monitor's notice names it.
- **After `team(mode:"run")`, the claudish-usage skill waits on the run's end record** with a
  bounded wait, and never relies on a notification to wake the turn.

---

## [multimodel 5.3.0] - 2026-10-07

### Changed

- **`/multimodel:team` and `/multimodel:delegate` wait for the run to finish.** A finished
  `team` run used to sit unseen until something else woke the session. Both commands now wait,
  with a time limit, on the run's end record; `/multimodel:team` falls back to `status.json`
  with claudish older than 10.4.0.

### Removed

- **The hand-written claudish poller** (`scripts/monitor.ts`) and its private parser copy. The
  claudish plugin's monitor replaces it.

---

## [madbench 0.8.0] - 2026-10-07

### Changed

- **The madbench-evals skill teaches madbench 0.37.1**: `session:match` for grading what a
  session was sent, Events, the Driver checks, and the spellings 0.37 refuses at load, with a
  new `session-match` example.
- **The bench layout gate rejects the keys madbench 0.37 removed** (`control`, `varies`, `agg`,
  `runner_config`, `defaultTest`), so a bench using one fails CI rather than at run time.

---

## [terminal 5.3.0] - 2026-10-06

### Added

- **A missing dependency is named at session start.** When `tmux`, `tmux-mcp` or `zsh` is not
  installed, Claude Code prints a `magus-deps` line naming each one and the command that
  installs it. Nothing is printed when everything is present.
- **`magus doctor --fix` installs them.** tmux-mcp installs from its checksummed v2.0.0
  release, so no Go toolchain is needed; tmux and zsh come from Homebrew or `apt`.

---

## [browser-use 1.9.0] - 2026-10-06

### Changed

- **The server starts through `uv run --script`.** Its Python dependencies (`browser-use`,
  `mcp`, `playwright`, all pinned) live in the script's own header, so the only host
  dependency is `uv`. A machine that ran the server with its own `python3` and pip-installed
  `browser_use` now needs `uv`; the session-start line says so and `magus doctor --fix`
  installs it.

### Added

- **Missing `uv` or Chromium is named at session start,** and `magus doctor --fix` installs
  them, including Chromium's system libraries on Linux.

---

## [claudish 2.1.0] - 2026-10-06

### Added

- **A missing `claudish` binary is named at session start.** `magus doctor --fix` installs it
  from the madappgang Homebrew tap on macOS, else from its checksummed release binary.

---

## [mnemex 1.1.0] - 2026-10-06

### Added

- **A missing `mnemex` binary is named at session start.** `magus doctor --fix` installs it
  from the madappgang Homebrew tap on macOS, else from its checksummed release binary.

---

## [code-search 8.3.0] - 2026-10-06

### Added

- **A missing `bun` or `jq` is named at session start,** with the command that installs it.

---

## [dev 9.1.0] - 2026-10-06

### Added

- **A missing `bun` or `jq` is named at session start,** with the command that installs it.

---

## [madbench 0.7.0] - 2026-10-06

### Added

- **A missing `madbench` or `magmux` binary is named at session start.** `magus doctor --fix`
  installs madbench v0.41.0 and magmux from the madappgang tap casks on macOS, else from their
  checksummed release tarballs.

---

## [multimodel 5.2.0] - 2026-10-06

### Added

- **A missing `bun` or `jq` is named at session start,** with the command that installs it.

---

## [setup 1.5.0] - 2026-10-06

### Added

- **`/setup:project` installs what your plugins need.** A required step in every repository:
  it checks for magus-cli and offers to install it, shows `magus doctor --json`, asks once,
  installs with `magus doctor --fix --yes --json` (dependencies only, nothing else changed),
  and reports what is still missing. It keeps no dependency list of its own.

---

## [magus 7.9.0] - 2026-10-06

### Added

- **`magus doctor` installs what your plugins need, with or without a profile.** It reads the
  `requires` block of every plugin you have enabled, and `magus doctor --fix` installs the
  missing ones after one confirmation (`--yes` skips it). `magus doctor --json` prints the same
  report for scripts and for `/setup:project`. Before this, doctor checked binaries only when
  the project had a `.claude/profiles.json`, so on a fresh machine it said "No problems found"
  while most MCP servers failed to start.
- **Installs are checked, not assumed.** After each install doctor checks again, and it reports
  a dependency as installed only when it now finds it. A binary that landed in a folder that is
  not on your `PATH` is reported with the line to add to your shell rc file.
- **Release binaries are verified.** tmux-mcp, claudish, mnemex, madbench and magmux install from
  their GitHub releases where Homebrew is not used, and the download must match the digest the
  plugin pins. A mismatch installs nothing.
- **`sudo` is never interactive.** System packages (`apt`) install with `sudo -n`; when sudo needs
  a password, doctor prints the exact command for you to run.

### Changed

- **One installer.** `magus doctor --fix`, `magus install` and the TUI's plugin toggle use the
  same planner and the same runner, so they install the same thing the same way. The TUI no
  longer reads plugin dependencies from a path that did not exist.
- **Python modules for browser-use are no longer installed with `uv tool install`.** The plugin
  now runs its server through `uv run --script`, so `uv` is its only host dependency.

### Fixed

- **Reading a marketplace never writes Claude Code's files.** A scan used to rewrite the
  marketplace's `marketplace.json` and drop every plugin whose folder it could not find, after
  which Claude Code loaded none of them.

---

## [code-search 8.2.0] - 2026-10-02

### Added

- **Guided setup: `/code-search:setup` now installs, configures and indexes an engine, asking
  before every change.** It walks through choosing an engine (codegraph, graphify, mnemex or
  serena, each with what it is, its pros and cons), installs it through its package manager,
  writes the settings, builds the project index and checks that `code_search` answers. Every
  install and settings change runs through one setup script with predefined commands; nothing
  is piped into a shell.
  It can also record "no engine" as a deliberate choice.
- **Claude now offers setup when it is incomplete.** Until the project has a working engine,
  Claude asks once per session (and again after `/clear`), before it first searches the
  codebase: set up now, not now, or ignore for this project. "Ignore" is remembered in the project's settings, and running
  `/code-search:setup` later undoes it. A task that needs no search is never interrupted.
- `code_search` answers carry a short setup note while setup is incomplete, and a quiet note
  when the project chose no engine or dismissed setup.

### Changed

- Settings writes made by setup are atomic. They are refused, with nothing written, while any
  settings file is invalid JSON or when a more specific settings file would override them.
- Setup does not install or check the ripgrep shim. It runs Claude Code's own ripgrep and
  never reaches an engine, so it is no part of setup. An installed shim keeps working.

---

## [dev 9.0.1] - 2026-10-01

### Fixed

- The phase-gate Stop hook no longer traps a session in a loop. It shows its
  "INCOMPLETE PHASE" advisory once per session, and again only when the set of incomplete
  phases changes. It stays silent while Claude Code is already continuing from a Stop hook.
- Before this fix, every turn in a session with a half-finished `/dev:dev` phase ended in
  a run of "Waiting." replies. Claude Code then stopped the turn with "A hook blocked the
  turn from ending 9 consecutive times".

### Why

- On Claude Code 2.1.285, a Stop hook's `additionalContext` re-prompts the model. The hook
  sent the advisory on every Stop, including continuations, and judged only files that do
  not change while the model waits. One affected transcript carried the advisory on 397 of
  426 turn ends.
- To silence an advisory for a phase you abandoned, write a `skip-reason.md` of at least
  50 bytes in the session folder. That escape hatch is unchanged.

---

## [setup 1.4.0] - 2026-10-01

### Added

- **Inside tmux, the statusline follows the theme of the window showing the session.** It
  asks tmux 3.6+ for the attached client's theme (`#{client_theme}`, updated live) ahead of
  `TERM_THEME`, which is frozen into Claude's environment at launch. A session opened from a
  dark window and later shown in a light one now switches palette when Claude's own UI does,
  and two windows of different themes each get their own. A client that reports no theme,
  such as Blink, falls through to the previous order unchanged.

---

## [magus 7.8.0] - 2026-09-29

### Fixed

- **Plugins in a folder outside git no longer show as BROKEN when they are fine.** Claude Code
  2.1.284 changed which installs count in a folder that is not a git repository: only that
  folder's own installs and your USER installs. magus still used the older rule, where every
  such folder shared every other one's installs, so it named old versions from unrelated
  folders, called working plugins BROKEN, and reported updates that had worked as failed.
  magus now follows the 2.1.284 rule, checked against Claude Code's own debug log.
- **A failed update says why.** The box used to list plugin names and nothing else. It now names
  each plugin with its reason in plain words, groups plugins that failed for the same reason,
  and ends with the one thing to do when there is one (`Run magus install`, or how to install
  Claude Code). An update that ran but changed nothing is reported too, with the reason it did
  not move.
- **Every error in the TUI uses the same box**: what did not happen, the reason, and the fix
  when there is one. Failures that used to show nothing (CLI tool update-all, plugin
  dependency installs, a failed marketplace refresh, git failing to stop tracking a file)
  open it too.

### Changed

- **Plugins magus no longer publishes are removed.** A plugin whose marketplace no longer lists
  it shows `deprecated — press a to remove`. `a` in the TUI and `magus update` uninstall it
  and drop it from the profile, so switching back to the profile does not bring it back.
  Claude Code already refuses to load such a plugin. A plugin that moved to another marketplace
  is kept and says where it went; one that another installed plugin still needs is kept and
  says which. `magus update --check` counts removals as pending changes.
- **Removing no-longer-published plugins goes through Claude Code only.** magus runs
  `claude plugin uninstall` and never edits Claude Code's own files as a fallback, so a removal
  that did not happen is reported as not done.
- **No status lines.** The notice line at the top of the TUI, the "updated" badge on plugin
  rows, and the status lines on the Models, Styles and Alias screens are gone. After an action
  the screen reloads and shows the result. Something that failed, or that you must act on,
  opens the error box. A server added or removed this session is marked "restart Claude Code"
  on its row, and a plugin whose MCP server still needs settings says so in its details.
- **`magus doctor` reports a plugin that is installed but loads no version in this folder.**

---

## [magus 7.7.0] - 2026-09-28

### Changed

- **The TUI no longer stops you to confirm that something worked.** Activating a profile,
  fixing git tracking, repairing plugins, refreshing, saving, copying, adding an MCP server
  and similar actions used to end in a box you had to dismiss with a key. Now the screen shows
  the result, and when it cannot, one line at the top says what happened and goes away by
  itself: `✓ Using profile "magus-main"`. A warning stays a little longer:
  `⚠ typescript-lsp isn't downloaded yet — run magus install`. Errors still open a box, and so
  does help you asked for.
- **Activating a profile keeps you where you are, and the screen updates.** It used to jump to
  the Profiles tab after the confirmation box, and the Plugins list kept showing the state from
  before the switch.
- **Less internal detail.** The TUI no longer says where it backed up your old settings, which
  plugin file it could not read, or "profile not resolved — states judged against latest".

---

## [magus 7.6.0] - 2026-09-27

### Added

- **Saving what you have as a new profile asks for its name.** The option used to read
  `Save what you have as "default-2"` and pick the name itself, which read like "overwrite
  Default". It now reads "Save what you have as a new profile" and asks for a name, with the
  generated one as the suggestion. An empty name, a name with no letters or digits, or a name
  another profile already has is explained and asked again; magus never renames it for you.
  Esc in the TUI goes back to the question; Ctrl+C in the command line stops without saving.

### Fixed

- **The TUI no longer loses the "No profile selected" question.** When magus first asked about
  a file git should not track and you chose to fix it, the profile question appeared for an
  instant and was replaced by "Gitignore fixed". It never came back, so the TUI looked like the
  project had an active profile, and the next start — with nothing left in front of it —
  showed the question as if updating had broken the profile. Startup questions now come one at
  a time, a fix keeps its dialog on screen until its result is shown, and the profile question
  stays asked until you answer it — if any other dialog covers it, it comes back.
- **One keypress no longer answers two dialogs.** A key that opened a text box also reached
  that box: Enter on "Save what you have" saved at once under the suggested name, and `r`
  (rename a profile), `n` (new team style) or `a` (add a flag value) typed that letter into the
  box they opened. A key now goes only to the box that had focus when it was pressed.
- **A question on the command line no longer waits forever when its input ends.** Closed input
  now cancels, the same as Ctrl+C.

---

## [madbench 0.6.2] - 2026-09-27

### Fixed

- The madbench skill teaches `guard_changes:` and its `allow:` list. madbench 0.37.0 renamed
  `control:` and `varies:`, and 0.37.1 refuses the old keys, so an Eval written from the
  old text did not load.

---

## [Marketplace 13.4.0] - 2026-09-27

### Removed

- **`dev` v9.0.0**: BREAKING — dev no longer teaches Bun, Go or Dingo. The
  `bunjs-architecture` and `bunjs-production` skills and the Bun, Go and Dingo knowledge
  files are deleted. dev still detects each stack; it then routes to the `bunjs`, `go` or
  `dingo` plugin when it is installed, and names its `claude plugin install` command once
  when it is not. The deleted copies taught Hono and
  a `src/controllers/` layout that bunjs rejects, so a Bun repo got contradicting advice
  depending on which copy loaded.

### Added

- **`bunjs` v0.5.0**: the four things only dev's copy had, rewritten to bunjs conventions:
  a Redis shared cache that deletes by prefix with `SCAN` and `UNLINK` instead of the
  blocking `KEYS`, a database schema reference, an OpenAPI and Apidog reference, and a CI
  pipeline that pins the same Bun as the shipped Dockerfile.
- The `tui` fallback width table matches Bun 1.4.0's `Bun.stringWidth`. The bunjs test
  suites now run in CI, which is why the drift went unseen.
- **`browser-use` v1.8.0**: `browser_save_screenshot` writes the page to a PNG file.
  `browser_screenshot` shows the image to the model but writes nothing, so every recipe that
  saved a screenshot had no input.
- `core-api` documents the tools as the server registers them: page tools take no
  `session_id`, and every example uses the full tool prefix. Skills close only the sessions
  their task opened.

### Fixed

- **`designer` v0.10.0**: `/designer:ui` serves artboards over 127.0.0.1, because
  browser-use does not load `file://` pages, and saves captures with
  `browser_save_screenshot`. Its commands are granted the browser-use tools they call.
- **`dev` v9.0.0**: the documentation score counts sentences, banned words, code ratio,
  headings and local links with a script, and the model judges the rest. The rules that
  disagreed about sentence length now agree.
- `/dev:research` reports a rate-limited model instead of switching to a fallback model.
  The interview coverage gate, the architect complexity score and `/dev:help`'s settings
  example are corrected. The browser-use guidance uses the real tool names.
- **`go` v0.2.0**: a profiling and benchmarking reference in the knowledge base, with its
  claims re-measured on Go 1.27: benchmarks use `b.Loop()`, escape analysis also reports
  `moved to heap`, and a pointer to a range variable no longer allocates.
- **`multimodel` v5.1.1**: `error-recovery` retries only when the user asks, reads failure
  causes from claudish, and sends reviews to `dev:aggregator` only when there are two or
  more.
- **`terminal` v5.2.3**: the `bun test --watch` readiness pattern matches what Bun prints,
  and the psql prompt row names `=#` and `=>`.
- **`video-editing` v1.3.2**: model listing, frame-rate and diarization facts corrected.
- **`dingo` v1.0.4**: a build-and-tooling reference, measured against the Dingo compiler:
  generated Go goes to `build/`, and only `dingo build <pkg>` makes that directory a module
  with a `go.mod` and the test files, so the project check runs `go vet` and `go test`
  inside `build/`. `dingo build` takes explicit packages, not `./...`. The AP-3 example
  comment names `IsNone`.
- **`image` v4.0.3**: a maintainer TODO is resolved.
- **`setup` v1.3.2**: `/setup:project` no longer states a tool count that goes stale.

### Changed

- The benches use madbench's `guard_changes:` key and load again: 24 of 24, from 7. The
  code-search bench's corpus path, facade tool name and report key are fixed with them.
- CI pins Bun 1.4.0 in the plugin test workflow.

---

## [magus 7.5.4] - 2026-09-26

### Changed

- **The command line and the TUI now agree on what needs updating.** `magus update` planned only
  the active profile's plugins, so a plugin installed in your user scope could show "update
  available" in the Plugins screen while `magus update` reported everything up to date. Both now
  use one plan: the profile's plugins plus every plugin installed in any scope. `magus update`
  therefore also updates user-scope plugins, and the screen's "update all" updates exactly what
  `magus update` would.
- **A plugin is installed or not installed.** magus shows one state per scope — user, project
  or local — and it is what Claude Code loads: the scope's settings turn the plugin on. The
  plugin list and the detail pane now show the same thing. A plugin whose files are missing
  says "files missing". "Installed, not enabled" and "enabled, not installed" are gone, and a
  plugin installed nowhere in this folder no longer shows a version or "update available".
- **The command line states what is going on, in your terms.** Screens lead with the state —
  "No profiles in this project yet", "This project uses an old magus profile format" — then
  say why, then ask. Plugins appear as a list under a scope badge (`USER`, `PROJECT`, `LOCAL`).
  File names appear only where you have to act on a file.
- **Choosing from a list uses the arrow keys.** "Which profile?" and `magus install`'s "Which
  profile should be active?" are lists you move through with ↑/↓ and pick with Enter; Esc
  cancels. The command line no longer opens TUI dialogs.
- **In a subfolder of a project that has profiles, magus explains and stops.** Claude Code
  treats each folder you start it in as a separate project, so a profile saved in a subfolder
  would apply only there. The command line and the TUI both say so and name the parent project;
  run `magus profile init` in the subfolder to give it its own setup on purpose.
- **An old profile format is stated and asked about, in the command line and the TUI.** With a
  person at the terminal, magus says it found the old format and asks before updating it; the
  TUI used to update it without asking. With `--yes`, or with no terminal, it updates as before.
- **The tracked-file notice is shorter and appears once.** "git tracks .claude/settings.json,
  but magus rewrites it", with the command to stop tracking it on its own line. One
  `magus update` could print it three times.

### Fixed

- **A plugin whose files are missing is reinstalled in the scope where they are missing.** A
  user- or local-scope plugin was reinstalled in the project scope, which then added it to the
  team's `profiles.json`.
- **`magus update` no longer reports an update that did not happen.** When Claude Code exits
  cleanly but records no version, the plugin is reported as "no change", not as updated.
- **Updating a plugin this project has no record of installs it here.** magus used to ask
  Claude Code to update it, and Claude Code then updated another checkout's copy.
- **"Update it now" in the TUI says when the old format could not be updated.** A settings file
  that does not parse stops the update; the TUI showed "Profile format updated" over it, while
  the command line stopped with the error. Both now stop.
- **An interrupted list puts the terminal back.** A signal or an error while an arrow-key list
  was open could leave the terminal without echo until `reset`.

---

## [madbench 0.6.1] - 2026-09-25

### Fixed

- The dictionary check no longer describes `cell` as the word `madbench check` prints.
  madbench retired it, and its output says "checks".

---

## [Marketplace 13.3.0] - 2026-09-25

### Removed

- **`multimodel` v5.1.0**: the `task-orchestration` skill is removed. It taught progress
  tracking through `TaskCreate` and `TaskUpdate`, which Claude Code no longer offers on
  current models, so every example in it called a tool that does not exist. Long commands
  now announce each phase in one line of text instead. `/multimodel:task-orchestration`
  now answers unknown. The minor version keeps dev's `multimodel ^5.0` dependency
  satisfied; nothing could call the skill successfully before this release.

### Fixed

- **`dev` v8.3.0**: commands and skills no longer order task-list tools that do not
  exist. `/dev:dev`, `/dev:architect`, `/dev:fix`, `/dev:doc`, `/dev:research` and
  `/dev:interview` announce each phase in text instead of marking a checklist.
- dev no longer declares `multimodel` as a dependency. Claude Code has no optional
  dependency: a declared plugin that is missing disables dev entirely. multimodel is now
  optional in the instructions instead. `/dev:architect` and `/dev:audit` use it when it is
  installed; when it is not, they name `claude plugin install multimodel@magus` once and
  continue. The review gates need only the claudish runtime, which dev still declares.
- `/dev:dev` describes the artifact gate correctly: the Stop hook reports a half-done phase
  but does not block, so the command checks the artifacts itself.
- `/dev:audit` writes its gate log under the audit path it defines. `/dev:research` caps
  syntheses at 5, so three stable syntheses in a row can end the research, and no longer
  names a `--resume` flag. `/dev:help` lists all 17 commands. `/dev:learn` writes the
  metadata that `--prune` reads. `/dev:worktree` no longer writes a statusline marker that
  nothing reads.
- The stack detector, context detection, worktree lifecycle and Bun production skill
  recognise `bun.lock` as well as `bun.lockb`. The frontend agent's reading list is keyed
  `frontend-developer`, the name the schema accepts.
- The reviewer lists every CRITICAL and HIGH finding instead of stopping at seven. The
  debugger starts a stack trace at the raising frame for each language and runs the
  reproduction before it diagnoses. Duplicated thresholds that disagreed now agree.
- Examples name no concrete chat model; models resolve from claudish's live catalog.
- **`claudish` v2.0.6**: `claudish-usage` routes only to agents that exist, gives a
  consistent example for a version the user names, and uses placeholders for model IDs.
- **`code-search` v8.1.1**: the skills defer to the caller's report contract, and the
  handoff to the analyze agent carries the anchor and the job.
- **`browser-use` v1.7.6**: tool names use the full plugin prefix, `browser_evaluate` is
  documented where the skills said no eval tool exists, and session reuse uses export and
  import instead of a profile that is deleted on close.
- **`designer` v0.9.1**: `/designer:create-style` drops its task-list steps, `compare` no
  longer passes a flag the script does not have, and `ui-analyse` no longer claims to be
  the vision model.
- **`video-editing` v1.3.1**: the commands drop their task-list blocks, list the tools
  their frontmatter grants, and pass each agent the inputs it requires. The transcriber
  keeps one noise-reduction rule and one sample-rate rule.
- **`setup` v1.3.1**: the statusline commands no longer forbid the pauses their own
  questions need. `/setup:project` describes code-search setup and the skill listing
  budget as they work today.
- **`terminal` v5.2.2**: `tdd-workflow` reads `framework-signals` by path, and
  `terminal-interaction` quits a TUI with its own keys before it sends Ctrl-C.
- **`image` v4.0.2**: the providers skill points at `--models` instead of naming model IDs.
- **`go` v0.1.5**: the `go-tui` screenshot step uses a path to `ansi-to-png.ts` that
  exists and starts tmux without the user's config.
- **`bunjs` v0.4.5**: the index says that all eight skills ship tested code.
- **`dingo` v1.0.3**: the skill description names `.dingo` files.

### Added

- Lint rule AG-09 fails the build when a command or skill orders a task-list tool,
  including the lowercase `<todowrite_requirement>` tag and the phrase "use Tasks".

### Why

- The second pass of the prompt audit applied the correctness fixes that still applied after
  13.2.0. The prompting-style changes wait for a bench; they are recorded in
  `docs/plans/2026-09-23-prompt-audit/batch-b/`.

---

## [magus 7.5.3] - 2026-09-24

### Changed

- **A settings file your repo commits no longer blocks magus.** magus 7.5.1 refused to write
  `.claude/settings.json`, `.mcp.json`, `.claude/models.json` or a magus-installed skill folder
  when git tracked it. In a repo that commits `settings.json` and had no `profiles.json`, that
  left the startup profile question with no way forward: saving what you have was refused, and
  dismissing brought the same question back. magus now writes those files as usual and asks
  about them instead.
- **The TUI asks about tracked generated files on every open.** In a project with profiles,
  the startup gitignore question names each generated file git tracks as one that should be
  ignored — every time you open magus until it is fixed, and right after you save your first
  profile. Its first choice stops tracking those files in place (the removal is staged for you
  to commit) and adds the `.gitignore` entries, then returns you to the app. The Git State tab
  lists the same files with a per-file fix, and Dismiss leaves everything as it is.
- **The command line warns instead of refusing.** `magus install`, `magus profile switch` and
  `magus update` print one warning per tracked generated file with the fix —
  `git rm --cached <path>`, then commit — and exit normally. They never run git themselves.
  `magus doctor` lists it as a note and no longer fails because of it.
- **A skill folder your team committed is never treated as magus's.** magus 7.5.0 recorded some
  committed skill folders as ones it had installed. magus now hands them back — it says so once
  — and never flags them as tracked, untracks them or removes them.

---

## [Marketplace 13.2.0] - 2026-09-24

### Security

- **`multimodel` v5.0.0**: its PreToolUse hook no longer approves tool calls. On every Bash
  and Agent call it let through, the hook printed `permissionDecision: "allow"`, which Claude
  Code documents as skipping the user's permission prompt. With multimodel installed, any
  Bash command that no deny or ask rule covered ran without asking. The hook now exits 0 with
  no output on those calls, which is "no decision", so your own permission rules and prompts
  apply again. Its two denials, an agent outside the `/team` allow-list and a `/tmp/` path in
  a vote prompt, are unchanged. Every earlier multimodel version carries the defect; update,
  and update dev to 8.2.0 at the same time: dev 8.1.x declares `multimodel ^4.0` and does
  not load beside 5.0.0.

### Removed

- **`multimodel` v5.0.0**: BREAKING — twelve skills are retired, leaving
  `error-recovery`, `multi-model-validation` and `task-orchestration`. Gone:
  `batching-patterns`, `multi-agent-coordination`, `task-complexity-router`,
  `agent-enforcement`, `hierarchical-coordinator`, `hooks-system`, `performance-tracking`,
  `proxy-mode-reference`, `session-isolation`, `task-external-models`, `quality-gates` and
  `model-tracking-protocol`. Their jobs had moved: `claudish:claudish-usage` covers running
  external models, dev's `team-gate` and `aggregate-reviews` cover review gates and
  consensus, and effort levels replace keyword-scored model routing. `/multimodel:<name>`
  for any of them now answers unknown.
- The nine hidden ones had been out of the model's reach since they were hidden on the
  premise that commands preload them. Claude Code reads `skills:` only in agent files, and
  a hidden skill cannot be preloaded, so no command ever delivered them. Bench MTP-1 measured
  `model-tracking-protocol` directly: read 0 times in 30 sessions on Claude Opus 5.5 and
  Claude Sonnet 5, including with an explicit read line, and the review outcomes it guards
  were 30/30 without it.
- The multi-model design-review panel that lived in `multi-agent-coordination` moves to
  `/designer:review --panel`. The rule that reviews of different targets are shown side by
  side, never merged, moves into dev's `aggregate-reviews`. The measured `PermissionRequest`
  permission-mode constraints from `hooks-system` move into dev's `plugin-sdk-patterns`.

### Changed

- **`dev` v8.2.0**: four hidden skills are rebuilt against the repo's current rules.
  `browser-debugging` follows the real browser-use and claude-in-chrome contracts, runs no
  claudish CLI and names no model from memory. `frontend-implement` lands every change as
  theme tokens and library variants, never call-site values, and names the default styles to
  avoid. `plugin-sdk-patterns` teaches the manifest at `.claude-plugin/plugin.json`, the
  frontmatter keys Claude Code reads, `skills:` as an agent-only field, hook exit codes, and
  MCP tool naming. `brainstorming` runs external models through claudish MCP tools and
  compares approaches by judgment instead of a confidence formula.
- `/dev:architect` reads the brainstorming file instead of calling the Skill tool, which
  refuses hidden skills. `systematic-debugging` routes to `browser-debugging` the same way.
- `aggregate-reviews` refuses reviews of different targets rather than merging them into
  one verdict.
- The coaching rules no longer name retired multimodel skills, and five dev commands drop
  the retired names from their `skills:` lines.
- dev now declares `multimodel ^5.0`. A plugin whose declared dependency is unmet does not
  load at all, so dev 8.2.0 and multimodel 5.0.0 update together.

### Added

- **`designer` v0.9.0**: `/designer:review --panel "<model>,…"` runs the same comparison
  through several external vision models via claudish and merges the reviews with
  `designer:review`'s own PASS / WARN / FAIL / CRITICAL scale. Each panel model judges the
  images with its own read (`designer:review` takes a new `JUDGE: self` input for this), and
  each slot writes to its own directory. Model IDs are resolved from the live catalog, and it
  takes image files only.
- `ui-analyse` names the `frontend-implement` file to read, since the Skill tool cannot load
  that hidden skill.

### Why

- A prompt audit of every plugin against Claude Opus 5.5 found these skills stale or
  unreachable; the report and plan are in `docs/plans/2026-09-23-prompt-audit/`.

---

## [magus 7.5.2] - 2026-09-24

### Fixed

- **`magus update` works with Claude Code 2.1.281.** Claude Code 2.1.281 changed
  `claude plugin update --scope project`: in a repo with several checkouts it updates the
  record of whichever checkout Claude Code would load from, not the project you run it in. The
  update succeeded, but magus read your project's record, saw the old version, and reported
  "no change" while your project stayed behind. magus now notices the version Claude Code
  fetched for the other checkout, moves your project's record to it too, and reports the
  plugin as updated — naming the checkout Claude Code wrote to. When Claude Code did not
  actually fetch the new version, it still says "no change", now with the reason. On Claude
  Code 2.1.280 and earlier nothing changes.

---

## [magus 7.5.1] - 2026-09-24

### Fixed

- **magus no longer takes over a settings file your repo commits.** In a project that
  commits `.claude/settings.json` or `.mcp.json`, activating a profile used to move the
  committed file to a backup, regenerate it, and add it to `.gitignore` — which git ignores
  for a tracked file, so every regeneration showed up as a change to commit. magus now
  writes nothing in that case and names the fix: `git rm --cached <path>`, commit, then run
  it again. This covers install, switch, update, the TUI's startup choice and regeneration
  after a pull.
- **Updating a plugin makes Claude Code load the new version.** In a repo with several
  checkouts, older registry records from other checkouts — deleted worktrees included — were
  read first, so a plugin could show "updated" and "BROKEN" at once and keep loading the old
  version. An update now brings those records forward in the same step, and reports a plugin
  as updated only once the new version is the one that loads.
- **Switching to a profile keeps its plugins' dependencies on.** A profile that listed a
  plugin but not the plugins it depends on — `dev` without `claudish`, say — rendered those
  dependencies as off whenever another profile used them, and Claude Code then refused to
  load the plugin at all. A profile now turns on every dependency of the plugins it enables.
  They are worked out from each plugin's manifest and never written into `profiles.json`.
- **`profiles.json` is edited, not rewritten.** Recording a change used to reformat the whole
  committed file. magus now changes only the values that changed; formatting, key order and
  keys it does not use stay exactly as written.
- **Activation keeps `installedPluginVersions`.** Switching or first activating a profile
  dropped magus's record of installed plugin versions from `.claude/settings.json`; it is now
  carried into every regenerated file.
- **`magus update` discards only its own install records.** A plugin you enable in Claude
  Code while an update runs is kept, even if another profile uses it.

---

## [designer 0.8.1] - 2026-09-23

### Fixed

- `/designer:create-style` now runs the action you name — `create`, `update`, `capture`,
  `add-reference`, `remove-reference` or `list-references` — instead of always starting the
  full wizard. The command advertised all six and had a workflow for each, but nothing read
  the action from its arguments. An unknown action answers with the list of actions, and an
  unknown `update` section answers with the three sections (colors, typography, spacing).
- `update` no longer asks whether to create or update, and it stops with a pointer to
  `create` when no style exists yet. `remove-reference <name>` finds the `<name>.png` that
  capture and add-reference saved.

### Added

- The actions appear as an argument hint after the command name as you type it.

---

## [dev 8.1.3] - 2026-09-23

### Added

- `/dev:worktree` shows `create [branch] | list | cleanup [path] | status | help` as an
  argument hint after the command name as you type it.
- Why a hint and not a dropdown: Claude Code's subcommand dropdown (the list under
  `/claude-api`) is built in code for its bundled skills only. No frontmatter key gives a
  plugin command one, so the hint is the closest a plugin can get.

---

## [terminal 5.2.1] - 2026-09-23

### Added

- `/terminal:slots` shows `list | close <N> | close all` as an argument hint after the
  command name as you type it.

---

## [magus 7.5.0] - 2026-09-23

### Fixed

- **Claude Code can install plugins in a project that uses magus profiles again.** A profile
  made `.claude/settings.json` a symlink, and Claude Code refuses to write through one, so
  `claude plugin install --scope project`, `/config`, "always allow" rules and
  `claude mcp add --scope project` all failed with `SymlinkWriteRefusedError`. Profiles now
  write real files. Nothing magus writes is a symlink any more.
- **Committed custom skills no longer show as deleted.** Activating a profile moved a
  project's own `.claude/skills/` folders out of git's sight, so the next commit would have
  deleted them for the whole team. magus now touches only the skill folders it installed
  itself; every other folder belongs to git. Converting an older layout restores any skill an
  older version moved, byte for byte.
- **magus never writes over a live settings file it cannot parse.** A `.claude/settings.json`,
  `.mcp.json` or `.claude/models.json` with a JSON typo is reported and left exactly as it is;
  every command that would rewrite it, `models use`/`off` and style changes included, refuses
  until it is fixed by hand.
- **An interrupted `magus install` no longer adds every profile's plugins to the active one.**
  When the installs finish or fail, only the Claude CLI's own records in
  `.claude/settings.json` are discarded; anything Claude Code wrote meanwhile, such as an
  "always allow" rule or a plugin you installed yourself, is added to the profile. A run
  stopped with Ctrl-C is recognised and handled the same way by the next command.
- **`.gitignore` lines and `.claude/profiles/` contents that magus did not write are left
  alone.** magus edits only its own block in `.gitignore`, and treats nothing under
  `.claude/profiles/` except `active.json` as its own.

### Changed

- **`.claude/profiles.json` is the only source of truth.** When Claude Code changes the live
  settings — say, a plugin install — the next magus command adds that change to the active
  profile and prints what it added, e.g. `Added code-search@magus to profile "default"`. A
  profile switch keeps it and makes no backup.
- **A teammate's change regenerates your live settings.** After a pull that changes
  `profiles.json`, including a change to another profile, the next magus command rewrites
  `.claude/settings.json`. When your own Claude Code edit and a pulled change arrive together,
  both are kept, down to single entries in a permission list; where both changed the same
  value, yours is kept and magus names the key.
- **The generated directory is `.claude/profiles/`**, renamed from `_profiles/`. It holds
  only `active.json`, this checkout's record of which profile is active. An older layout is
  converted by the next magus command that touches profiles (`install`, `update`, `profile`,
  `models`, opening the TUI, or `magus doctor --fix`). What Claude Code added through the
  old layout's links is added to the profile first; where the old files and `profiles.json`
  disagree, `profiles.json`'s value is kept and the key is named, and a removal made under
  the old layout is not applied. The old `.claude/_profiles/` directory, with the older
  copies, is kept in `.claude/.magus-backups/`, never deleted.
- **`magus doctor` names a recorded profile that `profiles.json` no longer defines**, and
  switching to a real profile carries the unsaved changes into it. `doctor` also reports a
  generated file that git still tracks, with the `git rm --cached` command that fixes it.
  Without `--fix` it only reports: it records, regenerates and converts nothing.
- **The TUI Profiles tab switches profiles the same way `magus profile switch` does.** It no
  longer writes `enabledPlugins` into the project's settings directly.

### Removed

- **`magus profile sync`.** Every magus command now does what it did, automatically. Scripts
  that call it must drop the call.
- **`magus install --force`.** There is no longer an edited state for it to discard.

---

## [Marketplace 13.1.0] - 2026-09-22

### Added

- **`code-search` v8.1.0**: carries the session-start check that reports a magus CLI behind
  npm and names the command that updates it.
- **`multimodel` v4.3.0**: the same check.
- **`terminal` v5.2.0**: the same check.
- **`madbench` v0.6.0**: the same check.
- **`dev` v8.1.2**: the check it introduced in 8.1.0 moves to the shared cache and the
  once-per-session claim, so six installed plugins still make one request and print once.
- Why: magus 7.0.0 to 7.3.0 ask npm about the wrong package — the bare `magus`, an unrelated
  2015 package whose latest is 0.0.2 — so `magus upgrade` installs that instead and the update
  banner never appears. Such an install can neither see nor fetch its own fix. Plugins update
  from the marketplace independently of the magus CLI, so a plugin hook is the only thing that
  reaches one of those machines.
- The notice costs one npm request per 24 hours and appears once per session however many of
  these plugins are installed: the copies share one cache file, and the first hook to claim a
  short-lived marker prints while the rest stay silent. It never installs anything — it names
  the command for the package manager that owns your install and stops.
- The copies each plugin carries are byte-identical, and `bun run check:hook-copies` fails the
  build when they drift or when a plugin stops registering the hook. It runs in `check:all`,
  in the pre-commit hook (skipping where a branch carries none of it) and in the
  `release-gates` job, where absence is fatal.

---

## [magus 7.4.1] - 2026-09-21

### Fixed

- **Pasted text reaches a search box.** A terminal delivers a paste as one event rather than
  as keys, so a pasted filter term used to disappear with no feedback. A paste now follows
  the same order as a key — a focused search box takes it, an open dialog takes it first,
  and with nothing focused it is ignored.
- **The Gitignore tab's template no longer drops your own ignore rules.** Applying a template
  read a `.claude/gitignore.json` it could not parse as "no entries" and rewrote the file. It
  now refuses, names the file, and leaves it exactly as it was.
- **A damaged `installed_plugins.json` is reported, not replaced.** Every writer used to read
  a corrupt registry as empty and could save that back holding only the plugin it was
  writing. There is now one strict read and one compare-and-set write behind all of them, so
  a registry that changed since it was read is also refused.
- **`magus install` keeps what Claude Code writes while it asks.** It collected an env value,
  then wrote back a copy of `settings.local.json` read before the questions — losing, for
  example, a permission rule saved during them. It now asks everything first, then reads,
  checks and writes once. The four settings writers re-check the file at write time.
- **Claude Code's native install is handled honestly in CLI Tools.** The conflict fix no
  longer offers "keep npm, remove others" when the native copy cannot be removed — its
  installer ships no uninstall command — and says so instead of skipping it silently. A
  `claude` earlier on PATH that is not the native launcher is no longer planned as
  `claude update`, an update that would not change what PATH runs.

---

## [magus 7.4.0] - 2026-09-19

### Changed

- **Every keypress reaches exactly one handler.** A key used to reach every listener at
  once, so Esc on a kept filter also quit magus, Enter in a dialog also acted on the screen
  under it, and search boxes lost `j`, `k`, `q` and digits. Now a key goes to the dialog, the
  search box, the screen, the scroll keys or the global keys, in that order, and stops at
  the first one that takes it. PgUp, PgDn, Ctrl+U and Ctrl+D scroll on every tab, also
  while a search box has focus. Backspace no longer leaves search; Esc does.
- **Footers and help come from one keymap.** `?` opens a help overlay that lists every
  tab's keys, the current tab first, with a legend for each tab's symbols. It scrolls and
  closes on Esc or `?`. Every footer shows `? help`, and a footer names what a key does on
  the selected row: on CLI Tools, Enter reads install, update, update anyway or reinstall.
  On a tool installed newer than its pin, Enter does nothing: its pinned command would
  downgrade it, and latest would move it further past the pin.
- **Clicking a panel no longer makes keys act twice.** A click gave the panel keyboard focus,
  so arrows and page keys moved the selection and scrolled the panel behind it.
- **The tab bar keeps its labels at 80 to 100 columns.** It used to drop every inactive
  label below 110 columns. It now steps down through padded labels, unpadded labels and
  short labels before it falls back to numbers.
- **Colours mean one thing each.** Five role-named hues plus grey. Loading text is grey, not
  the amber that means "cannot tell". Git State draws "ignore" and "track" neutrally and
  keeps red for a real violation. The selected row carries `▌`, and scope squares read
  `■` installed and `□` not, so no state depends on telling colours apart.

### Fixed

- **A damaged settings or profiles file is never overwritten.** Affected files: the project
  and global `settings.json`, `settings.local.json`, `.mcp.json` and `profiles.json`. When
  one did not parse, or parsed to the wrong shape, magus read it as empty and could write
  that back. Wrong shapes include a top level that is not an object, a `profiles` block that
  is not an object, a mistyped `profiles` key, an `enabledPlugins` that is an array, and a
  `hooks.PreToolUse` that is not a list, which registering the model-routing hook replaced. A
  mistyped `profiles` key could lose a saved profile through the startup gate's Save. magus
  now refuses the file, names it, and leaves it byte-for-byte as it was. Every `magus`
  subcommand reports it in one line instead of "Error starting magus" and a source dump.
- **The terminal is restored when magus stops.** Ctrl+C and `q` exit 0, SIGINT 130,
  SIGTERM 143 and SIGHUP 129, each after the terminal is restored. A crash restores the
  terminal before printing the error. A screen that fails to draw shows an error panel,
  and the tabs keep working.
- **CLI Tools reads the install that PATH actually runs.** A tool installed under another
  Node (nvm, Homebrew, `~/.local`) now updates in place with
  `npm install -g --prefix <that prefix>` instead of being marked "not managed". Claude
  Code's native installer is recognised and updated with `claude update`. Versions come
  from the package's own files, so magus, Claude Code and Crush show one. Rows show a short
  status instead of a path cut off at the panel edge.
- **Detail panes keep their right edge.** Long lines such as a URL or an update command
  lost their last characters silently. Every detail pane now wraps to the width it has.
- **Settings labels no longer run into their values**, and emoji rows on Skills keep the
  panel divider straight.
- **Counts and text agree.** The Skills header count matches its list. A local skill shows
  its description at once. A `SKILL.md` whose description is a YAML block (`>-`) shows the
  text instead of `>-`. "Press 6 to manage profiles" now names the key the Profiles tab has.
- **Enter works on MCP, the MCP registry, Settings and Profiles.** Those screens matched a
  key name terminals do not send.
- **A slower Plugins load can no longer overwrite a newer one.**

---

## [multimodel 4.2.1] - 2026-09-19

### Removed

- **The `delegate-patterns` skill is gone.** It described the claudish CLI flow that
  `/multimodel:delegate` left for MCP channel sessions in March. Nothing in the repo has
  referenced it since: the command dropped its `skills:` preload then, and since May
  `disable-model-invocation` has kept it off the listing. Its instructions could not be
  followed. It read only project-scope `enabledPlugins` and found manifests with a
  recursive cache glob that matches every cached version, so it could not tell what was
  loaded. It dispatched `dev:researcher` without the `SESSION_PATH` that agent requires.
  It piped prompts through `claudish < prompt.md` and read `result.exit`, a CLI route this
  repo forbids in commands.

### Migration notes

- `/multimodel:delegate-patterns` no longer resolves. This ships as a patch, not a major,
  because no working workflow could depend on it: every route it described is gone or
  forbidden. Use `/multimodel:delegate`, which carries the current flow itself.

---

## [dev 8.1.1] - 2026-09-19

### Fixed

- **`/dev:investigate` now detects code-search from the session's agent list.** Its plugin
  check ran `ls ~/.claude/plugins/cache/` and grepped for the plugin name, but that
  directory holds marketplaces, not plugins, so the check reported the plugin absent on
  every machine since dev 2.0.0. The command now routes to `code-search:analyze` when that
  agent is listed, and offers a fallback when it is not. Correct routing no longer depends
  on the model ignoring its own instruction.
- **The fallback runs.** It dispatched `dev:researcher` without the `SESSION_PATH` that
  agent requires, so an accepted fallback came back `BLOCKED`. It now uses the built-in
  read-only `Explore` agent, which needs no handover.
- Both `Agent` calls in `/dev:investigate` pass the brief as `prompt` and a short
  `description`. They put the whole brief in `description` before.

---

## [magus 7.3.1] - 2026-09-19

### Fixed

- **`magus upgrade` installs magus again.** Since 7.0.0 it installed the unrelated npm
  package named `magus` and left magus itself where it was. It now installs `magus-cli`,
  and its duplicate-install hint names `magus-cli` in the uninstall command.
- **The update banner appears again.** The check was asking npm about the wrong package,
  whose latest release is 0.0.2, so no release since 7.0.0 was ever reported.
- **The CLI Tools row for magus targets `magus-cli`.** This covers its latest-version
  probe, install, update and uninstall, and a profile pin on magus, which could never
  install before because the unrelated package only publishes 0.0.x.

### Why

The npm package is `magus-cli` and the command is `magus`. The bare `magus` name on npm
belongs to an unrelated 2015 package, and npm never transfers names, so the split is
permanent. The 7.0.0 rename wrote the bare name into the four places that talk to npm.
Inside `tools/magus` the npm name is now read from `package.json`, so those call sites
share one source. The three documentation and coaching copies outside it were corrected
by hand in the same change.

### Migration notes

7.0.0 through 7.3.0 can neither see this release nor install it. Run these steps once:

1. `bun add -g magus-cli@latest` (npm installs: `npm install -g magus-cli@latest`).
2. `bun remove -g magus` (npm: `npm uninstall -g magus`), to drop the unrelated package
   the broken upgrade installed. It has no `bin`, so it never replaced your `magus`
   command.

With the dev plugin 8.1.0 or later, Claude Code prints the step 1 command for your
install at session start.

---

## [dev 8.1.0] - 2026-09-19

### Added

- **Session start reports a magus CLI that is behind npm, with the command that updates it.**
  A new `SessionStart` hook (matcher `startup`) compares the installed `magus` with the
  latest `magus-cli` release on npm. When the install is older, it prints the command for
  the package manager that owns it: `bun add -g magus-cli@latest`,
  `pnpm add -g magus-cli@latest`, or `npm install -g magus-cli@latest`. It caches the
  registry answer for 24 hours, gives each external call 1.5 s, and stays silent on
  every other path. magus 7.0.0 to 7.3.0 ask npm about the wrong package, so
  they can neither see nor install their own fix. This plugin updates from the
  marketplace whatever the magus version, so it reaches them.

### Fixed

- **The coaching suggestions name the real npm package.** Two suggestions — after a
  direct edit of `.claude/settings.json`, and after installing plugins with `/plugin` —
  told users to run `pnpx` with the bare `magus` name, which runs an unrelated npm
  package. They now say `pnpx magus-cli`.

---

## [claudish 2.0.5] - 2026-09-19

### Fixed

- **The claudish MCP server starts for users whose keys are not in the environment.**
  `.mcp.json` passed `"OPENROUTER_API_KEY": "${OPENROUTER_API_KEY}"`, and Claude Code
  refuses a plugin MCP server whose `${VAR}` is unset: `mcp-config-invalid: MCP server
  claudish invalid: Missing environment variables: OPENROUTER_API_KEY`. Every claudish
  tool (`team`, `create_session`, `run_prompt`, `list_models`, …) was then missing from
  the session. claudish resolves its own credentials from the environment, its config,
  the macOS Keychain or 1Password, so a Keychain user never had the variable and never
  needed it. The entry is gone: a stdio server inherits Claude Code's environment, so an
  exported key still reaches claudish unchanged.

### Why

- Measured on Claude Code 2.1.276 with a probe plugin: a server with no `env` block
  received the parent's value, and the `${VAR}` form failed validation whenever the
  variable was unset. Headless runs logged the same error, then launched the server with
  the literal string `${OPENROUTER_API_KEY}` as the key.
- `bun run check:mcp-env` now fails any plugin MCP config that references a variable a
  user may not have, or that sets `CLAUDE_PLUGIN_ROOT` or `CLAUDE_PLUGIN_DATA` in `env`.
  It finds configs in every form a manifest can declare them: the default `.mcp.json`, a
  path, an array, or an inline object.

---

## [browser-use 1.7.5] - 2026-09-19

### Fixed

- **The browser-use MCP server starts without `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and
  `BROWSER_USE_API_KEY` all exported.** `.mcp.json` passed all three as `${VAR}`, so
  Claude Code refused the server unless every one was set, including the two a user of
  the other provider never has: `Missing environment variables: ANTHROPIC_API_KEY,
  OPENAI_API_KEY, BROWSER_USE_API_KEY`. The entries are gone. The server inherits Claude
  Code's environment, so each exported key still arrives and `browser_doctor` still
  reports it.
- **A missing key no longer reaches the server as fake text.** Where Claude Code launched
  the server despite that error (observed in headless runs), each unset key arrived as its
  own literal placeholder, such as `${BROWSER_USE_API_KEY}`. `browser_doctor` then reported
  the key present, and with no agent model configured the server picked the `browser_use`
  provider with that placeholder as its key.
- **`CLAUDE_PLUGIN_ROOT` reaches the server as the real path.** The `env` block also set
  `"CLAUDE_PLUGIN_ROOT": "${CLAUDE_PLUGIN_ROOT}"`, which replaced the path Claude Code sets
  and arrived unexpanded, as the literal text `${CLAUDE_PLUGIN_ROOT}`. The whole block is
  gone: Claude Code sets `CLAUDE_PLUGIN_ROOT` and `CLAUDE_PROJECT_DIR` in the server's
  environment itself, and nothing read `BROWSER_USE_SESSION_DIR`.
- **The agent-model skill no longer tells you to add a custom provider's key to
  `.mcp.json`.** That advice produced the same failure, and an edit to an installed
  plugin does not survive its next update. Exporting the key in your shell is enough.

---

## [setup 1.3.0] - 2026-09-19

### Added

- **The statusline `wt:` chip takes the session's colour.** It used to hash the worktree
  name into a palette, which predates sessions having a colour at all, so the chip and the
  tmux tab disagreed about the same session (measured: tab cyan, chip pale peach). The chip
  now resolves, first hit wins: the tmux window's `@cc_colour`, then `$CLAUDE_WT_COLOUR`,
  then the old name hash. Each of the eight `/color` tokens maps to the 256-colour cube
  index nearest the tmux theme's own fill, per appearance, and every fill clears 4.5:1
  against its ink. In dark mode a coloured chip therefore carries dark ink on a bright
  fill, matching the tab. `default`, empty and unrecognised values fall through to the
  hash rather than becoming a colour.
- **It reads its own session's window, not the one you are looking at.** An untargeted
  `tmux show` answers for the client's active window, so the read goes through
  `$TMUX_PANE` and is skipped outright when that is unset. The live tmux value outranks
  the launch-time env var, so a later `/color` moves the chip along with the tab.

---

## [magus 7.3.0] - 2026-09-18
### Added

- **A plugin loading the wrong version is now a state you can see and fix.** Claude Code
  picks a plugin version by taking the first install record relevant to this repository
  whose path still exists — and those records belong to other directories, including
  worktrees you deleted. magus judged currency from its own settings key overlaid with
  this project's records, and the loader consults neither, so the panel could read "up to
  date" while every session in the directory ran an older plugin. Measured here: six
  plugins affected, one of them two minor versions behind, while `magus doctor` reported
  "No problems found".

  Affected rows are marked BROKEN with the key that fixes them and counted in their own
  header bucket, so they can never fold into "current" or "updates". A startup popup
  offers the repair with Fix as the default; `a` and `magus update` apply it.

### Fixed

- **`magus doctor` now checks plugin loads**, naming the loaded version, the installed
  version, and the project path of the record that wins. It had no check for this before.
- **`magus update --check` fails on a broken load.** It was excluded only while nothing
  could clear it.
- **`magus doctor --fix` no longer exits 0 over a broken load.** `--fix` does not repair
  that class — the section says so — and counting it with the fixable problems meant the
  command printed its red lines and reported success, so a pre-flight step went green over
  a plugin whose sessions run a version nobody installed.

### Why

A reinstall cannot fix this, which is why the existing affordances did nothing: the
record being reinstalled is not the record that wins. The repair rewrites every stale
record for this repository forward to the installed version — nothing deleted, nothing
downgraded, the promise `magus update` already makes. Because every worktree of a
repository shares one resolution, repairing one directory converges them all.

A profile's exact pin is a ceiling on all of this. A plugin loading exactly the version
its pin asked for is never a broken load, even when a higher version sits in another
scope — user scope holds one machine-wide install, and no `claude plugin` command can
downgrade it, so that is a permanent state rather than something to fix. Both the panel
and the startup dialog cap their target at the highest installed version the pin permits,
so neither offers to move a pinned plugin off its pin.

It edits `installed_plugins.json` in place, which this repo's rules forbid. No `claude
plugin` command can reach a record belonging to a directory that no longer exists, so
there is no other mechanism. The file is backed up before the first write, the write is
atomic, a target with no cache directory is refused, and the registry is re-read from
disk afterwards to confirm the resolution moved — a repair that changed nothing reports
failure rather than success.

"For this repository" is the exact reach, not a simplification. The loader counts a
machine-wide record — `user` or `managed` scope — as relevant to every project, and a
repair must never write further than the dialog offering it says. Those records are left
alone; when one of them is the record that wins, the repair says so, names the scope and
names the action that would move it, rather than changing what every project on the
machine loads. The write also refuses outright if another Claude Code session wrote the
registry meanwhile: an atomic write prevents a torn file, not a lost update, and that
file is written constantly.

The resolution logic is a port of Claude Code 2.1.274's own, decompiled from the binary
and validated at 113/113 against the loader's `--debug-file` record across twelve
repositories and worktrees. How to re-derive it when Claude Code changes, and the traps
that make this easy to measure wrongly, are in `ai-docs/claude-code-plugin-resolution.md`.

---

## [magus 7.2.0] - 2026-09-18
### Fixed

- **Migrating to profiles now puts the project on one.** Adopting wrote
  `.claude/profiles.json` and stopped. "Active" is not a field anywhere — it is whether
  `.claude/settings.json` is a symlink into `_profiles/<id>/` — so a manifest nothing
  linked to left the project exactly as it was, and the very next step of `magus update`
  asked which profile to use, having just been told. Both surfaces now write the manifest
  and link the project to it, or neither.
- **Activation no longer deletes what it replaces.** It moved four paths aside with
  `fs.remove` and no backup, which is why adoption deliberately stopped short of
  activating: completing a migration meant risking a hand-written `settings.json`. A
  displaced artifact is now moved to `.claude/.magus-backups/<timestamp>/` and reported
  as it moves. `magus install` and `magus profile switch` were displacing files silently
  — both now say so. Backups sit beside `_profiles/`, never inside it, because that
  directory is documented as regenerable and is the first thing a cleanup removes.
- **A symlink you put there survives too.** One pointing outside `_profiles/` is
  deliberate wiring, not generated state, so it is preserved like a real file and
  rewritten absolute so it still resolves from the backup.
- **Ctrl+C quits from under a modal.** The key handler returned early whenever one was
  open, so the quit branch never ran. Every modal used to be dismissable, making
  Escape-then-Ctrl+C work; a modal that cannot be dismissed left no interrupt at all.

### Added

- **The TUI asks about profiles when it opens.** It could show a Profiles tab listing two
  profiles while the project ran neither, and say nothing. One question covers both
  states — no profile exists, or none is selected — because asking separately asks twice
  about one situation.
- **`.claude/profiles.json` can declare which profile the project wants**, as a top-level
  `"default": "<id>"`. A manifest said which profiles exist and never which to use, so
  every teammate cloning a repo was asked to choose with nothing to choose by. A clone
  with nothing to replace activates it silently and says why; a checkout with local work
  still asks, with that profile under the cursor. Adopting records it when the manifest
  has none, and never overwrites an existing one — saving local state must not republish
  the team's committed choice. `validateManifest` rejects one naming no profile.
- **The Profiles tab marks the active profile** with a green `●`, and says `· active` in
  the detail pane. Activating a profile and landing on that tab previously showed two
  rows that looked identical.

### Changed

- **There is no way past a missing profile.** The TUI offered "Not now" and the CLI
  resolved a profile "for this run only", updating a manifest the project was not
  running. With none active there is no profile state to read and nowhere to write
  updates, so both let the user into a magus that could not do its job. The choices are
  now migrate, activate, or stop — `Quit magus` in the TUI, a non-zero exit in the CLI.
  Naming a profile still skips the gate: `magus update lean` says which one to update,
  and updating it needs the manifest rather than the symlink.
- **Nothing compares the manifest to `enabledPlugins` any more.** A profiled project's
  `settings.json` is generated from the manifest, so weighing one against the other read
  the manifest's own output and offered to create a third profile describing it — the
  answer there is to re-materialize. The drift comparison, its `matches now` badge and
  `magus update`'s drift-triggered prompt are all gone; detection now asks one question
  with no heuristic in it.
- **The profile dialog talks about your plugins, not magus's internals.** It said "the
  manifest is not in effect" and "there is no profile state to read", and never mentioned
  that switching overwrites the plugins and skills currently turned on — the one fact
  that makes saving them worth choosing.

---

## [magus 7.1.0] - 2026-09-17

### Changed

- **"Cannot compare" now means current, not a warning.** A plugin whose marketplace
  publishes no version, or whose installed version cannot be ordered against its pin, is
  reported as current. 278 of the 292 plugins in `claude-plugins-official` publish no
  version, so the old `unknown` state put a permanent amber row in front of every user
  with no action that could ever clear it — re-running changed nothing, because there was
  nothing to fetch. The machine-readable reason is kept on the item, so *why* the verdict
  was reached is still recorded; only the warning is gone. `magus update --check` is
  unaffected: it never failed on an unknown, so no gate changes colour.
- **`magus update` groups plugins by state.** Five headings in priority order —
  Update, Deprecated, Fix required, Unverified, Current — each with its own count, and the
  actionable groups carry a badge. Current is last because it is the largest and least
  interesting group, and leading with it buried the handful of rows that need a decision.
  A state the ordering does not name is appended rather than dropped.
- **`Unverified` is its own heading, separate from `Current`.** A row whose catalog read
  failed is not a row that was checked and found current. The two answer different
  questions and no longer share a heading. This is distinct from "nothing could be
  compared, so assume the install is the latest", which genuinely is `current` and is
  decided in the classifier, not in the report.
- **The report resolves the terminal's palette.** Only the TUI ever called
  `setThemeMode`, so every subcommand painted dark-page colours regardless of the
  terminal. `magus update`, `install`, `doctor`, `profile`, `models` and `upgrade` now
  resolve light or dark from `--theme`, `MAGUS_THEME`, `TERM_THEME` and `COLORFGBG` —
  with no terminal probe, because a report must not block on a reply and may be piped.
- **An available update is green.** Amber stays on "could not tell", so the two states
  are distinguishable at a glance rather than by shade. The colours are lifted from the
  existing measured badge palette: ink on fill 5.82:1 on a light page, 4.80:1 on a dark
  one.

### Fixed

- **The empty half of every progress bar was the loudest thing in the report.** The bar
  track was a single dark grey chosen against a near-black terminal. Measured on a cream
  background it is 14.54:1 — higher contrast than body text — which rendered as a dense
  stipple that outweighed the data. It resolves per page now: 1.24:1 on light, 1.10:1 on
  dark, matching what the dark page always had.
- **`magus` no longer claims a plugin moved when it did not.** The destination was
  inferred from a plugin name appearing in another marketplace, which cannot distinguish
  a move from a dual publication — `claudish` ships to two marketplaces, and both copies
  installed produced `v2.0.3 moved → magus` about a plugin that had not moved. A plugin
  no configured marketplace offers is reported as deprecated, with no guess about where
  it went.
- **The auto-update warning is gone, because it was measuring the wrong thing.** A
  marketplace with `autoUpdate: false` was reported as having a frozen catalog whose
  updates stay hidden. Measured against a real clone that is false: the catalog read does
  its own `git fetch` and reads `origin/<branch>`, so a marketplace pinned at dev 7.4.0
  with auto-update off still reported 7.4.1 available. The flag does not hide updates, and
  the warning sent users to fix something that was not broken. magus also no longer
  writes the field into Claude Code's marketplace registry on startup.
- **A `.bak` directory is no longer listed as a marketplace.** The local scan enumerated
  every directory under the marketplaces path; it is now intersected with Claude Code's
  own registry. An unreadable registry keeps every directory rather than manufacturing
  orphans.
- **Two notices removed as noise.** The trailing "N plugin(s) could not be checked"
  restated the table above it and counted rows that now sit under Current; the
  "(not offered by any configured marketplace)" note repeated what the row's own
  DEPRECATED badge already said.
- **Bars that restated a number are gone.** The per-step duration bar in the printed
  summary was each step's share of the slowest step, which the millisecond column beside
  it already reported exactly. The live progress bar stays — a meter or an indeterminate
  sweep answers "working or hung?", which no printed number can.
- **Every planned plugin gets a row in the report.** A pin naming a plugin no marketplace
  offers, with nothing installed, was filtered out of the table on the grounds that a
  notice listed it instead. That notice was never written, so the row appeared in no table
  and no notice while the closing lines still counted it and said "Reasons are shown
  above", pointing at nothing. The header count and the rows on screen now always agree.
- **A project's `.env` can no longer choose the palette.** The theme environment is
  snapshotted by `main.tsx` before it loads a project's `.env`, then handed to the router.
  It was previously re-read inside the router, which runs after that merge — so a
  checked-out repo could set `MAGUS_THEME` and repaint the report.
- **`which()` no longer spawns a process** to resolve a binary on PATH.

### Why

The two front ends had drifted into answering the same question differently, and both
answered it with warnings nobody could act on. The state model is now decided in one
place and rendered by both, and a state that implies no action no longer produces a
warning that implies one.

### Migration notes

None. No flags, commands or config keys changed.

---

## [magus 7.0.0] - 2026-09-17

### Changed

- **`claudeup` is now `magus`.** The command, the TUI, the environment variables and the
  on-disk state all carry the new name. Install with `bun add -g magus-cli` (or
  `npm install -g magus-cli`) and run `magus`.
- The npm package is **`magus-cli`, not `magus`** — the bare name belongs to an unrelated
  package published in 2015, and npm's disputes policy does not transfer names on request.
  The command you type is still `magus`; only the install string differs. The three
  prebuilt-binary packages follow the package name: `magus-cli-darwin-arm64`,
  `magus-cli-darwin-x64`, `magus-cli-linux-x64`.
- Environment variables lost the old prefix: `MAGUS_THEME`, `MAGUS_HEADER`, `MAGUS_MATES`,
  `MAGUS_NO_BINARY`, `MAGUS_DEBUG_KEYS`.
- Source moved to `tools/magus/`, and release tags now take the `tools/magus/vX.Y.Z` prefix.

### Migration notes

Nothing migrates itself, and nothing reads the old names. After installing `magus-cli`,
remove the old package with `npm uninstall -g claudeup` (or `bun remove -g claudeup`).

These files keep the old name on disk and are simply no longer read. The two caches rebuild
on first run, so only the alias name and any plugin checkouts are worth re-doing by hand:

- `~/.claude/settings.json` → the `"claudeup"` key, which held `aliasName`
- `~/.claude/claudeup-alias.json`
- `~/.claude/claudeup-catalog-cache.json` and `~/.claude/claudeup-version-snapshot.json` (rebuilt automatically)
- `~/.claude/claudeup-checkouts/`

Any shell profile exporting a `CLAUDEUP_*` variable must be updated; the new names are listed above.

---

## [Marketplace 13.0.0] - 2026-09-15

### Changed

- **BREAKING — two plugins are renamed.** `code-analysis@magus` → `code-search@magus`, and
  `image-generate@magus-marketing` → `image@magus-marketing`. Each has its own entry below.
- Eight releases ship alongside and are part of the same change: **`dev` 8.0.0**,
  **`code-search` 8.0.0**, **`image` 4.0.0**, **`designer` 0.8.0**, **`multimodel` 4.2.0**,
  **`madbench` 0.5.0**, **`magus-marketing` 4.0.0** and **claudeup 6.7.1**, plus description
  and reference updates in `mnemex` 1.0.3, `setup` 1.2.2 and `go` 0.1.4.
- Why: the 2026-09-12 subagent inventory (`docs/plans/2026-09-12-subagent-refactor.md`)
  scored every agent in the marketplace against one rubric. It found a read-only agent that
  inherited `Write`, a preload that silently could not load, agents that duplicated their
  command, names that did not say what the agent did, and a test-writing agent that read the
  implementation it was testing. This release is the fix.

### Migration notes

In `enabledPlugins`, replace `code-analysis@magus` with `code-search@magus` and
`image-generate@magus-marketing` with `image@magus-marketing`. Commands move with them:
`/code-analysis:*` → `/code-search:*`, `/image-generate:*` → `/image:*` (and `image-edit` →
`edit`, `image-style` → `style`). MCP tool names change from `mcp__plugin_code-analysis_ca__*`
to `mcp__plugin_code-search_ca__*`. Agent ids that moved: `code-analysis:detective` →
`code-search:analyze`, `dev:synthesizer` → `dev:aggregator`, `dev:frontend` →
`dev:frontend-developer`, `dev:test-architect` → `dev:qa-engineer`, `designer:design-review`
→ `designer:review`, `madbench:operator` → `madbench:bench`. `dev:scribe`,
`image-generate:image-generator` and `image-generate:style-manager` are deleted; their work
moved into the commands that dispatched them.

---

## [dev 8.0.0] - 2026-09-15

### Removed

- **BREAKING — `dev:scribe` deleted.** `/dev:interview` now has `Write` and records its own
  interview log, checkpoint and focus areas. The agent existed only because the command
  lacked `Write`; the question-type metrics it maintained had no reader.
- **BREAKING — `dev:test-architect` replaced by `dev:qa-engineer`** (see Added).

### Changed

- **BREAKING — `dev:synthesizer` → `dev:aggregator`**, now a 60-line contract over the new
  `dev:aggregate-reviews` skill, which holds the consolidation and research-synthesis
  algorithms. `/dev:audit`, plan review and code review skip the dispatch at N=1, as
  `/dev:fix` already did: a single review passes through with its own verdict.
- **BREAKING — `dev:frontend` → `dev:frontend-developer`**, rewritten around the component
  contract: every component lives in the library with a Storybook story, every state is a
  story and a variant rather than call-site styling, screens compose library components only,
  tokens are the only styling values, and discovery precedes building. It runs `audit-ui.ts`
  and fixes what it finds before reporting done.
- **`dev:reviewer` gained a design-system pass** over changed UI files: a component with no
  story, a state styled at a call site, custom styling inside a screen, or a raw styling
  literal in place of a token is a HIGH finding, and `audit-ui.ts` output is reported as
  findings.
- **`dev:devops` is a 299-line router** (was 983). Its cloud content moved to
  `knowledge/devops/{kubernetes,aws,gcp,azure,firebase,iac,cost,environments}.md`, each
  carrying that provider's CLI reference; the agent reads the file the detected target needs.
  It no longer reads the bunjs production skill — an application's production concerns belong
  to the developer, not to the infrastructure agent.
- **A gate is not passed until its result has been read.** New hidden skill `core/team-gate`
  (reached by path, zero listing cost) defines the procedure every `team` gate follows: pass
  `input_file` only, retry once on `Pass input_file or input, not both`, poll `status` until
  no slot is running, read every `response-<slot>.md`, and compare the ballots against a
  `MIN_BALLOTS` for that gate (plan and code review: 2 of N when N ≥ 3, else N; verify: 1;
  fix gates: every slot). Below it the run stops as GATE NOT MET. `/dev:dev` and `/dev:fix`
  write `run.json` with the depth, automation and models they chose, log every skipped gate
  to `gates.log`, and repeat those lines in the final report.
- `dev:docs` no longer loads `documentation-standards` twice — it was both preloaded and read
  again unconditionally in Phase 1.

### Added

- **`dev:qa-engineer` and `/dev:qa`: tests written blind.** The writer's working directory is
  a sandbox holding the specification, the contract files and the existing tests, and never
  the implementation, so blindness is enforced by the file system rather than by instruction.
  `/dev:qa` resolves an external GPT top-tier model live through claudish `search_models`
  and runs it with `create_session`; with no external model available it falls back to the
  agent in its own context window. `--run` executes the tests and requires a negative control
  — one mutated expectation must fail — before reporting coverage as proven. Go, Bun and UI
  work route to their own testing references, including the new `testing/ui-playwright` skill.

### Why

An audit of 106 real `/dev:dev` and `/dev:fix` sessions over 45 days
(`ai-docs/dev-workflow-gate-audit-2026-09-12.md`): 51 never called `team` at all, 22 panels
returned partial and were treated as passed, 32 gate calls were lost to a single call-shape
error, and tests were written blind in 1 session out of 106.

---

## [code-search 8.0.0] - 2026-09-15

### Changed

- **BREAKING — the plugin is renamed from `code-analysis` to `code-search`.** Enable it as
  `code-search@magus`; its commands are `/code-search:analyze`, `/code-search:setup` and
  `/code-search:help`, and its MCP tools are `mcp__plugin_code-search_ca__*`.
- **BREAKING — the `detective` agent is now `analyze`, and it declares its tools.** It had no
  `tools:` line, so a read-only investigator inherited `Write`, `Edit` and `Agent`; it now
  holds Read, Grep, Glob, Bash and the `ca` tools only. The division it implies is the one
  the plugin now states: the `search` skill (renamed from `code-search`) locates code and
  returns `file:line` spans, and `analyze` runs many searches, reads the spans and returns a
  report with evidence.

### Migration notes

Replace `code-analysis@magus` in `enabledPlugins`, and `code-analysis:detective` with
`code-search:analyze` in any command, agent or settings file that dispatches it.

---

## [designer 0.8.0] - 2026-09-15

### Changed

- **BREAKING — `designer:design-review` is now `designer:review`, and `designer:ui` creates
  instead of critiquing.** `ui` takes a brief and the project's style guide and produces one
  HTML/CSS artboard per screen and state, a tokens summary and the list of library components
  it reused, following the same component contract the dev plugin enforces; it screenshots
  through browser-use when that plugin is installed.
- **`review` judges, and no longer judges alone.** It keeps the local pixel diff (`sharp` and
  `pixelmatch`), adds a design-system pass over the implementation's source, and sends the
  semantic comparison to an external vision model resolved live through claudish — the newest
  Gemini Pro, else the GPT top tier — labelling the report "judged locally" when it must fall
  back. Whether claudish hands the images to the external child inside a `team` slot is
  unverified until the first live run; the report's `Judged by` line is what shows it.
- New `review-services` skill: detects axe-core, Lighthouse, Playwright snapshots, Percy,
  Chromatic and Applitools, uses what the project has, and says plainly what it did not run.
- `/designer:ui` rewritten at 109 lines, replacing 900 of stale "Anti-AI patterns" and
  glassmorphism instructions.

---

## [multimodel 4.2.0] - 2026-09-15

### Changed

- `multimodel:deep-analyst` treats `dev:researcher` as optional rather than assumed. When the
  Agent tool does not know that type, the web lane runs inline and the report says so. No
  `dev` dependency is declared, because the plugin must work without it.
- References follow this release's renames.

---

## [madbench 0.5.0] - 2026-09-15

### Changed

- **BREAKING — `madbench:operator` is now `madbench:bench`.** The agent and the
  `/madbench:bench` command share the word; they resolve in different tool namespaces.

---

## [mnemex 1.0.3] - 2026-09-15

### Changed

- The description names the `code-search` facade. No behaviour change.

---

## [setup 1.2.2] - 2026-09-15

### Changed

- References follow the `code-search` rename. No behaviour change.

---

## [go 0.1.4] - 2026-09-15

### Changed

- The README names `dev:qa-engineer` as the consumer of the tester knowledge base.

---

## [Marketplace 12.0.1] - 2026-09-12

### Fixed

- **`magus-alpha` is not retired.** 12.0.0 removed the channel together with `autolinear`,
  its only plugin, and its migration note said to remove the marketplace. That was wrong: the
  channel is kept for upcoming alpha plugins. Its publish target and metadata are back, and a
  channel that `targetMetadata` declares now publishes an empty marketplace instead of
  failing the publish. A target declared nowhere is still refused.
- The plugin catalog lists only channels that carry plugins, so an empty channel ships no
  link to a page it does not have.

### Changed

- **claudeup 6.5.1** ships alongside. Its entry is above.

---

## [dev 7.4.1] - 2026-09-12

### Removed

- **`/dev:architect` no longer looks for a GTD task store at workflow start.** It used to
  check for `.claude/gtd/tasks.json` and suggest `/gtd:engage`. The `task-management`
  knowledge file drops its "GTD persistence" section.
- **The `seo-plugin-for-web-content` coaching rule is gone**, with the `seo` pattern in
  `plugin-command-gap` and the `seo:researcher` route in the delegation table. They
  recommended `/seo:*` commands that no longer exist. The loadout rules no longer list
  `gtd`, `kanban`, `seo`, `instantly` or `autolinear`, and the MCP naming reference drops its
  SEO plugin example.

---

## [multimodel 4.1.1] - 2026-09-12

### Changed

- The `session-isolation` skill's examples no longer use the removed `seo` plugin, and its
  table of plugins that use session isolation drops `seo`.

---

## [claudish 2.0.4] - 2026-09-12

### Changed

- **claudish ships to `magus` only.** It was dual-published to `magus-marketing` because
  `seo` declared it as a runtime dependency. With `seo` removed, nothing on that channel uses
  it. The description, the README and the `claudish-usage` skill no longer name `seo`.

---

## [Marketplace 12.0.0] - 2026-09-12

### Removed

- **BREAKING — `gtd@magus` and `kanban@magus` are deleted.** Their marketplace entries,
  `plugins/gtd/`, `plugins/kanban/`, the `autotest/gtd/` and `autotest/kanban-tmux/` suites
  and their generated userdocs pages are gone. Every `/gtd:*` and `/kanban:*` command, the
  `gtd:gtd-reviewer` agent and both `gtd` skills no longer resolve. The magus channel ships
  13 plugins. Source is recoverable from git history.
- **BREAKING — `autolinear@magus-alpha` is deleted, and the `magus-alpha` channel is
  retired.** `plugins/autolinear/`, its webhook receiver `tools/autopilot-server/`, and the
  channel's publish target and metadata are gone. The `MadAppGang/magus-alpha` repository no
  longer receives releases.

### Changed

- Five releases ship alongside this removal and are required by it: **`dev` 7.4.1**,
  **`multimodel` 4.1.1**, **`claudish` 2.0.4**, **`magus-marketing` 3.0.0** and
  **claudeup 6.5.0**. Each has its own entry above.

### Migration notes

`gtd@magus`, `kanban@magus` and `autolinear@magus-alpha` have no replacement. Remove them
from `enabledPlugins`, and remove the `magus-alpha` marketplace from Claude Code. Task data
under `.claude/gtd/` and `.claude/kanban/` stays on disk, and nothing reads it now.

---

## [dev 7.4.0] - 2026-09-11

### Changed

- **All 13 `dev` subagents now say what the caller must hand over, and return a fixed
  completion template that ends the run.** Each `description:` names the input that makes
  the agent good: `dev:reviewer` surfaces its existing `TARGET:` contract and asks for exact
  files, `dev:researcher` asks which decision the research feeds and returns citable
  sources, `dev:debugger` asks for the reproducing command and the error text. Each
  `<completion_message>` has named sections ordered so that filling the last one is the
  stopping signal, and every template has an **Obstacles Encountered** section for setup
  trouble, workarounds and flags that were needed, so the main thread does not rediscover
  them.
- Body instructions that contradicted the new contract were fixed in place: ask-and-wait
  steps a subagent cannot perform, competing return formats, and steps naming tools outside
  the agent's `tools:` line.
- `dev:synthesizer` separates the report file it writes (`<output_file_layout>`) from the
  message it returns (`<completion_message>`); the file layout, including its `VERDICT`
  line, is unchanged.
- `dev:devops` no longer preloads `dev:bunjs-production`. That skill carries
  `disable-model-invocation`, which blocks subagent preloading, so the preload never
  delivered anything.

---

## [code-analysis 7.3.0] - 2026-09-11

### Changed

- **`code-analysis:detective` now asks for the symbol, file or behaviour to trace, and
  returns a fixed completion template with an Obstacles Encountered section.** It has one BLOCKED
  shape, and a "Changes worth making" section that reports what it found without editing,
  since the agent is read-only. Its description is now a YAML block scalar; the previous
  form did not parse as YAML.

---

## [designer 0.7.0] - 2026-09-11

### Changed

- **`designer:design-review` and `designer:ui` now say what the caller must hand over, and
  return a fixed completion template with an Obstacles Encountered section.** `design-review`
  states that both sources must be image files already on disk: it has no Figma or browser
  tool, so a URL returns blocked instead of a guessed comparison.
- `design-review` no longer preloads `designer:compare`, which carries
  `disable-model-invocation` and so was never delivered to the agent.

---

## [multimodel 4.1.0] - 2026-09-11

### Changed

- **`multimodel:deep-analyst` now says what the caller must hand over, and returns a fixed
  completion template with an Obstacles Encountered section.** The `run_prompt` tool is removed
  from its `tools:` line: it was listed there and never used by any step.

---

## [terminal 5.1.0] - 2026-09-11

### Changed

- **`terminal:tui-navigator` now says what the caller must hand over, and returns a fixed
  completion template with an Obstacles Encountered section.** The `terminal-interaction` and
  `tui-navigation-patterns` skills now separate main-thread guidance from subagent
  guidance. A subagent cannot ask "Shall I proceed?" and wait, so it runs a destructive
  command (a migration, `DROP TABLE`, a production deploy) only when the dispatching prompt
  already approved it, and otherwise returns Blocked.

### Fixed

- `plugins/terminal/bin/tmux-guard` was a dangling symlink in every checkout. It pointed one
  directory level short of `tools/tmux-setup/bin/tmux-guard`, so anything that dereferences
  symlinks under `plugins/` failed on it.

---

## [code-analysis 7.2.1] - 2026-09-10

### Fixed

- **An unrecognised value-taking flag made the intercept hook deny a legitimate command and
  tell the agent to search for the flag's value.** 7.2.0 fixed this for a list of flags
  written from memory, which left the same defect live for every flag not on that list.
  Measured against the shipped 7.2.0: `rg --engine auto handleRequest` suggested searching
  for `auto`, `rg --sort path handleRequest` for `path`, `rg --colors never ...` for
  `never`, `rg --pre filter ...` for `filter`, and `grep --devices skip ...` for `skip`.
  Each of those denials also spends the session's entire `interceptBudget`, so the redirect
  the lever exists for never fires afterwards.

  The fix is structural, not a longer list: **when more than one candidate token survives,
  the hook no longer guesses — it allows.** An unknown value-taking flag leaves two
  candidates and falls out to ALLOW, the direction every other guard in the function already
  takes. The flag list still exists and grew, but it is now an optimisation rather than the
  thing correctness depends on. A missed redirect is strictly cheaper than a wrong one.

- **`| head -n 20` defeated the trailing-pipe allowance.** The strip accepted `-n20` and
  `-20` but not a separated count, which is the form agents actually write, so the `|`
  survived and an ordinary "where is this symbol" search was allowed through as if it were a
  transforming pipeline.

### Changed

- **Every test for this hook is now written by a model that cannot see its source.** The
  suites were regenerated from a behaviour specification by an external model with no
  filesystem access, and the previous hand-written ones were deleted.

### Why

- **A test written by the implementer restates the implementation.** 7.2.0's flag list and
  7.2.0's tests were written by the same author in the same sitting, so the tests exercised
  exactly the flags that had been remembered and could not discover the ones that had not.
  They passed completely while five flags produced a wrong pattern in the shipped build.
  Both defects above were found within minutes of handing the specification to a model that
  had never seen the code.
- Coverage went up, not down: 384 tests before, 389 after, with the hand-written suites
  removed.

### Migration notes

- None. The hook is still off by default (`adoption.interceptBash`), so this changes nothing
  for anyone who has not opted in. For those who have, it removes false denials; it adds
  none.

---

## [code-analysis 7.2.0] - 2026-09-10

### Added

- **Two more engines behind the facade — `codegraph` and `graphify` — each installed, run, and
  measured against a live server.** They were part of the original six, deleted at v7.0.0
  because they had been written from upstream documentation and never executed. They come back
  on the terms v7.0.0 set and on no others: install the engine, read its real `tools/list`,
  exercise every argument shape by round trip, and record what was measured in the adapter's own
  header. Verified against **codegraph 1.6.0** and **graphify 0.9.50** on 2026-08-28.

  `codegraph` declares **7 of 9** capabilities — everything except `knowledgeSearch` (it has no
  document model: given four TypeScript files and one markdown file, `codegraph index` reported
  "Indexed 4 files") and `findImplementations`. `graphify` declares **7 of 9** — everything
  except `readSource` (it stores a graph, not a corpus, and `get_node` never returns a body) and
  `impact` (no symbol-level blast radius exists; `get_pr_impact` is scoped to a GitHub pull
  request, not a symbol).

- **`CodeLocation.anchor`**, a new optional field saying whether a line points at a
  **declaration** or a **reference**. It exists because the engines genuinely disagree: asked
  what depends on `withFileLock`, codegraph answers `src/settings.ts:3` — the caller's
  declaration — and graphify answers `src/settings.ts:4` — the call site. Both are correct
  answers to different questions, so the port carries which one it got instead of normalising a
  real number away. Absence means "unstated" and never "declaration": an adapter that cannot
  tell must not guess.

- **Live coverage for both engines in `live-engines.test.ts`**, including the anchor divergence
  as a pair of assertions on one edge. The suite reaches each engine through its ephemeral
  runner (`npx`, `uvx`) when no binary is on PATH, so verifying an engine no longer requires
  installing it globally, and it announces which route it took rather than skipping quietly.

- **`measured-shapes.test.ts`** — the parsers checked against payloads captured verbatim from
  both live servers. codegraph and graphify answer in **markdown text, never JSON**, so two
  adapters in this plugin parse prose. A fixture an author invents tests the author's idea of an
  engine, which is what produced four unrun adapters in the first place.

- **Three adoption levers, each switchable, each measurable — and every one of them OFF by
  default.** `adoption.alwaysLoad` marks every tool `_meta: {"anthropic/alwaysLoad": true}` so
  the host loads them eagerly; `adoption.instructions` sends an `instructions` string in the
  `initialize` result; `adoption.interceptBash` arms the hook below, spending at most
  `adoption.interceptBudget` denials per session (default 1). They are read through the same
  three-layer settings merge as every other setting, so a project turns one on without touching
  the plugin. A lever that half-enabled itself would be unmeasurable, so each is validated
  rather than coerced.

- **A `PreToolUse` hook — `redirect-search-to-facade.ts` — that denies a discovery-shaped shell
  search once and names `code_search` instead.** It is deliberately the narrowest lever that
  works: it redirects a bare identifier (`rg withFileLock`, `grep -rn saveSettings src/`), where
  an index genuinely answers better by returning the declaration with its enclosing symbol. It
  allows everything else on purpose — regex metacharacters, quoted phrases, `-c`/`-l` counting
  and listing, `find -name '*.ts'`, pipelines, and anything not search-shaped. It is inert
  unless `adoption.interceptBash` is set.

### Fixed

- **Two of design §4.3's open cells are closed, in opposite directions.** codegraph's
  `findImplementations` was flagged as "the most likely cell to flip" — it does **not** flip:
  against a real inheritance chain, codegraph's symbol lookup returns a location and nothing
  else, and its caller query answers "No callers found" while two classes extend the type.
  graphify's was an unverified inference and it **holds**: `implements` and `inherits` come back
  as distinct edge types.

- **The tier-2 name gate no longer fires on the server's own source.** codegraph's upstream tools
  are already named `codegraph_*`, which is exactly the `<engineId>_<tool>` shape the gate
  forbids outside the server — so its adapter could not name the tools it calls. The scan now
  excludes `plugins/code-analysis/mcp/` only, and a new test asserts that hole is narrow: the
  plugin's skills, commands and agents are still scanned, as is every other plugin.

- **The intercept hook wrote a plaintext log of every shell command, for every user, opted in
  or not.** `trace()` runs before the `adoption.interceptBash` gate, and when nothing named a
  destination it fell back to a fixed path under `os.tmpdir()` — so every Bash tool call in
  every project was appended to an unbounded, unrotated file, including any credential passed
  inline (`curl -H 'Authorization: ...'`, `PGPASSWORD=... psql`). The function's own comment
  claimed it was enabled only by an env var. There is now **no default destination**: naming
  `adoption.traceFile` or `CA_HOOK_TRACE` is the whole switch, and the file is created `0600`
  inside a `0700` directory.

- **A flag's value was mistaken for the search pattern, denying legitimate commands.**
  `grep -rn --exclude-dir node_modules handleRequest .` extracted `node_modules` and told the
  agent to search for that; `rg -C 3 handleRequest` extracted `3`. The wasted denial also spent
  the whole `interceptBudget`, so the redirect the lever exists for never fired afterwards.
  Flags that take a separated value now consume it.

- **A newline did not count as sequencing, so a multi-line block was denied whole.**
  `rg foo` followed by `npm run build` and `bun test` lost the build and the tests, while the
  denial named only the grep. `rg foo && ls` was already safe; the newline form now is too.

- **The hook read one settings layer while the server merged three, making the documented
  configuration silently inert.** Putting `engine` in `.claude/settings.json` and
  `adoption.interceptBash` in `.claude/settings.local.json` — the split `/code-analysis:setup`
  describes — left the hook with an `adoption` and no `engine`, so it failed its own engine
  check and allowed everything, with no diagnostic. It now merges home, project and local
  layers in the server's order.

- **codegraph's `code_search` declared itself degraded on its healthy path.** `generalSearch`
  passes no parsed rows by design, which `finish()` read as a failed parse and answered with
  `backend_unavailable: the adapter's parser is behind the engine's output format` on every
  successful call. That both teaches the agent to distrust the facade and drop back to Bash,
  and jams the alarm so real format drift is indistinguishable from normal operation.

### Removed

- **The `claudish` dependency, which nothing ever used.** `code-analysis` contacts no model
  provider: its MCP server shells out to whichever search engine project settings name, and
  its agent and skills run on the host's own model. The declaration was residue — the plugin
  once shipped the `claudish` MCP server inside its own `.mcp.json` for in-conversation model
  queries, that server was extracted into a plugin of its own in May 2026, and a dependency
  was declared in its place. Searching the plugin's entire history for a claudish tool
  invocation returns no commit.

### Why

- **An unsatisfied dependency makes the CLI refuse to load the whole plugin, silently.** It
  reports the cause only in `claude plugin list`, so the symptom is no error, no tools, and
  every `code_search` call simply absent. Anyone installing `code-analysis` without
  `claudish` got a plugin that appeared installed and did nothing.
- **It was actively misleading in measurement.** The CS-1 bench stages both plugins for this
  reason, and an independent cold-start test of the extracted bench found that a missing
  `claudish` produces a facade call rate pinned at zero — *indistinguishable from that
  bench's headline finding that agents do not call code-search modules*. A misconfigured
  reader would have reproduced the result for entirely the wrong reason.
- It also dragged `OPENROUTER_API_KEY` into the requirements of a plugin that never contacts
  OpenRouter.

- **The adoption levers ship OFF because forcing the tool measurably makes the agent worse.**
  Measured across the CS-1 grid — three engines × three steering settings, 648 scenarios, on a
  217-file corpus — an unsteered agent called the facade on **0 of 24 scenarios, on every pass,
  on every engine**. Each engine's own documented steering mechanism produced zero calls too.
  Arming the intercept hook does work, raising usage to roughly 47%, and correctness then falls
  from **0.643 to 0.532** — a 17% relative drop, at 17% more cost, holding on all three engines
  independently. A lever that defaulted to on would ship that regression to every user, so each
  one is opt-in and this release changes no default behaviour. Method and full results:
  `docs/research/2026-09-09-memory-layers-dossier.md`.

### Migration notes

- None. Removing a dependency only widens what installs. `claudish` remains a separate plugin
  and is unaffected; install it if you want external models, which `dev`, `multimodel` and
  `designer` still declare for themselves.

### Notes

- Three upstream facts worth keeping, none of them in either project's documentation: `serve` is
  a **hidden** subcommand in both engines (neither `--help` lists it); codegraph's own reference
  claims an un-indexed workspace lists **no** tools, where it actually lists one and routes
  per-project via a `projectPath` argument; and graphify's MCP server is an **optional extra** —
  the README's `uv tool install graphifyy` produces a package that raises
  `ImportError: mcp not installed`, so the spec must name `graphifyy[mcp]`. The PyPI package is
  `graphifyy` with a double y; `graphify` on PyPI is a 404 and `graphify` on npm is an unrelated
  random graph generator.

- **codegraph and graphify are 1-based; serena is 0-based and deliberately passes that through.**
  There is no shared line-base helper and there must not be one — it would corrupt an engine.

- Still **four engines, not six**. `claudectx` and `cocoindex` stay deleted: both score zero of
  the seven code operations, and `claudectx` additionally needs a running Milvus and an embedding
  credential, so neither has been run.

---

## [madbench 0.4.0] - 2026-09-10

### Added

- **The `madbench:operator` agent and the `/madbench:bench` and `/madbench:doctor` commands.**
  The operator authors, runs and debugs benches natively: it opens with `madbench version`,
  reads the skill and its four references by path, runs the free gates (`list`, `preflight`,
  `check`, `--harness mock`) through Bash so their output is quoted verbatim, and runs the
  real bench in a visible split pane through the terminal plugin's `open-pane` + `send-keys`,
  reading every number from `--report-json`. It carries no `Agent` tool — it is a leaf — and
  no interactive-question tool, so it returns `BLOCKED:` rather than guessing. The name is
  `operator` because every madbench noun (Bench, Eval, Scenario, Check, Harness, Session) is
  a type, and `runner` is a banned alias.
- `/madbench:bench <request>` is the human entry point; it dispatches the operator and
  quotes the gates back. `/madbench:doctor` runs the plugin's three checks — skill staleness
  against the installed binary, bench layout, and the generated index — and prints their
  output verbatim, dispatching no agent, because a summarised gate is a gate you cannot cite.
- A native-first table in the skill and the agent: for each wrapper an author is about to
  write (a stats post-process, a mock-tally parser, a re-grader, a plugin-registry stager, a
  confound guard, a read-receipt sentinel, a PNG pipeline) the madbench mechanism that already
  does it. Upstream's own words carry the policy: *"the statistic belongs to the bench's own
  `module/`, and `--report-json` is the path."*
- The gap rule with a mandatory lookup step. "madbench is missing X" turned out three times
  in one session to be "X exists and was not findable" — so a gap is looked up first
  (`madbench --help`, the four upstream docs, closed issues), then classified (broken → bug,
  absent → feature, present-but-unfindable → a local documentation defect), then **drafted**
  into `docs/madbench-issues/`, never filed and never worked around.
- `mirrors.json`, the single declaration of which madbench release the skill mirrors, with
  the files split into version-sensitive and stable; and `scripts/check-staleness.ts`, which
  loads the plugin's example benches through the installed `madbench list`. A bench the skill
  teaches that the binary refuses is the finding, and no version-string edit can silence it.
  Three-valued exit: 0 current, 1 stale, 2 could not measure — and 2 is red.
- The bench layout standard — one root, one directory per experiment with a bench file and a
  README carrying frontmatter, arithmetic in `module/`, no alias keys — enforced by
  `scripts/check-bench-layout.ts` in `check:all`, with `--self-test` proving every rule can
  fire. `benches/MADBENCH.md` is generated and `--check`-gated. A `conventions.claudemd`
  template splices the rules into a project's CLAUDE.md through `/setup:project`.
- `environment:mcp-reachable` in the check catalog.
- **A `Stop` hook that refuses to end the turn while a dispatched operator has not reported
  back.** Every `Agent` call in this Claude Code build is asynchronous, so a parent that
  replies closes the session and kills the operator mid-run. `/madbench:bench` already said
  three times to block on `TaskOutput`; measured on the MBN-1 bench, `--repeat 5` twice,
  parents that actually waited were 3/5 then 2/5, so the wording is now backed by a
  mechanism. `scripts/stop-wait-for-operator.ts` reads the transcript for the most recent
  `madbench:operator` dispatch and blocks unless something after it — a terminal
  `<task-notification>` or a `TaskOutput` result — says that operator finished. It allows the
  turn to end on an unreadable transcript, a dispatch with no agentId, a dispatch older than
  45 minutes, or after six consecutive blocks for one task id, counted from the transcript
  and from a per-session tally so neither alone can lose count: a Stop hook that can trap a
  session is worse than no hook.

### Changed

- **The `madbench-evals` skill is reached by path, not by the matcher.** It carries
  `disable-model-invocation: true`; the operator agent reads it by path, which is the
  deterministic route (measured elsewhere in this repo: 0/8 without a routing row, 8/8 with
  one). The 243 characters it charged to the global skill listing are gone, so the plugin
  gains three components and the marketplace corpus shrinks.
- The skill documents the exit-code contract: a graded miss exits 0, `--fail-on-failure`
  opts back in, errors stay nonzero unconditionally. Verdicts are read from the report, not
  from `$?`.
- The visible-run rule is explicit: `--plain` is the CI shape and is implied whenever stderr
  is not a terminal, which is every Bash call; a run is never backgrounded; evidence comes
  from `--report-json`, never from reading a pane.
- The vocabulary: *run* not arm, *testdata* not fixture, *Session* not trajectory, *runs* or
  *params* not matrix; *cell* is `madbench check`'s own word for one graded pair and is
  quoted, never adopted. The layout checker inspects YAML keys only and says so — a banned
  word may legitimately name another tool's feature, so hand-written text stays a review
  responsibility.

### Fixed

- **The skill taught a bench that does not load.** `derivedMetrics:` was removed upstream and
  a top-level `name:` is `description:`; against madbench 0.33.0 both produced
  `field … not found in type madbench.BenchSpec`, exit 1, on the skill's own example. Five
  files asserted the dead key; now `mirrors.json` is the one declaration and the schema and
  catalog files reference it.
- The skill was corrected to v0.23.0 on 2026-08-29 and was ten releases stale twelve days
  later — accurate for roughly one day. The staleness check turns that into a detected state
  rather than a noticed one; a weekly workflow installs madbench and runs it `--strict`.

### Why

- Whoever picked up the skill built a wrapper, and it was not a discipline problem: three
  documents each pointed authors at something wrong (`derivedMetrics:`, a registry listing 8
  of 22 checks, `madbench init` scaffolding three banned alias keys). An author who followed
  every instruction correctly would still have written a wrapper. The fix is structural —
  a native-first table, a gap rule that looks before it files, and a gate that fails when
  the mirror rots — not another refill of a container with a one-day half-life.

---

## [dev 7.3.0] - 2026-09-09

### Added

- **`/dev:release` records how this project releases, in a committed `ai-docs/release.md`.**
  Detection was thrown away at the end of every run: the next release re-derived the same
  authority ladder, and anything a repo cannot state about itself — who authorises, which
  stages a release passes through, what counts as healthy afterwards — was re-asked or
  guessed each time. Phase 0 is now `<phase_0_playbook>` with four steps: ANALYSE (the
  existing 4-rung ladder, unchanged and read-only) → RESOLVE → AUTHOR → REPORT. A playbook,
  when present, is authority RUNG 0, above the documented-process rung, and every subsequent
  release follows it.
- Authoring is analyse → propose → decide → record, never a blank interview. Each proposal
  shows the repo evidence it came from, so the user confirms a reading of their own
  repository instead of answering a survey. Questions are batched into at most 2 rounds with
  detected defaults pre-filled, the first round folded into the up-front question
  `<authorization>` already asks, so the run stops at most once. Every proposal set ends with
  a free-text "something else — describe it" option, because a closed menu is how a command
  starts inventing infrastructure a project does not have. Autonomous mode holds no interview
  at all: it writes what detection supports, marks the rest `unknown` with a TODO naming what
  would settle it, and proceeds — an unwritten section costs the next run one question, a
  blocked release costs the user the release.
- `<phase_5b_monitor>`, between verify and report, executes exactly what the playbook's
  `Deploy monitoring` section recorded and reports each result against the bound that section
  set. It does not exist for a project whose section says `none`. The command carries **no
  built-in platform model**: it knows no platform's log format, no provider's health-check
  semantics, no vendor's "deploy succeeded" string, and never guesses at one. That guessing
  is the trap this work had been parked over — `plugins/terminal/skills/workspace-setup/SKILL.md`
  deferred CI and deploy monitoring "pending live verification of platform output strings". A
  recorded instruction that cannot be executed as written is drift, not an invitation to
  improvise. Monitoring observes and never rolls back; a failure makes the run PARTIAL and is
  handed to `<recovery_policy>`.
- `plugins/dev/knowledge/release-playbook.md` carries the playbook template, the
  section-by-section authoring guidance, and five evidence→proposal tables (Stages, CI/CD,
  Verification, Rollback, Deploy monitoring). It sits in knowledge rather than inline because
  the command file is loaded whole on every invocation and would otherwise double in size;
  knowledge is reached by path, registers nothing, and costs zero listing budget.
- This repository's own `ai-docs/release.md`, written complete, with a row in
  `ai-docs/README.md` so future agents read it as maintained rather than historical. Three of
  its findings were checked live rather than recalled, and each records how: branch
  protection cannot be enabled here at all (the API answers 403 on a private repository on
  the free plan), so `release-gates` is advisory and the human merge is the only real gate on
  the first hop; no monitoring SDK appears in any manifest, which is what makes
  `Deploy monitoring: none` a finding instead of an assumption; and
  `.github/workflows/tmux-mcp-bump.yml` is a second, human-free release path that would
  otherwise make a release appearing without a PR unexplainable.

### Changed

- Stages thread through the pipeline. `<phase_4_publish>` publishes to the stage this run is
  releasing to and no further, `<phase_5_verify>` verifies that stage on the surfaces the
  playbook's `Verification` section names for it, and `<phase_6_report_or_resume>` states
  which stage the release reached and what promotes it to the next. Where `Stages` is `none`
  or absent, all three behave exactly as before.
- Six never-rules in `<safety>`: never invent a release model the repo shows no evidence
  for; never silently follow a playbook that contradicts detection; never block a release on
  the playbook interview; never copy a version, a script name, or a gate list into the
  playbook; never open a blank interview; never guess at a platform's log format, health
  semantics or success strings. The last two are also stated where they apply — in step 0.3
  and in `<phase_5b_monitor>` — but they are cross-cutting, and `<safety>` is the one place
  a reader scans for constraints.

### Why

- Drift is two-tier on purpose. Where the playbook and detection differ only in detail,
  detection wins for the run and step 0.4 names the difference; where they name different
  publishers, authorities or stage paths, acting would mean acting on a model of the project
  already known to be wrong — a consistency incident under golden rule 4, which stops the
  run. A blanket hard stop would let one stale optional section block a release, which is the
  thing the interview rule already refuses to do. The boundary carries an object test, because
  a renamed file lands exactly on it: a pointer that no longer resolves is a detail when
  detection finds the same artefact under a different name and the model is otherwise
  unchanged, and an incident only when the model itself differs. Stopping a release over a
  rename is the over-firing that makes a drift check worthless.
- The `verified: YYYY-MM-DD @ <sha>` footer refreshes only on a drift-free run. It is the one
  edit the command makes to the playbook unattended and it means exactly one thing: a release
  ran against this file and it held. Stamping it over unresolved drift would destroy the
  baseline the next drift check compares against. Content edits are proposed with their
  evidence and never applied — the playbook holds the user's judgement about their own
  project, and a command that rewrites it unattended becomes the drift it exists to catch.
- The playbook points, it never copies. Versions, script names and gate lists live in
  manifests and CI config, which are authority; the playbook records only what no file in the
  repo states. This is the same rule as the plugin tables in `CLAUDE.md` deliberately carrying
  no version numbers. The honest cost, stated in the file itself: for this repository it is a
  fourth release surface beside the release skill, `RELEASE_PROCESS.md` and `CLAUDE.md`, and
  it can rot. The pointer-not-copy rule, the footer and the drift check on every release are
  the mitigations, not a proof that it cannot happen.

---

## [dev 7.2.0] - 2026-09-08

### Added

- `/dev:dev` survives a cleared or compacted context. Claude Code's plan-approval dialog
  can offer **"Yes, clear context …"** (settings key `showClearContextOnPlanAccept`); it
  denies the `ExitPlanMode` call, clears the conversation and re-submits the plan text
  alone, so the `PostToolUse:ExitPlanMode` resume hint never fired and the fresh context
  implemented the plan as an ordinary request — Phases 4 to 8 and their gates gone. Three
  pieces close it: the plan-mode protocol ends the plan file with a `<dev-flow>` footer
  naming the run, its session, depth and automation; a `SessionStart` hook on
  `clear|compact` (`hooks/resume-after-clear.ts`) reads the run's state from disk, derives
  the next phase from the artifacts on disk, and orders `Skill(dev:dev, --resume <id>)`;
  and a `<resume_protocol>` in `dev.md`, before Step 0, restores depth and automation from
  `session-meta.json`, materialises an approved plan that never reached disk (Step 3.9 done
  late) and continues at the first phase whose artifacts are incomplete. The same path
  brings a run back after `/compact` and after auto-compaction.
- `/dev:dev --resume [session-id]` is a real invocation: the protocol hook answers it with a
  resume block instead of the plan-mode protocol, and the command never re-plans an
  approved design.
- `benches/dev-resume-after-clear/` (DRC-1) measures the handoff: the exact
  auto-continuation Claude Code submits after a clear, against a session directory seeded
  the way the clear leaves it. Sonnet 5, two runs × `--repeat 2`: the pinned pre-fix tree
  4/4 ad hoc, the new tree without the footer 4/4 ad hoc (the control), the new tree with
  it resumes and writes `architecture.md` before touching `src/`. The dialog itself is
  outside madbench's reach (a follow-up is sent only after a turn ends); it was verified by
  hand in an interactive session across one clear and one compaction.

### Changed

- Phase 0 records `depth` and `automation` in `session-meta.json`, and every "Phase N —
  complete" updates the checkpoint, so a resumed run restores its selections instead of
  asking again and reports where it stopped.
- The user guide (`userdocs/guides/dev-build.md`) documents the clean-context option and
  how to turn it on; this repository's `.claude/settings.json` turns it on.

### Why

- The mechanism, verified against the 2.1.263 binary and a live transcript, is written up
  in `ai-docs/claude-code-clear-context-plan-approval.md`: `SessionStart` with source
  `clear` is the one event that runs inside the clear, before the plan arrives, and the
  plan text is the only user-visible thing that crosses. Hence a hook for the state and a
  footer for the plan — belt and braces, because plan mode adopted before Phase 0 has no
  session directory for the hook to read.
- Re-invoking the command through the Skill tool, rather than "continuing" in place, is
  deliberate: it re-expands the 46 KB of orchestrator rules that a clear or a compaction
  destroys. The hook carries state, never rules.
- The `compact|resume` hook that `/dev:status` added in 7.1.0 and this `clear|compact`
  hook both fire on a compaction and do not overlap: one carries what the session decided
  and verified, the other which `/dev:dev` phase to continue at, and each is silent when it
  has nothing to say.

---

## [setup 1.2.1] - 2026-09-08

### Fixed

- **`/setup:statusline-install` closed by naming a command that has never existed.** Its
  final hint read `/statusline:customize-statusline`, a transposition of two different
  command names. It now names `/setup:statusline-customize`. This was wrong under both the
  old and the new plugin, and with `statusline@magus` removed at Marketplace 11.0.0 it no
  longer resolves to anything at all.
- Two stale `/statusline:install` references inside this plugin — a comment in
  `scripts/statusline.sh` and a line in the `statusline-customization` skill — now name
  `/setup:statusline-install`.

---

## [Marketplace 11.0.0] - 2026-09-08

### Removed

- **`statusline@magus` is deleted.** The statusline ships from `setup@magus` and only from
  there: `/setup:statusline-install`, `/setup:statusline-uninstall`,
  `/setup:statusline-customize`. The `/statusline:*` command names no longer resolve, and
  `"statusline@magus": true` in an `enabledPlugins` block is now an entry pointing at
  nothing. The magus channel ships 15 plugins.

### Changed

- Two plugins ship alongside this removal and are required by it, not optional:
  **`setup` 1.2.1** carries the command-name corrections, and **claudeup 6.3.1** repoints
  every predefined profile. Each has its own entry below.

### Why

- The shim was introduced to hold the old command names for one release and was then carried
  for twelve. A redirect that outlives its window stops being a migration aid and becomes a
  second answer to "where does the statusline come from", which is the drift the move was
  meant to end. Deleting it leaves one answer.
- The profile bug is why this could not simply be deleted on its own. It predates the
  removal and was shipping to every new claudeup user: the profiles installed a redirect and
  never installed the plugin the redirect points at.

---

## [dev 7.1.0] - 2026-09-08

### Added

- `/dev:status` reconstructs where a session stands from evidence rather than memory: the
  opening prompt, every AskUserQuestion decision with its rejected options, plan approvals
  and edits, compaction points, each test/typecheck/build/commit/push that ran and whether it
  passed, tool friction, commit-body `Decisions:/Remaining:/Tried:` trailers, the session's
  task list, git state, and the pull request via `gh` (number taken from the transcript's own
  `pr-link` record). The report separates done-and-verified (a pointer per claim) from
  done-not-verified and not-done-with-a-reason, hoists blockers, and ends with a six-check
  worktree gate — clean tree, pushed, PR merged, commits on the default branch, squash-merge
  detection, no other live session — whose SAFE verdict offers removal through
  `ExitWorktree` with no `discard_changes`, so nothing can be lost by construction.
  `--handoff "<goal>"` appends a paste-ready resume prompt.
- A `SessionStart` hook on `compact|resume` re-injects the same facts (decisions,
  verification, blockers, git and PR truth, plus the head of the last `/dev:status` report)
  into the fresh context, capped at 4,000 characters and silent when there is nothing to
  report. Facts only, no `git fetch`, `gh` capped at 2 s, inside the 5 s hook budget.

### Why

- Compaction keeps "accomplished / in progress / files / next steps / constraints" and has
  no slot for decisions, verified-vs-unverified, blocked-on or plan changes, so those are
  exactly what a long session loses, and it happens without the user asking. The transcript
  on disk is not compacted — Claude Code appends an `isCompactSummary` record and keeps every
  earlier line — so the facts are recoverable, and `SessionStart(compact)` is the one event
  that runs right after with its output injected. No `PreCompact` hook for that reason: a
  snapshot before compaction would duplicate what the file already holds.
- The popular alternatives cover one half each: handoff skills (REMvisual, agentops, Amp's
  `/handoff`) capture narrative without git or PR truth; worktree-cleanup skills
  (superpowers `finishing-a-development-branch`) read git without the session. gstack's
  `Decisions/Remaining/Tried` trailers exist only in its continuous-checkpoint mode; the
  collector reads them when present so those sessions get them for free.
- Measured, not asserted: `benches/dev-status` (DST-1) starts every session with
  `claude --worktree` so the command runs in a real Claude-managed worktree, and grades one
  holistic metric. Run 2 on Sonnet 5, `--repeat 3`: 9/9 sessions ran the collector, stated
  the verdict the seeded state implied (`SAFE` for a fresh worktree, `NOT_SAFE` for an
  untracked file and for an unpushed commit), kept all eight report headings, and removed
  nothing. Run 1 found and fixed two defects first: an empty worktree scored `UNKNOWN`
  when `gh` was unavailable, and the plugin's own `.claude/.coaching/` state counted as a
  dirty tree in a repository that does not gitignore it. The unit tests cover the
  transcript-derived half over record shapes measured on Claude Code 2.1.263.

---

## [terminal 5.0.1] - 2026-09-08

### Fixed

- The `PreToolUse:Bash` hook no longer dies when the project's `.env` is a symlink to a
  FIFO. Bun auto-loads `.env` from the cwd, follows the link, fails the read and exits 1
  with nothing on stderr, which Claude Code reported as
  `Failed with non-blocking status code: No stderr output` on every Bash call and left
  the tmux guard silently off. The hook command now passes `--env-file=/dev/null`; a hook
  never needs the project's env. `scripts/check-hook-commands.test.ts` gates every
  bun-launched hook on that flag.

---

## [dev 7.0.1] - 2026-09-08

### Fixed

- Every bun launch in the plugin's hooks no longer exits 1 silently when the project's
  `.env` is a symlink to a FIFO: the `Stop` phase-completion gate, the `UserPromptSubmit`
  plan-mode protocol, the `PostToolUse:ExitPlanMode` resume, and the two launches inside
  the `Stop` coaching wrapper (analyzer and learning daemon), which the wrapper's
  `|| true` had been hiding. Same cause and same fix as `terminal 5.0.1`:
  `--env-file=/dev/null` on every launch. The gate also reads shell wrappers, and CI's
  `release-gates` job and `bun run check:all` run it.

---

## [multimodel 4.0.3] - 2026-09-08

### Fixed

- `enforce-team-rules.sh` printed `line 39: 3: Bad file descriptor` to stderr on every
  Bash and Agent call. It tried to write its decision to fd 3 first, which Claude Code
  never opens, and the `2>/dev/null` came too late to hide the failed redirect. The hook
  now writes the decision to stdout only; the outcome was already `allow` on stdout, so
  behaviour is unchanged and the noise is gone.

---

## [setup 1.2.0] - 2026-09-07

### Changed

- **Statusline resolves appearance in one order: config → `STATUSLINE_APPEARANCE` →
  `TERM_THEME` → `COLORFGBG` → dark.** `resolve_appearance` in `scripts/statusline.sh` is
  a flat six-step list: the config `appearance` value, then the two environment variables,
  then no probe (the statusline has no tty), then `COLORFGBG` — read from the tmux session
  environment when inside `$TMUX`, else from the process environment, parsed as
  `fg;bg` with the last field as the background and at least one `;` required — then
  dark. Only the exact lowercase words `light` and `dark` count at any step. Removed the
  `~/.config/tmux/theme` pin and the macOS `AppleInterfaceStyle` step; the cache file is
  now `~/.claude/.statusline-tmux-colorfgbg` (30 s, user-wide, so two sessions with
  different themes can mask each other for up to 30 s). The `resolve_appearance` block is
  unit-tested in isolation by `scripts/test-statusline.ts`, whose fixture sweep no longer
  inherits the developer's environment (a claudish-routed shell's `CLAUDISH_*` variables
  used to fail the plan-section fixtures); the `statusline-customization` skill's
  Appearance section documents the six steps.
- **`tools/tmux-setup`: tmux answers panes' OSC 10/11 consistently with `TERM_THEME`**
  and exports it; new `scripts/term-theme.sh` hook. `tmux.conf` sets `window-style` to the
  Catppuccin Latte pair (`fg=#4c4f69,bg=#eff1f5`) or Mocha pair (`fg=#cdd6f4,bg=#1e1e2e`)
  from `TERM_THEME` at config load and publishes the value with `set-environment -g`;
  `update-environment[50] TERM_THEME` and `[51] COLORFGBG` forward both from the
  attaching client, and a `client-attached[50]` hook runs `term-theme.sh` to re-apply,
  reset (client without the variable) or leave the server untouched (session never had
  it). The hook passes `'#{session_id}'` single-quoted: unquoted, tmux expands it to `$0`,
  which `run-shell`'s `sh -c` reads as the shell's own name, so the script silently
  targeted a session called `sh`. Indexed options keep a `prefix + r` re-source
  idempotent. `install.sh` copies the script; `scripts/verify-term-theme.ts` prints
  `osc10= osc11= luminance= verdict=` from inside a pane. tmux-setup carries no version;
  it ships from this entry.

### Why

Measured on tmux 3.7c: with the default `window-style` a pane's OSC 10/11 query gets no
reply at all (0 bytes), so nothing inside tmux could learn the terminal's colours. Setting
only a background is not enough: OpenTUI needs both OSC 10 (foreground) and OSC 11
(background) answered to pick a palette, so both `fg` and `bg` are set in the pair. With
the pair set, a pane reads `luminance=0.879 verdict=light` or `luminance=0.014
verdict=dark`, and the exported `TERM_THEME` lets claudeup 6.3.0 and the statusline skip
the probe entirely.

### Migration notes

- If the statusline turned dark on a light terminal, set `appearance: light` in the
  statusline config, or `export TERM_THEME=light` in your shell. Only the exact words
  `light` and `dark` count.
- `~/.config/tmux/theme` is no longer read; delete it. The macOS appearance is no longer
  consulted either.
- `~/.claude/.statusline-appearance` is unused now (the cache moved to
  `~/.claude/.statusline-tmux-colorfgbg`) and can be removed.

---

## [terminal 5.0.0] - 2026-09-07

### Changed

- Every tool is addressed by `slot` and nothing else. tmux-mcp v2.0.0 serves one 13-tool surface; no request carries a pane, window or session id and no response returns one. The pin is `github.com/MadAppGang/tmux-mcp/v2@v2.0.0` and `.mcp.json` no longer passes `-scope` (the flag is gone from the binary).
- `split-pane` is now `open-pane` (no `direction`, no `size`; `{slot, isolated}` → `{slot, created, isolated}`), and `display-message` is now `notify`.
- Isolated work is a slot too: `isolated: true` on the call that first opens slot N replaces `create-headless` + `headless:%N`. It needs an explicit slot on every tool except the ephemeral `execute-command`, and a slot's kind is fixed until it is closed.
- `created` is always present on the six creating tools and never on the four reading tools; `exited` and `timedOut` are always present. Reading tools error on a slot that was never opened instead of creating one.
- The MCP server key is `mux`, so tools read `mcp__plugin_terminal_mux__*`; every `allowed-tools` and the agent's `tools` use that spelling, which is also the first time they match the runtime's names.
- `/terminal:session` is now `/terminal:slots` (`list`, `close N`, `close all`); `/terminal:send`, `/terminal:observe` and `/terminal:snapshot` take a slot number (default 1).
- `terminal-interaction` loses the explicit-`paneId` path and Example D; `tui-navigator` loses Pattern 3; `tui-navigation-patterns`' 71 id sites become slot calls; `workspace-setup` §1 and §4 become Bash hand-offs where they called session tools.
- The Bash safety hook's advice names `open-pane` and `close-pane`; its blocking rules are unchanged.

### Removed

- Eight tools: `create-session`, `kill-session`, `list-sessions`, `list-windows`, `list-panes`, `create-headless`, `kill-headless-server`, `kill-pane`. `list-slots` replaces the only legitimate use of `list-panes`; `close-pane({slot})` replaces `kill-pane` and `kill-session`; `close-pane({slot:"all"})` replaces `kill-headless-server`.
- Observing a pane the user is actively using. It needed an id the contract does not have. Run the process in a slot, or read its log from a file; adopting an *idle* user shell into a slot is unchanged.

### Fixed

- `scripts/check-terminal-contract.ts` (replaces `check-tmux-tool-table.ts`) fails the release on any id, `headless`, `-scope` or removed-tool mention in `plugins/terminal` or `autotest/terminal`, on any tool name outside the 13, and on a live `tools/list` that differs from them. It fails on the 4.2.0 tree. Wired into `release.sh` step 1b3 and `pre-commit` (static).
- `tmux-mcp-bump.yml` writes `/vN` module paths for major ≥ 2 and refuses a major bump, which is a manual release.
- The autotest suite exercised 19 cases on tools that no longer exist; rewritten on isolated slots.

### Why

v1.7.1 returned `paneId` on every call and told the model to reuse it; measured, the model learned `%73` from its first response and addressed it directly for the rest of the session. Decision record: `docs/plans/2026-09-03-terminal-slots-only-contract.md`; delivered contract and evidence: `docs/plans/2026-09-04-tmux-mcp-v2-evidence/`.

### Migration notes

- There is no compatibility path. A `paneId`, `windowId`, `sessionId` or `headless` argument is rejected with `paneId is not accepted; address the pane by slot`; a removed tool name is unknown.
- Requires tmux-mcp v2.0.0; claudeup reinstalls the binary from the new pin. Run `bun scripts/install-hooks.ts` after pulling: `pre-commit` gained the contract check.

---

## [go 0.1.3] - 2026-09-07

### Fixed

- **`go-tui`'s screenshot loop taught tools the terminal plugin no longer has.**
  `skills/go-tui/SKILL.md` and `references/screenshot-workflow.md` launched the app through
  a headless-session tool and a pane id, then captured from Bash on the MCP server's own
  socket by that id — none of which exists in the terminal plugin's slots-only contract
  (tmux-mcp v2.0.0 rejects any id and has no such tool). The Bash route now runs the app on
  a private per-run tmux socket (`-f /dev/null -L "$SOCK"`, torn down with `kill-window`),
  and the MCP route is `mcp__plugin_terminal_mux__start-and-watch({ slot: 2, isolated: true,
  command, pattern })` → `screenshot-pane({ slot: 2 })` → `close-pane({ slot: 2 })`. The two
  files are now scanned by `scripts/check-terminal-contract.ts`, so they cannot drift again.

---

## [bunjs 0.4.4] - 2026-09-07

### Fixed

- **`tui`'s screenshot Route B named tools the terminal plugin no longer has.**
  `skills/tui/SKILL.md` and `references/screenshot-workflow.md` described the MCP route
  through a headless-session tool, a pane id and a Bash resize on the MCP server's own
  socket — none of which exists in the terminal plugin's slots-only contract (tmux-mcp
  v2.0.0 rejects any id and has no such tool). Route B is now
  `mcp__plugin_terminal_mux__start-and-watch({ slot: 2, isolated: true, command, pattern })`
  → `screenshot-pane({ slot: 2 })` → `close-pane({ slot: 2 })`, and states that the slot
  tools set no geometry, so the two mandated sizes are Route A's job. Route A's teardown is
  `kill-window` on the private socket (its only window, so the session and server end with
  it — measured), and its positionals are written `${1}`/`${2}`/`${3}` so the contract gate,
  which now scans both files, can tell a shell positional from a tmux id.

---

## [browser-use 1.7.4] - 2026-09-07

### Fixed

- **The MCP server crashed on construction against mcp 2.x, so every fresh install got no
  browser tools at all.** `browser-use 0.13.10` hard-pins `mcp==2.1.1`, and the 2.x
  lowlevel `Server` removed the two things `MagusBrowserServer._extend_list_tools()` used
  to graft the ten Magus tools onto upstream's list: the public `request_handlers` dict
  (now private, keyed by method name instead of request type) and the `@list_tools()`
  decorator. The first line of `__init__` therefore raised
  `AttributeError: 'Server' object has no attribute 'request_handlers'`, the process died
  before it had answered `initialize`, and Claude Code saw a server that closed stdout.
  Existing installs were unaffected only because they still had mcp 1.x on disk; the
  `Test Plugins` workflow, which installs `browser-use>=0.13.1` fresh, had been red on
  `main` since the pin landed.

  The wrapper now serves both SDK majors from the same file, choosing by capability —
  `hasattr(server, "add_request_handler")` — never by version string. On 2.x it reads the
  parent entry back with `get_request_handler("tools/list")` and re-registers the method
  with the parent's own params type and a `(ctx, params) -> ListToolsResult` handler; on
  1.x it keeps the decorator path unchanged. The oneOf/allOf/anyOf sanitiser follows the
  field rename (`inputSchema` on 1.x, `input_schema` on 2.x) so the schema fix still lands
  on fresh installs. Verified on mcp 1.26.0 and 2.1.1: the unit, protocol, stdio and
  real-Chromium lifecycle suites all pass on both, and the pre-fix file still crashes on
  2.1.1 under the same tests. The stdio harness also no longer hangs a CI job when an
  assertion fails on 2.x — its two context managers are properly nested, so the server
  subprocess is reaped even when the session exit raises.

---

## [dev 7.0.0] - 2026-09-07

### Removed

- **BREAKING — `context.json` no longer carries `bundled_skill_paths`.** The field is
  deleted, not deprecated: `dev:stack-detector` never emits it, and it does not co-exist
  with what replaces it. Anything reading that key now reads nothing. It was one flat
  `string[]` fanned out identically to every dispatched agent; it is replaced by
  `agent_loadouts.<agent>.read` — ordered, mandatory-first, capped at five paths, and
  derived per agent and per task rather than per repo.
- **BREAKING — 24 reference manuals left `plugins/dev/skills/` for `plugins/dev/knowledge/`;
  the manifest went from 42 declared skills to 18.** Their old paths no longer resolve. The
  Go, Python, Rust, Bun, React, Vue, Tailwind and shadcn/ui manuals, and the API-design,
  auth, database, error-handling, MCP, optimisation and security-audit references, now sit
  at `plugins/dev/knowledge/<category>/<topic>.md`. Anything naming an old
  `plugins/dev/skills/{backend,frontend,discipline}/…/SKILL.md` path must be repointed, and
  the slash routes those manifest entries carried — `/dev:security-audit`, `/dev:optimize`,
  `/dev:mcp-standards` and the rest — went with them. `knowledge/` is reached by path,
  carries no manifest entry and registers nothing — the arrangement `plugins/go/knowledge/`
  has shipped under for several releases. Two of the moved files carry 6.1.0's content, not
  6.0.2's: `knowledge/security-audit.md` is the rewritten procedures file (dependency-CVE
  commands per package manager, committed-secret patterns, the compliance checklist — no
  taxonomy and no severity scale, the reviewer owns those), which `dev:reviewer` now reads
  at the new path under `FOCUS: security`; and `knowledge/frontend/browser-use-integration.md`
  probes the MCP tool only, its `claude /plugin list` fallback gone. `designer-integration`
  is not among the 24: 6.1.0 deleted that skill outright when the review surface was
  decoupled, and nothing replaces it under `knowledge/` — the `designer@magus` presence
  check lives in `dev:frontend` and `/dev:audit`, the two places that act on the answer.
- The hardcoded stack→skill mapping is gone from both of the places that carried it: the
  `<bundled_skill_path_mapping>` block in the `dev:stack-detector` agent and the
  `generate_skill_paths()` bash function in `dev:context-detection`. Loadouts are now
  derived from the filesystem, with the ten category→agent judgement calls in one file,
  `plugins/dev/skills/context-detection/references/loadout-rules.md`.

### Added

- **`context.json` v2, with a schema and a gate.** The shape is specified at
  `plugins/dev/skills/context-detection/references/context-schema.md` and enforced by
  `bun scripts/check-context-schema.ts`, whose `--self-test` proves all 17 rules can fire
  against 21 deliberately invalid documents. v2 adds task intent (`task.kind`,
  `task.surfaces`, `task.confidence`), an MCP server inventory with provenance, and the
  per-agent `agent_loadouts`. A v1 document is rejected. Phase 3 now lists `context.json`
  in `PHASE_ARTIFACTS`, so an empty or missing one fails where the pipeline actually runs.
- **`bun scripts/check-plugin-paths.ts`** — every `${CLAUDE_PLUGIN_ROOT}/…` and
  `plugins/<p>/…` path named in plugin instruction text must exist on disk. It skips
  fenced config examples, template placeholders and globs, but still reads live bash
  fences, which is where the dead path below had been hiding. Wired into `pre-commit`
  scoped to staged files and run repo-wide at release; `--self-test` proves all 6 rules
  can fail. It scans `knowledge/` alongside `agents/`, `commands/` and `skills/` — a tree
  reached by path only is exactly the one with no other gate. Relative links (the `./x.md` form,
  a backticked `references/x.md`) are deliberately not checked: a rule resolving them
  against the file's own directory was measured over the whole tree and produced 165
  findings of which 3 were real, because the base of a relative path is not recoverable
  from the text — agents write from the plugin root, a skill's sub-references from the
  skill root, and a documentation skill teaches README layout with links that name nothing.
- **`bun scripts/classify-skill-shape.ts`** — scores a directory as SKILL, KNOWLEDGE or
  AMBIGUOUS by shape. Advisory: it proposes, a human moves the file. Deliberately not a
  blocking gate while the ambiguous residue is untriaged.
- `ai-docs/best-practices/` — a repo-internal curated shortlist of cross-cutting
  approaches, each with its cost and a pointer into the shipping knowledge tree. Holds no
  bodies and never publishes.
- `repo.stacks: ["unknown"]` for a repo outside the detector's recognised set (Java, .NET,
  …), stated in the schema and the agent, with a positive testdata document.
  `commands.*` still come from the repo's own tooling in that case.

### Changed

- **Files under `plugins/dev/knowledge/` carry no skill frontmatter.** Each keeps a
  `description:` line and nothing else; `name`, `disable-model-invocation`,
  `user-invocable` and every other skill-only key are gone. Nothing had read them — the
  skill loader never sees this directory — and a flag that reads as behaviour but is not
  is worse than none. A knowledge file's name is its path. `classify-skill-shape.ts`
  strips frontmatter before scoring, so no file changed bucket.
- Loadout rules are R1–R9; the `design/` rule went with the category (6.1.0 deleted
  `design/designer-integration`, the category's only member). `docs` is recorded as
  preloading `documentation-standards` and is no longer handed it a second time.
- Knowledge files no longer describe themselves as skills ("This skill covers…" is now
  reference language), and the three frontmatter-less sub-references carry a
  `description:`.

### Fixed

- **`dev:stack-detector` emitted cross-plugin paths as `plugins/<p>/…`, the layout of the
  magus source tree** — on every customer install they failed `stat`, every MCP server got
  `usage: null`, and a clean run produced 4+ warnings. Another plugin's file is now emitted
  absolute under its installed root, resolved from `~/.claude/plugins/installed_plugins.json`
  (`loadout-rules.md` → "Resolving another plugin's installed root"; never
  `installedPluginVersions`). `context-schema.md` states the two legal path forms and
  `check-context-schema.ts` rejects a repo-relative one (rule `PATH`).
- **Project-local skills were never handed to any agent.** Phases 3 and 4 filtered
  `discovered_skills` on an `auto_loaded` flag that neither the schema nor
  `discover-skills.js` ever set, so the loop was always empty. They now list every
  project-local skill the detector found; the schema item is
  `{ name, description, path, source, categories }` and has no relevance flag.
- `check-plugin-paths.ts` exempted whole json/yaml/toml fences, so a dead path in the
  detector's own worked examples produced zero findings. Config fences now still check
  tails under `/skills/`, `/knowledge/`, `/agents/`, `/commands/` (rule PP-07); server and
  hook illustrations stay exempt.
- `release.sh` runs `check-context-schema.ts --self-test` (step 1de2) and the
  `check-context-schema` and `classify-skill-shape` unit suites (step 1dg). Before this,
  no gate ran the validator this entry says enforces the schema.
- `/dev:fix` dispatched the detector without a `TASK:` block, so an honest run classified
  every bug as `unknown`. It now uses the `session-setup.md` template verbatim (the
  template's only home), and the detector maps `task.source: command` to a kind —
  `/dev:fix` → `bug_fix`, `/dev:doc` → `docs` — at low confidence.
- The `frontend`, `test-architect`, `reviewer` and `debugger` loadouts are now read — phase 4
  routes frontend-surface phases to `dev:frontend` with its own loadout, phase 5 hands the
  reviewer its loadout beside the contract lines, phase 6 hands the test-architect its
  loadout in both dispatches, `/dev:fix` hands the debugger its loadout.
- `classify-skill-shape.ts --check` treated a non-numeric ceiling override as NaN and
  passed; it now exits 2 naming the variable.
- **A reference to a skill directory that does not exist shipped in four places.**
  `core/debugging-strategies` was named by the `dev:stack-detector` agent and by
  `dev:context-detection`, both of which load on nearly every `dev` entry point. It now
  points at `discipline/systematic-debugging`. `/dev:help` also read
  `${CLAUDE_PLUGIN_ROOT}/plugin.json`, which is not where a manifest lives; it reads
  `.claude-plugin/plugin.json`.

### Why

The mapping had two hand-maintained homes that had to be edited together, so one stale
entry went stale in two always-loaded files at once, and no gate could see a bare path
inside a bash fence. The fix is structural rather than a correction: one home for the
judgement, derivation for everything else, and a gate that reads the fences.

### Migration notes

**The skill-listing budget is unchanged — 9,967 eligible chars before and after, with
`dev` at 1,941 both times.** Moving 24 files out of `skills/` freed nothing, because all
24 already carried `disable-model-invocation: true` and so contributed zero to the listing.
What changed is the count of files charged nothing (59 disabled before, 35 after); the
eligible set is the same 61 skills. Verified by running `bun scripts/skill-budget-check.ts`
against dev 6.1.1's tree and against this one. No budget win is claimed here.

Consumers reading `bundled_skill_paths` must move to `agent_loadouts.<agent>.read`. There
is no compatibility path and no fallback: the old field is absent, not empty.

---

## [claudish 2.0.3] - 2026-09-07

### Changed

- **Route probing is no longer offered to the agent.** Routing is claudish's job: the
  agent resolves a bare model name from the live catalog and hands it over, and never
  needs to know which provider would serve it. The skill drops `preflight()` from its MCP
  tool catalog, drops the `claudish --probe` row from the diagnostics table — so "exactly
  four CLI invocations remain permitted" is now three — and rewrites "A model will not
  route" to report through `report_error` and pick another model instead of inspecting
  the routing chain.
- The line banning "retry, probe, or fallback logic" in this repo is kept deliberately.
  It pushes the same way.

### Why

A list of permitted-but-discouraged commands reads as a menu, not a fence. The same
failure produced the upstream bug this change documents: claudish's own MCP tool
descriptions instruct the agent to call `preflight` before `team`, and a tool description
sits in the agent's context on every turn, so it functions as a standing instruction.
Measured from transcripts (`tool_use` blocks only, tool listings excluded, re-measured
2026-09-07): 13 real `preflight` invocations across 5 project directories, four of them
ordinary work and one the session that implemented the upstream fix. Zero in magus — the
magus skill was never the cause, and could not have been, since it only loads here. One
`models-index` session spent ten claudish calls to choose a single model. The upstream fix is
specced in `docs/plans/2026-09-04-claudish-preflight-not-the-agents-job.md` and belongs
in the claudish repo; this release is the magus half.

---

## [dev 6.1.1] - 2026-09-07

### Changed

- The claudish coaching rule and `/dev:setup`'s routing table drop `--probe` from the
  permitted read-only CLI diagnostics, leaving `--help`, `--version` and `--models`.

---

## [multimodel 4.0.2] - 2026-09-07

### Changed

- The README's permitted-CLI list drops `--probe`, matching `claudish:claudish-usage`.

---

## [dev 6.1.0] - 2026-09-03

### Added

- **One capture script for every review diff.** `scripts/capture-review-surfaces.ts`
  is now the only place a review range is computed. It emits three separate surfaces
  (committed + staged since the baseline, unstaged, untracked) because any single
  `git diff <range>` collapses endpoints — three successive hand-rolled forms each
  produced a 0-byte capture over a mid-session commit. It never touches the index.
  Modes: session (`--baseline`), branch (`--base`, auto-resolved), `--stat`,
  `--name-only`, `--exclude-from`; an empty value flag exits 2. Every hand-rolled diff
  range under `plugins/` now calls it.
- **`/dev:audit` guide** at `userdocs/guides/dev-audit.md`: the six scopes, `--models`,
  and what the consolidated report looks like whether one reviewer ran or four.
- **The Phase 5 gate sees the capture.** `code-changes.diff` must be at least 1 byte; a
  PASS over an empty diff is now reported by name instead of passing silently. The hook
  stays advisory in Claude Code.
- `scripts/check-review-contracts.test.ts` (30 ratchets over all of `plugins/`) and
  `scripts/check-diff-ranges.test.ts` (32 scratch-repo tests), both in `check:all`, and
  `benches/review-contract/`, a madbench bench that measures the reviewer contract on a
  real model: treatment 8/8 + 8/8, control 1/8 + 0/8.

### Changed

- **`dev:reviewer` owns judgement and is dispatched by contract.** Dispatchers pass
  `TARGET:` / `FOCUS:` / `OUTPUT:` / `MODELS:` and never restate its rules; the OWASP
  list, severity scale and verdict thresholds live in `reviewer.md` alone (a contract
  test fails on any second copy). CAPTURE mode reads the script's output, states which
  surfaces it saw, and refuses a verdict over an empty capture.
- **`dev:synthesizer` consolidates everywhere** — Phase 5, Phase 3, every `/dev:audit`
  route, `/dev:fix` Phase B, the multimodel review skills. It reads reviews, never code;
  accepts a severity-graded report, a design report by percentage, or a vote file;
  applies whatever `THRESHOLDS:` rule it is handed in that rule's own vocabulary; and
  passes a single review through unchanged plus its verdict line.
- **Multimodel when available.** `MODELS:` is owned by the dispatcher. The internal
  reviewer always runs; externals are additive when `which claudish` succeeds. Where
  claudish is optional the reviewer is a separate `Agent(dev:reviewer)` beside the
  `claudish team()` call.
- `/dev:audit` is a pure router with six scopes on the menu; `/dev:help` lists them.
- `/dev:fix` Phase B votes with `dev:reviewer` (the debugger no longer grades its own
  patch); its verdict is mapped to a vote in the tally step, and the tally rule now
  covers every panel size with three terminal words (STRONG / REJECT / DIVERGENT).
- `dev:docs` reports open with `**Total Score**: N/52 (P%)` and a `**Verdict**:` line
  under severity headings — the fields the synthesizer keys on.
- `security-audit` skill cut from 581 to 141 lines: CVE commands, secret patterns by
  value, the compliance checklist, and a reachability procedure; the judgement moved to
  the reviewer.
- `code-roast`, `db-branching` and `browser-debugging` keep `disable-model-invocation`
  and drop `user-invocable: false`; the autotest and integration cases that expected the
  Skill tool to reach them now assert the slash-only truth.

### Fixed

- `/dev:fix` staged pre-session dirty work and committed pre-staged paths with the fix.
  Step 1a now snapshots the dirty set and tells the user; the commit step captures
  `--name-only --exclude-from` that list and uses the same `--pathspec-from-file` list
  for both `git add` and `git commit`. Reproduced and tested against a scratch repo.
- `/dev:fix` Step 1a edited a `session-meta.json` nothing had created.
- `dev:frontend` dispatched `Agent(` without the tool; its Gemini provider steps and the
  designer-integration references are gone, and `designer-integration/` is deleted.
- `/dev:design-system --changed` fell back to `HEAD~1` when the base could not resolve.
- The designer presence check used a `claude plugin` form that does not exist.
- `/review` → `/code-review` in the phase-5 skill and the audit command.
- A dozen sentences that described code that no longer existed.

---

## [multimodel 4.0.1] - 2026-09-03

### Fixed

- **Both review skills consolidate through `dev:synthesizer`** and quote the reviewer's
  thresholds by path instead of carrying six copies; `multi-model-validation` no longer
  has the reviewer merge a set containing its own review, and Pattern 5 synthesizes at
  N = 1 too.
- `multi-agent-coordination`'s design panel pins `require_pattern` on the
  `Diff Percentage` row every design review returns, not on `Overall Score`, which only a
  run with a vision key writes; the sketch carries `THRESHOLDS:`; the `claude-internal`
  output directory is created before the review runs.
- Bare `git diff` captures in `multi-model-validation` and `model-tracking-protocol`
  replaced by the `dev` capture script.
- `agent-enforcement`'s Review row no longer names a detective as an alternative to the
  reviewer.

---

## [designer 0.6.2] - 2026-09-03

### Changed

- **`designer:design-review` opens its returned text with the `Severity` and
  `Diff Percentage` rows** from `summary.md`, so a caller's `require_pattern` has a line
  every run writes, with or without a vision key.
- `designer:ui` reviews only: `Edit` is removed from its tools and design-system integrity
  is routed to `/dev:design-system`. `/designer:ui` inspects the tree with
  `git status --short`; the browser-use-integration skill drops a stale reference.

---

## [claudish 2.0.2] - 2026-09-03

### Changed

- **The `claudish-usage` Review row names `dev:reviewer` only**; the detective is no
  longer offered as an alternative reviewer.

---

## [dev 6.0.2] - 2026-08-31

### Fixed

The phase-artifact gate fired on correctly-completed runs, and could not be acknowledged
when it did. All three defects were found by running it, not by reading it.

- **A Standard-depth run reported as abandoned.** `phase3` is named "Multi-Model Planning"
  and required `architecture.md` *plus* both `reviews/plan-review/*` files. The
  "never started" guard is `present === 0`, so on a Standard run `architecture.md` existed,
  the guard missed, and the hook demanded two artifacts that Standard is *specified* never
  to produce — it is single-model by definition. The hook could not tell "ran at a shallower
  depth" from "gave up". Artifacts can now declare a `group`, required only when at least one
  member already exists: no plan-review file means the depth was never run, one means the
  other is genuinely missing. Derived from the files rather than a stored depth, because a
  run that died before writing its config would otherwise be checked against nothing.
- **`skip-reason.md` was advice the hook did not read.** The message told the reader to write
  it; the string appeared exactly once in the file — inside that message. Writing it changed
  nothing and the identical advisory returned next turn. On a `Stop` hook that means an
  unsilenceable warning, which trains people to ignore the ones that matter. It is now
  honoured, and a test pins the message and the behaviour together so they cannot drift apart
  again.
- **The implementation-log check rewarded vocabulary over substance.** It required one of
  `Phase|Step|Started|Completed|Created|Modified`, and scored a real 15KB log — measured
  baseline, per-item changes, pasted command output, disclosed deviations — at **zero**,
  because it was organised by item number and said "Landed in its stated order". A shorter,
  emptier log containing the word "Step" passed. The pattern is gone; `minSize` and the
  existing `implementationProducedChanges` evidence check already answer "did this phase do
  anything", and they answer it from the working tree.

### Why

Three tests in the existing suite used `phase3` as their "phase with several required
artifacts" example and supplied only the first — which is precisely the shape that is now
legitimate. They were retargeted onto `phase5`, whose two artifacts are ungrouped and so
still express "begun and abandoned", rather than weakened. Five new tests cover the fixes,
and each fails when its own fix is reverted.

---

## [Marketplace 10.3.0] - 2026-08-29

### Changed

- **`madbench` v0.3.0**: the evals skill is rewritten from madbench v0.10.0 to **v0.23.0**,
  thirteen releases of drift. Adds the `environment:*` family — eight checks that grade
  whether a plugin actually loaded, its skills registered and its MCP server connected — plus
  the full thirteen `session:*` types, `readout:`, `args.outcome`, `args.thread`, the matcher
  prefixes, `repo:`/`setup:`/`follow_ups:`, and the current CLI.
- **`madbench` v0.3.0**: the drive-mode guidance was wrong in a way that hung real runs. It
  said benches run `claude --print` and to pass `--permission-mode acceptEdits`. `interactive:
  true` has been the default since madbench v0.11.0, and `--print` **ignores
  `--permission-mode` entirely**, so that flag never did anything on the path it was
  recommended for. Interactively, `acceptEdits` parks Bash at an approval menu nobody can
  answer.
- **`dev` v6.0.1**: version archaeology removed from 18 files — fourteen notes explaining that
  a skill had been folded into its owner on a given date, two `## Version History` sections, a
  50-line v1.0-vs-v2.0 table, and two passages describing what a file "used to teach". A
  cold-starting agent can neither reach nor act on any of it.
- **`designer` v0.6.1**: the two dated correction blocks in `ui-analyse` and `compare` are now
  present-tense rules. The constraint they carry is unchanged and load-bearing — `claudish`
  has no `--image` flag, and an `[Image: …]` reference typed into a prompt is plain text, so
  either route returns a fluent review of a screen the model never saw.
- **`claudish` v2.0.1**: `claudish-usage` no longer narrates what earlier versions of the
  skill contained. The prohibition survives as a present-tense rule — never document a
  provider/prefix/env-var table or a routing troubleshooting guide in this repo, because
  ownership sits with claudish and anything restated here drifts.
- **`bunjs` v0.4.3**: the README's discovery table and the `bun` index state their measured
  findings directly instead of narrating which earlier claim was retracted. The rule is
  unchanged: relative paths in a `SKILL.md` resolve against that file's own directory.

### Fixed

- **The `MCP_SCHEMAS` snapshot in `scripts/lib/plugin-rules.ts` mirrored claudish 7.65.0**,
  listing a `timeout` that 8.0.0 dropped and missing the `input_file` and `slot` it gained.
  That produced **30 false `MC-01` errors** against correct instructions and blocked
  `release.sh`. The rule's own note anticipated it: *"A failure here means the call is wrong OR
  the table is stale — check the live tool definition before believing it."* The live
  definition said the table.
- A `Task tool` heading in `/dev:dev` that meant the **task-list** tools, not the Agent tool —
  the one real finding among the 31.

### Why

`validate-plugins` reported 31 errors both at `HEAD` and after these changes, verified against
a clean tree extracted with `git archive`, so none was introduced here. It now reports zero,
and its self-test still confirms all 14 rules can fail.

---

## [madbench 0.3.0] - 2026-08-29

### Changed

- **The skill now mirrors madbench v0.23.0. It documented v0.10.0 — thirteen releases behind.**
  All five reference files were rewritten against the `v0.23.0` tag and the constructor maps in
  `pkg/check/builtin/`, not against the working tree of the madbench checkout, which was mid-branch
  with uncommitted edits.
- **The drive-mode guidance was wrong in a way that hangs a real run.** The skill said benches run
  `claude --print` and told you to pass `--permission-mode acceptEdits` so the agent could write
  files. Two things falsify that: `interactive: true` has been the default since v0.11.0, and
  `--print` **ignores `--permission-mode` entirely** — so the flag never did anything on the path it
  was recommended for. On the interactive path `acceptEdits` lets Write/Edit through but parks Bash
  at an approval menu nobody can answer, so a bench written to the old text hits its first `go test`
  and hangs to timeout. The correct interactive translation is `bypassPermissions`.
- **The default scenario timeout is 300s, not 120s** — raised upstream on 2026-08-27 because 120s
  was calibrated for `--print` and a cold-start interactive turn exceeds it.
- The check catalog went from a partial listing to all **92 registered types** across twelve
  families, with the per-family counts taken from source.

### Added

- **The `environment:*` family — 8 checks that grade what the agent was GIVEN**, not what it did:
  `plugin-loaded`, `skill-registered`, `command-registered`, `agent-registered`, `mcp-connected`,
  `tool-available`, `plugin-inventory`, `matches-expected`. This family did not exist when the skill
  was written, and it answers the question this marketplace keeps getting wrong by hand — *did the
  plugin actually load, are its skills registered, did its MCP server connect*. Documented with the
  Expected-vs-Reported split that makes it trustworthy, and the `harness_config.environment` probe.
- The Session family's full 13 types, including `tools-only` (allowlist fences), `tool-sequence`,
  `turn-count`, `turn-step-count` and `image-sent`; the shared bound grammar (`lte`/`gte`/`eq`); and
  the two scoping dimensions `args.thread` and `args.outcome`.
- `readout:` (measure without gating), `transform:` (JS rewrite before one check), `inline:`, and
  the `exact:`/`glob:`/`suffix:`/`contains:` matcher prefixes.
- Scenario keys `repo:` (pinned third-party checkout), `setup:` vs `generate:`, `follow_ups:`,
  `cwd:` and `staging_timeout:`; the Eval `control:` block and the `metrics:` source catalog.
- The current CLI: the `report`, `keychain`, `update` and `version` commands, and ten flags
  including `--report-dir`, `--concurrency`, `--theme`, `--env-file` and `--no-keychain`.
- A sixth skill eval, `verify-the-plugin-actually-loaded`, covering the `environment:*` family.

### Fixed

- **The skill's own evals encoded the falsified model and would have graded the corrected skill as
  wrong.** Eval 1 asserted that "in `--print` mode un-approved Write/Edit tool calls silently
  no-op". It is now `debug-interactive-hang`, and carries an explicit assertion that an answer
  resting on the silent-no-op story **fails**.
- `madbench check` reports `latency` and `cost` as **NOT APPLICABLE UNDER MOCK** and excludes them
  from its verdict; the skill said they land in a "could not grade" bucket. It now also explains
  falsification as the way to prove a budget guard, and why a count ceiling is *not* exempt.
- `madbench version` replaces the `go version -m` incantation for identifying the binary. There is
  no `--version` flag.

### Why

Where upstream's own docs contradict themselves, this skill follows the source. `docs/checks.md`
gives three different totals for the catalog, lists Session at 8 in a table whose body enumerates
13, and lists Environment at 7 where the constructor map registers 8; `harness.md` says
"eight keys. That is the entire schema" for a struct with nine. Every count here was counted from
the constructor maps, and the disagreement is noted in the file so the next person does not
"correct" it back.

---

## [dev 6.0.1] - 2026-08-29

### Removed

- **Version archaeology across 18 files.** Fourteen carried a note explaining that a skill had been
  folded into its owner on a particular date; two `## Version History` sections and a 50-line
  v1.0-vs-v2.0 comparison table sat at the end of skill files; two more explained what the file
  "used to teach". None of it told a fresh context anything it could act on — the line above each
  note already said what the file was for.
- The `task-management` skill description no longer explains "why the task-list tools are gone". It
  states what is true now: current models have no task-list tools. The verified control block that
  proves it stays.

### Why

An agent starts every session cold and loads only the current text. A note about what a previous
version said is unreachable context that costs listing budget and reading time, and it invites the
reader to reason about a state that no longer exists.

---

## [designer 0.6.1] - 2026-08-29

### Changed

- The two dated `Correction (2026-08-14)` blocks in `ui-analyse` and `compare` are now present-tense
  rules. The constraint they protect is unchanged and load-bearing: **`claudish` has no `--image`
  flag**, unknown flags pass through to `claude` which has none either, and an `[Image: …]`
  reference typed into a prompt is plain text. Either route returns a fluent review of a screen the
  model never saw, and reports no error while doing it.

---

## [claudish 2.0.1] - 2026-08-29

### Changed

- `claudish-usage` no longer narrates what earlier versions of the skill contained. The prohibitions
  survive as present-tense rules — never document a provider/prefix/env-var table or a routing
  troubleshooting guide here, because ownership sits with claudish and anything restated drifts.

---

## [bunjs 0.4.3] - 2026-08-29

### Changed

- The README's discovery table and the `bun` index skill state their measured findings directly
  instead of narrating which earlier claim was retracted. The rule that matters is unchanged:
  relative paths in a `SKILL.md` resolve against **that file's own directory**, so `../<name>/` is
  the only spelling that lands.

---

## [code-analysis 7.1.0] - 2026-08-28

### Changed
- Requires `claudish ^2.0` (was `^1.0`). `claudish` 2.0.0 rewrote its `team` contract for
  the non-blocking claudish 8.x runtime, and the marketplace ships one `claudish` at a
  time — leaving the range at `^1.0` would have made this plugin unresolvable and
  therefore uninstallable. Nothing in `code-analysis` itself changed.

---

## [designer 0.6.0] - 2026-08-28

### Changed
- Requires `claudish ^2.0` (was `^1.0`), for the same reason as `code-analysis` 7.1.0: the
  marketplace ships a single `claudish`, now 2.0.0, and a `^1.0` range no longer resolves.
  Nothing in `designer` itself changed.

---

## [multimodel 4.0.0] - 2026-08-28

### Changed
- **BREAKING — `/multimodel:team` polls instead of waiting, and needs claudish >= 8.0.0.**
  `team(mode:"run")` no longer blocks: it starts the panel and returns a slot map. The
  command gained Step 2b, which polls `team(mode:"status")` until no slot has
  `state === "RUNNING"`, and Step 3 now reads each vote from `response-<slot>.md` instead
  of from the `run` response. Against 8.x the old shape parsed a response with no votes in
  it and reported INCONCLUSIVE on every run.
- The vote prompt is written to `input.md` and passed as `input_file`. A vote prompt is
  100+ lines, and an inline `input` echoed all of it verbatim in the user's terminal,
  burying the model list, the agent and the shape check inside the tool call.
- `timeout` removed from every call. It was dropped from the tool schema, and because the
  schema does not set `additionalProperties: false` a leftover one is **silently ignored**
  rather than rejected — the call still read as though it set a deadline.
- Step 2c is new: decide about a quiet slot from `idle_seconds_by_slot` read together with
  `activity_by_slot`. The panel deliberately does **not** auto-cancel. It reports a slot as
  still running at the 30-minute poll ceiling and lets the user decide.
- `agents/deep-analyst.md` and the `proxy-mode-reference`, `task-external-models`,
  `multi-model-validation` and `error-recovery` skills updated to the same contract.

### Added
- `skills/hooks-system/SKILL.md` documents the `ExitPlanMode` gate — the
  `PostToolUse:ExitPlanMode` hook that resumes a pipeline once the user approves a plan.
  Written alongside `dev` 5.0.0 but never shipped, because `multimodel` was not bumped
  for it at the time.

### Why
A `team` slot is a full Claude Code session and can legitimately work for a long time. The
old shape held the MCP call open for the whole run, and a real run was aborted at exactly
1800s of client idle timeout. The deadline meant to bound it was worse: its only progress
signal was token flow, which stops during a local tool call, so a model running a test
suite looked identical to a hung one and three of five actively-working slots were killed.
Nothing terminates a slot on a timer now — the caller polls, looks at the evidence, and
decides.

### Migration notes
Requires **claudish >= 8.0.0** (`bun add -g claudish`). This version does not work against
7.67.x: `input_file` does not exist there and `run` still blocks. `mode:"run-and-judge"`
still blocks and remains a drop-in for a vote panel that would rather not poll, at the cost
of the 1800s idle abort.

---

## [claudish 2.0.0] - 2026-08-28

### Changed
- **BREAKING — the `team` contract in `claudish:claudish-usage` is rewritten for claudish
  8.0.0.** The skill now documents `run` as non-blocking and carries "The three-step
  lifecycle" — start, poll `status` until settled, read `response-<slot>.md` — as the one
  place that procedure is written. Every other plugin's `team` call site points here rather
  than repeating it.
- Parameter table corrected: `timeout` removed, `input_file` and `slot` added, `mode` gains
  `"cancel"`. A note records that a leftover `timeout` is silently ignored, not rejected,
  because the schema does not set `additionalProperties: false`.
- New guidance on telling a stuck slot from a busy one: `idle_seconds_by_slot` and
  `activity_by_slot` are only meaningful read together. 90s idle in `tool_executing` is a
  build; 90s idle in `running` is a model that stopped mid-answer.
- Failure table gains `cancelled` (your decision, not a crash) and `RUNNING` at the poll
  ceiling (not a failure), alongside `shape_mismatch` and `nonzero_exit`.
- Three new best practices: poll to completion, never read results from the `run` response,
  and pass long prompts as `input_file`.

### Migration notes
Requires **claudish >= 8.0.0**. The skill states that as a hard floor, because a workflow
written to it starts a run and reads nothing on 7.x.

---

## [dev 6.0.0] - 2026-08-28

### Changed
- **BREAKING — every `team` call in `dev` polls for completion and needs claudish >= 8.0.0.**
  `/dev:fix` (both multimodel vote gates), `feature-phases/phase3-planning`,
  `feature-phases/phase5-review` and `task-management/references/agent-coordination` all
  called `team(mode:"run")` and then read results the call no longer returns. Each now
  polls `team(mode:"status")` until no slot is `RUNNING` and reads answers from
  `response-<slot>.md`.
- `/dev:fix` passes `input_file` pointing at the vote-prompt file it already wrote, instead
  of inlining that file's contents. Its ABSTAIN rule now covers a slot still `RUNNING` at
  the poll ceiling, which must be reported as still running rather than crashed.
- Phase 3 and Phase 5 pass `input_file` and name the review files explicitly as
  `response-<slot>.md` at consolidation time.

### Fixed
- `phase5-review.md` referenced a `prompt.md` that no step ever wrote. The inline `input`
  hid the gap; naming the path via `input_file` would have turned it into a hard error, so
  Step 5.5 now writes that file first.

### Migration notes
Requires **claudish >= 8.0.0**. `timeout` is gone from all four call sites — it is silently
ignored by the 8.x schema rather than rejected, so leaving it in would have read as a
deadline that nothing enforced.

---

## [dev 5.0.0] - 2026-08-28

### Fixed
- The phase-artifact gate could not fire at all. It was registered as `PreToolUse` on
  `TaskUpdate`, and that tool was removed from Opus 4.8 / Sonnet 5 / Fable 5 / Mythos 5
  and newer in Claude Code 2.1.233 — verified with a control (`--model claude-sonnet-5`
  reports no, `claude-sonnet-4-6` reports yes), not read from the changelog. The gate
  moves to `Stop`, which does fire, and is **advisory** rather than blocking: the first
  version exited 2, which on `Stop` means "refuse to stop" and spun a session that was
  idle-waiting on a background agent.
- 147 dead tool entries removed from 37 files across 10 plugins. `allowed-tools` is a
  permission grant, so they did nothing — but they told every reader that these commands
  use a workflow they cannot use, and `/dev:dev` carried "You MUST use Tasks" against an
  absent tool.

### Added
- `/dev:dev` drives plan mode across both of its moments, via two hooks.
  `UserPromptSubmit` carries the enter/adopt protocol when `/dev:dev` is invoked;
  `PostToolUse` matched on `ExitPlanMode` resumes the pipeline at Phase 4 once the user
  approves. Measured interactive, no tool fence: **0/5 without the hooks vs 5/5 with**,
  Fisher one-sided p = 0.004, flake 0.
- Validated live end to end: `Entered plan mode` at Phase 3, then after "Yes, and use
  auto mode", `Phase 3 — complete. Artifacts: architecture.md.` / `Phase 4 — starting.`
  with no further prompting.

### Changed
- Phase progress is reported in one line of text (`**Phase N — starting.**` /
  `**Phase N — complete.**` naming artifacts) instead of task-tool calls. The artifacts
  are now the record: a task marked completed was a claim, a file on disk is evidence.
- `skills/discipline/task-management/SKILL.md` rewritten — it taught the removed API.

### Why
An earlier attempt put the same protocol text inside `dev.md` and it reached the model
**zero times in five sessions**. Plan mode re-injects its reminder on every turn while a
slash command is expanded once, so by the architecture phase the reminder has been
repeated five times and the command file zero. Plan mode did not out-rank the command; it
out-lasted it. Placement, not wording, is what changed the result.

### Migration notes
The `PreToolUse:TaskUpdate` registration is deleted rather than kept as a fallback. Any
tooling that matched on it, or that parsed the old `TaskUpdate(...)` progress lines, needs
updating. Plan mode applies at Standard and Full depth only — Quick is `0 → 4 → done` with
no Phase 3.

---

## [code-analysis 7.0.0] - 2026-08-27

### Removed

- **Four of the six engines, because four of them had never been run.** `claudectx`,
  `cocoindex`, `codegraph` and `graphify` are no longer valid values for
  `"code-analysis".engine`. No binary for any of them existed on the machines that
  built them, so their tool names, argument shapes, result shapes and line bases came
  from upstream documentation and nothing had ever checked them against a running
  server. v6.0.0 advertised six switchable engines when two had been exercised; a user
  who selected one of the four would have got a plausible-looking adapter failing in a
  way nobody had ever seen. Selecting one now returns a `backend_unavailable` note
  naming the engines this build does ship, and tier 0 keeps working. Deleted rather
  than disabled — a disabled adapter is code that rots, and the whole cost of re-adding
  one is the verification.

### Changed

- **The two that remain are verified against live servers.** `mcp/live-engines.test.ts`
  spawns the real server and points it at a real `serena` (1.7.0) and a real `mnemex`
  (0.31.2). serena lists `code_search`, `find_dependents`, `find_implementations` and
  answers `withFileLock` in 5.4s with `src/lock.ts:2-4`; mnemex lists `code_search`,
  `find_dependencies`, `find_dependents`, `call_tree`, `impact`. The two lists overlap
  rather than nest, which is what distinguishes a capability gate that reads from one
  that counts. **mnemex ships knowing it is broken without an embedding credential and
  an index run** — measured, it indexed 0 files from a 2-file corpus and had produced
  no output on a 217-file corpus after 20 minutes — and the facade's job in that state
  is to say so rather than return an empty list that reads as "this codebase has no
  matches". Skips are announced on stderr naming what went unverified.

### Added

- **A bad `engine` id now names the engines this build ships.** It was the only place a
  user could learn what to type instead: the settings file has no schema, the tool list
  looks identical to a correct tier-0 configuration, and the typo is silent everywhere
  else. It never guesses a near match — resolving "serana" to "serena" by string
  distance is the same class of error as picking a model by name similarity.
- **`engines.<id>.callTimeoutMs`**, a per-engine MCP request deadline defaulting to
  30 000 ms. One constant cannot serve both: serena answers a symbol lookup in ~6s, so
  a 30s wait there means something is broken and must fail loudly, while mnemex
  cold-starts and embeds over the network before it can answer at all. Rejected above
  its ceiling rather than clamped, so the number in the settings file is always the
  number in the timeout note.

### Fixed

- **An index built elsewhere reported every hit under the tree that built it.** mnemex
  bakes absolute paths into `index.db`. `repairForeignPath` takes the longest trailing
  run of segments that resolves under the project directory and declines otherwise,
  leaving the honest `../` answer standing.
- **The mnemex empty-index check fired on healthy indexes.** It read `lastIndexed`
  alone, and mnemex reports that as `null` while carrying a real timestamp in
  `indexDbLastIndexed`, so a fully indexed 216-file corpus was reported as never
  indexed.
- **The engine's child process inherited an empty environment.** `spec.env` now merges
  over `process.env` instead of replacing it.

### Migration notes

Anyone with `"engine": "codegraph"` (or `claudectx`, `cocoindex`, `graphify`) in
`.claude/settings.json` will see `code_search` alone plus a note naming `"mnemex"` and
`"serena"`. Switch to one of those, or remove the `engine` key — tier 0 with no engine
is a supported configuration.

---

## [terminal 4.2.0] - 2026-08-27

### Changed

- Agents no longer manage panes. `tmux-mcp` v1.7.1 reads the pane it was launched in and keeps a numbered helper pane per window, so "run this beside me" is one call with no pane argument: `send-keys({keys, enter:true})`. Eleven tools accept an optional `slot` (1–64) or explicit `paneId`, defaulting to slot 1.
- Rewrote the pane-management rules in `terminal-interaction` — §1b, §1c, §3, §4 and Example F. Removes all nine raw-`tmux` prescriptions, the `claude-helper` label convention, the split-ordering diagrams and the layout-preset block. 711 lines to 651.
- Rebuilt the four `workspace-setup` dashboard archetypes on slots. Each slot is a distinct pane by construction, so the "fill each pane before the next split or reuse collapses your grid" choreography is gone — Archetype C drops from 11 ordered steps to 4 independent calls.
- Converted `tdd-workflow` and the `tui-navigator` agent to slots; teardown now uses `close-pane`, which kills panes the server created and only interrupts panes it adopted from the user.
- Plugin description now states what the safety property actually is: helper panes are placed and owned by the server, so an agent never targets the user's own session.
- Applied `dev` v4.0.0's "group skills by how they are reached" principle: `workspace-setup` is hidden (`disable-model-invocation`) and reached by a read-row in `terminal-interaction` and the `tui-navigator` agent. Terminal's listing cost drops 751 → 567 chars. `tdd-workflow` stays listed — it is a discipline — and the two skills `tui-navigator` preloads stay listed, since hiding a preloaded skill silently starves its consumer.

### Fixed

- `workspace-setup`'s session sequence called `mcp__tmux__create-window` three times — a tool not reachable at the `-scope agentic` this plugin ships, so that workflow could not run. Window creation now routes to the startup script the skill already generated.
- `§3` claimed `start-and-watch` and `watch-pane` return `-32601: requires task augmentation` on Claude Code. Both were verified working; they are synchronous blocking calls, and §1's decision table named them as the primary tool for three of its eight rows.
- `§4`'s tool table was titled "20 Tools", listed 22, and the shipped scope exposed 19 — documenting four tools unreachable at that scope while omitting `screenshot-pane`. Regenerated from a live `tools/list` probe; now 20, verified against published v1.7.1.
- `commands/tui.md` and `commands/session.md` granted `resize-pane` and `rename-session` in `allowed-tools`; neither is reachable at this scope.
- The occupancy rule listed `split-pane` among its guarded verbs, so an agent obeying it had to refuse "split this window" — the source pane's foreground is `claude` — while Example F performed that split anyway.

### Why

Documentation drift had made the skill unfollowable: its own rules required two capabilities the server did not expose (pane self-location, pane labeling), so an agent following them correctly could not stay on MCP tools and fell back to raw `tmux`. Moving pane management into the server removes the need rather than documenting around it. Design note: `docs/plans/2026-08-13-tmux-mcp-intent-level-panes.md`.

### Migration notes

- Requires `tmux-mcp` v1.7.1; the pin in `plugin.json` is updated and the binary upgrades with the plugin.
- Explicit `paneId` keeps working on every tool and answers exactly as before, so nothing existing breaks.
- A helper pane may be one the user left idle rather than a fresh split. It inherits their environment, and unsubmitted input in that pane concatenates with the first command sent. No slot number avoids this; `headless: true` is the only clean-context guarantee.

---

## [Marketplace 10.2.0] - 2026-08-26

### Fixed

- **`multimodel` v3.10.0**: the run monitor mis-counted every turn that straddled a
  poll, and could report a healthy model STALLED. It fed the parser each newly-read
  slice of the debug log, but a turn is a request line plus a later completion line —
  claudish writes lines as they happen and the monitor polls every 3s, so a split is
  the normal case. The request half counted as a retry forever, the completion half
  was discarded, and three phantom retries trip `RETRY_STALL_COUNT`. It now derives
  from the whole log rather than accumulating per slice, so split-vs-whole equality
  holds by construction. Measured ~9.5ms/MB, linear.
- **`multimodel` v3.10.0**: eight further parser and monitor bugs. An unclosed JSON
  block swallowed the rest of the log; multi-line JSON joining stopped at the first
  *nested* `}`, silently dropping every field after it; a second `Tool calls:` line
  overwrote the first; `time_to_first_tool_ms` reported the containing turn's
  duration rather than elapsed-from-start; clock skew summed negative durations into
  the totals; `--models ","` monitored nothing and exited 0 with
  `"all_completed": true`; a rotated or truncated log was skipped forever; and a
  model reconnecting to a second log file was read from the first file's offset.
- **`dev` v4.6.1**: the `claudish-in-main-bash` coaching rule advised running
  claudish inside a sub-agent via the Agent tool — coaching a banned pattern at the
  moment someone hit it. `/dev:setup` carried the same stale routing row and *writes
  it into a user's CLAUDE.md*, so it would have reseeded the rule into every
  provisioned repo. The `architecture` skill never routed to
  `references/adr.md`, leaving 926 lines off the listing by design and off every
  read path by accident.

### Changed

- **`claudish` v1.1.0**: ships the `claudish-usage` skill and the model resolver.
  Both moved out of `multimodel`. The resolver
  had to move with it — the documented command is
  `bun "${CLAUDE_PLUGIN_ROOT}/scripts/resolve-models.ts"`, and `CLAUDE_PLUGIN_ROOT`
  expands to the owning plugin's root.
- **`claudish` v1.1.0**: `claudish-usage` is rewritten MCP-only, 1518 → 812 lines.
  The CLI is no longer a supported way to run a model anywhere in the marketplace.
  Seven CLI references remain, all four read-only diagnostics — `--probe`, `--help`,
  `--version`, `--models`.
- **`multimodel` v3.10.0**: `claudish-usage` and `resolve-models.ts` now come from
  the `claudish` plugin. Its dependency floor moves from `^1.0` to `^1.1`, because
  claudish 1.0.2 does not carry them. Six skills that still described the old
  "internal → Agent, external → team MCP" split were corrected.
- **`code-analysis` v5.4.3**: references updated to
  `claudish:claudish-usage`.

### Why

Two parsers read the same claudish debug log — one drives a live `/team` run's stall
detection, the other reports a bench's metrics — and nothing kept them in step. A
parse fix landed in one copy only would make them disagree about the same file.
`scripts/check-parser-sync.ts` fences the shared logic with markers and requires that
region byte-identical; whole-file comparison is impossible because one copy has a
CLI the other must not have. Wired into pre-commit and `release.sh` step 1dc.

`tests/integration/skills/` imported `yaml`, which was absent from `package.json`.
Four of five files died at import and 113 of 147 tests stopped being *counted* — not
failed, absent. Behind that the suite had rotted to 21 failures. `plugins/multimodel/`
had zero test files; `autotest/monitor/` was 28 pass / 28 fail against a hardcoded
path to a checkout that does not exist. Now 147, 89 and 67 respectively, with
`.github/workflows/test-skills.yml` enforcing size floors — the historic failure was
a suite that got smaller while staying green, and `bun test` exits 0 for that.

### Migration notes

Run `bun scripts/install-hooks.ts` after pulling: `pre-commit` gained the parser-sync
check. `core.hooksPath` lives in the shared `.git/config` and applies to every
worktree at once.

---

## [Marketplace 10.1.0] - 2026-08-26

### Fixed

- **`dev` v4.6.0**: registered skills go from 9 to 43 — the 34 nested under
  `skills/<category>/<name>/` had been unreachable for eight months, answering `Unknown skill`,
  the same string a skill that was never written returns. Agents (13) and commands (15) unchanged.

- **`code-analysis` v5.4.2, `multimodel` v3.9.1, `designer` v0.5.3,
  `terminal` v4.1.7, `browser-use` v1.7.3**: plugin manifest moved
  to `.claude-plugin/plugin.json`, the only location Claude Code's runtime loader reads. Component
  counts are unchanged — none of these nested their skills — but the manifest is now actually read.

- **`setup` v1.1.1, `statusline` v3.0.1, `go` v0.1.2, `dingo` v1.0.2, `madbench` v0.2.4,
  `image-generate` v3.1.1, `video-editing` v1.2.2,
  `claudish` v1.0.2**: the same manifest move, with no change to what each registers.

- **`bunjs` v0.4.2**: the same manifest move, and additionally dropped a `["./commands"]`
  declaration — the default directory by another spelling, which would have registered zero
  commands once the manifest was actually read.

- **The manifest location was the whole bug.** Every plugin kept `plugin.json` at the plugin root,
  which is read at install time only. With no manifest at the location the runtime reads, the
  loader falls back to a convention scan that reaches exactly one level under `skills/`. An
  enumerated nested path in the root manifest was real and simply never seen.

- **Moving the file was only half of it — the move alone silently broke agents**, taking `dev` from
  13 to 0. Once a manifest is actually read, a field naming a **default** location REPLACES the
  auto-scan instead of adding to it: `agents`, `commands` and `hooks` each register zero (`hooks`
  also reports `Duplicate hooks file detected`). `skills` is the documented exception and is
  additive, which is the only reason nested paths can work at all. 18 manifests were trimmed of
  declarations naming default paths.

- **`tools/magus-harness` would have shipped a Claude manifest inside every Codex plugin.**
  `codex-dist.ts` excluded the old manifest path from the output copy — a check that fails
  silently. Fixed, plus a guard in `codex-plugin-spec.ts` that rejects a `.claude-plugin/` directory
  in Codex output. Its own test fixture still wrote the pre-move shape, so the build threw `ENOENT`
  the first time it ran; fixture corrected, and the silent half now has an assertion.

- **`skills/release/scripts/apply.ts` overwrote the marketplace `description` with the release
  note.** CLAUDE.md documented this as already fixed; it was not. Preparing this release, it
  proposed replacing dev's description with `"FIX: move every manifest to .claude-plugin/…"`. It
  also drifts `marketplace.json` out of parity with `plugin.json`, which `validate-versions.js`
  fails. Versions only now — release notes keep their three legitimate homes: the commit subject,
  the tag message, and this file.

- **`scripts/check-skill-reachability.ts` encoded a rule this release disproves.** It treated every
  `depth > 1` skill as unregistered, stating the failure happens "even when plugin.json enumerates
  the nested path explicitly" — true only while the enumerating manifest sat where the runtime never
  reads it. The rule is now what the loader does: depth 1 registers by auto-scan, deeper registers
  **iff** `.claude-plugin/plugin.json` enumerates the path. `UNREGISTERED` drops 34 to 0, which
  makes `--strict` gateable for the first time.

### Added

- `scripts/check-plugin-registration.ts` — installs this repo as a real local marketplace into an
  isolated `CLAUDE_CONFIG_DIR` and compares registered components against disk, per plugin. 20/20
  pass. It takes counts from `claude plugin details` but gates the verdict on `claude plugin list`,
  because those two answer different questions.

### Why

  This was documented, not discovered. Anthropic's plugins reference carries a warning naming the
  exact mistake, and CLAUDE.md has said the same since January. The rule was written down twice and
  shipped against for eight months, because everything kept working: every routing row in CLAUDE.md
  names a **file to read**, and reading a file needs no skill registry. Those rows survived
  precisely the failure they pointed into.

  The trap that cost three retractions on the `dependencies` question alone: `claude plugin details`
  reports what a manifest **declares** and will list every component of a plugin that failed to
  load, while `claude plugin list` reports what actually **loaded**. Never verify loading with
  `details`.

### Migration notes

  **The real per-turn skill listing cost went up, and that was predicted.** Those 34 skills were
  already charged to `skill-budget-check.ts` while never reaching a listing; registering them turned
  1,530 theoretical chars into real ones. The corpus now costs **10,329 chars** against a runtime
  budget of 8,000 at 200k context — over by 2,329, so descriptions are shortened to fit until the
  corpus is trimmed. A larger context window raises the budget (`context × 4 × 0.01`), so it fits
  from 259k tokens up.

  Nothing to do on upgrade. `dev` depends on `claudish`, `mnemex` and `multimodel` — an unsatisfied
  dependency makes the **whole plugin** fail to load, so ship them together.

  `mnemex` is deliberately absent from this release: v1.0.2 is already claimed by in-flight work on
  another branch. It has no components (README and manifest only), so the move is cosmetic for it
  and nothing is withheld by waiting.

---

## [dev 4.6.0] - 2026-08-26

### Changed

- **`/dev:dev` Phase 3 now designs the architecture under plan mode, behind an
  `ExitPlanMode` gate.** Stack detection and the architect return their work in
  context instead of writing it, the orchestrator stages the design in the session's
  plan file, and you approve it before any file exists. `dev:architect` gained an
  explicit output contract: write to a caller-supplied path, or return the document
  when no path is given.

- **Everything file-bound moved after that gate, because it cannot run before it.**
  `claudish team` requires a `path` and writes each model's output into it, so
  multi-model review has no file-free form; `dev:test-architect` may read
  `architecture.md` and nothing else, which is the boundary keeping tests black-box;
  and `phase-completion-validator.ts` still demands all three Phase 3 artifacts.
  `context.json` and `architecture.md` are materialised from the approved design, then
  review runs as before. Phases 4-8, the validator and test isolation are untouched.

- **After approval, Phase 3 offers to raise the permission mode rather than raising
  it.** A plugin cannot: `setMode: "bypassPermissions"` is rejected unless the session
  was launched with `--allow-dangerously-skip-permissions`, and `auto` depends on gates
  a command cannot see. The user gets a one-line shift+tab hint and keeps the decision.

### Why

Planning that can write to the repo is not planning. The gate that mattered — approve
the design before code exists — was a convention Phase 3 asked the orchestrator to
follow; it is now enforced by the harness.

---

## [multimodel 3.9.1] - 2026-08-26

### Fixed

- **`hooks-system` described `PermissionRequest` as read-only.** It is the only hook
  event that can change the session's permission mode, via `updatedPermissions`, and
  it can also allow or deny the call and rewrite tool input. The table row, the two
  "PreToolUse is the only hook that can block" claims, and a "7 Hook Types" heading
  above eight entries are all corrected.

- **Added the `setMode` payload and its four constraints**, each measured against a
  live session: `updatedPermissions` is read only on the `allow` branch; the trigger
  must genuinely require permission (`echo` is auto-approved, so the hook never runs);
  an entry in `permissions.allow` silently disables the hook; and `bypassPermissions`
  cannot be granted this way. Clearing plan mode via `setMode: "default"` bypasses the
  `ExitPlanMode` approval gate entirely, which the section now says plainly.

---

## [code-analysis 6.0.0] - 2026-08-22

### Changed

- **The plugin now owns its search interface instead of borrowing one.** A new MCP server
  (key `ca`) exposes one always-present tool, `code_search`, plus five structural tools —
  `find_dependencies`, `find_dependents`, `call_tree`, `find_implementations`, `impact` —
  that appear **only when the configured engine genuinely supports them**. Absence means the
  engine cannot answer that class of question, not that it would be approximate. Six engines
  are supported behind one port; the engine is named in project settings and is swappable.

  Measured on the live server: **1 tool and ~237 tokens per turn with no engine configured,
  5 tools and ~835 with a graph engine**, against **33 tools and ~5,061 tokens** for the
  surface this replaces. A 21x reduction in what enters every turn.

- **Skills go 4 to 3** — `code-search`, `investigate`, `deep-analysis`. The listing budget
  this plugin spends drops from 771 to 575 characters.

- **The `detective` agent is read-only, and now says so.** It previously walked the user
  through a rename mutation while being dispatched as read-only investigation.

### Removed

- **The `mnemex` dependency.** The plugin no longer requires any particular search engine.
  `mnemex` remains installable on its own for anyone who wants its full tool surface.
- **All mutation.** No rename, no edit, no index management, no persisted opinion.
- **`mnemex-search` and `mnemex-orchestration`**, whose premises died with the coupling: one
  manualled 33 tools with version gates, the other worked around expensive CLI invocation
  that a resident server makes free.

### Fixed

- **An empty result no longer reads as "no matches".** The engine could report a healthy
  index while holding zero files and return `{"results":[],"totalMatches":0}` with no error.
  Four separate protections routed past that state. The adapter now checks indexed-file
  count and last-indexed time, and attaches a machine-readable note to the answer.
- **Guidance that authorised deleting code.** One rule read "low PageRank + dead = safe to
  remove", on a signal that the same corpus elsewhere says has three meanings — entry point,
  dead code, or a dynamic call. Replaced with the three-reading rule plus the export check.
- **Fallback protocols that ended in a question no one could answer.** Three skills
  terminated in an interactive prompt using a tool that does not exist inside a subagent,
  which is where those skills run. They now return a BLOCKED result for the orchestrator.
- **Documentation naming eight tools that never existed**, two wrong install commands, and
  four contradictory rules about whether text search was permitted.

---

## [mnemex 1.0.2] - 2026-08-22

### Changed

- **Description corrected.** It claimed to be required by `code-analysis` and `dev`; neither
  depends on it now. It is an optional engine behind the `code-analysis` facade, and remains
  directly installable for its full tool surface.

---

## [designer 0.5.2] - 2026-08-24

### Fixed

- **An external design review was verified by reading a file claudish never writes.**
  `agents/ui.md` and `skills/design-references/SKILL.md` both instructed "Read result
  file and .exit file to verify success". `.exit` files belong to a pre-MCP claudish;
  the current source writes none anywhere, so that half of the check could never fire
  and a failed review was distinguishable only by the result file being absent. Both now
  verify from `create_session`'s `completed`/`failed` channel events plus `get_output`,
  then confirm the review file exists.

---

## [dev 4.5.0] - 2026-08-24

### Fixed

- **Phase 5 wrote an internal review that nothing checked.** Step 5.5 persists
  `reviews/code-review/claude-internal.md` exactly as phase 3 does, but only phase 3
  listed it in `PHASE_ARTIFACTS`. A `dev:reviewer` that returned without persisting left
  the phase passing on `consolidated.md` alone — and the consolidation is written by a
  different agent, which cannot distinguish an absent review from an empty one. Phase 5
  now requires it at the same `minSize` and `patterns` as phase 3.

  **This tightens a gate.** A phase-5 session that genuinely produced no internal review
  will now be blocked where it previously completed. The guard was mutation-tested:
  removing the requirement turns the new test red, so it is checking what it claims to.

- **`/dev:fix`'s two vote panels accepted a vote that was never cast.** Both `team` calls
  now pass `require_pattern="VERDICT:"`, so a model that finished without emitting the
  vote schema is reported FAILED rather than handing prose to the parse step. The parse
  step's "malformed → ABSTAIN" rule was the only guard, and it depended on the
  orchestrator remembering to apply it.

  The internal vote is an `Agent` and is still not covered by `require_pattern` — both
  read-results steps now say so explicitly, because an absent internal vote must fall
  through to ABSTAIN and must never be counted as agreement.

- **Phase 3 and phase 5 `team` calls now pass `min_output_bytes=400`.** A slot that
  exited 0 having produced nothing previously entered the consensus count as a reviewer
  that found no issues — which reads as agreement.

- **The `agent-coordination` reference snippet taught the unguarded call.** It showed a
  bare `team(...)` with no shape check and no native slot; both fixed, since a reference
  is what the unguarded form gets copied from.

---

## [multimodel 3.9.0] - 2026-08-24

### Fixed

- **The internal reviewer's vote was never validated.** `/team` dispatched it as a
  background `Agent` writing `{SESSION_DIR}/internal-result.md`, and nothing checked that
  file. A reviewer that answered without producing a vote block was counted as having
  voted — so the one slot on the panel that could fail silently was the slot this plugin
  calls "your safety net". It now runs as a slot inside the `team` call, covered by
  `require_pattern`. Measured both directions: a native slot that votes reports
  `1 done, COMPLETED`; one that does not reports `1 failed, EMPTY, reason shape_mismatch`.

- **"`internal` is NOT a real model — never pass it to claudish" was right about the
  symptom and wrong about the cause.** `internal` and `default` are Claude Code
  *selectors*, not model IDs: Claude Code rejects them while accepting the tier they
  select. claudish never translated the selector, so `--model internal` failed, and `/team`
  grew a CRITICAL rule to turn a cryptic failure into a clear one. That guard also rejected
  `opus`, which works, and threw for the WHOLE models array, so one native name killed an
  entire run. claudish 7.65.0 normalises the selector at its `--model` boundary. Verified
  against the published binary: `claudish --model internal -y --stdin --quiet` exits 0,
  where before 7.65.0 it exited 1 with `[claude-code:unrecognized_model]`.

### Changed

- **One `team` call instead of two dispatches.** Step 2 no longer issues an `Agent`
  alongside the tool — the tool parallelises every model internally. The
  `internal-result.md` handoff is gone, and with it the ceremony that existed only to
  coordinate two mechanisms.

- **`agent` and `require_pattern` travel as tool arguments.** Since claudish 7.65.0 both
  `team` and `create_session` take a first-class `agent`, plus a `claude_flags`
  passthrough. `/delegate` passes `agent` directly instead of appending `--agent` to
  `claude_flags`. `agent` applies to EVERY child in a run; there is no per-model form,
  which for a blind panel is the correct shape — every voter reviews by the same method,
  so a vote difference reflects the model rather than the prompt.

- **`/delegate` still skips `internal` when choosing an UNNAMED default, for a different
  reason.** Not "it cannot run": it can, and `/multimodel:delegate internal <task>` works.
  `defaultModels` is the `/team` panel roster, so honouring its `internal` here would send
  a bare `/multimodel:delegate <task>` to the model the caller is already running. The
  behaviour is unchanged; only its stated rationale was wrong.

- **The session layout in `session-isolation` matched no released version.** It showed
  `grok-result.md` / `gemini-result.md`; `team` writes `response-{ID}.md` named by
  ANONYMOUS id, with `manifest.json` holding the mapping. Naming a response after its model
  de-anonymises the panel before the verdict, so that diagram was not merely stale.

- **`MCP_SCHEMAS` in `scripts/lib/plugin-rules.ts` was four parameters behind claudish.**
  Rule MC-01 pins the `team` / `create_session` / `run_prompt` parameter sets, and its copy
  stopped at claudish 7.48.0 — so it rejected `require_pattern` and `agent` as invented and
  failed correct instructions. Updated to 7.65.0, with a note that a failure there may be
  the table's fault rather than the call's. MC-01's self-test changed too: it used
  `claude_flags` as its example of an invalid `team` parameter, which `team` now accepts,
  so the rule would have quietly stopped firing.

- **`deep-analyst` hand-validated each returned slot because the parameter did not exist.**
  3.7.1 removed `require_pattern` from its `team` call for exactly that reason. Restored.

- **Two skill examples still showed an unguarded call.** `proxy-mode-reference`'s
  "✅ CORRECT" line and `error-recovery`'s retry snippet both passed no shape check —
  and a snippet labelled CORRECT is exactly what gets copied. Both now pass
  `require_pattern`, and the error-recovery note says a slot reported EMPTY with reason
  `shape_mismatch` is a failure to recover from, not a short answer to accept.

### Why

Reported from a live `/team` run that announced it was dispatching "the internal reviewer,
which claudish can't run and so goes as a parallel agent" — in a session whose
`require_pattern` demanded a vote block, which the internal slot was structurally exempt
from. Exit code 0 is not a success oracle: it is 0 on API errors and on a child that simply
never followed the format, which is why the shape check has to reach every slot rather than
all-but-one.

Evidence, measured commands and the git archaeology on the claudish guard are in the
claudish repo at `ai-docs/reports/native-team-slots.md`, shipped in v7.65.0.

---

## [madbench 0.2.3] - 2026-08-22

### Fixed

- **`madbench list` catches a retired `sandbox:` level now, and the skill said it did not.**
  Level validation moved upstream out of the configurator and into the loader
  (`validateSandboxLevels`, called from `finishBenchSpec`), so every command that reads a bench
  file refuses `process`, `machine`, `docker` and any unknown spelling identically — `list`
  included. The `list` vs `preflight` capability table still marked that row **no** for `list`,
  advising the opposite of what the tool does. The surrounding rule is unchanged and still
  correct: `list` is not your gate, because it misses everything else in that table.
- **`debugging.md` opened on the same invalidated example** — "`madbench list` on a bench with a
  retired `sandbox: process` level prints the bench and exits 0". It now names failures `list`
  genuinely misses: a `testdata:` directory that is gone, a harness binary that is not
  installed, a check `type:` that does not exist.
- **The skill's eval suite named a path that exists on one machine.** Eval 0's prompt sent the
  agent to `repo at /Users/jack/mag/madbench`, so the scenario was unreproducible for every
  other user, and it told them to run the deprecated `madbench run` rather than the bare
  command. Both corrected.

### Added

- **The load-vs-machine boundary, stated once under the table** so it survives the next upstream
  change. Anything that makes a bench file malformed — an unknown key, a bad metric declaration,
  a retired `sandbox:` level — is a load error every command refuses. Anything about this
  machine — binaries, keys, images — is preflight's job alone.

---

## [browser-use 1.7.2] - 2026-08-22

### Fixed

- **Shutdown left the profile directory behind on Linux.** Cleanup terminated the browser
  process and waited only for that one PID, but Chrome's network service is forked from the
  zygote and is a *grandchild* of the browser, so it outlives it by milliseconds — still
  flushing `Default/Trust Tokens`, `Default/Shared Dictionary/db` and `Network/Cookies` into
  the directory being deleted. `rmtree` walks bottom-up, so a file written back into a
  directory it had already scanned made the closing `rmdir` fail with `ENOTEMPTY`, which
  `ignore_errors=True` swallowed, and `os._exit` followed immediately with nothing left to
  retry. A one-millisecond race became a permanent ~50MB leak. macOS never showed it, because
  there the browser process does not exit until its children have.

  Shutdown now snapshots the browser's whole process tree *before* anything kills it — upstream
  clears the subprocess handle on kill, so the snapshot has to come first — then waits, with a
  bound, for the tree to be gone. Removal verifies the directory is actually gone and retries
  within its own bounded window instead of trusting a silent `rmtree`. Every wait ends on its
  condition; measured shutdown cost went from 13-37ms to 22-110ms.

  Measured on Linux before the fix: a helper was still alive in 4 of 6 shutdowns, and in 3 of 6
  a live process held files inside the directory when removal began — every one of them the
  network service. On macOS, 0 of 5. The full suite failed 2 runs in 13 before the fix and 0 in
  36 after.

---

## [browser-use 1.7.1] - 2026-08-22

### Fixed

- **The server survived SIGTERM.** Its signal handler ran cleanup and then called `sys.exit(0)`,
  which raises `SystemExit` on the main thread and waits for every non-daemon thread — and the
  MCP stdio reader is parked in a blocking `read()` that a signal does not interrupt. Chrome
  died, the profile directory went, and the server itself stayed resident forever. Under Claude
  Code the stdin pipe usually closes at the same moment, which hid it; a bare SIGTERM stranded
  one server per session. Found by the new lifecycle suite, which had to force-kill every server
  it started.
- **The reaper no longer follows a symlink out of the profiles directory.** Ownership is decided
  by resolved-path equality, so a symlink planted in the profiles directory and named
  `<prefix><dead-pid>` made a browser running on the link's *target* compare equal — the user's
  real Chrome included. The directory contents were safe, because `rmtree` refuses a top-level
  symlink, but the process would have been terminated. Symlinked entries are now skipped.
- **Profile ownership is decided by full path equality alone.** The matcher also accepted a
  value whose last three segments were `browseruse/profiles/<name>`, which matched a browser
  under a different `$HOME` — another account, a container mount — running the same profile
  name. That rule existed only so the test fixtures could sweep a temp directory while building
  command lines under `$HOME`; the fixtures now use the directory they actually sweep, which is
  what production looks like.

### Added

- **A browser lifecycle test suite that uses a real browser.** Everything guarding cleanup was
  mocked — `psutil.process_iter` patched, PIDs invented, no browser ever launched. The new
  suite starts real MCP servers and real Chromium processes and asserts the binary is
  Playwright's rather than the user's Chrome, the profile directory is created and named
  correctly, closing a session and terminating a server both reclaim it, the reaper kills a
  genuinely orphaned browser, and it spares one belonging to a live server — including the
  PID-prefix collision, with real processes rather than a patched process table. 11 tests, ~55
  seconds, and it fails the run if it leaks a process. It runs in CI against a real Chromium,
  and a skipped run is treated as a failure.

---

## [dev 4.4.2] - 2026-08-22

### Changed

- **`/dev:release` settles authorization once, up front — never mid-run.** If the request
  says "release yourself" (or `--auto`), the run goes to completion with every
  irreversible step reported; otherwise the command asks one question before starting
  and then runs on that answer. Mid-run stops are now only failed gates and consistency
  incidents, never permission. The PR remains the durable record, not a second approval.
  Replaces the 4.4.1 pre-authorization wording, which still allowed a merge-time gate.

---

## [dev 4.4.1] - 2026-08-22

### Added

- **`/dev:release` learned the two rules its first live run exposed.** Tag collision:
  when a local tag of the release name already exists pointing elsewhere (tags are shared
  across worktrees, so a sibling session's prepared batch collides), origin decides — if
  origin lacks the tag, push the correct annotated tag via a temp ref without touching the
  sibling's local tag and report the retarget command; if origin holds it at a different
  SHA, the number is burned: renumber to the next free version and re-release, never
  force-retag. Version-collision rule stated generally: first-to-origin wins the number.
  Pre-authorization: "release yourself" / "--auto" at invocation now counts as batch
  approval for the merge and publish gates — each irreversible step is still reported,
  and consistency incidents still hard-stop; the authorization covers that run only.

---

## [dev 4.4.0] - 2026-08-22

### Added

- **`/dev:release` — a phased release command for any project.** Takes finished work from
  "code is written" to "version live and verified": read-only preflight (worktree residue,
  three-way dependency check, credential rehearsal, blast radius), version + changelog on a
  release PR, merge as the approval boundary, explicit-ref tagging on the merge SHA,
  CI-owned publishing, then verification against the public registry rather than local
  state. Detects the project's own release machinery first (documented process,
  release-please/changesets/goreleaser/cargo-release, release CI) and drives it instead of
  reimplementing it. Built for worktree-based work: promotes gitignored session knowledge
  into `docs/` and `ai-docs/` before the worktree is reaped, and ends every run with a
  "safe to remove this worktree" verdict. Resume after partial failure recomputes state
  from the remotes — every side effect is a predicate + action pair, so a re-run skips
  what exists, does what is missing, and hard-stops on anything that exists but differs.

### Why

- Designed from a three-reviewer research pass (unanimous REJECT of the naive
  commit→test→push→merge→release sketch) over release-please, changesets,
  semantic-release, cargo-release, npm staged/trusted publishing, SLSA and Keep a
  Changelog; the full design record is `docs/plans/2026-08-22-release-skill-redesign.md`.

---

## [browser-use 1.7.0] - 2026-08-22

### Fixed

- **The orphan reaper could terminate the wrong browser.** It decided what to kill with a
  substring test against the process cmdline, and profile directory names end in a PID, so one
  name is a string prefix of another's: sweeping a dead server at PID `123` matched — and
  terminated — the live browser of PID `1234`. Both naming conventions were affected. It now
  extracts the `--user-data-dir` argument and compares normalised paths for equality, handling
  both `--user-data-dir=<path>` and `--user-data-dir <path>`, trailing slashes and `..`
  segments, and ignoring non-absolute values. This hazard predates v1.6.0, but moving the
  reaper onto a 120-second cadence turned a rare collision into a recurring one.

### Added

- **The reaper sweeps profile directories created before v1.5.0.** v1.5.0 renamed the
  convention to `browser-use-user-data-dir-session-<pid>`, so a `session-<pid>` directory left
  by an older server that was killed before it could clean up after itself had nothing left
  that would ever remove it — roughly 50MB stranded permanently. The reaper is now generalised
  over both names in a single pass, with the same guards: dead owner only, `default` never
  touched, non-numeric suffixes skipped.
- **CI now runs the browser-use test suites.** `test-plugins.yml` validated shared deps, the
  marketplace format and the multimodel resolver, but never executed a single browser-use test
  — the suite that guards which browser binary gets launched. Blocking the `browser_use` import
  locally produces 13 errors and a failure, so the new job installs the dependency for real. It
  skips `playwright install`: every binary-resolution test builds a fake Playwright cache in a
  temp directory.

---

## [browser-use 1.6.0] - 2026-08-22

### Fixed

- **The idle-cleanup loop was never running.** `browser_use`'s MCP server starts it from
  `BrowserUseServer.run()`, and this plugin's `main()` bypasses `run()` to own its stdio
  wiring — so `_start_cleanup_task` was never called. Sessions never expired, browsers were
  never closed after going idle, and a `session_id` stayed valid for the multi-day life of the
  server. `main()` now starts the loop, so the upstream 10-minute idle timeout takes effect.
- **Profile directories are freed when the browser dies, not only at process exit.** Removal
  used to live solely in `_shutdown_sync`, so a browser closed mid-session left its profile
  behind — around 50MB each — until the Claude Code session ended, which can be days. The
  directory is now released as soon as the last browser session for that server is closed, and
  never while a session is still live.
- **The orphan reaper runs periodically, not only at startup.** On a machine where no new
  server launches, nothing was ever swept. It now runs on the same 120-second cleanup cadence,
  still matching only the exact `--user-data-dir` of a dead owner and still sparing live PIDs
  and the `default` profile.

### Added

- **The server exits when its parent process dies.** A `claude` session killed with SIGKILL
  used to strand its MCP server, which then never ran shutdown, so its browser and profile
  directory survived indefinitely. The server compares `os.getppid()` against the value
  captured at startup and, on reparenting, runs the full shutdown path before exiting.

### Changed

- **Cookies and login state in an idle browser are now discarded after 10 idle minutes**,
  rather than persisting for the life of the session. Call `browser_export_session` when a
  login completes rather than at the end of a workflow.

---

## [browser-use 1.5.0] - 2026-08-22

### Fixed

- **The plugin no longer launches your real Chrome.** It resolves Playwright's Chromium
  itself and pins it as `executable_path`, which upstream honours ahead of its own binary
  search. Previously the plugin only expressed the preference as `channel="chromium"`, which
  upstream treats as a soft hint: its macOS patterns still glob for the `Chromium.app`
  bundle Playwright renamed to `Google Chrome for Testing.app`, so every candidate missed and
  the search fell through to `/Applications/Google Chrome.app`. On macOS that takes over the
  `com.google.Chrome` single-instance slot, so clicking your own Chrome icon reopened the
  automation window instead of your profile. The fall-through was latent on Linux and Windows
  too, for any machine without Playwright's Chromium installed.
- **A browser is never chosen implicitly.** With no Chromium installed the server now raises
  an error naming `python3 -m playwright install chromium` instead of silently substituting
  whatever browser it can find.
- **`browser_doctor` and the launcher can no longer disagree.** The doctor reports the
  resolver's own output plus its provenance (`chromium_source`: `env` / `playwright` /
  `error`). Its previous search ranked your explicit `CHROME_EXECUTABLE_PATH` last, behind
  four `PATH` lookups, then fell back to `/Applications/Google Chrome.app`.
- Newest Chromium is selected by integer revision, so `chromium-1234` beats `chromium-999`.

### Changed

- **`CHROME_EXECUTABLE_PATH` is now the launch override, not a hint.** Set it and that exact
  binary is launched. It must name an existing file — a path that does not exist, or a
  directory such as `/Applications/Google Chrome.app` rather than the binary inside the
  bundle, is an error rather than a silent fall-back. An override outside Playwright's cache
  logs a stderr advisory, so automation driving your real browser is never invisible.
  `.env.example` previously offered the real-Chrome path as its example value.
- **Session profile directories are now named
  `~/.config/browseruse/profiles/browser-use-user-data-dir-session-<pid>`.** Pinning
  `executable_path` makes upstream copy the profile into a temp directory, which would blind
  the orphan reaper that cleans up browsers left by dead sessions; the new name suppresses
  that copy. Profile directories left by an earlier version are not reaped.

---

## [setup 1.1.0] - 2026-08-22

### Fixed

- The plan-limits section reappears, along with both reset countdowns and the token
  count. Three separate breakages, all from Claude Code's status JSON changing shape
  under a script that still assumed the old one:
  - `rate_limits.*.used_percentage` is now a float (`56.99999999999999`). Every
    downstream `[ -ge ]` and `$(( ))` is integer-only, so each one failed with
    "integer expression expected" — **and the script still exited 0**, so the entire
    allowance window simply stopped rendering with no visible error. Rounded at the
    jq boundary now.
  - `context_window.current_usage` is now an object of token buckets, not a number.
    `tostring` turned it into `{input_tokens:2,…}`, which reached arithmetic and
    killed the `797k/1M` display. Summed from the three input buckets now; output
    tokens are excluded because they are not resident in the window.
  - `rate_limits.*.resets_at` is now a Unix epoch integer, not ISO 8601. Parsing it as
    ISO returned nothing, silently dropping both `↻` countdowns. Both forms accepted.
- The statusline stops wrapping terminals that had room. The wide-glyph count used a
  bracket expression, `${s//[🤖⚡]/}`, which looks like a character class and is a
  **byte** class: it deletes any byte occurring in either glyph's UTF-8 encoding. 🤖 is
  `F0 9F A4 96` and ⚡ is `E2 9A A1`, and `█` `░` `▀` all begin `E2` — so every block
  character in a bar was eaten and counted as double-width. The context bar measured 43
  columns instead of 30 and the plan bar 59 instead of 48, splitting lines on
  180-column terminals. Each wide glyph is now removed with its own full-string
  pattern.
- Statusline chips are readable on light terminals again. Every chip paired a fixed
  256-cube background with `\033[97m`, a base-16 palette slot the terminal profile is
  free to redefine — iTerm2's light profile maps it to `#3C3835`, a near-black. The
  worktree chip rendered near-black on `#AF5F00` (2.1:1) and the branch chip near-black
  on `#005F00` (**1.04:1, invisible**). Every colour in the script is now a 256-cube
  index, fixed on both halves of every pair, and all of them clear WCAG AA.
- A `%` in a branch or worktree name no longer corrupts the line. Output went through
  `printf "$OUT"`, so the string was its own format spec and `feat/100%-cov` rendered
  as `feat/100 ov`. Output is now `printf '%b'`, and the percentage segments write a
  literal `%` instead of escaping it.

### Added

- Light/dark appearance detection, resolved per render: `appearance` config →
  `$STATUSLINE_APPEARANCE` → `~/.config/tmux/theme` → tmux session-scope `COLORFGBG` →
  macOS `AppleInterfaceStyle` → dark. The forking probes are cached 30s.
- Wrapping to the terminal width, splitting on section boundaries. `$COLUMNS` carries
  the live width, and Claude Code prints every line the command emits. `wrap: "off"`
  keeps one line; `max_lines` caps the rows, default 0 for no cap.
- `plugins/setup/scripts/test-statusline.ts` runs every fixture through the script in
  both appearances at three widths and asserts each fixture's `expected_sections`.
  The fixtures already existed and nothing executed them, which is how the three
  parsing bugs above shipped together. It fails on non-empty stderr specifically,
  because all three exited 0 while printing errors. It also unit-tests `display_width`
  against known strings, because over-measuring breaks nothing visibly — the
  bracket-set bug passed a full render sweep untouched.
- `layout` config key: `auto` (default) keeps the line count minimal and uses the
  labelled gutter only when it costs no extra row, `aligned` always uses it once
  wrapping starts, `compact` never does.
- The worktree chip is tinted from its own name, out of an 18-colour palette per
  appearance. It was one fixed brown for every session since v2.0.0, which made the
  field naming the session the least distinguishable thing on screen with 20 worktrees
  open. The colour is stable across panes and restarts. Names can still collide: 18
  buckets is a palette, not a hash space.

### Changed

- The light palette is muted rather than near-black. The first cut used 22/23/94/124/90
  at 6-13:1 on cream and read as harsh; the segments now sit near 3.5-4.8:1, with cost
  and critical red held at the top of that band because they carry the numbers that
  matter.
- Bar fills use a separate vivid ramp from the text around them. Context runs
  green → amber → orange → red, plan bars keep a cool teal → blue → orange → red so the
  two stay distinguishable at a glance. A `█` run is a wide solid block, so saturation
  reads there without the glare it causes on thin text strokes — the percentage label
  beside each bar keeps the muted colour, since that is the part you read rather than
  scan.

### Why

An OSC 11 background query cannot work here: the statusline child has no controlling
terminal. stdin, stdout and stderr are all pipes and `/dev/tty` reports "Device not
configured", so there is nowhere to send the query and nothing to read back. Detection
is out-of-band instead.

The `$COLORFGBG` environment variable is deliberately never read. Claude Code inherits
it once at launch and freezes it — measured stuck at `15;0` (dark) through an entire
light session. tmux refreshes its own copy on each client attach, so tmux is asked.

---

## [Marketplace 10.0.0] - 2026-08-22

### Removed

- **BREAKING** — Retired the `style` plugin. Its ten communication style presets moved into
  claudeup (`tools/claudeup/src/data/styles/*.md`), where they are compiled into the binary
  and always present. The marketplace entry and `plugins/style/` are deleted; `/style:apply`
  and `/style:list` no longer exist. Remove `style@magus` from `enabledPlugins` and use the
  claudeup Styles tab (`9`) instead.

- **BREAKING** — Three composer capabilities go with it, and have no replacement:

  | Gone | What it did |
  |---|---|
  | `--global` | wrote the generated style and `outputStyle` under `~/.claude` instead of the project |
  | `--dry-run` | printed the composition without writing anything |
  | `--list --json`, apply `--json` | machine-readable output for scripting a composition |

  The Styles tab covers the interactive path and nothing else — `claudeup` has no `style` CLI verb,
  so there is no headless or agent-invocable way to author a composition any more. Composing for
  user scope, previewing before writing, and driving composition from a script are all unavailable;
  if you scripted against the `--json` interfaces, that automation stops working and no flag
  restores it. Headless *use* is unaffected: the committed `.claude/style.json` and the profile
  manifest's `outputStyle` still apply a style that was authored interactively.

### Why

  claudeup never shipped presets of its own: it discovered the plugin's `styles/*.md` on
  disk, so the Styles tab was empty for anyone without the plugin installed, and the same
  composition algorithm existed twice — `plugins/style/scripts/compose-style.ts` and
  `tools/claudeup/src/services/styles-manager.ts`. The split also had a failure mode with
  no owner: `/style:apply` wrote `outputStyle` live into `settings.json` and recorded it
  nowhere else, while `claudeup install` rebuilds that file from the profile manifest —
  so with a profile active, a style applied through the plugin was erased on the next
  install. One implementation, one copy of the presets, one place that records the choice.

---

## [multimodel 3.8.0] - 2026-08-19

### Fixed

- **`/multimodel:delegate` broke on an ordinary preferences file.** Step 1c took
  `defaultModels[0]` with no `internal` filter, and `internal` — the host Claude model — is
  never dispatchable. `/team` has carried that filter as a CRITICAL rule all along; this
  command did not. Any configuration listing `internal` first, including this repository's
  own, resolved the model to `internal` and handed it to claudish, which cannot run it. Now
  takes the first entry that is not `internal`. Found by a repo-reading reviewer on a
  six-model panel; no bench had caught it, because the bench stages a workspace with no
  preferences file at all.

### Added

- **A deterministic model fallback for non-interactive sessions.** With no model named and
  no usable preference, Step 1c ended at an `AskUserQuestion` that does not exist under
  `claude -p`, so the command stalled. New Step 1c.4 takes the first non-`internal` entry
  from the live `list_models` catalogue, **announces it with the override syntax**, and
  proceeds; Step 1c.5 fails legibly when the catalogue is unreachable.

  Ordered **after** the interactive question, not before — a single delegation has no other
  votes to balance a wrong pick, so an interactive user is still asked. The announcement is
  what makes this a documented default rather than a silent substitution.

- **`input_required` handles the same dead end.** Phase 3 forwarded it through
  AskUserQuestion too, so a delegated session that asks a question under `-p` would hang on
  an answer that cannot arrive. Fixing only Step 1c would have converted a free
  pre-dispatch stall into a **paid session stranded mid-flight**. It now cancels the session
  and reports the question.

- **One rule line separating the two concepts**: *resolution may default when nothing was
  named; recovery never substitutes a named model.* `NO AUTO-RECOVERY` is unchanged for the
  case it was written for.

### Why

Measured, not assumed. An 80-session benchmark (`benches/claudish-agent-routing`, two plugin
versions, `--repeat 20`) had `/team` dispatch **40/40** and `/delegate` **2/40**. The
asymmetry turned out to be provenance drift — `/team`'s fallback predates the live-catalogue
migration and `/delegate` never had an equivalent, with no design note defending the
difference.

The decisive detail is what the stalled agents did: two of them **invented a model argument**,
both recording `Model resolved: gemini → gemini-3.6-flash` against a prompt containing no
such word. An unspecified dead end produced fabrication, not caution.

Re-measured after the change, same 80-session design: `new` dispatched **20/20** against
`stale` **0/20** (Fisher p = 7.3 × 10⁻¹²), with 15 of 20 taking the strongest route — the
real agent definition rather than its name — against 1 in 40 before. Mean routing score
0.02 → 0.85.

---

## [Marketplace 9.3.1] - 2026-08-19

Housekeeping release shipping metadata and documentation drift for five plugins whose
content moved on main without a version bump — dist repos are force-rebuilt from the
whole tree on every publish, so this content already sat in them at the old version
numbers, invisible to updaters, which only react to a version change. Two more plugins
(`multimodel`, `madbench`) join with fixes the release gates themselves demanded.

### Fixed

- **`multimodel` v3.7.1**: `deep-analyst` no longer instructs a `team` call with
  `require_pattern` — the claudish tool has no such parameter (accepts mode, path, input,
  models, judges, timeout), so the call as written would be rejected. The output-shape
  mandate moves into the `input` prompt and the agent validates returned slots itself;
  caught by the new plugin rule catalog gate (MC-01) in release.sh Step 1df.
- **`browser-use` v1.4.1**: concrete model IDs purged from context-injected skill docs —
  `agent-model` now names placeholder roles (`LATEST_SONNET_MODEL` etc.) and defers live
  IDs to the `claude-api` skill instead of hardcoding names that go stale in context.

### Changed

- **`claudish` v1.0.1**: durable plugin description separated from release notes; stale
  `agentdev` references purged from README and description (that plugin was retired).
- **`mnemex` v1.0.1**: description rewritten as a durable capability statement instead of
  release-note phrasing.
- **`dingo` v1.0.1**: description rewritten; `dingo-developer` skill frontmatter slimmed
  to matcher-read fields only (unread `keywords:`, `version`, `plugin`, `updated` dropped).
- **`browser-use` v1.4.1**: new README — install, `browser_doctor` preflight, the ten
  Magus tools and six skills tabulated; trailing keyword lists dropped from five skills'
  frontmatter (the matcher never read them).
- **`madbench` v0.2.2**: the `--runs` deprecated-alias claim in the runners-and-sandbox
  reference now carries a dated live verification against `madbench --help` (2026-08-19),
  closing the EX-01 unverified-CLI-claim warning.

---

## [Marketplace 9.3.0] - 2026-08-19

Marketplace-wide agent-dispatch integrity release. A 5-member team panel
(4 external flagships + the internal reviewer) rejected the first cut and its
findings drove the final round; every fix below was re-verified after remediation.

### Added

- **`multimodel` v3.7.0**: new `deep-analyst` agent — multi-source deep investigation
  running parallel web, local-repo and delegated lanes (subagents + external models via
  claudish), consolidating into one source-cited report with agreements and conflicts
  marked. Also: the team-rules hook enforces again (its guard still tested the retired
  `Task` tool name after the matcher moved to `Agent`, so it fired and matched nothing),
  its whitelist now lists the 13 real dev agents (`dev:ui` removed), and the /tmp rule is
  scoped to vote-shaped prompts instead of denying every dispatch that names the harness
  scratchpad. New marketplace gate: `scripts/check-agent-dispatch.ts` (release.sh Step
  1b2) resolves every `Agent:` spec and `subagent_type` literal against declared agent
  names — hardened against bullets, bold, `Agent A:` forms, trailing tails and CamelCase
  fakes after the panel's fixture attack.

### Fixed

- **`dev` v4.3.0**: reproduction exit codes corrected in `/dev:fix` AND the
  systematic-debugging skill it loads (non-zero = reproduced; exit 127 = broken runner —
  branch restored); `run_in_background` restored on the k=3 vote fan-out (it is a
  documented Agent parameter; removing it would have serialized the votes); the debugger
  persists via Bash heredoc (it has no Write grant, and backgrounded agents return launch
  receipts); `/dev:doc` auto-fix now honours its own approval gate; `/dev:investigate`
  passes mode strings the target skill actually accepts (`bug`, `test`); `/dev:setup`'s
  routing table gains dev:reviewer/docs/frontend/test-architect; `/dev:help` stops
  hardcoding a stale version; the Strategy C name collision in systematic-debugging is
  resolved (workflow's becomes D); `check-index.sh` scans fence-aware (tracks fence
  character and length, reports unclosed fences instead of silently swallowing the rest
  of the file); the coaching no-background rule fires only on explicit
  `run_in_background: false` (omitted means background since Claude Code 2.1.198 —
  TEST-17b added, proven to be the only test that catches the regression); dispatch
  guidance in task-management relabelled so prose stops looking dispatch-shaped.
- **`code-analysis` v5.4.1**: four skill-as-agent dispatches corrected in
  mnemex-orchestration — `investigate` and `deep-analysis` are skills; the dispatches now
  target `code-analysis:detective` (with the skill named in the prompt) and
  `dev:synthesizer` for consolidation.
- **`designer` v0.5.1**: dispatch specs namespaced (`Agent: designer:ui`,
  `designer:design-review`) in commands and the design-references skill.
- **`video-editing` v1.2.1**: six dead `Task:` dispatch specs across
  transcribe/create-fcp-project/video-edit migrated to namespaced `Agent:` form
  (`video-editing:transcriber`, `video-editing:timeline-builder`,
  `video-editing:video-processor`).

### Why

96+ dispatch sites used bare agent names, 18 named agents that do not exist anywhere,
and one dispatched a skill as an agent. Bare names resolve by search across every
installed plugin — one `~/.claude/skills/` auto-load away from running the wrong agent —
and dead names fail only at runtime, in someone else's session. The panel also caught
the remediation's own regression (a blanket `analyst` remap put a since-removed plugin's SERP analyst on
four codebase-analysis call sites; now `code-analysis:detective`) and a userdocs leak:
the catalog generator walked `.claude/.coaching` and `node_modules`, publishing links to
untracked local state. The generator now excludes local dirt, and the regenerated
catalog dropped the dirt-derived page (never in git).

---

## [dev 4.2.0] - 2026-08-19

### Added

- **Every one of the 88 entries in the architecture tree now cites real code** — 22 GoF
  patterns and 66 refactoring techniques, each mapped to a merged pull request or a
  maintainer's own words, in the new `references/real-world-examples.md`. Each was verified
  by opening the artifact: merge status from the API, diff read, licence decoded from the
  actual file rather than trusted from metadata.
- Sources are marked for reuse. GitHub's licence field was wrong on 4 of 11 repositories
  checked, and two projects relicensed *after* the commit cited, so licences are read at the
  merge ref. Anything we can cite but not copy is flagged.
- Method notes for extending the set: search the code shape *after* a change, never the
  catalogue name. Eight refactoring names have had their vocabulary captured by other
  domains — "flag" by command-line arguments, "push down" by database optimisation, "hydrate"
  by server-side rendering, and five more — so searching them returns noise, not absence.

### Fixed

- **`memento.md` described how Redux time-travel works, and was wrong.** It replays the
  action log through the reducer; it does not store snapshots. Redux's own undo guide cites
  Command, and never uses the word "memento".
- **`mediator.md` asserted Redux and Zustand as mediators with no source.** Redux's docs use
  "middleware" 31 times and "mediator" zero; for Zustand there is no source at all.
- **`decorator.md` and `chain-of-responsibility.md` gave the same example two verdicts.**
  Both now agree, and both record that middleware is arguably its own pattern, descended from
  Intercepting Filter. The claim that Wikipedia and refactoring.guru use incompatible tests
  does not survive reading either page — each concedes the other's position.
- **`decorator.md` called TypeScript's `@decorator` "unrelated to the GoF pattern".** TC39's
  proposal explicitly claims it; Python's PEP 318, where the syntax originated, explicitly
  disclaims it; TypeScript takes no position. Softened to reflect the disagreement.
- **`refactoring.md` contradicted itself on catalogue edition**, citing the 1999 book in one
  section and the 2018 book in another. Fowler published a fate table for all 68
  first-edition refactorings — 29 kept, 28 replaced, 11 absent. Ten of our names are ones he
  dropped; three more carry server-side redirects to their successors. Recorded, with the
  caveat that he never explained why, so any causal story is inference.

### Why

Every worked example in this tree was one we invented. That is correct for teaching a single
technique in isolation and wrong for teaching judgement: a reader learns the mechanics but
never sees the technique in code they recognise. Real examples also proved the text wrong in
four places, which invented ones never would have.

Worth recording: seven techniques were declared "verified absent" by agents that had genuinely
searched — Bridge, Abstract Factory, Memento, Hide Method, Replace Parameter with Query,
Remove Control Flag, Replace Delegation with Inheritance. All seven were later found. Bridge
sat in Java's AWT the whole time, unlabelled: `"Bridge pattern"` appears zero times in all of
OpenJDK. An absence verdict is a hypothesis about vocabulary, not about the world.

---

## [Marketplace 9.2.0] - 2026-08-18

Agent-tooling correctness, and the first results from benching our own instruction text
against a real harness. Every behavioural claim below was measured on a madbench v0.10.0
binary, not inferred.

### Changed

- **A since-removed plugin**: BREAKING — five agents lost their plugin-name prefix, so
  their addresses changed. Anything naming an old address stops resolving.
- **A second since-removed plugin**: BREAKING — three agents lost their plugin-name prefix.
- **`designer` v0.5.0**: BREAKING — `ui-design-review` is gone, merged into `ui-analyse`,
  which absorbed its POUR-organised WCAG pass, design-system consistency check and depth
  tiers. Two skills differing mainly in name were two chances to pick the wrong one.
- **`dev` v4.1.0**: agents no longer request tools the runtime removes from them, and the
  instruction blocks ordering them to use those tools are gone. An agent told to use a
  tool it cannot see does not fail loudly — it improvises.
- **`multimodel` v3.6.0**: same tool-and-instruction correction across its agents.
- **`code-analysis` v5.4.0**: same tool-and-instruction correction across its agents.
- **`video-editing` v1.2.0**: same tool-and-instruction correction across its agents.
- **`image-generate` v3.1.0**: the style command dispatches its subagent explicitly and
  passes a `CONFIRMED: <op> <path>` token, closing a confirmation loop that could
  silently skip the confirm step.

### Fixed

- **`bunjs` v0.4.1**: the index's own paths sent agents to files that do not exist.
  `skills/bun/SKILL.md` routed with `skills/<name>/SKILL.md`, described as resolving
  against the plugin root. Agents resolve a relative path in a SKILL.md against the
  directory holding that file — measured across 74 reads with zero counterexamples —
  which yields `skills/bun/skills/<name>/SKILL.md`, a path in no layout. In
  `benches/skill-router/` (RTR-1, `--repeat 8`, Sonnet 5) **13 of 18 graded sessions
  followed it into a dead end**; nine recovered by searching, four gave up, and those
  four were every routing failure in the run. Now `../<name>/SKILL.md`, correct in both
  the plugin and project-skill layouts. Re-measured after the fix: dead-path reads
  **25 → 0**, correct-path reads **49 → 99**, Recall **14/18 → 24/24**, flake rate 0.
- **`madbench` v0.2.1**: four skill corrections that only a run reveals —
  `session:step-count` takes one bound and silently drops `gte` when given both;
  `session:file-read` counts every Read *call*, failed ones included; a skill's recorded
  name is not stable (the same project skill appeared as `security` **and** `bun:security`
  within one run), so never gate on `session:skill-used` alone; and composites do not nest.

### Why

`benches/` asks whether the wording we ship produces the behaviour we intended. Two
entries above are cases where it did not, and neither was visible to review — the `bunjs`
sentence is unambiguous to a human reader and was ambiguous to 72% of actual readers. For
an instruction, that second number is the only one that counts.

### Migration notes

The three BREAKING entries change addresses, not behaviour. If a `CLAUDE.md`, workflow or
script of yours names an old address of a since-removed plugin, or `designer:ui-design-review`,
update it to the new address. Nothing inside this repository referenced the old ones.

---

## [Marketplace 9.1.1] - 2026-08-18

### Changed

- Republished so the catalogue carries `multimodel` 3.5.0. The plugin bump alone does not
  move an installed copy — the marketplace version is the only signal claudeup has that a
  catalogue changed at all, so the corrected skills would otherwise reach nobody.

---

## [multimodel 3.5.0] - 2026-08-18

### Removed

- Deleted every provider/prefix/API-key routing table from the plugin's skills. Routing,
  credentials and backend fallback belong to claudish; this repo restating them produced
  two contradictory copies and no way to tell which was stale.
- `claudish-usage`: dropped the backend routing table, prefix-collision warning, "safe
  model IDs" list, the `--probe` pre-flight procedure, the failure-signature table, and the
  environment-variable section.
- `multi-model-validation`: dropped a second, independently drifted copy of the same
  prefix → backend → key table.

### Fixed

- Both skills taught the wrong separator: `or/`, `g/`, `oai/` where claudish uses `@`
  (`or@`, `g@`, `oai@`). Nothing in the repo caught it because the tables were hand-written
  from a snapshot.
- `claudish-usage` claimed `deepseek/` and `mistralai/` were not provider prefixes; both are
  providers now, so the "safe without a prefix" advice was wrong for them.
- `multi-model-validation` listed alias environment variables as canonical
  (`KIMI_API_KEY`, `GLM_API_KEY` — actually `MOONSHOT_API_KEY` and `ZHIPU_API_KEY`) and
  covered roughly a third of the available providers.
- `Requirements` claimed an OpenRouter key was required. It is not — many models route
  through other providers entirely.

### Why

A `/team` run lost 3 of 10 slots to provisioning failures. Investigating them showed the
routing documentation here had drifted far enough to misdirect the diagnosis, and that the
correct fix for each failure lived in claudish, not in this repo. Rather than refresh the
tables — which is what let them rot in the first place — they are removed and replaced with
the ownership rule plus a pointer to `claudish --help`, which reads live state and cannot
go stale.

Provider-side defects found during the investigation were reported upstream to claudish
separately; none of them are fixable here.

---

## [Marketplace 9.1.0] - 2026-08-18

### Changed

- Catalogue bump carrying **`style` v2.0.0**, which composes communication presets into a
  native Claude Code output style instead of a managed `CLAUDE.md` block, and ships
  `capture-builtin.ts` for pulling the built-in styles out of the harness so they compose
  too.

### Why

- The marketplace version is the only signal claudeup has that a catalogue changed. A plugin
  bump alone does not move an installed copy — shipping `style` 2.0.0 under 9.0.3 would have
  been invisible to every installation, which is the same-version content drift 9.0.3 itself
  was published to correct.

---

## [Marketplace 9.0.3] - 2026-08-16

### Changed

- Republished so the catalogue carries the corrected `madbench` skill. A plugin bump alone
  does not move an installed copy: the marketplace version is the only signal claudeup has
  that a catalogue changed at all, so shipping different content under 9.0.2 would have been
  invisible to every installed copy — the same-version content drift this repo already
  documents as un-updatable.

---

## [madbench 0.1.2] - 2026-08-16

### Fixed

- **The skill taught identifiers a current madbench rejects**, and several benches were
  written against it before anyone noticed. Session checks were renamed `session:*` on
  2026-08-07; the skill still said `trajectory:*` in 13 places and `session:` in none. The
  alias still loads, which is exactly why this survived: an old file runs on a new binary,
  so nothing screams. Only the reverse breaks.
- **Sandbox levels were documented as `process (default) | container`.** The real set is
  `none | workspace | home | container`, default `home`, and the pre-2026-08 spellings are
  *refused* rather than aliased — so a bench copied from this skill did not merely misbehave,
  it failed to load.
- `session:subagent-used` and `session:subagent-count` went unmentioned, so someone wrote a
  72-line probe to discover what they already answer.

### Added

- **A "before you write YAML" checklist**, naming the four mistakes that cost whole sessions
  rather than seconds: `prompt:` not `input:` (there is no `input:` alias, and a bench file is
  decoded leniently, so the agent runs with an *empty* prompt and you are billed); `config:`
  not `args:` for ts/js/python checks; `timeout:` takes a duration string; a bench's name IS
  its `description:`.
- **The check registry documented by what each check reads** — `Calls` is a lossy derived
  view, `Actions` is authoritative. That distinction is the root cause of the skill-used bug.
- The `list` / `preflight` split: `list` proves a file parses, `preflight` proves it could
  run. Using `list` as a pre-run check gives a false all-clear on exactly the errors above.
- Both shipped example benches now pass preflight against genuinely red testdata, and
  `madbench demo` is documented as the offline path — no keys, no spend.
- Guidance that a discovery prompt cannot prove a capability claim: showing a check is broken
  needs a prompt that *orders* the action, and a conclusion drawn from source you did not
  build is a conclusion about a different binary (`go version -m "$(command -v madbench)"`).

### Why

Without the version bump the corrected skill reaches nobody: the installed cache already
holds 0.1.1, so it considers itself current and the fix sits in git.

---

## [Marketplace 9.0.2] - 2026-08-15

### Changed

- Republished so the catalogue carries `dev` v4.0.1 alongside the skill
  reorganisation from v4.0.0, the four other dependency-range fixes from 9.0.1,
  and the `skill-authoring` routing documentation that landed on main after that
  publish. The 21 plugin pages under `userdocs/plugins/` are regenerated from the
  manifest, so they name the shipped versions rather than the previous ones.

  Version bumped rather than republished in place: the marketplace version is the
  only signal claudeup has that a catalogue changed, so re-pushing different
  content under 9.0.1 would have been invisible to every installed copy.

---

## [Marketplace 9.0.1] - 2026-08-15

### Fixed

- **`dev` v4.0.1**: could not be installed, at 4.0.0 or at 3.3.0. It required
  `multimodel "~3.3"` — which means `>=3.3.0 <3.4.0` — so multimodel's routine
  3.3 → 3.4 minor bump made the constraint unsatisfiable, and installing produced
  `Dependency "multimodel@magus" is installed at 3.4.0, which does not satisfy:
  ~3.3`. claudeup was right to refuse; the declared range was wrong. The 4.0.0
  release did not touch it, so the break survived a major version.
- **`multimodel` v3.4.1**: dependency range on `claudish` widened from `~1.0` to
  `^1.0`. Preventive — every inter-plugin dependency used a tilde range, so each
  was one minor release away from the break above; `dev` was simply the first to
  trip. Caret ranges allow minor bumps and break only on a major.
- **`code-analysis` v5.3.2**: same widening, on `mnemex` and `claudish`.
- **`designer` v0.4.3**: same widening, on `claudish`.
- The unlisted `stats` plugin got the same treatment on `mnemex`.

### Added

- `scripts/validate-versions.js` now checks every declared dependency range
  against the version the marketplace actually ships, and fails the release when
  one cannot be satisfied. Nothing checked this before, which is why a plugin
  that could not be installed passed every gate and reached users — twice, since
  it also survived the `dev` 4.0.0 release. Verified by restoring the broken
  range and confirming the gate reproduces the exact user-facing error.

---

## [dev 4.0.0] - 2026-08-15

### Changed

- **The skill library is organised by how a skill is reached, not by subject matter.**
  49 skills became 43, and 22 model-discoverable ones became 9. `dev` now emits **1,941
  listing characters instead of 3,270**, taking the marketplace from 11,756 to 10,427 and
  its headroom from 144 characters to 1,573. Listing budget is charged globally, on every
  turn, in every project, while relevance is local — so `backend/` and `frontend/` grouped
  by the one property with no relationship to cost.
- **The nine that stay listed are the ones whose absence changes what you get** rather than
  how fast: `context-detection`, `universal-patterns`, `design-system-guardrails`,
  `systematic-debugging`, `testing-strategies`, `test-driven-development`,
  `verification-before-completion`, `worktree-lifecycle`, `documentation-standards`. Every
  description rewritten capability-first, since truncation eats the tail.
- **Twelve skills are now `disable-model-invocation: true`**, and every consumer that
  preloaded one was converted in the same change. That flag blocks subagent preloading as
  well as listing, so hiding a preloaded skill silently starves its consumer while every
  gate stays green. The acceptance test is `bun scripts/dev-skill-inventory.ts dev`: no
  hidden skill may remain in `dev`'s own obligation list. It does not.
- **The `frontend` agent stopped preloading four stack playbooks.** It was injecting ~2,700
  lines — react 703, tailwind 586, shadcn 931, frontend-implement 332 — into *every* run,
  so on a Vue or plain-CSS task three quarters was dead context. They are now a read-table
  in the agent body, with `design-system-guardrails` still preloaded as the safety net.

### Removed

- **`debugging-strategies`** → `systematic-debugging/references/techniques.md`. It restated
  the same four-phase method in different words, and `/dev:debug` preloaded **both**, so
  one idea arrived twice under two vocabularies.
- **`test-coverage`** → `testing-strategies/references/coverage.md`; that skill already
  claimed coverage gates in its own description.
- **`golang-performance`** → `golang/references/performance.md`; a per-language performance
  split is accidental — every language would need one.
- **`tanstack-query`** → `state-management/references/tanstack-query.md`. Server cache is
  state, and three skills were claiming it.
- **`agent-coordination-discipline`** → `task-management/references/agent-coordination.md`.
- **`adr-documentation`** → `architecture/references/adr.md`; nobody asks for an ADR cold.

**Breaking:** `/dev:debugging-strategies`, `/dev:test-coverage`, `/dev:golang-performance`,
`/dev:tanstack-query`, `/dev:agent-coordination-discipline` and `/dev:adr-documentation` no
longer resolve. Their content survives at the paths above. The twelve newly-hidden skills
remain invocable by name.

### Why

Grew incrementally, organised by nothing in particular. A seven-way multi-model panel was
run to design the replacement; the reasoning, the alternatives and what was deliberately
not done are in `docs/plans/2026-08-15-dev-skill-reorganisation.md`.

Two things that panel exposed are worth recording. The inventory handed to the models had a
parser bug — it read the frontmatter's closing `---` as a skill named `--` and stripped
namespaces, filing five `multimodel:` skills under `dev`. Only the two participants that
read the repository caught it; the other five reasoned correctly from a false premise and
the judges ranked them on how gracefully they accommodated it. Convergence across six
providers did not detect a defect in their shared input.

Not done, deliberately: retiring `dev`'s `bunjs*` and `dingo` copies to the sibling plugins
that own that knowledge. The panel recommends it, but `ROADMAP.md:321` records it as an
already-considered deferral, and it needs a cross-plugin dependency decision. The folder
restructure is also deferred — 49 enumerated paths plus 188 references is churn better done
as one scripted, gate-verified change.

### Added

- `skills/skill-authoring/` — the repo's own standard for writing and reviewing skills,
  synthesised from two authoring guidelines, with `references/visibility.md`,
  `references/routing-eval.md` and `scripts/check-skill.ts`. The script validates what a
  machine can decide: description ceiling, third person, dead frontmatter keys
  (`triggers:`, `tags:`, `keywords:` are silently ignored by the matcher), unreferenced
  `references/`, unreachable skills. It passes its own checks.
- `scripts/dev-skill-inventory.ts` — every skill with its listing cost, reachability and
  preload consumers, which is the graph any reorganisation has to respect.

### Fixed

- `scripts/check-doc-references.ts` no longer scans `ai-docs/sessions/`. That directory is
  git-ignored per-run scratch which routinely names skills a run *proposed*, so it failed
  the build over files nobody will read again. The deliberate `ai-docs/` policy is unchanged.
- `plugins/dev/README.md` claimed 48 skills, advertised `/dev:tanstack-query`, and restated
  the 8,000-character figure as a hard cap. The budget is `context × 4 × 0.01`; 8,000 is its
  value at the 200k fallback, not a ceiling.

---

## [dev 3.3.0] - 2026-08-09

### Added

- **The refactoring catalogue is complete: all 66 techniques across six groups**, 9,032 lines.
  v3.2.0 shipped the smell index plus one group; this adds the other five — Moving Features
  (8), Simplifying Conditionals (8), Organizing Data (15), Simplifying Method Calls (14),
  Dealing with Generalization (12).
- Every technique carries the smell it resolves, **preconditions stated as checkable
  conditions** rather than advice, numbered mechanics, TypeScript before/after, a stated
  postcondition, a gain/cost table, and a "when NOT to".
- **Blast radius is made falsifiable in Simplifying Method Calls.** Each technique is
  classified compiler-enumerated or silent, with the actual TypeScript diagnostic code —
  and every code was confirmed by compiling a probe against tsc 6.0.2. The sharp case is
  `Add Parameter` *with a default*: it compiles at every existing call site unchanged, so
  the compiler will not tell you where the new behaviour now applies.

### Changed

- `check-index.sh` gains two rules, both negative-control proven: every written group's
  entry count must match its status row, and **no technique heading may appear in two group
  files**. The second exists because a double-assignment was invisible to every prior check.

### Fixed

- **Two phantom technique references shipped in v3.2.0.** `organizing-data.md`'s tables
  numbered *sixteen* techniques including a `Replace Record with Data Class` that has no
  section, so every table reference from slot 6 onward pointed one position off the real
  headings; ~30 in-text references renumbered. `dealing-with-generalization.md` carried
  eight references to a technique 13 belonging to the other file. `check-index.sh` could not
  see either — it counts headings, not the references that point at them.

### Why

`dev:architect` could choose an architecture and a design pattern but had nothing for
changing code that already exists. Written by ten in-repo agents and ten external models
across five providers, working blind, then merged with verification.

### Migration notes

**Licensing.** refactoring.guru is CC BY-NC-ND 4.0 (NonCommercial, NoDerivatives) and this
repo is MIT and published publicly, so only Fowler's technique and smell *names* are used —
standard terminology — with all text and examples original and attributed. Measured, not
asserted: every one of the ten external drafts was grepped for canonical specimens before
being read as a source, and all six shipped files return zero.

**A cross-provider judge panel ranked confidently and ranked wrong.** It rated one draft's
blast-radius table the standout of the field; compiling its claims showed it cites `TS2341`
for a private constructor (probe: `TS2673`) and `TS2551`/`TS2339` for a deleted free
function (probe: `TS2304`). It was rejected. Two other comparisons returned "nothing worth
taking" — `simplifying-conditionals.md` already beat the judge-preferred draft on the axis
it was praised for, and `moving-features.md` took nothing from three independent drafts.

Costs zero skill-listing budget; `SKILL.md` sits at 140 lines against a 140 ceiling, so the
next addition must buy its space.

---

## [dev 3.2.0] - 2026-08-08

### Added

- **A refactoring altitude in `dev:architecture`, behind a behaviour-preservation contract.**
  Styles answer "how is the system shaped", patterns answer "how do these classes
  collaborate", and this answers "how do I change existing code without changing what it
  does". `references/refactoring.md` indexes all **22 code smells** smell-first, plus
  `techniques/composing-methods.md` covering 9 techniques.
- **Smells are keyed to checkable signals, not adjectives** — arity ≥ 4, ≥ 4 locals live
  across the intended cut point, `git log` co-change sets, bidirectional import, accessor
  chain depth ≥ 3. This is what stops "every codebase matches some smell" from generating
  unrequested work.
- **A counterweight: three gates and nine hard stops.** Including one that the specification
  missed entirely — the catalogue contains its own inverses (Middle Man ⇄ Message Chains,
  Lazy Class ⇄ Large Class, Data Class ⇄ Feature Envy are duals), so applying one produces
  the other and the code oscillates across successive refactors.
- **A paradigm-fit section.** Fowler's catalogue assumes mutable OO; much TypeScript is not.
  **Data Class is usually the target state**, not a smell. An exhaustive `switch` over a
  discriminated union closed by `assertNever` is not the Switch Statements smell — the
  exhaustiveness check already buys what polymorphism was for. Temporary Field does not apply
  to `readonly` data constructed once.

### Changed

- `check-index.sh` gains section 4b: asserts all 22 smells are present, and that each
  technique group's advertised status matches disk — a group marked *written* must exist, one
  marked *not yet written* must not. A stale status line is worse than none.
- `SKILL.md` gains the refactoring altitude in its Step 1 routing table (139/140 lines).

### Fixed

- **`check-index.sh` reported false MISSINGs for any nested reference.** The regex hard-coded
  `styles/|patterns/`, so `refactoring/techniques/composing-methods.md` was truncated to a
  bare filename and resolved against the wrong directory. Found by the `dev:docs` agent
  during authoring and verified by direct test.

### Why

`dev:architect` gained a pattern catalogue in 3.1.0 but still had nothing for changing code
that already exists — the most common engineering task. Built by seven independent producers
working blind (five external models via claudish, plus `dev:architect` and `dev:docs`) and
merged: structure and smell table from the architect, gates and postconditions from docs.

### Migration notes

**Licensing is why every word is original.** refactoring.guru is licensed CC BY-NC-ND 4.0
(NonCommercial, NoDerivatives); this repo is MIT and publishes to public marketplaces, so its
prose and examples cannot ship here. Only Fowler's technique and smell *names* are used, as
standard terminology, with attribution. This was not a theoretical concern: **measured across
the seven producers, three of five external models reproduced canonical catalogue examples
despite an explicit binding instruction not to** (28, 15 and 6 fingerprint hits for
`printOwing`, Don/John/Kent, `basePrice`). Both merged candidates scored zero.

Coverage is deliberately honest: the smell index is complete, **1 of 6 technique groups is
written** (9 of 68 techniques). The router states this and section 4b enforces that the status
lines match disk, so it cannot rot silently. Costs zero listing budget — 11,984/12,000
unchanged.

---

## [dev 3.1.0] - 2026-08-07

### Added

- **An architecture knowledge base for `dev:architect`, which had none.** New
  `dev:architecture` skill: a 125-line router over 7 architectural styles (layered,
  hexagonal, clean, modular monolith, microservices, event-driven, CQRS + event sourcing)
  and all 22 GoF design patterns, plus three tested TypeScript modules with 25 tests.
- Each pattern file carries intent, the force it answers, structure, TypeScript, trade-offs,
  a **"Does TypeScript already do this"** section, when NOT to use it, and its relations.
  Several GoF patterns are 1994 workarounds the language now provides outright.
- `references/selection.md` — choosing by force rather than by name, the overuse smells,
  and the standard criticism of pattern-driven design.

### Changed

- `dev:universal-patterns` now routes to the deep tree instead of competing with it. It is
  what `dev:architect` preloads, which is how the catalog reaches the agent at all.
- `/dev:architect` gained an `agent_dispatch` contract. All five "Launch architect agent"
  sites named a prompt but no tool, so they read as an instruction to work inline — the
  behaviour the command's own `orchestrator_role` forbids. Each is now an explicit `Task`
  call with `subagent_type: dev:architect`.
- `CLAUDE.md` gained four routing rows phrased as **read this file**, the form
  `benches/skill-index/` IDX-1 measured as working for skills that carry
  `disable-model-invocation`.

### Fixed

- **CQS was being mistaken for CQRS.** `universal-patterns` taught Command Query Separation
  (a method either mutates or returns) while nothing in the repo covered Command Query
  Responsibility Segregation (separate read and write models, often separate stores). An
  architect holding only the first will report that a system already does the second.
- **`UNI-02` and `UNI-09` contradicted each other in practice.** The sin registry says use
  Strategy for a 5+ branch switch, and calls Strategy with 1-2 implementations overkill.
  Both are right; neither stated the threshold. `selection.md` now does, and notes the count
  is only a proxy for the real question: does adding the next case edit existing code.

### Why

An audit of 379 markdown files found nothing at all on hexagonal, modular monolith, or
CQRS, and 17 of the 22 GoF patterns unmentioned anywhere. The remaining five appeared only
as failure modes in `code-roast`'s sin registry — the repo documented how five patterns
break and taught none of them. Meanwhile `dev:architect` ran on roughly seven informally
described patterns and no worked code.

### Migration notes

Costs **zero** skill-listing budget: the skill carries `disable-model-invocation`, so
listing-eligible skills stay at 77 and eligible chars stay at 11,984/12,000. That flag also
blocks *agent preloading*, which is why the catalog is reached by reading a path rather than
by a `skills:` frontmatter entry — the latter would fail silently.

Overlap was reconciled, not duplicated: `dev:bunjs-architecture` keeps Bun-specific
layering, and `code-roast`'s `sin-registry.md` remains the single maintained failure
inventory, cited as `UNI-01`…`UNI-15` rather than restated.

---

## [bunjs 0.4.0] - 2026-08-07

### Added

- **The five backend exit doors, from [nodejs-testing-best-practices](https://github.com/goldbergyoni/nodejs-testing-best-practices).** *"Assert on outcomes, not interactions"* is good advice that never tells you when you are done; this does. A request can affect the world through exactly five doors — response, state change, external calls, message queue, observability — so for any feature you ask which it opens and assert each. Most suites assert the response and stop, while doors 2 and 3 are where the expensive bugs live: a handler returning `201` while writing nothing, or charging a customer twice. It also makes the inverse a test — *"this must not send an email"* is an assertion that a door stayed **shut**.
- **`denyOutgoing({ allow })` in the shipped harness — fail-closed network isolation, with 7 tests.** Stubbing dependencies as you find them fails **open**: the call you forgot is the one nobody stubbed, and it reaches a real API from CI. This throws on anything not allow-listed, naming the URL. One test exists specifically because the naive implementation inspects only string inputs and a `Request` object slips past silently.
- **`references/external-services.md`** — exit doors 3 and 4: asserting the request you sent rather than only the reply, corner cases over a happy default, why a real fake server beats an HTTP interceptor, provider contracts and schema drift, and message queues (fake broker by default, await instead of poll, and testing **acknowledgement** — nack/redelivery, idempotency on duplicate, dead-letter routing — since those are the paths that lose or duplicate messages).
- **Assert the whole response object**, not field by field — one assertion that also catches an *unexpected extra field*, such as a leaked `passwordHash`, which per-field checks never will.
- **Infrastructure guidance**: real engine over a fake, Docker Compose in global setup, left running locally and torn down only in CI, with the data directory on a RAM disk and durability disabled — test databases do not need to survive a power cut, and disk sync is most of the wall time.
- **Cover features, not functions**, and **write the tests during coding, not after** — "after" reliably becomes "never", and tests written afterwards are shaped by the implementation, so they assert what the code *does* rather than what it *should*.

### Changed

- **Two places this plugin disagreed with that guide are now stated as trades rather than silently resolved.** Clean-up: after-all is faster and usually right *provided each test acts on its own records*, after-each is stricter — with the advice to start strict and relax once stable. Reading state back: the public API keeps tests decoupled from schema but shares a bug between read and write paths, while a direct query catches a handler that builds its response from its input rather than from what was stored. Use the API by default, query directly where the write itself is the risk.
- **Pre-seed only metadata and context** — never the records a test acts on. A shared `user_1` couples every test to a row none of them own, and the first test to modify it breaks the rest in a way that looks like flakiness.

---

## [bunjs 0.3.1] - 2026-08-07

### Changed

- **The discovery bench moved out of the plugin to `benches/skill-index/` (IDX-1), where every madbench eval in this repo belongs.** It was shipped inside `plugins/bunjs/evals/skill-discovery/`, which put a measurement harness into the distributed plugin and left it out of the one index that answers "what do we measure, and at which revision". Benches are versioned so a result can be cited later — bench prompts and graders change, and *"IDX-1 said the routing row failed"* is meaningless without the version that produced it. The plugin now ships only the plugin; `benches/README.md` carries the index row.
- **The bench README now records results and a changelog**, per the same convention: what each cell isolates, what it returned, on which date and model, and what changed between bench versions.

### Added

- **The `--harness mock` negative control the `benches/` rules require**, now run and recorded: **0 passed, 3 failed**. Every setup must fail against a no-op agent, or the bench is not measuring the agent. This should be re-run after any check edit.

---

## [bunjs 0.3.0] - 2026-08-07

### Added

- **`/bunjs:bun` — an index skill that knows the other eight without loading them.** One entry point, and the only listed skill the plugin has: it names which one or two files a task needs and nothing else. Opening all eight is roughly 4,000 lines, which defeats the purpose of an index; two is normal, five means the task should be split. It routes on **what the task will make you write**, not on the words used — "add login" resolves to `security`, "it's slow" to `performance`, though neither names a skill.
- **Chains that stop where the task stops.** A fresh app is `project-setup` → `http-service` → `errors`; `testing` waits until there is something to test and `production` until it is being shipped. Reading the whole set upfront buys guidance that cannot be acted on yet.

### Changed

- **The index is deliberately the plugin's only listed skill.** The other eight keep `disable-model-invocation`, so the plugin's entire listing cost is the index's **187-character** description instead of the ~1,400 that nine visible skills would take. This is the shape the discovery work in 0.2.2 pointed at: one cheap, findable entry rather than eight invisible ones reachable only by a routing row.

### Notes

- **The marketplace listing is now at 11,984 of its 12,000-character ceiling — 16 characters spare.** The index consumed nearly all remaining headroom, so **no further listed skill can be added anywhere in the marketplace** until existing descriptions are shortened. `bun scripts/skill-budget-check.ts` fails the build if one is. The real Claude Code runtime cap is 8,000, which this total has exceeded for some time; over it, descriptions are dropped silently, least-invoked first.

---

## [bunjs 0.2.2] - 2026-08-06

### Fixed

- **The skill-discovery claim shipped in 0.2.0 was wrong, and a bench now proves it.** The plugin README and the repo `CLAUDE.md` routing table both said a routing row plus the `/bunjs:<name>` commands were how these skills get found. Measured (`plugins/bunjs/evals/skill-discovery/`, claude-sonnet-5, cells differing by exactly one file): a row phrased *"invoke it with the Skill tool"* → **not reached**; the identical row phrased *"read the file"* → **reached**; the skill listed with the flag removed → **reached**. The row failed because it prescribed an action that cannot be taken — the Skill tool never fires for these skills, even when a prompt orders it by name. A canary probe confirms `CLAUDE.md` **is** loaded under `claude -p`, so this was a phrasing failure and not an unread file.
- **All eight routing rows now name a file to read** (`plugins/bunjs/skills/<name>/SKILL.md`) instead of `/bunjs:<name>`. A model cannot invoke a slash command, so the commands are documented as the **human** path — which is all they ever were. This is the difference between guidance an agent can act on and guidance it silently ignores.

### Added

- **`plugins/bunjs/evals/skill-discovery/` — a madbench suite that measures discovery rather than assuming it.** Testdata is seeded red (`bun test` exits 1 until real work happens) and asserts behaviour only, never naming argon2id, so the measurement is not handed its own answer. `sync-testdata.sh` regenerates every variant from the real skill and **refuses to build unless each differs from the baseline by exactly the one intended file**; the variants are gitignored because a committed copy would drift from the skill it is meant to test.
- **Two controls that stopped the bench reporting a confident wrong answer.** `instrument-probe.yaml` shows madbench's `skill-used` check counts Skill-tool calls only — even when *explicitly ordered* to invoke the skill by name it returned 0, while the transcript showed the skill fully consumed via `Read` and `Bash` (assets copied into `src/`, `makeDummyHash`/`authenticate` imported, the skill's own acceptance greps run). A check that cannot pass is not evidence. Separately, the obvious code fingerprints (`Bun.password`, `timingSafeEqual`) scored **0.75 / 0.75 / 0.50** across cells — identical with and without the skill, and *lowest* in the cell that actually reached it — so they are kept as instrumentation and must never be read as proof of skill influence.

### Notes

- Incidental madbench finding: `threshold: 0.0` is indistinguishable from unset and falls back to the `1.0` default, silently gating an `assert-set` intended as pure instrumentation. Use `0.01`.
- **n=1 per cell.** The contrasts are large and mechanistically explained, but `madbench madbench.yaml --repeat 5` before treating any of it as settled. The bench installs the skill as a **project** skill, so whether `Skill(bunjs:<name>)` fires for a **plugin** skill carrying the same flag remains untested.

---

## [bunjs 0.2.1] - 2026-08-06

### Fixed

- **Nine false claims in the `tui` skill, found by six models each building its eval #1
  dashboard for real and screenshotting it.** The code was never the problem — every gate
  passed in all six builds. The prose was wrong.
- `bun add @opentui/core @opentui/react react` resolves **0.5.1** today, not the 0.4.x the
  skill taught. `versions-and-builds.md` claimed "`latest` is 0.4.5". Run-from-source is now
  measured clean on both; the `--compile` rows are marked **unverified at 0.5.x** rather than
  silently extended to a version nobody tested.
- A `<span>` outside a `<text>` does not crash — it **renders an error page while the process
  stays alive, exits 0 and writes nothing to stderr**, so `tsc`, `bun test` and `check-surface`
  all stay green on a dead UI. Two of six models hit it independently. SKILL.md now says so.
- SKILL.md contradicted its own reference on sibling `<text>`: it stated they overprint
  unconditionally, while `react-patterns.md:73` — a section titled "Overprint is height
  starvation — NOT sibling count" — says they are legal. The router carried the myth.
- `Meter`'s `pct` is 0–100; the visual-mapping table said "%, ratio, 0–100", and "ratio"
  invited 0–1. One model lost a capture round to it.
- The bootstrap never said to overwrite the `tsconfig.json` that `bun init` writes — its
  defaults carry no `jsxImportSource`, so nothing renders.
- Route B needs no upstream change to hit the mandated capture sizes: its pane lives on the
  `mcp-headless` socket the doc already reaches, so one `resize-window` call does it.
  **`resize-window`, not `resize-pane`** — the latter is a silent no-op on a lone pane
  (measured), returning success while the pane stays 200×50.
- Oversize PNG padding renders opaque black, not transparent as claimed, and must not be read
  as an unpainted hole.
- The stale `63/63 pass` measurement is now `119/119`, the real count.

### Why

The skill's whole premise is MEASURED-not-remembered. Claims that decay silently cost more
here than in a skill that never made the promise.

---

## [Marketplace 9.0.0] - 2026-08-06

### Added

- **`setup` v1.0.0**: one plugin for project setup jobs. `/setup:project` investigates a
  repository — stack, package manager, the exact test and lint commands, CI, what is
  already configured — then provisions it behind an approval gate: plugins through the
  `claude plugin` CLI, MCP servers, framework references, and a seeded knowledge base. It
  invokes `/dev:setup` and `/code-analysis:setup` rather than reimplementing them, and
  never hand-edits Claude Code-owned plugin state.
  `/setup:index-skills` walks every skill reachable from a project and writes a markdown
  index carrying each one's per-turn listing cost. Scope is detected from the directory,
  not its name: a plugin-source repo indexes `plugins/*/skills/**`; anything else indexes
  `.claude/skills`, the `~/.claude/skills` autodiscovery directory, and every installed
  plugin, counting cached-but-not-enabled plugins as zero because they cost nothing.
  It emits two indexes with different jobs. The full `SKILLS.md` is a reference document
  read on demand. `--claude-md` splices a ~4.5 KB block into CLAUDE.md between
  `<!-- skill-index:begin -->` markers, naming every skill the model cannot reliably
  discover on its own. The budget it measures against is `context_tokens x 4 x
  skillListingBudgetFraction`, verified against the 2.1.223 binary — there is no 8,000 hard
  cap, and it is global across every installed skill rather than per-plugin. 8,000 is only
  what the formula yields at the 200,000-token fallback, so `--context` and `--fraction`
  let the corpus be measured against a specific model: this marketplace's 13,022 chars
  overflow at 200k (about 47 of 77 descriptions survive) and fit at 1M. That portability
  gap is the argument for the block — it reads identically on every model, and 74 of these
  skills also carry `user-invocable: false`, so a shortened description leaves them with no
  fallback at all. Re-running replaces the block; a file with one marker and not the other
  is refused rather than guessed at.
  `--tiered` splits it into two levels: CLAUDE.md gets one row per topic group naming what
  it covers, and `.claude/skill-index/<group>.md` holds that group's invocation strings and
  full descriptions. The grouping unit is the `skills/` subdirectory where a plugin uses
  one, because `dev`'s 48 skills span `frontend/` and `backend/` and one row cannot route
  to both. Measured here: 2,825 chars always-loaded against the flat index's 4,455, plus
  44,430 chars of descriptions that were previously in no index. `--topic-max` is what makes
  it pay — enumerating every skill at level 1 costs 3,986, a 10% saving that would not
  justify the extra read. Groups below `--threshold` stay inline, since for a one-skill
  plugin the pointer costs more than the name.
  Each skill is marked by how it can be reached — listed, `*` slash-only, `^` preloaded,
  or `!` unreachable. The last is a defect detector: a skill carrying both
  `disable-model-invocation` and `user-invocable: false` while no command or agent names
  it cannot be invoked at all, and a manifest entry does not count, because registering a
  skill is not routing to it.
- **`style` v1.0.0**: nine composable communication style presets — `direct`,
  `explanatory`, `terse`, `evidence-first`, `plain-language`, `no-slop`, `structured`,
  `calibrated`, `terminology`. They sit on two axes: pick exactly one verbosity preset,
  combine modifiers freely. `/style:apply` writes the chosen set into CLAUDE.md between
  `<!-- style:begin -->` markers, so re-applying replaces the block rather than appending
  a second, contradictory voice section.

### Changed

- **`statusline` v3.0.0**: now a deprecation shim. The statusline moved into `setup@magus`
  as `/setup:statusline-install`, `-uninstall` and `-customize`. The `/statusline:*`
  commands still resolve for this release — install and customize locate the setup plugin
  root across both the cache and directory marketplace layouts and delegate to it, and
  uninstall works standalone because it only touches `.claude/statusline-command.sh` and
  the `statusLine` settings key. `statusline.sh` now exists in exactly one place;
  duplicating a thousand-line script across two plugins guarantees drift.
- `statusline-customization` gained `disable-model-invocation: true`, returning 125 chars
  to the shared skill listing budget. It previously carried only `user-invocable: false`,
  which frees nothing — that flag hides a skill from the `/` menu and leaves it in the
  per-turn listing.

### Migration notes

An already-installed statusline is unaffected by the move. `/setup:statusline-install`
copies the script to `.claude/statusline-command.sh` and points `settings.json` at that
copy, so nothing in a working install references the plugin cache. What changes is the
plugin id: install `setup@magus`, switch to the `/setup:statusline-*` commands, and drop
`"statusline@magus": true` from `enabledPlugins` once the shim is removed next release.

---

## [Multimodel 3.4.0] - 2026-08-06

### Added

- **`scripts/resolve-models.ts` — preference resolution is now code, not prose.** It verifies every model-bearing field against the live catalog, drops dead IDs individually, computes provenance, and prints a receipt the command emits verbatim. `scripts/lib/preferences.ts` holds the pure logic under 26 unit tests covering all-live, all-dead, mixed, missing dates, conflicting dates, absent file, corrupt file, and unreachable catalog. Call `list_models` first and pass the IDs in — routing stays claudish's job.
- `benchmarks/multimodel-model-staleness/` — a madbench bench over five stale-preference scenarios, run against the plugin's real procedure at `HEAD` versus the working tree. `build-instructions.ts` extracts both variants from the actual skill files, so the comparison measures the plugin rather than a paraphrase of it.

### Fixed

- **Saved model preferences are verified on every path, not just `customAliases`.** `multi-model-validation` routed a non-empty `contextPreferences[context]` straight to "Use those models directly → DO NOT ask user", and called `list_models` **only** in the `IF EMPTY` branch. `claudish-usage` did require catalog-verification — but only for `customAliases`. A preferences file found in the wild had `customAliases: {}` and six decommissioned IDs sitting in `defaultModels`, which no path checked. Dead IDs are now dropped and named; the run continues on the survivors, and stops only when nothing survives.
- **The disclosure is the measured count, not a timestamp.** The plugin now reports `9 of 10 saved model IDs are no longer in the live catalog — …`, derived from the comparison it just performed, so it cannot be silently wrong. Any age claim is sourced from filesystem `mtime` and labelled as such; when `lastUpdated` disagrees with the newest `history[].date` both are named as `freshness metadata inconsistent`.
- **An unreachable catalog is reported as unverified, never as "all live".** Passing no catalog previously rendered "all N saved model IDs are still in the live catalog" — asserting a check that had not run.
- **A dead entry invalidates that entry, never the request.** A stale `kimi3 → kimi-k2.5` alias still resolves to `kimi-k3` when the catalog lists it.

### Why

Age and validity are different properties, and no timestamp on this file supports a TTL. The real file that motivated this reports **three mutually contradictory freshness signals**: `lastUpdated` says 157 days, its own `history[0].date` says 8 days, and filesystem `mtime` says 7 days. A TTL on any of them passes the file — while 9 of its 10 model IDs are decommissioned. Only the catalog comparison gets it right.

The benchmark pins the pair a TTL cannot straddle: `fresh-timestamp-dead-models` (recently written, every ID dead) passes any age gate, and `old-timestamp-live-models` (157 days old, every ID live) fails one.

**Why the resolver rather than more prose.** Over 30 benchmark runs at Sonnet class, the shipped instructions disclosed staleness **0 of 15 times**; the best rewritten prose managed **14 of 15**. Successive rewrites also traded one failure for another — an emphatic "untrusted" framing induced the agent to abandon runs with live models available, and a clause meant to prevent that suppressed the disclosure instead. "Always report this" is an output invariant, not a judgement call, and no finite sample of a stochastic process can establish "every time". The prose remains as explanation and as the fallback for paths the resolver does not cover.

---

## [multimodel 3.3.2] - 2026-08-06

### Fixed

- **A routing address is not a model identity.** Agents were storing `moonshotai/kimi-k3`
  as the model ID while stating, in their own summaries, that it was "bare, unprefixed (no
  `kc@`/`kimi@` backend selector)". That is the catalog record's `openrouterId`, sitting
  directly beside `id` in the same object. The old rule — *"NEVER invent provider prefixes
  — only pass through ones the catalog reports"* — permitted it, because the catalog does
  report `openrouterId`; and its `@`-only examples taught the pattern, so a `/` never
  registered as a prefix at all. Storing either form pins the provider and bypasses the
  subscription-aware routing and fallback the user asked for.
- "Backend selectors (`provider@model`)" becomes "Identity vs routing address", tabling
  `id` / `openrouterId` / Access line side by side. Bare now means no `@` **and** no `/`,
  stated with the concrete pair: `z-ai/glm-5.2` is as wrong as `gc@glm-5.2`.
- The permission clause is closed: "the catalog reports it" is explicitly not a licence to
  send it, since the catalog reports every address alongside the identity.

### Why

Measured, not assumed. `benches/model-selection` runs real Claude Code against a real
plugin tree and varies only which copy is installed. Five runs per setup on
claude-sonnet-5: the published plugin stored a routing address in 4/5 runs; with this
wording, 5/5 stored the identity (Fisher exact, one-sided p ~= 0.02).

A single pair of runs did not show the effect — one post-fix run had treatment *and*
control passing, which reads as success and is not, since the control carries none of the
fix. Only repeated trials separated it from run-to-run variance.

---

## [dev 3.0.2] - 2026-08-06

### Fixed

- **Phase 1 Step 1f stores the catalog's `id`, never a routing address.** A stored model ID
  must contain no `@` and no `/`: `kimi-k3`, not `moonshotai/kimi-k3`. Storing an address
  pins the provider and bypasses subscription-aware routing — and Step 1f's selection is
  reused in Phases 3 and 5, so one bad entry propagates through every later review.
- Dropped a dangling reference to `ALIAS_TABLE` in the same note. That concept was deleted
  when model resolution moved to the live catalog; the instruction still named it.
- **`internal` is the current host session model.** `dev.md` hard-coded "Internal Claude
  (embedded, FREE)", conflating execution location, vendor, and billing. During the
  incident that produced this work the host was GPT-5.6 Sol, so the summary was reporting a
  vendor and a price that were both wrong.

### Why

See `multimodel 3.3.2` — same defect, measured by the same bench. Both plugins had to
change: the skill defines the rule, Step 1f is where the value gets written down.

---

## [Marketplace 8.2.0] - 2026-08-06

### Added

- **Session artifacts are now defined, and agents are told to stop citing them.** `CLAUDE.md`
  gains a "Session Artifacts vs Durable Docs" section naming three session-scoped paths —
  `.mnemex/` (rebuildable semantic index, routinely 500 MB+), `ai-docs/sessions/` (per-run
  scratch from `/team`, `/multimodel:delegate`, `/dev:dev`, autotest), and
  `**/.claude/.coaching/` (dev-plugin learning queue and circuit-breaker state). All three
  were already git-ignored; ignoring a path stops it being committed but does nothing to
  stop an agent reading it and quoting it as settled fact. The rules close that gap: never
  cite a session artifact as authority, never mine another session's artifacts for context,
  never `git add` them, and never let them block worktree cleanup.
- **A promotion rule with a destination table.** Output worth surviving must be moved out
  *during* the session that produced it — a decision or trade-off a human revisits goes to
  `docs/` (`docs/plans/` for design docs), a mechanism or gotcha an agent needs later goes
  to `ai-docs/` root, and a run that only confirmed what was already known goes nowhere.
  Promotion is rewriting, not `mv`: a raw dump carries the session's stale model IDs and
  dead paths, which is the exact rot the existing ai-docs caveat warns about.
- Mirrored into `AGENTS.md` for Codex, annotated in both directory trees, and cross-linked
  from Learned Preferences rather than restated there.

### Why

Uncommitted session output is invisible by construction: it lives only in ignored paths, so
nobody discovers it later and nobody promotes it. The failure mode is the reverse of losing
it — an agent *finds* week-old scratch, reads one model's mid-investigation opinion, and
launders it into a durable doc as a decision the project never made.

No plugin versions bumped: `CLAUDE.md` and `AGENTS.md` are consumed by agents working in
magus-src and are shipped by no `distTargets`, so nothing published to any channel changed.

---

## [bunjs 0.2.0] - 2026-08-06

### Added

- **Seven new skills, split by the problem an agent is in rather than by book chapter** — `project-setup`, `http-service`, `errors`, `testing`, `security`, `production`, `performance`. The split is deliberate: a book's table of contents is organised for sequential reading, while a skill set is accessed at random under a specific failure, so mirroring [nodebestpractices](https://github.com/goldbergyoni/nodebestpractices)' eight chapters would have produced a "Code Style" skill nobody loads and buried "I'm writing a Dockerfile" in chapter 8. That repository is the reference, credited in the plugin README with a chapter→skill mapping; its chapters 1 and 3 both land in `project-setup`, and 5 and 8 both in `production`.
- **Every non-obvious claim was measured against Bun 1.3.10, not recalled**, and where a measurement contradicted the folklore the measurement is what shipped. `Bun.file().text()` was **not** faster than `node:fs/promises readFile` for 1 MiB whole-file reads in either of two runs (0.124/0.133 vs 0.112/0.097 ms/op); the repeatable win is `.bytes()` skipping UTF-8 decode. `performance` reports this rather than the usual "Bun natives are faster" claim.
- **Eight silent-failure traps found by probing, documented where each bites.** The worst is `bunfig.toml`'s `coverageThreshold`: the keys are **plural only**, so `{ line = 0.99 }`, `{ function = 0.99 }` and `{ statement = 0.99 }` are silently ignored — no error, no warning, `exit 0` against 33% actual coverage, and CI green with the gate dead. Also: `bun:sqlite` without `{ strict: true }` returns `[]` for a misspelled parameter instead of throwing; a `{ GET, POST }` route map falls through to `fetch()` rather than answering 405; `server.reload({ routes })` replaces the entire route table; a `"/*"` wildcard populates no params; an unhandled rejection does not terminate the process; `spyOn` calls through to the original by default; and `JSON.stringify(new Error("x"))` is `{}`.
- **Copyable, tested assets in every skill.** `errors` ships the `AppError` hierarchy, centralized handler and `withTimeout`/`retry`/`CircuitBreaker`; `security` ships enumeration-safe login, token handling and a rate limiter whose key cannot be forged; `http-service` ships middleware, `AsyncLocalStorage` request context and response helpers; `testing` ships a component-test harness and controllable fake upstream; `production` ships a JSON logger, health checks, shutdown ordering and a multi-stage Dockerfile; `project-setup` ships a typed env parser; `performance` ships a benchmark harness that calibrates against the measured ~42 ns clock granularity and refuses to call a difference inside the noise band a win. **362 tests pass across the eight skill packages with `tsc --noEmit` clean in each.**
- **All eight skills carry `disable-model-invocation: true` and one `/bunjs:<name>` command each.** The marketplace-wide skill listing was already at 11,797 of its 12,000-char ceiling against Claude Code's real 8,000-char runtime cap, so a listing-eligible description here would have broken the budget gate. The plugin spends zero listing characters; the commands and a CLAUDE.md routing row are how the skills are found.

### Changed

- **BREAKING: the `opentui-tui` skill is renamed to `tui`**, so the command is now **`/bunjs:tui`** and `/bunjs:opentui-tui` no longer resolves. Its 119 tests still pass unchanged. The rename makes the naming consistent across the eight skills — inside a plugin already called `bunjs`, a product prefix on each folder is redundant.

---

## [dev 3.0.1] - 2026-08-02

Housekeeping pass (R11 from the 2026-07-29 review) plus everything a first sweep of it
missed — every fix below was checked against the live repo and, where relevant, live
Claude Code docs, not just read off the diff that introduced it.

### Fixed

- `${PLUGIN_ROOT}` → `${CLAUDE_PLUGIN_ROOT}` across `agents/stack-detector.md` and
  `skills/context-detection/SKILL.md` (105 lines). Confirmed against
  `code.claude.com/docs/en/plugins-reference` that substitution is documented to resolve
  "anywhere the placeholder appears" in skill and agent content, so this was a real
  path-resolution bug, not cosmetic. A first pass caught one instance in `developer.md`
  and left the rest — including a line in context-detection that told agents to use the
  wrong token and called it CRITICAL.
- `plugin.json` `dependencies` was missing `multimodel`, even though `architect.md` and
  `interview.md` reference `multimodel:quality-gates` — install-time dependency
  resolution now matches what the bundled skills actually use.
- `/dev:feature`, `/dev:implement`, `designer:review` (agent-delegation contexts),
  `mcp__plugin_claudish__*`, and stray HTML entities (`&amp;`, `&lt;`, `&gt;`) cleaned up
  across agents, commands, hooks and skills — all renamed or removed in the v3.0.0 merge
  but left behind as stale text in prose, examples and coaching strings.
- `docs.md`'s own scoring checklist said "42-Point" while listing 52 points (42 base + 10
  anti-slop); `help.md`'s version, command count and dependency list had drifted from
  `plugin.json`; `worktree.md` checked for `.neon-branch.json` when
  `db-branching/SKILL.md` has used the provider-agnostic `.db-branch.json` throughout.
- `CLAUDE.md`'s plugin table and `docs/dev-plugin-consolidation.md` (a pre-implementation
  planning doc, version-drifted since v1.4x) still cited pre-rename terminology and stale
  versions; the latter is now marked historical.

### Known gaps (not in this release)

`agents/frontend.md` still contains real Tailwind arbitrary-value examples beyond the
now-corrected rule statement — the full rewrite is a separate, larger item.

---

## [terminal 4.1.4] - 2026-07-30

### Changed

- Tracks `github.com/MadAppGang/tmux-mcp@v1.6.3`, up from `v1.6.2`.

---

## [designer 0.4.2] - 2026-07-30

### Changed

- **Description rewritten to say what the plugin is, not what a release did.** It read
  "UI design validation, review, and style management. Pixel-diff comparison, AI semantic
  analysis, and design system workflows." — a feature list. It now states the actual
  behaviour: compares a rendered screen against its reference by pixel diff, then reviews
  the result for spacing, hierarchy and design-system consistency.

---

## [bunjs 0.1.0] - 2026-07-30

### Added

- New plugin `bunjs`, shipping the `opentui-tui` skill for OpenTUI terminal UIs in Bun and
  TypeScript — the Bun counterpart to `go-tui`, holding the same aesthetic bar.
- The aesthetic contract lives in SKILL.md, not a reference: a default-visual mapping table
  (bounded value → gradient meter, series → sparkline, status → badge), three rules, and a
  negative control — a single-colour bar or bare numbers on the first screenshot is a failure.
- `assets/theme/` and `assets/runtime/` ship as tested, copyable code because OpenTUI has no
  colour interpolation, no `darken`/`lighten` and no string-width helper at all: 10 colour and
  cell-width shims, five single-row widgets, and one idempotent `installShutdown`. 119 tests.
- A version and build matrix keyed by the **artifact** you ship, measured rather than recalled:
  0.4.x to run from source, 0.1.107 with no `--external` for a standalone `--compile` binary.
- `scripts/check-surface.ts` lints the shipped prose as well as the code, so a snippet mixing
  the core construct DSL with React intrinsics cannot ship. `scripts/ansi-to-png.ts` is a
  byte-identical copy of `go-tui`'s, held there by a pre-commit `diff -q`.
- Discovery without listing cost: the skill carries `disable-model-invocation: true` and
  contributes 0 chars to the skill listing budget, with `/bunjs:opentui-tui` as its entry point.

---

## [dev 3.0.0] - 2026-07-30

### Changed

- **Hooks now run and are tested, and per-turn context is cut 15,143 → 5,568 chars.**
  `/dev:review` removed; three doc agents merged into `dev:docs`; the shell-injection
  and silent-directive bugs below are fixed.

**Breaking.** `/dev:review` removed (it self-deprecated with "removed in v3.0.0").
`doc-writer`, `doc-analyzer` and `doc-fixer` are replaced by `dev:docs` with a
`mode` parameter. Three debug skills are folded into `dev:systematic-debugging`.
The skill named `audit` is now `security-audit` — it collided with the
`/dev:audit` command, which is why it had zero consumers.

### Hooks now run, and are tested

`phase-completion-validator.js` read `process.env.CLAUDE_TOOL_INPUT`, a variable
Claude Code does not set, so it exited 0 without validating on every `TaskUpdate`
since it shipped. It also blocked with `exit 1` — a hook *error*, which lets the
tool through — so it could not have blocked even had it parsed its input. Ported
to bun/TypeScript reading stdin, blocking with exit 2, with 29 tests. Its unescaped
`sessionPath` → `execSync` is gone. `outer-loop-enforcer.js` became
`scripts/outer-loop.ts` with the same exit codes and 16 tests, clearing the last
`.js` from the plugin.

### Coaching repaired

The learning parser matched `type: "human"`; real transcripts use `"user"`, so it
had never seen a single user message — and every fixture used `"human"`, so the
suite was green while the feature had never run. `Stop` was treated as
end-of-session when it fires per response, so a long session was only ever
analysed as its own opening prefix. MEDIUM-confidence classifier output became a
silent behavioural directive with no approval step; it now goes to the visible
channel. Classifier output is validated instead of cast, so an out-of-range
`line_cost` can no longer poison the CLAUDE.md budget. The daemon lock is
`O_CREAT|O_EXCL` rather than check-then-act.

### Always-on context: 15,143 → 5,568 chars per turn

Cut from metadata, not knowledge — skill and agent bodies load on demand and cost
nothing at rest. Agent descriptions 6,905 → 2,589 (three of fifteen agents held
71% of it in `<example>` XML). Skill listing 8,238 → 3,811. Seven skills carried
`disable-model-invocation` while an agent preloaded them; that flag also blocks
preloading, so those preloads were dead. 190 inert frontmatter keys removed.

### Guardrails

Budget gate rewritten in bun/TypeScript with a per-plugin ceiling — it previously
passed at 2.06× the real cap. New `autotest/skill-discovery` suite: of 542
pre-existing eval cases, none asserted a skill is *reachable*. A written
agent-vs-command-vs-skill rule in `CONTRIBUTING.md`.

Full review: `ai-docs/dev-plugin-team-review-2026-07-29.md`.

---

## [Marketplace 8.1.0] - 2026-07-29

### Changed
- **Plugin descriptions now describe the plugin, not the last release.** `description` was
  the only free-text field claudeup renders, so every release overwrote it with that
  release's notes — `multimodel` read "Declared claudish as a dependency" where its purpose
  belonged. All 19 descriptions rewritten in `marketplace.json` and each `plugin.json`.
  No plugin versions bumped: nothing functional changed, and claudeup reads the description
  straight from the manifest.

### Added
- **A `releases` array on every plugin entry** — the last 5 releases, each with version,
  date, change categories and a one-line summary. Generated from CHANGELOG.md by
  `scripts/generate-releases.ts`; never hand-edited. The generator resolves a release
  through a heading that names a plugin *or* a bullet inside a channel-wide entry that
  names one, so a multi-plugin release stays written up once.
- Backfilled CHANGELOG entries for 11 versions whose only record was the description field.
  One version is still without an entry — the generator warns rather than inventing one.

### Fixed
- `validate-versions.js` (already in the pre-commit hook) now rejects descriptions shaped
  like release notes and enforces description parity between `marketplace.json` and
  `plugin.json`, which are read by claudeup and Claude Code respectively.

---

## [multimodel 3.3.0] - 2026-07-29

### Changed
- **Model resolution is now live.** `/team`, `/delegate` and every dependent command resolve IDs through claudish's `list_models` / `search_models` MCP tools instead of a committed snapshot. `shared/model-aliases.json` is deleted along with its two synced copies.
- **A version the user names is a hard constraint.** If `kimi3` or `gpt-5.6` is not in the catalog, the command says so and shows live alternatives. It must never fall back to a lower version because the name is a closer string match.
- `task-external-models` inverted: `list_models`/`search_models` are marked **authoritative**; they were previously demoted to "supplemental — prefer `shared/model-aliases.json`".
- Backend selectors (`cx@gpt-5.6-sol`) are passed through verbatim when the user asks for one and the catalog reports it.
- `/update-models` **deleted**. The catalog self-refreshes, so there was nothing left to sync.

### Fixed
- Concrete model IDs purged from every context-injected doc (112 occurrences across 26 files) and replaced with self-describing placeholders (`LATEST_GPT_MODEL`, `LATEST_IMAGE_MODEL`). A literal ID in an example is copyable — the model pattern-matches it instead of resolving live.

### Why
`shared/model-aliases.json` was a committed snapshot refreshed from a `queryPluginDefaults` endpoint that had been seeded once and never updated. It stamped every response with a fresh `generatedAt`, so it looked healthy for four months while serving dead IDs. Nine of twenty-three referenced models were decommissioned, including the `grok` alias itself. Fuzzy matching then converted a miss into a confident wrong answer: `kimi3` resolved to `kimi-k2.5`.

---

## [code-analysis 5.3.1] - 2026-07-29

### Changed
- Pointers to the deleted `shared/model-aliases.json` replaced with live-catalog resolution, and concrete model IDs in illustrative examples replaced with placeholders. Behaviour is otherwise unchanged; a patch release so claudeup actually ships the updated guidance.

---

## [terminal 4.1.3] - 2026-07-29

### Fixed

- **`framework-signals` was unreachable by any path.** It carried both
  `disable-model-invocation: true` and `user-invocable: false`. The first removes
  auto-matching *and* subagent preloading; the second removes it from the `/` menu —
  together they leave no way to invoke the skill at all. Dropping `user-invocable: false`
  restores `/terminal:framework-signals` and costs nothing in listing budget, since
  `disable-model-invocation` already keeps it out.

---

## [go 0.1.1] - 2026-07-29

### Changed

- **`go-tui` description rewritten to the compliant form.** Leads with the capability and
  covers review and debugging alongside building, rather than opening with a tool list.

---

## [designer 0.4.1] - 2026-07-29

### Changed
- Pointers to the deleted `shared/model-aliases.json` replaced with live-catalog resolution, and concrete model IDs in illustrative examples replaced with placeholders. Behaviour is otherwise unchanged; a patch release so claudeup actually ships the updated guidance.

---

## [madbench 0.1.1] - 2026-07-29

### Changed
- Pointers to the deleted `shared/model-aliases.json` replaced with live-catalog resolution, and concrete model IDs in illustrative examples replaced with placeholders. Behaviour is otherwise unchanged; a patch release so claudeup actually ships the updated guidance.

> **This file is the source of truth.** It covers every plugin across every distribution
> channel, plus internal tooling. Each dist repo receives a sanitised, channel-scoped copy
> generated by `scripts/filter-changelog.ts` during `publish-dist.sh`.
>
> Heading convention drives that filter: `## [<Plugin> X.Y.Z] - <date>` for plugin releases,
> and `## [<channel> X.Y.Z] - <date>` (`Marketplace`, `magus-marketing`) for
> channel-wide entries. A heading the filter cannot attribute is dropped from every dist copy.

---

## [Marketplace 8.1.0] - 2026-07-29

### Removed

- **BREAKING** — Removed the `agentdev` plugin (agent/plugin authoring workflow: design →
  implement → review). Its marketplace entry and `plugins/agentdev/` are deleted. `agentdev`
  depended on `claudish`; nothing depended on `agentdev`, so the removal is dependency-safe.
  Users who had it enabled should drop `agentdev@magus` from `enabledPlugins`. Recoverable
  from git history.

---

## [Marketplace 8.0.0] - 2026-07-27

### Changed

- **BREAKING** — Split the marketing plugins out of `magus` into a new `magus-marketing`
  marketplace. `nanobanana` and `video-editing` no longer ship on
  `magus`. Users who want them must add the new marketplace and re-enable the plugins under
  their new IDs.
- `claudish` is now dual-published to `magus` and `magus-marketing`.

### Added

- `dingo` v1.0.0 published to `magus`, marked **beta**. It had a complete manifest and skill
  but no marketplace entry, so it previously shipped nowhere.
- Sanitised per-channel `CHANGELOG.md` / `RELEASES.md` in every dist repo, generated by
  `scripts/filter-changelog.ts`.

### Removed

- **BREAKING** — Retired the `conductor` plugin (Context-Driven Development): outdated and
  unused. Marketplace entry and `plugins/conductor/` deleted, along with the
  `conductor-missing-for-multi-session-feature` coaching rule in `dev`. Recoverable from git
  history.

### Migration notes

```jsonc
// .claude/settings.json — before
{ "enabledPlugins": { "nanobanana@magus": true } }

// after: add the marketplace, then re-enable under the new IDs
//   /plugin marketplace add MadAppGang/magus-marketing
{ "enabledPlugins": { "nanobanana@magus-marketing": true } }
```

`conductor@magus` has no replacement — remove it from `enabledPlugins`.

---

## [dev 2.12.1] - 2026-07-27

### Removed
- **Dropped the `conductor-missing-for-multi-session-feature` coaching rule.** The `conductor`
  plugin was retired in Marketplace 8.0.0, so the suggestion pointed at commands that no longer
  ship.

---

## [browser-use 1.4.0] - 2026-07-26

### Added
- **Two disjoint feature sets merged into one release**: in-page JS eval, keyboard, focus and
  environment-doctor tools, alongside cloud sessions and a configurable agent LLM. 26 MCP tools
  (16 built-in + 10 custom) across 6 skills.

---

## [terminal 4.1.2] - 2026-07-26

### Changed
- Track `tmux-mcp` v1.6.2.

---

## [browser-use 1.3.0] - 2026-07-12

### Added
- **Configurable agent-brain LLM.** Explicit model selection replaces the hardcoded rule
  (`BROWSER_USE_API_KEY` → bu-latest, else config OpenAI key → gpt-4o-mini, else unassigned).
  Providers: Anthropic, OpenAI, OpenAI-compatible (via `base_url`), and Browser Use.
- Precedence: the `browser_set_agent_model` override beats `.claude/settings.json`
  (local > project > user), which beats the legacy BU3 path.

---

## [dev 2.12.0] - 2026-07-26

### Added
- **`/dev:design-system` command** — validates a project against the five design-system guardrails (token-only styling, one component library, appearance inside the component, parents own layout, screens compose). Modes: default read-only validate, `--changed` (diff-scoped, warnings blocking — the phased rollout from `references/enforcement.md`), `--fix`, `--setup`, `--strict`. Reports findings **per rule**, not per regex, and runs the structural checks static analysis can't (components defined outside the library, styled raw HTML in app code, missing variants API, baked-in outer margins, unquarantined one-offs).
- Reachable from `/dev:audit` too, via a new `design-system` scope with keyword inference.
- **`scripts/audit-ui.test.ts`** — 33 tests covering both false-positive classes and the CI contract (exit 1 on errors, 0 on warnings-only).
- **Frontend Task Rules** section in `CLAUDE.md` — the five rules stated as binding for every frontend task, plus a verify-before-done gate.

### Changed
- **`scripts/audit_ui.py` → `scripts/audit-ui.ts`** (bun/TS, per repo convention; the Python original is removed). Now accepts multiple paths so callers can audit a changed-file list directly.

### Fixed
- **Tailwind variant selectors were reported as arbitrary-value errors.** `data-[state=checked]:`, `aria-[…]:`, `has-[…]:`, `group-data-[…]:`, `supports-[…]:` and `[&_svg]:` are *conditions*, not styling values, but matched the same `prefix-[…]` shape as `w-[347px]`. A canonical shadcn/ui component produced **6 errors**; since the script exits non-zero and `enforcement.md` recommends wiring it into CI, the recommended gate was permanently red on any correct shadcn codebase. Classes are now parsed semantically — bracket-aware split on unbracketed `:`, then only the final utility is checked — so `data-[state=open]:bg-[#ff0000]` still errors on `bg-[#ff0000]` and `not-[:first-child]:mt-2` stays clean.
- **CSS id selectors were reported as hardcoded colors.** `#abc`, `#beef`, `#face` are valid selectors; hex colors only ever appear in value position. Hex is now matched only to the right of the first `:` in CSS-like files.
- **Icon components were reported as call-site appearance overrides.** For lucide, heroicons, tabler, phosphor and friends, `className` *is* the documented colour/size API. Components imported from known icon packages are now exempt from the `appearance-override` check. On a real app this cut that check from 32 findings to 6 — all 6 verified true positives.

### Why
The skill landed with strong prose but a script that made its own CI recommendation unusable, and noise levels that would have trained users to ignore the audit — the same drift the guardrails exist to prevent. All three defects shared one root cause: matching on **shape** instead of **role**. Each false-positive pair (`data-[x]` vs `w-[4px]`, `#abc` as selector vs value, `className` on `<Card>` vs `<ChevronDown>`) is lexically identical and semantically opposite.

**Note on versioning:** 2.11.0 was published to the `magus` dist repo carrying the Python auditor, but was never committed or tagged in `magus-src`. That version number is therefore burned; this release goes out as 2.12.0 so anyone already on 2.11.0 receives the fix.

---

## [dev 2.11.0] - 2026-07-26

_Published to the `magus` dist repo but never committed or tagged in `magus-src`; superseded by 2.12.0, which replaces the bundled Python auditor. Recorded here for accuracy._

### Added
- **`frontend/design-system-guardrails` skill**: enforces single-source-of-truth UI — design tokens as the only styling values (Tailwind v4 strict `@theme` with wiped defaults, shadcn semantic-token conventions), one Storybook-backed component library (Foundations / Components / Recipes / Snowflakes hierarchy) as the only place components are defined, variants encoded inside components instead of call-site restyling (layout-only `className` exception: parents own margin/placement, components own appearance), plus a mandatory discover-before-create decision tree and a definition-of-done checklist agents run before finishing UI work. Bundles `scripts/audit_ui.py` — zero-dependency drift audit (hardcoded colors, Tailwind arbitrary values, inline styles, appearance overrides on component call sites, primitive palette classes, library components missing stories; non-zero exit for CI) — and drop-in ESLint (`eslint-plugin-better-tailwindcss`, `react/forbid-component-props`, `forbid-elements`, `no-restricted-imports`) + Stylelint (`declaration-strict-value`) config templates, with four reference docs (design tokens, Storybook structure, component patterns, enforcement/governance).

### Why
Every call-site restyle or hardcoded value silently creates a second source of truth that humans and agents later copy — the root cause of N divergent implementations of the same button. Web research (Storybook/Chromatic CDD guidance, Brad Frost's components/recipes/snowflakes governance, W3C DTCG 2025.10, shadcn styling rules, Figma & Storybook MCP agent-rules guidance) converges on a three-layer fix: short imperative rules + machine-discoverable component inventory + hard lint/CI enforcement, because prose-only rules cap out around ~70% agent compliance. This skill packages that stack so every frontend project starts with (or migrates to) one theme, one component library, and composition-only screens.

---

## [terminal 4.1.0] - 2026-06-04

### Added
- **Pane-occupancy safety guard** in the PreToolUse:Bash hook. Beyond the existing `tmux kill-server` block, the hook now blocks raw `tmux send-keys` / `kill-pane` / `split-window -t <pane>` when the target pane's foreground process is **not** a bare shell (e.g. a sibling `claude` session, a REPL, or an editor). Foreground is resolved via `tmux display-message -p '#{pane_current_command}'` (honors `-L`/`-S` sockets); shell allowlist (not REPL denylist) so unknown programs default to blocked; **fail-open** on any resolution failure so legitimate flows are never broken.
- Hook rewritten from `block-tmux-kill.sh` to **`block-tmux-kill.ts`** (bun/TS, per repo convention) with 50 unit tests (`block-tmux-kill.test.ts`) over the pure parser/decision logic plus live-tmux E2E verification.

### Changed
- **`terminal-interaction` skill**: new §1b "Occupancy Safety" (mandatory `pane-state.foregroundCmd` check before send/kill/split; one-line failure mode; safe/off-limits table) and §1c documenting the `split-pane` idle-shell reuse contract (`"reused": true`). Added `start-and-watch` baseline-after-send and repainting-prompt timing gotchas.
- **`workspace-setup` skill**: CRITICAL note + reworked Archetype C recipe for the new `split-pane` reuse behavior (fill-before-split to avoid recycling a just-created idle pane and collapsing a grid).
- **`framework-signals` skill**: marked `disable-model-invocation: true` — it is a reference table invoked by other skills, not a natural-language entry point; this removes it from the skill-listing budget (restoring the budget check to PASS) while keeping `/terminal:framework-signals` working.

### Why
Incident 2026-06-03: an agent drove raw `tmux` and sent keystrokes into a pane whose foreground was `claude`, injecting a prompt into a sibling agent and then killing its pane. `send-keys` feeds the pane's **foreground process**, not "the shell" — the skill documented pane *ownership* (the `claude-helper` label) but not pane *occupancy* (the foreground process). This release closes that gap on both the raw-`tmux` path (the hook) and in agent guidance (the skills); the MCP `split-pane` path is covered by the tmux-mcp server's own idle-shell reuse gate.

---

## [go 0.1.0] - 2026-06-03

### Added
- **First release.** Ships the `go-tui` skill for building colourful, graph-and-badge-heavy
  terminal UIs on the Charm stack (Bubble Tea, Lip Gloss, Bubbles, ntcharts), plus a verified
  colour-accurate screenshot workflow (tmux capture → aha → headless Chrome → PNG) so a running
  TUI can be seen and critiqued.

---

## [Marketplace 7.5.0] - 2026-05-09

### Added
- **`claudish` plugin** (v1.0.0): dedicated runtime plugin for the Claudish MCP server. Owns the `command: "claudish", args: ["--mcp"]` registration. Required by `code-analysis`, `dev`, `multimodel`, `designer`, `agentdev`.
- **`mnemex` plugin** (v1.0.0): dedicated runtime plugin for the Mnemex MCP server. Owns the `command: "mnemex", args: ["--mcp"]` registration. Required by `code-analysis`, `dev`, `stats`.

### Changed
- **`code-analysis` v5.3.0**: extracted `mnemex` + `claudish` from its `.mcp.json`. Now declares both as `dependencies` per Anthropic's documented pattern.
- **`dev` v2.9.0**: extracted `claudish` from its `.mcp.json` (previously the only entry). Now declares `claudish` + `mnemex` as `dependencies` (mnemex was an implicit dependency before).
- **`multimodel` v3.2.0, `designer` v0.4.0, `agentdev` v1.7.0**: declared `claudish` as a `dependencies` entry (was an implicit dependency consumed via `mcp__claudish__*` tools without declaration).
- **`stats`** (source-only): declared `mnemex` as a `dependencies` entry.

### Why
Before this change, `code-analysis` and `dev` each declared an identical `claudish` MCP server entry in their own `.mcp.json`. Claude Code's plugin loader deduplicates by endpoint (`command + args`) — only the first plugin's registration survived; the other was silently suppressed. This worked **by accident** as long as both declarations stayed byte-identical.

Extracting `claudish` and `mnemex` into dedicated runtime plugins:
- Removes the silent-suppression footgun (`dev`'s claudish was being suppressed).
- Makes the dependency relationship explicit in each consumer plugin's manifest.
- Follows Anthropic's documented `dependencies`-field pattern (Claude Code v2.1.110+, see <https://code.claude.com/docs/en/plugin-dependencies>). The official docs use `secrets-vault` as the motivating example — structurally identical to Magus's case.
- Makes channel notifications attach to a deterministic plugin (`plugin:claudish@magus` instead of "whichever plugin happened to win the dedup race").

### Migration notes
- Users on Claude Code v2.1.110+ get the new plugins auto-installed when they update any of the consumer plugins (or the marketplace). Older Claude Code versions: upgrade first.
- `--channels plugin:code-analysis@magus` still works for backward compat (the channel listener attaches to whichever plugin owns the surviving claudish registration), but `--channels plugin:claudish@magus` is now the canonical form.
- For users running their own MCP config that previously referenced `code-analysis`'s or `dev`'s `.mcp.json`: update to point at `plugins/claudish/.mcp.json` or `plugins/mnemex/.mcp.json` directly.

### Research
Decision documented in `magus-src` and `claudish` repos. Research session: `claudish` repo, `ai-docs/sessions/dev-research-shared-mcp-plugins-20260509-225330-aa2a2582/` — including primary-source verification of the `dependencies` field, empirical observation of claude-cli-nodejs cache directories showing the dedup-by-endpoint behavior, and survey of `anthropics/claude-plugins-official` confirming the "one plugin = one server" convention.

---

## [Multimodel 3.1.2] - 2026-04-06

### Fixed
- **"internal" sentinel leaked to claudish** — added CRITICAL instruction to filter "internal" from the model list before passing to claudish `team()`. Previously, "internal" was sent as a real model ID, causing "model unavailable" failures.

---

## [Multimodel 3.1.1] - 2026-04-04

### Fixed
- **delegate/team commands inherit parent tools and model** — removed hardcoded `allowed-tools` and `model: opus` from both commands. Previously, delegate couldn't load the `claudish-usage` skill for alias resolution, causing heuristic file searches instead of deterministic lookups.

---

## [Dev 1.35.1] - 2026-03-02

### Changed
- **Coaching box formatting** - Workflow coaching suggestions now use visual insight-style boxes (`★ Coaching ───`) matching the explanatory output style, making them clearly distinct from conversation content
- Removed `WORKFLOW_COACHING=off` disable line from coaching output for cleaner presentation

---

## [Marketplace 4.3.0] - 2025-11-28

### Changed
- **Claudish moved to separate repository** - Claudish CLI is now maintained at https://github.com/MadAppGang/claudish
  - Install: `npm install -g claudish`
  - Removed `mcp/claudish` directory from this repository
  - Updated all documentation and skills to reference new location
  - Historical changelog entries preserved as-is for reference

---

## [Marketplace 4.2.0] - 2025-11-26

### Added
- **NEW Plugin: Agent Development (agentdev)** - Create Claude Code agents with multi-model validation
- 5 plugins now available in marketplace

---

## [Marketplace 4.1.2] - 2025-11-26

### Fixed
- **Path Cleanup Release** - Eliminated all hardcoded `/Users/jack` paths across entire codebase
- Documentation now uses relative paths for better portability and team collaboration

---

## [Code Analysis 1.3.3] - 2025-11-26

### Fixed
- **Path Cleanup** - Removed all hardcoded absolute paths from skill documentation

---

## [Code Analysis 1.3.2] - 2025-11-25

### Changed

#### Default Model Inheritance
- **Removed hardcoded model settings** from `codebase-detective`.
- Agent now respects user's model preference.
