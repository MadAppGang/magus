/**
 * The role that the orchestrator plugin gave this session, read from its state folder:
 *
 *   by-session/<session id>   one line, the key of the session's record
 *   sessions/<key>.json       the record; `sessionId` and `role` are read here
 *
 * The record answers, never an environment variable: a session started from inside a child
 * inherits the child's environment, but it has its own id and no record.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type ManagedRole = "manager" | "child";

const SESSION_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const KEY_RE = /^[a-z]-[A-Za-z0-9-]{8,72}$/;

/** The orchestrator's state folder, or null when neither setting is an absolute path. */
function stateDir(env: Readonly<Record<string, string | undefined>>, home: string): string | null {
  const fromEnv = env.ORCHESTRATOR_STATE_DIR;
  if (fromEnv) return fromEnv.startsWith("/") ? fromEnv : null;
  return home.startsWith("/") ? join(home, ".claude", "orchestrator") : null;
}

/** The role of the orchestrator record this session owns, or null. Never throws, never reads a role from the environment. */
export function managedRole(
  sessionId: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  home: string,
): ManagedRole | null {
  if (typeof sessionId !== "string" || !SESSION_ID_RE.test(sessionId)) return null;
  try {
    const state = stateDir(env, home);
    if (state === null) return null;
    const key = readFileSync(join(state, "by-session", sessionId), "utf8").trim();
    if (!KEY_RE.test(key)) return null;
    const record = JSON.parse(readFileSync(join(state, "sessions", `${key}.json`), "utf8")) as {
      sessionId?: unknown;
      role?: unknown;
    } | null;
    if (record === null || record.sessionId !== sessionId) return null;
    return record.role === "manager" || record.role === "child" ? record.role : null;
  } catch {
    return null; // no such file, or one that cannot be read: an ordinary session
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
