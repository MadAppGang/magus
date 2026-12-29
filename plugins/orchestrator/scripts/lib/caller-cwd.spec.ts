import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { callerCwd, callerPath } from "./caller-cwd";
import { collect, pluginRoot, sandbox, script } from "./process-testdata";

test("[REQ-1057] uses only an existing absolute PWD directory and only from the plugin folder", () => {
  const s = sandbox();
  try {
    const root = join(s.root, "plugin"), caller = join(s.root, "caller");
    for (const dir of [root, caller]) mkdirSync(dir);
    const file = join(s.root, "file");
    writeFileSync(file, "not a folder");
    expect(callerCwd({ PWD: caller }, root, root)).toBe(caller);
    expect(callerCwd({ PWD: root }, caller, root)).toBe(caller);
    for (const PWD of [undefined, "caller", file, join(s.root, "missing")])
      expect(callerCwd({ PWD }, root, root)).toBe(root);
    expect(callerPath("../file", { PWD: caller }, root, root)).toBe(file);
    expect(callerPath(file, { PWD: caller }, root, root)).toBe(file);
  } finally { s.cleanup(); }
});

test("[REQ-1057] from another folder, Bun --cwd still resolves a relative argument against caller PWD", async () => {
  const s = sandbox();
  try {
    const code = [
      "import { callerCwd, callerPath } from " + JSON.stringify(script("scripts/lib/caller-cwd.ts")) + ";",
      "const root = " + JSON.stringify(pluginRoot) + ";",
      "console.log(JSON.stringify({cwd:process.cwd(),caller:callerCwd(process.env,process.cwd(),root),file:callerPath('./t.md',process.env,process.cwd(),root)}));",
    ].join("\n");
    const p = Bun.spawn([process.execPath, "--cwd", pluginRoot, "--env-file=/dev/null", "--config=/dev/null", "--eval", code], {
      cwd: s.root, env: { ...s.env, PWD: s.root }, stdin: "pipe", stdout: "pipe", stderr: "pipe",
    });
    const r = await collect(p, "");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ cwd: pluginRoot, caller: s.root, file: join(s.root, "t.md") });
  } finally { s.cleanup(); }
});

test("[REQ-1057] ticket-ref resolves --dir . against the caller's Git repository under Bun --cwd", async () => {
  const s = sandbox();
  try {
    const caller = join(s.root, "caller");
    mkdirSync(caller);
    const env = { ...s.env, PWD: caller };
    for (const args of [["init"], ["remote", "add", "origin", "https://github.com/example/caller.git"]]) {
      const git = Bun.spawnSync(["git", ...args], { cwd: caller, env });
      expect(git.exitCode).toBe(0);
    }

    const p = Bun.spawn([
      process.execPath, "--cwd", pluginRoot, "--env-file=/dev/null", "--config=/dev/null",
      script("scripts/ticket-ref.ts"), "#7", "--dir", ".", "--labels", "feature", "--words", "one two",
    ], { cwd: caller, env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    const r = await collect(p, "");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ repo: "example/caller", name: "gh-7-one-two" });
  } finally { s.cleanup(); }
}, 15_000);
