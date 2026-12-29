// What the board shows, and how it is drawn as text. The board is a short pane
// below triage: every question that waits for the user with the session to
// answer it in, what blocks a release, the open tasks of every manager, and
// what moved last. No IO: the caller brings the records, the rows, the release
// blocks, the pane's size and the time.

import { basename } from "node:path";
import { ticketLabel } from "../../hooks/status/model.ts";
import type { OrchestratorRecord, OrchestratorRow } from "../../types/index.d.ts";
import { type OrphanNotes, type ReleaseBlocks, familyRootLookup, heldByCurrent, isReleaseHold, orphansFor, parentLookup, releaseHoldText } from "./state-core.ts";

export type TaskState = "running" | "waiting" | "you" | "next" | "done";

/** What a state text starts with, and what that makes the task. The first match decides. */
const TASK_STATES: readonly (readonly [RegExp, TaskState])[] = [
  [/^(done|moved|dropped)/i, "done"],
  [/^(you|waiting on you|waiting for you|waiting on the user)/i, "you"],
  [/^in progress/i, "running"],
  [/^(waiting|blocked)/i, "waiting"],
];

/** The kind of a task's free state text; one that starts with none of the known words is still to come. */
export function taskState(state: string): TaskState {
  const text = state.trim();
  return TASK_STATES.find(([start]) => start.test(text))?.[1] ?? "next";
}

export type BoardAsk = {
  /** The id of a recorded question; null for a need a session has without one. */
  id: string | null;
  who: string;
  text: string;
  /** The session to answer it in. */
  where: string;
  since: number;
  /** The session that asked has ended. */
  ended: boolean;
};

export type BoardGroup = {
  label: string;
  activity: "needs you" | "working" | "waiting" | "idle" | "unknown";
  done: number;
  total: number;
  /** Tickets triage filed out of this job. */
  filed: number;
  /** The open tasks, in the order of the manager's table. */
  tasks: { step: string; state: Exclude<TaskState, "done"> }[];
};

export type BoardModel = {
  /** Oldest first. */
  asks: BoardAsk[];
  releaseBlocks: { repo: string; text: string; who: string }[];
  groups: BoardGroup[];
  /** Newest first. */
  moves: { at: number; who: string; step: string; from: string | null; to: string }[];
  /** What could not be read, each in words: "ABC-12's questions", "ABC-12's tasks and holds", "release blocks of <repo>", "which sessions run". Empty: everything was read. */
  unreadable: string[];
};

export type BoardInput = {
  triageKey: string;
  /** `cwd` of a session on the board is the key of the repo it works in, or its product when git names none. */
  records: readonly OrchestratorRecord[];
  /** The rows of triage's family, as the band has them. */
  rows: readonly OrchestratorRow[];
  /** Those of every repo; the board takes the ones that concern its sessions. */
  blocks: readonly ReleaseBlocks[];
  /** Whether each record's process runs. A session missing here is not taken for ended. */
  live: ReadonlyMap<string, { live: boolean }>;
  /** False when it could not be read which sessions run; `live` then says nothing. */
  known: boolean;
  /** The notes of every session whose record is gone or damaged. */
  orphans: readonly OrphanNotes[];
  /** The keys of the records that are there and do not parse. */
  damaged: readonly string[];
};

/** What stands in `unreadable` when the process table could not be read. */
export const SESSIONS_UNREADABLE = "which sessions run";

/** How the need of a child begins, on its manager's row or on its own when no session answers for it. */
const STOPPED = "stopped: ";

function activityOf(row: OrchestratorRow): BoardGroup["activity"] {
  if (row.needs.length > 0 || row.status === "blocked") return "needs you";
  return row.status === "working" || row.status === "waiting" || row.status === "idle" ? row.status : "unknown";
}

/** The records a triage answers for: its rows, its product and its family. */
function recordsOf(i: BoardInput): OrchestratorRecord[] {
  const drawn = new Set(i.rows.map((row) => row.key));
  const triage = i.records.find((r) => r.key === i.triageKey);
  const rootOf = familyRootLookup(parentLookup(i.records));
  const family = rootOf(i.triageKey);
  return i.records.filter((r) => drawn.has(r.key) || r.key === i.triageKey || r.product === triage?.product || rootOf(r.key) === family);
}

export function boardModel(i: BoardInput): BoardModel {
  const records = recordsOf(i);
  const recordOf = new Map(records.map((r) => [r.key, r] as const));
  const rowOf = new Map(i.rows.map((row) => [row.key, row] as const));
  const labelOf = (r: OrchestratorRecord): string => rowOf.get(r.key)?.label ?? ticketLabel(r.name, r.ticket, r.key).label;
  // The process says it, not a missing row: the rows leave out running sessions too.
  const endedOf = (key: string): boolean => i.known && i.live.get(key)?.live === false;
  const product = recordOf.get(i.triageKey)?.product;
  const orphans = orphansFor(i.orphans, new Set(product === undefined ? [] : [product]), new Set(recordOf.keys()));

  const asks: BoardAsk[] = [];
  const asking = new Set<string>();
  for (const r of records) {
    for (const ask of r.asks) {
      if (ask.closedAt !== null) continue;
      asking.add(r.key);
      asks.push({ id: ask.id, who: labelOf(r), text: ask.text, where: ask.where, since: ask.since, ended: endedOf(r.key) });
    }
  }
  for (const orphan of orphans) {
    for (const ask of orphan.asks) {
      if (ask.closedAt === null) asks.push({ id: ask.id, who: orphan.owner?.name ?? orphan.key, text: ask.text, where: ask.where, since: ask.since, ended: true });
    }
  }
  for (const row of i.rows) {
    for (const need of row.needs) {
      const own = need.from === "self";
      if (own && asking.has(row.key)) continue;
      const ofChild = !own || row.role === "child";
      const whose = own ? row : (i.rows.find((other) => other.role === "child" && other.label === need.who) ?? row);
      asks.push({
        id: null,
        who: need.who,
        text: ofChild ? `${STOPPED}${need.text}` : need.text,
        where: row.name ?? row.label,
        since: whose.since ?? recordOf.get(whose.key)?.updatedAt ?? 0,
        ended: row.ended,
      });
    }
  }
  asks.sort((a, b) => a.since - b.since);

  const onBoard = records.filter((r) => rowOf.has(r.key) || r.key === i.triageKey);
  // A block outlives the session that set it, and that session's record.
  const releaseBlocks: BoardModel["releaseBlocks"] = i.blocks.flatMap(({ repo, blocks }) => {
    const worked = onBoard.some((r) => r.cwd === repo);
    return blocks
      .filter(({ lifted, by }) => lifted === null && (worked || recordOf.has(by.key) || by.triage === i.triageKey || (by.product !== null && by.product === product)))
      .map(({ text, by }) => ({ repo, text, who: by.name }));
  });
  for (const r of onBoard) {
    if (endedOf(r.key)) continue;
    const who = r.name ?? labelOf(r);
    for (const hold of r.holds) if (isReleaseHold(hold.what) && heldByCurrent(r, hold)) releaseBlocks.push({ repo: r.product, text: releaseHoldText(hold.what, who), who });
  }

  const filed = records.flatMap((r) => r.filed);
  const groups = i.rows
    .filter((row) => row.role === "manager" && row.status !== "done" && row.status !== "gone")
    .map((row): BoardGroup => {
      const names = new Set([row.key, row.label, row.name, row.ticket?.id].flatMap((name) => (name ? [name.toLowerCase()] : [])));
      const tasks = row.tasks.flatMap((task) => {
        const state = taskState(task.state);
        return state === "done" ? [] : [{ step: task.step, state }];
      });
      return {
        label: row.label,
        activity: activityOf(row),
        done: row.tasks.length - tasks.length,
        total: row.tasks.length,
        filed: filed.filter((f) => names.has(f.job.toLowerCase())).length,
        tasks,
      };
    });

  const moves = records
    .flatMap((r) => r.moves.map((move) => ({ at: move.at, who: labelOf(r), step: move.step, from: move.from, to: move.to })))
    .sort((a, b) => b.at - a.at);

  const unreadable = [
    ...records.filter((r) => r.notesUnreadable).map((r) => `${labelOf(r)}'s questions`),
    ...records.filter((r) => r.progressUnreadable).map((r) => `${labelOf(r)}'s tasks and holds`),
    ...orphans.filter((o) => o.unreadable).map((o) => `${o.key}'s questions`),
    ...i.damaged.map((key) => `the record ${key}`),
  ];
  if (!i.known) unreadable.push(SESSIONS_UNREADABLE);
  return { asks, releaseBlocks, groups, moves, unreadable };
}

// --- drawing ------------------------------------------------------------------------

export type BoardLine = { text: string; tone: "title" | "ask" | "warn" | "plain" | "dim" };

/** The lines the questions leave: the title's, and two for what stands under them. */
const KEPT_FROM_ASKS = 3;
const BLOCK_LINES = 2;
const MOVE_LINES = 5;
const BAR_CELLS = 10;
/** The most code points a line may have for each of its cells. */
const POINTS_PER_CELL = 4;

/** Control characters, line separators and the marks that change the writing direction: each moves the cursor or the text after it. */
const CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u{2028}\u{2029}\u{202a}-\u{202e}\u{2066}-\u{2069}]/gu;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function plain(text: string): string {
  return text.replace(CONTROL_RE, " ");
}

function codePoints(text: string): number {
  return [...text].length;
}

/**
 * `text` in at most `cells` display cells, its end replaced by "…" when it is
 * longer. Marks that take no cell count too: a few cells of them could be
 * thousands of characters.
 */
function cut(text: string, cells: number): string {
  if (cells <= 0) return "";
  const most = cells * POINTS_PER_CELL;
  // A code point is at most two units, so a text over that is cut without being counted.
  if (text.length <= most * 2 && codePoints(text) <= most && Bun.stringWidth(text) <= cells) return text;
  let out = "";
  let points = 1;
  for (const { segment } of graphemes.segment(text)) {
    points += codePoints(segment);
    if (points > most || Bun.stringWidth(`${out}${segment}…`) > cells) break;
    out += segment;
  }
  return `${out}…`;
}

function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function titleOf(m: BoardModel): string {
  const count = counted(m.asks.length, "question waits for you", "questions wait for you");
  const [first, ...others] = m.unreadable;
  if (first !== undefined) return `${count}; could not read ${first}${others.length > 0 ? ` +${others.length}` : ""}`;
  return m.asks.length === 0 ? "Nothing waits for you" : count;
}

/** The question is cut first; the place to answer it stays whole up to half the width. */
function askLine(ask: BoardAsk, columns: number): string {
  const id = ask.id === null ? "" : `[${ask.id}] `;
  const who = `${plain(ask.who)}${ask.ended ? " (session ended)" : ""}`;
  const text = plain(ask.text);
  const joint = ask.id === null && text.startsWith(STOPPED) ? " " : ": ";
  const place = cut(plain(ask.where), Math.floor(columns / 2));
  const tail = place === "" ? "" : ` → ${place}`;
  return `${cut(`${id}${who}${joint}${text}`, columns - Bun.stringWidth(tail))}${tail}`;
}

function askLines(asks: readonly BoardAsk[], columns: number, lines: number): BoardLine[] {
  const whole = lines < 2 || asks.length <= lines;
  const shown = asks.slice(0, whole ? lines : lines - 1);
  const out = shown.map((ask): BoardLine => ({ text: askLine(ask, columns), tone: "ask" }));
  if (!whole) out.push({ text: `+${asks.length - shown.length} more: make this pane taller, or ask triage for the list`, tone: "warn" });
  return out;
}

/** `items` in at most `lines` lines; when some do not fit, the last line says how many. */
function fitted(items: readonly BoardLine[], lines: number, more: (n: number) => string): BoardLine[] {
  if (lines <= 0) return [];
  if (items.length <= lines) return [...items];
  return [...items.slice(0, lines - 1), { text: more(items.length - lines + 1), tone: "dim" }];
}

function blockLines(m: BoardModel): BoardLine[] {
  return m.releaseBlocks.map((b) => {
    // The text of a hold names its session already.
    const by = b.text.includes(b.who) ? "" : ` (${b.who})`;
    return { text: `${basename(b.repo)} release blocked: ${b.text}${by}`, tone: "warn" };
  });
}

function barOf(g: BoardGroup): string {
  const running = g.tasks.filter((task) => task.state === "running").length;
  const cells = (n: number): number => Math.round((n / g.total) * BAR_CELLS);
  const done = cells(g.done);
  const started = cells(g.done + running) - done;
  return "█".repeat(done) + "▒".repeat(started) + "░".repeat(BAR_CELLS - done - started);
}

function groupLine(g: BoardGroup): BoardLine {
  const parts = [g.total === 0 ? "no tasks recorded" : `${barOf(g)} ${g.done}/${g.total} done`, g.activity];
  if (g.filed > 0) parts.push(`${counted(g.filed, "ticket", "tickets")} filed`);
  return { text: `${g.label}  ${parts.join(" · ")}`, tone: g.activity === "needs you" ? "warn" : "plain" };
}

const TASK_TONE: Readonly<Record<Exclude<TaskState, "done">, BoardLine["tone"]>> = { running: "plain", you: "ask", waiting: "plain", next: "dim" };

/** The tasks stand below all the group lines, so with several groups each names its own. */
function taskLines(groups: readonly BoardGroup[]): BoardLine[] {
  return groups.flatMap((g) => {
    const of = groups.length > 1 ? `${g.label}: ` : "";
    return g.tasks.map((task): BoardLine => ({ text: `  ${task.state.padEnd(7)}  ${of}${task.step}`, tone: TASK_TONE[task.state] }));
  });
}

function ago(at: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  return minutes < 24 * 60 ? `${Math.floor(minutes / 60)}h ago` : `${Math.floor(minutes / (24 * 60))}d ago`;
}

function moveLines(m: BoardModel, now: number): BoardLine[] {
  return m.moves.slice(0, MOVE_LINES).map((move) => {
    const change = move.from === null ? `new, ${move.to}` : `${move.from} → ${move.to}`;
    return { text: `${ago(move.at, now)}  ${move.who}: ${move.step} · ${change}`, tone: "dim" };
  });
}

/**
 * The board as at most `size.rows` lines of at most `size.columns` cells. The
 * title always counts the questions, and the questions come before everything
 * else: a pane too short for them says how many it leaves out.
 */
export function renderBoard(m: BoardModel, size: { columns: number; rows: number }, now: number): BoardLine[] {
  const { columns, rows } = size;
  if (columns < 1 || rows < 1) return [];
  const lines: BoardLine[] = [{ text: titleOf(m), tone: "title" }];
  const left = (): number => rows - lines.length;
  if (left() > 0) lines.push(...askLines(m.asks, columns, Math.min(m.asks.length, Math.max(1, rows - KEPT_FROM_ASKS))));
  lines.push(...fitted(blockLines(m), Math.min(BLOCK_LINES, left()), (n) => `+${counted(n, "release block", "release blocks")}`));
  lines.push(...fitted(m.groups.map(groupLine), left(), (n) => `+${counted(n, "manager", "managers")}`));
  lines.push(...fitted(taskLines(m.groups), left(), (n) => `+${counted(n, "open task", "open tasks")}`));
  lines.push(...moveLines(m, now).slice(0, left()));
  return lines.map((line) => ({ text: cut(plain(line.text), columns), tone: line.tone }));
}
