import { describe, expect, test } from "bun:test";
import catalog from "./testdata/linear-tool-names.json";
import schemas from "./testdata/linear-input-schemas.json";
import { OWN, SUB, OTHER, EXTERNAL, OWN_KEY, SUB_KEY, OTHER_KEY, SERVER, comment } from "./testdata/linear-issues";
import type { TrackerIds } from "./tracker-ids";
import {
  decide, openerIn, ownTicketOf, isOwn, mcpToolParts, isTrackerTool, isTrackerRead,
  type GuardInput, type OwnTicket, type GuardDecision,
} from "./guard-core";

const github: OwnTicket = Object.freeze({ tracker: "github", repo: "example/product", number: 7, label: "example/product#7" });
const keyed: OwnTicket = Object.freeze({ tracker: "key", key: "DEMO-7", label: "DEMO-7" });
const launcher = "./scripts/ticket-window.ts";
const flags = "--name review --colour blue";
const bash = (command: string, role: GuardInput["role"] = "manager", own: OwnTicket | null = github) =>
  decide({ role, own, toolName: "Bash", toolInput: { command } });
const mcp = (toolName: string, toolInput: unknown, role: GuardInput["role"] = "manager", own: OwnTicket | null = keyed) =>
  decide({ role, own, toolName, toolInput });
function allow(d: GuardDecision) { expect(d).toEqual({ kind: "allow" }); }
function deny(d: GuardDecision, why: RegExp = /triage|manager/i) {
  expect(d.kind).toBe("deny");
  if (d.kind !== "deny") throw new Error("Expected a guard refusal");
  expect(d.reason).toMatch(why);
  expect(d.reason.trim().length).toBeGreaterThan(0);
  return d.reason;
}

describe("child pane guard form and heredoc boundaries", () => {
  const cp = 'bun --env-file=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/child-pane.ts"';
  const literal = "bun --env-file=/dev/null ./scripts/child-pane.ts";
  test("[REQ-430] TEST-3001 G1 manager may open in the documented plain form", () => {
    allow(bash(cp + " open --dir /r --name a-b --colour green --ticket 'A-1'"));
  });
  test("[REQ-430] TEST-3002 G2 a quoted prompt heredoc is data even when it names tracker writes", () => {
    allow(bash(cp + " prompt --pane w1:p2 --prompt-file - <<'PROMPT'\n/orchestrator:child gh issue edit 5 --add-label x\nPROMPT"));
  });
  for (const command of ["list", "close --pane w1:p2", "layout", "retype --pane w1:p2", "trust --pane w1:p2"])
    test("[REQ-430, REQ-435] TEST-3003 G3 manager may " + command, () => allow(bash(cp + " " + command)));
  test("[REQ-430] TEST-3004 G4 an assignment before the runtime is not the permitted child-pane form", () => {
    expect(bash("X=1 " + cp + " list")).toEqual({ kind: "deny", reason: expect.stringContaining("no assignment in front") });
  });
  test("[REQ-430] TEST-3005 G5 command substitution is code, not a pane parameter", () => { deny(bash(cp + ' read --pane "$(cat f)"'), /./); });
  test("[REQ-430] TEST-3006 G6 piping lifecycle output to a shell is refused", () => { deny(bash(cp + " list | sh"), /./); });
  for (const cmd of ["list", "open --name a-b --colour green"])
    test("[REQ-430, REQ-435] TEST-3007 G7 child may not run the same lifecycle command: " + cmd, () => {
      expect(bash(cp + " " + cmd, "child")).toEqual({ kind: "deny", reason: "A child opens no panes and starts no sessions. Send the need to your manager by SendMessage." });
    });
  test("[REQ-430] TEST-3008 G8 literal reader mentions pass, expanded reader paths do not", () => {
    allow(bash("cat plugins/orchestrator/scripts/child-pane.ts", "child"));
    deny(bash('cat "${CLAUDE_PLUGIN_ROOT}/scripts/child-pane.ts"', "child"), /./);
    deny(bash('cat "$(echo child-pane.ts)"', "child"), /./);
  });
  for (const role of ["triage", null] as const) test("[REQ-430] TEST-3009 G9 " + role + " is left to script authorisation", () => allow(bash(cp + " open --name a-b --colour green", role)));
  test("[REQ-430] TEST-3010 G10 direct ticket-window delivery stays denied to managers", () => {
    deny(bash('bun --env-file=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/ticket-window.ts" --deliver-to w1:p2 --mux herdr --prompt x'), /./);
  });
  test("[REQ-430] TEST-3011 G11 config does not reach the tracker guard; its CLI enforces role", () => {
    allow(bash('bun --env-file=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/orch-config.ts" multiplexer --set herdr'));
  });
  test("[REQ-430, REQ-435] TEST-3012 G12 literal parameter expansions are allowed in arguments", () => {
    allow(bash(cp + ' wait --pane "$PANE" --until up --timeout-ms 100000'));
    allow(bash(cp + ' open --dir "$HOME/r" --name a-b --colour green'));
    allow(bash(cp + ' open --dir "${DIR}" --name a-b --colour green'));
  });
  test("[REQ-430, REQ-435] TEST-3013 G13 backticks are denied unlike plain parameters", () => {
    deny(bash(cp + " read --pane " + String.fromCharCode(96) + "cat f" + String.fromCharCode(96)), /./);
  });
  test("[REQ-430] TEST-3014 G14 a quoted send-data heredoc may mention the launcher", () => {
    allow(bash(cp + " send --pane w1:p2 --text-file - <<'X'\nbun ticket-window.ts --deliver-to w1:p3\nX"));
  });
  test("[REQ-430] TEST-3015 G15 the reaching basename is exact, not child-pane-core or a spec file", () => {
    allow(bash('bun "${CLAUDE_PLUGIN_ROOT}/scripts/lib/child-pane-core.ts"'));
    allow(bash("bun test scripts/child-pane.spec.ts", "child"));
  });
  test("[REQ-430] TEST-3016 G16 a child is refused even with plain parameter expansions", () => {
    expect(bash(cp + ' send --pane "$P" --text hi', "child")).toEqual({ kind: "deny", reason: "A child opens no panes and starts no sessions. Send the need to your manager by SendMessage." });
  });
  for (const path of ["'child-pane.ts'", '"child-pane.ts"', "$'child-pane.ts'", "child\\-pane.ts"])
    test("[REQ-431] TEST-3017 a quoted written filename " + path + " cannot use a reaching word as an exemption", () => {
      deny(bash("cat >" + path + " <<'P'\ngh issue create --title unexpected\nP\n" + literal + " list; bun " + path + " list"), /./);
    });
  test("[REQ-431] TEST-3018 >&file writes a file, whereas 2>&1 and >&- are descriptor operations", () => {
    deny(bash("cat <<'P' >&script.sh\ngh issue create --title unexpected\nP\n" + literal + " list; sh script.sh"), /./);
    allow(bash(literal + " prompt --pane w1:p2 --prompt-file - <<'P' 2>&1\ngh issue create --title data\nP"));
    allow(bash(literal + " prompt --pane w1:p2 --prompt-file - <<'P' >&-\ngh issue create --title data\nP"));
  });
  test("[REQ-431] TEST-3019 a file-writing heredoc is refused when the same line reaches through a tracker reader", () => {
    deny(bash("cat >script.sh <<'P'\ngh issue create --title unexpected\nP\ngh issue view 7; sh script.sh"), /./);
    deny(bash("cat >script.sh <<'P'\ngh issue create --title unexpected\nP\n" + literal + " list; sh script.sh"), /./);
  });
});

describe("qualified ticket identity [R3.3; §4.3]", () => {
  test("[REQ-13, REQ-15, REQ-16] TEST-301 derives own tickets without IO and rejects unsupported identifiers", () => {
    expect(ownTicketOf({ id: "Example/Product#7", url: null })).toEqual({ ...github, label: expect.any(String) });
    expect(ownTicketOf({ id: "#7", url: "https://github.com/Example/Product/issues/7" })).toEqual({ ...github, label: expect.any(String) });
    expect(ownTicketOf({ id: "#7", url: "https://github.com/example/product/issues/8" })).toEqual({ tracker: "github", repo: null, number: 7, label: expect.any(String) });
    expect(ownTicketOf({ id: "demo-7", url: null })).toMatchObject({ tracker: "key", key: "DEMO-7" });
    expect(ownTicketOf(null)).toBeNull();
    expect(ownTicketOf({ id: "not a ref", url: null })).toBeNull();
    expect(isOwn(github, { tracker: "github", repo: "EXAMPLE/PRODUCT", number: 7 })).toBe(true);
    expect(isOwn(keyed, { tracker: "key", key: "demo-7" })).toBe(true);
    for (const target of [
      { tracker: "github" as const, repo: "other/product", number: 7 },
      { tracker: "github" as const, repo: "example/product", number: 8 },
      { tracker: "github" as const, repo: null, number: 7 },
      { tracker: "key" as const, key: "DEMO-8" }, { tracker: "uuid" as const, uuid: OWN }, { tracker: "unknown" as const },
    ]) {
      expect(isOwn(github, target)).toBe(false);
      expect(isOwn(null, target)).toBe(false);
    }
    expect(isOwn({ ...github, repo: null }, { tracker: "github", repo: "example/product", number: 7 })).toBe(false);
  });
});

describe("roles and launcher modes [R3.1, R3.3, R3.4; final decisions]", () => {
  for (const role of [null, "triage"] as const) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-302 ${role ?? "plain"} allows launches, tracker writes and unfamiliar inputs`, () => {
      allow(bash("gh issue create --title x", role));
      allow(mcp("mcp__linear_server__save_issue", { title: "x" }, role));
      allow(decide({ role, own: null, toolName: "Skill", toolInput: { skill: "orchestrator:start-ticket" } }));
    });
  }
  for (const role of ["manager", "child"] as const) {
    for (const toolName of ["Skill", "SlashCommand"]) {
      for (const field of ["skill", "command"]) {
        for (const name of ["orchestrator:start-ticket", "/orchestrator:start-ticket", "/orchestrator:start-ticket #8"]) {
          test(`[REQ-13, REQ-15, REQ-16] TEST-302 refuses ${role} ${toolName} ${field}=${name} but not another skill`, () => {
            deny(decide({ role, own: github, toolName, toolInput: { [field]: name } }), /triage/);
            allow(decide({ role, own: github, toolName, toolInput: { [field]: "orchestrator:manager" } }));
            allow(decide({ role, own: github, toolName, toolInput: { [field]: "orchestrator:start-ticket-help" } }));
          });
        }
      }
    }
  }

  for (const command of [
    `bun ${launcher}`, `bun --env-file=/dev/null --config=/dev/null "${launcher}"`,
    "./another-directory/ticket-window.ts", "./ticket-window.ts",
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-303 only a manager may inspect a valid child launch via ${command}`, () => {
      deny(bash(command + " " + flags), /triage/);
      deny(bash(command + " " + flags + " --print-line"), /./);
      allow(bash(command + " " + flags + " --dry-run"));
      for (const suffix of ["", " --print-line", " --dry-run"]) deny(bash(command + " " + flags + suffix, "child"), /manager/);
    });
  }
  test("[REQ-13, REQ-15, REQ-16] TEST-303 refuses an exec-wrapped launcher even with child-inspection flags", () => {
    const command = `exec bun --env-file=/dev/null --config=/dev/null "${launcher}" ${flags}`;
    for (const role of ["manager", "child"] as const) {
      for (const suffix of ["", " --print-line", " --dry-run"]) deny(bash(command + suffix, role));
    }
  });
  for (const args of [
    "--split manager-pane " + flags,
    flags + " --prompt --print-line",
    flags + " --prompt --dry-run",
    flags + " --print-line --prompt x",
    flags + " --print-line --session other",
    flags + " --print-line --no-wait",
    flags + " --print-line --dry-run",
    "--name --print-line --colour blue",
    flags + " --print-line --dir",
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-303 refuses invalid mode or flag-as-value ${args}`, () => {
      deny(bash(`bun ${launcher} ${args}`));
      allow(bash(`bun ${launcher} ${flags} --dry-run`));
    });
  }
  for (const runtimeFlags of ["--env-file /dev/null --config /dev/null", "--no-env-file", "run", "--env-file=/dev/null --config=/dev/null"]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-303 accepts all four documented runtime forms ${runtimeFlags}`, () => {
      allow(bash(`bun ${runtimeFlags} ${launcher} ${flags} --dry-run`));
      deny(bash(`bun ${runtimeFlags} ${launcher} ${flags}`));
    });
  }
  for (const incomplete of ["--env-file", "--config"]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-303 rejects a missing runtime value ${incomplete}`, () => {
      deny(bash(`bun ${launcher} ${flags} --dry-run ${incomplete}`));
      allow(bash(`bun ${incomplete} /dev/null ${launcher} ${flags} --dry-run`));
    });
  }
  test("[REQ-13, REQ-15, REQ-16] TEST-303 env wrapping is no longer a permitted launcher form; mere paths do not execute", () => {
    deny(bash(`env X=1 bun run ${launcher} ${flags} --dry-run`));
    deny(bash(`env X=1 bun run ${launcher} ${flags} --dry-run`, "child"));
    allow(bash("bun test ./scripts/ticket-window.spec.ts"));
    allow(bash("grep foo ticket-window.ts"));
  });
});

describe("gh explicit allow-list [R3.1, R3.3; final decisions]", () => {
  for (const command of [
    "gh issue view 7", "gh issue list", "gh issue status",
    "gh label list", "gh label view bug", "gh project list", "gh project view 2",
    "gh project field-list 2", "gh project item-list 2",
    "gh pr comment 7 --body progress", "gh pr review 7 --approve",
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-304 permits plain read or PR form ${command} for both roles`, () => {
      for (const role of ["manager", "child"] as const) allow(bash(command, role));
    });
  }
  for (const command of [
    "gh issue create", "gh issue delete 7", "gh issue transfer 7 other/product",
    "gh issue lock 7", "gh issue unlock 7", "gh issue pin 7", "gh issue unpin 7",
    "gh issue develop 7", "gh issue new", "gh issue extension-write",
    "gh label create bug", "gh label edit bug", "gh label delete bug",
    "gh project create", "gh project edit 2", "gh project item-add 2", "gh project delete 2",
    "gh alias set ic 'issue create'", "gh alias set --shell ic 'gh issue create'",
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-304 denies write, alias or unknown tracker form ${command} with a read near-miss`, () => {
      for (const role of ["manager", "child"] as const) {
        deny(bash(command, role));
        allow(bash("gh issue view 7", role));
      }
    });
  }
  for (const verb of ["comment", "close", "reopen", "edit"]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-305 ${verb} requires every ref plus explicit own repo and no GH_REPO anywhere`, () => {
      const tail = verb === "comment" ? " --body progress" : verb === "edit" ? " --add-assignee alice" : "";
      const own = `gh issue ${verb} 7 -R example/product${tail}`;
      allow(bash(own));
      allow(bash(`gh -R EXAMPLE/PRODUCT issue ${verb} '#7'${tail}`));
      for (const command of [
        `gh issue ${verb} 7${tail}`,
        `gh issue ${verb} 7 -R other/product${tail}`,
        `gh issue ${verb} -R example/product${tail}`,
        `gh issue ${verb} 7 8 -R example/product${tail}`,
        `gh issue ${verb} other/product#7 -R example/product${tail}`,
        `gh issue ${verb} https://github.com/other/product/issues/7 -R example/product${tail}`,
        `gh issue ${verb} nonsense -R example/product${tail}`,
        "GH_REPO=other/product " + own, "export GH_REPO=other/product; " + own,
        "env GH_REPO=other/product " + own, own + "; export GH_REPO=other/product",
      ]) deny(bash(command));
      deny(bash(own, "child"), /manager/);
      expect(deny(bash(`gh issue ${verb} 7${tail}`))).toMatch(/-R/);
      deny(bash(own, "manager", { ...github, repo: null }));
    });
  }
  test("[REQ-13, REQ-15, REQ-16] TEST-305 accepts several refs only if all are own", () => {
    allow(bash("gh issue close 7 '#7' example/product#7 https://github.com/example/product/issues/7 -R example/product"));
    deny(bash("gh issue close 7 8 -R example/product"));
    allow(bash("cd ../app && gh issue view 7 | head"));
    deny(bash("cd ../app && gh issue close 7"));
  });
  for (const flag of [
    "--title x", "-t x", "--body x", "-b x", "--body-file notes", "-F notes",
    "--label bug", "-l bug", "--add-label bug", "--remove-label bug",
    "--milestone next", "-m next", "--project next", "-p next",
    "--add-project next", "--remove-project next", "--assignee alice", "-a alice",
    "--future-flag", "--state closed",
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-306 rejects edit scope/unknown flag ${flag}, not assignee progress`, () => {
      deny(bash("gh issue edit 7 -R example/product " + flag));
      allow(bash("gh issue edit 7 -R example/product --add-assignee alice --remove-assignee bob"));
    });
  }
  for (const [allowedCommand, deniedCommand] of [
    ["gh issue comment 7 -R example/product --body progress", "gh issue comment 7 -R example/product --edit-last --body progress"],
    ["gh issue comment 7 -R example/product --body-file notes", "gh issue comment 7 -R example/product --delete-last"],
    ["gh issue comment 7 -R example/product --attach notes --body progress", "gh issue comment 7 -R example/product --future-flag"],
    ["gh issue close 7 -R example/product --reason completed --comment shipped", "gh issue close 7 -R example/product --reason duplicate"],
    ["gh issue close 7 -R example/product --reason 'not planned'", "gh issue close 7 -R example/product --duplicate-of 8"],
    ["gh issue reopen 7 -R example/product --comment resumed", "gh issue reopen 7 -R example/product --title new"],
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-306 allows documented progress flags but not ${deniedCommand}`, () => { allow(bash(allowedCommand!)); deny(bash(deniedCommand!)); });
  }
  for (const command of [
    "gh api repos/example/product/issues/7",
    "gh api /repos/example/product/issues/7 -X GET",
    "gh api https://api.github.com/repos/example/product/issues/7 --method=get",
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-307 allows only plain GET API form ${command}`, () => {
      for (const role of ["manager", "child"] as const) allow(bash(command, role));
    });
  }
  for (const command of [
    "gh api -X PUT repos/{owner}/{repo}/issues/7/labels -f 'labels[]=x'",
    "gh api --method delete /repos/example/product/issues/comments/9",
    "gh api repos/example/product/pulls/3/reviews -f event=APPROVE",
    "gh api repos/example/product/releases -f tag_name=v2",
    "gh api --method GET repos/example/product/issues/7 --field state=closed",
    "gh api graphql --input body.json",
    "gh api graphql -F query=@query.graphql",
    "gh api graphql -f 'query=query { viewer { login } }'",
    "gh api graphql -f 'query=mutation { createRef(input: {}) { clientMutationId } }'",
    "gh api graphql -f 'query=mutation { createIssue(input: {}) { clientMutationId } }'",
    "gh api graphql -f 'query=mutation { updateIssue(input: {}) { clientMutationId } }'",
    "gh api graphql -f 'query=mutation M($id: ID!) { addLabelsToLabelable(input: {labelableId: $id}) { clientMutationId } }'",
    "gh api graphql -f 'query=mutation { m: closeIssue(input: {}) { clientMutationId } }'",
    "gh api graphql -f 'query=query { viewer { login } } mutation { markIssueAsDuplicate(input: {}) { clientMutationId } }'",
    "gh api graphql -f 'query=fragment F on User { login } mutation { addBlockedBy(input: {}) { clientMutationId } }'",
    "gh api graphql -f 'query=mutation { createRef(input: {name: \"createIssue\"}) { ref { name } } }'",
    'gh api graphql -f "query=$QUERY"',
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-307 refuses final-contract API form ${command}`, () => {
      for (const role of ["manager", "child"] as const) { deny(bash(command, role)); allow(bash("gh api repos/example/product/issues/7", role)); }
    });
  }
});

describe("whole-call code and strict mentions [R3.3; final review decisions]", () => {
  for (const command of [
    "sh -c 'gh issue view 7'", "bash -c 'gh issue create'",
    "eval 'gh issue view 7'", "printf 'gh issue create' | sh",
    "xargs gh issue view", "env -S 'gh issue view 7'",
    "env X=1 gh issue view 7", "time gh issue view 7", "timeout 1 gh issue view 7",
    "for x in 7; do gh issue view $x; done", "if true; then gh issue view 7; fi",
    "{ gh issue view 7; }", "(gh issue view 7)",
    "CMD=gh; $CMD issue view 7", "PAGER=malicious gh issue view 7",
    "GH_PAGER=malicious gh issue view 7", "EDITOR=malicious gh issue edit 7 -R example/product --add-assignee alice",
    "gh issue view 7; bash other.sh", "gh issue view 7 | xargs bash",
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-308 denies code-fed/wrapped form ${command}, not a plain compound read`, () => {
      for (const role of ["manager", "child"] as const) { deny(bash(command, role)); allow(bash("cd ../app && gh issue view 7 | head", role)); }
    });
  }
  for (const runtime of ["bun", "node"]) {
    for (const flag of ["-e", "-eCODE", "--eval=CODE", "-pCODE", "--print", "--print=CODE", "--preload=hook", "--preload hook", "-rhook", "--require=hook", "--import=hook", "--loader=hook"]) {
      test(`[REQ-13, REQ-15, REQ-16] TEST-308 refuses ${runtime} ${flag} even beside a read or a mentioned launcher`, () => {
        deny(bash(`${runtime} ${flag} 'gh issue create'`));
        deny(bash(`${runtime} ${flag} hook ${launcher} ${flags} --dry-run`));
        allow(bash(`bun --no-env-file ${launcher} ${flags} --dry-run`));
      });
    }
  }
  for (const command of [
    "X=$(gh issue create)", "X=`gh issue create`",
    'echo >"$(gh issue create)"', "echo >`gh issue create`",
    "cat <(gh issue view 7)", "cat >(gh issue create)",
    'gh issue comment 7 -R example/product --body "$(date)"',
    "X=$(date); gh issue view 7", "gh issue view 7; cat <(date)",
    "gh issue view 7; X=$(date)",
    "cat <<EOF\n$(gh issue create)\nEOF",
    "cat <<-EOF\n\t`gh issue create`\n\tEOF",
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-309 denies substitution anywhere in ${command}`, () => {
      for (const role of ["manager", "child"] as const) deny(bash(command, role));
      allow(bash("echo '$(gh issue create)'"));
    });
  }
  for (const command of [
    "grep 'gh issue' notes", "rg 'gh issue' notes", "cat ticket-window.ts",
    "head ticket-window.ts", "tail ticket-window.ts", "wc ticket-window.ts",
    "ls ticket-window.ts", "stat ticket-window.ts", "file ticket-window.ts",
    "echo 'gh issue create'", "printf '%s' 'gh issue create'",
    "git add scripts/ticket-window.ts", "git diff -- scripts/ticket-window.ts",
    "git log -- scripts/ticket-window.ts", "git show HEAD:scripts/ticket-window.ts",
    "git status -- scripts/ticket-window.ts", "git commit -m 'gh issue create is restricted'",
    "bun test scripts/ticket-window.spec.ts",
    "bun --no-env-file scripts/orch-state.ts block 'gh issue awaits triage'",
    "bun --env-file /dev/null scripts/ticket-ref.ts '#7'",
    "X=literal; gh issue view 7", "command -v gh; gh issue view 7",
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-310 permits strict literal mention/read form ${command}`, () => allow(bash(command)));
  }
  for (const command of [
    "GIT_PAGER=evil git log -- ticket-window.ts", "git -c core.pager=evil log -- ticket-window.ts",
    "git --paginate diff -- ticket-window.ts", "git diff --ext-diff -- ticket-window.ts",
    "git diff --textconv -- ticket-window.ts", "git log --config-env=core.pager=X -- ticket-window.ts",
    "git grep -Oevil ticket-window.ts", "git blame ticket-window.ts",
    "env X=1 grep 'gh issue' notes", "FOO=1 echo 'gh issue create'",
    "unknown 'gh issue view 7'", "bun 'gh issue view 7'", "node 'gh issue view 7'",
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-310 refuses non-allowlisted mention form ${command}`, () => {
      deny(bash(command));
      allow(bash("grep 'gh issue' notes"));
    });
  }
  for (const [safe, unsafe] of [
    ["cat > x.sh <<'EOF'\ngh issue create\nEOF", "cat > x.sh <<'EOF'\ngh issue create\nEOF\nbash x.sh"],
    ["cat > x.sh <<'EOF'\ngh issue create\nEOF\ngit add x.sh", "cat > x.sh <<'EOF'\ngh issue create\nEOF\n./x.sh"],
    ["cat > x.sh <<'EOF'\ngh issue create\nEOF\ncat x.sh", "cat > x.sh <<'EOF'\ngh issue create\nEOF\nsource x.sh"],
    ["cat > x.sh <<'EOF'\ngh issue create\nEOF\nprintf done", "cat > x.sh <<'EOF'\ngh issue create\nEOF\n. x.sh"],
    ["cat > job <<'EOF'\ngh issue create\nEOF\nwc job", "cat > job <<'EOF'\ngh issue create\nEOF\njob"],
    ["cat > x.ts <<'EOF'\ngh issue create\nEOF", "cat > x.ts <<'EOF'\ngh issue create\nEOF\nbun x.ts"],
    ["cat > x.js <<'EOF'\ngh issue create\nEOF", "cat > x.js <<'EOF'\ngh issue create\nEOF\nnode x.js"],
  ]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-311 refuses a heredoc-written file run in the same call: ${unsafe!.split("\n").at(-1)}`, () => {
      for (const role of ["manager", "child"] as const) { allow(bash(safe!, role)); deny(bash(unsafe!, role)); }
    });
  }
  test("[REQ-13, REQ-15, REQ-16] TEST-311 literal data readers do not execute body text, but shells and piped bodies do", () => {
    const body = "gh issue create --title literal\n$(gh issue create)\n";
    for (const prefix of [
      "bun --no-env-file scripts/orch-state.ts tasks",
      "git commit -F -", "cat > notes",
    ]) allow(bash(prefix + " <<'EOF'\n" + body + "EOF"));
    allow(bash("gh issue comment 7 -R example/product --body-file - <<'EOF'\n" + body + "EOF"));
    for (const prefix of ["bash", "sh", "eval", "xargs", "unknown"]) deny(bash(prefix + " <<'EOF'\n" + body + "EOF"));
    deny(bash("cat <<'EOF' | bash\n" + body + "EOF"));
    deny(bash("cat >(bash) <<'EOF'\n" + body + "EOF"));
    deny(bash("cat <<EOF\n" + body + "EOF"));
  });
});

describe("tracker MCP shapes [R3.1, R3.3; §4.3 and final decisions]", () => {
  const allServers = ["linear-server", "jira", "youtrack", "shortcut", "clickup", "asana"];
  const issueServers = ["github", "gitlab", "atlassian"];
  for (const server of [...allServers, ...issueServers]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-312 ${server} reads pass and an unfamiliar issue write fails`, () => {
      expect(isTrackerTool(server, "update_issue")).toBe(true);
      for (const name of ["get_issue", "list_issues", "search_issues", "extract_issue", "getJiraIssue", "listIssues", "searchIssues", ...(server === "linear-server" ? [] : ["issue_read"])]) {
        expect(isTrackerRead(name)).toBe(true);
        for (const role of ["manager", "child"] as const) allow(mcp(`mcp__${server}__${name}`, { id: "DEMO-8" }, role));
      }
      deny(mcp(`mcp__${server}__${server === "atlassian" ? "unknownJiraIssueWrite" : "unknown_issue_write"}`, { id: "DEMO-7" }));
    });
  }
  test("[REQ-13, REQ-15, REQ-16] TEST-312 server and read-name boundaries do not overmatch", () => {
    expect(mcpToolParts("mcp__linear-server__save_issue")).toEqual({ server: "linear-server", name: "save_issue" });
    expect(mcpToolParts("Bash")).toBeNull();
    expect(isTrackerTool("github", "create_release")).toBe(false);
    expect(isTrackerTool("other", "update_issue")).toBe(false);
    expect(isTrackerTool("linear-server", "save_document")).toBe(true);
    expect(isTrackerRead("getaway_issue")).toBe(false);
    expect(isTrackerRead("update_issue")).toBe(false);
    allow(mcp("mcp__other__update_issue", { title: "x" }));
    allow(mcp("mcp__github__create_release", { title: "x" }));
  });

  for (const target of ["id", "issue"]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-313 manager status update matches target ${target} case-insensitively, not another ticket`, () => {
      allow(mcp("mcp__linear-server__update_issue", { [target]: "demo-7", state: "Done", assignee: "me" }));
      deny(mcp("mcp__linear-server__update_issue", { [target]: "DEMO-8", state: "Done" }));
    });
  }
  for (const name of ["update_issue", "save_issue"]) {
    test(`[REQ-905] permits own ${name} state/assignee/links but not a missing target`, () => {
      allow(mcp(`mcp__linear-server__${name}`, { id: "DEMO-7", state: "Done", assignee: "me", links: [{ url: "https://example.test/report", title: "proof" }] }));
      deny(mcp(`mcp__linear-server__${name}`, { state: "Done" }));
    });
  }
  test("[REQ-902, REQ-905] refuses unlisted Linear writes and update target aliases", () => {
    for (const method of [undefined, "create", "update"]) {
      expect(mcp("mcp__linear-server__issue_write", { method, id: "DEMO-7", state: "Done" }).kind).toBe("deny");
    }
    for (const field of ["issueId", "issue_id", "number", "issue_number", "issueNumber"]) {
      expect(mcp("mcp__linear-server__update_issue", { [field]: "DEMO-7", state: "Done" }).kind).toBe("deny");
    }
  });
  for (const target of ["issueId", "issue_id", "issue", "number", "issue_number", "issueNumber"]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-313 new comment/reply uses ${target} and never comment id as ownership`, () => {
      allow(mcp("mcp__linear-server__save_comment", { [target]: "DEMO-7", body: "progress", parentId: "thread" }));
      deny(mcp("mcp__linear-server__save_comment", { [target]: "DEMO-8", body: "progress" }));
      deny(mcp("mcp__linear-server__save_comment", { [target]: "DEMO-7", id: "comment", body: "edited" }));
      deny(mcp("mcp__linear-server__save_comment", { [target]: "DEMO-7", commentId: "comment", body: "edited" }));
    });
  }
  test("[REQ-13, REQ-15, REQ-16] TEST-313 comment parent scopes and target precedence cannot change another ticket", () => {
    for (const field of ["projectId", "initiativeId", "documentId", "milestoneId", "statusUpdateId"]) {
      deny(mcp("mcp__linear-server__save_comment", { issueId: "DEMO-7", [field]: "parent", body: "x" }));
    }
    deny(mcp("mcp__linear-server__delete_comment", { issueId: "DEMO-7" }));
    deny(mcp("mcp__linear-server__save_comment", { id: "DEMO-7", body: "x" }));
    deny(mcp("mcp__linear-server__save_comment", { issueId: "DEMO-8", issue: "DEMO-7", body: "x" }));
    deny(mcp("mcp__linear-server__update_issue", { id: "DEMO-8", issueId: "DEMO-7", state: "Done" }));
    allow(mcp("mcp__linear-server__save_comment", { issueId: "DEMO-7", body: "x" }));
  });
  for (const name of ["create_attachment", "prepare_attachment_upload", "create_attachment_from_upload"]) {
    for (const target of ["issue", "issueId", "issue_id"]) {
      test(`[REQ-13, REQ-15, REQ-16] TEST-313 own ${name} by ${target} allowed; foreign and id-only attachment denied`, () => {
        allow(mcp(`mcp__linear-server__${name}`, { [target]: "DEMO-7", title: "log", url: "https://example.test/log" }));
        deny(mcp(`mcp__linear-server__${name}`, { [target]: "DEMO-8" }));
        deny(mcp(`mcp__linear-server__${name}`, { id: "DEMO-7" }));
      });
    }
  }
  test("[REQ-13, REQ-15, REQ-16] TEST-313 pre-attachment file upload is allowed only for manager, not child", () => {
    allow(mcp("mcp__linear-server__prepare_file_upload", { filename: "log.txt", contentType: "text/plain", size: 12 }));
    deny(mcp("mcp__linear-server__prepare_file_upload", { filename: "log.txt", contentType: "text/plain", size: 12 }, "child"));
    deny(mcp("mcp__linear-server__delete_attachment", { issue: "DEMO-7" }));
  });
  test("[REQ-13, REQ-15, REQ-16] TEST-313 GitHub MCP writes need owner and repo as well as the number", () => {
    const own = { owner: "EXAMPLE", repo: "PRODUCT", issue_number: 7, state: "closed" };
    allow(mcp("mcp__github__update_issue", own, "manager", github));
    for (const input of [{ ...own, owner: "other" }, { ...own, repo: "other" }, { issue_number: 7, state: "closed" }, { ...own, issue_number: 8 }]) deny(mcp("mcp__github__update_issue", input, "manager", github));
    deny(mcp("mcp__github__update_issue", own, "manager", { ...github, repo: null }));
    expect(deny(mcp("mcp__github__add_issue_comment", { owner: "other", repo: "product", issue_number: 7, body: "x" }, "manager", github))).toMatch(/gh pr comment/);
  });
  for (const field of ["labels", "addLabels", "removeLabels", "title", "description", "body", "patch", "parentId", "projectId", "relations", "removeRelatedTo", "unknownField"]) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-314 refuses unlisted update field ${field} by name, not a known state update`, () => {
      expect(deny(mcp("mcp__linear-server__save_issue", { id: "DEMO-7", [field]: "x" }))).toContain(field);
      allow(mcp("mcp__linear-server__save_issue", { id: "DEMO-7", state: "Done" }));
    });
  }
  test("[REQ-13, REQ-15, REQ-16] TEST-314 Linear updates refuse state reason fields", () => {
    for (const field of ["state_reason", "stateReason"]) {
      expect(mcp("mcp__linear-server__update_issue", { id: "DEMO-7", state: "Done", [field]: "completed" }).kind).toBe("deny");
      deny(mcp("mcp__linear-server__update_issue", { id: "DEMO-7", state: "Done", [field]: "duplicate" }));
    }
  });
  test("[REQ-13, REQ-15, REQ-16] TEST-314 UUID refusal names the key, while no-ticket refusal names registration", () => {
    const uuid = "bb836761-5bd2-4a96-bc3c-957f507a7203";
    const why = deny(mcp("mcp__linear-server__save_issue", { id: uuid, state: "Done" }), /has not read that id/);
    expect(why).toContain("Read DEMO-7 on the same server first: RetrieveEntities");
    const none = deny(mcp("mcp__linear-server__save_issue", { id: "DEMO-7", state: "Done" }, "manager", null));
    expect(none).toMatch(/no ticket recorded/i);
    expect(none).toMatch(/orchestrator:manager/);
  });
  for (const [name, input] of [
    ["save_issue", { id: "DEMO-7", state: "Done" }],
    ["save_comment", { issueId: "DEMO-7", body: "progress" }],
    ["create_attachment", { issue: "DEMO-7" }], ["create_issue", { title: "x" }],
    ["transitionJiraIssue", { issue: "DEMO-7" }],
  ] as const) {
    test(`[REQ-13, REQ-15, REQ-16] TEST-315 child refuses even own tracker write ${name}, but manager can read`, () => {
      deny(mcp(`mcp__linear-server__${name}`, input, "child"), /manager/);
      allow(mcp("mcp__linear-server__get_issue", { id: "DEMO-7" }, "child"));
    });
  }
  test("[REQ-13, REQ-15, REQ-16] TEST-316 unrelated tools and lines without trigger words are outside the guard", () => {
    for (const command of ["git status", "bun scripts/check.ts", "node -e 'console.log(1)'", "curl https://example.test", "./earlier-script.sh"]) allow(bash(command));
    allow(decide({ role: "child", own: keyed, toolName: "Read", toolInput: { file_path: launcher } }));
    allow(mcp("mcp__unlisted__create_issue", { title: "x" }, "child"));
  });
});

for (const [name, kind] of Object.entries(catalog)) {
  if (kind !== "read") continue;
  for (const spelling of [name, name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()]) {
    test(`[REQ-903] ${spelling} can read an unrelated ticket as manager and child`, () => {
      for (const role of ["manager", "child"] as const) allow(mcp(`mcp__${SERVER}__${spelling}`, { id: "DEMO-999" }, role));
    });
  }
}

for (const server of ["linear-server", "jira"]) {
  for (const name of ["DeleteComment", "DeleteAttachment", "delete_comment", "delete_attachment"]) {
    test(`[REQ-902] ${server} refuses ${name} on an own ticket`, () => {
      expect(mcp(`mcp__${server}__${name}`, { issue: OWN_KEY, issueId: OWN_KEY }).kind).toBe("deny");
    });
  }
}

function linear(name: string, toolInput: unknown, role: GuardInput["role"] = "manager", subAge = 0, server = SERVER) {
  const now = Date.now();
  const learned: TrackerIds = {
    schema: 1, key: "l-000000000002",
    servers: { [SERVER]: {
      [OWN_KEY]: { uuid: OWN, parent: null, at: now },
      [SUB_KEY]: { uuid: SUB, parent: OWN_KEY, at: now - subAge },
      [OTHER_KEY]: { uuid: OTHER, parent: null, at: now },
    } },
  };
  return decide({ role, own: keyed, toolName: `mcp__${server}__${name}`, toolInput, learned });
}

const update = (id = OWN) => ({ issue: { id }, state: { name: "Done" } });
const upload = { filename: "log.txt", contentType: "text/plain", size: 12 };
const attachment = (id = OWN) => ({ issue: { id }, assetUrl: "https://example.test/log.txt" });

for (const [post, edit, prepare, attach] of [
  ["PostComment", "UpdateIssue", "PrepareFileUpload", "CreateAttachmentFromUpload"],
  ["post_comment", "update_issue", "prepare_file_upload", "create_attachment_from_upload"],
] as const) {
  test(`[REQ-904, REQ-905] ${post} accepts only issue comments on own and direct sub-issues`, () => {
    for (const type of ["Issue", "issue"]) allow(linear(post, comment(OWN, type)));
    allow(linear(post, comment(SUB)));
    for (const payload of [comment(OTHER), comment(OWN, "Comment"), { ...comment(), addToReview: true }, { ...comment(), addToReview: false }]) {
      expect(linear(post, payload).kind).toBe("deny");
    }
    expect(linear(post, comment(), "child").kind).toBe("deny");
  });

  test(`[REQ-904, REQ-905] ${edit} permits only own state, assignee, and links`, () => {
    allow(linear(edit, { ...update(), assignee: { id: EXTERNAL }, links: [{ url: "https://example.test/report", title: "Report" }], shouldSyncSlackThread: false }));
    allow(linear(edit, { id: OWN, stateId: EXTERNAL, assigneeId: OTHER }));
    expect(linear(edit, { ...update(), shouldSyncSlackThread: true }).kind).toBe("deny");
    for (const id of [SUB, OTHER]) expect(linear(edit, update(id)).kind).toBe("deny");
    expect(linear(edit, update(), "child").kind).toBe("deny");
  });

  test(`[REQ-905] ${prepare} and ${attach} accept live own payloads and refuse foreign targets`, () => {
    allow(linear(prepare, { ...upload, issue: { id: OWN } }));
    allow(linear(prepare, upload));
    allow(linear(attach, attachment()));
    for (const id of [SUB, OTHER, EXTERNAL]) {
      expect(linear(prepare, { ...upload, issue: { id } }).kind).toBe("deny");
      expect(linear(attach, attachment(id)).kind).toBe("deny");
    }
    expect(linear(prepare, upload, "child").kind).toBe("deny");
    expect(linear(attach, attachment(), "child").kind).toBe("deny");
  });
}

test("[REQ-904] unknown UUID, stale child and wrong server require a fresh read on that server", () => {
  const recovery = 'This session has not read that id. Read DEMO-7 on the same server first: RetrieveEntities, entities [{type:"Issue", id:"DEMO-7"}], selecting identifier, parentIssue and subIssues. Then repeat this call. If the id belongs to another ticket, send the change to triage by SendMessage.';
  for (const decision of [
    linear("PostComment", comment(EXTERNAL)),
    linear("UpdateIssue", update(EXTERNAL)),
    linear("PostComment", comment(SUB), "manager", 24 * 60 * 60 * 1000 + 1),
    linear("PostComment", comment(), "manager", 0, "another-linear"),
  ]) expect(decision).toEqual({ kind: "deny", reason: recovery });
});

test("[REQ-904] triage and unbound callers are not scope-restricted", () => {
  for (const role of ["triage", null] as const) {
    allow(linear("CreateIssue", { title: "Example" }, role));
    allow(linear("PostComment", comment(EXTERNAL), role));
  }
});

type Schema = {
  type?: string; enum?: readonly unknown[]; anyOf?: readonly Schema[]; oneOf?: readonly Schema[];
  items?: Schema; properties?: Record<string, Schema | undefined>; required?: readonly string[];
  format?: string; minItems?: number; minimum?: number;
};

function example(schema: Schema): unknown {
  const alternatives = schema.anyOf ?? schema.oneOf;
  if (alternatives?.length) return example(alternatives[0]!);
  if (schema.enum?.length) return schema.enum[0];
  switch (schema.type) {
    case "string": return schema.format === "uuid" ? EXTERNAL : "2026-01-02";
    case "number": case "integer": return schema.minimum ?? 1;
    case "boolean": return true;
    case "null": return null;
    case "array": return Array.from({ length: Math.max(1, schema.minItems ?? 0) }, () => example(schema.items!));
    case "object": return Object.fromEntries((schema.required ?? []).map(k => [k, example(schema.properties![k]!)]));
    default: throw new Error("No sample for schema: " + JSON.stringify(schema));
  }
}

const legalUpdateFields = new Set(["issue", "id", "state", "stateId", "assignee", "assigneeId", "links", "shouldSyncSlackThread"]);
for (const [field, schema] of Object.entries(schemas.UpdateIssue.properties)) {
  if (legalUpdateFields.has(field)) continue;
  test(`[REQ-905] live UpdateIssue refuses ${field} even with an own UUID and valid state`, () => {
    expect(linear("UpdateIssue", { ...update(), [field]: example(schema) }).kind).toBe("deny");
  });
}

for (const value of ['"${CLAUDE_PLUGIN_ROOT}"', '"$CLAUDE_PLUGIN_ROOT"', "./plugin"]) {
  test(`[REQ-906] Bun plugin commands allow plain cwd ${value}`, () => {
    for (const cwd of ["--cwd " + value, "--cwd=" + value]) {
      allow(bash(`bun ${cwd} scripts/child-pane.ts list`));
      allow(bash(`bun ${cwd} scripts/ticket-window.ts ${flags} --dry-run`));
      allow(bash(`bun ${cwd} scripts/orch-state.ts show`));
    }
  });
}

for (const value of ['"$(pwd)"', '"`pwd`"']) {
  test(`[REQ-906] cwd ${value} cannot reach child or launch forms but show is outside the guard`, () => {
    expect(bash(`bun --cwd ${value} scripts/child-pane.ts list`).kind).toBe("deny");
    expect(bash(`bun --cwd ${value} scripts/ticket-window.ts ${flags} --dry-run`).kind).toBe("deny");
    allow(bash(`bun --cwd ${value} scripts/orch-state.ts show`));
  });
}

for (const [name, kind] of Object.entries(catalog)) {
  if (kind !== "refused") continue;
  for (const spelling of [name, name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()]) {
    test(`[REQ-902, REQ-904] guard refuses ${spelling} for a manager or child even with an own target`, () => {
      for (const role of ["manager", "child"] as const) {
        expect(linear(spelling, { ...update(), ...comment() }, role).kind).toBe("deny");
      }
    });
  }
}

for (const [tool, payload] of [
  ["UpdateIssue", update(EXTERNAL)],
  ["PostComment", comment(EXTERNAL)],
  ["CreateAttachmentFromUpload", attachment(EXTERNAL)],
  ["PrepareFileUpload", { ...upload, issue: { id: EXTERNAL } }],
] as const) {
  test(`[REQ-924] ${tool} reports the first unlisted key before asking for a target read`, () => {
    const reason = deny(linear(tool, { ...payload, extraFirst: true, extraSecond: true }), /Refused:/);
    expect(reason).toContain("This session may set DEMO-7's state and assignee, comment on it and on its Linear sub-issues, and attach links or files: progress goes in a comment.");
    expect(reason.endsWith("Refused: extraFirst.")).toBe(true);
    expect(reason).not.toContain("extraSecond");
    expect(reason).not.toContain("has not read");
  });
}

test("[REQ-924] only boolean false disables Slack sync without a refusal", () => {
  allow(linear("UpdateIssue", { ...update(), shouldSyncSlackThread: false }));
  for (const value of [true, "false", 0, null]) {
    const reason = deny(linear("UpdateIssue", { ...update(), shouldSyncSlackThread: value }), /Refused:/);
    expect(reason.endsWith("Refused: shouldSyncSlackThread.")).toBe(true);
  }
});

test("[REQ-924] attachment and upload accept their respective listed metadata fields", () => {
  const url = "https://example.test/file";
  for (const [key, value] of Object.entries({
    assetUrl: url, title: "log", subtitle: "Build log", url, filename: "log.txt",
    contentType: "text/plain", base64Content: "bG9n",
  })) {
    allow(linear("CreateAttachmentFromUpload", { ...attachment(), [key]: value }));
  }
  for (const [key, value] of Object.entries({ title: "log", url })) {
    allow(linear("PrepareFileUpload", { ...upload, issue: { id: OWN }, [key]: value }));
  }
  expect(deny(linear("PrepareFileUpload", { ...upload, assetUrl: url }), /Refused:/).endsWith("Refused: assetUrl.")).toBe(true);
  expect(deny(linear("CreateAttachmentFromUpload", { ...attachment(), size: 12 }), /Refused:/).endsWith("Refused: size.")).toBe(true);
});

for (const [tool, payload] of [
  ["PostComment", comment()],
  ["save_comment", { issueId: OWN_KEY, body: "progress" }],
] as const) {
  test(`[REQ-925] ${tool} distinguishes an existing comment edit from addToReview`, () => {
    for (const field of ["id", "commentId"]) {
      const reason = deny(linear(tool, { ...payload, [field]: EXTERNAL }), /editing an existing comment/);
      expect(reason.endsWith(`Refused: mcp__${SERVER}__${tool} editing an existing comment.`)).toBe(true);
    }
    for (const value of [true, false]) {
      const reason = deny(linear(tool, { ...payload, addToReview: value }), /Refused:/);
      expect(reason.endsWith("Refused: addToReview.")).toBe(true);
    }
  });
}

for (const field of ["state", "stateId"]) {
  test(`[REQ-926] ${field} refuses the duplicate state by text, type or name but allows a UUID`, () => {
    for (const value of [" DuPLiCaTe ", { type: " DUPLICATE " }, { name: " duplicate " }]) {
      const reason = deny(linear("UpdateIssue", { id: OWN, [field]: value }), /merges tickets/);
      expect(reason.endsWith("Refused: state duplicate, which merges tickets.")).toBe(true);
    }
    allow(linear("UpdateIssue", { id: OWN, [field]: EXTERNAL }));
  });
}

test("[REQ-927] multiple own keys appear in scope and in the same-server recovery text in claim order", () => {
  const own: OwnTicket = { ...keyed, also: [
    { tracker: "key", key: "DEMO-3", label: "DEMO-3" },
  ] };
  const denied = mcp(`mcp__${SERVER}__UpdateIssue`, { id: "DEMO-3", title: "blocked" }, "manager", own);
  expect(deny(denied, /Refused:/)).toContain(
    "This session may set the state and assignee of DEMO-7, DEMO-3, comment on them and on their Linear sub-issues, and attach links or files: progress goes in a comment.",
  );
  for (const id of [EXTERNAL, "DEMO-999"]) {
    const decision = mcp(`mcp__${SERVER}__UpdateIssue`, { id, state: "Done" }, "manager", own);
    expect(decision).toEqual({
      kind: "deny",
      reason: 'This session has not read that id. Read DEMO-7, DEMO-3 on the same server first: RetrieveEntities, entities [{type:"Issue", id:"DEMO-7"}, {type:"Issue", id:"DEMO-3"}], selecting identifier, parentIssue and subIssues. Then repeat this call. If the id belongs to another ticket, send the change to triage by SendMessage.',
    });
  }
});

test("[REQ-927] stale sub-issue recovery names every own key, even when it belongs to the second", () => {
  const second = "DEMO-3";
  const own: OwnTicket = { ...keyed, also: [{ tracker: "key", key: second, label: second }] };
  const learned: TrackerIds = {
    schema: 1, key: "l-000000000002",
    servers: { [SERVER]: {
      [second]: { uuid: OTHER, parent: null, at: 0 },
      [SUB_KEY]: { uuid: SUB, parent: second, at: Date.now() - 25 * 60 * 60 * 1000 },
    } },
  };

  const decision = decide({
    role: "manager", own, toolName: `mcp__${SERVER}__PostComment`, toolInput: comment(SUB), learned,
  });

  expect(decision).toEqual({
    kind: "deny",
    reason: 'This session has not read that id. Read DEMO-7, DEMO-3 on the same server first: RetrieveEntities, entities [{type:"Issue", id:"DEMO-7"}, {type:"Issue", id:"DEMO-3"}], selecting identifier, parentIssue and subIssues. Then repeat this call. If the id belongs to another ticket, send the change to triage by SendMessage.',
  });
});

for (const [tool, fields] of [
  ["add_comment", { body: "progress" }],
  ["update_issue", { state: "Done" }],
  ["create_attachment", { url: "https://example.test/log.txt", title: "Log" }],
] as const) {
  test(`[REQ-934] Jira ${tool} requires both target keys to name the manager's ticket`, () => {
    const own: OwnTicket = { tracker: "key", key: "ABC-7", label: "ABC-7" };
    const call = (targets: Record<string, string>) => mcp(`mcp__jira__${tool}`, { ...targets, ...fields }, "manager", own);

    allow(call({ issueKey: "ABC-7", issueId: "ABC-7" }));
    for (const [issueKey, issueId] of [["ABC-7", "ABC-9"], ["ABC-9", "ABC-7"]] as const) {
      expect(call({ issueKey, issueId }).kind).toBe("deny");
      expect(call({ issueId, issueKey }).kind).toBe("deny");
    }
  });
}

test("[REQ-927] GitHub-only scope text omits Linear sub-issues", () => {
  const reason = deny(mcp("mcp__github__update_issue", {
    owner: "example", repo: "product", issue_number: 7, title: "blocked",
  }, "manager", github), /This session may set/);

  expect(reason).toContain("state and assignee");
  expect(reason).not.toContain("Linear sub-issues");
});

test("[REQ-1059] refuses raw mux openers in manager and child sessions but allows triage", () => {
  const commands = [
    ...["new-window", "neww", "split-window", "splitw", "new-session", "new",
      "break-pane", "breakp", "join-pane", "joinp", "move-pane", "movep"].map(op => "tmux " + op),
    ...["tab create", "pane split", "pane move", "agent start", "workspace create"].map(op => "herdr " + op),
  ];
  for (const command of commands) {
    expect(openerIn(command, null)).toBe(command);
    for (const role of ["manager", "child"] as const) {
      expect(deny(bash(command, role, null), /^Refused: /).startsWith("Refused: " + command + ". ")).toBe(true);
    }
    allow(bash(command, "triage"));
  }
  expect(openerIn("printf ready; /usr/bin/tmux neww; herdr tab create", null)).toBe("tmux neww");
});

test("[REQ-1059] distinguishes the active or default server from a literal private server", () => {
  const socket = "/tmp/example-tmux/custom";
  const decideOnSocket = (command: string) => decide({
    role: "manager", own: null, toolName: "Bash", toolInput: { command }, ownTmuxSocket: socket,
  });
  for (const [blocked, allowed, opener] of [
    ["tmux -L default neww", "tmux -L test neww", "tmux neww"],
    ["tmux -L custom splitw", "tmux -L other splitw", "tmux splitw"],
    ["tmux -S " + socket + " new-window", "tmux -S /tmp/example-tmux/other new-window", "tmux new-window"],
    ["tmux -S /tmp/tmux-42/default new", "tmux -S /tmp/tmux-42/private new", "tmux new"],
    ["herdr --session default pane split", "herdr --session isolated pane split", "herdr pane split"],
    ['tmux -L "$SERVER" neww', "tmux -L test neww", "tmux neww"],
    ['herdr --session "$SERVER" tab create', "herdr --session test tab create", "herdr tab create"],
    ["herdr --machine dev --remote host --remote-keybindings emacs tab create", "herdr tab list", "herdr tab create"],
  ]) {
    expect(openerIn(blocked!, socket)).toBe(opener!);
    expect(deny(decideOnSocket(blocked!), /^Refused: /).startsWith("Refused: " + opener + ". ")).toBe(true);
    expect(openerIn(allowed!, socket)).toBeNull();
    allow(decideOnSocket(allowed!));
  }
});

test("[REQ-1059] only the command word counts; mentions and a data heredoc are allowed", () => {
  for (const text of [
    'rg "tmux new-window" docs', 'git commit -m "herdr tab create"', "echo tmux split-window",
    "cat <<'DATA'\nherdr tab create\ntmux neww\nDATA",
  ]) {
    expect(openerIn(text, null)).toBeNull();
    allow(bash(text));
  }
  expect(openerIn("cat <<'DATA'\ntmux neww\nDATA\nherdr pane split", null)).toBe("herdr pane split");
});

test("[REQ-1083] an escaped quote keeps substitution syntax literal until the ANSI-C string ends", () => {
  const comment = "gh issue comment 7 -R example/product --body $'it\\'s $(literal)'";
  expect(openerIn(comment, null)).toBeNull();
  allow(bash(comment));

  const withSubstitution = comment + " $(tmux neww)";
  expect(openerIn(withSubstitution, null)).toBe("tmux neww");
  deny(bash(withSubstitution), /^Refused: tmux neww\./);
});

test("[REQ-1060] accepts the current documented manager dry-run but refuses print-line", () => {
  const command = 'bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null "${CLAUDE_PLUGIN_ROOT}/scripts/ticket-window.ts" ' + flags;
  allow(bash(command + " --dry-run"));
  deny(bash(command + " --print-line"), /./);
});

test("[REQ-1059] shell wrappers, substitutions and tmux subcommands do not hide an opener", () => {
  for (const command of [
    "printf %s $(tmux neww)", "printf %s `tmux neww`", "diff <(tmux neww) data",
    "if tmux neww; then true; fi", "if true; then tmux neww; fi", "while true; do tmux neww; done",
    "{ tmux neww; }", "! tmux neww", "time tmux neww", "timeout 5 tmux neww",
    "nohup tmux neww", "env A=b tmux neww", "nice -n 5 tmux neww", "caffeinate -i tmux neww",
    "function f { tmux neww; }", "tmux list-panes \\; neww", "tmux list-panes ';' neww",
    "tmux split", "tmux new-w", "tmux new-s", "tmux new-pane", "tmux newp",
    "herdr worktree create", "herdr worktree open", '"$HERDR_BIN_PATH" tab create',
    '"${HERDR_BIN_PATH:-herdr}" pane split', "printf %s $'it\\'s'; tmux neww",
  ]) {
    expect(openerIn(command, null)).not.toBeNull();
    expect(deny(bash(command), /^Refused: /).endsWith(
      "or a private server with its name written out, not in a variable (tmux -L <name>, herdr --session <name>).",
    )).toBe(true);
  }
  for (const command of ["tmux ne", "tmux new-", 'bash -c "tmux neww"', "true # tmux neww"]) {
    expect(openerIn(command, null)).toBeNull();
    allow(bash(command));
  }
});
const questionInput = {
  questions: [{ question: "Which region?", header: "Region", multiSelect: false, options: [
    { label: "East", description: "Use the east region" },
    { label: "West", description: "Use the west region" },
  ] }],
};

for (const role of ["triage", "manager"] as const) {
  test("[REQ-1402] " + role + " can ask and enter plan mode but cannot supply an answer", () => {
    const call = (toolName: string, toolInput: unknown) => decide({ role, own: null, toolName, toolInput });
    allow(call("AskUserQuestion", questionInput));
    allow(call("AskUserQuestion", { ...questionInput, answers: {} }));
    expect(deny(call("AskUserQuestion", { ...questionInput, answers: { "Which region?": "East" } }), /Only the user/))
      .toBe("Only the user answers a question. Call it again without answers.");
    allow(call("EnterPlanMode", {}));
  });
}

test("[REQ-1402] a child must send its question or plan to the manager instead", () => {
  const call = (toolName: string, toolInput: unknown) => decide({ role: "child", own: null, toolName, toolInput });
  for (const toolInput of [questionInput, { ...questionInput, answers: { "Which region?": "East" } }]) {
    expect(deny(call("AskUserQuestion", toolInput)))
      .toBe("Nobody reads this pane. Send the question to your manager with SendMessage, with the options and your recommendation, and wait for the reply.");
  }
  expect(deny(call("EnterPlanMode", {})))
    .toBe("Nobody reads this pane, so nobody can approve a plan here. Write the plan to a file, send its path to your manager with SendMessage, and wait for the reply.");
  allow(call("Bash", { command: "git status" }));
});
