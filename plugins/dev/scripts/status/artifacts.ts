/**
 * Files the session itself produced: the plan-mode plan and the last /dev:status report.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { PlanFileFacts, PriorReport } from "./types.ts";

/** Where /dev:status writes its report, beside a `.gitignore` that keeps the folder out of git. */
export const REPORT_DIR = "ai-docs/sessions/status";

export function reportPath(cwd: string, sessionId: string): string {
  return join(cwd, REPORT_DIR, `${sessionId}.md`);
}

function readSafe(p: string): string | undefined {
  try {
    return readFileSync(p, "utf-8");
  } catch {
    return undefined;
  }
}

export function planFileFacts(path: string): PlanFileFacts {
  if (!existsSync(path)) return { path, exists: false };
  const st = statSync(path);
  const text = readSafe(path) ?? "";
  const title = text.split("\n").find((l) => l.startsWith("# "))?.slice(2).trim();
  const done = (text.match(/^\s*[-*]\s+\[[xX]\]/gm) ?? []).length;
  const open = (text.match(/^\s*[-*]\s+\[ \]/gm) ?? []).length;
  return {
    path,
    exists: true,
    sizeBytes: st.size,
    modifiedAt: st.mtime.toISOString(),
    title,
    checkboxes: done + open > 0 ? { done, open } : undefined,
  };
}

export function priorReport(cwd: string, sessionId: string | undefined, maxChars = 2_500): PriorReport | undefined {
  if (!sessionId) return undefined;
  const p = reportPath(cwd, sessionId);
  if (!existsSync(p)) return undefined;
  const text = readSafe(p);
  if (!text) return undefined;
  const head = text.length > maxChars ? `${text.slice(0, maxChars)}\n…` : text;
  return { path: p, modifiedAt: statSync(p).mtime.toISOString(), head };
}
