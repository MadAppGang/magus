// Which issue ids a session has read on a tracker server, and how each relates
// to its own tickets. The tracker's write tools address an issue by UUID, while
// a record names its tickets by key: a read shows both, so the pairs are kept
// in `tracker-ids/<record key>.json` under the state dir.
//
// The types, the parser and the merge are pure. `readTrackerIds` only reads.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { StoreContext } from "./record-store.ts";
import { snakeName } from "./tracker-tools.ts";

/** One issue a read showed. `parent` is the claimed ticket it is a sub-issue of; null for a claimed ticket itself. */
export type LearnedIssue = { uuid: string; parent: string | null; at: number };

/** The learned issues of one record: by server (the server part of the tool name), then by upper-cased issue key. */
export type TrackerIds = { schema: 1; key: string; servers: Record<string, Record<string, LearnedIssue>> };

/** One issue as a read showed it. */
export type FoundIssue = {
  key: string;
  uuid: string;
  /** null: this read did not show the parent. { key: null }: it showed that there is none. */
  parent: { key: string | null } | null;
  /** null: not shown. complete: offset 0, hasMore false, and an id and identifier on every item. */
  subIssues: { complete: boolean; items: { key: string; uuid: string }[] } | null;
};

/** A sub-issue relation older than this no longer counts: the issue may have moved since. */
export const SUB_ISSUE_MAX_AGE_MS = 24 * 3_600_000;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// --- reading a tool response --------------------------------------------------------

/**
 * Opens exactly one outer layer: a JSON string, a list of text blocks
 * (`{type:"text", text}`), or an object as it is. One block gives its document,
 * several give the list of theirs. Null when that layer does not parse.
 */
export function oneLayer(value: unknown): unknown {
  if (typeof value === "string") return parsed(value);
  if (Array.isArray(value)) {
    const texts = value.map((block) => (isObject(block) && block.type === "text" && typeof block.text === "string" ? block.text : null));
    if (texts.length === 0 || texts.some((t) => t === null)) return value;
    const documents = texts.map((t) => parsed(t as string));
    if (documents.some((d) => d === null)) return null;
    return documents.length === 1 ? documents[0] : documents;
  }
  return isObject(value) ? value : null;
}

/** The `identifier` and `id` of an issue object, or null unless both are non-empty strings. */
function keyAndUuid(value: unknown): { key: string; uuid: string } | null {
  if (!isObject(value)) return null;
  const { identifier, id } = value;
  if (typeof identifier !== "string" || typeof id !== "string" || identifier === "" || id === "") return null;
  return { key: identifier, uuid: id };
}

/** The parent an issue object shows. A parent with no identifier counts as not shown. */
function shownParent(issue: Json): FoundIssue["parent"] {
  const parent = issue.parentIssue;
  if (parent === null) return { key: null };
  if (!isObject(parent) || typeof parent.identifier !== "string" || parent.identifier === "") return null;
  return { key: parent.identifier };
}

/** The sub-issues an issue object shows. An item that lacks an id or identifier is left out, and the page then proves nothing about what it does not list. */
function shownSubIssues(issue: Json): FoundIssue["subIssues"] {
  const list = issue.subIssues;
  if (!isObject(list) || !Array.isArray(list.items)) return null;
  const page = isObject(list.page) ? list.page : {};
  const items = list.items.map(keyAndUuid).filter((item) => item !== null);
  return { complete: page.offset === 0 && page.hasMore === false && items.length === list.items.length, items };
}

/**
 * Every issue in a tool response: `oneLayer`, then a walk over its objects and
 * arrays for the ones typed `Issue`. The walk stops at an issue: what lies
 * inside it is read only as its parent and its sub-issues. A string inside the
 * parsed document is text somebody wrote, so it is never parsed.
 *
 * `toolName` is the tool part of the name, in either spelling. The rows of
 * `list_issues` carry no type, so for that tool the items of the document's
 * `issues` array are taken as issues.
 */
export function issuesIn(toolResponse: unknown, toolName?: string): FoundIssue[] {
  const found: FoundIssue[] = [];
  const take = (value: unknown): void => {
    const ids = keyAndUuid(value);
    if (ids !== null) found.push({ ...ids, parent: shownParent(value as Json), subIssues: shownSubIssues(value as Json) });
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (!isObject(value)) return;
    if (value.type === "Issue") return take(value);
    for (const child of Object.values(value)) walk(child);
  };
  const listsIssues = toolName !== undefined && snakeName(toolName) === "list_issues";
  const opened = oneLayer(toolResponse);
  for (const document of Array.isArray(opened) ? opened : [opened]) {
    if (listsIssues && isObject(document) && Array.isArray(document.issues)) document.issues.forEach(take);
    else walk(document);
  }
  return found;
}

// --- merging and looking up -----------------------------------------------------------

/** Keys and UUIDs compare without case. */
function norm(text: string): string {
  return text.trim().toUpperCase();
}

/**
 * Merges what one read showed. `claimed` are the keys of the session's own
 * tickets. Returns the same object when nothing changed.
 *
 * - A claimed ticket: its UUID is stored and never expires. A complete
 *   sub-issue page replaces its set; a partial page only adds or refreshes.
 * - Another issue whose shown parent is claimed is stored under that parent.
 * - Another issue whose shown parent is null or not claimed loses its relation.
 * - Another issue with no parent shown changes nothing.
 */
export function learn(ids: TrackerIds, server: string, found: readonly FoundIssue[], claimed: readonly string[], now: number): TrackerIds {
  const own = new Set(claimed.map(norm));
  const issues = new Map(Object.entries(ids.servers[server] ?? {}));
  let changed = false;

  const put = (key: string, next: LearnedIssue): void => {
    const old = issues.get(key);
    if (old !== undefined && old.uuid === next.uuid && old.parent === next.parent && old.at === next.at) return;
    issues.set(key, next);
    changed = true;
  };
  /** Removes the issues `gone` picks; never a claimed ticket. */
  const drop = (gone: (key: string, issue: LearnedIssue) => boolean): void => {
    for (const [key, issue] of [...issues]) {
      if (own.has(key) || !gone(key, issue)) continue;
      issues.delete(key);
      changed = true;
    }
  };
  const putOwn = (key: string, uuid: string): void => {
    const old = issues.get(key);
    if (old === undefined || old.uuid !== uuid || old.parent !== null) put(key, { uuid, parent: null, at: now });
  };
  const putSubIssue = (key: string, uuid: string, parent: string): void => {
    if (own.has(key)) return putOwn(key, uuid);
    // An issue that moved to another team keeps its UUID under a new key.
    drop((k, issue) => k !== key && norm(issue.uuid) === norm(uuid));
    put(key, { uuid, parent, at: now });
  };

  for (const issue of found) {
    const key = norm(issue.key);
    if (own.has(key)) {
      putOwn(key, issue.uuid);
      if (issue.subIssues === null) continue;
      const { complete, items } = issue.subIssues;
      if (complete) {
        const shown = new Set(items.map((item) => norm(item.key)));
        drop((k, known) => known.parent === key && !shown.has(k));
      }
      for (const item of items) putSubIssue(norm(item.key), item.uuid, key);
    } else if (issue.parent !== null) {
      const parent = issue.parent.key === null ? null : norm(issue.parent.key);
      if (parent !== null && own.has(parent)) putSubIssue(key, issue.uuid, parent);
      else drop((k, known) => k === key || norm(known.uuid) === norm(issue.uuid));
    }
  }
  return changed ? { ...ids, servers: { ...ids.servers, [server]: Object.fromEntries(issues) } } : ids;
}

/**
 * The issue a UUID or key names on `server`, and its relation to the claimed
 * tickets: `own`, `sub-issue`, or `stale` for a sub-issue last seen more than
 * `SUB_ISSUE_MAX_AGE_MS` ago. Null when no read showed it, or when its parent is
 * not claimed.
 */
export function issueOf(
  ids: TrackerIds,
  server: string,
  uuidOrKey: string,
  claimed: readonly string[],
  now: number,
): { key: string; relation: "own" | "sub-issue" } | { key: string; relation: "stale" } | null {
  const wanted = norm(uuidOrKey);
  const own = new Set(claimed.map(norm));
  if (own.has(wanted)) return { key: wanted, relation: "own" };
  const matches = Object.entries(ids.servers[server] ?? {}).filter(([key, issue]) => key === wanted || norm(issue.uuid) === wanted);
  const mine = matches.find(([key]) => own.has(key));
  if (mine !== undefined) return { key: mine[0], relation: "own" };
  const sub = matches.find(([, issue]) => issue.parent !== null && own.has(issue.parent));
  if (sub === undefined) return null;
  return { key: sub[0], relation: now - sub[1].at > SUB_ISSUE_MAX_AGE_MS ? "stale" : "sub-issue" };
}

// --- the file ---------------------------------------------------------------------------

export function trackerIdsPath(ctx: StoreContext, key: string): string {
  return join(ctx.stateDir, "tracker-ids", `${key}.json`);
}

function isLearnedIssue(value: unknown): value is LearnedIssue {
  return isObject(value) && typeof value.uuid === "string" && (value.parent === null || typeof value.parent === "string") && Number.isFinite(value.at);
}

/** The file's content as a value; null text is a record that has learned nothing. Throws on text that is not this schema. */
export function parseTrackerIds(text: string | null, key: string): TrackerIds {
  if (text === null) return { schema: 1, key, servers: {} };
  const value: unknown = JSON.parse(text);
  if (!isObject(value) || value.schema !== 1 || !isObject(value.servers)) throw new Error("not a tracker-ids file");
  for (const issues of Object.values(value.servers)) {
    if (!isObject(issues) || !Object.values(issues).every(isLearnedIssue)) throw new Error("not a tracker-ids file");
  }
  return { schema: 1, key, servers: value.servers as TrackerIds["servers"] };
}

/** What the record has learned. A missing or damaged file reads as empty. */
export function readTrackerIds(ctx: StoreContext, key: string): TrackerIds {
  try {
    return parseTrackerIds(readFileSync(trackerIdsPath(ctx, key), "utf8"), key);
  } catch {
    return parseTrackerIds(null, key);
  }
}
