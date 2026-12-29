// The orchestrator status mod's state contract and the state record's shapes.
// Self-contained: no import, no reference. Every name is led by `Orchestrator`, so it
// cannot collide when another plugin's type root receives this file. The bun side
// (scripts/lib/state-core.ts, hooks/status/model.ts) declares the same shapes as TS types.

export type OrchestratorRole = 'triage' | 'manager' | 'child'

export type OrchestratorTicket = { id: string; url: string | null }

export type OrchestratorTask = { n: number; step: string; who: string; state: string }

export type OrchestratorDepKind = 'session' | 'pr' | 'release'

export type OrchestratorDep = {
  kind: OrchestratorDepKind
  /** session: a family key or a name; pr: a full URL; release: `<artifact> <version>` */
  ref: string
  note: string | null
  since: number
  doneAt: number | null
}

export type OrchestratorHold = { what: string; since: number }

/** Which multiplexer owns a session's pane, and which runs inside which when both are present. */
export type OrchestratorMux = { kind: 'tmux' | 'herdr'; nesting: 'herdr-in-tmux' | 'tmux-in-herdr' | null }

/** A question for the user; `where` is the session that asks it, by name. Open while `closedAt` is null. */
export type OrchestratorAsk = { id: string; text: string; where: string; since: number; closedAt: number | null; answer: string | null }

/** One change of a task's state; `from` is null for a task that is new in its table. */
export type OrchestratorMove = { at: number; step: string; from: string | null; to: string }

/** A ticket triage filed out of what a running job found. */
export type OrchestratorFiled = { job: string; ticket: string; url: string | null; at: number }

/** `<stateDir>/notes/<key>.json`: what is kept of a session beside its progress. */
export type OrchestratorNotes = {
  schema: 1
  key: string
  rev: number
  updatedAt: number
  /** whose notes they are, as of the last write; null in a file no write has named one in */
  owner: { name: string | null; product: string; parent: string | null } | null
  /** the number of the next question's id */
  nextAsk: number
  asks: OrchestratorAsk[]
  moves: OrchestratorMove[]
  filed: OrchestratorFiled[]
}

/** `sessions/<key>.json`, `progress/<key>.json` and `notes/<key>.json` of the state dir, merged: the read view. */
export type OrchestratorRecord = {
  schema: 1
  key: string
  sessionId: string
  previousIds: string[]
  role: OrchestratorRole
  name: string | null
  ticket: OrchestratorTicket | null
  /** the parent's family key, never a session id */
  parent: string | null
  product: string
  cwd: string
  pid: number | null
  procStart: string | null
  herdr: { pane: string; tab: string | null; workspace: string | null } | null
  /** the multiplexer owning the session's own pane at its last bind; null outside both, or not recorded */
  mux: OrchestratorMux | null
  createdAt: number
  updatedAt: number
  rev: number
  tasks: OrchestratorTask[]
  deps: OrchestratorDep[]
  blocked: { reason: string; since: number } | null
  holds: OrchestratorHold[]
  state: 'active' | 'done'
  doneAt: number | null
  asks: OrchestratorAsk[]
  moves: OrchestratorMove[]
  filed: OrchestratorFiled[]
  /** the notes could not be read: the three lists are empty or older than what is there, and must not be shown as "none" */
  notesUnreadable: boolean
  /** the progress file is there and could not be read or parsed: tasks, deps, holds and the block are empty then, and must not be shown as "none" */
  progressUnreadable: boolean
}

/** `<stateDir>/claims/<launch id>.json`: written once by the launcher. */
export type OrchestratorClaim = {
  schema: 1
  key: string
  role: 'manager' | 'child'
  name: string
  ticket: OrchestratorTicket | null
  parent: string | null
  product: string
  createdAt: number
}

/** `unknown`: only where liveness could not be read at all (fs or ps refused). */
export type OrchestratorStatus = 'working' | 'idle' | 'waiting' | 'blocked' | 'done' | 'gone' | 'unknown'

export type OrchestratorRowDep = OrchestratorDep & {
  open: boolean
  problem: 'gone' | 'not found' | null
  /** a session dependency naming exactly one record: that session's label; else null */
  label?: string | null
}

/** A session with an open session dependency that names a row's session in its own scope (its product or its family). */
export type OrchestratorWaiter = { key: string; label: string; role: OrchestratorRole }

/** Something the user has to do: for the row's own session (`self`), or for one of its children, named by `who`. */
export type OrchestratorNeed = { from: 'self' | 'child'; who: string; text: string }

export type OrchestratorTarget =
  | { mux: 'tmux'; pane: string; window: string | null; session: string | null }
  | { mux: 'herdr'; pane: string; tab: string | null }

/** One session of the family as the band and the panel draw it. */
export type OrchestratorRow = {
  key: string
  sessionId: string
  /** distance from the top of the drawn tree */
  depth: number
  role: OrchestratorRole
  /** session file name ?? record name; null hides Msg */
  name: string | null
  /**
   * name ?? ticket id ?? key; a name led by the lower-cased ticket id and `-` reads
   * `<ticket id> <rest of the name>` instead
   */
  label: string
  /** the ticket id `label` leads with, when it does; null otherwise */
  labelTicket: string | null
  ticket: OrchestratorTicket | null
  status: OrchestratorStatus
  /** ms epoch the status began; while the row needs the user, when its first need did */
  since: number | null
  /**
   * what the user has to do for this session, its own need first: Claude Code waiting on the
   * user, or `blocked`. A child's need is on the row of the session that answers for it
   */
  needs: OrchestratorNeed[]
  /** `needs` is not empty */
  needsYou: boolean
  waits: string | null
  progress: { done: number; total: number } | null
  tasks: OrchestratorTask[]
  deps: OrchestratorRowDep[]
  holds: OrchestratorHold[]
  isSelf: boolean
  /** listed by triage as an orphan of its product */
  adopted: boolean
  target: OrchestratorTarget | null
  /** the record's multiplexer, as its session hook bound it; null outside both or not recorded */
  mux: OrchestratorMux | null
  /** the sessions whose open session dependency names this one in their own scope (product or family) */
  waitedOnBy: OrchestratorWaiter[]
  /** The session's process is known to have ended: status gone, or done with no live process. */
  ended: boolean
  /**
   * When the row finished, for folding: done → doneAt; gone → when the band first saw it end;
   * null while it is unfinished, while a session marked done is still blocked, and while its
   * notes cannot be read
   */
  finishedAt: number | null
}

/** Every row of this session's family (the tree rule), not cut to what the band fits. */
export type OrchestratorRowsState = {
  at: number
  selfKey: string | null
  rows: OrchestratorRow[]
  /** why liveness could not be read (`ps` refused or failed), short; null when it was read */
  unreadable: string | null
  /** a newer version of this plugin is installed than the one drawing the band; null otherwise */
  versionNote: string | null
}

/** The panel: closed; open with `key: null` is the session list; open with a key shows that session. */
export type OrchestratorShowState = { open: boolean; key: string | null; page: number }

/** The last capture of the shown session's screen. */
export type OrchestratorScreenState = { key: string | null; lines: string[]; at: number; error: string | null; misses: number }

declare module 'claude-code' {
  interface PluginState {
    orchestrator: {
      rows: OrchestratorRowsState
      show: OrchestratorShowState
      screen: OrchestratorScreenState
    }
  }
}
