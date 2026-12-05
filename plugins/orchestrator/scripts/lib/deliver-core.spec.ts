import { expect, test } from 'bun:test';
import { readinessStep, inputBoxShown, progressDue, deliveryKey, parseDeliveryState, parseCancelMarker, lockInfoPid, notRunningAnswer, cancelAnswer, type DeliveryState, type ReadyState, type RestSample } from './deliver-core.ts';

const sample = (at: number, rest: RestSample = 'at-rest') => ({ at, rest, screen: '○ api-manager  idle ' + at + 'ms\n❯ ', screenError: null });
test('REQ-9: changing band text cannot prevent readiness after two continuous seconds at rest', () => {
  let state: ReadyState = { restSince: null };
  for (const at of [1000, 1500, 2000, 2500, 2999, 3000]) {
    const v = readinessStep(state, sample(at));
    expect(v.ready).toBe(at === 3000); state = v.state;
  }
});
for (const interruption of ['working', 'no-agent', 'no-answer'] as const) test('REQ-9: rest must settle again after ' + interruption, () => {
  let state: ReadyState = { restSince: null };
  for (const [at, rest, ready] of [[0, 'at-rest', false], [2100, interruption, false], [2500, 'at-rest', false], [4499, 'at-rest', false], [4500, 'at-rest', true]] as const) {
    const verdict = readinessStep(state, sample(at, rest));
    expect(verdict.ready).toBe(ready); state = verdict.state;
  }
});

test('REQ-9: an unreadable screen or missing input box never licenses a send', () => {
  const state = { restSince: 1000 };
  for (const [screen, screenError, reason] of [[null, 'timed out', 'screen unreadable: timed out'], ['no prompt', null, 'no input box on screen yet']] as const) {
    expect(readinessStep(state, { ...sample(4000), screen, screenError })).toMatchObject({ ready: false, waiting: reason });
  }
});

test('REQ-9: only a leading prompt in the last twelve non-trailing-blank screen lines qualifies', () => {
  const tail = Array(11).fill('history').join('\n');
  expect(inputBoxShown('  ❯ input\n' + tail + '\n\n')).toBe(true);
  expect(inputBoxShown('❯ input\n' + tail + '\nmore')).toBe(false);
  expect(inputBoxShown('quoted ❯ input')).toBe(false);
});

test('REQ-11: report after ten seconds and not again for thirty seconds', () => {
  const startedAt = 900, first = startedAt + 10000;
  expect(progressDue({ startedAt, lastAt: null }, first - 1)).toBe(false);
  expect(progressDue({ startedAt, lastAt: null }, first)).toBe(true);
  expect(progressDue({ startedAt, lastAt: first }, first + 29999)).toBe(false);
  expect(progressDue({ startedAt, lastAt: first }, first + 30000)).toBe(true);
});

const pane = 'w9:pFM', pid = 4242;
const ended: DeliveryState = { schema: 1, pane, pid, phase: 'ended', typed: false, outcome: 'CANCELLED', at: 1000 };
test('REQ-13: only well-formed delivery records and positive holder pids are accepted', () => {
  expect(parseDeliveryState(JSON.stringify(ended))).toEqual(ended);
  for (const value of [null, '{', '[]', '{}', JSON.stringify({ ...ended, schema: 2 }), JSON.stringify({ ...ended, phase: 'other' }), JSON.stringify({ ...ended, typed: 'false' })]) expect(parseDeliveryState(value)).toBeNull();
  expect(parseCancelMarker(String(pid))).toBe(pid);
  expect(lockInfoPid(JSON.stringify({ pid }))).toBe(pid);
  for (const value of [null, '', 'bad', '0', '-1']) expect(parseCancelMarker(value)).toBeNull();
  for (const value of [null, '{', '{}', '{"pid":-1}']) expect(lockInfoPid(value)).toBeNull();
  const keys = ['w9:pFM', '%12', 'a/b', 'a_2fb'].map(deliveryKey);
  expect(new Set(keys).size).toBe(4);
  for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_]+$/);
});

test('REQ-13: only a stopped, matching, ended stage can confirm whether text was typed', () => {
  expect(cancelAnswer(pane, pid, ended, true)).toMatchObject({ code: 0, view: { pane, cancelled: true, typed: false } });
  expect(cancelAnswer(pane, pid, { ...ended, typed: true, outcome: 'SENT' }, true)).toMatchObject({ code: 3, view: { pane, cancelled: false, typed: true, outcome: 'SENT' } });
  for (const uncertain of [null, { ...ended, pid: pid + 1 }, { ...ended, phase: 'typing' as const }]) expect(cancelAnswer(pane, pid, uncertain, true).code).toBe(4);
  expect(cancelAnswer(pane, pid, ended, false).code).toBe(4);
  expect(notRunningAnswer(pane, null)).toMatchObject({ code: 0, view: { pane, running: false, last: null } });
});
