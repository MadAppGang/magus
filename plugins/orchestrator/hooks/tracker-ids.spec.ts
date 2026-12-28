import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { sandbox, runBun } from "../scripts/lib/process-testdata";
import { whileLockHeld } from "../scripts/lib/lock-process-testdata";
import { readTrackerIds, trackerIdsPath } from "../scripts/lib/tracker-ids";
import { comment, issuePage, OWN, OWN_KEY, SUB, SUB_KEY } from "../scripts/lib/testdata/linear-issues";
import { identity, MANAGER, SELF } from "../tests/testdata";

const learnEvent = (server: string, mcpName: string, name = "RetrieveEntities") => JSON.stringify({
  hook_event_name: "PostToolUse",
  session_id: SELF,
  tool_name: `mcp__${server}__${name}`,
  tool_input: { entities: [{ type: "Issue", id: OWN_KEY }] },
  tool_response: JSON.stringify(issuePage()),
  mcp_server: { name: mcpName },
});
const guardEvent = (server: string) => JSON.stringify({
  hook_event_name: "PreToolUse", session_id: SELF, tool_name: `mcp__${server}__PostComment`, tool_input: comment(),
});

for (const [server, reportedName] of [["plugin_linear_linear", "linear"], ["claude_ai_Linear", "Linear"]]) {
  test(`[REQ-909] ${server} read teaches the guard despite another mcp_server.name`, async () => {
    const s = sandbox();
    try {
      s.identity(identity({ ticket: { id: OWN_KEY, url: null } }));
      s.alias(SELF, MANAGER);
      const before = await runBun(s, "hooks/guard.ts", [], guardEvent(server!));
      expect(before.code).toBe(0);
      expect(JSON.parse(before.stdout).hookSpecificOutput.permissionDecision).toBe("deny");

      const learned = await runBun(s, "hooks/tracker-ids.ts", [], learnEvent(server!, reportedName!));
      expect(learned.code).toBe(0);
      const ids = readTrackerIds(s.ctx, MANAGER);
      expect(Object.keys(ids.servers)).toEqual([server!]);
      expect(ids.servers[server!]?.[OWN_KEY]).toEqual({ uuid: OWN, parent: null, at: expect.any(Number) });
      expect(ids.servers[server!]?.[SUB_KEY]).toEqual({ uuid: SUB, parent: OWN_KEY, at: expect.any(Number) });
      expect(await runBun(s, "hooks/guard.ts", [], guardEvent(server!))).toEqual({ code: 0, stdout: "", stderr: "" });
    } finally { s.cleanup(); }
  }, 15_000);
}

for (const [role, name] of [["manager", "ReadFile"], ["child", "ListIssues"], ["triage", "SearchEntities"], [null, "GetIssue"]] as const) {
  test(`[REQ-909] ${role ?? "unbound"} ${name} does not teach issue-shaped output`, async () => {
    const s = sandbox();
    try {
      if (role) {
        s.identity(identity({ role, ticket: { id: OWN_KEY, url: null } }));
        s.alias(SELF, MANAGER);
      }
      expect((await runBun(s, "hooks/tracker-ids.ts", [], learnEvent("linear-server", "linear", name))).code).toBe(0);
      expect(existsSync(trackerIdsPath(s.ctx, MANAGER))).toBe(false);
    } finally { s.cleanup(); }
  }, 15_000);
}

test("[REQ-909] an occupied record lock makes learning skip with a warning and exit zero", async () => {
  const s = sandbox();
  try {
    s.identity(identity({ ticket: { id: OWN_KEY, url: null } }));
    s.alias(SELF, MANAGER);
    const result = await whileLockHeld(s, "rec-" + MANAGER,
      () => runBun(s, "hooks/tracker-ids.ts", [], learnEvent("linear-server", "linear")));
    expect(result.code).toBe(0);
    expect(result.stderr).toMatch(/lock|busy|skip|writing/i);
    expect(existsSync(trackerIdsPath(s.ctx, MANAGER))).toBe(false);
    expect((await runBun(s, "hooks/tracker-ids.ts", [], learnEvent("linear-server", "linear"))).code).toBe(0);
    expect(readTrackerIds(s.ctx, MANAGER).servers["linear-server"]?.[OWN_KEY]?.uuid).toBe(OWN);
  } finally { s.cleanup(); }
}, 15_000);

test("[REQ-920] ListIssues with untyped rows teaches the guard an own UUID", async () => {
  const s = sandbox();
  try {
    s.identity(identity({ ticket: { id: OWN_KEY, url: null } }));
    s.alias(SELF, MANAGER);
    const event = {
      ...JSON.parse(learnEvent("linear-server", "linear", "ListIssues")),
      tool_response: JSON.stringify({ issues: [{ id: OWN, identifier: OWN_KEY }] }),
    };

    expect((await runBun(s, "hooks/tracker-ids.ts", [], JSON.stringify(event))).code).toBe(0);
    expect(readTrackerIds(s.ctx, MANAGER).servers["linear-server"]?.[OWN_KEY]?.uuid).toBe(OWN);
    expect(await runBun(s, "hooks/guard.ts", [], guardEvent("linear-server"))).toEqual({ code: 0, stdout: "", stderr: "" });
  } finally { s.cleanup(); }
}, 15_000);
