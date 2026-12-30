#!/usr/bin/env bun
/**
 * The state of /dev:dev runs from the command line. The rules are in
 * hooks/lib/dev-session-state.ts; this file parses arguments and prints.
 *
 * Exit codes:
 *   0  done
 *   2  bad arguments, or no verdict that can be accepted
 *   3  session-meta.json is missing or malformed
 *   4  the run belongs to another running session, or could not be claimed just now
 * Any exit but 0 leaves the run's files unchanged.
 */
import { basename, resolve } from "node:path";
import { nameRunInMarker } from "../hooks/lib/dev-run-marker.ts";
import {
  acceptRequirements,
  acceptVerdict,
  callerFor,
  CLAIM_START_WAIT_MS,
  listRuns,
  liveProbe,
  loadMeta,
  MetaError,
  offer,
  ownership,
  PHASE_IDS,
  readRun,
  recordPhase0Done,
  reviewAgain,
  skipPhase,
  takeOwnership,
  type Caller,
  type PhaseId,
} from "../hooks/lib/dev-session-state.ts";
import { sessionIdOfPid } from "./status/sessions.ts";

const USAGE = `Usage: run-state.ts <command>

  show <run>                      print the run's state as JSON
  list [--cwd <dir>]              print the unfinished runs of a project as JSON
  own <run>                       record this session as the run's owner
  phase0-done <run>               record that Phase 0 is finished
  skip <run> <phase> "<reason>"   leave a phase out
  accept <run> phase1             record that the requirements were approved
  accept <run> phase3|5|6         record that the verdict on disk was accepted:
                                  the plan review, the code review, the test run
  review-again <run>              run it before code changes after a review or a test run:
                                  neither of them counts any more

  --pid <n>, --session <id>       who is calling, when the environment does not say`;

class UsageError extends Error {}

const oneLine = (value: string): string => value.replace(/\s+/g, " ").trim();

function parse(argv: string[]): { args: string[]; flags: Map<string, string> } {
  const args: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!;
    if (!["--pid", "--session", "--cwd"].includes(word)) {
      args.push(word);
      continue;
    }
    const value = argv[++i];
    if (!value) throw new UsageError(`${word} needs a value`);
    if (word === "--pid" && !(/^\d+$/.test(value) && Number(value) > 0 && Number.isSafeInteger(Number(value)))) {
      throw new UsageError(`--pid needs a positive integer, not ${value}`);
    }
    flags.set(word, value);
  }
  return { args, flags };
}

function main(): number {
  const { args, flags } = parse(process.argv.slice(2));
  const [command, run, phase, ...rest] = args;
  const probe = liveProbe(
    resolve(flags.get("--cwd") ?? process.cwd()),
    command === "own" ? CLAIM_START_WAIT_MS : undefined,
  );

  const caller = (): Caller => {
    const pid = Number(flags.get("--pid") ?? process.env.CLAUDE_PID) || null;
    const sessionId =
      flags.get("--session") ||
      process.env.CLAUDE_CODE_SESSION_ID ||
      (pid === null ? undefined : sessionIdOfPid(pid));
    return callerFor(sessionId ?? "", pid, probe);
  };

  if (command === "list") {
    const me = caller();
    const open = listRuns(probe)
      .filter((r) => !r.finished)
      .map((r) => ({
        id: r.id,
        path: r.path,
        next: r.next,
        sittingPending: r.sittingPending,
        lastChange: r.lastChange,
        ownership: ownership(r, me, probe),
        offer: offer(r, me, probe),
      }));
    console.log(JSON.stringify(open, null, 2));
    return 0;
  }

  if (!command || !["show", "own", "phase0-done", "skip", "accept", "review-again"].includes(command)) {
    throw new UsageError(command ? `unknown command: ${command}` : "no command");
  }
  if (!run) throw new UsageError(`${command} needs a run directory`);
  const path = resolve(run);

  switch (command) {
    case "show":
      console.log(JSON.stringify(readRun(path, probe), null, 2));
      loadMeta(path); // exit 3 when it is unusable
      return 0;

    case "own": {
      const me = caller();
      if (me.sessionId === "" || me.pid === null) {
        throw new UsageError("own needs a session id and a pid: pass --session and --pid");
      }
      loadMeta(path);
      if (me.startLate) {
        // Recorded without a start, this session could not prove later that the run is its own.
        console.error("the start of this session's process could not be read in time; try again");
        return 4;
      }
      const result = takeOwnership(path, me, probe);
      if (!result.taken) {
        console.error(
          result.owner
            ? `owned by running session ${oneLine(result.owner.sessionId)} (pid ${result.owner.pid}); close that session, then resume`
            : "another session is taking this run right now; try again",
        );
        return 4;
      }
      // The run is <project>/ai-docs/sessions/<id>.
      nameRunInMarker(resolve(path, "../../.."), me, basename(path), probe.now());
      console.log(
        `owner: ${me.sessionId}` +
          (result.from ? ` (taken from session ${oneLine(result.from)}, which could not be checked)` : ""),
      );
      return 0;
    }

    case "phase0-done":
      recordPhase0Done(path);
      console.log("phase0: done");
      return 0;

    case "skip": {
      const reason = oneLine(rest.join(" "));
      if (!PHASE_IDS.includes(phase as PhaseId)) throw new UsageError(`unknown phase: ${phase ?? "(none)"}`);
      if (reason === "") throw new UsageError("skip needs a reason");
      skipPhase(path, phase as PhaseId, reason);
      console.log(`skipped: ${phase} — ${reason}`);
      return 0;
    }

    case "review-again": {
      const pass = reviewAgain(path, probe);
      console.log(
        pass === null
          ? "review: no pass yet; the last test result no longer counts"
          : `review: pass ${pass} no longer covers the code`,
      );
      return 0;
    }

    default: {
      if (phase === "phase1") {
        const errors = acceptRequirements(path, probe);
        if (errors.length > 0) throw new UsageError(`phase1 cannot be accepted: ${errors.join("; ")}`);
        console.log("accepted: phase1");
        return 0;
      }
      if (phase !== "phase3" && phase !== "phase5" && phase !== "phase6") {
        throw new UsageError("accept takes phase1, phase3, phase5 or phase6");
      }
      const accepted = acceptVerdict(path, phase, probe);
      if ("refused" in accepted) throw new UsageError(accepted.refused);
      console.log(
        `accepted: ${phase} — ${accepted.verdict}` + (phase === "phase5" ? `, pass ${accepted.pass}` : ""),
      );
      return 0;
    }
  }
}

if (import.meta.main) {
  try {
    process.exitCode = main();
  } catch (e) {
    if (e instanceof MetaError) {
      console.error(e.message);
      process.exitCode = 3;
    } else if (e instanceof UsageError) {
      console.error(`${e.message}\n\n${USAGE}`);
      process.exitCode = 2;
    } else {
      throw e;
    }
  }
}
