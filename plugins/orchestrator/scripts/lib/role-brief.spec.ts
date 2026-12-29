import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { pluginRoot, script } from "./process-testdata";
import { ROLE_BRIEF_MAX, roleBrief } from "./role-brief";

const markers = (text: string) => "<!-- role-rules -->\n" + text + "\n<!-- /role-rules -->";
const expandRoot = (skill: string, root: string) => skill.replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, () => root);

for (const role of ["manager", "child"] as const) {
  test("[REQ-1058] " + role + " skill supplies bounded role rules and reading paths", () => {
    const paths = { skill: script("skills/" + role + "/SKILL.md"), levels: script("references/three-levels.md"), ticketText: script("example-tracker-text.md") };
    const skill = readFileSync(paths.skill, "utf8");
    const marked = /<!-- role-rules -->([\s\S]*?)<!-- \/role-rules -->/.exec(skill);
    expect(marked?.[1]?.trim().length ?? 0).toBeGreaterThan(0);
    const brief = roleBrief(role, skill, paths);
    expect(brief).toContain(marked![1]!.trim());
    for (const path of Object.values(paths)) expect(brief).toContain(path);
    expect(brief).not.toContain("<!-- role-rules -->");
    expect(brief.length).toBeLessThanOrEqual(6000);
  });

  test("[REQ-1604] " + role + " brief fits with a 90-character installed plugin root", () => {
    const cache = join(".claude", "plugins", "cache", "magus", "orchestrator", "0.16.0");
    const homePrefix = join(sep, "home") + sep;
    const root = join(homePrefix + "a".repeat(90 - homePrefix.length - sep.length - cache.length), cache);
    const skillPath = join("skills", role, "SKILL.md");
    const paths = {
      skill: join(root, skillPath),
      levels: join(root, "references", "three-levels.md"),
      ticketText: null,
    };
    const expanded = expandRoot(readFileSync(script(skillPath), "utf8"), root);
    const rules = /<!-- role-rules -->([\s\S]*?)<!-- \/role-rules -->/.exec(expanded)?.[1]?.trim() ?? "";
    expect(root).toHaveLength(90);
    expect(rules.length).toBeGreaterThan(0);
    const brief = roleBrief(role, expanded, paths);
    expect(brief).toContain(rules);
    expect(brief).toContain(paths.skill);
    expect(brief).toContain(paths.levels);
    expect(brief.length).toBeLessThanOrEqual(6000);
  });

  test("[REQ-1604] " + role + " role block is below 5900 characters with worktree paths", () => {
    const expanded = expandRoot(readFileSync(script(join("skills", role, "SKILL.md")), "utf8"), pluginRoot);
    const rules = /<!-- role-rules -->([\s\S]*?)<!-- \/role-rules -->/.exec(expanded)?.[1]?.trim() ?? "";
    expect(rules).toContain(pluginRoot);
    expect(rules.length).toBeLessThan(5900);
  });
}

test("[REQ-1058] sends the marked rules only and refuses missing, empty or oversized rules", () => {
  const paths = { skill: script("skills/child/SKILL.md"), levels: script("references/three-levels.md"), ticketText: null };
  const rules = "Send the question to the manager.";
  const text = roleBrief("child", "Unmarked preface.\n" + markers(rules) + "\nUnmarked footer.", paths);
  expect(text).toContain(rules);
  expect(text).not.toContain("Unmarked");
  expect(text).not.toContain("null");
  expect(ROLE_BRIEF_MAX).toBe(6000);
  for (const bad of [rules, "<!-- role-rules -->" + rules, markers(" "), markers("x".repeat(6001))])
    expect(() => roleBrief("child", bad, paths)).toThrow();
});
