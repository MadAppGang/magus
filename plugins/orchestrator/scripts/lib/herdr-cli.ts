// Runs the herdr CLI: calls the binary it is given with a timeout on every
// call, so a herdr that hangs cannot hang the caller. A failed call is an
// answer, never an exception. Also applies a layout plan to a live tab.

import {
  checkApplied,
  type LayoutName,
  type LayoutPlan,
  type LivePanes,
  type PaneLayoutView,
  parsePaneLayout,
  parsePaneList,
  parseTabFocused,
  planArgs,
  planLayout,
  recoveryTarget,
} from "./pane-layout.ts";

export interface HerdrResult {
  ok: boolean;
  /** null when the process was killed or could not start. */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** The answer as JSON: stdout, or stderr, where herdr prints its error bodies. null when neither parses. */
  json: unknown;
  /** The answer's `.error.code`, or null. */
  errorCode: string | null;
}

/** `args` exclude the binary name. */
export type HerdrRunner = (args: readonly string[], timeoutMs?: number) => HerdrResult;

export const HERDR_TIMEOUT_MS = 5_000;

function parseAnswer(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function errorCodeOf(answer: unknown): string | null {
  const code = (answer as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" ? code : null;
}

/** Spawn options for running a child with exactly `env`, its unset entries left out; none when `env` is not given. */
export function spawnEnv(env: Readonly<Record<string, string | undefined>> | undefined): { env?: Record<string, string> } {
  if (env === undefined) return {};
  const set: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) if (value !== undefined) set[key] = value;
  return { env: set };
}

/** A runner for `bin`, run with `env` when one is given, else with this process's environment. Never throws. */
export function herdrRunner(bin = "herdr", env?: Readonly<Record<string, string | undefined>>): HerdrRunner {
  return (args, timeoutMs = HERDR_TIMEOUT_MS) => {
    try {
      const p = Bun.spawnSync([bin, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: timeoutMs, ...spawnEnv(env) });
      const stdout = p.stdout.toString();
      const stderr = p.stderr.toString();
      const json = parseAnswer(stdout) ?? parseAnswer(stderr);
      return { ok: p.exitCode === 0, exitCode: p.exitCode, stdout, stderr, timedOut: p.exitedDueToTimeout === true, json, errorCode: errorCodeOf(json) };
    } catch (err) {
      // A missing binary throws instead of exiting non-zero.
      return { ok: false, exitCode: null, stdout: "", stderr: err instanceof Error ? err.message : String(err), timedOut: false, json: null, errorCode: null };
    }
  };
}

/** Why a call failed, in one phrase. */
export function failureDetail(result: HerdrResult): string {
  if (result.timedOut) return "timed out";
  const message = (result.json as { error?: { message?: unknown } } | null)?.error?.message;
  if (typeof message === "string" && message !== "") return message;
  return result.errorCode ?? (result.stderr.trim() || `exit ${String(result.exitCode)}`);
}

function command(args: readonly string[]): string {
  return `herdr ${args.join(" ")}`;
}

export function readTabLayout(run: HerdrRunner, pane: string): { ok: true; view: PaneLayoutView } | { ok: false; error: string } {
  const args = ["pane", "layout", "--pane", pane];
  const result = run(args);
  if (!result.ok) return { ok: false, error: `${command(args)}: ${failureDetail(result)}` };
  const view = parsePaneLayout(result.stdout);
  return view === null ? { ok: false, error: `${command(args)}: unreadable answer` } : { ok: true, view };
}

/**
 * Whether `tab` is the tab the user is looking at. Anything but a clear yes is
 * false: a herdr `--focus` brings its pane's tab and workspace to the front, so
 * a doubt must never become one.
 */
export function tabInFront(run: HerdrRunner, tab: string): boolean {
  const result = run(["tab", "get", tab]);
  return result.ok && parseTabFocused(result.stdout) === true;
}

export function readLivePanes(run: HerdrRunner): { ok: true; live: LivePanes } | { ok: false; error: string } {
  const args = ["pane", "list"];
  const result = run(args);
  if (!result.ok) return { ok: false, error: `${command(args)}: ${failureDetail(result)}` };
  const live = parsePaneList(result.stdout);
  return live === null ? { ok: false, error: `${command(args)}: unreadable answer` } : { ok: true, live };
}

export interface LayoutOutcome {
  status: "applied" | "unchanged" | "refused" | "failed" | "skipped";
  /** Why the layout was skipped; only then. */
  reason?: "board" | "board-unreadable";
  /** The tab's panes in tree order, as last seen. */
  order: string[];
  /** The caller's slots, handed back. */
  slots: string[];
  /** Panes that made the layout refuse, in tree order. */
  foreign: string[];
  /** Panes a failed layout put back in the tab. */
  restored: string[];
  /** Panes a failed layout could not put back. */
  stranded: string[];
  /** The failure, plus the command that puts back each stranded pane. */
  error: string | null;
}

export interface LayoutCommand {
  layout: LayoutName;
  main: string;
  /** When given, a pane in the tab outside these and `main` makes the layout refuse. */
  members?: readonly string[];
  slots?: readonly string[];
  /**
   * Panes that belong to no family, such as a triage's board. Their place is
   * their own, and a layout places every pane there is, so a window or tab that
   * holds one is skipped with nothing moved.
   */
  ignore?: ReadonlySet<string>;
  mainMin?: number;
  mainShare?: number;
  columnSize?: number;
}

function paneIds(view: PaneLayoutView): string[] {
  return view.panes.map((pane) => pane.id);
}

/** A park can answer success without moving the pane, which leaves it in the tab. */
function parkDidNotMove(result: HerdrResult): boolean {
  const move = (result.json as { result?: { move_result?: { changed?: unknown; reason?: unknown } } } | null)?.result?.move_result;
  return move?.changed === false || move?.reason === "same_tab";
}

/** The result of `runPlan`. `uncertain` names the pane of a move that timed out, which herdr may still have carried out. */
interface PlanRun {
  done: number;
  error: string | null;
  uncertain: string | null;
  /** False once a move that was to focus went without `--focus`, because the tab was no longer in front. */
  focusKept: boolean;
}

/**
 * `args` with `--focus` kept only while `tab` is in front right now. The user
 * may have gone to another tab since the layout began, and `--focus` would
 * bring this one back to the front. herdr has no conditional focus, so one
 * `tab get` round trip before the move is as narrow as the check can get.
 */
function focusIfInFront(run: HerdrRunner, args: readonly string[], tab: string): { args: string[]; focusDropped: boolean } {
  const at = args.indexOf("--focus");
  if (at < 0 || tabInFront(run, tab)) return { args: [...args], focusDropped: false };
  return { args: args.map((arg, i) => (i === at ? "--no-focus" : arg)), focusDropped: true };
}

/** Runs parks then replays, stopping at the first failure. `done` counts the calls that worked. */
function runPlan(run: HerdrRunner, plan: LayoutPlan, tab: string): PlanRun {
  const calls = planArgs(plan, tab);
  let focusKept = true;
  for (const [index, planned] of calls.entries()) {
    const { args, focusDropped } = focusIfInFront(run, planned, tab);
    if (focusDropped) focusKept = false;
    const result = run(args);
    if (!result.ok) {
      const pane = index < plan.park.length ? plan.park[index] : plan.moves[index - plan.park.length]?.pane;
      return { done: index, error: `${command(args)}: ${failureDetail(result)}`, uncertain: result.timedOut ? (pane ?? null) : null, focusKept };
    }
    if (index < plan.park.length && parkDidNotMove(result)) {
      return { done: index, error: `${command(args)}: the pane did not leave the tab`, uncertain: null, focusKept };
    }
  }
  return { done: calls.length, error: null, uncertain: null, focusKept };
}

/** What must still be in the tab after `done` calls, for when herdr cannot be asked. The uncertain pane counts as out, so it is moved back. */
function expectedInTab(plan: LayoutPlan, done: number, uncertain: string | null): Set<string> {
  const parksDone = Math.min(done, plan.park.length);
  const replaysDone = Math.max(0, done - plan.park.length);
  const inTab = new Set([plan.anchor, ...plan.park.slice(parksDone), ...plan.moves.slice(0, replaysDone).map((move) => move.pane)]);
  if (uncertain !== null) inTab.delete(uncertain);
  return inTab;
}

/**
 * Puts every parked pane back after a failed plan, walking `plan.order` and
 * inserting each pane directly after its nearest predecessor in the tab, so
 * no partial state can invert two panes. `focused`, when not null, takes the
 * focus back as it returns. A pane that cannot go back does not stop the others; one
 * that no longer exists is reported as closed, since nothing can put it back.
 * The tab is read once more at the end and the report is built from that read,
 * since a move that timed out can land at any time: a planned pane missing then
 * is reported the same way, and one it shows is back whatever its move answered.
 */
function restoreParked(run: HerdrRunner, plan: LayoutPlan, tab: string, ran: PlanRun, cause: string, focused: string | null): Pick<LayoutOutcome, "order" | "restored" | "stranded" | "error"> {
  const read = readTabLayout(run, plan.anchor);
  const inTab = read.ok ? new Set(paneIds(read.view)) : expectedInTab(plan, ran.done, ran.uncertain);
  const parked = new Set(plan.park);
  const restored = new Set<string>();
  const missing = new Map<string, { closed: boolean; note: string }>();
  const moveBack = (pane: string, present: ReadonlySet<string>): string[] => [
    "pane",
    "move",
    pane,
    "--tab",
    tab,
    "--target-pane",
    recoveryTarget(plan.order, pane, present),
    "--split",
    "right",
    "--ratio",
    "0.5",
    "--no-focus",
  ];
  const reportMissing = (pane: string, args: readonly string[]): void => {
    const closed = run(["pane", "get", pane]).errorCode === "pane_not_found";
    missing.set(pane, { closed, note: closed ? `${pane} closed during the layout` : `${pane} is still outside the tab: ${command(args)}` });
  };
  const report = (order: string[]): Pick<LayoutOutcome, "order" | "restored" | "stranded" | "error"> => ({
    order,
    restored: plan.order.filter((pane) => restored.has(pane)),
    stranded: [...missing].filter(([, entry]) => !entry.closed).map(([pane]) => pane),
    error: [cause, ...[...missing.values()].map((entry) => entry.note)].join("; "),
  });

  for (const pane of plan.order) {
    if (!parked.has(pane) || inTab.has(pane)) continue;
    const args = moveBack(pane, inTab);
    const focusFlag = pane === focused ? "--focus" : "--no-focus";
    if (run(focusIfInFront(run, [...args.slice(0, -1), focusFlag], tab).args).ok) {
      restored.add(pane);
      inTab.add(pane);
    } else {
      reportMissing(pane, args);
    }
  }

  const after = readTabLayout(run, plan.anchor);
  if (!after.ok) return report(plan.order.filter((pane) => inTab.has(pane)));
  const present = new Set(paneIds(after.view));
  for (const pane of plan.order) {
    if (present.has(pane)) {
      if (missing.delete(pane)) restored.add(pane);
    } else if (!missing.has(pane)) {
      restored.delete(pane);
      reportMissing(pane, moveBack(pane, present));
    }
  }
  return report(paneIds(after.view));
}

/**
 * Lays out the tab holding `main`: parks every pane but the anchor in a tab of
 * its own, replays them with their planned splits, and verifies the result.
 * Panes keep their ids and terminals. One attempt per call: a layout that comes
 * out wrong is reported, never replayed. Never throws on a failed herdr call.
 */
export function applyLayout(run: HerdrRunner, req: LayoutCommand): LayoutOutcome {
  const outcome = (status: LayoutOutcome["status"], order: string[], rest: Partial<LayoutOutcome> = {}): LayoutOutcome => ({
    status,
    order,
    slots: [...(req.slots ?? [])],
    foreign: [],
    restored: [],
    stranded: [],
    error: null,
    ...rest,
  });

  const before = readTabLayout(run, req.main);
  if (!before.ok) return outcome("failed", [], { error: before.error });
  const { view } = before;
  const inTab = paneIds(view);
  const order = inTab.filter((pane) => !req.ignore?.has(pane));
  if (order.length < inTab.length) return outcome("skipped", order, { reason: "board" });

  if (req.members !== undefined) {
    const allowed = new Set([...req.members, req.main]);
    const foreign = order.filter((pane) => !allowed.has(pane));
    if (foreign.length > 0) return outcome("refused", order, { foreign });
  }
  if (order.length === 1 && order[0] === req.main) return outcome("unchanged", order);

  // `pane layout` names the tab's own focused pane even while the user is in
  // another tab or workspace. Giving it back with `--focus` would bring this tab
  // to the front, so that is done only when the tab is already in front; else
  // no move focuses, and the tab's focus is not checked afterwards. The user can
  // leave while panes are parked, so it is asked again right before each move
  // that would focus.
  const focusedBefore = tabInFront(run, view.tabId) ? view.focused : null;
  const planned = planLayout({
    layout: req.layout,
    panes: order,
    main: req.main,
    focused: focusedBefore,
    mainMin: req.mainMin,
    mainShare: req.mainShare,
    columnSize: req.columnSize,
  });
  if (!planned.ok) return outcome("failed", order, { error: planned.error });
  const { plan } = planned;

  if (view.zoomed) {
    const args = ["pane", "zoom", view.focused ?? req.main, "--off"];
    const zoom = run(args);
    if (!zoom.ok) return outcome("failed", order, { error: `${command(args)}: ${failureDetail(zoom)}` });
  }

  const ran = runPlan(run, plan, view.tabId);
  if (ran.error !== null) return outcome("failed", order, restoreParked(run, plan, view.tabId, ran, ran.error, focusedBefore));

  const after = readTabLayout(run, plan.anchor);
  if (!after.ok) return outcome("failed", plan.order, { error: after.error });
  const broken = checkApplied(after.view, plan, ran.focusKept ? focusedBefore : null);
  return broken === null
    ? outcome("applied", paneIds(after.view))
    : outcome("failed", paneIds(after.view), { error: broken });
}
