import { expect } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { productHash } from "../record-store";
import { pluginRoot } from "../process-testdata";

export function seedPushDecision(state: string, repo: string, granted: boolean) {
  const folder = join(state, "grants"), at = Date.now();
  mkdirSync(folder, { recursive: true });
  const choice = { id: "push", deploy: null, at };
  writeFileSync(join(folder, productHash(repo) + ".json"), JSON.stringify({
    schema: 1, repo, offered: [choice],
    grants: granted ? [{ ...choice, session: "test-session", toolUseId: "toolu_test" }] : [],
  }));
}

export function expectPushSettings(line: string, state: string, claim: string) {
  expect(claim).toMatch(/^l-[A-Za-z0-9-]{8,72}$/);
  const path = join(state, "launch-settings", claim + ".json");
  const matches = [...line.matchAll(/\s--settings\s+(\S+)/g)];
  expect(matches.map(match => match[1])).toEqual([path]);
  const { permissions } = JSON.parse(readFileSync(path, "utf8"));
  const routine = join(pluginRoot, "scripts", "routine.ts");
  expect(permissions.allow).toEqual([
    `Bash(bun --cwd "${pluginRoot}" --env-file=/dev/null --config=/dev/null "${routine}" push)`,
  ]);
  expect(permissions.allow[0]).not.toMatch(/[*?]/);
}
