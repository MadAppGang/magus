// excludeFromMain against a real git repository: the cases where it must write nothing and say why.
import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { excludeFromMain } from "./exclude";
import { makeNodeSetupIo } from "./io";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

interface Repo {
  root: string;
  env: Record<string, string>;
  exclude: string;
}

/** A fresh repository whose git reads no global or system config. */
function repo(): Repo {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "cs-exclude-")));
  roots.push(base);
  const home = join(base, "home");
  const root = join(base, "repo");
  mkdirSync(home);
  mkdirSync(root);
  const env = { PATH: "/usr/bin:/bin", HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const res = spawnSync("git", ["init", "-q", "-b", "main"], { cwd: root, env, encoding: "utf8" });
  if (res.status !== 0) throw new Error(`git init failed: ${res.stderr}`);
  writeFileSync(join(root, "local.json"), "{}\n");
  return { root, env, exclude: join(root, ".git", "info", "exclude") };
}

test("a path git cannot answer for is reported, not skipped silently", async () => {
  const r = repo();
  const before = readFileSync(r.exclude, "utf8");

  const result = await excludeFromMain(makeNodeSetupIo(r.env), r.root, ["../outside.json"]);

  expect(result.added).toEqual([]);
  expect(result.note).toContain("../outside.json");
  expect(readFileSync(r.exclude, "utf8")).toBe(before);
});

test("an exclude file that is a symlink is refused and left alone", async () => {
  const r = repo();
  const target = join(r.root, "..", "elsewhere");
  writeFileSync(target, "/kept\n");
  rmSync(r.exclude);
  symlinkSync(target, r.exclude);

  const result = await excludeFromMain(makeNodeSetupIo(r.env), r.root, ["local.json"]);

  expect(result.added).toEqual([]);
  expect(result.note).toContain(r.exclude);
  expect(readFileSync(target, "utf8")).toBe("/kept\n");
});

test("existing rules keep their exact bytes, a non-UTF-8 byte included", async () => {
  const r = repo();
  const prefix = Buffer.from([0x23, 0x20, 0xe9, 0x0a, 0x2f, 0x6b, 0x65, 0x70, 0x74, 0x0a]);
  writeFileSync(r.exclude, prefix);

  const result = await excludeFromMain(makeNodeSetupIo(r.env), r.root, ["local.json"]);

  expect(result.added).toEqual(["/local.json"]);
  const after = readFileSync(r.exclude);
  expect(after.subarray(0, prefix.length).equals(prefix)).toBe(true);
  expect(after.subarray(prefix.length).toString("utf8")).toBe("/local.json\n");
});

test("a last line without a newline gets one before the appended line", async () => {
  const r = repo();
  writeFileSync(r.exclude, "/kept");

  const result = await excludeFromMain(makeNodeSetupIo(r.env), r.root, ["local.json"]);

  expect(result.added).toEqual(["/local.json"]);
  expect(readFileSync(r.exclude, "utf8")).toBe("/kept\n/local.json\n");
});

test("a line already present, CRLF-terminated, is not written again", async () => {
  const r = repo();
  writeFileSync(r.exclude, "/other\r\n/local.json\r\n");
  rmSync(join(r.root, "local.json"));
  writeFileSync(join(r.root, "local.json"), "{}\n");
  const before = readFileSync(r.exclude);

  const result = await excludeFromMain(makeNodeSetupIo(r.env), r.root, ["local.json"]);

  expect(result.added).toEqual([]);
  expect(readFileSync(r.exclude).equals(before)).toBe(true);
});

test("a path holding a newline gets no line, and a note", async () => {
  const r = repo();
  const dir = join(r.root, "app\nx");
  mkdirSync(dir);
  writeFileSync(join(dir, "local.json"), "{}\n");
  const before = readFileSync(r.exclude);

  const result = await excludeFromMain(makeNodeSetupIo(r.env), r.root, ["app\nx/local.json"]);

  expect(result.added).toEqual([]);
  expect(result.note).toContain(JSON.stringify("app\nx/local.json"));
  expect(readFileSync(r.exclude).equals(before)).toBe(true);
});

test("an ignorable path gets its line, and git then ignores it", async () => {
  const r = repo();

  const result = await excludeFromMain(makeNodeSetupIo(r.env), r.root, ["local.json"]);

  expect(result.added).toEqual(["/local.json"]);
  expect(result.note).toBeUndefined();
  const asked = spawnSync("git", ["check-ignore", "-q", "--", "local.json"], { cwd: r.root, env: r.env });
  expect(asked.status).toBe(0);
});
