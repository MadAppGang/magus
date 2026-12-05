import { expect, test } from 'bun:test';
import { collect, runBun, sandbox, spawnBun } from '../scripts/lib/process-testdata';
import { identity, progress, SELF, MANAGER } from '../tests/testdata';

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
    expect(r.code).toBe(0); expect(r.stderr).toBe('');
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
