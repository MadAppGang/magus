// The band above the prompt: a pure tree builder. Values and closures in, a tree out; it reads
// no state, writes none, and calls only the actions it was given, from onPress. Every Text
// truncates, never wraps.

import type { RenderElement } from 'claude-code'
import type { OrchestratorStatus } from '../../types'
import { actionButton, actionButtonCell, type Els } from './action-button'
import { roleBadge, statusBadge } from './badge'
import { BADGE_PAD } from './domain'
import { BUTTON_CELLS, type BandModel, type BandRow, type CellPlan } from './layout'

export type RowActionsFns = {
  jump(key: string): void
  show(key: string): void
  open(key: string): void
  msg(key: string): void
}

export type BandActions = RowActionsFns & {
  /** opens the pane's session list */
  more(): void
  /** puts the pane away */
  hide(): void
}

/** A status's theme colour; none for the quiet ones. Gone is a finished session, not a failure. */
export function statusColor(status: OrchestratorStatus, needsYou: boolean): string | undefined {
  if (needsYou) return 'warning'
  switch (status) {
    case 'working':
      return 'success'
    default:
      return undefined
  }
}

/** The props a row's lead (indent and glyph) is drawn with: its status colour, or dim while gone. */
export function leadProps(status: OrchestratorStatus, needsYou: boolean): Record<string, unknown> {
  const color = statusColor(status, needsYou)
  if (color) return { color }
  return status === 'gone' ? { dimColor: true } : {}
}

function cell(els: Els, key: string, width: number, text: string, props: Record<string, unknown> = {}): RenderElement {
  const { Box, Text } = els
  return (
    <Box key={key} width={width} flexShrink={0}>
      <Text wrap="truncate-end" {...props}>{text}</Text>
    </Box>
  ) as RenderElement
}

function row(els: Els, r: BandRow, plan: CellPlan, actions: BandActions): RenderElement {
  const { Box, Text } = els
  const tint = leadProps(r.status, r.needsYou)
  const lead = plan.indent > 0 ? `${r.indent}${r.glyph}` : r.glyph
  return (
    <Box key={`row:${r.key}`} flexDirection="row" gap={1}>
      {cell(els, 'lead', plan.indent + 1, lead, tint)}
      {cell(els, 'label', plan.label, r.label, r.isSelf ? { bold: true } : r.adopted ? { dimColor: true } : {})}
      {plan.role > 0 && (
        <Box key="role" width={plan.role} flexShrink={0}>{roleBadge(els, 'role', r.roleKind, plan.role >= r.role.length + BADGE_PAD ? r.role : r.roleShort)}</Box>
      )}
      {plan.ticket > 0 && cell(els, 'ticket', plan.ticket, r.ticket, { bold: true })}
      <Box key="status" width={plan.status} flexShrink={0}>{statusBadge(els, 'status', r.status, r.needsYou, r.age)}</Box>
      {plan.progress > 0 && cell(els, 'progress', plan.progress, r.progress, { bold: true })}
      <Box key="detail" flexGrow={1} flexShrink={1}>
        {plan.detail > 0 && r.detail !== '' && <Text wrap="truncate-end" {...(r.detailTone === 'attention' ? { color: 'warning' } : { dimColor: true })}>{r.detail}</Text>}
      </Box>
      {plan.jump > 0 && actionButtonCell(els, `jump:${r.key}`, BUTTON_CELLS.jump, 'Jump', 'primary', r.actions.jump ? () => actions.jump(r.key) : null)}
      {actionButtonCell(els, `show:${r.key}`, BUTTON_CELLS.show, 'Show', 'primary', r.actions.show ? () => actions.show(r.key) : null)}
      {plan.open > 0 && actionButtonCell(els, `open:${r.key}`, BUTTON_CELLS.open, 'Open', 'secondary', r.actions.open ? () => actions.open(r.key) : null)}
      {plan.msg > 0 && actionButtonCell(els, `msg:${r.key}`, BUTTON_CELLS.msg, 'Msg', 'secondary', r.actions.msg ? () => actions.msg(r.key) : null)}
    </Box>
  ) as RenderElement
}

/** The header's colour by its tone: error while states are unreadable, warning while a row needs the user. */
function headerColor(model: BandModel): { color?: string } {
  return model.headerTone === 'error' ? { color: 'error' } : model.headerTone === 'attention' ? { color: 'warning' } : {}
}

/**
 * The band: the header (Hide while the pane is open), the rows that fit, and `+N more [More]`.
 * The closing line for folded rows ends the more line when there is one, else follows the rows.
 */
export function bandTree(els: Els, model: BandModel, actions: BandActions): RenderElement {
  const { Box, Text } = els
  const moreButton = actionButton(els, 'more', 'More', 'primary', () => actions.more())
  return (
    <Box flexDirection="column">
      <Box key="header" flexDirection="row" gap={1}>
        <Box flexGrow={1} flexShrink={1}>
          <Text wrap="truncate-end" bold {...headerColor(model)}>{model.header}</Text>
        </Box>
        {model.moreInHeader && <Box flexShrink={0}>{moreButton}</Box>}
        {model.panelOpen && <Box flexShrink={0}>{actionButton(els, 'hide', 'Hide', 'secondary', () => actions.hide())}</Box>}
      </Box>
      {model.rows.map(r => row(els, r, model.plan, actions))}
      {model.more > 0 && !model.moreInHeader && (
        <Box key="more" flexDirection="row" gap={1}>
          <Text wrap="truncate-end" dimColor>{`  +${model.more} more${model.folded !== null ? ` · ${model.folded}` : ''}`}</Text>
          <Box flexShrink={0}>{moreButton}</Box>
        </Box>
      )}
      {model.more === 0 && model.folded !== null && (
        <Text key="folded" wrap="truncate-end" dimColor>{`  ${model.folded}`}</Text>
      )}
    </Box>
  ) as RenderElement
}
