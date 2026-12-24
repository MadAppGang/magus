// What the forecast panel shows. The drawing is claudish's own: it lays the panel out from its report
// for this pane's width and theme, and the lines are put on screen as they came. Nothing here
// computes a forecast or a layout; it only picks which of the drawings held is fit to show, and says
// in one dim line why there is none. Pure: allowance.tsx draws these lines, register.tsx hands them
// the state.

import type { ClaudishAllowance, ClaudishForecastPanel } from '../../types'
import { ALLOWANCE_SLOW_MS } from './allowance-poll'
import { short } from './claudish-source'
import type { PaneLine } from './layout'
import type { AllowanceColors, Appearance } from './palette'

/** Every sentence the panel says on its own, so tests and callers name them rather than retype them. */
export const FORECAST_TEXT = {
  waiting: 'Waiting for claudish',
  unsupported: 'The forecast needs claudish 15.4.4 or later',
  /** no drawing fit to show has arrived yet */
  pending: 'Asking claudish for the forecast',
} as const

/** A drawing older than this is not shown: its times ("switch in 46m") are counted from when it was drawn. */
export const PANEL_KEEP_MS = 2 * ALLOWANCE_SLOW_MS

export type ForecastPanelInput = {
  allowance: ClaudishAllowance
  /** the width the panel is asked at (panelColumns) */
  columns: number
  appearance: Appearance
  now: number
  c: AllowanceColors
}

/**
 * The widest drawing held that this pane can show. One made for another theme is never shown (dark ink
 * on a light page), nor one wider than the pane (it would be cut), nor an old one. One asked narrower
 * stays until the wider one lands.
 */
function usable(panels: readonly ClaudishForecastPanel[], { columns, appearance, now }: ForecastPanelInput): PaneLine[] | null {
  let best: ClaudishForecastPanel | null = null
  for (const p of panels) {
    const fits = p.drawn !== undefined && p.appearance === appearance && p.columns <= columns && now - p.drawn.at < PANEL_KEEP_MS
    if (fits && (best === null || p.columns > best.columns)) best = p
  }
  return best?.drawn?.lines ?? null
}

/** Why the last ask at this pane's width and theme brought nothing; before one is answered, why the last ask at any did. */
function failure(panels: readonly ClaudishForecastPanel[], { columns, appearance }: ForecastPanelInput): string | undefined {
  return (panels.find(p => p.columns === columns && p.appearance === appearance) ?? panels[0])?.failed
}

/** The panel's body: claudish's drawing as sent, or one dim line saying why there is none. */
export function forecastPanelLines(input: ForecastPanelInput): PaneLine[] {
  const { allowance: a, c } = input
  const say = (text: string): PaneLine[] => [[{ text, color: c.dim }]]
  switch (a.kind) {
    case 'probing':
      return say(FORECAST_TEXT.waiting)
    case 'unsupported':
      return say(FORECAST_TEXT.unsupported)
    case 'refused':
      return say(`claudish refused: ${short(a.code)}`)
    case 'none':
      return say(a.reason)
    case 'ready': {
      if (!a.draws) return say(FORECAST_TEXT.unsupported)
      const panels = a.panels ?? []
      const lines = usable(panels, input)
      if (lines !== null) return lines
      const failed = failure(panels, input)
      return say(failed === undefined ? FORECAST_TEXT.pending : `No forecast from claudish: ${failed}`)
    }
  }
}
