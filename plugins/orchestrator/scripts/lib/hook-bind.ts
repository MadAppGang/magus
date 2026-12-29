// The bind of a session to its record as a hook does it: at the start of the
// session, and again with a prompt while a session with a launch claim has none.
// Leaves the attempt's breadcrumb, and says what a session that stays unbound
// has to be told.

import { homedir } from "node:os";
import { join } from "node:path";
import { scriptCommand } from "./command-form.ts";
import {
  type BindResult,
  type ClaimAttempt,
  type StoreContext,
  UnreadableRecord,
  aliasKey,
  bindSession,
  identityLive,
  ownPid,
  ownedKey,
  readClaim,
  readIdentity,
  safeCwd,
  writeClaimAttempt,
} from "./record-store.ts";

const PLUGIN_ROOT = join(import.meta.dir, "..", "..");

/** Why a session has no role although it had a record to bind, by what stopped the bind. */
const REASONS = {
  write: "its record could not be written",
  "record-exists": "its record is there but could not be read or taken",
  "claim-missing": "the launch claim it was started with is not there",
  "claim-unreadable": "the launch claim it was started with could not be read",
} as const;

export type HookBindInput = {
  sessionId: string;
  /** `cwd` of the hook's payload, whatever its type. */
  cwd: unknown;
  env: NodeJS.ProcessEnv;
  allowClear: boolean;
  /** How long the bind may take: finding this process, git, and the wait for the record's lock. */
  waitMs: number;
  /** Told why the record was not written. */
  warn: (why: string) => void;
};

/** `notice`: what the unbound session is told; null when it had no record to bind, or another live process holds that record. */
export type HookBind = { key: string } | { key: null; notice: string | null };

/** `ORCHESTRATOR_CLAIM`, or null. */
export function claimIdOf(env: NodeJS.ProcessEnv): string | null {
  return env.ORCHESTRATOR_CLAIM?.trim() || null;
}

/** Leaves the bind attempt's breadcrumb for the launcher's diagnostics; a failed write is ignored. */
function leaveAttempt(ctx: StoreContext, claimId: string | null, attempt: ClaimAttempt): void {
  if (claimId === null) return;
  try {
    writeClaimAttempt(ctx, claimId, attempt);
  } catch {
    // The breadcrumb only explains a missing bind; without it the launcher says the hook never ran.
  }
}

/** The text for a session that stays unbound; the role in its command comes from the claim, else from the record. */
function noticeOf(ctx: StoreContext, sessionId: string, claimId: string | null, why: keyof typeof REASONS): string {
  const claim = claimId === null ? null : readClaim(ctx, claimId);
  const key = claimId ?? aliasKey(ctx, sessionId);
  const role = claim?.role ?? (key === null ? null : readIdentity(ctx, key)?.role) ?? null;
  const command = `${scriptCommand(PLUGIN_ROOT, "scripts/orch-state.ts")} register --role`;
  return [
    `Orchestrator: this session has no orchestrator role yet, because ${REASONS[why]}. Before any tracker call, run:`,
    `${command} ${role ?? "<role>"}`,
    ...(role === null ? ["<role> is triage, manager or child: the one this session was started as."] : []),
    ...(claim === null && role !== "triage" ? ["Add --ticket '<ticket id>' --ticket-url '<ticket url>' when it works on a ticket."] : []),
  ].join("\n");
}

/** Binds the session by the routes of `bindSession`, keeping the stored place. Never throws. */
export function bindFromHook(ctx: StoreContext, o: HookBindInput): HookBind {
  const { sessionId, env } = o;
  const claimId = claimIdOf(env);
  const now = Date.now();
  const deadline = now + o.waitMs;
  const self = ownPid(ctx.claudeConfigDir, deadline);
  let bound: BindResult;
  try {
    bound = bindSession(ctx, {
      sessionId,
      claimId,
      cwd: typeof o.cwd === "string" && o.cwd !== "" ? o.cwd : safeCwd(env, env.HOME || homedir()),
      herdr: "keep",
      mux: "keep",
      now,
      self,
      allowClear: o.allowClear,
      waitMs: Math.max(0, deadline - Date.now()),
    });
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    leaveAttempt(ctx, claimId, { sessionId, result: "unbound", reason: `write-failed: ${why}`, at: now });
    o.warn(`the record was not written: ${why}`);
    // Not the usual notice: its register command would be refused for the same reason.
    if (err instanceof UnreadableRecord) return { key: null, notice: `Orchestrator: ${why}. Do not register this session: tell the user which path it is.` };
    return { key: null, notice: ownedKey(ctx, sessionId) === null ? noticeOf(ctx, sessionId, claimId, "write") : null };
  }
  leaveAttempt(ctx, claimId, { sessionId, result: bound.ok ? "bound" : "unbound", reason: bound.ok ? bound.route : bound.why, at: now });
  if (bound.ok) return { key: bound.key };
  const { why } = bound;
  if (why !== "record-exists" && why !== "claim-missing" && why !== "claim-unreadable") return { key: null, notice: null };
  // An old claim is pruned while its session runs on, and a session started inside that one inherits the variable.
  const holder = claimId === null || why === "record-exists" ? null : readIdentity(ctx, claimId);
  const held = holder !== null && identityLive(ctx, holder, self?.pid ?? null, deadline);
  return { key: null, notice: held ? null : noticeOf(ctx, sessionId, claimId, why) };
}
