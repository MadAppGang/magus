# Meroku

A command, an agent and skills for Claude Code sessions in a meroku project. meroku turns
one YAML file per environment into Terraform and runs it against AWS. This plugin teaches
a Claude Code session to work in such a project: create and change env YAMLs, add AWS
infrastructure beside meroku's own, and fix a failed operation the way the next meroku run
keeps. When an operation fails, meroku's "Fix with AI" menu entry writes a briefing to
`.meroku/claude/` and starts Claude Code at the project root; the plugin works from that
briefing.

Written against meroku 6.2.0 (plus 6.4.0's event-consumer grants, 6.5.0's HMAC keys, 6.7.0's backend IAM keys and 6.18.0's MCP tools) and env YAML schema v32 (v33 from 6.7.0). Where the skills disagree with the
project itself (the briefing, the project's `infrastructure/` copy, or the YAML's
`schema_version`), the project wins.

## Install

```
claude plugin install meroku@magus
```

Or `/plugin install meroku@magus` inside Claude Code. The plugin starts the server
`meroku mcp` and runs one check at session start. It needs:

- **meroku 6.18.0 or newer**, for the meroku tools. With an older one, or none, the skills
  still work and the tools do not.
- **Bun**, for the check. It tells you when Bun is missing, or meroku is missing or too old,
  and how to fix that. It says nothing otherwise and installs nothing.

Recommended alongside it, from Anthropic's official marketplace. The meroku skills leave
generic AWS and Terraform to these two, and suggest them once when they are missing:

```
claude plugin install aws-core@claude-plugins-official
claude plugin install terraform@claude-plugins-official
```

- `aws-core` (Amazon Web Services): skills and an MCP server for reading AWS resources,
  explaining AWS errors, and AWS sign-in.
- `terraform` (HashiCorp): provider and module documentation from the Terraform registry,
  through HashiCorp's Terraform MCP server.

## Let Claude plan and deploy: the meroku MCP server

The plugin starts meroku's MCP server, `meroku mcp`, with each session. With it, a session
changes settings, creates environments, plans, deploys, destroys and follows a run through
typed tools, instead of editing the YAML by hand and asking you to use the menu. It needs
meroku 6.18.0 or newer:

```
brew install madappgang/tap/meroku
brew upgrade madappgang/tap/meroku   # when you have an older one
```

Then start a new session. If the tools are still absent, reconnect meroku in `/mcp`, or wait
15 minutes: after a failed start Claude Code skips the server for about that long. With an
older meroku the server does not start, and the rest of the plugin works.

The server works for the directory the session starts in, so start Claude Code in the project
directory, the one that holds `dev.yaml` or `project/dev.yaml`.

Log in to AWS yourself before a plan: `aws sso login --profile <profile>`, and with
`neon login` for an environment with a `neon:` block.

What to expect:

- Ask for a deploy, and Claude plans, shows the plan in a few lines and deploys.
- When the plan replaces, deletes or releases something, and for every destroy, Claude is told
  to show you what is lost first, and to wait for your yes to exactly that list. A deploy you
  asked for that only creates or updates runs without a second question. Production has the same
  rules as every other environment.
- These are instructions to Claude, not a lock. meroku cannot check that you agreed, and the
  tools use your own AWS login, production included. For a lock, see the next part.
- A login, a locked state and other things only a person can solve come back to you, with the
  command to run.
- Secrets show as `[REDACTED]`. Claude does not ask for them.

Without the server everything else in this plugin works.

### Make Claude Code ask, or turn the server off

- **Ask before each deploy and destroy.** Put this in the project's `.claude/settings.json`:

  ```json
  {
    "permissions": {
      "ask": ["mcp__plugin_meroku_meroku__deploy", "mcp__plugin_meroku_meroku__destroy"]
    }
  }
  ```

  Claude Code then asks you itself, also in a session that skips permission prompts. A run with
  nobody to answer (`claude -p`) refuses the call.
- **No meroku tools for the whole team:** commit a `deny` rule for
  `"mcp__plugin_meroku_meroku__*"` in the same file.
- **No meroku tools only for you, in one project:** open `/mcp`, choose the plugin's meroku
  server, then "Disable in this project".

### When you already have your own meroku entry

- **You turned your entry off:** the project gets the plugin's server all the same, with plan,
  deploy and destroy. To turn that one off too, see the part above.
- **Your entry is on:** both servers run, and Claude sees each tool twice. It uses your entry
  when both serve the project, so add the `mcp__meroku` form to the rules above too.
- **You can delete your entry** when it holds only `"command": "meroku"` and `"args": ["mcp"]`.
  Keep it when it sets anything else, such as `env` or `--project-dir`.
- **Your permission rules do not cover the plugin's tools.** A rule, hook or allowlist that
  starts with `mcp__meroku` matches none of its 21 tools. Add the `mcp__plugin_meroku_meroku`
  form to each, also when you keep your entry.

## Use

Type `/meroku:meroku` and what you want done. It explains how meroku works and loads the
skill the task needs:

```
/meroku:meroku create a staging environment
/meroku:meroku turn on valkey for api
/meroku:meroku add an SQS queue for the ai service
/meroku:meroku deploy dev
/meroku:meroku .meroku/claude/<file>.md
```

Fix with AI needs nothing typed: meroku starts the session, and the troubleshoot skill
loads by itself from the briefing.

## What is inside

| Kind | Name | Loaded by | What it does |
|---|---|---|---|
| command and skill | `meroku:meroku` | you (`/meroku:meroku`), the model, Fix with AI | Explains the pipeline from YAML to Terraform, the commands, the project layout and how resources are named, plans and deploys through the meroku tools, and routes the task to one of the three skills below |
| skill | `meroku:troubleshoot` | `/meroku:meroku`, the model, Fix with AI; not typed | Reads the briefing, investigates a failed apply, plan, destroy or AWS SSO setup read-only, names the cause, and proposes a fix in the right place |
| skill | `meroku:yaml` | `/meroku:meroku`, the model, Fix with AI; not typed | Creates and changes env YAMLs: the schema, migrations and backups, any change that forces AWS to replace a resource named before it is made, and vaults (secret names in the YAML, values set in the web UI's Vaults tab), and KMS signing and HMAC keys (declared in the YAML, connected per workload, removed in two applies) |
| skill | `meroku:extend` | `/meroku:meroku`, the model; not typed | Checks meroku's default first, then picks one of `custom/terraform/`, the `custom/pre/` hook or the `custom/post/` hook, and writes the Terraform with a `README.md`; a meroku pull request only when every project would want the change |
| MCP server | `meroku` | Claude Code, at session start | Runs `meroku mcp`: the tools that change settings, plan, deploy, destroy and follow a run. Starts only when the installed meroku has them |
| hook | session-start check | Claude Code, at session start | Says when Bun is missing, or meroku is missing or older than 6.18.0, and how to fix it |
| agent | `meroku` | another workflow, through the Agent tool | Preloads the four skills, investigates read-only and returns one proposal; writes only a change the user approved |

## The rules

They hold for the whole session, and the briefing states them too.

- **Investigate read-only.** Reading project files, `describe`/`list`/`get` AWS calls,
  `terraform state list|show`, `terraform plan` without `-out` and the reading meroku tools
  are always fine. Anything
  else counts as a write. This covers every route to AWS, including MCP tools.
- **No direct writes to AWS.** A change made in the console, the AWS CLI or an MCP tool is
  not in the YAML or the Terraform state, so the next meroku run reverts it or fails on the
  drift.
- **Never edit `env/<env>/`.** meroku regenerates every file there from the YAML on each run.
- **Ask before any write.** Changing a file, changing AWS or Terraform state, or rerunning
  meroku waits for the user's yes. With the meroku tools, your own request is that yes for
  exactly what you asked for; anything that replaces, deletes or loses something is asked
  again.
- **Fix in the right place.** A meroku bug is fixed in the user's meroku checkout; an edge
  case no migration handles is worked through with the user, one agreed command at a time,
  with a written log; a configuration problem is fixed in the env YAML, then meroku is rerun.
- **Never a copy of a meroku module.** New infrastructure uses meroku's default when it has
  one, and otherwise sits beside meroku's resources in `custom/`, reading them rather than
  duplicating them.
- **Every custom folder has a `README.md`.** It says what the folder adds, why meroku's
  default cannot do it, why it is not a meroku pull request, and when it can be deleted.

## Upgrading from 1.x

`/meroku:yaml`, `/meroku:extend` and `/meroku:troubleshoot` are no longer typed commands.
Type `/meroku:meroku` and what you want instead; a briefing path after it works as it did
after `/meroku:troubleshoot`. The skills keep their names, so Fix with AI and anything that
loads them through the model work unchanged.
