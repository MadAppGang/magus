import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { callMcpCodeSearch, cleanupScenarios, createScenario, git, readEngineLogs, runSessionStart } from "./support";
import {
  addLaterWorktree, decodeSetup, fail, jsonFile, layers, readBlock, setup, setupArgs, success,
  type Scenario,
} from "./setup-command-support";

const codegraphMarker = ".codegraph/codegraph.db";
const graphifyMarker = "graphify-out/graph.json";
const mnemexMarker = ".mnemex/index.db";
afterEach(cleanupScenarios);

function configureCodegraph(s: Scenario) {
  success(setup(s, ["configure", "codegraph", "--layer", "local"]));
}

function addBranchSymbol(s: Scenario) {
  writeFileSync(join(s.wtDir, "src", "worktree-only.ts"), "export function setupCheckoutSymbol() { return 42; }\n");
  git(s.wtDir, ["add", "src/worktree-only.ts"]);
  git(s.wtDir, ["commit", "-m", "add worktree-only symbol"]);
}

function engineStub(s: Scenario, engine: string, script: string) {
  const bin = join(s.root, "setup-engine-stubs");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, engine), "#!/bin/sh\nset -eu\n" + script + "\n", { mode: 0o755 });
  return { PATH: [bin, s.env.PATH, "/usr/bin", "/bin"].join(delimiter) };
}

function expectPlan(actions: string[], firstCheckout: string) {
  expect(actions.length).toBeGreaterThan(0);
  expect(actions[0]).toContain(firstCheckout);
  for (const action of actions) expect(action).toMatch(/^cd .+ && \S/);
}

test("TEST-5 REQ-1/2/3/7/8: setup from a linked checkout builds main, searches its own branch, and serves a later checkout without an offer", async () => {
  const s = createScenario();
  addBranchSymbol(s);
  configureCodegraph(s);
  expect(readBlock(layers(s).mainLocal).engine).toBe("codegraph");
  expect(existsSync(layers(s).worktreeLocal)).toBe(false);

  const indexed = success(setup(s, ["index", "codegraph"]));

  expect(indexed.checkout).toBe("main");
  expect(indexed.root.projectDir).toBe(s.mainDir);
  expect(indexed.root.present).toBe(false);
  expect(indexed.root.built).toBe(true);
  expect(indexed.root.marker).toContain(codegraphMarker);
  expect(indexed.marker).toContain(codegraphMarker);
  expect(indexed.cost).toBeDefined();
  expect(indexed.worktreeIndex).toBe("copied");
  expect(indexed.refresh).toBeDefined();
  expect(indexed.changed).toBe(1);
  expect(statSync(join(s.mainDir, codegraphMarker)).isFile()).toBe(true);
  expect(statSync(join(s.wtDir, codegraphMarker)).isFile()).toBe(true);
  git(s.mainDir, ["diff", "--exit-code", "HEAD"]);

  const report = success(setup(s, ["status"])).report;
  expect(report.worktree).toEqual({ mainProjectDir: s.mainDir, mainConfigured: true });
  expect(report.engineReport.mainIndexed).toBe(true);
  expect(report.engineReport.indexComplete).toBe(true);
  expect(success(setup(s, ["verify"])).worktree).toEqual({ mainProjectDir: s.mainDir });

  const search = await callMcpCodeSearch(s, "setupCheckoutSymbol");
  expect(search.isError).toBe(false);
  expect(search.text).toContain("src/worktree-only.ts");

  const later = addLaterWorktree(s);
  const started = runSessionStart(later);
  expect(started.worktreeStart.systemMessage).toContain("Started from the main project's index");
  expect(started.offerSetup.stdout).toBe("");
  expect(statSync(join(later.wtDir, codegraphMarker)).isFile()).toBe(true);
  expect(existsSync(layers(later).worktreeLocal)).toBe(false);
}, 45_000);

test("TEST-6 REQ-7/8: codegraph dry run plans a root build first but does not create either marker", () => {
  const s = createScenario();
  configureCodegraph(s);
  const command = ["index", "codegraph", "--dry-run"];

  const out = setup(s, command);
  const data = success(out);
  expect(data.checkout).toBe("main");
  expect(data.root.projectDir).toBe(s.mainDir);
  expect(data.root.marker).toContain(codegraphMarker);
  expect(data.root.present).toBe(false);
  expect(data.worktreeIndex).toBe("copy");
  expectPlan(out.json.actions, s.mainDir);
  expect(existsSync(join(s.mainDir, codegraphMarker))).toBe(false);
  expect(existsSync(join(s.wtDir, codegraphMarker))).toBe(false);
});

test("TEST-6 REQ-4/7/8: indexing with an existing worktree index still builds the missing main index", () => {
  const s = createScenario();
  configureCodegraph(s);
  const local = success(setup(s, ["index", "codegraph", "--checkout", "worktree"]));
  expect(local.checkout).toBe("worktree");
  expect(local.root).toBeUndefined();
  expect(existsSync(join(s.mainDir, codegraphMarker))).toBe(false);
  const ownBefore = readFileSync(join(s.wtDir, codegraphMarker));

  const dry = success(setup(s, ["index", "codegraph", "--dry-run"]));
  expect(dry.worktreeIndex).toBe("own");
  const built = success(setup(s, ["index", "codegraph"]));
  expect(built.root.built).toBe(true);
  expect(built.worktreeIndex).toBe("own");
  expect(readFileSync(join(s.wtDir, codegraphMarker))).toEqual(ownBefore);

  const again = success(setup(s, ["index", "codegraph"]));
  expect(again.root.present).toBe(true);
  expect(again.root.built).not.toBe(true);
  expect(again.worktreeIndex).toBe("own");
}, 45_000);

test("TEST-2 REQ-4/7: index accepts either checkout flag in the ordinary checkout", () => {
  for (const checkout of ["main", "worktree"]) {
    const s = createScenario();

    const out = setup(s, ["index", "codegraph", "--checkout", checkout, "--dry-run"], { project: s.mainDir });
    const data = success(out);
    expect(data.checkout).toBeUndefined();
    expect(data.root).toBeUndefined();
    expect(out.json.actions.join("\n")).not.toContain(s.wtDir);
  }
});

for (const [exit, code] of [[7, "index_failed"], [0, "index_marker_missing"]] as const) {
  test(`TEST-7 REQ-7/9: root engine exit ${exit} reports ${code} without a fallback to this worktree`, () => {
    const s = createScenario();
    configureCodegraph(s);
    const wtAttempt = join(s.root, "worktree-build-attempted");
    const env = engineStub(s, "codegraph", [
      'if [ "$PWD" = "$TEST_WORKTREE" ]; then printf attempted > "$TEST_WT_ATTEMPT"; fi',
      `exit ${exit}`,
    ].join("\n"));

    const error = fail(setup(s, ["index", "codegraph"], {
      env: { ...env, TEST_WORKTREE: s.wtDir, TEST_WT_ATTEMPT: wtAttempt },
    }), 1, code);

    expect(error.message).toContain(s.mainDir);
    if (code === "index_failed") expect(error.remedy).toContain("--checkout worktree");
    expect(existsSync(wtAttempt)).toBe(false);
    expect(existsSync(join(s.mainDir, codegraphMarker))).toBe(false);
    expect(existsSync(join(s.wtDir, codegraphMarker))).toBe(false);
  });
}

test("TEST-8 REQ-7/9/13: catch-up failure keeps the root index and a second explicit setup retries the copy", () => {
  const s = createScenario();
  configureCodegraph(s);
  addBranchSymbol(s);

  const error = fail(setup(s, ["index", "codegraph"], { env: { FAKE_FAIL_WT_CATCHUP: "1" } }),
    1, "index_copy_failed");
  expect(error.remedy).toContain("--checkout worktree");
  expect(statSync(join(s.mainDir, codegraphMarker)).isFile()).toBe(true);
  expect(existsSync(join(s.wtDir, codegraphMarker))).toBe(false);

  const retry = success(setup(s, ["index", "codegraph"]));
  expect(retry.root.present).toBe(true);
  expect(retry.root.built).not.toBe(true);
  expect(retry.worktreeIndex).toBe("copied");
  expect(statSync(join(s.wtDir, codegraphMarker)).isFile()).toBe(true);
}, 45_000);

test("TEST-9 REQ-7/10: concurrent index requests build a cold main checkout only once", async () => {
  const s = createScenario();
  configureCodegraph(s);
  const later = addLaterWorktree(s);
  const original = Bun.which("codegraph", { PATH: s.env.PATH });
  if (!original) throw new Error("Worktree testdata did not provision codegraph");
  const builds = join(s.root, "root-builds");
  const env = engineStub(s, "codegraph", [
    'if [ "$PWD" = "$TEST_MAIN" ] && [ "${1:-}" = init ]; then printf "build\\n" >> "$TEST_BUILDS"; fi',
    'exec "$TEST_ORIGINAL_CODEGRAPH" "$@"',
  ].join("\n"));

  const args = ["index", "codegraph"];
  const requests = [s, later].map((checkout) => Bun.spawn([process.execPath, ...setupArgs(checkout, args)], {
    cwd: checkout.wtDir,
    env: {
      ...checkout.env, ...env, CLAUDE_PROJECT_DIR: checkout.wtDir, TEST_MAIN: s.mainDir,
      TEST_BUILDS: builds, TEST_ORIGINAL_CODEGRAPH: original,
    },
    stdout: "pipe", stderr: "pipe", stdin: "ignore",
  }));
  const timer = setTimeout(() => requests.forEach((child) => child.kill()), 20_000);
  try {
    const results = await Promise.all(requests.map(async (child) => {
      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
      ]);
      return success(decodeSetup(exitCode, stdout, stderr));
    }));
    expect(results.filter((data) => data.root.built === true)).toHaveLength(1);
    expect(readFileSync(builds, "utf8")).toBe("build\n");
    expect(results.map((data) => data.worktreeIndex)).toEqual(["copied", "copied"]);
    for (const project of [s.mainDir, s.wtDir, later.wtDir]) {
      expect(statSync(join(project, codegraphMarker)).isFile()).toBe(true);
    }
  } finally {
    clearTimeout(timer);
  }
}, 30_000);

for (const checkout of ["main", "worktree"] as const) {
  test(`TEST-10 REQ-1/2/3/7/8 D1: mnemex with checkout ${checkout} indexes only the invoking worktree`, () => {
    const s = createScenario({ descriptorMode: "untouched" });
    const mainIgnore = join(s.mainDir, ".gitignore");
    const before = readFileSync(mainIgnore, "utf8").replace(/^\.mnemex\/\n/m, "");
    writeFileSync(mainIgnore, before);
    git(s.mainDir, ["add", ".gitignore"]);
    git(s.mainDir, ["commit", "-m", "test without mnemex ignore rule"]);
    const wtIgnore = join(s.wtDir, ".gitignore");
    writeFileSync(wtIgnore, before);
    success(setup(s, ["configure", "mnemex", "--layer", "local"]));
    expect(readBlock(layers(s).mainLocal).engine).toBe("mnemex");
    expect(existsSync(layers(s).worktreeLocal)).toBe(false);
    const args = ["index", "mnemex", ...(checkout === "main" ? [] : ["--checkout", checkout])];

    const plan = setup(s, [...args, "--dry-run"]);
    const dry = success(plan);
    expect(plan.json.actions).toEqual([`cd ${s.wtDir} && mnemex index`]);
    expect(dry.checkout).toBe(checkout);
    expect(dry.worktreeIndex).toBe("engine");
    expect(dry).not.toHaveProperty("root");
    expect(readEngineLogs(s)).toEqual([]);
    expect(readFileSync(wtIgnore, "utf8")).toBe(before);
    expect(existsSync(join(s.wtDir, mnemexMarker))).toBe(false);

    const indexed = setup(s, args);
    const data = success(indexed);
    expect(indexed.json.summary).toBe(
      "Indexed this worktree with mnemex; mnemex indexes each later worktree itself on its first search.",
    );
    expect(data.checkout).toBe(checkout);
    expect(data.worktreeIndex).toBe("engine");
    expect(data).not.toHaveProperty("root");
    expect(readEngineLogs(s).filter((entry) => entry.action === "mnemex-index").map((entry) => entry.cwd))
      .toEqual([s.wtDir]);
    expect(readFileSync(join(s.wtDir, mnemexMarker), "utf8")).toBe(s.wtDir);
    expect(readFileSync(wtIgnore, "utf8")).toBe(before + ".mnemex/\n");
    expect(existsSync(join(s.mainDir, mnemexMarker))).toBe(false);
    git(s.mainDir, ["diff", "--exit-code", "HEAD"]);

    const later = addLaterWorktree(s);
    const started = runSessionStart(later);
    expect(started.worktreeStart.stdout).toBe("");
    expect(started.offerSetup.ran).toBe(true);
    expect(started.offerSetup.stdout).toBe("");
    expect(existsSync(join(later.wtDir, mnemexMarker))).toBe(false);
    expect(success(setup(s, ["status"])).report.engineReport).not.toHaveProperty("mainIndexed");
    mkdirSync(join(s.mainDir, ".mnemex"), { recursive: true });
    writeFileSync(join(s.mainDir, mnemexMarker), "unrelated main index");
    expect(success(setup(s, ["status"])).report.engineReport).not.toHaveProperty("mainIndexed");
  }, 20_000);
}

test("TEST-11 REQ-2/7/8/11: explicit graphify setup builds in the main checkout and this worktree", () => {
  const s = createScenario({ descriptorMode: "untouched" });
  success(setup(s, ["configure", "graphify", "--layer", "local"]));

  const dry = setup(s, ["index", "graphify", "--dry-run"]);
  expect(success(dry).worktreeIndex).toBe("build");
  expectPlan(dry.json.actions, s.mainDir);
  expect(dry.json.actions.at(-1)).toContain(s.wtDir);
  expect(existsSync(join(s.mainDir, graphifyMarker))).toBe(false);
  expect(existsSync(join(s.wtDir, graphifyMarker))).toBe(false);

  const built = success(setup(s, ["index", "graphify"]));
  expect(built.root.built).toBe(true);
  expect(built.worktreeIndex).toBe("built");
  expect(JSON.parse(readFileSync(join(s.mainDir, graphifyMarker), "utf8")).builtIn).toBe(s.mainDir);
  expect(JSON.parse(readFileSync(join(s.wtDir, graphifyMarker), "utf8")).builtIn).toBe(s.wtDir);
}, 45_000);

test("TEST-7 REQ-7/9: a graphify build with no worktree marker names that checkout and retains the root marker", () => {
  const s = createScenario({ descriptorMode: "untouched" });
  const env = {
    ...engineStub(s, "graphify", [
      'if [ "$PWD" = "$TEST_MAIN" ]; then',
      '  mkdir -p graphify-out',
      "  printf '{}' > graphify-out/graph.json",
      'fi',
    ].join("\n")),
    TEST_MAIN: s.mainDir,
  };
  success(setup(s, ["configure", "graphify", "--layer", "local"], { env }));

  const error = fail(setup(s, ["index", "graphify"], { env }), 1, "index_marker_missing");

  expect(error.message).toContain(s.wtDir);
  expect(statSync(join(s.mainDir, graphifyMarker)).isFile()).toBe(true);
  expect(existsSync(join(s.wtDir, graphifyMarker))).toBe(false);
});

test("TEST-12 REQ-5/7: status separates the absent root marker from a configured worktree", () => {
  const s = createScenario();
  const p = layers(s);
  jsonFile(p.mainProject, { enabledPlugins: { "code-search@magus": true } });
  configureCodegraph(s);

  const { report } = success(setup(s, ["status"]));
  expect(report.worktree).toEqual({ mainProjectDir: s.mainDir, mainConfigured: true });
  expect(report.defaultLayer).toBe("local");
  expect(report.engineReport.mainIndexed).toBe(false);
});
