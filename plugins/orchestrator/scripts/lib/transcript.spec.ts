import { expect, test } from "bun:test";
import { appendFileSync, mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inlinePrompt } from "./child-pane-core";
import { sandbox } from "./process-testdata";
import { awaitTaken, markTranscript, tookLine, typedTurns, workflowSeen } from "./transcript";

const user = (content: unknown, flags = {}) => ({
  type: "user", timestamp: "2026-01-02T03:04:05.000Z", message: { role: "user", content }, ...flags,
});
const slash = (name: string, args: string) => user(
  "<command-message>" + name + "</command-message>\n<command-name>/" + name + "</command-name>\n<command-args>" + args + "</command-args>",
);
const jsonl = (...rows: unknown[]) => rows.map(row => JSON.stringify(row) + "\n").join("");

test("[REQ-1054] decodes typed text, command arguments and queued commands, not non-turn records", () => {
  const log = jsonl(
    user("ordinary turn"), slash("dev:dev", "prepare work"),
    { type: "attachment", attachment: { type: "queued_command", prompt: "queued prompt" } },
    user("not typed", { isMeta: true }), user("side branch", { isSidechain: true }),
    user("summary", { isCompactSummary: true }),
    user([{ type: "tool_result", tool_use_id: "tool-1", content: "tool text" }]),
    user("<local-command-stdout>local output</local-command-stdout>"),
    ...["color", "rename", "model", "effort"].map(name => slash(name, "local")),
  ) + '{"type":"user"';
  const turns = typedTurns(log);
  expect(turns.map(t => t.text)).toEqual(["ordinary turn", "/dev:dev prepare work", "queued prompt"]);
  expect(turns[0]!.at).toBe(Date.parse("2026-01-02T03:04:05.000Z"));
});

test("[REQ-1054] local colour is not the first turn and the latest workflow wins", () => {
  const first = jsonl(slash("color", "blue"), slash("dev:dev", "first"));
  expect(typedTurns(first).map(t => t.text)).toEqual(["/dev:dev first"]);
  expect(workflowSeen(first)).toBe("dev:dev");
  expect(workflowSeen(first + jsonl(user("mentions /dev:fix"), slash("dev:debug", "later"), user("follow-up")))).toBe("dev:debug");
  expect(workflowSeen(jsonl(slash("color", "blue"), user("hello")))).toBeNull();
});

test("[REQ-1055] only a complete normalized line at the start of a turn counts", () => {
  expect(tookLine("  read\t this\nnow ", "read this now")).toBe(true);
  expect(tookLine("read this now and reply", "read this now")).toBe(true);
  expect(tookLine("please read this now and reply", "read this now")).toBe(false);
  expect(tookLine("please read this", "read this now")).toBe(false);
  expect(tookLine("read this now", "")).toBe(false);
});

test("[REQ-1055] a transcript that appears after the mark proves the actual short brief pointer", () => {
  const s = sandbox();
  try {
    const dir = join(s.ctx.claudeConfigDir, "projects", "example"), file = join(dir, "session-a.jsonl");
    const mark = markTranscript(s.ctx.claudeConfigDir, "session-a");
    expect(mark).toMatchObject({ path: null, size: 0 });
    const prompt = "/dev:dev prepare — " + "x".repeat(2000);
    const brief = join(s.root, "brief.txt");
    const result = inlinePrompt(prompt, brief);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.brief).toBe(prompt);
    expect(result.line).toContain(brief);
    expect(result.line.length).toBeLessThanOrEqual(600);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, jsonl(user(result.line)));
    expect(awaitTaken(mark, result.line, { timeoutMs: 20, pollMs: 1 })).toBe("taken");
    expect(awaitTaken(mark, prompt, { timeoutMs: 20, pollMs: 1 })).toBe("not-seen");
  } finally { s.cleanup(); }
});

test("[REQ-1055] newest project transcript wins and old evidence or two partial turns cannot prove delivery", () => {
  const s = sandbox();
  try {
    const folder = (name: string) => join(s.ctx.claudeConfigDir, "projects", name);
    const older = join(folder("old"), "session-a.jsonl"), newer = join(folder("new"), "session-a.jsonl");
    for (const dir of [folder("old"), folder("new")]) mkdirSync(dir, { recursive: true });
    writeFileSync(older, jsonl(user("old project")));
    writeFileSync(newer, jsonl(user("résumé now")));
    utimesSync(older, 100, 100);
    utimesSync(newer, 200, 200);
    const mark = markTranscript(s.ctx.claudeConfigDir, "session-a");
    expect(mark).toMatchObject({ path: newer, size: Buffer.byteLength(jsonl(user("résumé now"))) });
    appendFileSync(newer, jsonl(user("résumé"), user("now")));
    const opts = { timeoutMs: 20, pollMs: 1 };
    expect(awaitTaken(mark, "résumé now", opts)).toBe("not-seen");
    appendFileSync(newer, jsonl(user("résumé now")));
    expect(awaitTaken(mark, "résumé now", opts)).toBe("taken");
  } finally { s.cleanup(); }
});

test("[REQ-1055] no file is not-seen; an existing marked path that cannot be read is unreadable", () => {
  const s = sandbox();
  try {
    const opts = { timeoutMs: 20, pollMs: 1 };
    const dir = join(s.ctx.claudeConfigDir, "projects", "example"), file = join(dir, "session-a.jsonl");
    mkdirSync(dir, { recursive: true });
    expect(awaitTaken(markTranscript(s.ctx.claudeConfigDir, "session-a"), "hello", opts)).toBe("not-seen");
    writeFileSync(file, "");
    const mark = markTranscript(s.ctx.claudeConfigDir, "session-a");
    expect(mark.path).toBe(file);
    rmSync(file);
    mkdirSync(file);
    expect(awaitTaken(mark, "hello", opts)).toBe("unreadable");
  } finally { s.cleanup(); }
});

test("[REQ-1055] project files and broken links do not hide a linked project's transcript", () => {
  const s = sandbox();
  try {
    const projects = join(s.ctx.claudeConfigDir, "projects"), linked = join(s.root, "linked-project");
    mkdirSync(projects);
    mkdirSync(linked);
    writeFileSync(join(projects, "a-plain-file"), "not a project");
    symlinkSync(join(s.root, "missing"), join(projects, "b-broken-link"));
    expect(markTranscript(s.ctx.claudeConfigDir, "session-test").path).toBeNull();
    symlinkSync(linked, join(projects, "c-linked-project"));
    const file = join("c-linked-project", "session-test.jsonl");
    writeFileSync(join(projects, file), "");
    const mark = markTranscript(s.ctx.claudeConfigDir, "session-test");
    expect(mark.path).not.toBeNull();
    appendFileSync(join(projects, file), JSON.stringify(user("run the check")) + "\n");
    expect(awaitTaken(mark, "run the check", { timeoutMs: 100, pollMs: 10 })).toBe("taken");
  } finally { s.cleanup(); }
});
