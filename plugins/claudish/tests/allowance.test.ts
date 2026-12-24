import { expect } from 'claude-code/testing'
import { test } from './kit'
import { harness, start, SERVERS, TEAM_TOOL } from './fake-claudish'
import { SURFACES, mountBand, mountPane, bandProps, paneProps, type Mounted } from './ui'
import { ALLOWANCE_BUTTON_KEY, FORECAST_HIDE_KEY } from '../hooks/status/allowance'
import { FORECAST_PANE_ID, SHOW_PANE_ID } from '../hooks/status/domain'
import { FORECAST_TEXT } from '../hooks/status/forecast'
import { GOLDEN_ALLOWANCE_AT, type AllowanceVariant } from './allowance-scenario'
const BAND = { sections: ['accounts', 'alerts', 'burn'] }
const render = (columns = 80, appearance = 'dark') => ({ render: { part: 'panel', columns, appearance, session: 'cx@gpt-test' } })
/** The panel's width and theme of every ask for its drawing. */
const drawingsAsked = (h: ReturnType<typeof harness>) => h.fake.allowanceCalls().map(c => c.args.render).filter(r => r !== undefined) as { columns: number; appearance: string }[]
const row = (band: Mounted) => band.find({ type: 'Button', key: ALLOWANCE_BUTTON_KEY })
const variants: AllowanceVariant[] = ['warn', 'no-render', 'no-evidence', 'unavailable', 'capability-absent', 'unknown-tool-error', 'unknown-tool-reject', 'refused']
for (const surface of SURFACES) {
  for (const allowance of variants) test(`REQ-15 ${allowance} draws allowance row only for an ok report, without runs [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance })
    await start($, surface)
    await h.clock.advance(1)
    const b = await mountBand($, surface)
    if (allowance === 'warn' || allowance === 'no-render') expect(await row(b)).toBeDefined()
    else expect(await row(b)).toBeUndefined()
    expect(h.toasts).toHaveLength(0)
    await b.unmount()
  })
  // The report describes claudish's Codex pool: only a session claudish launched on `cx@`/`codex@`
  // spends it. A plain Claude Code session (unset) and any other route never ask and never draw.
  for (const [activeModel, shown] of [[null, false], ['gpt-test', false], ['or@openai/gpt-test', false], ['cx@gpt-test', true], ['CODEX@gpt-test', true]] as const) {
    test(`allowance row and its poll only on the Codex pool: CLAUDISH_ACTIVE_MODEL_NAME ${activeModel ?? 'unset'} → ${shown ? 'shown' : 'none'} [${surface}]`, async ($, on) => {
      const h = harness(on, { allowance: 'warn', activeModel })
      await start($, surface)
      await h.clock.advance(60_000)
      const b = await mountBand($, surface)
      if (shown) expect(await row(b)).toBeDefined()
      else expect(await row(b)).toBeUndefined()
      expect(h.fake.calls.some(c => c.tool === 'allowance_status')).toBe(shown)
      await b.unmount()
    })
  }
  test(`a forecast panel drawn off the Codex pool is put away and draws nothing [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn', activeModel: null })
    await start($, surface)
    const p = await mountPane($, surface, FORECAST_PANE_ID)
    await h.clock.advance(1)
    expect(h.closes).toContain(FORECAST_PANE_ID)
    expect(h.fake.calls.some(c => c.tool === 'allowance_status')).toBe(false)
    await p.unmount()
  })
  test(`REQ-16 row takes exactly one run-band budget row; run band wins at maxRows 1 [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn' })
    await start($, surface)
    await $.tool.call({ tool: TEAM_TOOL, mode: 'run', path: 'allowance-budget' })
    await h.clock.advance(1000)
    const b = await mountBand($, surface, bandProps(140, 4))
    expect(await row(b)).toBeDefined()
    const runRows = async () => (await b.findAll({ type: 'Box' })).filter(n => n.key?.startsWith('row:')).map(n => n.key)
    const withAllowance = await runRows()
    expect(withAllowance.length).toBeGreaterThan(0)
    await b.redraw(bandProps(140, 1))
    expect(await row(b)).toBeUndefined()
    h.fake.options.allowance = 'unavailable'
    await h.clock.advance(60_000)
    await b.redraw(bandProps(140, 3))
    expect(await row(b)).toBeUndefined()
    expect(await runRows()).toEqual(withAllowance)
    await b.unmount()
  })
  test(`REQ-17 Show reaches ui.open before pane discovery, renders forecast, and Hide closes it [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn' })
    await start($, surface)
    await h.clock.advance(1)
    const b = await mountBand($, surface)
    expect(await row(b)).toBeDefined()
    const before = h.uiCalls.length
    await b.press({ key: ALLOWANCE_BUTTON_KEY })
    expect(h.uiCalls[before]).toBe('open')
    expect(h.panes.map(p => p.id)).toEqual([FORECAST_PANE_ID])
    const p = await mountPane($, surface, FORECAST_PANE_ID)
    await h.clock.settle()
    await h.clock.advance(1)
    await p.redraw()
    expect(await p.find({ type: 'Text', text: /5H LEFT/ })).toBeDefined()
    expect(await p.find({ type: 'Button', key: FORECAST_HIDE_KEY })).toBeDefined()
    await p.press({ key: FORECAST_HIDE_KEY })
    expect(h.closes).toContain(FORECAST_PANE_ID)
    expect(h.panes).toHaveLength(0)
    await p.unmount()
    await b.unmount()
  })
  test(`REQ-17 allowance and run panes are exclusive in both directions [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn' })
    await start($, surface)
    await $.tool.call({ tool: TEAM_TOOL, mode: 'run', path: 'allowance-exclusive' })
    await h.clock.advance(1000)
    const b = await mountBand($, surface)
    await b.press({ key: ALLOWANCE_BUTTON_KEY })
    expect(h.panes.map(p => p.id)).toEqual([FORECAST_PANE_ID])
    await b.redraw()
    const runShow = (await b.findAll({ type: 'Button' })).find(n => n.props.label === 'Show' && n.key !== ALLOWANCE_BUTTON_KEY)
    expect(runShow).toBeDefined()
    await b.press({ key: runShow!.key! })
    expect(h.panes.map(p => p.id)).toEqual([SHOW_PANE_ID])
    await b.redraw()
    await b.press({ key: ALLOWANCE_BUTTON_KEY })
    expect(h.panes.map(p => p.id)).toEqual([FORECAST_PANE_ID])
    await b.unmount()
  })
  for (const allowance of ['warn', 'no-evidence', 'unavailable', 'refused', 'capability-absent', 'unknown-tool-error'] as const)
    test(`REQ-18 ${allowance} cadence at exact boundary [${surface}]`, async ($, on) => {
      const h = harness(on, { allowance })
      await start($, surface)
      await h.clock.advance(1)
      const initial = h.fake.allowanceCalls()
      expect(initial.length).toBeGreaterThan(0)
      const lastAt = initial[initial.length-1]!.at
      // No answer stops the loop. A server without the tool is no claudish answer yet: in the first
      // minute it is probed again in 5 s, every candidate server asked anew.
      const unheard = allowance === 'unknown-tool-error'
      const interval = allowance === 'warn' ? 60_000 : unheard ? 5_000 : 300_000
      await h.clock.advance(lastAt + interval - 1 - h.clock.now())
      expect(h.fake.allowanceCalls()).toHaveLength(initial.length)
      await h.clock.advance(1)
      expect(h.fake.allowanceCalls()).toHaveLength(initial.length + (unheard ? SERVERS.length : 1))
    })
  test(`REQ-18 REQ-25 Show loads the panel's drawing on first open and retains the band refresh threshold [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn' })
    await start($, surface)
    await h.clock.advance(1)
    const b = await mountBand($, surface)
    const initial = h.fake.allowanceCalls().length
    await b.press({ key: ALLOWANCE_BUTTON_KEY })
    // Row actions return void: settle the press's effects and any due timer before asserting.
    await h.clock.settle()
    await h.clock.advance(0)
    // No drawing is asked for before the pane has said its size; its first draw then asks at once.
    expect(h.fake.allowanceCalls().slice(initial).map(c => c.args)).toEqual([BAND])
    const p = await mountPane($, surface, FORECAST_PANE_ID)
    await h.clock.settle()
    await h.clock.advance(0)
    expect(h.fake.allowanceCalls().slice(initial).map(c => c.args)).toEqual([BAND, BAND, render()])
    const afterOpen = h.fake.allowanceCalls().length
    // With the drawing here, another Show before 15 seconds must not refresh the band.
    await p.press({ key: FORECAST_HIDE_KEY })
    await h.clock.settle()
    await h.clock.advance(14_999)
    await b.redraw()
    await b.press({ key: ALLOWANCE_BUTTON_KEY })
    await h.clock.settle()
    expect(h.fake.allowanceCalls()).toHaveLength(afterOpen)
    await p.redraw()
    await p.press({ key: FORECAST_HIDE_KEY })
    await h.clock.advance(1)
    await b.redraw()
    await b.press({ key: ALLOWANCE_BUTTON_KEY })
    await h.clock.settle()
    await h.clock.advance(0)
    expect(h.fake.allowanceCalls().slice(afterOpen).map(c => c.args)).toEqual([BAND, render()])
    await p.unmount()
    await b.unmount()
  })
  /** Show pressed, the pane drawn at `columns` and its first asks answered. */
  const opened = async ($: Parameters<typeof start>[0], h: ReturnType<typeof harness>, columns = 80) => {
    await start($, surface)
    await h.clock.advance(1)
    const b = await mountBand($, surface)
    await b.press({ key: ALLOWANCE_BUTTON_KEY })
    await h.clock.settle()
    const p = await mountPane($, surface, FORECAST_PANE_ID, paneProps(columns))
    await h.clock.settle()
    await h.clock.advance(1)
    return { b, p }
  }
  test(`a resized pane is drawn again for its new width, once, and claudish answering narrower does not ask again [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn', now: GOLDEN_ALLOWANCE_AT })
    const { b, p } = await opened($, h, 100) // the fake draws at 80 whatever it is asked
    for (const columns of [110, 120, 130]) {
      await p.redraw(paneProps(columns))
      await h.clock.advance(100)
    }
    expect(drawingsAsked(h).map(r => r.columns)).toEqual([100])
    // Wider than what it was drawn for: the drawing held stays on screen meanwhile.
    expect(await p.find({ type: 'Text', text: /5H LEFT/ })).toBeDefined()
    await h.clock.advance(20_000)
    await p.redraw(paneProps(130))
    await h.clock.advance(20_000)
    expect(drawingsAsked(h).map(r => r.columns)).toEqual([100, 130])
    await p.redraw(paneProps(10))
    await h.clock.advance(1_000)
    expect(drawingsAsked(h).map(r => r.columns)).toEqual([100, 130, 20])
    await p.unmount()
    await b.unmount()
  })
  test(`a theme change asks for the panel in the new theme and shows none in the old [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn', theme: 'dark', now: GOLDEN_ALLOWANCE_AT })
    const { b, p } = await opened($, h)
    h.fake.options.theme = 'light'
    // A turn's end reads the theme again.
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
    await h.clock.settle()
    await p.redraw()
    expect(await p.find({ type: 'Text', text: FORECAST_TEXT.pending })).toBeDefined()
    await h.clock.advance(1_000)
    await p.redraw()
    expect(drawingsAsked(h).map(r => r.appearance)).toEqual(['dark', 'light'])
    expect(await p.find({ type: 'Text', text: /5H LEFT/ })).toBeDefined()
    await p.unmount()
    await b.unmount()
  })
  test(`a claudish that does not draw is never asked to, and the panel says what it needs [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'no-render' })
    const { b, p } = await opened($, h)
    await h.clock.advance(120_000)
    expect(await row(b)).toBeDefined()
    expect(await p.find({ type: 'Text', text: FORECAST_TEXT.unsupported })).toBeDefined()
    expect(drawingsAsked(h)).toEqual([])
    await p.unmount()
    await b.unmount()
  })
  test(`no drawing is asked for while the panel is closed [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn' })
    const { b, p } = await opened($, h)
    await p.press({ key: FORECAST_HIDE_KEY })
    await p.unmount()
    await h.clock.advance(180_000)
    expect(drawingsAsked(h)).toHaveLength(1)
    await b.unmount()
  })
  test(`a refused drawing leaves the band and its cadence alone, and the panel says why [${surface}]`, async ($, on) => {
    const h = harness(on, {
      allowance: 'warn',
      viewAnswer: ({ args }) => args.render === undefined ? undefined
        : { text: JSON.stringify({ error: { code: 'invalid_args', message: 'no' } }), isError: true },
    })
    const { b, p } = await opened($, h)
    await p.redraw()
    expect(await p.find({ type: 'Text', text: /No forecast from claudish: claudish refused: invalid_args/ })).toBeDefined()
    expect(await row(b)).toBeDefined()
    const before = h.fake.allowanceCalls().length
    await h.clock.advance(59_000)
    expect(h.fake.allowanceCalls()).toHaveLength(before)
    await h.clock.advance(1_000)
    expect(h.fake.allowanceCalls().slice(before).map(c => c.args)).toEqual([BAND, render()])
    await p.unmount()
    await b.unmount()
  })
  test(`too little usage: the panel shows claudish's own sentence, asked every five minutes [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn' })
    const { b, p } = await opened($, h)
    h.fake.options.allowance = 'no-evidence'
    await h.clock.advance(60_000)
    await p.redraw()
    expect(await p.find({ type: 'Text', text: 'Not enough usage recorded yet' })).toBeDefined()
    const asked = drawingsAsked(h).length
    await h.clock.advance(299_000)
    expect(drawingsAsked(h)).toHaveLength(asked)
    await h.clock.advance(1_000)
    expect(drawingsAsked(h)).toHaveLength(asked + 1)
    await p.unmount()
    await b.unmount()
  })
  // A /clear dispatches no session.start (SessionEndInput), so the chain must outlive it.
  test(`REQ-19 clear keeps allowance reading and keeps polling at 60 s [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'warn' })
    await start($, surface)
    await h.clock.advance(1)
    await $.session.end({ reason: 'clear', sessionId: 'allowance-old-session', resume: { id: 'allowance-old-session' } })
    const b = await mountBand($, surface)
    expect(await row(b)).toBeDefined()
    const calls = h.fake.allowanceCalls()
    const before = calls.length
    await h.clock.advance(calls[before-1]!.at + 60_000 - 1 - h.clock.now())
    expect(h.fake.allowanceCalls()).toHaveLength(before)
    await h.clock.advance(1)
    expect(h.fake.allowanceCalls()).toHaveLength(before + 1)
    await b.unmount()
  })
}
test('the panel drawn on two surfaces of different widths at once ends with a drawing on each, asked once per width', async ($, on) => {
  const h = harness(on, { allowance: 'warn', now: GOLDEN_ALLOWANCE_AT })
  await start($, 'terminal')
  await h.clock.advance(1)
  const b = await mountBand($, 'terminal')
  await b.press({ key: ALLOWANCE_BUTTON_KEY })
  await h.clock.settle()
  const narrow = await mountPane($, 'terminal', FORECAST_PANE_ID, paneProps(90))
  const wide = await mountPane($, 'desktop', FORECAST_PANE_ID, paneProps(140))
  await h.clock.settle()
  await h.clock.advance(5_000)
  for (const p of [narrow, wide]) expect(await p.find({ type: 'Text', text: /5H LEFT/ })).toBeDefined()
  expect(drawingsAsked(h).map(r => r.columns).toSorted((a, c) => a - c)).toEqual([90, 140])
  await h.clock.advance(40_000)
  expect(drawingsAsked(h)).toHaveLength(2)
  await h.clock.advance(60_000)
  expect(drawingsAsked(h).map(r => r.columns).toSorted((a, c) => a - c)).toEqual([90, 90, 140, 140])
  await narrow.unmount()
  await wide.unmount()
  await b.unmount()
})
