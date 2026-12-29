import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { decide } from "./lib/guard-core";
import { pluginRoot, runBun, sandbox } from "./lib/process-testdata";

const prefix = 'bun --cwd "${CLAUDE_PLUGIN_ROOT}" --env-file=/dev/null --config=/dev/null ';
const entry = (file: string) => '"${CLAUDE_PLUGIN_ROOT}/' + file + '"';
const example = (file: string) => prefix + entry(file);
const invocation = /\bbun\s+(?:(?!--?[\w-]*\.ts\b|\bbun\s)[^\r\n])*?(?:"\$\{CLAUDE_PLUGIN_ROOT\}\/(?:scripts|hooks)\/[^"\s]+\.ts"|(?:\.\/)?(?:scripts|hooks)\/[\w.-]+\.ts)/g;

function markdown(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const path = join(dir, e.name);
    return e.isDirectory() ? markdown(path) : e.name.endsWith(".md") ? [path] : [];
  });
}

test("[REQ-1060] shipped command examples and hooks use safe Bun cwd, except the shared dependency check", () => {
  const problems: string[] = [];
  const docs = [join(pluginRoot, "README.md"), ...markdown(join(pluginRoot, "commands")), ...markdown(join(pluginRoot, "skills"))];
  const calls = (text: string) => [...text.matchAll(invocation)].map(m => m[0]);
  for (const path of docs) {
    for (const cmd of calls(readFileSync(path, "utf8"))) {
      if (!cmd.startsWith(prefix)) problems.push(relative(pluginRoot, path) + ": " + cmd);
    }
  }
  const config = JSON.parse(readFileSync(join(pluginRoot, "hooks", "hooks.json"), "utf8"));
  const hookCommands = Object.values(config.hooks as Record<string, { hooks: { command?: string }[] }[]>)
    .flatMap(groups => groups.flatMap(g => g.hooks.map(h => h.command ?? "")));
  expect(hookCommands.some(cmd => cmd.includes("hooks/session-record.ts"))).toBe(true);
  expect(hookCommands.some(cmd => cmd.includes("hooks/deps-check.ts"))).toBe(true);
  for (const cmd of hookCommands) {
    if (!/\bbun\b/.test(cmd)) continue;
    const matches = calls(cmd);
    expect(matches.length).toBeGreaterThan(0);
    for (const call of matches) {
      if (call.endsWith(entry("hooks/deps-check.ts"))) {
        expect(call).not.toContain("--cwd");
      } else if (!call.startsWith(prefix)) problems.push("hooks.json: " + call);
    }
  }
  expect(docs.flatMap(path => calls(readFileSync(path, "utf8"))).length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});

test("[REQ-1060] the printed child-pane command uses the same form as an allowed manager call", () => {
  const allowed = example("scripts/child-pane.ts") + " list";
  const decideBash = (command: string) => decide({ role: "manager", own: null, toolName: "Bash", toolInput: { command } });
  expect(decideBash(allowed)).toEqual({ kind: "allow" });
  const d = decideBash("X=1 " + allowed);
  expect(d.kind).toBe("deny");
  if (d.kind === "deny") expect(d.reason).toContain(example("scripts/child-pane.ts"));
});

test("[REQ-1060] an invalid call prints a usage line without a Bun invocation", async () => {
  const s = sandbox();
  try {
    for (const file of ["scripts/ticket-window.ts", "scripts/child-pane.ts"]) {
      const r = await runBun(s, file, ["--no-such-option"]);
      expect(r.code).not.toBe(0);
      const output = r.stdout + r.stderr;
      expect(output).toMatch(/^usage:/m);
      expect(output).not.toMatch(/\bbun[ \t]+/);
    }
  } finally { s.cleanup(); }
});
