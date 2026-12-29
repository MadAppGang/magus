// Which pane this session runs in, and where that pane is now.
//
// The variables a multiplexer sets in a pane are copied by everything started
// from it and never change afterwards: a pane that moves to another tab keeps
// its old ids there, and a process started elsewhere can carry another pane's.
// So a variable only names a pane to look at first. What proves one is that
// its shell is an ancestor of this process, and the tab, window and workspace
// always come from the row the multiplexer returns now.

import { existsSync } from "node:fs";
import { basename } from "node:path";
import {
  type Multiplexer,
  NOT_IN_A_MULTIPLEXER,
  type Nesting,
  type SessionMux,
  ancestry,
  herdrEnvPresent,
  herdrHostsSelf,
  parseProcessInfo,
  parsePsTable,
  resolveHerdrBin,
} from "../../../hooks/lib/mux-core.ts";
import { type HerdrResult, type HerdrRunner, failureDetail, herdrRunner } from "../herdr-cli.ts";
import { type TmuxRunner, tmuxRunner } from "./io.ts";

export type CallerPlace =
  /** `terminal` is the pane's witness, which stays while the pane moves. */
  | { ok: true; mux: "herdr"; pane: string; terminal: string; tab: string; workspace: string; via: "process" | "session" | "variable"; forced: boolean; nesting: Nesting }
  /** `window` and `session` are tmux's ids (`@N`, `$N`), not names. */
  | { ok: true; mux: "tmux"; pane: string; window: string; session: string; via: "process" | "variable"; forced: boolean; nesting: Nesting }
  /** none: in neither multiplexer. unknown: in one, but not which pane. unreadable: a call failed or the budget ran out before anything was proven, or the nearest pane is a tmux one whose session is not known. */
  | { ok: false; reason: "none" | "unknown" | "unreadable"; error: string };
export type HerdrPaneRow = { pane: string; terminal: string; tab: string; workspace: string; session: string | null };
export type PlaceDeps = {
  /** Every pane herdr has. No herdr binary, or no server running, is an empty list. */
  herdrPanes(): { ok: true; panes: HerdrPaneRow[] } | { ok: false; error: string };
  /** "absent" only when herdr answers that no such pane exists. */
  herdrPane(id: string): HerdrPaneRow | "absent" | { error: string };
  /** Whether the pane's shell is an ancestor of this process; null when unreadable. */
  hostsSelf(mux: Multiplexer, pane: string): boolean | null;
  /** How many parent links lead from this process to the pane; null when that is not known. Asked only about a pane `hostsSelf` gave true for. */
  distance?(mux: Multiplexer, pane: string): number | null;
  /**
   * Whether a process of the other multiplexer stands between this process and
   * the pane, or is the pane's own; null when that is not known. Without one, no
   * pane of the other multiplexer is nearer. Asked only like `distance`.
   */
  between?(mux: Multiplexer, pane: string): boolean | null;
  /** One row per session the pane's window is linked into. */
  tmuxRows(id: string): { window: string; session: string }[] | { error: string };
};
type Env = Readonly<Record<string, string | undefined>>;

/** The longest one external call may run, whatever is left of the budget. */
const CALL_MAX_MS = 1_000;

// --- the real probes ----------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function herdrRow(value: unknown): HerdrPaneRow | null {
  if (!isRecord(value)) return null;
  const pane = text(value.pane_id);
  const terminal = text(value.terminal_id);
  const tab = text(value.tab_id);
  const workspace = text(value.workspace_id);
  if (pane === null || terminal === null || tab === null || workspace === null) return null;
  return { pane, terminal, tab, workspace, session: isRecord(value.agent_session) ? text(value.agent_session.value) : null };
}

function resultOf(answer: HerdrResult): Record<string, unknown> {
  return isRecord(answer.json) && isRecord(answer.json.result) ? answer.json.result : {};
}

/** The process table: pid, parent pid and program of each process. */
function readPs(timeoutMs: number): string | null {
  try {
    const p = Bun.spawnSync(["ps", "-axo", "pid=,ppid=", "-o", "comm="], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: timeoutMs });
    return p.exitCode === 0 ? p.stdout.toString() : null;
  } catch {
    return null;
  }
}

const PS_ROW = /^\s*(\d+)\s+(\d+)(?:\s+(\S.*?))?\s*$/;

/** Whether a process named `comm` belongs to `mux`; `herdrBin` is the herdr binary in use. A tmux server is named "tmux: server" on Linux. */
function isMuxProcess(mux: Multiplexer, comm: string, herdrBin: string | null): boolean {
  const name = basename(comm);
  return mux === "tmux" ? /^tmux(:|$)/.test(name) : name === "herdr" || (herdrBin !== null && name === basename(herdrBin));
}

/**
 * The real probes. Every external call gets the time that is left of
 * `budgetMs`, counted from this call, at most 1 s; with none left it fails. The
 * process table is read once. `run`, `tmux`, `ps` and `pid` are for specs.
 */
export function placeDeps(env: Env, o: { home: string; budgetMs: number; run?: HerdrRunner; tmux?: TmuxRunner; ps?: () => string | null; pid?: number }): PlaceDeps {
  const endsAt = performance.now() + o.budgetMs;
  const left = (): number => Math.floor(Math.min(CALL_MAX_MS, endsAt - performance.now()));
  const bin = o.run === undefined ? resolveHerdrBin(env, o.home) : null;
  const run = o.run ?? (bin === null ? null : herdrRunner(bin, env));
  const tmux = o.tmux ?? tmuxRunner(env);

  const herdr = (args: readonly string[]): HerdrResult | { error: string } => {
    if (run === null) return { error: "no herdr binary was found" };
    const ms = left();
    return ms <= 0 ? { error: `no time was left for herdr ${args.slice(0, 2).join(" ")}` } : run(args, ms);
  };
  const tmuxCall = (argv: readonly string[]): { ok: boolean; out: string } => {
    const ms = left();
    return ms <= 0 ? { ok: false, out: "no time was left for it" } : tmux(argv, ms);
  };

  let ancestors: readonly number[] | null | undefined;
  const programs = new Map<number, string>();
  const ownAncestors = (): readonly number[] | null => {
    if (ancestors !== undefined) return ancestors;
    const ms = left();
    const table = ms <= 0 ? null : o.ps === undefined ? readPs(ms) : o.ps();
    if (table === null) return (ancestors = null);
    const parents = table.split("\n").map((line) => {
      const [, pid = "", parent = "", program] = PS_ROW.exec(line) ?? [];
      if (program !== undefined) programs.set(Number(pid), program);
      return `${pid} ${parent}`;
    });
    ancestors = ancestry(parsePsTable(parents.join("\n")), o.pid ?? process.pid);
    return ancestors;
  };

  const hosts = new Map<string, readonly number[]>();
  const distance = (mux: Multiplexer, pane: string): number | null => {
    const at = (ownAncestors() ?? []).findIndex((pid) => hosts.get(`${mux} ${pane}`)?.includes(pid) === true);
    return at === -1 ? null : at;
  };
  const socketGone = (): boolean => Boolean(env.HERDR_SOCKET_PATH) && !existsSync(env.HERDR_SOCKET_PATH ?? "");

  return {
    herdrPanes: () => {
      if (run === null) return { ok: true, panes: [] };
      const answer = herdr(["pane", "list"]);
      if ("error" in answer) return { ok: false, error: answer.error };
      if (answer.errorCode === "server_not_running") return { ok: true, panes: [] };
      if (!answer.ok) return { ok: false, error: `herdr pane list: ${failureDetail(answer)}` };
      const listed = resultOf(answer).panes;
      const rows = Array.isArray(listed) ? listed.map(herdrRow) : [null];
      const panes = rows.filter((row) => row !== null);
      return panes.length === rows.length ? { ok: true, panes } : { ok: false, error: "herdr pane list: unreadable answer" };
    },
    herdrPane: (id) => {
      const answer = herdr(["pane", "get", id]);
      if ("error" in answer) return { error: answer.error };
      if (answer.errorCode === "pane_not_found") return "absent";
      // Without its socket herdr has quit; with it, herdr may be restarting around its panes.
      if (answer.errorCode === "server_not_running" && socketGone()) return "absent";
      if (!answer.ok) return { error: `herdr pane get ${id}: ${failureDetail(answer)}` };
      return herdrRow(resultOf(answer).pane) ?? { error: `herdr pane get ${id}: unreadable answer` };
    },
    hostsSelf: (mux, pane) => {
      if (mux === "tmux") {
        const answer = tmuxCall(["display", "-p", "-t", pane, "#{pane_id}\t#{pane_pid}"]);
        if (!answer.ok) return /can't find (pane|window)/i.test(answer.out) ? false : null;
        const [id = "", pid = ""] = answer.out.split("\t");
        // tmux answers for a pane that does not exist with exit 0 and empty fields.
        if (id !== pane) return false;
        const own = ownAncestors();
        hosts.set(`tmux ${pane}`, [Number(pid)]);
        return own === null || !/^\d+$/.test(pid) ? null : own.includes(Number(pid));
      }
      const answer = herdr(["pane", "process-info", "--pane", pane]);
      if ("error" in answer) return null;
      // herdr prints its error bodies on stderr.
      const probe = parseProcessInfo(answer.stdout.trim() !== "" ? answer.stdout : answer.stderr, answer.exitCode);
      if (probe === null || typeof probe === "string") return herdrHostsSelf(probe, null, probe === "no-server" && socketGone());
      hosts.set(`herdr ${pane}`, [probe.shellPid, ...probe.foregroundPids]);
      return herdrHostsSelf(probe, ownAncestors(), false);
    },
    distance,
    between: (mux, pane) => {
      const at = distance(mux, pane);
      if (at === null || programs.size === 0) return null;
      const other = mux === "tmux" ? "herdr" : "tmux";
      return (ownAncestors() ?? []).slice(0, at + 1).some((pid) => isMuxProcess(other, programs.get(pid) ?? "", bin));
    },
    tmuxRows: (id) => {
      const answer = tmuxCall(["list-panes", "-a", "-F", "#{pane_id}\t#{window_id}\t#{session_id}"]);
      if (!answer.ok) return { error: `tmux list-panes -a: ${answer.out || "failed"}` };
      const rows = new Map<string, { window: string; session: string }>();
      for (const line of answer.out.split("\n")) {
        const [pane, window, session] = line.split("\t");
        if (pane === id && window && session) rows.set(`${window} ${session}`, { window, session });
      }
      return [...rows.values()];
    },
  };
}

// --- the decision -------------------------------------------------------------------

/** What one multiplexer's table gave. `failed`: a call on the way gave no answer. `why`: why nothing was proven. */
type Finding<Row> = { row: Row | null; failed: boolean; why: string };
type HerdrFinding = Finding<HerdrPaneRow> & {
  /** The one pane that carries this session's id and whose processes could not be read. */
  bySession: HerdrPaneRow | null;
};
type TmuxRow = { pane: string; window: string; session: string };
/** `hosts`: the pane is proven to host this process, also when its row is not known. */
type TmuxFinding = Finding<TmuxRow> & { hosts: boolean };

/** herdr's table, read in two parts, because asking every pane takes long. */
type HerdrSearch = {
  /** The pane that hosts this process among those that carry this session's id and the one its variable names. */
  named: () => HerdrPaneRow | null;
  /** Whether a call so far gave no answer, so that a pane not found may still be there. */
  failed: () => boolean;
  /** The whole table: those, when they were not asked yet, then every other pane, until one hosts this process. */
  all: () => HerdrFinding;
};

function herdrSearch(env: Env, deps: PlaceDeps): HerdrSearch {
  const session = env.CLAUDE_CODE_SESSION_ID || null;
  const failures: string[] = [];
  const listed = deps.herdrPanes();
  if (!listed.ok) failures.push(listed.error);
  const panes = listed.ok ? listed.panes : [];
  const matches = session === null ? [] : panes.filter((row) => row.session === session);
  const candidates = [...matches];
  if (env.HERDR_PANE_ID) {
    const named = deps.herdrPane(env.HERDR_PANE_ID);
    if (named !== "absent") {
      if ("error" in named) failures.push(named.error);
      else candidates.push(named);
    }
  }

  const answers = new Map<string, boolean | null>();
  const hostAmong = (rows: readonly HerdrPaneRow[]): HerdrPaneRow | null => {
    for (const row of rows) {
      if (answers.has(row.terminal)) continue;
      const hosts = deps.hostsSelf("herdr", row.pane);
      if (hosts === true) return row;
      if (hosts === null) failures.push(`the processes of herdr pane ${row.pane} could not be read`);
      answers.set(row.terminal, hosts);
    }
    return null;
  };

  const all = (): HerdrFinding => {
    const row = hostAmong([...candidates, ...panes]);
    if (row !== null) return { row, bySession: null, failed: failures.length > 0, why: "" };
    const only = matches.length === 1 ? (matches[0] as HerdrPaneRow) : null;
    const hosts = only === null ? undefined : answers.get(only.terminal);
    const why =
      failures.length > 0
        ? (failures[0] as string)
        : only !== null
          ? `another process runs this session's id in herdr pane ${only.pane}`
          : "no herdr pane runs this session";
    return { row: null, bySession: only !== null && hosts === null ? only : null, failed: failures.length > 0, why };
  };
  return { named: () => hostAmong(candidates), failed: () => failures.length > 0, all };
}

/** The window and session of a tmux pane: the only row, or the one in the session `$TMUX` names. */
function tmuxRow(env: Env, pane: string, deps: PlaceDeps): Finding<TmuxRow> {
  const rows = deps.tmuxRows(pane);
  if ("error" in rows) return { row: null, failed: true, why: rows.error };
  if (rows.length === 0) return { row: null, failed: false, why: `tmux lists no pane ${pane}` };
  const own = env.TMUX?.split(",")[2]?.replace(/^\$/, "") ?? "";
  const row = rows.length === 1 ? rows[0] : rows.find((r) => r.session.replace(/^\$/, "") === own);
  if (row === undefined) return { row: null, failed: false, why: `the window of tmux pane ${pane} is in several sessions, and TMUX names none of them` };
  return { row: { pane, window: row.window, session: row.session }, failed: false, why: "" };
}

/** tmux's table: the pane its variable names, when that pane hosts this process. */
function askTmux(env: Env, deps: PlaceDeps): TmuxFinding {
  const pane = env.TMUX_PANE;
  if (!pane) return { row: null, failed: false, hosts: false, why: "TMUX_PANE is unset" };
  const hosts = deps.hostsSelf("tmux", pane);
  if (hosts === null) return { row: null, failed: true, hosts: false, why: `the process of tmux pane ${pane} could not be read` };
  if (!hosts) return { row: null, failed: false, hosts, why: `tmux pane ${pane} does not run this session` };
  return { ...tmuxRow(env, pane, deps), hosts };
}

function inHerdr(row: HerdrPaneRow, via: "process" | "session" | "variable", forced: boolean, nesting: Nesting): CallerPlace {
  return { ok: true, mux: "herdr", pane: row.pane, terminal: row.terminal, tab: row.tab, workspace: row.workspace, via, forced, nesting };
}

function inTmux(row: TmuxRow, via: "process" | "variable", forced: boolean, nesting: Nesting): CallerPlace {
  return { ok: true, mux: "tmux", ...row, via, forced, nesting };
}

function nowhere(findings: readonly Finding<unknown>[]): CallerPlace {
  const failed = findings.find((f) => f.failed);
  if (failed !== undefined) return { ok: false, reason: "unreadable", error: `which pane this session runs in could not be read: ${failed.why}` };
  return { ok: false, reason: "unknown", error: `which pane this session runs in is unknown: ${findings.map((f) => f.why).join("; ")}` };
}

/** Whether the tmux pane is proven to host this process more closely than the herdr pane, both of which host it. */
function tmuxNearer(tmuxPane: string, herdrPane: string, deps: PlaceDeps): boolean {
  const tmux = deps.distance?.("tmux", tmuxPane) ?? null;
  const herdr = deps.distance?.("herdr", herdrPane) ?? null;
  return tmux !== null && herdr !== null && tmux < herdr;
}

/**
 * The tmux pane that hosts this process inside the herdr pane `row`, which hosts
 * it too: null when there is none, "unread" when tmux runs in between and gave
 * no answer, or when that pane is there but its row is not known. `known` is what tmux said already.
 */
function tmuxInside(env: Env, row: HerdrPaneRow, deps: PlaceDeps, known: TmuxFinding | null): TmuxRow | "unread" | null {
  if (!env.TMUX_PANE) return null;
  const between = deps.between?.("herdr", row.pane) ?? null;
  if (between === false) return null;
  const tmux = known ?? askTmux(env, deps);
  const nearer = tmux.hosts && tmuxNearer(env.TMUX_PANE, row.pane, deps);
  if (tmux.row === null) return nearer || (between === true && tmux.failed) ? "unread" : null;
  return nearer ? tmux.row : null;
}

/**
 * What the herdr panes say about the tmux pane `tmux`, which hosts this process,
 * after the named ones among them were asked: "inner" when nothing of herdr is
 * nearer, the herdr pane that is, or the finding that leaves it open.
 */
function herdrInside(tmux: TmuxRow, search: HerdrSearch | null, env: Env, deps: PlaceDeps): "inner" | HerdrPaneRow | HerdrFinding {
  const between = deps.between?.("tmux", tmux.pane) ?? null;
  // Asking every herdr pane takes long, and is needed only when herdr runs inside this tmux pane.
  if (between === false || (between === null && search === null)) return "inner";
  const all = (search ?? herdrSearch(env, deps)).all();
  if (all.row !== null) return tmuxNearer(tmux.pane, all.row.pane, deps) ? "inner" : all.row;
  return between === true || all.failed ? all : "inner";
}

/**
 * ORCHESTRATOR_MULTIPLEXER names the multiplexer. When the other one hosts this
 * process, or hosts it more closely, the two are nested and the name means the
 * outer one, whose own variable then names the pane. A forced tmux pane is this
 * session's own only when no herdr runs inside it, or its panes were read: herdr's
 * panes can descend from the tmux pane herdr was started in.
 */
function forcedPlace(env: Env, name: string, deps: PlaceDeps): CallerPlace {
  const unknown = (error: string): CallerPlace => ({ ok: false, reason: "unknown", error });
  if (name === "tmux") {
    if (!env.TMUX) return unknown("ORCHESTRATOR_MULTIPLEXER=tmux, but not inside tmux (TMUX is unset)");
    const own = askTmux(env, deps);
    const herdrVars = herdrEnvPresent(env);
    if (own.row !== null && !herdrVars && deps.between?.("tmux", own.row.pane) !== true) return inTmux(own.row, "process", true, null);
    // Read before herdr is asked, which can use up the time.
    const outer: Finding<TmuxRow> = own.row === null && env.TMUX_PANE ? tmuxRow(env, env.TMUX_PANE, deps) : own;
    const search = herdrSearch(env, deps);
    if (own.row !== null) {
      const named = search.named();
      const inside = named === null ? (search.failed() ? null : herdrInside(own.row, search, env, deps)) : tmuxNearer(own.row.pane, named.pane, deps) ? "inner" : named;
      if (inside === "inner") return inTmux(own.row, "process", true, herdrVars ? "tmux-in-herdr" : null);
      return inTmux(own.row, "variable", true, inside !== null && "pane" in inside ? "herdr-in-tmux" : null);
    }
    const inner = search.all();
    const found = inner.row !== null || inner.bySession !== null;
    if (!found && !(herdrVars && inner.failed)) return nowhere([own, inner]);
    return outer.row === null ? nowhere([outer]) : inTmux(outer.row, "variable", true, found ? "herdr-in-tmux" : null);
  }
  if (name === "herdr") {
    const pane = env.HERDR_PANE_ID;
    if (!pane) return unknown("ORCHESTRATOR_MULTIPLEXER=herdr, but not inside herdr (HERDR_PANE_ID is unset)");
    const own = herdrSearch(env, deps).all();
    const nesting = env.TMUX ? "herdr-in-tmux" : null;
    if (own.row !== null) {
      const inside = tmuxInside(env, own.row, deps, null);
      return inside === null ? inHerdr(own.row, "process", true, nesting) : inHerdr(own.row, "variable", true, inside === "unread" ? null : "tmux-in-herdr");
    }
    if (own.bySession !== null) return inHerdr(own.bySession, "session", true, nesting);
    const inner = askTmux(env, deps);
    if (inner.row === null) return nowhere([own, inner]);
    const outer = deps.herdrPane(pane);
    if (outer === "absent") return nowhere([{ row: null, failed: false, why: `herdr has no pane ${pane}` }]);
    return "error" in outer ? nowhere([{ row: null, failed: true, why: outer.error }]) : inHerdr(outer, "variable", true, "tmux-in-herdr");
  }
  return unknown(`invalid ORCHESTRATOR_MULTIPLEXER ${JSON.stringify(name)}; one of: tmux herdr`);
}

/**
 * Where this session runs. The first of these that gives a pane wins: with
 * herdr's variables set, the herdr panes that carry this session's id and the
 * one HERDR_PANE_ID names; the pane TMUX_PANE names; every herdr pane; the one
 * herdr pane that carries this session's id but whose processes could not be
 * read. Where both multiplexers host this process, the nearer pane wins. Never
 * throws.
 *
 * When herdr's variables are set and a call for those first panes failed, a tmux
 * pane that hosts this process proves nothing: it may be the one around herdr.
 * It is not taken then. When herdr runs inside that tmux pane, every herdr pane
 * is asked before it is taken. The last of these is taken only without a
 * TMUX_PANE, or when tmux answers that this pane does not run this session: with
 * a tmux pane that hosts it or could not be read, the place is unreadable.
 */
export function callerPlace(env: Env, deps: PlaceDeps): CallerPlace {
  if (env.ORCHESTRATOR_MULTIPLEXER) return forcedPlace(env, env.ORCHESTRATOR_MULTIPLEXER, deps);
  const herdrVars = herdrEnvPresent(env);
  const inHerdrNesting: Nesting = env.TMUX ? "herdr-in-tmux" : null;

  const search = herdrVars ? herdrSearch(env, deps) : null;
  const named = search?.named() ?? null;
  const nearest = (row: HerdrPaneRow, known: TmuxFinding | null): CallerPlace => {
    const inside = tmuxInside(env, row, deps, known);
    if (inside === null) return inHerdr(row, "process", false, inHerdrNesting);
    if (inside === "unread") return nowhere([{ row: null, failed: true, why: `tmux runs inside herdr pane ${row.pane}, and its pane ${env.TMUX_PANE} could not be read` }]);
    return inTmux(inside, "process", false, "tmux-in-herdr");
  };
  if (named !== null) return nearest(named, null);
  const inTmuxToo = Boolean(env.TMUX_PANE || env.TMUX);
  const tmux = inTmuxToo && !search?.failed() ? askTmux(env, deps) : null;
  if (tmux?.row) {
    const inside = herdrInside(tmux.row, search, env, deps);
    if (inside === "inner") return inTmux(tmux.row, "process", false, herdrVars ? "tmux-in-herdr" : null);
    return "pane" in inside ? inHerdr(inside, "process", false, inHerdrNesting) : nowhere([inside, { row: null, failed: false, why: `herdr runs inside tmux pane ${tmux.row.pane}` }]);
  }
  const herdr = (search ?? herdrSearch(env, deps)).all();
  if (herdr.row !== null) return nearest(herdr.row, tmux);
  if (herdr.bySession !== null) {
    const around = tmux ?? (inTmuxToo ? askTmux(env, deps) : null);
    if (around === null || !(around.hosts || around.failed)) return inHerdr(herdr.bySession, "session", false, inHerdrNesting);
  }

  if (!herdr.failed && tmux === null && !herdrVars) return { ok: false, reason: "none", error: NOT_IN_A_MULTIPLEXER };
  return nowhere([...(herdrVars || herdr.failed ? [herdr] : []), ...(tmux === null ? [] : [tmux])]);
}

/**
 * The place as the SessionMux that chooseWindowMux takes. "none" gives
 * NOT_IN_A_MULTIPLEXER, so chooseStartMux keeps its wording and a named tmux
 * session can still be opened from outside.
 */
export function sessionMuxOf(place: CallerPlace): SessionMux {
  if (place.ok) return { ok: true, mux: place.mux, source: place.forced ? "forced" : "detected", nesting: place.nesting };
  return { ok: false, error: place.reason === "none" ? NOT_IN_A_MULTIPLEXER : place.error };
}
