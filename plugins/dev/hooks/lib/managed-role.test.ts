import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childRules, managedRole } from "./managed-role.ts";
import { bindRole, inScratch, recordKey, sessionId } from "../../gate-program-test-support.ts";

test("[REQ-1503] resolves only the role of a valid, owned binding", () => inScratch((home) => {
  const state = join(home, "override");
  const env = { ORCHESTRATOR_STATE_DIR: state, ORCHESTRATOR_ROLE: "manager" };
  const role = (id = sessionId) => managedRole(id, env, home);
  expect(role()).toBeNull();

  bindRole(state, "child");
  expect(role()).toBe("child");
  expect(role("nested-session-1234")).toBeNull();
  expect(managedRole(undefined, env, home)).toBeNull();
  for (const id of ["../" + sessionId, "short", "a".repeat(65), "under_score"]) {
    expect(role(id), id).toBeNull();
  }

  const record = join(state, "sessions", recordKey + ".json");
  unlinkSync(record);
  expect(role()).toBeNull();
  bindRole(state, "manager", "another-session");
  expect(role()).toBeNull();
  const triageKey = "t-4e681b482ab74e9da319e0633940f489";
  bindRole(state, "triage", sessionId, triageKey);
  expect(role()).toBe("triage");
  writeFileSync(join(state, "sessions", triageKey + ".json"), "{damaged");
  expect(role()).toBeNull();

  for (const key of ["1-abc12345", "s-1234567", "s-" + "a".repeat(73), "s-abc_12345"]) {
    bindRole(state, "manager", sessionId, key);
    expect(role(), key).toBeNull();
  }
  for (const key of ["s-abc12345", "s-" + "a".repeat(72)]) {
    bindRole(state, "manager", sessionId, key);
    expect(role(), key).toBe("manager");
  }
  for (const id of ["a".repeat(8), "b".repeat(64), "short", "a".repeat(65), "under_score"]) {
    writeFileSync(join(state, "by-session", id), recordKey + "\n");
    writeFileSync(record, JSON.stringify({ sessionId: id, role: "manager" }));
    expect(role(id), id).toBe(id.length === 8 || id.length === 64 ? "manager" : null);
  }
}));

test("managedRole without process identity still requires an alias", () => inScratch((home) => {
  const state = join(home, "override");
  const env = { ORCHESTRATOR_STATE_DIR: state };
  bindRole(state, "manager");
  const result = spawnSync("ps", ["-o", "lstart=", "-p", String(process.pid)], {
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" }, encoding: "utf8", timeout: 5000,
  });
  expect(result.status, result.stderr).toBe(0);
  const procStart = result.stdout.trim().replace(/\s+/g, " ");
  expect(procStart).not.toBe("");
  writeFileSync(join(state, "sessions", recordKey + ".json"), JSON.stringify({
    sessionId, role: "manager", pid: process.pid, procStart,
  }));
  expect(managedRole(sessionId, env, home)).toBe("manager");
  expect(managedRole("after-clear-1234", env, home)).toBeNull();
}));

test("[REQ-1503] defaults to the supplied home and refuses a relative override", () => inScratch((home) => {
  bindRole(join(home, ".claude", "orchestrator"), "manager");
  expect(managedRole(sessionId, {}, home)).toBe("manager");
  expect(managedRole(sessionId, { ORCHESTRATOR_STATE_DIR: "." }, home)).toBeNull();
  expect(childRules()).toContain("child-route.md");
}));
