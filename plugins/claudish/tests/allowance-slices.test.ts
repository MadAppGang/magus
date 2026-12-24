import { expect } from 'claude-code/testing'
import { test } from './kit'
import { harness, start } from './fake-claudish'
import { SURFACES, mountBand, mountPane } from './ui'
import { ALLOWANCE_BUTTON_KEY } from '../hooks/status/allowance'
import { FORECAST_PANE_ID } from '../hooks/status/domain'

const BAND = { sections: ['accounts', 'alerts', 'burn'] }
const FORECAST = { sections: ['accounts', 'trajectory'], horizon_hours: 144 }
const RENDER = { render: { part: 'panel', columns: 80, appearance: 'dark', session: 'cx@gpt-test' } }
const SESSIONS = { sections: ['sessions'] }

for (const surface of SURFACES) {
  // Phase 4f: the band draws takeover badges and the ┈ switch window from the forecast slice, so a
  // closed panel asks it on the first ok band answer and then every 5 min; never the sessions slice.
  test(`REQ-24 closed forecast panel polls the band slice at 60 seconds and its forecast slice at 5 minutes [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn' })
    await start($, surface)
    await h.clock.advance(1)
    const initial = h.fake.allowanceCalls()
    expect(initial.map(c => c.args)).toEqual([BAND, FORECAST])
    const due = initial[0]!.at + 60_000
    await h.clock.advance(due - h.clock.now() - 1)
    expect(h.fake.allowanceCalls()).toHaveLength(2)
    await h.clock.advance(1)
    expect(h.fake.allowanceCalls().map(c => c.args)).toEqual([BAND, FORECAST, BAND])
    // Ticks at 120, 180 and 240 s ask the band alone; the 300 s tick asks the forecast again.
    await h.clock.advance(initial[0]!.at + 240_000 - h.clock.now())
    expect(h.fake.allowanceCalls().map(c => c.args)).toEqual([BAND, FORECAST, BAND, BAND, BAND, BAND])
    await h.clock.advance(60_000)
    expect(h.fake.allowanceCalls().slice(6).map(c => c.args)).toEqual([BAND, FORECAST])
    expect(h.fake.allowanceCalls().some(c => JSON.stringify(c.args) === JSON.stringify(SESSIONS))).toBe(false)
  })
  test(`REQ-25 an open panel asks its drawing beside the band's slice, and the forecast slice keeps its five minutes [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn' })
    await start($, surface)
    await h.clock.advance(1)
    const began = h.fake.allowanceCalls()[0]!.at
    const b = await mountBand($, surface)
    const before = h.fake.allowanceCalls().length
    await b.press({ key: ALLOWANCE_BUTTON_KEY })
    await h.clock.settle()
    const p = await mountPane($, surface, FORECAST_PANE_ID)
    await h.clock.settle()
    await h.clock.advance(0)
    expect(h.fake.allowanceCalls().slice(before).map(c => c.args).slice(-2)).toEqual([BAND, RENDER])
    await p.redraw()
    expect(await p.find({ type: 'Text', text: /NEXT SWITCH/ })).toBeDefined()
    const count = h.fake.allowanceCalls().length
    await h.clock.advance(60_000)
    expect(h.fake.allowanceCalls().slice(count).map(c => c.args)).toEqual([BAND, RENDER])
    await h.clock.advance(began + 299_000 - h.clock.now())
    expect(h.fake.allowanceCalls().slice(count).some(c => c.args.horizon_hours !== undefined)).toBe(false)
    await h.clock.advance(61_000)
    expect(h.fake.allowanceCalls().slice(count).map(c => c.args)).toContainEqual(FORECAST)
    expect(h.fake.allowanceCalls().some(c => JSON.stringify(c.args) === JSON.stringify(SESSIONS))).toBe(false)
    await p.unmount()
    await b.unmount()
  })
  test(`REQ-29 claudish ignoring sections supplies a whole view without redundant panel calls [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'ignores-sections' })
    await start($, surface)
    await h.clock.advance(1)
    const b = await mountBand($, surface)
    expect(await b.find({ type: 'Button', key: ALLOWANCE_BUTTON_KEY })).toBeDefined()
    const before = h.fake.allowanceCalls().length
    await b.press({ key: ALLOWANCE_BUTTON_KEY })
    await h.clock.settle()
    await h.clock.advance(0)
    // A first open may refresh the band, but whole reports never need another slice.
    for (const call of h.fake.allowanceCalls().slice(before)) expect(call.args).toEqual(BAND)
    const p = await mountPane($, surface, FORECAST_PANE_ID)
    // It does not draw the panel either, and is not asked to.
    expect(await p.find({ type: 'Text', text: 'The forecast needs claudish 15.4.4 or later' })).toBeDefined()
    const count = h.fake.allowanceCalls().length
    await h.clock.advance(60_000)
    expect(h.fake.allowanceCalls().slice(count).map(c => c.args)).toEqual([BAND])
    expect(h.toasts).toHaveLength(0)
    await p.unmount()
    await b.unmount()
  })
  test(`a report in a unit the band does not know draws no row and says so once [${surface}]`, async ($, on) => {
    const answer = {
      contract_version: 1, capabilities: ['allowance'], sections: ['accounts', 'alerts', 'burn'],
      allowance: { generatedAt: '2026-10-07T00:00:00Z', status: 'ok', evidence: 'full', unit: 'furlong', blockedNow: false, accounts: [], alerts: [], burn: {} },
    }
    const h = harness(on, {
      viewAnswer: ({ server, tool }) => tool !== 'allowance_status' ? undefined
        : server === 'claudish' ? { deny: 'not connected' } : { text: JSON.stringify(answer) },
    })
    await start($, surface)
    await h.clock.advance(120_000)
    const b = await mountBand($, surface)
    expect(await b.find({ type: 'Button', key: ALLOWANCE_BUTTON_KEY })).toBeUndefined()
    expect(h.debug.filter(s => /allowance/i.test(s))).toEqual(['claudish allowance: report not read (garbled: report has no known unit)'])
    await b.unmount()
  })
  test(`REQ-29 sections rejection stays quiet, logs once, retries at five minutes without whole-report fallback [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'refused' })
    await start($, surface)
    await h.clock.advance(1)
    const b = await mountBand($, surface)
    expect(await b.find({ type: 'Button', key: ALLOWANCE_BUTTON_KEY })).toBeUndefined()
    const initial = h.fake.allowanceCalls()
    expect(initial).toHaveLength(1)
    const logs = () => h.debug.filter(s => /allowance/i.test(s))
    expect(logs()).toHaveLength(1)
    await h.clock.advance(initial[0]!.at + 300_000 - h.clock.now() - 1)
    expect(h.fake.allowanceCalls()).toHaveLength(1)
    await h.clock.advance(1)
    expect(h.fake.allowanceCalls().map(c => c.args)).toEqual([BAND, BAND])
    expect(logs()).toHaveLength(1)
    expect(h.toasts).toHaveLength(0)
    await b.unmount()
  })
}
