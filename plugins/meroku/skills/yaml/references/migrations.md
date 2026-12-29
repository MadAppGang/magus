# schema_version, migrations and backups

Written against meroku 6.2.0, where the current schema is still v32; 6.7.0 adds v33. The authority is the
meroku that runs: `meroku migrate` with no argument prints the current schema version.
In the project, `infrastructure/app/migrations.go` (when the copy carries it) holds
`CurrentSchemaVersion`, the per-version history in the comment above it, and
`AllMigrations` below it.

## When migrations run

Automatically, every time meroku loads an env YAML for real work: the menu, a deploy,
`meroku generate`, `meroku sync`. Generation migrates before it renders, so a YAML
several versions behind cannot reach the template unmigrated.

Steps, when the file is older than the binary:

1. Read `schema_version`. If it is missing, guess from the keys present (`account_id`
   means v5, `workload.backend_desired_count` v4, `domain.zone_id` v3,
   `postgres.aurora` v2, otherwise v1).
2. Copy the file to `backup/<file>.backup_<YYYYMMDD_HHMMSS>` in a `backup/` directory
   beside it: `backup/` at the project root for `<env>.yaml`, `project/backup/` for
   `project/<env>.yaml`.
3. Apply every migration above that version, in order, then set `schema_version`.
4. Write the file back.

A file already at the current version is not touched. A file at a **higher** version
than the binary is refused: meroku stops with "written by a newer meroku … this file was
not changed". The fix is upgrading meroku (`brew upgrade meroku`), never editing the
number.

When the menu or a `meroku` command migrates, the file is written back from parsed data, so **comments are lost and keys come out
sorted** after a migration. That is expected, not damage. The backup keeps the original.

With the meroku tools (6.18.0), `env_list` shows `migration_pending`. A migration that is due
is written with the first real `config_set_<group>` change, or by `plan`; a `backup` in the
answer is the path of the old file's copy. When it would drop comments, the call fails with
`comments_would_be_lost` and lists them: show the list, and send
`allow_comment_loss: true` only after a yes.

## Commands

| Command | Does |
|---|---|
| `meroku migrate` | prints the current schema version and usage; changes nothing |
| `meroku migrate <path>` | migrates one file, e.g. `dev.yaml` or `project/dev.yaml` |
| `meroku migrate all` | migrates every `*.yaml` in `project/`, or in the current directory when there is no `project/` |

All of them write YAML. Ask before running one.

## What migrations change

Most add a key with a value that keeps today's deployment unchanged. Some do more, and
these are the ones a user may notice in a diff:

| Version | Change |
|---|---|
| v6 | custom VPC fields; removes `az_count`, `create_private_subnets`, `enable_nat_gateway`; older projects keep `use_default_vpc: true` |
| v11 | `host_port` forced to match `container_port` |
| v12 | every postgres boolean written explicitly |
| v23 | `pubsub_appsync.auth_mode: lambda`; `api_key_enabled: true` where AppSync was on, so a live key is not deleted |
| v24 | renames the misspelt `cognito.dashboard_callback_ur_ls` to `dashboard_callback_urls`; the correct key wins when both exist |
| v25, v29 | `container_command` and `backend_container_command` turned from a string into a list |
| v30 | `services[].network_access: full_open` on every existing service; an absent key renders `public` |
| v31 | name-based policy written as flags: `auto_deploy` true only in `dev`, every non-dev target's auto-deploy turned off, `is_prod` for `prod` and `production`, prod's domain settings |
| v32 | an existing `neon:` block gets `owner_role`, `create: false` per database, and `project.pg_version` in create mode; a file with no `neon:` block changes only `schema_version` |
| v33 (6.7.0) | appends the statements of `workload.backend_policies` (never rendered) to `workload.policy`, after the ones already there, and removes the key; an empty one is just removed. The moved statements are granted from the next apply. A `backend_policies` or `policy` that is not a list is left, with a warning, and generate refuses it. `workload.policies` (managed policy ARNs) is not migrated; generate refuses it when non-empty |

meroku 6.0.0 added no migration: its new sections are optional, and absent means off.

meroku 6.1.0 added no migration either. It made `vaults[].secrets` required, and
`meroku generate` refuses a vault without it (`vault "<name>" has no secrets list: …`),
but no migration writes the key, on purpose. The names are the parameters already under
the vault's path in SSM, and a migration reads only the YAML. Writing `secrets: []`
instead would let the next apply drop every vault secret from every connected task
definition. So the key stays absent until the user fills it: the web UI's Vaults tab lists
the names in SSM and imports them (**Import names from AWS**). meroku saving the file keeps
a missing list missing and `[]` as `[]`. Never add `secrets: []` by hand to finish a
migration; read `vaults.md`.

meroku 6.2.0 added no migration either: `kms_keys` is optional, and an absent block
creates no key. 6.5.0's HMAC keys add none: they are new `key_spec` values.

meroku 6.7.0 adds v33. It is the first migration since v32 that changes what AWS grants:
statements that sat in `workload.backend_policies` doing nothing become real backend
permissions at the next apply. Read `dangerous-fields.md`, "Backend IAM keys", before it.

For the full table, read `infrastructure/ai_docs/MIGRATIONS.md` in the project, when present.

## The binary and infrastructure/ must agree

The binary migrates the YAML; `infrastructure/` renders it. `meroku generate` refuses
when `infrastructure/version.txt` is older than the binary, because older modules drop
newer settings without a word and the plan would show "no changes" for them. The fix is
`meroku update`, which replaces `infrastructure/` with the copy that matches the binary.
`MEROKU_ALLOW_INFRA_MISMATCH=1` overrides the check; it exists for bisecting, not for
fixing a deploy. A newer `infrastructure/` than the binary is only a warning.

## Restoring a backup

Restoring is a write: show the user the backup's name and the diff against the current
file, and wait for a yes. Copy it back over the env YAML. The next load migrates it
again, which is usually what was wanted; if a migration itself is the problem, that is
a meroku bug, not a YAML fix.

Some other meroku writes (GitHub OIDC changes, disabling a DNS domain) leave
`<file>.backup_<timestamp>` beside the file instead of in `backup/`. Look in both places.
