/**
 * The role that the orchestrator plugin gave this session, read from its state folder:
 *
 *   by-session/<session id>   one line, the key of the session's record
 *   sessions/<key>.json       the record; `sessionId` and `role` are read here
 *
 * The record answers, never an environment variable: a session started from inside a child
 * inherits the child's environment, but it has its own id and no record.
 *
 * After /clear the orchestrator's own hook moves the record to the new session id, and it may
 * not have done so yet. The record then still names the Claude Code process, in `pid` and
 * `procStart`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Caller } from "./dev-session-state.ts";

export type ManagedRole = "triage" | "manager" | "child";

const ROLES: readonly unknown[] = ["triage", "manager", "child"] satisfies ManagedRole[];

const SESSION_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const KEY_RE = /^[a-z]-[A-Za-z0-9-]{8,72}$/;

/** The orchestrator's state folder, or null when neither setting is an absolute path. */
function stateDir(env: Readonly<Record<string, string | undefined>>, home: string): string | null {
  const fromEnv = env.ORCHESTRATOR_STATE_DIR;
  if (fromEnv) return fromEnv.startsWith("/") ? fromEnv : null;
  return home.startsWith("/") ? join(home, ".claude", "orchestrator") : null;
}

interface RoleRecord {
  sessionId?: unknown;
  role?: unknown;
  pid?: unknown;
  procStart?: unknown;
}

/** The record under this key, or null when there is none that can be read. */
function readRecord(state: string, key: string): RoleRecord | null {
  if (!KEY_RE.test(key)) return null;
  try {
    return JSON.parse(readFileSync(join(state, "sessions", `${key}.json`), "utf8")) as RoleRecord | null;
  } catch {
    return null;
  }
}

function recordOfSession(state: string, sessionId: string): RoleRecord | null {
  try {
    const record = readRecord(state, readFileSync(join(state, "by-session", sessionId), "utf8").trim());
    return record?.sessionId === sessionId ? record : null;
  } catch {
    return null; // no such file: an ordinary session, or one that is not bound yet
  }
}

/**
 * The one record of this Claude Code process, or null. Both sides hold the start time that ps
 * prints, the caller in local time and the record in UTC, so the instants are compared. They
 * may be a second apart, as the orchestrator allows too.
 */
function recordOfProcess(state: string, claude: Pick<Caller, "pid" | "startedAt">): RoleRecord | null {
  if (claude.pid === null || claude.startedAt === null) return null;
  const started = Date.parse(claude.startedAt);
  const found = readdirSync(join(state, "sessions"))
    .filter((name) => name.endsWith(".json"))
    .map((name) => readRecord(state, name.slice(0, -".json".length)))
    .filter(
      (record) =>
        record?.pid === claude.pid &&
        typeof record.procStart === "string" &&
        Math.abs(Date.parse(`${record.procStart} UTC`) - started) <= 1000,
    );
  return found.length === 1 ? found[0]! : null;
}

/**
 * The role of the orchestrator record this session owns, or null. `claude` is the Claude Code
 * process of the session: with it, a session id without a record of its own is looked up by
 * process. Never throws, never reads a role from the environment.
 */
export function managedRole(
  sessionId: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  claude?: Pick<Caller, "pid" | "startedAt">,
): ManagedRole | null {
  if (typeof sessionId !== "string" || !SESSION_ID_RE.test(sessionId)) return null;
  try {
    const state = stateDir(env, home);
    if (state === null) return null;
    const record = recordOfSession(state, sessionId) ?? (claude ? recordOfProcess(state, claude) : null);
    return ROLES.includes(record?.role) ? (record!.role as ManagedRole) : null;
  } catch {
    return null; // no state folder: an ordinary session
  }
}

/**
 * What a hook tells a child session. The steps themselves are in child-route.md; the path
 * is absolute, because hook text reaches the model with no variable expanded.
 */
export function childRules(): string {
  const route = resolve(import.meta.dir, "../../skills/core/team-gate/child-route.md");
  return `This is a child session: another session, its manager, started it, and nobody reads
this pane. It has no plan mode and opens no dialog. Before the first step that would ask
something, Read ${route}
and follow it at every such step.`;
}
