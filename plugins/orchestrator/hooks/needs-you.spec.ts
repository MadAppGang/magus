import { expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ancestor, collect, runBun, sandbox, spawnBun } from '../scripts/lib/process-testdata';
import { claim, identity, progress, SELF, MANAGER } from '../tests/testdata';

import { ownedKey } from "../scripts/lib/record-store";

const hook = 'hooks/needs-you.ts';
const silent = { code: 0, stdout: '', stderr: '' };
test('REQ-4: a prompt reminds only the current owner of an outstanding block', async () => {
  const s = sandbox();
  const submit = (id: string) => runBun(s, hook, [], JSON.stringify({ session_id: id, hook_event_name: 'UserPromptSubmit', prompt: 'What do you need?', cwd: s.root }));
  try {
    s.identity(identity()); s.alias(SELF, MANAGER);
    s.progress(progress({ blocked: { reason: 'choose the region', since: Date.now() } }));
    expect(await submit('plain001')).toEqual(silent);
    const r = await submit(SELF);
    expect(r.code).toBe(0);
    expect(r.stdout.trimEnd().split('\n')).toHaveLength(1);
    const body = JSON.parse(r.stdout).hookSpecificOutput;
    expect(body.hookEventName).toBe('UserPromptSubmit');
    for (const text of ['needs you', '"choose the region"', 'unblock']) expect(body.additionalContext).toContain(text);
    s.progress(progress());
    expect(await submit(SELF)).toEqual(silent);
    expect(await runBun(s, hook, [], '{')).toEqual(silent);
  } finally { s.cleanup(); }
});

test('REQ-4: unclosed input fails open without printing', async () => {
  const s = sandbox();
  try { expect(await collect(spawnBun(s, hook), null, 4500)).toEqual(silent); }
  finally { s.cleanup(); }
}, 6000);

for (const stale of [false, true]) test("[REQ-1011] the first prompt recovers a missing or stale start brief; stale=" + stale, async () => {
  const s = sandbox();
  const submit = () => runBun(s, hook, [], JSON.stringify({
    session_id: SELF, hook_event_name: "UserPromptSubmit", prompt: "Continue", cwd: s.root,
  }));
  try {
    s.identity(identity());
    s.alias(SELF, MANAGER);
    const dir = join(s.ctx.stateDir, "briefs"), path = join(dir, MANAGER + ".json");
    if (stale) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path, JSON.stringify({ schema: 1, key: MANAGER, session: "other001", at: Date.now() }));
    }
    const first = await submit();
    expect(first.code).toBe(0);
    expect(JSON.parse(first.stdout).hookSpecificOutput).toEqual({
      hookEventName: "UserPromptSubmit", additionalContext: expect.stringContaining("Orchestrator panel"),
    });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ schema: 1, key: MANAGER, session: SELF, at: expect.any(Number) });
    expect(await submit()).toEqual(silent);
  } finally { s.cleanup(); }
});

test("[REQ-1011] the first prompt binds a claim and includes the role brief", async () => {
  const s = sandbox(), a = await ancestor(s, SELF);
  try {
    s.claim(claim({ product: s.root }));
    const input = JSON.stringify({ session_id: SELF, hook_event_name: "UserPromptSubmit", prompt: "Continue", cwd: s.root });
    const guard = () => a.run("hooks/guard.ts", [], JSON.stringify({
      session_id: SELF, hook_event_name: "PreToolUse", tool_name: "Bash",
      tool_input: { command: "tmux new-window" },
    }));
    expect(await a.run(hook, [], input)).toEqual(silent);
    expect(ownedKey(s.ctx, SELF)).toBeNull();
    expect(await guard()).toEqual(silent);
    const result = await a.run(hook, [], input, { ORCHESTRATOR_CLAIM: MANAGER });
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).hookSpecificOutput).toMatchObject({
      hookEventName: "UserPromptSubmit", additionalContext: expect.stringContaining("Orchestrator panel"),
    });
    expect(ownedKey(s.ctx, SELF)).toBe(MANAGER);
    expect(JSON.parse((await guard()).stdout).hookSpecificOutput).toMatchObject({ permissionDecision: "deny" });
  } finally { await a.stop(); s.cleanup(); }
}, 12_000);
