import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanupScenarios, createScenario, git, runSessionStart } from "./support";
import { addLaterWorktree, fail, jsonFile, layers, readBlock, setup, success } from "./setup-command-support";

const enabled = { enabledPlugins: { "code-search@magus": true } };
afterEach(cleanupScenarios);

for (const args of [["configure", "none"], ["dismiss"]]) {
  const command = args[0];
  const setupState = command === "dismiss" ? "dismissed" : "active";

  test(`TEST-1 REQ-1/3/5: ${command} defaults to main local and is visible to a later worktree`, () => {
    const s = createScenario();
    const p = layers(s);
    jsonFile(p.mainProject, enabled);
    git(s.mainDir, ["add", "-f", ".claude/settings.json"]);
    git(s.mainDir, ["commit", "-m", "track project settings"]);
    const before = readFileSync(p.mainProject);
    const headBefore = readFileSync(join(s.mainDir, ".git", "HEAD"), "utf8");
    expect(success(setup(s, ["status"])).report.defaultLayer).toBe("local");

    const result = success(setup(s, args));
    expect(result.checkout).toBe("main");
    expect(result.layer).toBe("local");
    expect(result.path).toBe(p.mainLocal);
    expect(readBlock(p.mainLocal).setup).toBe(setupState);
    expect(readFileSync(p.mainProject)).toEqual(before);
    expect(readFileSync(join(s.mainDir, ".git", "HEAD"), "utf8")).toBe(headBefore);
    expect(existsSync(p.worktreeLocal)).toBe(false);

    const later = addLaterWorktree(s);
    expect(runSessionStart(later).offerSetup.stdout).toBe("");
    const report = success(setup(later, ["status"])).report;
    expect((report.state ?? report).headline).toBe(command === "dismiss" ? "dismissed" : "none");
  });

  test(`TEST-2 REQ-1/4: ${command} --checkout worktree redirects local writes only there`, () => {
    const s = createScenario();
    const p = layers(s);

    const result = success(setup(s, [...args, "--checkout", "worktree", "--layer", "local"]));
    expect(result.checkout).toBe("worktree");
    expect(result.path).toBe(p.worktreeLocal);
    expect(readBlock(p.worktreeLocal).setup).toBe(setupState);
    expect(existsSync(p.mainLocal)).toBe(false);
  });

  test(`TEST-2 REQ-1/4: ${command} selects the linked project layer only without explicit main checkout`, () => {
    const s = createScenario();
    const p = layers(s);
    jsonFile(p.mainProject, enabled);
    const before = readFileSync(p.mainProject);

    fail(setup(s, [...args, "--layer", "project", "--checkout", "main"]), 2, "usage_error");
    expect(existsSync(p.mainLocal)).toBe(false);
    const result = success(setup(s, [...args, "--layer", "project"]));
    expect(result.checkout).toBe("worktree");
    expect(result.path).toBe(p.worktreeProject);
    expect(readBlock(p.worktreeProject).setup).toBe(setupState);
    expect(readFileSync(p.mainProject)).toEqual(before);
  });

  test(`TEST-2 REQ-4: ${command} accepts either checkout flag at the main checkout`, () => {
    for (const checkout of ["main", "worktree"]) {
      const s = createScenario();
      const p = layers(s);

      const result = success(setup(s, [...args, "--checkout", checkout, "--layer", "local"], { project: s.mainDir }));
      expect(result.checkout).toBeUndefined();
      expect(result.path).toBe(p.mainLocal);
      expect(readBlock(p.mainLocal).setup).toBe(setupState);
      expect(existsSync(p.worktreeLocal)).toBe(false);
    }
  });

  test(`TEST-3 REQ-1/6: ${command} refuses malformed inherited settings without a write`, () => {
    for (const invalid of ["mainProject", "mainLocal"] as const) {
      const s = createScenario();
      const p = layers(s);
      const malformed = '{"not valid"';
      jsonFile(p[invalid], {});
      writeFileSync(p[invalid], malformed);

      const failure = fail(setup(s, [...args, "--layer", "local"]), 1, "settings_invalid");
      expect(failure.message).toContain(p[invalid]);
      expect(readFileSync(p[invalid], "utf8")).toBe(malformed);
      if (invalid !== "mainLocal") expect(existsSync(p.mainLocal)).toBe(false);
      expect(existsSync(p.worktreeLocal)).toBe(false);
    }
  });
}

test("TEST-2 REQ-4: configure omits checkout on the user layer", () => {
  const s = createScenario();
  const p = layers(s);

  const result = success(setup(s, ["configure", "none", "--layer", "user"]));
  expect(result.checkout).toBeUndefined();
  expect(result.layer).toBe("user");
  expect(result.path).toBe(join(s.env.HOME!, ".claude", "settings.json"));
  expect(readBlock(result.path).setup).toBe("active");
  expect(existsSync(p.mainLocal)).toBe(false);
  expect(existsSync(p.worktreeLocal)).toBe(false);
});

test("TEST-2 REQ-4: checkout flags reject unknown values on all supported commands", () => {
  const s = createScenario();
  for (const args of [["configure", "none"], ["dismiss"], ["index", "codegraph"]]) {
    fail(setup(s, [...args, "--checkout", "sibling"]), 2, "usage_error");
  }
});

test("TEST-3 REQ-1/6: a stale worktree local override is reported without migration", () => {
  const s = createScenario();
  const p = layers(s);
  jsonFile(p.worktreeLocal, { "code-search": { engine: "codegraph", setup: "active" }, keep: true });
  const before = readFileSync(p.worktreeLocal);

  const failure = fail(setup(s, ["configure", "none", "--layer", "local"]), 1, "layer_shadowed");

  expect([failure.path, failure.message].join(" ")).toContain(p.worktreeLocal);
  expect(failure.remedy).toContain("--checkout worktree");
  expect(failure.remedy).toContain("code-search");
  expect(existsSync(p.mainLocal)).toBe(false);
  expect(readFileSync(p.worktreeLocal)).toEqual(before);
});

test("TEST-4 REQ-1/5: a linked profiled project defaults to root local and leaves both profiles untouched", () => {
  const s = createScenario();
  const p = layers(s);
  const tracked = [p.mainProject, p.worktreeProject];
  for (const checkout of [s.mainDir, s.wtDir]) {
    const profile = join(checkout, ".claude", "profiles.json");
    jsonFile(profile, {
      version: 2, default: "default",
      profiles: { default: { name: "Default", plugins: { "code-search@magus": true }, settings: { model: "opus" } } },
    });
    jsonFile(join(checkout, ".claude", "profiles", "active.json"), { profile: "default" });
    tracked.push(profile);
  }
  for (const path of [p.mainProject, p.worktreeProject]) jsonFile(path, enabled);
  const before = tracked.map((path) => readFileSync(path));

  const report = success(setup(s, ["status"])).report;
  const result = success(setup(s, ["configure", "codegraph"]));

  expect(report.defaultLayer).toBe("local");
  expect(result.layer).toBe(report.defaultLayer);
  expect(result.checkout).toBe("main");
  expect(readBlock(p.mainLocal).engine).toBe("codegraph");
  expect(existsSync(p.worktreeLocal)).toBe(false);
  expect(tracked.map((path) => readFileSync(path))).toEqual(before);
});

test("TEST-12 REQ-5/6: status names all five linked layers in merge order", () => {
  const s = createScenario();
  const p = layers(s);
  const user = join(s.env.HOME!, ".claude", "settings.json");
  for (const path of [user, ...Object.values(p)]) jsonFile(path, {});

  const { report } = success(setup(s, ["status"]));
  expect(report.worktree).toEqual({ mainProjectDir: s.mainDir, mainConfigured: false });
  expect(report.layers.map(({ name, path, status }: { name: string; path: string; status: string }) => {
    expect(typeof status).toBe("string");
    return [name, path];
  })).toEqual([
    ["user", user], ["main project", p.mainProject], ["project", p.worktreeProject],
    ["main local", p.mainLocal], ["local", p.worktreeLocal],
  ]);
});
