import { expect, test } from "bun:test";
import { join } from "node:path";
import { bindRole, inScratch, initGit, programTestLimit, runBun, scratchGit, sessionId } from "../gate-program-test-support.ts";
import { managedRole } from "../hooks/lib/managed-role.ts";

const program = join(import.meta.dir, "managed-role.ts");

test("[REQ-1504] prints the owned role, or null, with exit zero", () => {
  for (const [binding, id, role] of [
    ["manager", sessionId, "manager"],
    ["child", sessionId, "child"],
    ["triage", sessionId, null],
    ["child", "nested-session-1234", null],
    ["manager", undefined, null],
  ] as const) {
    inScratch((root) => {
      const cwd = scratchGit(root);
      initGit(cwd);
      const state = join(root, "state");
      if (binding === "triage") {
        bindRole(state, binding, sessionId, "t-4e681b482ab74e9da319e0633940f489");
        expect(managedRole(id, { ORCHESTRATOR_STATE_DIR: state }, root)).toBe("triage");
      } else {
        bindRole(state, binding);
      }
      const result = runBun(program, cwd, { state, env: { CLAUDE_CODE_SESSION_ID: id } });
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ role });
    });
  }
}, programTestLimit);
