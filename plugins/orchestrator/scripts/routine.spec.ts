import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DeployLines, GrantId, Grants } from "./lib/grants-core";
import { collect, gitCheckout, pluginRoot, sandbox, script, type ProcessResult } from "./lib/process-testdata";
import { productHash } from "./lib/record-store";

const branch = "work/feature";
const ghHost = "github.com";
const ghRepository = "example/product";
const ghRepo = `${ghHost}/${ghRepository}`;
const remoteUrl = `https://${ghRepo}.git`;
const prUrl = `https://${ghRepo}/pull/17`;
const deploy: DeployLines = {
  command: "dev-deploy --env=dev", target: "dev", check: "dev-check", files: ["ops"],
};
const securityBody = [
  "## S1: Restrict export", "Where: Export API", "Choice: Read own data",
  "Risk: Account data is exported", "Alternative: Require another role",
].join("\n");
const digest = createHash("sha256").update(securityBody).digest("hex").slice(0, 12);
const security = (entry: string) => "# Security decisions: " + branch + "\n\n" + entry + "\n";
const approved = security(securityBody + "\nStatus: approved " + digest);
const passed = { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS" };
const failed = { ...passed, name: "failed-check", conclusion: "FAILURE" };
const queued = { ...passed, name: "queued-check", status: "QUEUED", conclusion: "" };

function shQuote(text: string) {
  return "'" + text.replaceAll("'", "'\\''") + "'";
}

function withRepoSetup() {
  const s = sandbox();
  try {
    const main = gitCheckout(s);
    const work = join(s.root, "linked");
    const remote = join(s.root, "origin.git");
    const workbookPath = join(main, ".claude", "orchestrator", "workbook.md");
    const securityPath = join(main, ".git", "magus", "security", branch + ".md");
    const marker = join(s.root, "deployed.json");
    const checked = join(s.root, "checked.json");
    const grantsPath = join(s.ctx.stateDir, "grants", productHash(main) + ".json");
    const ghLog = join(s.root, "gh-calls.jsonl");
    const ghData = join(s.root, "gh-answer.json");
    const env = {
      ...s.env, GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0", GH_REPO: "example/product",
      CLAUDE_CODE_SESSION_ID: "routine-tester", QA_TOKEN: "same-for-check-and-deploy",
      QA_GH_LOG: ghLog, QA_GH_DATA: ghData, QA_MARKER: marker, QA_CHECKED: checked,
      QA_SECURITY: securityPath, QA_WORKBOOK: workbookPath, QA_MAIN: main, QA_LOCAL_ORIGIN: remote,
      QA_GRANTS_SCRIPT: script("scripts/grants.ts"),
      QA_CHECK_OUTPUT: "dev\n", QA_CHECK_EXIT: "0", QA_DEPLOY_EXIT: "0", QA_CHECK_DELAY: "0",
    };
    function rawGit(cwd: string, ...args: string[]) {
      return Bun.spawnSync(["git", ...args], { cwd, env: { ...env, PWD: cwd } });
    }
    function git(cwd: string, ...args: string[]) {
      const r = rawGit(cwd, ...args);
      if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
      return r.stdout.toString().trim();
    }
    git(s.root, "init", "--bare", "--initial-branch=main", remote);
    git(main, "remote", "set-url", "origin", remote);
    mkdirSync(join(main, "ops"));
    writeFileSync(join(main, "ops", "config"), "known deploy inputs\n");
    git(main, "add", "ops/config");
    git(main, "commit", "-m", "Set dev deploy inputs");
    git(main, "push", "origin", "main");
    git(main, "worktree", "add", "-b", branch, work);
    git(work, "commit", "--allow-empty", "-m", "Worktree change");
    const head = git(work, "rev-parse", "HEAD");
    const mainHead = git(main, "rev-parse", "HEAD");

    function put(path: string, contents: string) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path + ".test-next", contents);
      renameSync(path + ".test-next", path);
    }
    function workbook(overrides: Partial<{ production: string | null; release: string | null; proof: DeployLines }> = {}, path = workbookPath) {
      const { production = "no", release = "none", proof = deploy } = overrides;
      put(path, ["## Merge rule",
        production === null ? "" : "- Merging deploys production: " + production,
        release === null ? "" : "- Release branch: " + release,
        "- Dev deploy command: `" + proof.command + "`",
        "- Dev deploy target: `" + proof.target + "`",
        "- Dev deploy check: `" + proof.check + "`",
        "- Dev deploy files: `" + proof.files.join(", ") + "`",
      ].join("\n") + "\n");
    }
    function grantProof(proof: DeployLines, ...ids: GrantId[]) {
      const offered = ids.map(id => ({ id, deploy: id === "deploy-dev" ? proof : null, at: Date.now() }));
      const state: Grants = { schema: 1, repo: main, offered,
        grants: offered.map(o => ({ ...o, session: "routine-tester", toolUseId: "toolu_routine" })),
      };
      put(grantsPath, JSON.stringify(state));
    }
    const grant = (...ids: GrantId[]) => grantProof(deploy, ...ids);
    function shim(name: string, code: string) {
      const path = join(s.bin, name);
      if (existsSync(path)) rmSync(path);
      const source = path + ".ts";
      writeFileSync(source, code);
      writeFileSync(path, "#!/bin/sh\nexec " + shQuote(process.execPath) + " --no-env-file --config=/dev/null " + shQuote(source) + ' "$@"\n', { mode: 0o755 });
    }
    const pr = {
      number: 17, url: prUrl, state: "OPEN", headRefName: branch, headRefOid: head,
      baseRefName: "main", isDraft: false, isCrossRepository: false, mergeStateStatus: "CLEAN", reviewDecision: "APPROVED",
      latestReviews: [] as { author: { login: string }; state: string }[],
      statusCheckRollup: [passed] as (typeof passed | { context: string; state: string })[],
    };
    function ghCalls(): string[][] {
      return existsSync(ghLog) ? readFileSync(ghLog, "utf8").trim().split("\n")
        .filter(Boolean).map(line => JSON.parse(line) as string[]) : [];
    }
    function gh(overrides: { pr?: Partial<typeof pr>; omit?: keyof typeof pr; viewExit?: number; viewText?: string; mergeExit?: number;
      state?: string; stateText?: string; stateExit?: number; changeSecurity?: string; changeWorkbook?: string; revoke?: boolean } = {}) {
      const response: Partial<typeof pr> = { ...pr, ...overrides.pr };
      if (overrides.omit) delete response[overrides.omit];
      put(ghData, JSON.stringify({ ...overrides, pr: response }));
    }
    const revokePower = `
      async function revoke(power) {
        const p = Bun.spawn([process.execPath, "--no-env-file", "--config=/dev/null",
          env.QA_GRANTS_SCRIPT, "revoke", power, "--dir", env.QA_MAIN],
          { stdin: "ignore", stdout: "ignore", stderr: "inherit" });
        if (await p.exited !== 0) throw new Error("testdata could not revoke " + power);
      }
    `;
    shim("gh", `
      import { appendFileSync, readFileSync, writeFileSync, renameSync } from "node:fs";
      const argv = process.argv.slice(2), env = process.env;
      ${revokePower}
      if (env.QA_GH_CONTEXT) appendFileSync(env.QA_GH_CONTEXT, JSON.stringify({ cwd: process.cwd(),
        ghRepo: env.GH_REPO, gitDir: env.GIT_DIR, gitWorkTree: env.GIT_WORK_TREE }) + "\\n");
      appendFileSync(env.QA_GH_LOG, JSON.stringify(argv) + "\\n");
      const request = JSON.stringify(argv);
      if (!${JSON.stringify([prView, prMerge(head), prState].map(args => JSON.stringify(args)))}.includes(request)) {
        console.error("unexpected gh request " + request);
        process.exit(90);
      }
      const data = JSON.parse(readFileSync(env.QA_GH_DATA, "utf8"));
      if (request === ${JSON.stringify(JSON.stringify(prMerge(head)))}) {
        if (data.mergeExit) console.error("testdata: merge rejected by branch rules");
        process.exit(data.mergeExit ?? 0);
      }
      if (request === ${JSON.stringify(JSON.stringify(prState))}) {
        if (data.stateExit) { console.error("testdata: could not read merged state"); process.exit(data.stateExit); }
        console.log(data.stateText ?? JSON.stringify({ state: data.state ?? "MERGED" }));
        process.exit(0);
      }
      if (request === ${JSON.stringify(JSON.stringify(prView))}) {
        if (data.changeSecurity) {
          writeFileSync(env.QA_SECURITY + ".next", data.changeSecurity);
          renameSync(env.QA_SECURITY + ".next", env.QA_SECURITY);
        }
        if (data.changeWorkbook) {
          writeFileSync(env.QA_WORKBOOK + ".next", data.changeWorkbook);
          renameSync(env.QA_WORKBOOK + ".next", env.QA_WORKBOOK);
        }
        if (data.revoke) await revoke("merge-own");
        if (data.viewExit) { console.error("testdata: could not read PR"); process.exit(data.viewExit); }
        console.log(data.viewText ?? JSON.stringify(data.pr));
      }
    `);
    const effect = `
      import { renameSync, unlinkSync, writeFileSync } from "node:fs";
      const env = process.env;
      const record = { cwd: process.cwd(), token: env.QA_TOKEN, args: process.argv.slice(2) };
    `;
    shim("dev-check", effect + revokePower + `
      writeFileSync(env.QA_CHECKED, JSON.stringify(record));
      if (env.QA_REVOKE) await revoke("deploy-dev");
      if (env.QA_NEW_FILE) writeFileSync(env.QA_NEW_FILE, "created by the check\\n");
      if (env.QA_REMOVE_FILE) unlinkSync(env.QA_REMOVE_FILE);
      if (env.QA_CHANGE_WORKBOOK) {
        writeFileSync(env.QA_WORKBOOK + ".next", env.QA_CHANGE_WORKBOOK);
        renameSync(env.QA_WORKBOOK + ".next", env.QA_WORKBOOK);
      }
      await Bun.sleep(Number(env.QA_CHECK_DELAY));
      console.log(env.QA_CHECK_OUTPUT);
      process.exit(Number(env.QA_CHECK_EXIT));
    `);
    function deployProgram(name: string) {
      shim(name, effect + `
        writeFileSync(env.QA_MARKER, JSON.stringify(record));
        process.exit(Number(env.QA_DEPLOY_EXIT));
      `);
    }
    deployProgram("dev-deploy");

    const gitPath = join(s.bin, "git");
    const realGit = realpathSync(gitPath);
    const forward = 'exec bash -c \'exec -a git "$@"\' git-forward ' + shQuote(realGit) + ' "$@"';
    function gitRelay(extra: string[] = []) {
      rmSync(gitPath);
      writeFileSync(gitPath, [
        "#!/bin/sh",
        ...extra,
        // The hosted origin is visible to the program; all Git transport stays local.
        'if [ "$*" = "ls-remote --symref origin HEAD" ]; then',
        '  set -- ls-remote --symref "$QA_LOCAL_ORIGIN" HEAD',
        "fi",
        'if [ "$*" = "remote get-url origin" ] && [ -n "$QA_FETCH_ADDRESS" ]; then',
        '  printf "%s\\n" "$QA_FETCH_ADDRESS"; exit 0',
        "fi",
        'if [ "$*" = "remote get-url --push --all origin" ]; then',
        '  if [ -n "$QA_CHANGE_ON_PUSH_ADDRESSES" ]; then',
        '    printf "%s" "$QA_CHANGE_ON_PUSH_ADDRESSES" > "$QA_WORKBOOK.next" || exit 71',
        '    bun --no-env-file --config=/dev/null --eval \'require("node:fs").renameSync(process.env.QA_WORKBOOK + ".next", process.env.QA_WORKBOOK)\' || exit 71',
        "  fi",
        '  if [ -n "$QA_PUSH_ADDRESS" ]; then printf "%s\\n" "$QA_PUSH_ADDRESS"; exit 0; fi',
        "fi",
        forward,
        "",
      ].join("\n"), { mode: 0o755 });
    }
    gitRelay();
    let mergeOrigin = remoteUrl;
    workbook();
    put(securityPath, approved);
    gh();
    function run(relative: string, args: string[], cwd = work, patch: Record<string, string> = {}, timeout = 25_000) {
      return collect(Bun.spawn([
        process.execPath, "--no-env-file", "--config=/dev/null", "--cwd", pluginRoot, script(relative), ...args,
      ], {
        cwd, env: { ...env, PWD: cwd, ...patch }, stdin: "pipe", stdout: "pipe", stderr: "pipe",
      }), "", timeout);
    }
    return {
      s, main, work, head, mainHead, remote, gh, marker, checked, grantsPath, securityPath, put, workbook, workbookPath,
      git, grant, grantProof, deployProgram, env,
      setMergeOrigin: (address: string) => { mergeOrigin = address; },
      async run(id: GrantId, cwd?: string, patch?: Record<string, string>, timeout?: number) {
        if (id !== "merge-own") return run("scripts/routine.ts", [id], cwd, patch, timeout);
        git(main, "remote", "set-url", "origin", mergeOrigin);
        try { return await run("scripts/routine.ts", [id], cwd, patch, timeout); }
        finally { git(main, "remote", "set-url", "origin", remote); }
      },
      revoke: (id: GrantId) => run("scripts/grants.ts", ["revoke", id, "--dir", main]),
      remoteRef(name: string) {
        const r = rawGit(remote, "rev-parse", "--verify", "refs/heads/" + name);
        if (r.exitCode === 0) return r.stdout.toString().trim();
        if (r.exitCode === 128) return null;
        throw new Error(r.stderr.toString());
      },
      ghCalls,
      mergeCalls(): string[][] {
        // A refusal permits only the initial PR lookup, even if a later call is malformed.
        return ghCalls().filter(args => JSON.stringify(args) !== JSON.stringify(prView));
      },
      clearGhCalls() { rmSync(ghLog, { force: true }); },
      revokeWhileReadingPushAddresses() {
        gitRelay([
          'if [ "$*" = "remote get-url --push --all origin" ] && [ -z "$QA_PUSH_REVOKING" ]; then',
          '  QA_PUSH_REVOKING=1 bun --no-env-file --config=/dev/null "$QA_GRANTS_SCRIPT" revoke push --dir "$QA_MAIN" >/dev/null || exit 72',
          "fi",
        ]);
        return () => gitRelay();
      },
      failGit(match: string) {
        gitRelay([
          'for arg in "$@"; do',
          '  if [ "$arg" = ' + shQuote(match) + ' ]; then',
          "    printf '%s\\n' 'testdata: git answer unavailable' >&2",
          "    exit 71",
          "  fi",
          "done",
        ]);
        return () => gitRelay();
      },
    };
  } catch (error) {
    s.cleanup();
    throw error;
  }
}

type Repo = ReturnType<typeof withRepoSetup>;
async function withRepo(testCase: (r: Repo) => Promise<void>) {
  const r = withRepoSetup();
  try { await testCase(r); }
  finally { r.s.cleanup(); }
}

const output = (r: ProcessResult) => r.stdout + r.stderr;
function expectCode(result: ProcessResult, code: number) {
  expect({ code: result.code, output: output(result) }).toMatchObject({ code });
}
function noDeploy(r: Repo) {
  expect(existsSync(r.marker)).toBe(false);
}

test("[REQ-1308, REQ-1134] push uses the current branch name, and revocation takes effect on the next run", () => withRepo(async r => {
  const ungranted = await r.run("push");
  expectCode(ungranted, 3);
  expect(output(ungranted)).toContain("is not granted for " + r.main + ", or was taken back");
  expect(output(ungranted)).toContain("git push");
  expect(r.remoteRef(branch)).toBeNull();
  r.grant("push");
  expectCode(await r.run("push"), 0);
  expect(r.remoteRef(branch)).toBe(r.head);
  expectCode(await r.revoke("push"), 0);
  r.git(r.work, "commit", "--allow-empty", "-m", "Next local change");
  expectCode(await r.run("push"), 3);
  expect(r.remoteRef(branch)).toBe(r.head);
  noDeploy(r);
}), 60_000);

test("[REQ-1308] push refuses the default and workbook release branches but allows the work branch", () => withRepo(async r => {
  r.grant("push");
  r.git(r.main, "commit", "--allow-empty", "-m", "Local main change");
  expectCode(await r.run("push", r.main), 1);
  expect(r.remoteRef("main")).toBe(r.mainHead);
  r.workbook({ release: "`" + branch + "`" });
  expectCode(await r.run("push"), 1);
  expect(r.remoteRef(branch)).toBeNull();
  r.workbook({ release: "none" });
  expectCode(await r.run("push"), 0);
  expect(r.remoteRef(branch)).toBe(r.head);
  noDeploy(r);
}), 60_000);

test("[REQ-1308] an unavailable remote default branch exits 2 without pushing", () => withRepo(async r => {
  r.grant("push");
  const restoreGit = r.failGit("ls-remote");
  const denied = await r.run("push");
  expectCode(denied, 2);
  expect(output(denied)).toContain("the default branch of origin could not be read");
  expect(r.remoteRef(branch)).toBeNull();
  noDeploy(r);
  restoreGit();
  expectCode(await r.run("push"), 0);
  expect(r.remoteRef(branch)).toBe(r.head);
}), 60_000);

test("[REQ-1308] a non-fast-forward push fails without altering the remote branch", () => withRepo(async r => {
  r.grant("push");
  r.git(r.main, "commit", "--allow-empty", "-m", "Competing remote change");
  const competing = r.git(r.main, "rev-parse", "HEAD");
  r.git(r.main, "push", "origin", "HEAD:refs/heads/" + branch);
  expectCode(await r.run("push"), 2);
  expect(r.remoteRef(branch)).toBe(competing);
  noDeploy(r);
}), 60_000);

test("[REQ-1308] a damaged grants file gives no power and reports the path and repair", () => withRepo(async r => {
  r.put(r.grantsPath, "{damaged\n");
  const denied = await r.run("push");
  expectCode(denied, 3);
  expect(output(denied)).toContain(r.grantsPath);
  expect(output(denied)).toMatch(/\b(?:mv|repair|move|set aside)\b/i);
  expect(readFileSync(r.grantsPath, "utf8")).toBe("{damaged\n");
  expect(r.remoteRef(branch)).toBeNull();
  noDeploy(r);
  r.grant("push");
  expectCode(await r.run("push"), 0);
  expect(r.remoteRef(branch)).toBe(r.head);
}), 60_000);

const prView = ["pr", "view", branch, "--repo", ghRepo, "--json",
  "number,url,state,isDraft,isCrossRepository,headRefName,headRefOid,baseRefName,reviewDecision,latestReviews,statusCheckRollup,mergeStateStatus"];
const prState = ["pr", "view", "17", "--repo", ghRepo, "--json", "state"];
const prMerge = (head: string) => [
  "api", "--hostname", ghHost, "--method", "PUT", `repos/${ghRepository}/pulls/17/merge`,
  "-f", "merge_method=merge", "-f", "sha=" + head,
];

async function merges(r: Repo) {
  expectCode(await r.run("merge-own"), 0);
  expect(r.ghCalls()).toEqual([prView, prMerge(r.head), prState]);
  noDeploy(r);
}

const mergeCases: [string, (r: Repo) => void, (number | readonly number[])?, string?][] = [
  ["PR head moved", r => r.gh({ pr: { headRefOid: r.mainHead } })],
  ["PR base is not the default branch", r => r.gh({ pr: { baseRefName: "integration" } })],
  ["PR base is also the release branch", r => r.workbook({ release: "`main`" })],
  ["release branch line is missing", r => r.workbook({ release: null })],
  ["merge was changed to deploy production", r => r.workbook({ production: "yes" })],
  ["production line is missing", r => r.workbook({ production: null })],
  ["production answer is not no", r => r.workbook({ production: "maybe" })],
  ["PR is a draft", r => r.gh({ pr: { isDraft: true } })],
  ["PR review requests changes", r => r.gh({ pr: { reviewDecision: "CHANGES_REQUESTED" } })],
  ["a latest review requests changes", r => r.gh({ pr: { latestReviews: [
    { author: { login: "maintainer" }, state: "CHANGES_REQUESTED" },
  ] } })],
  ["PR data omits latestReviews", r => r.gh({ omit: "latestReviews" })],
  ["PR data omits statusCheckRollup", r => r.gh({ omit: "statusCheckRollup" })],
  ["PR has no checks", r => r.gh({ pr: { statusCheckRollup: [] } })],
  ["PR has only a skipped check", r => r.gh({ pr: { statusCheckRollup: [{ ...passed, conclusion: "SKIPPED" }] } })],
  ["PR has only a neutral check", r => r.gh({ pr: { statusCheckRollup: [{ ...passed, conclusion: "NEUTRAL" }] } })],
  ["PR has a failed check as well as a passed one", r => r.gh({ pr: { statusCheckRollup: [passed, failed] } })],
  ["PR has a pending check as well as a passed one", r => r.gh({ pr: { statusCheckRollup: [passed, queued] } })],
  ["security file is absent", r => rmSync(r.securityPath), 1, "path"],
  ["security file is unreadable", r => { rmSync(r.securityPath); mkdirSync(r.securityPath); }, 1, "path"],
  ["security file is malformed", r => r.put(r.securityPath, security("No sitting recorded")), 1, "path"],
  ["a second security entry is a draft", r => r.put(r.securityPath, approved + "\n" +
    securityBody.replace("S1: Restrict export", "S2: Restrict sharing") + "\nStatus: draft\n"), 1, "S2"],
  ["an approved entry's Alternative changed", r => r.put(r.securityPath, approved.replace("Require another role", "Require a second sign-in")), 1, "S1"],
  ["gh fails to read the PR", r => r.gh({ viewExit: 72 }), 2],
  ["gh returns unreadable PR data", r => r.gh({ viewText: "{not json" }), [1, 2]],
];

for (const [reason, change, code = 1, diagnostic] of mergeCases) {
  test(`[REQ-1309] refuses to merge when ${reason}`, () => withRepo(async r => {
    r.grant("merge-own");
    change(r);
    const denied = await r.run("merge-own");
    if (typeof code === "number") expectCode(denied, code);
    else expect(code).toContain(denied.code);
    expect(output(denied).trim()).not.toBe("");
    if (diagnostic) expect(output(denied)).toContain(diagnostic === "path" ? r.securityPath : diagnostic);
    expect(r.mergeCalls()).toEqual([]);
    if (diagnostic) expect(r.ghCalls()).toEqual([]);
    noDeploy(r);

    r.clearGhCalls();
    rmSync(r.securityPath, { recursive: true, force: true });
    r.put(r.securityPath, approved);
    r.workbook();
    r.gh();
    await merges(r);
  }), 60_000);
}

test("[REQ-1309] an explicit empty security sitting permits merge, but a revoked power does not", () => withRepo(async r => {
  r.grant("merge-own");
  r.put(r.securityPath, security("No security decisions"));
  expectCode(await r.revoke("merge-own"), 0);
  expectCode(await r.run("merge-own"), 3);
  expect(r.mergeCalls()).toEqual([]);
  noDeploy(r);
  r.grant("merge-own");
  await merges(r);
}), 60_000);

test("[REQ-1309] a worktree workbook cannot override the main checkout's production rule", () => withRepo(async r => {
  r.grant("merge-own");
  r.workbook({ production: "yes" });
  r.workbook({ production: "no" }, join(r.work, ".claude", "orchestrator", "workbook.md"));
  expectCode(await r.run("merge-own"), 1);
  expect(r.mergeCalls()).toEqual([]);
  noDeploy(r);
  r.workbook({ production: "no" });
  await merges(r);
}), 60_000);

const mergeError = "testdata: merge rejected by branch rules";

test("[REQ-1131] a failed merge call succeeds with a note when GitHub reports MERGED", () => withRepo(async r => {
  r.grant("merge-own");
  r.gh({ mergeExit: 73, state: "MERGED" });
  const merged = await r.run("merge-own");
  expectCode(merged, 0);
  expect(r.ghCalls()).toEqual([prView, prMerge(r.head), prState]);
  expect(JSON.parse(merged.stdout).note).toBe("GitHub says it is merged, although gh reported an error: " + mergeError);
}), 60_000);

const unknownAfterError = `gh reported an error (${mergeError}), and whether ${prUrl} is merged is not known. Look at its page before you go on`;

for (const [state, reply, diagnostic] of [
  ["OPEN", { state: "OPEN" }, `GitHub did not merge ${prUrl}: ${mergeError}`],
  ["CLOSED", { state: "CLOSED" }, `${prUrl} is closed and not merged:`],
  ["unavailable", { stateExit: 74 }, `gh reported an error (${mergeError}), and whether ${prUrl} is merged is not known: testdata: could not read merged state. Look at its page before you go on`],
  ["malformed", { stateText: "{not JSON" }, unknownAfterError],
] as const) {
  test(`[REQ-1131] a failed merge call reports the result of a ${state} PR state read`, () => withRepo(async r => {
    r.grant("merge-own");
    r.gh({ mergeExit: 73, ...reply });
    const denied = await r.run("merge-own");
    expectCode(denied, 2);
    expect(output(denied)).toContain(diagnostic);
    expect(r.ghCalls()).toEqual([prView, prMerge(r.head), prState]);

    r.clearGhCalls();
    r.gh({ mergeExit: 73, state: "MERGED" });
    await merges(r);
  }), 60_000);
}

test("[REQ-1309] a passed commit status qualifies alongside neutral and skipped check runs", () => withRepo(async r => {
  r.grant("merge-own");
  r.gh({ pr: { statusCheckRollup: [
    { context: "tests", state: "SUCCESS" },
    { ...passed, name: "optional", conclusion: "NEUTRAL" },
    { ...passed, name: "not-applicable", conclusion: "SKIPPED" },
  ] } });
  await merges(r);
}), 60_000);

function expectDeploy(r: Repo, args = ["--env=dev"]) {
  expect(JSON.parse(readFileSync(r.checked, "utf8"))).toEqual({ cwd: r.work, token: r.env.QA_TOKEN, args: [] });
  expect(JSON.parse(readFileSync(r.marker, "utf8"))).toEqual({
    cwd: r.work, token: r.env.QA_TOKEN, args,
  });
}

const proofChanges: [string, Partial<DeployLines>][] = [
  ["command", { command: "dev-deploy dev" }],
  ["check", { check: "dev-check other" }],
  ["files", { files: ["ops/config"] }],
];

for (const [field, patch] of proofChanges) {
  test(`[REQ-1310] deploy refuses a changed ${field} line before checking or deploying`, () => withRepo(async r => {
    r.grant("deploy-dev");
    r.workbook({ proof: { ...deploy, ...patch } });
    expectCode(await r.run("deploy-dev"), 1);
    expect(existsSync(r.checked)).toBe(false);
    noDeploy(r);
    r.workbook();
    expectCode(await r.run("deploy-dev"), 0);
    expectDeploy(r);
  }), 60_000);
}

test("[REQ-1310] changing only the target refuses even when it is another literal argument", () => withRepo(async r => {
  const proof = { ...deploy, command: "dev-deploy --env=dev --next=qa" };
  r.grant("deploy-dev");
  const state: Grants = JSON.parse(readFileSync(r.grantsPath, "utf8"));
  r.put(r.grantsPath, JSON.stringify({ ...state, grants: [{ ...state.grants[0], deploy: proof }],
    offered: [{ ...state.offered[0], deploy: proof }] }));
  r.workbook({ proof: { ...proof, target: "qa" } });
  expectCode(await r.run("deploy-dev", r.work, { QA_CHECK_OUTPUT: "stage=qa" }), 1);
  expect(existsSync(r.checked)).toBe(false);
  noDeploy(r);
  r.workbook({ proof });
  expectCode(await r.run("deploy-dev"), 0);
  expect(JSON.parse(readFileSync(r.marker, "utf8")).args).toEqual(["--env=dev", "--next=qa"]);
}), 60_000);

const fileCases: [string, (r: Repo) => void, (r: Repo) => void, string][] = [
  ["tracked branch edit", r => {
    writeFileSync(join(r.work, "ops/config"), "different deploy inputs\n");
    r.git(r.work, "add", "ops/config");
    r.git(r.work, "commit", "-m", "Change a deploy input");
  }, r => { r.git(r.work, "revert", "--no-edit", "HEAD"); }, "ops"],
  ["untracked file under the deploy folder", r => writeFileSync(join(r.work, "ops/new"), "new deploy input\n"),
    r => rmSync(join(r.work, "ops/new")), "ops"],
  ["listed path exists only on the worktree branch", r => {
    const proof = { ...deploy, files: ["new-config"] };
    r.workbook({ proof });
    const state: Grants = JSON.parse(readFileSync(r.grantsPath, "utf8"));
    r.put(r.grantsPath, JSON.stringify({ ...state, grants: [{ ...state.grants[0], deploy: proof }],
      offered: [{ ...state.offered[0], deploy: proof }] }));
    writeFileSync(join(r.work, "new-config"), "branch-only config\n");
    r.git(r.work, "add", "new-config");
    r.git(r.work, "commit", "-m", "Add branch-only config");
  }, r => { r.workbook(); r.grant("deploy-dev"); }, "new-config"],
];

for (const [reason, change, restore, path] of fileCases) {
  test(`[REQ-1310] refuses deploy before the check when there is a ${reason}`, () => withRepo(async r => {
    r.grant("deploy-dev");
    change(r);
    const denied = await r.run("deploy-dev");
    expectCode(denied, 1);
    expect(output(denied)).toContain(path);
    expect(existsSync(r.checked)).toBe(false);
    noDeploy(r);
    restore(r);
    expectCode(await r.run("deploy-dev"), 0);
    expectDeploy(r);
  }), 60_000);
}

for (const query of ["diff", "ls-files", "cat-file"]) {
  test(`[REQ-1310] an unreadable git ${query} answer cannot prove deploy inputs are safe`, () => withRepo(async r => {
    r.grant("deploy-dev");
    const restoreGit = r.failGit(query);
    const denied = await r.run("deploy-dev");
    expectCode(denied, 1);
    expect(existsSync(r.checked)).toBe(false);
    noDeploy(r);
    restoreGit();
    expectCode(await r.run("deploy-dev"), 0);
    expectDeploy(r);
  }), 60_000);
}

for (const [reason, firstLine, status] of [
  ["prints a different target", "stage=qa", "0"],
  ["prints only a substring of the target", "stage=development", "0"],
  ["prints the right target but exits nonzero", "dev", "5"],
] as const) {
  test(`[REQ-1310] does not deploy when the check ${reason}`, () => withRepo(async r => {
    r.grant("deploy-dev");
    const denied = await r.run("deploy-dev", r.work, {
      QA_CHECK_OUTPUT: status === "0" ? firstLine + "\nsecond line of check output" : firstLine, QA_CHECK_EXIT: status,
    });
    expectCode(denied, 1);
    if (status === "0") expect(output(denied)).toContain(firstLine);
    expect(existsSync(r.checked)).toBe(true);
    noDeploy(r);
    expectCode(await r.run("deploy-dev", join(r.work, "ops"), { QA_CHECK_OUTPUT: "  \tdev\n  " }), 0);
    expectDeploy(r);
  }), 60_000);
}

test("[REQ-1310] a check that would print dev only after the 60-second budget never starts deployment", () => withRepo(async r => {
  r.grant("deploy-dev");
  const denied = await r.run("deploy-dev", r.work, { QA_CHECK_DELAY: "90000" }, 115_000);
  expectCode(denied, 1);
  expect(existsSync(r.checked)).toBe(true);
  noDeploy(r);
  expectCode(await r.run("deploy-dev"), 0);
  expectDeploy(r);
}), 150_000);

test("[REQ-1310] a revoked dev grant refuses before running the check", () => withRepo(async r => {
  r.grant("deploy-dev");
  expectCode(await r.revoke("deploy-dev"), 0);
  expectCode(await r.run("deploy-dev"), 3);
  expect(existsSync(r.checked)).toBe(false);
  noDeploy(r);
  r.grant("deploy-dev");
  expectCode(await r.run("deploy-dev"), 0);
  expectDeploy(r);
}), 60_000);

for (const power of ["push", "merge-own", "deploy-dev"] as const) {
  test(`[REQ-1308, REQ-1309, REQ-1310] ${power} refuses when the main workbook cannot be read`, () => withRepo(async r => {
    r.grant(power);
    rmSync(r.workbookPath);
    mkdirSync(r.workbookPath);
    const denied = await r.run(power);
    expectCode(denied, 1);
    expect(r.remoteRef(branch)).toBeNull();
    expect(r.mergeCalls()).toEqual([]);
    expect(existsSync(r.checked)).toBe(false);
    noDeploy(r);
    rmSync(r.workbookPath, { recursive: true });
    r.workbook();
    if (power === "merge-own") await merges(r);
    else {
      expectCode(await r.run(power), 0);
      if (power === "push") expect(r.remoteRef(branch)).toBe(r.head);
      else expectDeploy(r);
    }
  }), 60_000);
}

test("[REQ-1310] deploy exits 3 outside Git and 2 when Git cannot identify the checkout", () => withRepo(async r => {
  r.grant("deploy-dev");
  const caller = join(r.s.root, "deploy-caller");
  mkdirSync(caller);
  const discovery = { GIT_CEILING_DIRECTORIES: r.s.root };

  expectCode(await r.run("deploy-dev", caller, discovery), 3);
  expect(existsSync(r.checked)).toBe(false);
  noDeploy(r);

  writeFileSync(join(caller, ".git"), "gitdir: missing-git-dir\n");
  expectCode(await r.run("deploy-dev", caller, discovery), 2);
  expect(existsSync(r.checked)).toBe(false);
  noDeploy(r);

  expectCode(await r.run("deploy-dev"), 0);
  expectDeploy(r);
}), 90_000);

test("[REQ-1310] a deploy command that runs and fails reports exit 2", () => withRepo(async r => {
  r.grant("deploy-dev");
  expectCode(await r.run("deploy-dev", r.work, { QA_DEPLOY_EXIT: "7" }), 2);
  expectDeploy(r);
}), 60_000);


for (const name of [
  "work..ship", "work@{ship", "work//ship", "-ship", "/ship", ".ship",
  "ship/", "ship.", "ship.lock", "work/.ship/next", "work/ship.lock/next", "work,ship", "work;ship", "work|ship",
  "work<ship", "work>ship", "_x_", "origin/ship", "refs/heads/ship", "remotes/ship",
]) {
  test(`[REQ-1101, REQ-1127] refuses invalid release branch ${name} and accepts a branch name`, () => withRepo(async r => {
    r.grant("push");
    r.workbook({ release: name });
    const denied = await r.run("push");
    expectCode(denied, 1);
    expect(output(denied)).toContain(name);
    expect(r.remoteRef(branch)).toBeNull();
    r.workbook({ release: "work/ship" });
    expectCode(await r.run("push"), 0);
    expect(r.remoteRef(branch)).toBe(r.head);
  }), 60_000);
}

for (const power of ["push", "merge-own", "deploy-dev"] as const) {
  test(`[REQ-1107] ${power} rejects a remote HEAD without a branch even with a cached default`, () => withRepo(async r => {
    r.grant(power);
    r.git(r.remote, "update-ref", "--no-deref", "HEAD", r.mainHead);
    const denied = await r.run(power);
    expectCode(denied, 2);
    expect(output(denied)).toContain("origin does not say which branch is its default one");
    expect(r.remoteRef(branch)).toBeNull();
    expect(r.ghCalls()).toEqual([]);
    expect(existsSync(r.checked)).toBe(false);
    noDeploy(r);
    r.git(r.remote, "symbolic-ref", "HEAD", "refs/heads/main");
    if (power === "merge-own") await merges(r);
    else {
      expectCode(await r.run(power), 0);
      if (power === "push") expect(r.remoteRef(branch)).toBe(r.head);
      else expectDeploy(r);
    }
  }), 60_000);
}

for (const [multiple, reason] of [
  [false, "origin is pushed to in another repository than it is fetched from"],
  [true, "origin has 2 push addresses"],
] as const) {
  test(`[REQ-1108, REQ-1129] refuses push when ${reason}`, () => withRepo(async r => {
    r.grant("push");
    const other = join(r.s.root, "other-origin.git");
    r.git(r.s.root, "init", "--bare", "--initial-branch=main", other);
    r.git(r.work, "config", "--add", "remote.origin.pushurl", other);
    if (multiple) r.git(r.work, "config", "--add", "remote.origin.pushurl", r.remote);
    const denied = await r.run("push");
    expectCode(denied, 1);
    expect(output(denied)).toContain(reason);
    expect(r.remoteRef(branch)).toBeNull();
    expect(r.git(other, "for-each-ref", "refs/heads")).toBe("");
    r.git(r.work, "config", "--unset-all", "remote.origin.pushurl");
    r.git(r.work, "config", "--add", "remote.origin.pushurl", r.remote);
    expectCode(await r.run("push"), 0);
    expect(r.remoteRef(branch)).toBe(r.head);
  }), 60_000);
}

for (const [reason, configure, message] of [
  ["fork with a different head", (r: Repo) => r.gh({ pr: { isCrossRepository: true, headRefOid: r.mainHead } }), "it comes from a fork"],
  ["missing fork flag", (r: Repo) => r.gh({ omit: "isCrossRepository" }), ""],
  ["missing merge state", (r: Repo) => r.gh({ omit: "mergeStateStatus" }), ""],
  ...["BLOCKED", "BEHIND", "DIRTY", "DRAFT", "UNSTABLE", "UNKNOWN"].map(state => [
    "merge state " + state, (r: Repo) => r.gh({ pr: { mergeStateStatus: state } }),
    state === "UNKNOWN" ? "ask again in a moment" : "its merge state is " + state,
  ] as const),
  ["unknown check conclusion", (r: Repo) => r.gh({ pr: { statusCheckRollup: [passed, { ...passed, conclusion: "UNRECOGNIZED" }] } }), ""],
  ["unknown commit status", (r: Repo) => r.gh({ pr: { statusCheckRollup: [passed, { context: "status", state: "UNRECOGNIZED" }] } }), ""],
] as const) {
  test(`[REQ-1109] merge refuses a PR with ${reason}`, () => withRepo(async r => {
    r.grant("merge-own");
    configure(r);
    const denied = await r.run("merge-own");
    expectCode(denied, 1);
    if (message) expect(output(denied)).toContain(message);
    expect(r.ghCalls()).toEqual([prView]);
    r.clearGhCalls();
    r.gh({ pr: { mergeStateStatus: "HAS_HOOKS" } });
    await merges(r);
  }), 60_000);
}

test("[REQ-1109] reports requested changes before a broad merge state refusal", () => withRepo(async r => {
  r.grant("merge-own");
  r.gh({ pr: { reviewDecision: "CHANGES_REQUESTED", mergeStateStatus: "BLOCKED" } });
  const denied = await r.run("merge-own");
  expectCode(denied, 1);
  expect(output(denied)).toContain("a review asks for changes");
  expect(r.ghCalls()).toEqual([prView]);
  r.clearGhCalls();
  r.gh();
  await merges(r);
}), 60_000);

for (const [result, stateReply, diagnostic] of [
  ["still OPEN", { state: "OPEN" }, "GitHub took the merge, and " + prUrl + " is still open"],
  ["CLOSED without merging", { state: "CLOSED" }, prUrl + " is closed and not merged: somebody closed it meanwhile"],
  ["unavailable", { stateExit: 74 }, "GitHub took the merge, and whether"],
  ["malformed", { stateText: "{not JSON" }, "GitHub took the merge, and whether"],
] as const) {
  test(`[REQ-1110, REQ-1131] a successful merge call is not success when state is ${result}`, () => withRepo(async r => {
    r.grant("merge-own");
    r.gh(stateReply);
    const denied = await r.run("merge-own");
    expectCode(denied, 2);
    expect(r.ghCalls()).toEqual([prView, prMerge(r.head), prState]);
    expect(output(denied)).toContain(diagnostic);
    if (result === "unavailable" || result === "malformed") {
      expect(output(denied)).toContain(prUrl);
      expect(output(denied)).toContain("Look at its page");
    }
    r.clearGhCalls();
    r.gh();
    await merges(r);
  }), 60_000);
}

test("[REQ-1111] a security entry edited during PR view invalidates the merge approval", () => withRepo(async r => {
  r.grant("merge-own");
  const changed = approved.replace("Require another role", "Require a second sign-in");
  r.gh({ changeSecurity: changed });
  const denied = await r.run("merge-own");
  expectCode(denied, 1);
  expect(output(denied)).toContain("S1");
  expect(readFileSync(r.securityPath, "utf8")).toBe(changed);
  expect(r.ghCalls()).toEqual([prView]);
  r.clearGhCalls();
  r.put(r.securityPath, approved);
  r.gh();
  await merges(r);
}), 60_000);

test("[REQ-1111, REQ-1116, REQ-1134] revocation during PR view stops merge and names the ordinary command", () => withRepo(async r => {
  r.grant("merge-own");
  r.gh({ revoke: true });
  const denied = await r.run("merge-own");
  expectCode(denied, 3);
  expect(output(denied)).toContain("is not granted for " + r.main + ", or was taken back");
  expect(output(denied)).toContain("gh pr merge");
  expect(r.ghCalls()).toEqual([prView]);
  expect(JSON.parse(readFileSync(r.grantsPath, "utf8")).grants).toEqual([]);
  r.clearGhCalls();
  r.grant("merge-own");
  r.gh();
  await merges(r);
}), 60_000);

for (const [printed, diagnostic] of [
  ["stage: dev", 'expected "dev", got "stage: dev"'],
  ["  \t\n", "nothing"],
  ["dev\nextra", 'expected "dev", got "dev extra"'],
  ["stage:\t" + "q".repeat(240) + "\nsecond line", '"stage: ' + "q".repeat(193)],
] as const) {
  test(`[REQ-1112] deploy refuses non-exact output ${JSON.stringify(printed.slice(0, 16))}`, () => withRepo(async r => {
    r.grant("deploy-dev");
    const denied = await r.run("deploy-dev", r.work, { QA_CHECK_OUTPUT: printed });
    expectCode(denied, 1);
    expect(output(denied)).toContain("has to print the target and nothing else");
    expect(output(denied)).toContain(diagnostic);
    if (printed.length > 200) expect(output(denied)).not.toContain("second line");
    if (printed.length > 200) expect(output(denied)).not.toContain("q".repeat(194));
    expect(existsSync(r.checked)).toBe(true);
    noDeploy(r);
    expectCode(await r.run("deploy-dev"), 0);
    expectDeploy(r);
  }), 60_000);
}

test("[REQ-1113, REQ-1116, REQ-1134] a check that revokes the deploy grant leaves the command unrun", () => withRepo(async r => {
  r.grant("deploy-dev");
  const denied = await r.run("deploy-dev", r.work, { QA_REVOKE: "yes" });
  expectCode(denied, 3);
  expect(output(denied)).toContain("is not granted for " + r.main + ", or was taken back");
  expect(output(denied)).toContain("ask the user before you deploy");
  expect(existsSync(r.checked)).toBe(true);
  expect(JSON.parse(readFileSync(r.grantsPath, "utf8")).grants).toEqual([]);
  noDeploy(r);
  r.grant("deploy-dev");
  expectCode(await r.run("deploy-dev"), 0);
  expectDeploy(r);
}), 60_000);

test("[REQ-1113] a file created by the check in a listed folder prevents deploy", () => withRepo(async r => {
  r.grant("deploy-dev");
  const newFile = join(r.work, "ops", "from-check");
  const denied = await r.run("deploy-dev", r.work, { QA_NEW_FILE: newFile });
  expectCode(denied, 1);
  expect(output(denied)).toContain("ops");
  expect(existsSync(newFile)).toBe(true);
  noDeploy(r);
  rmSync(newFile);
  expectCode(await r.run("deploy-dev"), 0);
  expectDeploy(r);
}), 60_000);

function expectWorkbookChange(r: Repo, denied: ProcessResult, name: string) {
  expectCode(denied, 1);
  expect(output(denied)).toContain(`the workbook changed while this ran: the "${name}" line of ${r.workbookPath}`);
}

for (const [name, before, after] of [
  ["Dev deploy command", "dev-deploy --env=dev --next=qa", "dev-deploy dev qa"],
  ["Dev deploy target", "target: `dev`", "target: `qa`"],
  ["Dev deploy check", "check: `dev-check`", "check: `dev-check other`"],
  ["Dev deploy files", "files: `ops`", "files: `ops/config`"],
] as const) {
  test(`[REQ-1132] deploy refuses an edit to ${name} during its check but permits an unrelated edit`, () => withRepo(async r => {
    const proof = { ...deploy, command: "dev-deploy --env=dev --next=qa" };
    r.grantProof(proof, "deploy-dev");
    r.workbook({ proof });
    const original = readFileSync(r.workbookPath, "utf8");
    const changed = original.replace(before, after);
    expectWorkbookChange(r, await r.run("deploy-dev", r.work, { QA_CHANGE_WORKBOOK: changed }), name);
    expect(readFileSync(r.workbookPath, "utf8")).toBe(changed);
    expect(existsSync(r.checked)).toBe(true);
    noDeploy(r);

    r.workbook({ proof });
    const unrelated = original.replace("Release branch: none", "Release branch: work/ship");
    expectCode(await r.run("deploy-dev", r.work, { QA_CHANGE_WORKBOOK: unrelated }), 0);
    expect(readFileSync(r.workbookPath, "utf8")).toBe(unrelated);
    expectDeploy(r, ["--env=dev", "--next=qa"]);
  }), 90_000);
}

for (const flag of ["assume-unchanged", "skip-worktree"]) {
  test(`[REQ-1114] deploy refuses unchanged files with the ${flag} index flag`, () => withRepo(async r => {
    r.grant("deploy-dev");
    r.git(r.work, "update-index", "--" + flag, "ops/config");
    const denied = await r.run("deploy-dev");
    expectCode(denied, 1);
    expect(output(denied)).toContain("is marked assume-unchanged or skip-worktree");
    expect(output(denied)).toContain("ops/config");
    expect(existsSync(r.checked)).toBe(false);
    noDeploy(r);
    r.git(r.work, "update-index", "--no-" + flag, "ops/config");
    expectCode(await r.run("deploy-dev"), 0);
    expectDeploy(r);
  }), 60_000);
}

for (const line of ["* Release branch: prod", "- Release branch:", "- Release branch: prod"]) {
  test(`[REQ-1116] push quotes the invalid workbook line ${line}`, () => withRepo(async r => {
    const content = line === "- Release branch: prod" ? "- Release branch: none\n" + line : line;
    r.grant("push");
    r.put(r.workbookPath, "## Merge rule\n" + content + "\n");
    const denied = await r.run("push");
    expectCode(denied, 1);
    expect(output(denied)).toContain(JSON.stringify(line));
    if (line.startsWith("*")) expect(output(denied)).toContain('is not written as "- Release branch: <value>"');
    expect(r.remoteRef(branch)).toBeNull();
    r.workbook();
    expectCode(await r.run("push"), 0);
    expect(r.remoteRef(branch)).toBe(r.head);
  }), 60_000);
}

test("[REQ-1117] all gh calls run in the worktree without inherited repository overrides", () => withRepo(async r => {
  r.grant("merge-own");
  const context = join(r.s.root, "gh-context.jsonl");
  const gitDir = r.git(r.work, "rev-parse", "--absolute-git-dir");
  expectCode(await r.run("merge-own", join(r.work, "ops"), {
    QA_GH_CONTEXT: context, GIT_DIR: gitDir, GIT_WORK_TREE: r.work,
  }), 0);
  expect(r.ghCalls()).toEqual([prView, prMerge(r.head), prState]);
  expect(readFileSync(context, "utf8").trim().split("\n").map(line => JSON.parse(line))).toEqual([
    { cwd: r.work }, { cwd: r.work }, { cwd: r.work },
  ]);
}), 60_000);


test("[REQ-1105] a dangling workbook link blocks a granted push rather than falling back to no workbook", () => withRepo(async r => {
  r.grant("push");
  rmSync(r.workbookPath);
  symlinkSync(join(r.s.root, "missing-workbook.md"), r.workbookPath);
  const denied = await r.run("push");
  expectCode(denied, 1);
  expect(r.remoteRef(branch)).toBeNull();
  r.workbook();
  expectCode(await r.run("push"), 0);
  expect(r.remoteRef(branch)).toBe(r.head);
}), 60_000);

for (const power of ["merge-own", "deploy-dev"] as const) {
  test(`[REQ-1107] ${power} does not use a cached default when origin cannot be read`, () => withRepo(async r => {
    r.grant(power);
    const restoreGit = r.failGit("ls-remote");
    try {
      const denied = await r.run(power);
      expectCode(denied, 2);
      expect(output(denied)).toContain("the default branch of origin could not be read");
      expect(r.ghCalls()).toEqual([]);
      expect(existsSync(r.checked)).toBe(false);
      noDeploy(r);
    } finally { restoreGit(); }
    if (power === "merge-own") await merges(r);
    else {
      expectCode(await r.run(power), 0);
      expectDeploy(r);
    }
  }), 60_000);
}

test("[REQ-1108] a push grant revoked during its address check cannot push", () => withRepo(async r => {
  r.grant("push");
  const restoreGit = r.revokeWhileReadingPushAddresses();
  try {
    const denied = await r.run("push");
    expectCode(denied, 3);
    expect(output(denied)).toContain("git push");
    expect(r.remoteRef(branch)).toBeNull();
    expect(JSON.parse(readFileSync(r.grantsPath, "utf8")).grants).toEqual([]);
  } finally { restoreGit(); }
  r.grant("push");
  expectCode(await r.run("push"), 0);
  expect(r.remoteRef(branch)).toBe(r.head);
}), 60_000);

test("[REQ-1129] push compares repository identity across HTTPS and GitHub SSH addresses", () => withRepo(async r => {
  r.grant("push");
  const reply = (pushAddress: string) => r.run("push", r.work, {
    QA_FETCH_ADDRESS: remoteUrl, QA_PUSH_ADDRESS: pushAddress,
  });
  for (const other of [
    "ssh://git@ssh.github.com:443/other/product.git",
    "ssh://git@ssh.github.com:443/example/other.git",
    "https://gitlab.com/example/product.git",
  ]) {
    const denied = await reply(other);
    expectCode(denied, 1);
    expect(output(denied)).toContain("origin is pushed to in another repository than it is fetched from");
    expect(r.remoteRef(branch)).toBeNull();
  }
  expectCode(await reply("ssh://git@ssh.github.com:443/example/product.git"), 0);
  expect(r.remoteRef(branch)).toBe(r.head);
}), 90_000);

test("[REQ-1129] push compares hostless folder addresses as written", () => withRepo(async r => {
  r.grant("push");
  r.git(r.work, "config", "remote.origin.pushurl", r.remote + "/");
  const denied = await r.run("push");
  expectCode(denied, 1);
  expect(output(denied)).toContain("origin is pushed to in another repository than it is fetched from");
  expect(r.remoteRef(branch)).toBeNull();
  r.git(r.work, "config", "remote.origin.pushurl", r.remote);
  expectCode(await r.run("push"), 0);
  expect(r.remoteRef(branch)).toBe(r.head);
}), 60_000);

for (const localSide of ["fetch", "push"] as const) {
  test(`[REQ-1190] push refuses a hosted repository paired with a lookalike local ${localSide} folder`, () => withRepo(async r => {
    const folder = ghRepo + ".git";
    mkdirSync(dirname(join(r.work, folder)), { recursive: true });
    symlinkSync(r.remote, join(r.work, folder));
    r.git(r.work, "remote", "set-url", "origin", folder);
    r.grant("push");

    const denied = await r.run("push", r.work, {
      QA_FETCH_ADDRESS: localSide === "fetch" ? folder : remoteUrl,
      QA_PUSH_ADDRESS: localSide === "push" ? folder : remoteUrl,
    });
    expectCode(denied, 1);
    expect(output(denied)).toContain("origin is pushed to in another repository than it is fetched from");
    expect(r.remoteRef(branch)).toBeNull();

    expectCode(await r.run("push"), 0);
    expect(r.remoteRef(branch)).toBe(r.head);
  }), 60_000);
}

test("[REQ-1130] merge-own refuses a folder origin before calling gh", () => withRepo(async r => {
  r.grant("merge-own");
  r.setMergeOrigin(r.remote);
  const denied = await r.run("merge-own");
  expectCode(denied, 2);
  expect(output(denied)).toContain("the address of origin names no repository on GitHub");
  expect(r.ghCalls()).toEqual([]);
  r.setMergeOrigin(remoteUrl);
  await merges(r);
}), 60_000);

for (const [part, wrong] of [
  ["host", prUrl.replace("github.com", "github.invalid")],
  ["owner", prUrl.replace("/example/", "/elsewhere/")],
  ["repo", prUrl.replace("/product/", "/another/")],
] as const) {
  test(`[REQ-1130] merge-own refuses a pull request URL with a different ${part}`, () => withRepo(async r => {
    r.grant("merge-own");
    r.gh({ pr: { url: wrong } });
    const denied = await r.run("merge-own");
    expectCode(denied, 1);
    expect(output(denied)).toContain("gh gave a pull request that is not of github.com/example/product");
    expect(r.ghCalls()).toEqual([prView]);
    r.clearGhCalls();
    r.gh();
    await merges(r);
  }), 60_000);
}

test("[REQ-1132] push rereads only Release branch before it pushes", () => withRepo(async r => {
  r.grant("push");
  const original = readFileSync(r.workbookPath, "utf8");
  const changed = original.replace("Release branch: none", "Release branch: work/ship");
  expectWorkbookChange(r, await r.run("push", r.work, { QA_CHANGE_ON_PUSH_ADDRESSES: changed }), "Release branch");
  expect(readFileSync(r.workbookPath, "utf8")).toBe(changed);
  expect(r.remoteRef(branch)).toBeNull();

  r.workbook();
  const unrelated = original.replace("production: no", "production: yes") + "\n## Notes\nEdit unrelated text.\n";
  expectCode(await r.run("push", r.work, { QA_CHANGE_ON_PUSH_ADDRESSES: unrelated }), 0);
  expect(readFileSync(r.workbookPath, "utf8")).toBe(unrelated);
  expect(r.remoteRef(branch)).toBe(r.head);
}), 60_000);

for (const [name, originalLine, replacement] of [
  ["Release branch", "Release branch: none", "Release branch: work/ship"],
  ["Merging deploys production", "Merging deploys production: no", "Merging deploys production: yes"],
] as const) {
  test(`[REQ-1132] merge-own rereads ${name} after PR view and allows unrelated edits`, () => withRepo(async r => {
    r.grant("merge-own");
    const original = readFileSync(r.workbookPath, "utf8");
    const changed = original.replace(originalLine, replacement);
    r.gh({ changeWorkbook: changed });
    expectWorkbookChange(r, await r.run("merge-own"), name);
    expect(readFileSync(r.workbookPath, "utf8")).toBe(changed);
    expect(r.ghCalls()).toEqual([prView]);

    r.workbook();
    r.clearGhCalls();
    const unrelated = original.replace("dev-check", "another-check");
    r.gh({ changeWorkbook: unrelated });
    await merges(r);
    expect(readFileSync(r.workbookPath, "utf8")).toBe(unrelated);
  }), 60_000);
}

function trackOnDefaultAndWork(r: Repo, path: string, contents: string) {
  r.put(join(r.main, path), contents);
  r.git(r.main, "add", "--", path);
  r.git(r.main, "commit", "-m", "Set runner input");
  r.git(r.main, "push", "origin", "main");
  r.git(r.work, "checkout", "main", "--", path);
  r.git(r.work, "commit", "-m", "Use the default runner input");
}

function npmDeploy(r: Repo) {
  const proof = { ...deploy, command: "npm run deploy -- --env=dev", files: ["package.json"] };
  trackOnDefaultAndWork(r, "package.json", '{"scripts":{"deploy":"dev-deploy"}}\n');
  r.deployProgram("npm");
  r.workbook({ proof });
  r.grantProof(proof, "deploy-dev");
}

for (const timing of ["before", "during"] as const) {
  for (const sameOnMain of [false, true]) {
    test(`[REQ-1133] deploy refuses an unlisted .npmrc changed ${timing} the check (${sameOnMain ? "tracked on main" : "missing on main"})`, () => withRepo(async r => {
      npmDeploy(r);
      const path = join(r.work, ".npmrc");
      const baseline = "loglevel=warn\n";
      if (sameOnMain) trackOnDefaultAndWork(r, ".npmrc", baseline);
      if (timing === "before") writeFileSync(path, "loglevel=silent\n");

      const denied = await r.run("deploy-dev", r.work, timing === "during" ? { QA_NEW_FILE: path } : {});
      expectCode(denied, 1);
      expect(output(denied)).toContain(sameOnMain ? ".npmrc is not as on main" : ".npmrc was not found on main");
      expect(existsSync(r.checked)).toBe(timing === "during");
      expect(existsSync(path)).toBe(true);
      noDeploy(r);

      if (sameOnMain) writeFileSync(path, baseline);
      else rmSync(path);
      expectCode(await r.run("deploy-dev"), 0);
      expectDeploy(r, ["run", "deploy", "--", "--env=dev"]);
    }), 90_000);
  }
}

test("[REQ-1133] deploy checks an unlisted .npmrc present only on the default branch", () => withRepo(async r => {
  npmDeploy(r);
  const path = join(r.work, ".npmrc");
  const baseline = "loglevel=warn\n";
  trackOnDefaultAndWork(r, ".npmrc", baseline);
  rmSync(path);
  const denied = await r.run("deploy-dev");
  expectCode(denied, 1);
  expect(output(denied)).toContain(".npmrc is not as on main");
  expect(existsSync(r.checked)).toBe(false);
  noDeploy(r);

  writeFileSync(path, baseline);
  expectCode(await r.run("deploy-dev"), 0);
  expectDeploy(r, ["run", "deploy", "--", "--env=dev"]);
}), 90_000);

test("[REQ-1133] deploy compares unlisted root configuration again when the check removes it", () => withRepo(async r => {
  npmDeploy(r);
  const path = join(r.work, ".npmrc");
  const baseline = "loglevel=warn\n";
  trackOnDefaultAndWork(r, ".npmrc", baseline);

  const denied = await r.run("deploy-dev", r.work, { QA_REMOVE_FILE: path });
  expectCode(denied, 1);
  expect(output(denied)).toContain(".npmrc is not as on main");
  expect(existsSync(r.checked)).toBe(true);
  expect(existsSync(path)).toBe(false);
  noDeploy(r);

  writeFileSync(path, baseline);
  expectCode(await r.run("deploy-dev"), 0);
  expectDeploy(r, ["run", "deploy", "--", "--env=dev"]);
}), 90_000);

test("[REQ-1133] deploy rejudges the proof after a check that creates an unlisted GNUmakefile", () => withRepo(async r => {
  const proof = { ...deploy, command: "make dev", files: ["Makefile"] };
  trackOnDefaultAndWork(r, "Makefile", "dev:\n");
  r.deployProgram("make");
  r.workbook({ proof });
  r.grantProof(proof, "deploy-dev");
  const newMakefile = join(r.work, "GNUmakefile");

  const denied = await r.run("deploy-dev", r.work, { QA_NEW_FILE: newMakefile });
  expectCode(denied, 1);
  expect(output(denied)).toContain("GNUmakefile");
  expect(existsSync(r.checked)).toBe(true);
  expect(existsSync(newMakefile)).toBe(true);
  noDeploy(r);

  rmSync(newMakefile);
  expectCode(await r.run("deploy-dev"), 0);
  expectDeploy(r, ["dev"]);
}), 90_000);

