// Setup run from a linked worktree leaves the main checkout's git status clean.
import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { cleanupScenarios, createScenario, git } from "./support";
import { addLaterWorktree, setup, success, type Scenario } from "./setup-command-support";

afterEach(cleanupScenarios);

const SETTINGS_LINE = "/.claude/settings.local.json";
const CODEGRAPH_LINE = "/.codegraph/";

/** git with no global or system config, so the host's own excludes cannot hide an untracked path. */
function isolatedGit(s: Scenario, cwd: string, args: string[]): string {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      PATH: "/usr/bin:/bin",
      HOME: s.home,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${res.stderr}`);
  return res.stdout;
}

function untracked(s: Scenario, cwd: string): string {
  return isolatedGit(s, cwd, ["status", "--porcelain", "--untracked-files=all"]);
}

function excludeFile(s: Scenario): string {
  const out = isolatedGit(s, s.mainDir, ["rev-parse", "--git-common-dir"]).trim();
  return join(isAbsolute(out) ? out : resolve(s.mainDir, out), "info", "exclude");
}

function readExclude(s: Scenario): string {
  const path = excludeFile(s);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function countLine(text: string, line: string): number {
  return text.split("\n").filter((l) => l === line).length;
}

function unignoredScenario(): Scenario {
  return createScenario({ ignoreEngineDirs: false });
}

test("configure from a linked worktree leaves the main checkout clean and records the exclude line once", () => {
  const s = unignoredScenario();
  const data = success(setup(s, ["configure", "codegraph", "--layer", "local"]));

  expect(untracked(s, s.mainDir)).toBe("");
  expect(data.excluded).toContain(SETTINGS_LINE);
  expect(countLine(readExclude(s), SETTINGS_LINE)).toBe(1);
}, 30_000);

test("configure and index from a linked worktree leave main, the worktree and a later worktree clean", () => {
  const s = unignoredScenario();
  success(setup(s, ["configure", "codegraph", "--layer", "local"]));
  const indexed = success(setup(s, ["index", "codegraph"]));

  expect(existsSync(join(s.mainDir, ".codegraph", ".gitignore"))).toBe(true);
  expect(untracked(s, s.mainDir)).toBe("");
  expect(untracked(s, s.wtDir)).toBe("");
  expect(indexed.excluded).toContain(CODEGRAPH_LINE);

  const later = addLaterWorktree(s);
  expect(untracked(s, later.wtDir)).toBe("");
}, 45_000);

test("rerunning configure and index adds no duplicate exclude lines", () => {
  const s = unignoredScenario();
  for (let i = 0; i < 2; i++) {
    success(setup(s, ["configure", "codegraph", "--layer", "local", ...(i > 0 ? ["--replace"] : [])]));
    success(setup(s, ["index", "codegraph"]));
  }

  const exclude = readExclude(s);
  expect(countLine(exclude, SETTINGS_LINE)).toBe(1);
  expect(countLine(exclude, CODEGRAPH_LINE)).toBe(1);
  expect(untracked(s, s.mainDir)).toBe("");
}, 60_000);

test("a settings.local.json symlink in main gets no exclude line, and the run says so", () => {
  const s = unignoredScenario();
  mkdirSync(join(s.mainDir, ".claude"), { recursive: true });
  writeFileSync(join(s.mainDir, "custom-local.json"), "{}");
  symlinkSync(join(s.mainDir, "custom-local.json"), join(s.mainDir, ".claude", "settings.local.json"));
  const before = readExclude(s);

  const out = setup(s, ["configure", "codegraph", "--layer", "local"]);
  const data = success(out);

  expect(data.excluded ?? []).toEqual([]);
  expect(readExclude(s)).toBe(before);
  expect((out.json.details ?? []).join("\n")).toContain("is a symlink; not added to git's exclude file");
}, 30_000);

test("a repository that already ignores the paths gets no exclude line", () => {
  const s = createScenario();
  const before = readExclude(s);

  const configured = success(setup(s, ["configure", "codegraph", "--layer", "local"]));
  const indexed = success(setup(s, ["index", "codegraph"]));

  expect(configured.excluded ?? []).toEqual([]);
  expect(indexed.excluded ?? []).toEqual([]);
  expect(readExclude(s)).toBe(before);
  expect(untracked(s, s.mainDir)).toBe("");
}, 45_000);

test("--checkout worktree writes nothing to main and leaves the exclude file alone", () => {
  const s = unignoredScenario();
  const before = readExclude(s);

  success(setup(s, ["configure", "codegraph", "--layer", "local", "--checkout", "worktree"]));
  success(setup(s, ["index", "codegraph", "--checkout", "worktree"]));

  expect(readExclude(s)).toBe(before);
  expect(existsSync(join(s.mainDir, ".claude", "settings.local.json"))).toBe(false);
  expect(existsSync(join(s.mainDir, ".codegraph"))).toBe(false);
}, 45_000);

test("--dry-run configure and index leave the exclude file alone", () => {
  const s = unignoredScenario();
  const before = readExclude(s);

  success(setup(s, ["configure", "codegraph", "--layer", "local", "--dry-run"]));
  success(setup(s, ["index", "codegraph", "--dry-run"]));

  expect(readExclude(s)).toBe(before);
  expect(untracked(s, s.mainDir)).toBe("");
}, 45_000);

test("an unreadable exclude file is left as it was, and the run says why", () => {
  if (process.getuid?.() === 0) return; // root reads a mode-000 file, so the case cannot arise
  const s = unignoredScenario();
  const path = excludeFile(s);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "# kept\n/custom-rule\n");
  chmodSync(path, 0o000);
  let out: ReturnType<typeof setup>;
  try {
    out = setup(s, ["configure", "codegraph", "--layer", "local"]);
  } finally {
    chmodSync(path, 0o644);
  }

  expect(readFileSync(path, "utf8")).toBe("# kept\n/custom-rule\n");
  const data = success(out);
  expect(data.excluded ?? []).toEqual([]);
  expect((out.json.details ?? []).join("\n")).toContain(path);
}, 30_000);

test("a project directory with glob characters gets an escaped, working exclude line", () => {
  const s = unignoredScenario();
  mkdirSync(join(s.mainDir, "[app]", "src"), { recursive: true });
  writeFileSync(join(s.mainDir, "[app]", "src", "a.ts"), "export const a = 1;\n");
  git(s.mainDir, ["add", "."]);
  git(s.mainDir, ["commit", "-m", "app"]);
  git(s.wtDir, ["merge", "--ff-only", "main"]);
  const project = join(s.wtDir, "[app]");

  const data = success(setup(s, ["configure", "codegraph", "--layer", "local"], { project }));

  const escaped = "/\\[app\\]/.claude/settings.local.json";
  expect(data.excluded).toEqual([escaped]);
  expect(countLine(readExclude(s), escaped)).toBe(1);
  expect(isolatedGit(s, s.mainDir, ["check-ignore", "--", "[app]/.claude/settings.local.json"]).trim()).toBe(
    "[app]/.claude/settings.local.json",
  );
  expect(untracked(s, s.mainDir)).toBe("");
}, 30_000);

test("a repository rule that keeps the file visible is reported, not claimed as excluded", () => {
  const s = unignoredScenario();
  writeFileSync(join(s.mainDir, ".gitignore"), "node_modules/\n!.claude/settings.local.json\n");
  git(s.mainDir, ["commit", "-am", "keep local settings visible"]);

  const out = setup(s, ["configure", "codegraph", "--layer", "local"]);
  const data = success(out);

  expect(data.excluded ?? []).not.toContain(SETTINGS_LINE);
  const details = (out.json.details ?? []).join("\n");
  expect(details).not.toContain("Kept out of git status");
  expect(details).toContain(".claude/settings.local.json still shows in git status");
}, 30_000);
