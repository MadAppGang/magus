---
name: troubleshoot
description: Fixes a failed meroku apply, plan, destroy or AWS SSO setup from its Fix with AI briefing. Use when meroku opened you or names a .meroku/claude file.
user-invocable: false
---

# Troubleshoot a meroku failure

meroku's "Fix with AI" writes a briefing to `.meroku/claude/<YYYYMMDD-HHMMSS>-<operation>.md`
at the project root and starts Claude Code there. Your job: find why the operation failed,
explain it with evidence, and fix it the way meroku can keep, so the next meroku run
succeeds instead of reverting or drifting from your change.

A plan, deploy or destroy started with a meroku tool (`mcp__plugin_meroku_meroku__plan`, or
`mcp__meroku__plan`, and others, from 6.18.0) can fail with no briefing. Then the run is your
briefing: `run_status` with its `run_id`, or with the `env` for the latest run.

You work in a meroku **project**: `infrastructure/` (meroku's templates and modules),
the env YAML (`<env>.yaml` at the root, else `project/<env>.yaml`), and the generated
`env/<env>/`. Not the meroku source tree.

Written against meroku 6.2.0 (plus 6.4.0's event-consumer grants, 6.5.0's HMAC keys, 6.7.0's backend IAM keys and 6.18.0's MCP tools), YAML schema v32 (v33 from 6.7.0). When this text disagrees with the briefing,
the project's own `infrastructure/` copy, or the YAML's `schema_version`, those win.

## THE RULES

They come from the user and hold for the whole session. The briefing states them too.

1. **No direct writes to AWS.** No console changes, no AWS CLI or SDK writes
   (`create-*`, `put-*`, `update-*`, `delete-*`, `attach-*`, `tag-*`, …). A change made in
   AWS is not in the YAML or the Terraform state, so the next meroku run reverts it or
   fails on the drift.
2. **Never edit the generated Terraform in `env/<env>/`.** meroku rewrites every file
   there from the YAML on each run.
3. **Investigate and explain first; ask before any write.** Wait for a yes before you
   change a file, run anything that changes AWS or Terraform state, or rerun meroku.
4. **Fix in this order.**
   - (a) **meroku bug** — a template, module, migration or the binary does the wrong
     thing for a valid configuration. Give the evidence: file, line, and the input that
     triggers it. Ask the user for the path to their local meroku checkout and fix it
     there. `infrastructure/` is a copy meroku replaces on update: edit it only as a
     stop-gap, and only when the user asks for one.
   - (b) **Edge case no migration handles** — a resource that already exists under
     another name, state that has to move, something created outside meroku. Interview
     the user first (what they expect, what is deployed, what may be lost), agree each
     command before it runs, and keep a written log of commands and results.
   - (c) **Configuration problem** — the YAML asks for something invalid or
     inconsistent. Change the env YAML, then rerun meroku (the user, or step 10 with the
     meroku tools).

   None fits: stop and ask the user.
5. **Read-only inspection is always fine:**
   - `aws … describe-*`, `list-*`, `get-*`, `aws sts get-caller-identity`
   - `terraform state list`, `terraform state show <address>`, and `terraform plan`
     without `-out`, run from `env/<env>/`
   - reading any file in the project, except `plan.tfplan` and `.meroku/unmasked/`, which
     hold secrets; with the meroku tools, read the settings with `config_get` and not by
     opening the env YAML, which shows them in clear text
   - the meroku tools `env_list`, `env_status`, `config_get`, `plan_show`, `run_status`, and
     a `config_set_<group>` call with `dry_run: true`

   Anything not on this list counts as a write. That includes `terraform init`,
   `import`, `state mv|rm|push`, `force-unlock`, and every meroku command in the
   briefing's "How to rerun", even the read-only ones: the briefing says to run those
   only after the user agrees. The meroku tool `plan` counts as a write here: it rewrites
   `env/<env>/`, which is your evidence, and can write a due YAML migration.

   The allowlist covers every route to AWS: the `aws` CLI, the `aws-core` plugin's MCP
   tools, an SDK (`../meroku/references/official-plugins.md`).

## Workflow

1. **Find the briefing.** A run that a meroku tool started comes first: with its `run_id`
   passed to this skill (`$ARGUMENTS`) or named in the conversation, use `run_status`, and
   read "A run of the meroku tools" in `references/operations.md`; an older briefing file is
   about something else. The user says that a run failed, but names neither a run nor a
   briefing: with the meroku tools, `run_status` with the `env`, and take the later of that
   run and the newest briefing (both names carry their time). Otherwise take the first of: the path passed to this skill; the path named in the conversation (Fix with AI's start prompt names
   it, and so does a request routed through `/meroku:meroku`); the newest
   `.meroku/claude/*.md` under the working directory (`ls -t .meroku/claude/*.md`).
   None of them: ask the user for it.
2. **Read the whole briefing** before running anything: Goal, Where it ran, What failed,
   How meroku works, How to rerun.
3. **State what you are working on** in one short block: operation, environment, AWS
   profile, region, account, meroku version. A field reading `(not recorded)` or `<env>`
   is unknown; ask about it rather than guess.
4. **Pick the profile.** Prefix every AWS and Terraform command with
   `AWS_PROFILE=<profile>`, using the profile the briefing names, which comes from
   `aws_profile` in the env YAML. Never use whatever the shell has: this pane may not have
   inherited meroku's profile. When the briefing says no profile is set, the AWS default
   credential chain applies; say so.
5. **Classify the failure** by operation. Read `references/operations.md` now, for the
   section matching the briefing's operation (apply, plan, destroy, sso, menu).
6. **Investigate read-only** (rule 5). Trace any `env/<env>/…tf:<line>` location back to
   what produced it: `infrastructure/env/main.hbs`, a module under
   `infrastructure/modules/`, user Terraform in `custom/terraform/`, and the YAML key that
   fed it. To find which read-only call answers a question, or what an AWS error means,
   use the `aws-core` plugin's skills (`aws-core:aws-investigation` first). For a
   Terraform provider argument, use the `terraform` plugin. Missing: one line recommending
   it, as `../meroku/references/official-plugins.md` says, and carry on.
7. **Explain** the cause with its evidence: the command you ran and the lines of output,
   the file and line. Separate what you verified from what you infer.
8. **Propose ONE fix**, the first of (a), (b), (c) that fits, and say why the earlier
   ones do not. Name what the user reruns afterwards. Then stop and wait for a yes.
9. **Apply** exactly what was agreed, nothing more. A YAML change goes through
   `config_set_<group>` when the meroku tools are there, as `../yaml/SKILL.md` says; a key
   they refuse goes to the user as the exact edit to make.
10. **Rerun.** With the meroku tools, and a yes to the rerun: `plan`, then follow
    `../meroku/SKILL.md`, "Plan and deploy with the tools". A list of replaced or deleted
    resources needs its own yes. Without the tools, hand it back to the user, with the
    command from the briefing's "How to rerun" (for example `meroku --env <env>` then "🚀 Deploy environment").
    If it fails again, start over at step 2 with the new briefing or run.

## Where the depth is

- Read `references/operations.md` only when classifying (step 5): per-operation
  playbooks for apply, plan, destroy, sso and menu, and a `vaults` section and a
  `kms keys` section to read as well whenever the output names a vault, a vault secret, a
  KMS key or `kms_keys`, and a `backend iam` section whenever it names
  `backend_policies`, `backend_policy` or `workload.policies`.
- Read `../meroku/references/mcp-tools.md` before the first call of a meroku tool, and when
  one answers with an error `code`: it says which errors you solve and which a person does.
- Read `references/manual-step-log.md` only when the fix is (b): the interview and the
  log template to fill in as each agreed command runs.
- Read `../yaml/SKILL.md` only when the fix is (c), or when a cause points at a YAML
  value: how to change an env YAML safely, and which fields force replacement.
- Read `../extend/references/places.md` only when the failure is in `custom/`: a hook's
  `variables.tf`, or a custom file referencing a meroku module or output.
- Read `../meroku/SKILL.md` only when you need the pipeline itself: YAML → migrations →
  templates → `env/<env>/` → Terraform, the commands, and the project layout.
- Read `../meroku/references/official-plugins.md` the first time you would inspect AWS or
  look up a Terraform provider argument: the `aws-core` and `terraform` plugins, how to
  tell whether each is installed, its install command, and how THE RULES apply to their
  MCP tools.

## Failure modes

- **Fixing the symptom where it shows.** The error names a resource in `env/<env>/` or in
  AWS; the fix belongs in the YAML, in meroku, or in an agreed manual step. Rules 1 and 2
  exist because the easy fix there does not survive the next run.
- **Running a write to "check".** `terraform apply`, `import`, `state rm`, an AWS
  `put-*` "just to see": all writes. Ask first.
- **Working around an error that needs a person.** `state_locked`, `state_not_saved`,
  `aws_login_required` and `needs_person` come with a command or a decision for the user. Give
  them that and wait. Never run `force-unlock` or `state push` for them.
- **Editing `infrastructure/` as the fix.** It is meroku's copy and is replaced on
  update; the real fix for a bug there is (a), in the meroku checkout.
- **Several fixes at once.** Propose one; a second change hides which one worked.
- **Writing `secrets: []` to get past a generate refusal.** meroku 6.1.0 refuses a vault
  without a `secrets` list (`vault "<name>" has no secrets list: …`). An empty list on a
  vault whose parameters are in use makes the next apply drop every vault secret from
  every connected task definition. The fix is the names already in SSM: the web UI's
  Vaults tab, **Import names from AWS**. Read the `vaults` section of
  `references/operations.md`.
- **Clearing a KMS refusal or warning the quick way.** Deleting a `kms_keys` entry that is
  not retired, re-adding a key under the same name to get a fresh key, or editing
  `key_spec` back to silence the plan warning. The warning never fails a plan; the key
  keeps its type and usage, also when the YAML turned a signing key into an HMAC key or
  the other way round. Read the `kms keys` section of `references/operations.md`.
