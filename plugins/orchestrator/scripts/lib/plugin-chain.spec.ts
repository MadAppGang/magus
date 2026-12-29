import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { carriesUnquoted, pluginChain, unquotedError } from "./plugin-chain";
import { sandbox } from "./process-testdata";

type Dependency = string | { name: string; version: string };
function manifest(root: string, name: string, dependencies: Dependency[] = []) {
  const dir = join(root, ".claude-plugin");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "plugin.json"), JSON.stringify({ name, dependencies }));
  return root;
}

test("[REQ-1053] source siblings resolve depth first, once each, regardless of version range", () => {
  const s = sandbox();
  try {
    const roots = join(s.root, "plugins");
    const root = manifest(join(roots, "example"), "example", [{ name: "dev", version: "^99.0.0" }, "terminal"]);
    const dev = manifest(join(roots, "dev"), "dev", ["terminal"]);
    const terminal = manifest(join(roots, "terminal"), "terminal");
    expect(pluginChain(root)).toEqual({ ok: true, dirs: [root, dev, terminal] });
  } finally { s.cleanup(); }
});

test("[REQ-1053] cache selects the highest version in range with a manifest", () => {
  const s = sandbox();
  try {
    const cache = join(s.ctx.claudeConfigDir, "plugins", "cache", "example");
    const at = (name: string, version: string) => join(cache, name, version);
    const root = manifest(at("example", "1.0.0"), "example", [{ name: "dev", version: "^9.0.0" }]);
    manifest(at("dev", "9.9.4"), "dev");
    const chosen = manifest(at("dev", "9.10.0"), "dev");
    manifest(at("dev", "10.0.0"), "dev");
    mkdirSync(at("dev", "9.11.0"), { recursive: true });
    expect(pluginChain(root)).toEqual({ ok: true, dirs: [root, chosen] });
  } finally { s.cleanup(); }
});

test("[REQ-1053] names a missing manifest and the missing required dependency", () => {
  const s = sandbox();
  try {
    const root = join(s.root, "example");
    expect(pluginChain(root)).toEqual({ ok: false, error: "no plugin manifest in " + root });
    manifest(root, "example", [{ name: "absent", version: "^2.0.0" }]);
    const result = pluginChain(root);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("the plugin absent ^2.0.0, which example needs, was not found in ") });
    expect(result.ok ? "" : result.error).toContain(dirname(root));
    manifest(join(s.root, "absent"), "absent");
    expect(pluginChain(root)).toEqual({ ok: true, dirs: [root, join(s.root, "absent")] });
  } finally { s.cleanup(); }
});

test("[REQ-1053] refuses paths that cannot be carried unquoted and identifies the bad character", () => {
  const s = sandbox();
  try {
    const safe = join(s.root, "plugin_1.2/@x+=:,-");
    expect(carriesUnquoted(safe)).toBe(true);
    for (const char of [" ", "'", "~", "$"]) {
      const path = manifest(join(s.root, "bad" + char + "path"), "example");
      const expected = 'the plugin folder "' + path + '" cannot go in the launch line: it contains "' + char + '"';
      expect(carriesUnquoted(path)).toBe(false);
      expect(unquotedError(path)).toBe(expected);
      expect(pluginChain(path)).toEqual({ ok: false, error: expected });
    }
    expect(carriesUnquoted("relative/plugin")).toBe(false);
    expect(unquotedError("relative/plugin")).toBe('the plugin folder "relative/plugin" cannot go in the launch line: it is not an absolute path');
  } finally { s.cleanup(); }
});
