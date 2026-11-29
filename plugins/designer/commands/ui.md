---
name: ui
description: Designs screens in the project's Storybook from a brief — shadcn library components, a story per state — and verifies every iteration against the designer rules until it passes
argument-hint: "<brief | brief.md> [--screen NAME] [--states a,b] [--viewports WxH,…] [--max-iterations N] [--yes] [--implement] [--review [REFERENCE]] [--claude-design new|<url>] [--verify]"
allowed-tools: Agent, AskUserQuestion, Bash, Read, Write, Glob, Grep, Artifact
---

<user_request>
  $ARGUMENTS
</user_request>

<overview>
  You run the design loop in this session. designer:ui plans and builds, designer:verify
  measures and judges each iteration, the scripts measure. You hold the Storybook lease, ask
  the questions, and make every Artifact call. Every script runs as
  `CLAUDE_PLUGIN_DATA="${CLAUDE_PLUGIN_DATA}" bun "${CLAUDE_PLUGIN_ROOT}/scripts/<script>.ts" …`.
</overview>

<arguments>
  - The brief: text, or a path to a brief file. Required unless `--verify`.
  - `--screen NAME`: the screen to design (default: from the brief).
  - `--states a,b`: the screen states to build (default: from the brief).
  - `--viewports WxH,…`: viewports for screen stories (optional).
  - `--max-iterations N`: fix rounds after the first build (default 3).
  - `--yes`: answer every question with its default and never stop to ask; a question whose
    default is "stop" stops.
  - `--implement`: after PASS, hand the screens to dev:frontend-developer to wire data and
    behaviour, then verify again.
  - `--review [REFERENCE]`: after PASS, run /designer:review on each screen story (against
    REFERENCE when given).
  - `--claude-design new|<url>`: after PASS, publish the library and theme to a Claude Design
    Design System (a new one, or the one at the URL), or pull its edits back first.
  - `--verify`: no design work; verify the whole project once and report.
</arguments>

<workflow>
  <phase number="1" name="Runtime and project">
    <steps>
      <step>`doctor.ts --check`. Exit 2: ask once "designer needs <missing items>; install them
        now?" (with `--yes`, install), then `doctor.ts --fix`. Declined or still missing: stop
        and name the missing items.</step>
      <step>`project.ts detect --project "$PWD"`. Exit 3: say "This project is not set up for
        designer yet: run /designer:create-style init" and stop. Exit 4: say the stack is not
        supported, with the script's reason, and stop.</step>
      <step>`project.ts hints --project "$PWD"`. Print each hint it returns once; it remembers what
        it has shown.</step>
      <step>Make the run directory: `RUN_DIR="${SESSION_PATH:-$PWD/.designer/runs}/designer-ui-$(date -u +%Y%m%dT%H%M%SZ)-$(openssl rand -hex 2)"`,
        absolute, and `mkdir -p` it. When `$PWD/.designer/` did not exist before, write
        `$PWD/.designer/.gitignore` containing `*`.</step>
      <step>`storybook.ts ensure --run "$RUN_DIR" --project "$PWD" --mode dev` → `url` and the
        lease. Dev mode serves every edit live; a static build is made once and would show
        later rounds stale. Exit 2: report the reason and stop. From here on, every exit from this command first runs
        `storybook.ts release --run "$RUN_DIR"`.</step>
      <step>With `--verify`: `project.ts baseline "$RUN_DIR" --project "$PWD"`, then run one
        verification round exactly as Phase 3 lists it (steps 2, 4, 5 and 6), with `CHANGED: all`
        and the same dispatch inputs, `VIEWPORTS:` included when `--viewports` is given. Report
        its findings, release, and stop.</step>
    </steps>
  </phase>

  <phase number="2" name="Plan">
    <steps>
      <step>Dispatch designer:ui (foreground) with:
        ```
        MODE: PLAN
        BRIEF: <the brief or its path>
        PROJECT_DIR: <$PWD>
        RUN_DIR: <RUN_DIR>
        SCREEN: <--screen, if given>
        STATES: <--states, if given>
        VIEWPORTS: <--viewports, if given>
        ```
      </step>
      <step>The agent returned `status: BLOCKED`: relay its reason (an unknown `--screen` names
        the screen), release, and stop; there is no plan to read. Otherwise read
        `RUN_DIR/plan.md` and ask once: "Build this plan? It adds <the planned shadcn items> and
        edits <n> files." Options: build, change (take the user's note, re-plan once), stop.
        With `--yes`: build.</step>
      <step>`project.ts baseline "$RUN_DIR" --project "$PWD" --planned <plan.json files, comma-separated>`.
        Exit 3 means a planned file has uncommitted changes: ask "proceed, or stop so you can
        commit first?" With `--yes`: stop.</step>
    </steps>
  </phase>

  <phase number="3" name="Build and verify">
    <steps>
      <step>Dispatch designer:ui with `MODE: BUILD`, `PLAN: RUN_DIR/plan.json` and the Phase 2
        inputs.</step>
      <step>Each verification round, in this order:
        1. If `RUN_DIR/verify.json` exists, move it to `RUN_DIR/verify-history/<previous round>.json`.
        2. Mint the round's nonce: `ITERATION="<round>-$(openssl rand -hex 4)"` (round 1 is the
           first build).
        3. `CHANGED=$(… project.ts changed "$RUN_DIR" --project "$PWD" --csv)`: one line, the
           changed files comma-separated, or `all`.
        4. Dispatch designer:verify (foreground) with `PROJECT_DIR`, `STORYBOOK_URL`, `CHANGED`,
           `ITERATION`, `RUN_DIR`, `OUTPUT: RUN_DIR/verify.json`, and `VIEWPORTS:` the
           `--viewports` value when given.
        5. `verify.ts --check-current "$RUN_DIR/verify.json" --iteration "$ITERATION" --run "$RUN_DIR"`.
           Exit 1 counts as FAIL "verifier did not complete", whatever the agent said.
        6. The round's verdict is the `verdict` that check printed.</step>
      <step>PASS: go to Phase 4.</step>
      <step>FAIL: when the document's `fingerprint` equals the previous round's, the fix changed
        nothing; ask "the same findings came back twice — continue or stop?" (with `--yes`,
        stop as FAIL). Otherwise, while rounds after the first build stay within
        `--max-iterations`, dispatch designer:ui with `MODE: FIX`,
        `FINDINGS: RUN_DIR/verify.json`, and verify again. Out of rounds: end as FAIL.</step>
    </steps>
  </phase>

  <phase number="4" name="After PASS">
    <steps>
      <step>`--claude-design`: follow <claude_design> below.</step>
      <step>`--implement`: dispatch dev:frontend-developer with the screen components, their
        stories and `RUN_DIR/plan.md`; it wires data and behaviour without changing appearance.
        Then run one more verification round (Phase 3). FAIL here is reported, not looped.</step>
      <step>`--review [REFERENCE]`: run /designer:review for each `Screens/…` story as
        `story:<id>`, against REFERENCE when given, else as a single-screen review.</step>
    </steps>
  </phase>

  <phase number="5" name="Report">
    <steps>
      <step>`storybook.ts release --run "$RUN_DIR"`.</step>
      <step>Report: the verdict and its round count; components reused, added and new; the
        screen stories with their Storybook URLs; open findings from the last `verify.json`
        (rule, where, fix); `RUN_DIR`; and, when they ran, the Claude Design URL, the
        implementation result and the review severities. After a Claude Design publish,
        include the reverted list from step 6 of <claude_design>.</step>
    </steps>
  </phase>
</workflow>

<claude_design>
  Every Artifact call happens here, in this session. A tree is a directory holding `project/`.
  Every read below copies remote files to disk the same way: before writing any of them, run
  `design-link.ts paths --read-dir <the read tree> -- <each path>`, every path after the `--`
  and each one quoted as a single argument, and write each file, with the Write tool, only to
  the `dest` it prints for that path. Any nonzero exit stops the pull and the publish: name
  each `refused` path with its reason and write nothing from that read.

  1. Pull edits first when a URL is given and the project has published to it before
     (`.claude/design-links.json` records it): read each file of the Design System with
     `{action: "read", url, path}` and copy it into `RUN_DIR/read-<k>/project/<path>`, where
     `k` is this pull's round, 1 the first time; build the current project as in step 2 but
     into `RUN_DIR/ds-local`; then
     `design-link.ts parse "$RUN_DIR/read-<k>" --baseline <the recorded snapshot> --out "$RUN_DIR/changes-<k>.json" --local "$RUN_DIR/ds-local" --render`,
     so component edits are measured, not only tokens. Keep the `unread` list it prints: those
     files changed on the page, and any edit in them other than the measured values it lists
     is not interpreted; this publish overwrites those edits too.
     In round 2 or later, then run
     `design-link.ts rebase --first "$RUN_DIR/changes-<k-1>.json" --second "$RUN_DIR/changes-<k>.json" --apply "$RUN_DIR/apply-1.json" … --out "$RUN_DIR/rebase-<k>.json"`,
     with one `--apply` per earlier round that wrote one, in round order, and use its
     `newRemote` and `conflicts` below instead. Entries in `remote` or `conflicts`: show them
     and ask which to apply to the project, saying that any edit not applied is overwritten by
     this publish with the project's value. When the user picks any, dispatch designer:ui with
     `MODE: APPLY`, `CHANGES:` this round's `changes-<k>.json` (round 1) or `rebase-<k>.json`
     and `DECLINED:` the keys left out, move the `RUN_DIR/apply.json` it writes to
     `RUN_DIR/apply-<k>.json`, then run one verification round (Phase 3). FAIL stops the
     publish.
  2. Build: `design-link.ts build --project "$PWD" --out "$RUN_DIR/ds" --title <project name>`,
     adding `--editing code` when the user wants the page read-only (one mode per project).
     Then `design-link.ts check "$RUN_DIR/ds"`; exit 3 stops with its findings.
  3. Before every publish, the first one included, run
     `design-link.ts prepublish "$RUN_DIR/ds" --verify "$RUN_DIR/verify.json" --iteration "$ITERATION" --run "$RUN_DIR" --out "$RUN_DIR/prepublish.json"`.
     When step 1 ran (last round `k`), first read the files once more into `RUN_DIR/read-<k+1>`
     and add `--changes "$RUN_DIR/changes-<k>.json" --read "$RUN_DIR/read-<k+1>"`, plus
     `--apply "$RUN_DIR/apply-<n>.json"` for every round `n` that wrote one, in round order: an
     edit applied in an earlier round is still applied, and leaving its record out lists it as
     reverted. Its `reverted` list names
     every remote edit the project did not take, which this publish overwrites with the code
     value; it never stops the publish. Exit 3 lists each reason in
     `failures`: a `verify.json` failure (not this iteration's annotated PASS) or a project
     file changed after verification measured means run a verification round (Phase 3), then
     build again (step 2); an artifact-version failure means someone edited the page since
     step 1, so start round `k+1` of step 1 with `RUN_DIR/read-<k+1>` as its read. Never
     publish after a non-zero exit.
  4. `new`: create a Design System with one Artifact call carrying the Design System type's
     `type_url` and a `title`. If the tool cannot create one, ask the user to make one with
     `/design` and give its URL, then continue with that URL.
  5. Publish from `RUN_DIR/ds/payload.json`'s `files`:
     `{url, root: "$RUN_DIR/ds", file_path: "$RUN_DIR/ds/project/design-system.json", files: {"project/<path>": "project/<path>", …}}`.
     Batch the files by both limits of one call: at most 255 paths and at most 16 MiB, summing
     each file's `bytes` from `payload.json`; send `project/design-system.json` alone in the
     last call; send each `.d.ts` file as `text/plain`. A refusal naming a file changed since
     your read: re-read it, run step 3 again, and publish once more — once. Any other failed
     call after the first succeeded leaves a partial publish: stop, and report which batches
     landed and which did not.
  6. `design-link.ts record "$RUN_DIR/ds" --project "$PWD" --url <url> --render`, so the next
     pull can measure component edits against this snapshot, and report the URL.
     Under it, list each entry of `RUN_DIR/prepublish.json`'s `reverted` as reverted: a token
     by group, name and theme (`color background, dark`), a component property by ds id,
     story and property (`ds:badge, components-badge--default, border-radius`), with the
     page's value and the published one. Then list each file of step 1's `unread` lists as
     reverted, by path. Say the old values stay in the page's version history.
</claude_design>
