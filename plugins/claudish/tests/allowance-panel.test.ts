// The forecast panel shows the drawing claudish answers to `render`: asked once for this pane's
// width, theme and session, and put on screen cell for cell.

import { expect } from 'claude-code/testing'
import { test } from './kit'
import { harness, start } from './fake-claudish'
import { SURFACES, mountBand, mountPane, paneProps, type Node } from './ui'
import { ALLOWANCE_BUTTON_KEY } from '../hooks/status/allowance'
import { FORECAST_PANE_ID } from '../hooks/status/domain'
import { GOLDEN_ALLOWANCE_AT, GOLDEN_ALLOWANCE_PANEL } from './allowance-scenario'

const SESSION = 'cx@gpt-test'
const COLUMNS = 80

/** A likelihood hill: a card row of nothing but partial blocks, and the marks and words under its axis. claudish's drawing has none. */
const HILL_MARKS = /┃[ ▁-█]*[▁-▇][ ▁-█]*┃|▲|soonest|latest/

type Drawing = { rendered: { lines: (string | [text: string, style: number])[][] } }

/** claudish's lines as text; an empty line takes one blank cell, as the pane draws it. */
const DRAWN = (JSON.parse(GOLDEN_ALLOWANCE_PANEL) as Drawing).rendered.lines
  .map(line => line.map(part => (typeof part === 'string' ? part : part[0])).join('') || ' ')

/** The text of a drawn node, every space kept. */
function textOf(node: unknown): string {
  return typeof node === 'string' ? node : ((node as Node).children ?? []).map(textOf).join('')
}

for (const surface of SURFACES) {
  test(`the forecast panel shows claudish's own drawing for this pane and session, and no likelihood hill [${surface}]`, async ($, on) => {
    const h = harness(on, { allowance: 'draws-panel', activeModel: SESSION, theme: 'dark', now: GOLDEN_ALLOWANCE_AT })
    await start($, surface)
    await h.clock.advance(1)
    const b = await mountBand($, surface)
    expect(await b.find({ type: 'Button', key: ALLOWANCE_BUTTON_KEY })).toBeDefined()
    await b.press({ key: ALLOWANCE_BUTTON_KEY })
    await h.clock.settle()
    await h.clock.advance(0)
    const p = await mountPane($, surface, FORECAST_PANE_ID, paneProps(COLUMNS))
    await h.clock.settle()
    await h.clock.advance(1000)
    await p.redraw()
    const body = await p.find({ type: 'Box', key: 'forecast:body' })
    expect(body).toBeDefined()
    const lines = body!.children.map(textOf)

    expect(lines.filter(l => HILL_MARKS.test(l))).toEqual([])
    expect(h.fake.allowanceCalls().map(c => c.args).filter(a => a.render !== undefined)).toEqual([
      { render: { part: 'panel', columns: COLUMNS, appearance: 'dark', session: SESSION } },
    ])
    // Runs of spaces are the card's layout, so whole lines are compared, spacing included.
    expect(lines).toEqual(DRAWN)
    await p.unmount()
    await b.unmount()
  })
}
