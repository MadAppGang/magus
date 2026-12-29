import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { PANEL_LEGEND, hookContext, needsYouReminder, sessionStartBrief } from './panel-brief.ts';
import { NOW, ROOT, record } from '../../tests/testdata';

const plugin = join(ROOT, 'with spaces');
const command = join(plugin, 'scripts', 'orch-state.ts');
const unblock = `bun --cwd "${plugin}" --env-file=/dev/null --config=/dev/null "${command}" unblock`;
const blocked = (reason: string) => record({ blocked: { reason, since: NOW - 12 * 60_000 } });

test('REQ-1: the legend explains activity, attention, completion and unreadable state', () => {
  for (const [state, explanation] of Object.entries({ working: 'turn', idle: 'at rest', waiting: 'dependency', 'needs you': 'dialog', done: 'orch-state done', gone: 'not a failure', unknown: 'could not read' })) {
    const line = PANEL_LEGEND.split('\n').find(l => l.startsWith('- ' + state + ':'));
    expect(line).toContain(explanation);
  }
  expect(PANEL_LEGEND).not.toContain('or are blocked');
});

test('REQ-2: a blocked start identifies the row and tells the session how to answer and unblock', () => {
  const r = blocked('choose a window');
  const brief = sessionStartBrief(r, NOW, command);
  for (const s of [r.role, r.key, r.ticket!.id, PANEL_LEGEND, 'needs you since', '12m ago', '"choose a window"', unblock]) expect(brief).toContain(s);
});

test('REQ-2: the own row distinguishes active, waiting and done without an unblock instruction', () => {
  const dep = { kind: 'session' as const, ref: 'downstream', since: NOW - 1000, doneAt: null, note: null };
  for (const [state, r] of [['active', record()], ['waiting', record({ deps: [dep], holds: [{ what: 'staging', since: NOW }] })], ['done', record({ state: 'done', doneAt: NOW })]] as const) {
    const brief = sessionStartBrief(r, NOW, command);
    expect(brief).toContain("This session's row now: " + state);
    expect(brief).not.toContain(unblock);
    expect(needsYouReminder(r, NOW, command)).toBeNull();
    if (state === 'waiting') { expect(brief).toContain(dep.ref); expect(brief).toContain('staging'); }
  }
});

test('REQ-2: both messages escape the reason on one line and limit it before quoting', () => {
  const prefix = 'pick "one"\n' + 'x'.repeat(289);
  expect(prefix.length).toBe(300);
  for (const render of [sessionStartBrief, needsYouReminder]) {
    const text = render(blocked(prefix + 'OVERFLOW'), NOW, command)!;
    expect(text).toContain(JSON.stringify(prefix).slice(0, -1));
    expect(text).not.toContain(prefix.slice(-20) + 'O');
    expect(text).toContain(unblock);
    expect(render(blocked('pick "one"\nnow'), NOW, command)).toContain(JSON.stringify('pick "one"\nnow'));
  }
});

for (const event of ['SessionStart', 'UserPromptSubmit'] as const) test('REQ-2: one JSON context line for ' + event, () => {
  const text = 'line one\nline two';
  const line = hookContext(event, text).trimEnd();
  expect(line.split('\n')).toHaveLength(1);
  expect(JSON.parse(line)).toEqual({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
});

test('[REQ-1111] a blocked child points to its manager, while a blocked manager still needs the user', () => {
  const manager = { ...blocked('choose a window'), ticket: null, name: 'api-manager' };
  const child = { ...manager, role: 'child' as const, name: 'api-child' };
  const brief = sessionStartBrief(child, NOW, command);
  const rowLine = "This session's row now: blocked, with its manager";
  expect(brief).toContain(rowLine);
  expect(brief.slice(0, brief.indexOf(rowLine))).toContain(child.name);
  expect(brief).toContain('choose a window');
  expect(sessionStartBrief(manager, NOW, command)).toContain('needs you since');
});
