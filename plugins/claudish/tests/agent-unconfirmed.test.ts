// A slot that settled before its agent could be read is unconfirmed, not a mismatch.
// A rejected agent, a different loaded agent, or a slot that ran with no agent read
// stays a mismatch.
import { expect } from 'claude-code/testing'
import { test } from './kit'
import type { ClaudishRun, ClaudishSlot, ClaudishPaneView } from '../types'
import { slotAgent } from '../hooks/status/domain'
import { bandModel, paneAgentLine, paneModel, type BandInput } from '../hooks/status/layout'

const R = 'dev:researcher'
const OTHER = 'dev:other'
const NOW = Date.parse('2026-10-23T00:00:00Z')
function slot(n: string, over: Partial<ClaudishSlot> = {}): ClaudishSlot {
  return {
    slot: n, model: 'gpt-6.1-sol', provider: 'OpenRouter', state: 'RUNNING', reason: null,
    tokensIn: 48_100, tokensOut: 2300, toolCalls: 12, turnsCompleted: 3, idleSeconds: 4,
    lastActivityAt: 0, activity: 'thinking', asked: false, costUsd: null, ...over,
  }
}
function run(id: string, slots: ClaudishSlot[], over: Partial<ClaudishRun> = {}): ClaudishRun {
  return {
    id, epoch: 0, ref: { kind: 'panel', server: 's', token: id, address: `runs/${id}` },
    label: 'plan-review', generation: 1, slots, activityAt: 0, missedPolls: 0,
    missingSince: null, unreachableSince: null, unknownSince: {}, personStops: [],
    waits: {}, lostReason: null, settledAt: null, ...over,
  }
}
function input(list: ClaudishRun[], over: Partial<BandInput> = {}): BandInput {
  const can = { cancel: true, capture: true, spans: true, resize: true }
  return {
    runs: { epoch: 0, starts: {}, list },
    feeds: {
      's#panel': { kind: 'speaks', version: 1, can, declined: 0 },
      's#delegation': { kind: 'speaks', version: 1, can, declined: 0 },
    },
    stops: {}, ledger: { epoch: 0, entries: {} },
    earlier: { runs: 0, done: 0, failed: 0, stopped: 0 },
    bodyColumns: 120, maxRows: 20, now: NOW, panel: { open: false, active: null }, ...over,
  }
}
const view = (r: ClaudishRun, s: ClaudishSlot): ClaudishPaneView => ({
  runId: r.id, slot: s.slot, model: s.model, status: 'live', frame: null, note: null,
})
const pane = (i: BandInput, r: ClaudishRun, s: ClaudishSlot) =>
  paneModel(view(r, s), i.runs, { columns: 80, rows: 20, paint: true }, NOW, i.feeds)

const batch = { kind: 'one', name: R } as const

// 1. Settled before the agent was read: requested, not confirmed, no warning.
const unread: { name: string; over: Partial<ClaudishSlot> }[] = [
  { name: 'FAILED prompt_not_accepted, counters 0',
    over: { state: 'FAILED', reason: 'prompt_not_accepted', turnsCompleted: 0, toolCalls: 0 } },
  { name: 'COMPLETED, counters null',
    over: { state: 'COMPLETED', turnsCompleted: null, toolCalls: null } },
  { name: 'CANCELLED, counters 0',
    over: { state: 'CANCELLED', turnsCompleted: 0, toolCalls: 0 } },
]
for (const c of unread) {
  test(`agent unconfirmed ${c.name}: requested agent never read is not a mismatch`, () => {
    const s = slot('01', { agentRequested: R, agent: null, ...c.over })
    const r = run('a', [s])
    const i = input([r])
    expect(slotAgent(s)).toEqual({ requested: R, loaded: null, name: R, mismatch: false })
    expect(paneAgentLine(s, batch)).toEqual({ text: 'Agent: dev:researcher (requested, not confirmed)', mismatch: false })
    expect(pane(i, r, s).agent).toEqual([{ text: 'Agent: dev:researcher (requested, not confirmed)' }])
    const m = bandModel(i)!
    expect(m.rows.map(x => x.agent)).toEqual([''])
    expect(m.rows.map(x => x.agentMismatch)).toEqual([false])
  })
}

// 2. A rejected agent is a mismatch and names the rejection.
test('agent unconfirmed agent_rejected: stays a mismatch with the rejection detail', () => {
  const s = slot('01', {
    state: 'FAILED', reason: 'agent_rejected', detail: 'agent not found',
    agentRequested: R, agent: null, turnsCompleted: 0, toolCalls: 0,
  })
  const r = run('a', [s])
  const i = input([r])
  expect(slotAgent(s)).toEqual({ requested: R, loaded: null, name: R, mismatch: true })
  const text = 'Agent: none (requested dev:researcher) · agent_rejected: agent not found'
  expect(paneAgentLine(s, batch)).toEqual({ text, mismatch: true })
  expect(pane(i, r, s).agent).toEqual([{ text, color: 'warning' }])
  const m = bandModel(i)!
  expect(m.rows.map(x => x.agentMismatch)).toEqual([true])
})

// 3. A different loaded agent is a mismatch even with no turns or tool calls.
test('agent unconfirmed different loaded agent: stays a mismatch on a settled slot', () => {
  const s = slot('01', {
    state: 'COMPLETED', agentRequested: R, agent: OTHER, turnsCompleted: 0, toolCalls: 0,
  })
  const r = run('a', [s])
  const i = input([r])
  expect(slotAgent(s)).toEqual({ requested: R, loaded: OTHER, name: OTHER, mismatch: true })
  const text = 'Agent: dev:other (requested dev:researcher)'
  expect(paneAgentLine(s, { kind: 'one', name: OTHER })).toEqual({ text, mismatch: true })
  expect(pane(i, r, s).agent).toEqual([{ text, color: 'warning' }])
  const m = bandModel(i)!
  expect(m.rows.map(x => x.agentMismatch)).toEqual([true])
})

// 4. A slot that ran turns or tool calls yet reported no agent is a mismatch.
const ran: { name: string; over: Partial<ClaudishSlot> }[] = [
  { name: 'turns > 0', over: { turnsCompleted: 2, toolCalls: 0 } },
  { name: 'tool calls > 0', over: { turnsCompleted: 0, toolCalls: 5 } },
]
for (const c of ran) {
  test(`agent unconfirmed ran with ${c.name}: no agent read stays a mismatch`, () => {
    const s = slot('01', { state: 'COMPLETED', agentRequested: R, agent: null, ...c.over })
    const r = run('a', [s])
    const i = input([r])
    expect(slotAgent(s)).toEqual({ requested: R, loaded: null, name: R, mismatch: true })
    const text = 'Agent: none (requested dev:researcher)'
    expect(paneAgentLine(s, batch)).toEqual({ text, mismatch: true })
    expect(pane(i, r, s).agent).toEqual([{ text, color: 'warning' }])
    const m = bandModel(i)!
    expect(m.rows.map(x => x.agent)).toEqual(['requested dev:researcher, loaded none'])
    expect(m.rows.map(x => x.agentMismatch)).toEqual([true])
  })
}
