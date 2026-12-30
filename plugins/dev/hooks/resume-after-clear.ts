#!/usr/bin/env bun
/**
 * SessionStart (source: clear | compact) — put a /dev:dev run back on its feet after the
 * context that was orchestrating it is gone.
 *
 * THE TWO EVENTS THIS CATCHES.
 *
 *   clear    The plan-approval dialog's "Yes, clear context …" option (settings key
 *            `showClearContextOnPlanAccept`). Claude Code DENIES the ExitPlanMode call,
 *            clears the conversation, runs SessionStart hooks with source "clear", then
 *            submits "Implement the following plan: …" as the first message. Denied means
 *            PostToolUse:ExitPlanMode never fires, so resume-after-plan.ts never speaks,
 *            and the fresh context holds nothing but the plan text. Without this hook the
 *            model implements the plan ad hoc and Phases 4-8 and their gates are gone.
 *            A manual /clear mid-run lands here too.
 *
 *   compact  /compact, or auto-compaction, mid-run. The summary keeps a paraphrase; the
 *            command's 46 KB of orchestrator rules do not survive it.
 *
 * WHAT IT DOES. Reads the runs from disk (lib/dev-session-state.ts), keeps those this session
 * is offered (offeredRuns below), and injects them with ONE instruction: re-invoke the
 * orchestrator in resume mode. The orchestrator's own <resume_protocol> then restores depth
 * and automation and continues at the run's next phase. The hook carries state, never the
 * pipeline rules — those live in commands/dev.md, and re-expanding that file is the whole
 * point of resuming through the Skill tool rather than "continuing" in place.
 *
 * WHY THE PLAN'S <dev-flow> FOOTER ALSO EXISTS. Plan mode adopted before Phase 0 has no
 * session directory to read, and this hook can be disabled. The footer is written into the
 * plan file by the plan-mode protocol, and rides inside the only text guaranteed to reach
 * the next context.
 *
 * It only reads the start record: the resumed run still has its ExitPlanMode to come.
 *
 * Never throws, never blocks: exit 0 with nothing on stdout is "not a dev run".
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { readDevRunMarker } from "./lib/dev-run-marker.ts";
import {
  askedIn,
  callerFor,
  claudePid,
  listRuns,
  liveProbe,
  mayBeMine,
  offer,
  OLD_PLAN,
  ownership,
  sittingIsDue,
  type Caller,
  type Probe,
  type Run,
} from "./lib/dev-session-state.ts";
import { childRules, managedRole, type ManagedRole } from "./lib/managed-role.ts";
import { planHandoff } from "./lib/plan-handoff.ts";

export type ClearSource = "clear" | "compact";

interface HookInput {
  cwd?: string;
  source?: string;
  session_id?: string;
  agent_type?: string;
}

/** How long after its start this hook still asks about processes. hooks.json stops it at 5 s. */
const LOOK_MS = 3_500;

const RESUME_SKILL = 'Skill(skill: "dev:dev", args: "--resume <session-id>")';

/**
 * session-meta.json is written by the plugin under a git-ignored path, so this is not a
 * trust boundary — but its strings are interpolated into the model's context, and a
 * value with newlines or angle brackets could forge a line of this block. Flatten, cap,
 * and never let a missing field read as a real one.
 */
function clean(value: unknown, fallback = "unknown", max = 200): string {
  if (typeof value !== "string" && typeof value !== "number") return fallback;
  const s = String(value).replace(/[\r\n<>]/g, " ").trim();
  return s.length === 0 ? fallback : s.slice(0, max);
}

/** What waits for an answer in this run; nothing when nothing does. */
function describeWaits(run: Run): string[] {
  const lines: string[] = [];
  if (run.waiting === "damaged") {
    lines.push(
      `Waiting:    a question of this run has no answer yet, but ${join(run.path, "waiting.json")} is damaged. Say so and name the file.`,
    );
  } else if (run.waiting) {
    const { step, question, options, to } = run.waiting;
    lines.push(
      `Waiting:    at ${clean(step)}, for the answer of ${clean(to, "the manager session")}. Do not go past that step, whatever the artifacts say.`,
      `  Question: ${clean(question, "unknown", 2000)}`,
    );
    if (options.length > 0) lines.push(`  Options:  ${options.map((o) => clean(o)).join(" | ")}`);
  }
  if (sittingIsDue(run)) {
    lines.push(
      run.depth === "quick"
        ? "Waiting:    the security sitting has not ended. Print the report of the run, then run the sitting as the Quick depth text of dev.md says. Start no other phase."
        : "Waiting:    the security sitting of Phase 8 has not ended. If report.md is missing or incomplete, run Phase 8 from Step 8.2. If it is complete, do not write it again: print the summary of Step 8.7, then go to Step 8.7b.",
    );
  }
  return lines;
}

function describeRun(run: Run): string[] {
  const phases = run.phases
    .filter((p) => p.state !== "not-in-depth")
    .map((p) => {
      const detail = p.state === "skipped" ? [clean(p.reason, "no reason recorded")] : p.errors;
      return `  - ${p.phase} ${p.name}: ${p.state}${detail.length > 0 ? ` — ${detail.join("; ")}` : ""}`;
    });
  const oldPlan = run.phases.some((p) => p.phase === "phase3" && p.errors.includes(OLD_PLAN));
  // A step outside the phase files, or a damaged file, cannot be placed in the phase list.
  const questionDecides = run.waiting !== null && askedIn(run.waiting) === null;
  return [
    `Session:    ${run.path} (id: ${clean(run.id)})`,
    `Feature:    ${clean(run.feature)}`,
    `Depth:      ${clean(run.depth)}   Automation: ${clean(run.automation)}   (session-meta.json; "unknown" means ask once, or read the plan's <dev-flow> footer)`,
    ...describeWaits(run),
    ...(oldPlan
      ? [
          `Plan:       ${OLD_PLAN}. Unless the next message brings the plan of this one, start Phase 3 at Step 3.3 with the validation feedback, and do not review or build the plan on disk.`,
        ]
      : []),
    "Phases, from the files on disk:",
    ...phases,
    `Derived next phase: ${run.next ?? (sittingIsDue(run) ? "none — the security sitting is due" : "none")}${questionDecides ? " from the artifacts — but the question above decides, not the phase" : ""}`,
  ];
}

/**
 * The runs to tell this session about, in the order given. Those that can be its own are
 * looked at first: other owners' processes may answer so slowly that the time is used up.
 *
 * A triage or manager session is told about no other run. It directs the work of other
 * sessions, so a run that it is not known to own is not its own to pick up. The same pid is not
 * enough where the start time differs or cannot be read, because pids are given out again.
 */
export function offeredRuns(runs: Run[], caller: Caller, probe: Probe, role: ManagedRole | null): Run[] {
  const own = runs.filter((run) => mayBeMine(run, caller));
  const ownOnly = role === "triage" || role === "manager";
  const others = ownOnly ? [] : runs.filter((run) => !own.includes(run));
  const offered = new Set(
    [...own, ...others].filter(
      (run) => (!ownOnly || ownership(run, caller, probe) === "mine") && offer(run, caller, probe),
    ),
  );
  return runs.filter((run) => offered.has(run));
}

export interface ComposeInput {
  source: ClearSource;
  /** The runs this session is told about, newest first. */
  runs: Run[];
  /** This process was given a /dev:dev command that has no session directory yet. */
  startedWithoutRun: boolean;
  /** This session's orchestrator role. A child is also told how it asks. */
  role?: ManagedRole | null;
}

/**
 * The injected text. Pure, so the tests can pin every branch.
 *
 * Deliberately explicit about what the next message can be. The model reading this has no
 * memory of the run, and the plan that follows it says "Implement the following plan" — a
 * direct instruction this block has to out-rank by being specific about why not.
 */
export function composeResumeContext(input: ComposeInput): string | null {
  const { source, runs, startedWithoutRun } = input;
  const isChild = input.role === "child";
  // The question on disk decides too: after /clear the role may not be bound to the new
  // session id yet when this hook runs.
  const hasQuestion = runs.some((run) => run.waiting !== null);
  // Only a clear can end a planning that has no directory yet: a compaction leaves plan
  // mode running. The command given last is then the run, whatever older ones exist.
  const planningCleared = startedWithoutRun && source === "clear";
  if (runs.length === 0 && !planningCleared) return null;

  const head = [
    "<dev-resume-after-clear>",
    `The context was just ${source === "clear" ? "CLEARED" : "COMPACTED"} while a /dev:dev run was in progress. Everything the`,
    "orchestrator knew is gone from context. It is all on disk, and this is it:",
    "",
    ...(isChild ? [childRules(), ""] : []),
  ];

  /**
   * ONE decision, keyed on the next message. An earlier revision said "FIRST ACTION —
   * before anything else" and, six lines later, "if the next message is about something
   * else, do not start the pipeline"; a model obeying the first literally re-expanded the
   * command on an unrelated message.
   */
  const tail = [
    "",
    "Decide from the NEXT MESSAGE, and only then:",
    "",
    '  (a) It is "Implement the following plan:" and the plan ends with a <dev-flow> footer,',
    ...(isChild || hasQuestion ? ["      or it is your manager's reply to a question of this run,"] : []),
    "      or it asks to continue or resume, or it is /dev:dev --resume. Then your first",
    "      action, before implementing anything, is to re-invoke the orchestrator:",
    `        ${RESUME_SKILL}`,
    "      Its <resume_protocol> restores depth and automation from session-meta.json, skips",
    "      the phases that are complete, and continues at the derived next phase.",
    "      It re-expands the full command, which is the point — the rules did not survive.",
    "      A plan handed over this way was approved in the plan-approval dialog with \"clear",
    '      context" and has NOT been saved to the session: ExitPlanMode was denied to trigger',
    "      the clear, so Phase 3 Step 3.9 never ran. The resume protocol writes it to",
    "      architecture.md and continues. Do NOT implement it directly — the pipeline still",
    "      owes the remaining phases and their gates.",
    "",
    "  (b) Anything else. Do not start the pipeline. Say in one line that the run can be",
    "      resumed with /dev:dev --resume <id>, and answer the message.",
    "</dev-resume-after-clear>",
  ];

  if (planningCleared) {
    return [
      ...head,
      "This process was given a /dev:dev command within the last six hours, and that run has",
      "no session directory yet: under plan mode nothing could be written except the plan",
      "file. The plan's <dev-flow> footer carries the feature, depth and automation. The",
      "resume protocol reads it and turns the plan into the run's files:",
      "",
      planHandoff(null),
      ...tail.map((l) => l.replace(RESUME_SKILL, 'Skill(skill: "dev:dev", args: "--resume")')),
    ].join("\n");
  }

  if (runs.length > 1) {
    return [
      ...head,
      `${runs.length} sessions are open. Pick the one named on the \`session:\` line of the`,
      `plan's <dev-flow> footer; if there is no plan in context, ask ${isChild ? "your manager" : "the user"} which one.`,
      ...(hasQuestion ? ["A manager's reply belongs to the session whose question waits."] : []),
      "",
      ...runs.flatMap((run) => [...describeRun(run), ""]),
      ...tail,
    ].join("\n");
  }

  return [...head, ...describeRun(runs[0]!), ...tail].join("\n");
}

// ── Entry point ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of Bun.stdin.stream()) chunks.push(chunk);

  let input: HookInput = {};
  try {
    input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as HookInput;
  } catch {
    process.exit(0);
  }

  const source = input.source;
  if (source !== "clear" && source !== "compact") process.exit(0);
  // A subagent's SessionStart carries agent_type. Subagents do not orchestrate.
  if (typeof input.agent_type === "string" && input.agent_type !== "") process.exit(0);

  const cwd = input.cwd ?? process.cwd();

  let text: string | null = null;
  try {
    const probe = liveProbe(cwd, undefined, performance.timeOrigin + LOOK_MS);
    const caller = callerFor(input.session_id ?? "", claudePid(), probe);
    const marker = readDevRunMarker(cwd, caller, probe.now());
    const runs = listRuns(probe);
    const role = managedRole(input.session_id, process.env, process.env.HOME || homedir(), caller);
    text = composeResumeContext({
      source,
      runs: offeredRuns(runs, caller, probe, role),
      startedWithoutRun: marker !== null && marker.run === undefined,
      role,
    });
  } catch {
    process.exit(0);
  }

  if (text) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "SessionStart",
          additionalContext: text,
        },
      }),
    );
  }
  process.exit(0);
}

if (import.meta.main) await main();