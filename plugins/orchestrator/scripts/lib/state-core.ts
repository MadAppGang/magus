// Pure core of the orchestration state record: the schema of the identity,
// progress and claim files, their parsers, the progress operations, family
// keys, and the text formats the CLI, the hooks and the status mod share.
//
// No IO and no imports: nothing here reads the clock, the environment, the
// filesystem or the process table. The time, hashes and process facts are
// passed in, so every function is a plain mapping from arguments to result and
// the mod can import this file across directories.

/** The three levels of an orchestrated family. */
export type OrchestratorRole = "triage" | "manager" | "child";

export type OrchestratorTicket = { id: string; url: string | null };

export type OrchestratorHerdr = { pane: string; tab: string | null; workspace: string | null };

/**
 * The multiplexer that owns the session's own pane, and which multiplexer runs
 * inside which when both are present. null nesting: not nested, or unknown.
 */
export type OrchestratorMux = { kind: "tmux" | "herdr"; nesting: "herdr-in-tmux" | "tmux-in-herdr" | null };

/** `<stateDir>/sessions/<key>.json`: written only by the binding code (SessionStart hook, `register`). */
export type OrchestratorIdentity = {
  schema: 1;
  /** The file's name: `l-<hex>` (launched), `t-<hex>` (triage), `s-<session id>` (registered by hand). */
  key: string;
  /** The session currently bound; the record is owned by the session whose id equals this. */
  sessionId: string;
  /** Session ids bound before (a /clear, a resume of an older id), newest last. */
  previousIds: string[];
  role: OrchestratorRole;
  /** Claim name or `register --name`; a fallback address only. */
  name: string | null;
  ticket: OrchestratorTicket | null;
  /** Further tickets the launcher gave this session to work on the same branch; empty for most. */
  alsoTickets: OrchestratorTicket[];
  /** The parent's family key, never a session id. */
  parent: string | null;
  /** Main checkout of the family's triage. */
  product: string;
  cwd: string;
  /** Claude Code's pid at bind: with `procStart`, the recorded incarnation. */
  pid: number | null;
  /** That process's start time from its session file: C-locale `ps -o lstart=` form, UTC. */
  procStart: string | null;
  herdr: OrchestratorHerdr | null;
  /** The session's multiplexer at its last bind; null outside both, or when none was recorded. */
  mux: OrchestratorMux | null;
  createdAt: number;
  /** ms; strictly increasing per file. */
  updatedAt: number;
};

export type OrchestratorTask = { n: number; step: string; who: string; state: string };

export type OrchestratorDepKind = "session" | "pr" | "release";

export type OrchestratorDep = {
  kind: OrchestratorDepKind;
  /** session: a family key or a name; pr: a full URL; release: `<artifact> <version>`. */
  ref: string;
  note: string | null;
  since: number;
  doneAt: number | null;
};

/**
 * One hold. `pid` and `procStart` name the process that took it, when the
 * taker had a recorded incarnation; a hold that names none counts as taken by
 * whichever process the record is bound to now.
 */
export type OrchestratorHold = { what: string; since: number; pid?: number; procStart?: string | null };

/** `<stateDir>/progress/<key>.json`: written only by the owning session's `orch-state` verbs. */
export type OrchestratorProgress = {
  schema: 1;
  key: string;
  /** +1 per write of this file. */
  rev: number;
  /** ms; strictly increasing per file. */
  updatedAt: number;
  tasks: OrchestratorTask[];
  deps: OrchestratorDep[];
  blocked: { reason: string; since: number } | null;
  holds: OrchestratorHold[];
  state: "active" | "done";
  doneAt: number | null;
};

/** A question for the user. `where` is the session that asks it, by name. Open while `closedAt` is null. */
export type OrchestratorAsk = { id: string; text: string; where: string; since: number; closedAt: number | null; answer: string | null };

/** One change of a task's state; `from` is null for a task that is new in its table. */
export type OrchestratorMove = { at: number; step: string; from: string | null; to: string };

/** Whose notes they are, kept in them: the notes can outlive the identity file, which says it otherwise. `name` is what the user knew the session by. */
export type NotesOwner = { name: string | null; product: string; parent: string | null };

/** A ticket triage filed out of what a running job found. */
export type OrchestratorFiled = { job: string; ticket: string; url: string | null; at: number };

/**
 * `<stateDir>/notes/<key>.json`: what is kept of a session beside its progress.
 * A file of its own: a version of this plugin that does not know these lists
 * rewrites `progress` with only the fields it knows, and never touches this one.
 */
export type OrchestratorNotes = {
  schema: 1;
  key: string;
  /** +1 per write of this file. */
  rev: number;
  /** ms; strictly increasing per file. */
  updatedAt: number;
  /** Renewed with every write; null in a file no write has named one in. */
  owner: NotesOwner | null;
  /** The number of the next question's id. It only grows, so an id never names a second question. */
  nextAsk: number;
  /** In the order they were opened. */
  asks: OrchestratorAsk[];
  /** Oldest first. */
  moves: OrchestratorMove[];
  filed: OrchestratorFiled[];
};

/**
 * The read view every reader uses: the identity file merged with the progress
 * file and the notes file. A missing or bad progress file reads as empty.
 * `updatedAt` is the larger of the identity's and the progress file's values.
 */
export type OrchestratorRecord = OrchestratorIdentity &
  Omit<OrchestratorProgress, "schema" | "key" | "updatedAt"> &
  Pick<OrchestratorNotes, "asks" | "moves" | "filed"> & {
    /** True when the notes file is there and cannot be parsed. The three lists are empty then, and no reader may show them as "none". */
    notesUnreadable: boolean;
    /** The same for the progress file and what comes from it: tasks, deps, holds and the block. */
    progressUnreadable: boolean;
  };

/** `<stateDir>/claims/<launch id>.json`: written once by the launcher, read by the binder. */
export type OrchestratorClaim = {
  schema: 1;
  /** The launch id; it becomes the record's key. */
  key: string;
  role: "manager" | "child";
  name: string;
  ticket: OrchestratorTicket | null;
  /** Further tickets for the same branch (`--also-ticket`); empty for most. */
  alsoTickets: OrchestratorTicket[];
  /** The launcher's own family key, or null when it owns no record. */
  parent: string | null;
  product: string;
  createdAt: number;
};

/** A progress operation, one per `orch-state` write verb. */
export type OrchestratorOp =
  | { op: "tasks"; tasks: readonly OrchestratorTask[] }
  | { op: "dep-add"; kind: OrchestratorDepKind; ref: string; note: string | null }
  | { op: "dep-done"; kind: OrchestratorDepKind; ref: string }
  | { op: "dep-drop"; kind: OrchestratorDepKind; ref: string }
  | { op: "block"; reason: string }
  | { op: "unblock" }
  | { op: "hold"; what: string; pid?: number; procStart?: string | null }
  | { op: "release"; what: string }
  | { op: "done" };

/** What a child that is blocked says instead of "needs you": its manager answers it, or asks the user. */
export const CHILD_BLOCKED = "blocked, with its manager";

/** Length caps `applyOp` applies to text the CLI stores. */
export const TEXT_CAPS = { step: 200, reason: 200, note: 200, ref: 300 } as const;

/** A change of the notes file. */
export type OrchestratorNotesOp =
  | { op: "ask-open"; text: string; where: string }
  | { op: "ask-close"; id: string; answer: string }
  | { op: "moves"; moves: OrchestratorMove[] }
  | { op: "filed"; job: string; ticket: string; url: string | null };

/** What `applyNotes` cuts texts to, in characters, and how many moves and closed asks it keeps. */
export const NOTES_CAPS = { text: 500, where: 200, answer: 500, moves: 40, closedAsks: 20 } as const;

/** Something that must be in place before a repo's next production release. */
export type ReleaseBlock = {
  id: string;
  text: string;
  /**
   * Who set it; `product` is that session's, and `triage` the root of its family when
   * that is a triage. Each is null in a block that was stored without it.
   */
  by: { key: string; name: string; product: string | null; triage: string | null };
  since: number;
  lifted: { by: string; why: string; at: number } | null;
};

/** `<stateDir>/release-blocks/<hash of the repo>.json`; `repo` is the key `repoKeyOf` gives. */
export type ReleaseBlocks = { schema: 1; repo: string; blocks: ReleaseBlock[] };

export type ReleaseBlockOp =
  | { op: "add"; text: string; by: ReleaseBlock["by"] }
  | { op: "lift"; id: string; by: string; why: string };

/** What `applyReleaseBlock` cuts texts to, in characters, and how many lifted blocks it keeps. */
export const RELEASE_BLOCK_CAPS = { text: 500, why: 500, lifted: 20 } as const;

const ROLES: readonly OrchestratorRole[] = ["triage", "manager", "child"];
const DEP_KINDS: readonly OrchestratorDepKind[] = ["session", "pr", "release"];

const SESSION_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const KEY_RE = /^(l|t|s)-[A-Za-z0-9-]{8,72}$/;

/** True when `id` may be used as a session id in a path (`^[A-Za-z0-9-]{8,64}$`). */
export function isSessionId(id: string): boolean {
  return SESSION_ID_RE.test(id);
}

/** True when `key` is a family key (`^(l|t|s)-[A-Za-z0-9-]{8,72}$`). */
export function isFamilyKey(key: string): boolean {
  return KEY_RE.test(key);
}

export function isRole(value: unknown): value is OrchestratorRole {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function isDepKind(value: unknown): value is OrchestratorDepKind {
  return typeof value === "string" && (DEP_KINDS as readonly string[]).includes(value);
}

/** The triage key of a product: `t-` and the first 12 hex digits of sha256(product), passed in as `productHash`. */
export function triageKey(productHash: string): string {
  return `t-${productHash.toLowerCase().slice(0, 12)}`;
}

/** The key of a manager or child registered by hand: `s-<session id>`. */
export function sessionKey(sessionId: string): string {
  return `s-${sessionId}`;
}

/** A launch id from a UUID: `l-` and its 32 hex digits, dashes dropped. */
export function launchKey(uuid: string): string {
  return `l-${uuid.replaceAll("-", "").toLowerCase()}`;
}

// --- parsing --------------------------------------------------------------------

type Obj = Record<string, unknown>;

function parseObject(text: string): Obj | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Obj) : null;
  } catch {
    return null;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return isFiniteNumber(value) ? value : null;
}

function ticketOf(value: unknown): OrchestratorTicket | null {
  if (typeof value !== "object" || value === null) return null;
  const t = value as Obj;
  if (typeof t.id !== "string" || t.id === "") return null;
  return { id: t.id, url: stringOrNull(t.url) };
}

/** The tickets of a list field: each entry that parses as a ticket, the rest dropped; [] when it is not a list. */
function ticketsOf(value: unknown): OrchestratorTicket[] {
  if (!Array.isArray(value)) return [];
  return value.map(ticketOf).filter((t): t is OrchestratorTicket => t !== null);
}

function muxOf(value: unknown): OrchestratorMux | null {
  if (typeof value !== "object" || value === null) return null;
  const m = value as Obj;
  if (m.kind !== "tmux" && m.kind !== "herdr") return null;
  const nesting = m.nesting === "herdr-in-tmux" || m.nesting === "tmux-in-herdr" ? m.nesting : null;
  return { kind: m.kind, nesting };
}

function herdrOf(value: unknown): OrchestratorHerdr | null {
  if (typeof value !== "object" || value === null) return null;
  const h = value as Obj;
  if (typeof h.pane !== "string" || h.pane === "") return null;
  return { pane: h.pane, tab: stringOrNull(h.tab), workspace: stringOrNull(h.workspace) };
}

/**
 * Parses an identity file. Required: `schema` 1, a family `key`, a session id
 * `sessionId`, a `role`, string `product` and `cwd`, numeric `createdAt` and
 * `updatedAt`. The other fields default to empty or null when missing or of the
 * wrong type. Unknown fields are ignored. Returns null for anything else. Never throws.
 */
export function parseIdentity(text: string): OrchestratorIdentity | null {
  const o = parseObject(text);
  if (o === null || o.schema !== 1) return null;
  if (typeof o.key !== "string" || !isFamilyKey(o.key)) return null;
  if (typeof o.sessionId !== "string" || !isSessionId(o.sessionId)) return null;
  if (!isRole(o.role)) return null;
  if (typeof o.product !== "string" || typeof o.cwd !== "string") return null;
  if (!isFiniteNumber(o.createdAt) || !isFiniteNumber(o.updatedAt)) return null;
  const previousIds = Array.isArray(o.previousIds) ? o.previousIds.filter((id): id is string => typeof id === "string") : [];
  const pid = numberOrNull(o.pid);
  return {
    schema: 1,
    key: o.key,
    sessionId: o.sessionId,
    previousIds,
    role: o.role,
    name: stringOrNull(o.name),
    ticket: ticketOf(o.ticket),
    alsoTickets: ticketsOf(o.alsoTickets),
    parent: typeof o.parent === "string" && isFamilyKey(o.parent) ? o.parent : null,
    product: o.product,
    cwd: o.cwd,
    pid: pid !== null && Number.isInteger(pid) && pid > 0 ? pid : null,
    procStart: stringOrNull(o.procStart),
    herdr: herdrOf(o.herdr),
    mux: muxOf(o.mux),
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}

/** An empty progress file for `key`: rev 0, nothing recorded, active. */
export function emptyProgress(key: string): OrchestratorProgress {
  return { schema: 1, key, rev: 0, updatedAt: 0, tasks: [], deps: [], blocked: null, holds: [], state: "active", doneAt: null };
}

function taskOf(value: unknown): OrchestratorTask | null {
  if (typeof value !== "object" || value === null) return null;
  const t = value as Obj;
  if (!isFiniteNumber(t.n) || !Number.isInteger(t.n) || t.n < 1) return null;
  if (typeof t.step !== "string" || typeof t.who !== "string" || typeof t.state !== "string") return null;
  return { n: t.n, step: t.step, who: t.who, state: t.state };
}

function depOf(value: unknown): OrchestratorDep | null {
  if (typeof value !== "object" || value === null) return null;
  const d = value as Obj;
  if (!isDepKind(d.kind) || typeof d.ref !== "string" || !isFiniteNumber(d.since)) return null;
  return { kind: d.kind, ref: d.ref, note: stringOrNull(d.note), since: d.since, doneAt: numberOrNull(d.doneAt) };
}

function holdOf(value: unknown): OrchestratorHold | null {
  if (typeof value !== "object" || value === null) return null;
  const h = value as Obj;
  if (typeof h.what !== "string" || !isFiniteNumber(h.since)) return null;
  if (typeof h.pid !== "number" || !Number.isInteger(h.pid) || h.pid <= 0) return { what: h.what, since: h.since };
  return { what: h.what, since: h.since, pid: h.pid, procStart: stringOrNull(h.procStart) };
}

/**
 * Whether `hold` was taken by the process `owner` is bound to now: its
 * recorded pid and start time are the owner's. A hold that names no process
 * counts as the owner's. A resumed session runs in a new process, so a hold
 * an earlier process took is not its own until it takes it again.
 */
export function heldByCurrent(owner: Pick<OrchestratorIdentity, "pid" | "procStart">, hold: OrchestratorHold): boolean {
  if (hold.pid === undefined) return true;
  if (hold.pid !== owner.pid) return false;
  const start = hold.procStart ?? null;
  return start === null ? owner.procStart === null : sameProcess(start, owner.procStart);
}

function listOf<T>(value: unknown, item: (v: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const v of value) {
    const parsed = item(v);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}

/** Whether `text` is a progress file of `key`. `parseProgress` reads any other text as an empty one. */
export function isProgressOf(text: string, key: string): boolean {
  const o = parseObject(text);
  return o !== null && o.schema === 1 && o.key === key;
}

/**
 * Parses a progress file for `key`. A file that is not JSON, has another
 * schema or names another key reads as `emptyProgress(key)`; malformed list
 * items are dropped. Never throws.
 */
export function parseProgress(text: string | null, key: string): OrchestratorProgress {
  if (text === null) return emptyProgress(key);
  const o = parseObject(text);
  if (o === null || o.schema !== 1 || o.key !== key) return emptyProgress(key);
  const blocked =
    typeof o.blocked === "object" && o.blocked !== null && typeof (o.blocked as Obj).reason === "string" && isFiniteNumber((o.blocked as Obj).since)
      ? { reason: (o.blocked as Obj).reason as string, since: (o.blocked as Obj).since as number }
      : null;
  const rev = isFiniteNumber(o.rev) && Number.isInteger(o.rev) && o.rev >= 0 ? o.rev : 0;
  return {
    schema: 1,
    key,
    rev,
    updatedAt: isFiniteNumber(o.updatedAt) ? o.updatedAt : 0,
    tasks: listOf(o.tasks, taskOf),
    deps: listOf(o.deps, depOf),
    blocked,
    holds: listOf(o.holds, holdOf),
    state: o.state === "done" ? "done" : "active",
    doneAt: numberOrNull(o.doneAt),
  };
}

function emptyNotes(key: string): OrchestratorNotes {
  return { schema: 1, key, rev: 0, updatedAt: 0, owner: null, nextAsk: 1, asks: [], moves: [], filed: [] };
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isAsk(a: Obj): boolean {
  return (
    typeof a.id === "string" && typeof a.text === "string" && typeof a.where === "string" && isFiniteNumber(a.since) &&
    (a.closedAt === null || isFiniteNumber(a.closedAt)) && isStringOrNull(a.answer)
  );
}

function isMove(m: Obj): boolean {
  return isFiniteNumber(m.at) && typeof m.step === "string" && isStringOrNull(m.from) && typeof m.to === "string";
}

function isFiled(f: Obj): boolean {
  return typeof f.job === "string" && typeof f.ticket === "string" && isStringOrNull(f.url) && isFiniteNumber(f.at);
}

/** The list, whole. Throws when it is not one, or holds an item that does not fit: dropping it would lose it at the next write. */
function wholeList<T>(value: unknown, fits: (item: Obj) => boolean, what: string): T[] {
  if (!Array.isArray(value) || !value.every((v: unknown) => typeof v === "object" && v !== null && fits(v as Obj))) throw new Error(`not a list of ${what}`);
  return value as T[];
}

function notesOwnerOf(value: unknown): NotesOwner | null {
  if (typeof value !== "object" || value === null) return null;
  const o = value as Obj;
  return typeof o.product === "string" ? { name: stringOrNull(o.name), product: o.product, parent: stringOrNull(o.parent) } : null;
}

/**
 * Parses the notes file of `key`. A missing file (null) has empty lists.
 * Throws on text that is not this schema, another key's file and a list with a
 * malformed item among them: unlike the progress file, nobody can write these
 * lists again from what they still know.
 */
export function parseNotes(text: string | null, key: string): OrchestratorNotes {
  if (text === null) return emptyNotes(key);
  const o = parseObject(text);
  if (o === null || o.schema !== 1 || o.key !== key) throw new Error(`not the notes of ${key}`);
  if (!isFiniteNumber(o.rev) || !isFiniteNumber(o.updatedAt)) throw new Error(`the notes of ${key} carry no revision`);
  const asks = wholeList<OrchestratorAsk>(o.asks, isAsk, "asks");
  return {
    schema: 1,
    key,
    rev: o.rev,
    updatedAt: o.updatedAt,
    owner: notesOwnerOf(o.owner),
    // Never below what the questions themselves say: a file without the number still gives no id twice.
    nextAsk: Math.max(Number.isSafeInteger(o.nextAsk) ? (o.nextAsk as number) : 1, highestId(asks) + 1),
    asks,
    moves: wholeList<OrchestratorMove>(o.moves, isMove, "moves"),
    filed: wholeList<OrchestratorFiled>(o.filed, isFiled, "filed tickets"),
  };
}

/**
 * Parses the release blocks of `repo`. A missing file (null) has none. Throws
 * on text that is not this schema, as `parseNotes` does.
 */
export function parseReleaseBlocks(text: string | null, repo: string): ReleaseBlocks {
  if (text === null) return { schema: 1, repo, blocks: [] };
  const o = parseObject(text);
  if (o === null || o.schema !== 1 || o.repo !== repo) throw new Error(`not the release blocks of ${repo}`);
  const isBlock = (b: Obj): boolean => {
    const by = b.by as Obj | null | undefined;
    const lifted = b.lifted as Obj | null | undefined;
    return (
      typeof b.id === "string" && typeof b.text === "string" && isFiniteNumber(b.since) &&
      typeof by === "object" && by !== null && typeof by.key === "string" && typeof by.name === "string" &&
      (lifted === null || (typeof lifted === "object" && typeof lifted.by === "string" && typeof lifted.why === "string" && isFiniteNumber(lifted.at)))
    );
  };
  const blocks = wholeList<ReleaseBlock>(o.blocks, isBlock, "release blocks");
  return { schema: 1, repo, blocks: blocks.map((b) => ({ ...b, by: { ...b.by, product: stringOrNull(b.by.product), triage: stringOrNull(b.by.triage) } })) };
}

/**
 * Merges the identity file, the progress file and the notes file into the read
 * view. Null when the identity file is missing or bad (`parseIdentity`); a
 * missing or bad progress file reads as empty, a bad one with
 * `progressUnreadable`, and a notes file `parseNotes` throws on gives
 * `notesUnreadable`. Never throws.
 */
export function parseRecord(identityText: string | null, progressText: string | null, notesText: string | null): OrchestratorRecord | null {
  const identity = identityText === null ? null : parseIdentity(identityText);
  if (identity === null) return null;
  let notes: OrchestratorNotes | null;
  try {
    notes = parseNotes(notesText ?? null, identity.key);
  } catch {
    notes = null;
  }
  return mergeRecord(identity, progressText === null || isProgressOf(progressText, identity.key) ? parseProgress(progressText, identity.key) : null, notes);
}

/**
 * The read view of an identity, its progress and its notes; `stored` and `notes`
 * are null for a file that is there and cannot be read. `updatedAt` is the
 * larger of the first two.
 */
export function mergeRecord(
  identity: OrchestratorIdentity,
  stored: OrchestratorProgress | null,
  notes: OrchestratorNotes | null = emptyNotes(identity.key),
): OrchestratorRecord {
  const progress = stored ?? emptyProgress(identity.key);
  return {
    ...identity,
    rev: progress.rev,
    tasks: progress.tasks,
    deps: progress.deps,
    blocked: progress.blocked,
    holds: progress.holds,
    state: progress.state,
    doneAt: progress.doneAt,
    updatedAt: Math.max(identity.updatedAt, progress.updatedAt),
    asks: notes?.asks ?? [],
    moves: notes?.moves ?? [],
    filed: notes?.filed ?? [],
    notesUnreadable: notes === null,
    progressUnreadable: stored === null,
  };
}

/**
 * Parses a claim file: `schema` 1, a launch `key` (`l-…`), role `manager` or
 * `child`, string `name` and `product`, numeric `createdAt`; `ticket` and
 * `parent` may be null. Null for anything else. Never throws.
 */
export function parseClaim(text: string): OrchestratorClaim | null {
  const o = parseObject(text);
  if (o === null || o.schema !== 1) return null;
  if (typeof o.key !== "string" || !isFamilyKey(o.key) || !o.key.startsWith("l-")) return null;
  if (o.role !== "manager" && o.role !== "child") return null;
  if (typeof o.name !== "string" || typeof o.product !== "string" || !isFiniteNumber(o.createdAt)) return null;
  if (o.parent !== null && o.parent !== undefined && (typeof o.parent !== "string" || !isFamilyKey(o.parent))) return null;
  return {
    schema: 1,
    key: o.key,
    role: o.role,
    name: o.name,
    ticket: ticketOf(o.ticket),
    alsoTickets: ticketsOf(o.alsoTickets),
    parent: typeof o.parent === "string" ? o.parent : null,
    product: o.product,
    createdAt: o.createdAt,
  };
}

/** The live facts a bind records: who is bound now, where, and which process. */
export type OrchestratorBindFacts = {
  sessionId: string;
  cwd: string;
  pid: number | null;
  procStart: string | null;
  herdr: OrchestratorHerdr | null;
  mux: OrchestratorMux | null;
  now: number;
};

/**
 * A lookup of each record's `parent` by key, for `familyRoot` and `inScope`:
 * undefined for a key with no record.
 */
export function parentLookup(records: readonly Pick<OrchestratorIdentity, "key" | "parent">[]): (key: string) => string | null | undefined {
  const byKey = new Map(records.map((r) => [r.key, r.parent] as const));
  return (key) => byKey.get(key);
}

/**
 * The top of `key`'s family: the furthest key its parent chain reaches,
 * a parent with no record included, or `key` itself. A chain that runs into a
 * parent cycle (corrupt records) has the cycle's smallest key as its top, so
 * every member of the cycle gets the same root.
 */
export function familyRoot(key: string, parentOf: (key: string) => string | null | undefined): string {
  return familyRootLookup(parentOf)(key);
}

/**
 * `familyRoot` for many keys over one snapshot of records: each root is
 * computed once, and every key on a walked chain is remembered with it, so
 * each parent link is followed at most once however often a root is asked.
 */
export function familyRootLookup(parentOf: (key: string) => string | null | undefined): (key: string) => string {
  const roots = new Map<string, string>();
  return (key) => {
    const path: string[] = [];
    const at = new Map<string, number>();
    let root: string | undefined;
    for (let k: string = key; ; ) {
      const known = roots.get(k);
      if (known !== undefined) {
        root = known;
        break;
      }
      const cycleAt = at.get(k);
      if (cycleAt !== undefined) {
        root = path.slice(cycleAt).reduce((a, b) => (b < a ? b : a));
        break;
      }
      at.set(k, path.length);
      path.push(k);
      const p = parentOf(k);
      if (typeof p !== "string") {
        root = k;
        break;
      }
      k = p;
    }
    for (const k of path) roots.set(k, root);
    return root;
  };
}

/**
 * The keys above `key` that have a record, nearest first: the parent chain
 * upward, stopping at a parent with no record or where a cycle closes.
 */
export function ancestorsOf(key: string, parentOf: (key: string) => string | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>([key]);
  for (let p = parentOf(key); typeof p === "string" && !seen.has(p) && parentOf(p) !== undefined; p = parentOf(p)) {
    seen.add(p);
    out.push(p);
  }
  return out;
}

/**
 * Whether `other` is in `self`'s scope, the records a session dependency or a
 * hold of `self` reaches: the same product, or the same family. A family spans
 * products when its sessions work in different repos.
 */
export function inScope(
  self: Pick<OrchestratorIdentity, "key" | "product">,
  other: Pick<OrchestratorIdentity, "key" | "product">,
  rootOf: (key: string) => string,
): boolean {
  return other.product === self.product || rootOf(other.key) === rootOf(self.key);
}

/**
 * The identity a claim's first bind writes. `product` is the repository the
 * session works in, which the caller derives from `bind.cwd`: the claim's own
 * product is the launcher's, and a launcher may start a session in another repo.
 */
export function recordFromClaim(claim: OrchestratorClaim, bind: OrchestratorBindFacts, product: string): OrchestratorIdentity {
  return {
    schema: 1,
    key: claim.key,
    sessionId: bind.sessionId,
    previousIds: [],
    role: claim.role,
    name: claim.name,
    ticket: claim.ticket,
    alsoTickets: claim.alsoTickets,
    parent: claim.parent,
    product,
    cwd: bind.cwd,
    pid: bind.pid,
    procStart: bind.procStart,
    herdr: bind.herdr,
    mux: bind.mux,
    createdAt: bind.now,
    updatedAt: bind.now,
  };
}

/** The next value of a per-file `updatedAt`: `max(now, previous + 1)`, so it strictly increases. */
export function nextUpdatedAt(previous: number, now: number): number {
  return Math.max(now, previous + 1);
}

/**
 * Refreshes or rebinds an identity to `bind`. When `bind.sessionId` differs from
 * the bound one, the old id is appended to `previousIds`: the full history of ids
 * bound before, newest last, kept even when an old id is bound again. The key,
 * role, name, parent, product and ticket are kept. `updatedAt` strictly increases.
 */
export function rebindIdentity(identity: OrchestratorIdentity, bind: OrchestratorBindFacts): OrchestratorIdentity {
  const moved = identity.sessionId !== bind.sessionId;
  const previousIds = moved ? [...identity.previousIds.filter((id) => id !== identity.sessionId), identity.sessionId] : identity.previousIds;
  return {
    ...identity,
    sessionId: bind.sessionId,
    previousIds,
    cwd: bind.cwd,
    pid: bind.pid,
    procStart: bind.procStart,
    herdr: bind.herdr,
    mux: bind.mux,
    updatedAt: nextUpdatedAt(identity.updatedAt, bind.now),
  };
}

// --- progress operations ----------------------------------------------------------

/** How many characters `text` has, as the length caps count them. */
export function charCount(text: string): number {
  return [...text].length;
}

/** The first `max` characters of `text`. */
function cap(text: string, max: number): string {
  return text.length > max ? [...text].slice(0, max).join("") : text;
}

/** The fields `applyOp` reads and writes; both a progress file and a record carry them. */
type ProgressFields = Pick<OrchestratorProgress, "rev" | "updatedAt" | "tasks" | "deps" | "blocked" | "holds" | "state" | "doneAt">;

/**
 * Applies one operation and returns a new value; the input is not changed.
 * `rev` becomes `rev + 1` and `updatedAt` becomes `max(now, updatedAt + 1)` on
 * every call. `tasks`, `dep-add`, `block` and `hold` also set `state: active`
 * and `doneAt: null`. Text is capped: step and reason and note at 200, ref at 300.
 *
 * - `tasks` replaces the list (steps capped).
 * - `dep-add` adds a dependency, or re-opens one with the same `depKey`
 *   (`doneAt` cleared, the note replaced when one is given, `since` kept).
 * - `dep-done` sets `doneAt` on the matching dependency; `dep-drop` removes it.
 *   Neither changes anything else when none matches.
 * - `block` sets `blocked` (a fresh `since`); `unblock` clears it.
 * - `hold` adds a hold unless one with the same text exists; one with the same
 *   text taken by another process (`pid`, `procStart`) is replaced, with a new
 *   `since`. `release` removes it.
 * - `done` sets `state: done` and `doneAt: now`.
 */
export function applyOp<T extends ProgressFields>(progress: T, op: OrchestratorOp, now: number): T {
  const next: T = {
    ...progress,
    tasks: [...progress.tasks],
    deps: [...progress.deps],
    holds: [...progress.holds],
    rev: progress.rev + 1,
    updatedAt: nextUpdatedAt(progress.updatedAt, now),
  };
  const reopen = (): void => {
    next.state = "active";
    next.doneAt = null;
  };
  switch (op.op) {
    case "tasks":
      next.tasks = op.tasks.map((t) => ({ n: t.n, step: cap(t.step, TEXT_CAPS.step), who: t.who, state: t.state }));
      reopen();
      break;
    case "dep-add": {
      const ref = cap(op.ref, TEXT_CAPS.ref);
      const note = op.note === null ? null : cap(op.note, TEXT_CAPS.note);
      const key = depKey({ kind: op.kind, ref });
      const i = next.deps.findIndex((d) => depKey(d) === key);
      const existing = i >= 0 ? next.deps[i] : undefined;
      if (existing !== undefined) next.deps[i] = { ...existing, doneAt: null, note: note ?? existing.note };
      else next.deps.push({ kind: op.kind, ref, note, since: now, doneAt: null });
      reopen();
      break;
    }
    case "dep-done": {
      const key = depKey({ kind: op.kind, ref: cap(op.ref, TEXT_CAPS.ref) });
      next.deps = next.deps.map((d) => (depKey(d) === key ? { ...d, doneAt: now } : d));
      break;
    }
    case "dep-drop": {
      const key = depKey({ kind: op.kind, ref: cap(op.ref, TEXT_CAPS.ref) });
      next.deps = next.deps.filter((d) => depKey(d) !== key);
      break;
    }
    case "block":
      next.blocked = { reason: cap(op.reason, TEXT_CAPS.reason), since: now };
      reopen();
      break;
    case "unblock":
      next.blocked = null;
      break;
    case "hold": {
      const entry: OrchestratorHold = op.pid === undefined ? { what: op.what, since: now } : { what: op.what, since: now, pid: op.pid, procStart: op.procStart ?? null };
      const i = next.holds.findIndex((h) => h.what === op.what);
      const existing = i >= 0 ? next.holds[i] : undefined;
      if (existing === undefined) next.holds.push(entry);
      else if ((existing.pid ?? null) !== (op.pid ?? null) || (existing.procStart ?? null) !== (op.procStart ?? null)) next.holds[i] = entry;
      reopen();
      break;
    }
    case "release":
      next.holds = next.holds.filter((h) => h.what !== op.what);
      break;
    case "done":
      next.state = "done";
      next.doneAt = now;
      break;
  }
  return next;
}

// --- notes ------------------------------------------------------------------------

/** The highest number among ids like `a1`, `a2`, …; 0 when there is none. */
function highestId(items: readonly { id: string }[]): number {
  return items.reduce((max, item) => Math.max(max, idNumber(item.id)), 0);
}

function idNumber(id: string): number {
  const n = Number(id.slice(1));
  return Number.isSafeInteger(n) ? n : 0;
}

/**
 * `items` with only the `max` that finished last, beside the unfinished ones.
 * The item with the highest id is one of the `max` whenever it has finished:
 * the next id of a list without a counter is one above it.
 */
function keepLatest<T extends { id: string }>(items: readonly T[], finishedAt: (item: T) => number | null, max: number): T[] {
  const finished = items.filter((item) => finishedAt(item) !== null).sort((a, b) => (finishedAt(a) ?? 0) - (finishedAt(b) ?? 0) || idNumber(a.id) - idNumber(b.id));
  const newest = highestId(items);
  const drop = new Set(finished.filter((item) => idNumber(item.id) !== newest).slice(0, Math.max(0, finished.length - max)));
  return items.filter((item) => !drop.has(item));
}

/** The open question `text` asks, compared as it is stored: cut to its cap. */
export function openAskOf(asks: readonly OrchestratorAsk[], text: string): OrchestratorAsk | undefined {
  const stored = cap(text, NOTES_CAPS.text);
  return asks.find((a) => a.closedAt === null && a.text === stored);
}

/**
 * Applies one operation and returns the new notes, `rev` and `updatedAt`
 * raised; `notes` itself when there is nothing to change. The input is not changed.
 *
 * - `ask-open` adds a question under the id `nextAsk` numbers (`a1`, `a2`, …); an open one
 *   with the same text is that question again, and only its `where` is renewed.
 * - `ask-close` stores the answer of an open question; an id that is unknown or
 *   closed changes nothing. The 20 closed last are kept.
 * - `moves` adds them after the others and keeps the last 40.
 * - `filed` adds a ticket to a job; the same ticket again replaces its entry.
 */
export function applyNotes(notes: OrchestratorNotes, op: OrchestratorNotesOp, now: number): OrchestratorNotes {
  const next = (change: Partial<Pick<OrchestratorNotes, "asks" | "nextAsk" | "moves" | "filed">>): OrchestratorNotes => ({
    ...notes,
    ...change,
    rev: notes.rev + 1,
    updatedAt: nextUpdatedAt(notes.updatedAt, now),
  });
  switch (op.op) {
    case "ask-open": {
      const text = cap(op.text, NOTES_CAPS.text);
      const where = cap(op.where, NOTES_CAPS.where);
      const same = openAskOf(notes.asks, text);
      if (same === undefined) {
        return next({ asks: [...notes.asks, { id: `a${notes.nextAsk}`, text, where, since: now, closedAt: null, answer: null }], nextAsk: notes.nextAsk + 1 });
      }
      return same.where === where ? notes : next({ asks: notes.asks.map((a) => (a === same ? { ...a, where } : a)) });
    }
    case "ask-close": {
      const open = notes.asks.find((a) => a.id === op.id && a.closedAt === null);
      if (open === undefined) return notes;
      const asks = notes.asks.map((a) => (a === open ? { ...a, closedAt: now, answer: cap(op.answer, NOTES_CAPS.answer) } : a));
      return next({ asks: keepLatest(asks, (a) => a.closedAt, NOTES_CAPS.closedAsks) });
    }
    case "moves":
      return op.moves.length === 0 ? notes : next({ moves: [...notes.moves, ...op.moves].slice(-NOTES_CAPS.moves) });
    case "filed":
      return next({ filed: [...notes.filed.filter((f) => f.job !== op.job || f.ticket !== op.ticket), { job: op.job, ticket: op.ticket, url: op.url, at: now }] });
  }
}

/**
 * What moved between two task tables. A task is the same one when its step text
 * is the same, so a renumbered table moves nothing; one whose text is in no old
 * row is the old row with its number, when that row is not another task's.
 * A changed state is a move, and a task with no old row is one from null. The
 * first table of a session moves nothing.
 */
export function movesBetween(before: readonly OrchestratorTask[], after: readonly OrchestratorTask[], now: number): OrchestratorMove[] {
  if (before.length === 0) return [];
  const left = new Set(before);
  const old = new Map<OrchestratorTask, OrchestratorTask>();
  const match = (same: (was: OrchestratorTask, task: OrchestratorTask) => boolean): void => {
    for (const task of after) {
      if (old.has(task)) continue;
      const was = [...left].find((t) => same(t, task));
      if (was === undefined) continue;
      old.set(task, was);
      left.delete(was);
    }
  };
  // The number first among equal texts: two rows may carry the same step.
  match((was, task) => was.step === task.step && was.n === task.n);
  match((was, task) => was.step === task.step);
  match((was, task) => was.n === task.n);
  return after.flatMap((task) => {
    const from = old.get(task)?.state ?? null;
    return from === task.state ? [] : [{ at: now, step: task.step, from, to: task.state }];
  });
}

/**
 * What a triage takes over from the notes of the one before it: the open
 * questions, the filed tickets and the count of questions. Its moves and its
 * answered questions go.
 */
export function carryNotes(old: OrchestratorNotes): OrchestratorNotes {
  return { ...old, rev: old.rev + 1, updatedAt: old.updatedAt + 1, asks: old.asks.filter((a) => a.closedAt === null), moves: [] };
}

const ASK_TAG_RE = /\[([^[\]]+)\]\s*$/;
const OWN_ASK_RE = /^a\d+$/;
const OTHERS_ASK_RE = /\/a\d+$/;

/**
 * The mark a question shown to the user ends with: `[a3]`, or `[a3, a4]` when it
 * settles several asks. Ids are numbered per session, so one of another session
 * is led by its name: `[<session>/a3]`.
 */
export function askTag(ids: readonly string[], session: string | null = null): string {
  // The name's own brackets and commas would end the mark, or cut it in two.
  const lead = session === null ? "" : `${session.replace(/[[\],\s]+/g, " ").trim()}/`;
  return `[${ids.map((id) => lead + id).join(", ")}]`;
}

/**
 * The ids of the asker's own questions in the mark (`askTag`) `question` ends
 * with, each once. Null without a mark; empty when every id in it is led by
 * another session's name.
 */
export function askIdsOf(question: string): string[] | null {
  const parts = (ASK_TAG_RE.exec(question)?.[1] ?? "").split(",").map((part) => part.trim());
  if (!parts.every((part) => OWN_ASK_RE.test(part) || OTHERS_ASK_RE.test(part))) return null;
  return [...new Set(parts.filter((part) => OWN_ASK_RE.test(part)))];
}

/** The notes of one session whose identity file is gone or does not parse. `asks` are all its questions, the closed ones too. */
export type OrphanNotes = { key: string; owner: NotesOwner | null; asks: OrchestratorAsk[]; unreadable: boolean };

/**
 * The notes no identity answers for, by key: those whose identity file is
 * missing or does not parse, when they hold an open question or do not parse
 * themselves (`unreadable`, with no questions and no owner). With `closedToo`,
 * those with only closed questions as well. Both maps are file texts by key, `identities` whole: a file that is there and could not be read
 * belongs in it as "", since a key it does not have counts as gone.
 */
export function orphanNotes(identities: ReadonlyMap<string, string>, notes: ReadonlyMap<string, string>, closedToo = false): OrphanNotes[] {
  const out: OrphanNotes[] = [];
  for (const [key, text] of notes) {
    const identity = identities.get(key);
    if (identity !== undefined && parseIdentity(identity) !== null) continue;
    try {
      const { owner, asks } = parseNotes(text, key);
      if (asks.some((a) => closedToo || a.closedAt === null)) out.push({ key, owner, asks, unreadable: false });
    } catch {
      out.push({ key, owner: null, asks: [], unreadable: true });
    }
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : 1));
}

/**
 * Those a triage answers for: the owner's product is one of `products`, or its
 * parent one of `keys`. Without an owner nobody knows whose they are, so they
 * are every triage's.
 */
export function orphansFor(orphans: readonly OrphanNotes[], products: ReadonlySet<string>, keys: ReadonlySet<string>): OrphanNotes[] {
  return orphans.filter(({ owner }) => owner === null || products.has(owner.product) || (owner.parent !== null && keys.has(owner.parent)));
}

// --- release blocks ---------------------------------------------------------------

/**
 * Applies one operation; the input is not changed, and `blocks` itself comes
 * back when there is nothing to change. `add` gives the next id (`b1`, `b2`,
 * …); `lift` marks an open block lifted, and does nothing for an id that is
 * unknown or lifted. The 20 lifted last are kept.
 */
export function applyReleaseBlock(blocks: ReleaseBlocks, op: ReleaseBlockOp, now: number): ReleaseBlocks {
  if (op.op === "add") {
    const block: ReleaseBlock = { id: `b${highestId(blocks.blocks) + 1}`, text: cap(op.text, RELEASE_BLOCK_CAPS.text), by: op.by, since: now, lifted: null };
    return { ...blocks, blocks: [...blocks.blocks, block] };
  }
  const open = blocks.blocks.find((b) => b.id === op.id && b.lifted === null);
  if (open === undefined) return blocks;
  const lifted = { by: op.by, why: cap(op.why, RELEASE_BLOCK_CAPS.why), at: now };
  const next = blocks.blocks.map((b) => (b === open ? { ...b, lifted } : b));
  return { ...blocks, blocks: keepLatest(next, (b) => b.lifted?.at ?? null, RELEASE_BLOCK_CAPS.lifted) };
}

/** True when the hold's name says it guards a repo's production release, which a release block does. */
export function isReleaseHold(what: string): boolean {
  return holdName(what).endsWith(" production release");
}

/** A hold that guards a production release, as it is listed after the release blocks; `session` is its holder. */
export function releaseHoldText(what: string, session: string): string {
  return `${what} (hold by ${session}; it ends with that session)`;
}

// --- holds ------------------------------------------------------------------------

/**
 * The name a hold excludes others by: the text before the first colon, trimmed,
 * with runs of whitespace collapsed to one space, lower-cased. A text with no
 * colon, or nothing before it, is all name. `"Dev  Cloud: apply"` and
 * `"dev cloud: release"` share the name `dev cloud`.
 */
export function holdName(what: string): string {
  const normalise = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
  const colon = what.indexOf(":");
  const head = colon < 0 ? "" : normalise(what.slice(0, colon));
  return head === "" ? normalise(what) : head;
}

// --- dependencies -----------------------------------------------------------------

/** The identity `dep add/done/drop` match on: `<kind>:<ref>`. */
export function depKey(dep: { kind: OrchestratorDepKind; ref: string }): string {
  return `${dep.kind}:${dep.ref}`;
}

export type DepSpec = { ok: true; kind: OrchestratorDepKind; ref: string } | { ok: false; error: string };

/**
 * Parses a `<kind>:<ref>` argument. The kind is `session`, `pr` or `release`;
 * the ref is trimmed and must be non-empty. A `pr` ref must be a full URL
 * (`https://…`). Never throws.
 */
export function parseDepSpec(text: string): DepSpec {
  const colon = text.indexOf(":");
  if (colon < 0) return { ok: false, error: `expected <kind>:<ref>, got ${JSON.stringify(text)}` };
  const kind = text.slice(0, colon).trim();
  const ref = text.slice(colon + 1).trim();
  if (!isDepKind(kind)) return { ok: false, error: `unknown dependency kind ${JSON.stringify(kind)}; one of: ${DEP_KINDS.join(" ")}` };
  if (ref === "") return { ok: false, error: `the ${kind} dependency needs a ref` };
  if (kind === "pr" && !/^https:\/\/\S+$/.test(ref)) return { ok: false, error: `a pr dependency is the pull request's full URL, got ${JSON.stringify(ref)}` };
  return { ok: true, kind, ref };
}

/** What a session dependency's target looks like to the reader: one entry per record the ref matches. */
export type SessionTargetState = "live" | "done" | "gone";

export type ResolvedDep = OrchestratorDep & { open: boolean; problem: "gone" | "not found" | null };

/**
 * Resolves every dependency of `record`. A `pr` or `release` dependency is open
 * until its `doneAt` is set. A `session` dependency is closed when its `doneAt`
 * is set or its single matching target is done; zero or several matches leave
 * it open with problem `not found`; a target that is gone leaves it open with
 * problem `gone`. `resolveSession(ref)` returns the state of every non-pruned
 * record of the reader's product whose key or name is `ref`.
 */
export function resolveDeps(record: Pick<OrchestratorRecord, "deps">, resolveSession: (ref: string) => readonly SessionTargetState[]): ResolvedDep[] {
  return record.deps.map((dep) => {
    if (dep.doneAt !== null) return { ...dep, open: false, problem: null };
    if (dep.kind !== "session") return { ...dep, open: true, problem: null };
    const matches = resolveSession(dep.ref);
    if (matches.length !== 1) return { ...dep, open: true, problem: "not found" };
    const target = matches[0];
    if (target === "done") return { ...dep, open: false, problem: null };
    return { ...dep, open: true, problem: target === "gone" ? "gone" : null };
  });
}

/** The open dependencies of `record`, resolved as `resolveDeps` does. */
export function openDeps(record: Pick<OrchestratorRecord, "deps">, resolveSession: (ref: string) => readonly SessionTargetState[]): ResolvedDep[] {
  return resolveDeps(record, resolveSession).filter((d) => d.open);
}

// --- tickets ----------------------------------------------------------------------

const BARE_ISSUE_RE = /^#?([1-9][0-9]*)$/;

/**
 * Normalises a ticket id for storage. `#N` or a bare `N` is a GitHub issue:
 * `owner/repo#N` when `originRepo` is known, else `#N`. Anything else is
 * returned as given.
 */
export function normaliseTicketId(id: string, originRepo: string | null): string {
  const m = BARE_ISSUE_RE.exec(id);
  if (m === null) return id;
  return originRepo !== null && originRepo !== "" ? `${originRepo}#${m[1]}` : `#${m[1]}`;
}

// --- the progress table -----------------------------------------------------------

const TABLE_HEADER = ["#", "step", "who", "state"];
const SEPARATOR_CELL_RE = /^:?-+:?$/;

function isTableRow(line: string): boolean {
  return line.trim().startsWith("|");
}

/** Splits a markdown table row into trimmed cells; `\|` is a literal bar. */
function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\" && text[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (ch === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += ch;
    }
  }
  cells.push(cell.trim());
  return cells;
}

/**
 * Reads the progress table from `text`: the first markdown table whose header
 * cells are, case-insensitively, `#`, `Step`, `Who`, `State`. Its rows run until
 * the first line that is not a table row; the separator row is skipped; cells
 * are trimmed and `\|` is a literal bar. `n` comes from the `#` cell, and a row
 * whose `#` is not a positive integer is skipped. Null when there is no such
 * table or it has no rows. Never throws.
 */
export function parseTasksTable(text: string): OrchestratorTask[] | null {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!isTableRow(line)) continue;
    const header = splitRow(line).map((c) => c.toLowerCase());
    if (header.length !== TABLE_HEADER.length || header.some((c, j) => c !== TABLE_HEADER[j])) continue;
    const tasks: OrchestratorTask[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const row = lines[j] ?? "";
      if (!isTableRow(row)) break;
      const cells = splitRow(row);
      if (cells.every((c) => SEPARATOR_CELL_RE.test(c))) continue;
      const nCell = cells[0] ?? "";
      if (!/^[1-9][0-9]*$/.test(nCell)) continue;
      const n = Number.parseInt(nCell, 10);
      if (!Number.isSafeInteger(n)) continue;
      tasks.push({ n, step: cells[1] ?? "", who: cells[2] ?? "", state: cells[3] ?? "" });
    }
    return tasks.length > 0 ? tasks : null;
  }
  return null;
}

function tableCell(text: string): string {
  return text.replace(/\r?\n/g, " ").replaceAll("|", "\\|");
}

/**
 * Renders tasks as the progress table: `| # | Step | Who | State |`,
 * `|---|---|---|---|`, then one `| n | step | who | state |` row per task, a `|`
 * inside a cell written as `\|`. Lines end with `\n`.
 */
export function renderTasksTable(tasks: readonly OrchestratorTask[]): string {
  const rows = tasks.map((t) => `| ${t.n} | ${tableCell(t.step)} | ${tableCell(t.who)} | ${tableCell(t.state)} |`);
  return ["| # | Step | Who | State |", "|---|---|---|---|", ...rows].join("\n") + "\n";
}

const DONE_RE = /^done\b/i;
const CLOSED_RE = /^(moved|dropped)\b/i;

/**
 * Progress as shown: `done` counts tasks whose state starts with `done`;
 * `total` is every task except the closed ones (state starting with `moved` or
 * `dropped`). Null when there are no tasks.
 */
export function progressOf(tasks: readonly OrchestratorTask[]): { done: number; total: number } | null {
  if (tasks.length === 0) return null;
  const done = tasks.filter((t) => DONE_RE.test(t.state.trim())).length;
  const closed = tasks.filter((t) => CLOSED_RE.test(t.state.trim())).length;
  return { done, total: tasks.length - closed };
}

// --- process start times ------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LSTART_RE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) +(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) +(\d{1,2}) +(\d{2}):(\d{2}):(\d{2}) +(\d{4})$/;

/**
 * Reads the C-locale `ps -o lstart=` form `Www Mmm d HH:MM:SS YYYY` (runs of
 * spaces between fields, surrounding whitespace ignored) as a UTC instant, in
 * epoch ms. Null for any other form, including the local day-month form
 * `Www d Mmm HH:MM:SS YYYY`, and for a date that does not exist. Never throws.
 */
export function parseLstart(text: string): number | null {
  const m = LSTART_RE.exec(text.trim());
  if (m === null) return null;
  const month = MONTHS.indexOf(m[2] ?? "");
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const year = Number(m[7]);
  if (hour > 23 || minute > 59 || second > 59) return null;
  const ms = Date.UTC(year, month, day, hour, minute, second);
  const check = new Date(ms);
  if (check.getUTCMonth() !== month || check.getUTCDate() !== day) return null;
  return ms;
}

/**
 * True when a recorded `procStart` and a `ps` lstart name the same process
 * start: both parse (`parseLstart`) and are at most 1 s apart. False when either
 * is missing or does not parse, so an incarnation that cannot be checked is
 * never adopted.
 */
export function sameProcess(procStart: string | null | undefined, lstart: string | null | undefined): boolean {
  if (procStart === null || procStart === undefined || lstart === null || lstart === undefined) return false;
  const a = parseLstart(procStart);
  const b = parseLstart(lstart);
  return a !== null && b !== null && Math.abs(a - b) <= 1000;
}

/**
 * The argv that lists pids with their start time in the form `parseLstart`
 * reads: `ps` under `TZ=UTC LC_ALL=C`, so the store and the mod compare the
 * same string. For one pid: macOS `ps` takes a multi-second path whenever `-p`
 * holds more than one entry, so more pids go through `psAllArgv` instead.
 */
export function psArgv(pids: readonly number[]): string[] {
  return ["env", "TZ=UTC", "LC_ALL=C", "ps", "-o", "pid=,lstart=", "-p", pids.join(",")];
}

/**
 * The argv that lists every process with its start time, in `psArgv`'s form.
 * One `-A` snapshot costs a fraction of a second where a `-p` list of two or
 * more pids costs seconds on macOS.
 */
export function psAllArgv(): string[] {
  return ["env", "TZ=UTC", "LC_ALL=C", "ps", "-A", "-o", "pid=,lstart="];
}

/** `psArgv`'s or `psAllArgv`'s answer: pid → lstart for each running pid listed. */
export function parsePsStarts(stdout: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const line of stdout.split("\n")) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    if (m !== null) out.set(Number(m[1]), m[2] ?? "");
  }
  return out;
}

// --- tmux -------------------------------------------------------------------------

/**
 * Parses a Claude Code session file's `tmux` field. `<session>:@<window>.%<pane>`
 * (e.g. `circle:@95.%474`) gives `{ session, window: '@95', pane: '%474' }`; a bare
 * `%<pane>` gives the pane alone; anything else is null.
 */
export function parseTmuxField(text: string): { session: string | null; window: string | null; pane: string } | null {
  const full = /^(.+):(@\d+)\.(%\d+)$/.exec(text);
  if (full !== null) return { session: full[1] ?? "", window: full[2] ?? "", pane: full[3] ?? "" };
  if (/^%\d+$/.test(text)) return { session: null, window: null, pane: text };
  return null;
}
