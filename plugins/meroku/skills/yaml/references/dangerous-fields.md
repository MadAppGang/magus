# Fields whose change replaces or removes resources

Written against meroku 6.2.0, schema v32. Every one of these is safe on an environment
that has never been deployed. On a deployed one, each needs the replacement answer in
your proposal and a plan read before anyone applies. A plan marks a replacement as
`-/+` or `must be replaced`; meroku's plan viewer shows it as a delete and a create.

Proving it with the meroku tools: `plan` shows each such address with the action `replace` or
`delete`, `replace_because` names the attribute, and `data_lost` what goes with it.

Proving it without them: after the user agrees, `meroku generate <env>` and then, from `env/<env>/`,
`AWS_PROFILE=<profile from the YAML> terraform plan` (no `-out`, so it changes nothing).

## `vpc_cidr` and `use_default_vpc`

A VPC's primary range can never change. **Changing `vpc_cidr` on a deployed environment
replaces the VPC and everything in it**: subnets, security groups, the ALB and its target
groups, the database subnet group, and every ECS service.

- An unset `vpc_cidr` renders the module default `10.0.0.0/16`. Adding the key with any
  other value to an env deployed without it is the same replacement.
- `meroku generate` refuses a range outside the rules: an IPv4 network address in
  10.0.0.0/8 or 192.168.0.0/16, not overlapping 172.16.0.0/12, 169.254.0.0/16 or
  198.19.0.0/16, size /16 to /19. Overlap with a sibling env is only a warning.
- A deployed env whose range breaks the rules keeps it: set
  `allow_vpc_cidr_override: true`. Never "fix" the range itself.
- For a new env, `env_create` picks a free range. Without the meroku tools, `meroku vpc-cidr suggest <env> --aws` prints a free range and
  `meroku vpc-cidr assign <env> --aws` writes one; `assign` refuses a deployed env
  unless forced. `meroku vpc-cidr check <env> [--aws]` reports without writing.
- Flipping `use_default_vpc` moves every networked resource to another VPC. Treat it as
  the same replacement.

## Resource names: `project`, `env`, every `name`, `bucket_postfix`

Names are built from `project`, `env` and the item's own name (`services[].name`,
`scheduled_tasks[].name`, `event_processor_tasks[].name`, `buckets[].name`, extension
queue and topic names, in 6.0.0 the event consumer queues and `vaults[].name`, and in
6.2.0 `kms_keys[].name`), plus
`bucket_postfix` for the backend bucket. Most AWS names cannot be changed in place, so
**a rename is a destroy and a create**:

- a target group that a listener rule references cannot be deleted, so the destroy can
  block part-way;
- the backend bucket and `buckets[]` have no force-destroy, so a bucket holding objects
  fails to delete;
- a renamed database identifier is a new, empty database unless the data is moved first;
- a renamed ECR repository loses its images;
- a renamed event consumer service replaces its three queues; messages in them are lost;
- a renamed KMS key is a deleted key and a new one: the old key is scheduled for deletion,
  the new key has a new ARN (and, for a signing key, a new public key), and signatures
  made with the old key verify only with its public key; a MAC made with an old HMAC key
  never checks against the new one.

Renaming a deployed item is usually fix (b) of the troubleshooting rules, not a YAML
edit: a planned, agreed one-off step. How names are built and shortened:
`../../meroku/references/naming.md`.

## `region` and the state keys

- `region` is pinned into the provider and the S3 backend. Changing it on a deployed
  env plans the whole stack as a move: destroy here, create there. meroku warns at
  generate when the shell's region disagrees with the YAML.
- `state_bucket`, `state_file` and `state_lock_table` select the Terraform state.
  Pointing them elsewhere makes Terraform see a different deployment, or none, and plan
  to create everything that already exists. `meroku sync <env>` checks the env against
  its state without changing it.

## SES DNS: who owns the zone

Which DNS values meroku manages for an SES domain depends on who created the Route53
zone, decided at generate time:

| The domain's zone comes from | Origin |
|---|---|
| `ses.domains[].zone_id` | existing |
| `domain.additional_domains[]` with `zone_id` | existing |
| `domain.additional_domains[]` with `create_zone: true` | created |
| the main domain outside prod with `domain.root_zone_id` (delegated zone) | created |
| the main domain with `domain.create_domain_zone: true` | created |
| the main domain otherwise | existing |

- **Created zone: the YAML is the whole truth.** Each TXT record set (apex SPF plus
  `apex_txt_values`, `_amazonses`, `_dmarc`, every `txt_records[]` name) is replaced
  whole on apply. A value not in the YAML is removed on the next apply.
- **Existing zone: meroku edits only its own values**, value by value, through a script
  that needs `/bin/sh` and AWS CLI v2 where Terraform runs. Other values stay.
- **The takeover guard.** A domain has one SPF and one DMARC value. In an existing zone,
  plan refuses to replace a foreign one unless the YAML says what to publish: set
  `spf_record` (start from the live value with `include:amazonses.com` added) or
  `dmarc_policy` / `dmarc_rua_email`.
- Removing `spf_record` after meroku published a custom value is refused, because the
  live value now looks foreign. To return to the default, set
  `spf_record: v=spf1 include:amazonses.com ~all`, apply once, then remove the key.
- Removing a domain or disabling SES in an existing zone removes only meroku's values.
  A foreign value meroku replaced is not restored.
- Changing `zone_id`, `create_domain_zone`, `root_zone_id` or an additional domain's
  `create_zone` moves a domain between the two regimes. Name which regime it leaves and
  enters, and read the plan.

## `postgres.aurora` and `postgres.enabled`

`aurora` chooses between two different resources: an RDS instance and an Aurora cluster.
Flipping it destroys one database and creates an empty other one. The Aurora cluster is
built with `skip_final_snapshot = true`, so destroying it keeps no final snapshot. The
RDS instance follows the YAML's `skip_final_snapshot` and `deletion_protection`.
`enabled: false` destroys the database. Any of these on a deployed env needs the user to
confirm the data is backed up or disposable.

## `ecr_strategy`

Switching an environment to `cross_account` deletes its own repositories and the images
in them. The source environment must define the same services and tasks, because the
target pulls `<project>_backend`, `<project>_service_<name>` and `<project>_task_<name>`
from it.

## Backend health check and circuit breaker

`workload.backend_health_check` and `workload.backend_circuit_breaker` are optional;
absent keys render nothing.

- The health check is part of the container definition. Any change registers a new task
  definition revision, which deploys if `backend_auto_deploy` allows. No replacement of
  the service, but a running change.
- The command's tool (`curl`, `wget`, a binary) must exist in the image. If it does not,
  every probe fails and ECS replaces the task in a loop. Never invent a command; check the
  image. A string is run as `CMD-SHELL`; a list is passed as is and must start with `CMD`
  or `CMD-SHELL`. Ranges: `interval` 5-300, `timeout` 2-120, `retries` 1-10,
  `start_period` 0-300.
- **To turn a deployed breaker off, set `enable: false`.** Removing the key changes
  nothing in AWS: the provider hides the removal, and the service keeps its last setting.
- The ALB target group check (`backend_health_endpoint`) is separate; a task must pass
  both.

## Events, vaults, valkey, the data bucket (6.0.0; vaults as of 6.1.0)

| Change on a deployed env | Effect |
|---|---|
| `event_bus.enabled` toggled | event-task rules and subscription rules without `bus` are replaced; every workload gets a new task-definition revision |
| editing an unnamed subscription's `detail_type`, `detail_type_prefix` or `bus` | its derived key changes, so its rule is destroyed and created (the queue stays). Set `name` to pin it |
| renaming a consumer service | its three queues are renamed, that is replaced; messages in them are lost |
| removing `subscribes` from the last consumer | the queues, DLQs, alarms and the alerts topic are destroyed |
| renaming a vault | a new SSM path with no values; the values under the old path stay where they are. The plan warns about each declared secret, and a new task of a connected workload cannot start until the user sets the values in the Vaults tab |
| removing a vault | its secrets leave every connected task definition on the next apply; the values stay in SSM. The web UI removes every workload's connection with it; a connection left in the YAML by hand is refused at generate |
| adding or removing a name in `vaults[].secrets` (6.1.0) | every connected workload gets a new task-definition revision on the next apply. A removed name's value stays in SSM |
| `secrets: []` on a vault whose parameters are in use (6.1.0) | the next apply drops every vault secret from every connected task definition. Never write it to get past a generate refusal |
| deleting a vault secret's value while its name is still applied (6.1.0) | every connected workload's current revision still names it: new tasks fail to start until the value is set again or the removal is applied. Remove the name, apply, then delete the value |
| changing a vault secret's value (6.1.0) | nothing until each connected workload is redeployed; a running task keeps the value it started with |
| deleting a vault parameter on a 6.0.x copy | every connected workload's next task fails to start until the next apply |
| `valkey.enabled: false` | the cache is destroyed; its data is gone |
| `valkey.engine_version` | unknown until plan (an upgrade or a downgrade); read the plan |
| destroying an env | fails while the data bucket holds any object version (`force_destroy` is false) |
| destroying an env with vaults | the vault values stay in SSM: Terraform never deletes them. The user deletes them when the environment is gone for good |

## KMS signing and HMAC keys (6.2.0; HMAC 6.5.0)

| Change on a deployed env | Effect |
|---|---|
| adding a key, or a connection | no replacement; every connected workload gets a new task-definition revision, registered in the apply that creates the key; workloads connected only to other keys keep theirs |
| deleting an entry that is not retired | if any workload still connects to it, generate refuses that connection (the "not in the top-level kms_keys list" refusal); with no connections, the apply schedules the deletion at once, skipping the retire step that keeps the key usable for verification |
| `retired: true` and its connections removed | grants go at apply while redeployed tasks start without the variables; a task still on the old revision loses `kms:Sign`/`kms:Verify` (`kms:GenerateMac`/`kms:VerifyMac` on an HMAC key) at once. Stop the app's use, deploy, then retire |
| deleting a retired entry | the key is scheduled for deletion 7 days ahead and disabled meanwhile; cancellable only by the user (`kms-keys.md`) |
| changing `key_spec` on a created key, including signing to HMAC or back | nothing in AWS; the plan warns (`key_spec_unchanged`). Change type with a new key |
| deleting an entry and adding one with the same name before the apply | the same key: no deletion scheduled; a different `key_spec` only warns |
| destroying an env with keys | every key, retired included, is scheduled for deletion with the 7-day window |

Each key costs about $1 a month, retired keys included.

## Backend IAM keys (6.7.0)

`workload.policy` is the one key. No change here replaces a resource; the backend's
custom policy (`aws_iam_policy.backend_custom_policy`) is created, changed in place, or
removed, and the plan names the statements.

| Change on a deployed env | Effect |
|---|---|
| migration v33 on a YAML with `workload.backend_policies` statements | the statements move into `workload.policy` and are granted at the next apply, for the first time: before 6.7.0 they were never rendered. Read them with the user before that apply |
| a non-empty `workload.policies` after the update | generate refuses it; nothing is migrated. Rewrite it as `policy` statements, or attach the managed policy from `custom/post` |
| adding `output "backend_policies"` to a `custom/pre` module | its statements join the backend's policy on the next apply, after a `meroku generate` |
| a `backend_policies` output whose length is known only after apply | the plan fails ("Invalid count argument"); nothing changes |

## Not replacements, still changes people notice

- `services[].network_access`: narrowing cuts traffic. Deleting the key renders
  `public`, which narrows a pre-v30 service that the migration pinned to `full_open`.
- `event_bus.enabled: true`: every workload gets a new task-definition revision
  (`EVENT_BUS_NAME`).
- Updating to 6.0.0 replaces nothing, but task roles lose the managed
  `CloudWatchFullAccess`, and every workload gets one new revision.
- Updating from 6.0.x to 6.1.0 replaces nothing. `meroku generate` refuses every vault
  until it has a `secrets` list (`vaults.md`); after that, each workload connected to a
  vault gets one new revision (`valueFrom` is now the parameter's ARN).
- Updating to 6.2.0 adds no migration: an absent `kms_keys` creates no key. A custom `.tf`
  declaring `module "kms_keys"` is refused at generate after the update.
- Updating to 6.5.0 adds no migration and changes no existing key: a workload connected
  only to signing keys keeps its policy byte for byte.
- Updating to 6.7.0 replaces nothing, but migration v33 turns old
  `workload.backend_policies` statements into live grants: "Backend IAM keys" above.
- `auto_deploy` and per-target `auto_deploy`: decide whether a push deploys.
- `pubsub_appsync.api_key_enabled: false` deletes a live API key its clients may hold.
