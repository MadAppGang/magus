import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { git, inScratch, initGit, programTestLimit, runBun, scratchGit } from "../gate-program-test-support.ts";

const program = join(import.meta.dir, "security-entries.ts");

type Entry = { id: string; title: string; text: string; digest: string; state: "draft" | "changed" | "approved" };
type Reply = {
  path?: string;
  none?: boolean;
  entries?: Entry[];
  error?: string;
  stale?: { id: string; why: "unknown" | "changed"; title?: string; digest?: string }[];
};

function call(cwd: string, expected: number, ...args: string[]): Reply {
  return readReply(runBun(program, cwd, { args }), expected, args);
}

function readReply(result: ReturnType<typeof runBun>, expected: number, args: string[]): Reply {
  expect(result.status, `${args.join(" ")}: ${result.stdout}\n${result.stderr}`).toBe(expected);
  const reply = JSON.parse(result.stdout) as Reply;
  expect(reply).not.toBeNull();
  if ([1, 2, 4].includes(expected)) expect(reply.error).toEqual(expect.any(String));
  return reply;
}

const title = (branch = "main") => `# Security decisions: ${branch}\n\n`;
const noDecisions = "No security decisions\n";
const first = [
  "## S1: Limit access",
  "Where: routes.ts",
  "Choice: token required",
  "Risk: delayed access",
  "Alternative: password",
];
const second = [
  "## S2: Limit data",
  "Where: types.ts",
  "Choice: pseudonyms",
  "Risk: reduced observability",
  "Alternative: full names",
  "From: child S1 abc123def456",
];
const hash = (lines: string[]) => createHash("sha256").update(lines.join("\n"), "utf8").digest("hex").slice(0, 12);
const entry = (lines: string[], status = "draft") => [...lines, `Status: ${status}`].join("\n") + "\n\n";

const noRepo = { error: "this folder is in no git repo" };
const verbArguments = {
  path: ["path"],
  init: ["init"],
  list: ["list"],
  check: ["check"],
  approve: ["approve", "--id", `S1=${hash(first)}`],
};
type Verb = keyof typeof verbArguments;

function outsideGit(root: string) {
  const cwd = join(scratchGit(root), "nested");
  mkdirSync(cwd);
  for (let dir = realpathSync(cwd); ; dir = dirname(dir)) {
    const marker = join(dir, ".git");
    expect(lstatSync(marker, { throwIfNoEntry: false }), marker).toBeUndefined();
    if (dir === dirname(dir)) break;
  }
  return cwd;
}

function prepareRepository(repo: string, verb: Verb): string {
  initGit(repo);
  const common = git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir");
  const path = join(common, "magus", "security", "main.md");
  if (verb === "list" || verb === "check" || verb === "approve") {
    mkdirSync(dirname(path), { recursive: true });
    const status = verb === "check" ? `approved ${hash(first)}` : "draft";
    writeFileSync(path, title() + entry(first, status));
  }
  return path;
}

function expectRepoResult(verb: Verb, path: string, reply: Reply) {
  if (verb === "path") {
    expect(reply).toEqual({ path });
  } else if (verb === "init") {
    expect(reply).toEqual({ path, none: true, entries: [] });
    expect(readFileSync(path, "utf8")).toContain(noDecisions.trim());
  } else {
    expect(reply.path).toBe(path);
    expect(reply.none).toBe(false);
    expect(reply.entries?.map(({ id, digest, state }) => ({ id, digest, state }))).toEqual([
      { id: "S1", digest: hash(first), state: verb === "list" ? "draft" : "approved" },
    ]);
    if (verb === "approve") expect(readFileSync(path, "utf8")).toContain(`Status: approved ${hash(first)}`);
  }
}

const invalidGitEntries = [
  ["damaged directory", (marker: string) => mkdirSync(marker)],
  ["gitfile pointing nowhere", (marker: string) => writeFileSync(marker, "gitdir: missing-git-dir\n")],
  ["dangling link", (marker: string) => symlinkSync("missing-git-dir", marker)],
] as const;

for (const [verb, args] of Object.entries(verbArguments) as [Verb, string[]][]) {
  test(`[REQ-1540][REQ-1543] ${verb} exits 5 without writes outside Git and succeeds inside Git`, () =>
    inScratch((root) => {
      const cwd = outsideGit(root);
      const home = join(root, "home");
      const state = join(home, "state");
      mkdirSync(state, { recursive: true });
      const snapshot = () => {
        const levels: string[][] = [];
        const workDir = realpathSync(cwd);
        const scratchRoot = realpathSync(root);
        for (let dir = workDir; ; dir = dirname(dir)) {
          levels.push(readdirSync(dir, { encoding: "utf8", recursive: dir === workDir }).sort());
          if (dir === scratchRoot) return levels;
        }
      };
      const before = snapshot();
      const result = runBun(program, cwd, {
        args,
        state,
        env: {
          HOME: home,
          XDG_CONFIG_HOME: join(home, "config"),
          XDG_STATE_HOME: join(home, "xdg-state"),
          TMPDIR: home,
        },
      });
      expect(readReply(result, 5, args)).toEqual(noRepo);
      expect(snapshot()).toEqual(before);

      const path = prepareRepository(dirname(cwd), verb);
      expectRepoResult(verb, path, call(cwd, 0, ...args));
    }), programTestLimit);

  for (const location of ["working directory", "ancestor"] as const) {
    test.each(invalidGitEntries)(
      `[REQ-1541] ${verb} exits 1 for a .git %s in the ${location}`,
      (_kind: string, createMarker: (marker: string) => void) => inScratch((root) => {
        const cwd = outsideGit(root);
        const explicitBranch = [...args, "--branch", "main"];
        expect(call(cwd, 5, ...explicitBranch)).toEqual(noRepo);

        const parent = location === "working directory" ? cwd : root;
        createMarker(join(parent, ".git"));
        expect(call(cwd, 1, ...explicitBranch).error).toBeTruthy();
      }),
      programTestLimit,
    );
  }

  test(`[REQ-1541] ${verb} exits 1 when the repository is present but Git is not on PATH`, () =>
    inScratch((root) => {
      const cwd = outsideGit(root);
      const path = prepareRepository(dirname(cwd), verb);
      const home = join(root, "home");
      const bin = join(root, "empty-bin");
      const state = join(home, "state");
      mkdirSync(bin);
      mkdirSync(state, { recursive: true });

      const result = spawnSync(process.execPath, ["--env-file=/dev/null", "--config=/dev/null", program, ...args], {
        cwd,
        encoding: "utf8",
        timeout: 30_000,
        env: {
          PATH: bin,
          HOME: home,
          XDG_CONFIG_HOME: join(home, "config"),
          XDG_STATE_HOME: join(home, "xdg-state"),
          TMPDIR: home,
          GIT_CONFIG_NOSYSTEM: "1",
          ORCHESTRATOR_STATE_DIR: state,
        },
      });
      expect(result.error).toBeUndefined();
      expect(readReply(result, 1, args).error).toBeTruthy();
      expectRepoResult(verb, path, call(cwd, 0, ...args));
    }), programTestLimit);

  test(`[REQ-1542][REQ-1543] ${verb} exits 1 for a bad GIT_DIR and honors a valid one`, () =>
    inScratch((root) => {
      const cwd = outsideGit(root);
      const refused = runBun(program, cwd, { args, env: { GIT_DIR: join(root, "missing-git-dir") } });
      expect(readReply(refused, 1, args).error).toBeTruthy();

      const repo = join(root, "other");
      mkdirSync(repo);
      const path = prepareRepository(repo, verb);
      const accepted = runBun(program, cwd, { args, env: { GIT_DIR: join(repo, ".git") } });
      expectRepoResult(verb, path, readReply(accepted, 0, args));
    }), programTestLimit);
}

const partialRepoMarkers = [
  ["HEAD"], ["objects"], ["refs"],
  ["HEAD", "objects"], ["HEAD", "refs"], ["objects", "refs"],
] as const;

for (const [verb, args] of Object.entries(verbArguments) as [Verb, string[]][]) {
  for (const markers of partialRepoMarkers) {
    test(`[REQ-8151] ${verb} exits 5 with only ${markers.join(" and ")}`, () =>
      inScratch((root) => {
        const cwd = outsideGit(root);
        for (const marker of markers) {
          if (marker === "HEAD") writeFileSync(join(cwd, marker), "ref: refs/heads/main\n");
          else mkdirSync(join(cwd, marker));
        }

        expect(call(cwd, 5, ...args)).toEqual(noRepo);
      }), programTestLimit);
  }

  for (const location of ["repo root", "child folder"] as const) {
    for (const refusal of ["explicit bare policy", "dubious ownership"] as const) {
      test(`[REQ-8151] ${verb} exits 1 with Git's ${refusal} reason from the ${location}`, () =>
        inScratch((root) => {
          const child = outsideGit(root);
          const repo = dirname(child);
          const config = join(root, "gitconfig");
          const bare = refusal === "explicit bare policy";
          if (bare) {
            git(repo, "init", "-q", "--bare", "--initial-branch=main");
            writeFileSync(config, "[safe]\n\tbareRepository = explicit\n");
          } else {
            initGit(repo);
          }
          const cwd = location === "repo root" ? repo : child;
          const env = {
            PATH: process.env.PATH,
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: config,
            ...(bare ? {} : { GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" }),
          };
          const reason = bare ? /cannot use bare repository.*safe\.bareRepository.*explicit/i : /detected dubious ownership/i;
          const probe = spawnSync("git", ["rev-parse", "--git-common-dir"], {
            cwd, env, encoding: "utf8", timeout: 30_000,
          });
          expect(probe.error).toBeUndefined();
          expect(probe.status, probe.stderr).toBe(128);
          expect(probe.stderr).toMatch(reason);

          const branchArgs = [...args, "--branch", "main"];
          const result = runBun(program, cwd, { args: branchArgs, env });
          const reply = readReply(result, 1, branchArgs);
          expect(reply.error).toMatch(reason);
        }), programTestLimit);
    }

    test(`[REQ-8151] ${verb} works from the ${location} of a readable bare repo`, () =>
      inScratch((root) => {
        const child = outsideGit(root);
        const repo = dirname(child);
        git(repo, "init", "-q", "--bare", "--initial-branch=main");
        const common = git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir");
        const path = join(common, "magus", "security", "main.md");
        if (verb === "list" || verb === "check" || verb === "approve") {
          mkdirSync(dirname(path), { recursive: true });
          const status = verb === "check" ? `approved ${hash(first)}` : "draft";
          writeFileSync(path, title() + entry(first, status));
        }

        const cwd = location === "repo root" ? repo : child;
        expectRepoResult(verb, path, call(cwd, 0, ...args));
      }), programTestLimit);
  }
}

test("[REQ-1511] path, missing and repeated init distinguish an empty file from an unchecked branch", () =>
  inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    git(cwd, "commit", "-q", "--allow-empty", "-m", "initial");
    git(cwd, "branch", "feature/x");
    const common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
    const path = join(common, "magus", "security", "feature", "x.md");
    const branch = ["--branch", "feature/x"];
    expect(call(cwd, 0, "path", ...branch)).toEqual({ path });
    for (const [verb, ...args] of [["list"], ["check"], ["approve", "--id", "S1=111111111111"]]) {
      const reply = call(cwd, 2, verb, ...args, ...branch);
      expect(reply.path).toBe(path);
      expect(reply.error).toContain("there is no file for this branch");
    }
    expect(existsSync(path)).toBe(false);
    const empty = { path, none: true, entries: [] };
    expect(call(cwd, 0, "init", ...branch)).toEqual(empty);
    expect(readFileSync(path, "utf8")).toContain(title("feature/x").trimEnd());
    expect(readFileSync(path, "utf8")).toContain(noDecisions.trimEnd());

    const original = title("feature/x") + noDecisions + "\n";
    writeFileSync(path, original);
    expect(call(cwd, 0, "init", ...branch)).toEqual(empty);
    expect(call(cwd, 0, "list", ...branch)).toEqual(empty);
    expect(call(cwd, 0, "check", ...branch)).toEqual(empty);
    expect(readFileSync(path, "utf8")).toBe(original);
    expect(call(cwd, 0, "path").path).not.toBe(path);
  }), programTestLimit);

test("[REQ-1511] a linked worktree shares its branch file with the main checkout, even after removal", () =>
  inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    git(cwd, "commit", "-q", "--allow-empty", "-m", "initial");
    const worktree = join(root, "linked");
    git(cwd, "worktree", "add", "-q", "-b", "feature/x", worktree);
    const path = call(worktree, 0, "path").path!;
    expect(call(cwd, 0, "path", "--branch", "feature/x")).toEqual({ path });
    expect(call(worktree, 0, "init")).toEqual({ path, none: true, entries: [] });
    git(cwd, "worktree", "remove", worktree);
    expect(readFileSync(path, "utf8")).toContain("No security decisions");
    expect(call(cwd, 0, "check", "--branch", "feature/x")).toEqual({ path, none: true, entries: [] });
  }), programTestLimit);

test("[REQ-1511][REQ-1543] refuses detached HEAD, bad branch and bad arguments", () =>
  inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    git(cwd, "commit", "-q", "--allow-empty", "-m", "initial");
    const path = call(cwd, 0, "path").path!;
    const original = call(cwd, 0, "init");
    const bytes = readFileSync(path, "utf8");
    for (const args of [
      ["path", "--branch", "../escape"],
      ["path", "--branch"],
      ["missing-verb"],
      ["check", "--unexpected"],
      ["approve", "--id", "S1=bad-digest"],
    ]) call(cwd, 1, ...args);
    expect(readFileSync(path, "utf8")).toBe(bytes);

    git(cwd, "checkout", "-q", "--detach");
    expect(call(cwd, 1, "path").error).toContain("no branch is checked out here; name one with --branch");
    expect(call(cwd, 0, "check", "--branch", "main")).toEqual(original);
  }), programTestLimit);

test("[REQ-1512] approval uses the normalized entry text and records both digests", () =>
  inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    const path = call(cwd, 0, "init").path!;
    const spaced = first.map((line, i) => line + (i % 2 === 0 ? "  " : "\t"));
    const digest = hash(first);
    const otherDigest = hash(second);
    writeFileSync(path, title() + entry(spaced) + "\n" + entry(second));

    const drafts = call(cwd, 0, "list");
    expect(drafts.path).toBe(path);
    expect(drafts.none).toBe(false);
    expect(drafts.entries?.map(({ id, title, digest, state }) => ({ id, title, digest, state }))).toEqual([
      { id: "S1", title: "Limit access", digest, state: "draft" },
      { id: "S2", title: "Limit data", digest: otherDigest, state: "draft" },
    ]);
    for (const line of first.slice(1)) expect(drafts.entries?.[0].text).toContain(line);
    expect(call(cwd, 3, "check")).toEqual(drafts);

    const approved = call(cwd, 0, "approve", "--id", `S1=${digest}`, "--id", `S2=${otherDigest}`);
    expect(approved.entries?.map((item) => item.state)).toEqual(["approved", "approved"]);
    expect(call(cwd, 0, "check")).toEqual(approved);
    const saved = readFileSync(path, "utf8");
    for (const line of [...first, ...second]) expect(saved).toContain(line);
    expect(saved).toContain(`Status: approved ${digest}`);
    expect(saved).toContain(`Status: approved ${otherDigest}`);
    expect(call(cwd, 0, "init")).toEqual(approved);
    expect(readFileSync(path, "utf8")).toBe(saved);
  }), programTestLimit);

test.each(first.map((line, i) => [line.split(":")[0], i] as const))(
  "[REQ-1512] changing %s invalidates approval and leaves a batch with one stale digest untouched",
  (_field, index) => inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    const path = call(cwd, 0, "init").path!;
    const digest = hash(first);
    const otherDigest = hash(second);
    writeFileSync(path, title() + entry(first) + entry(second));
    call(cwd, 0, "approve", "--id", `S1=${digest}`);
    const changed = [...first];
    changed[index] += " revised";
    const bytes = title() + entry(changed, `approved ${digest}`) + entry(second);
    writeFileSync(path, bytes);

    const current = hash(changed);
    const check = call(cwd, 3, "check");
    expect(check.entries?.map((item) => [item.state, item.digest])).toEqual([
      ["changed", current], ["draft", otherDigest],
    ]);
    const stale = call(cwd, 4, "approve", "--id", `S2=${otherDigest}`, "--id", `S1=${digest}`);
    expect(stale.path).toBe(path);
    expect(stale.error).toContain("the text of S1 does not have the digest given; nothing was written");
    expect(stale.stale?.map(({ id, why, digest }) => ({ id, why, digest }))).toEqual([
      { id: "S1", why: "changed", digest: current },
    ]);
    expect(readFileSync(path, "utf8")).toBe(bytes);

    const unknown = call(cwd, 4, "approve", "--id", `S2=${otherDigest}`, "--id", `S9=${otherDigest}`);
    expect(unknown.path).toBe(path);
    expect(unknown.error).toContain("S9 is not in the file; nothing was written");
    expect(unknown.stale?.map(({ id, why }) => ({ id, why }))).toEqual([{ id: "S9", why: "unknown" }]);
    expect(readFileSync(path, "utf8")).toBe(bytes);
    call(cwd, 0, "approve", "--id", `S1=${current}`, "--id", `S2=${otherDigest}`);
    expect(call(cwd, 0, "check").entries?.map((item) => item.state)).toEqual(["approved", "approved"]);
  }),
  programTestLimit,
);

test.each(["directory", "dangling leaf link", "dangling parent link", "file in place of parent"] as const)(
  "[REQ-1514] refuses a %s, but accepts a genuinely absent path",
  (obstruction) => inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    const branch = ["--branch", "feature/x"];
    const common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
    const path = join(common, "magus", "security", "feature", "x.md");
    const parent = dirname(path);
    const target = join(root, "no-target");
    const approve = ["approve", "--id", `S1=${hash(first)}`];
    const readers = [["list"], ["check"], approve];

    for (const args of readers) {
      const missing = call(cwd, 2, ...args, ...branch);
      expect(missing.path).toBe(path);
      expect(missing.error).toContain("there is no file for this branch");
    }

    const blocked = obstruction === "directory" || obstruction === "dangling leaf link" ? path : parent;
    mkdirSync(dirname(blocked), { recursive: true });
    if (obstruction === "directory") mkdirSync(blocked);
    else if (obstruction === "file in place of parent") writeFileSync(blocked, "keep this file");
    else symlinkSync(target, blocked);

    for (const args of [...readers, ["init"]]) {
      const refused = call(cwd, 1, ...args, ...branch);
      expect(refused.path).toBe(path);
      expect(refused.error).toBeTruthy();
      if (obstruction === "directory") expect(statSync(blocked).isDirectory()).toBe(true);
      else if (obstruction === "file in place of parent") expect(readFileSync(blocked, "utf8")).toBe("keep this file");
      else {
        expect(readlinkSync(blocked)).toBe(target);
        expect(existsSync(target)).toBe(false);
      }
    }

    if (obstruction === "directory") rmdirSync(blocked);
    else unlinkSync(blocked);
    expect(call(cwd, 0, "init", ...branch)).toEqual({ path, none: true, entries: [] });
    writeFileSync(path, title("feature/x") + entry(first));
    expect(call(cwd, 0, ...approve, ...branch).entries?.[0].state).toBe("approved");
    expect(call(cwd, 0, "check", ...branch).entries?.[0].state).toBe("approved");
  }),
  programTestLimit,
);

test("[REQ-1515] a same-named tag does not change the full checked-out branch", () =>
  inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    git(cwd, "commit", "-q", "--allow-empty", "-m", "initial");
    git(cwd, "checkout", "-q", "-b", "feature/x");
    const common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
    const path = join(common, "magus", "security", "feature", "x.md");
    expect(call(cwd, 0, "init")).toEqual({ path, none: true, entries: [] });

    git(cwd, "tag", "feature/x");
    expect(call(cwd, 0, "path")).toEqual({ path });
    expect(call(cwd, 0, "check")).toEqual({ path, none: true, entries: [] });
  }), programTestLimit);

test("[REQ-1515] HEAD on a tag ref cannot select a branch without an explicit name", () =>
  inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    git(cwd, "commit", "-q", "--allow-empty", "-m", "initial");
    const initialized = call(cwd, 0, "init");
    git(cwd, "tag", "main");
    git(cwd, "symbolic-ref", "HEAD", "refs/tags/main");
    expect(git(cwd, "symbolic-ref", "HEAD")).toBe("refs/tags/main");

    expect(call(cwd, 1, "path").error).toBe("no branch is checked out here; name one with --branch");
    expect(call(cwd, 0, "check", "--branch", "main")).toEqual(initialized);
  }), programTestLimit);

const malformed = [
  ["empty file", ""],
  ["title only", title()],
  ["duplicate empty notice", title() + noDecisions + noDecisions],
  ["empty notice with an entry", title() + noDecisions + "\n" + entry(first)],
  ["text before an entry", title() + "Unexpected text\n\n" + entry(first)],
  ["duplicate id", title() + entry(first) + entry(first)],
  ...first.slice(1).map((field): [string, string] => [
    `missing ${field.split(":")[0]}`, title() + entry(first.filter((line) => line !== field)),
  ]),
  ["missing Status", title() + first.join("\n") + "\n"],
  ["invalid Status", title() + entry(first, "approved bad-digest")],
] satisfies [string, string][];

test.each(malformed)(
  "[REQ-1513] refuses %s instead of treating it as nothing to approve",
  (_label, body) => inScratch((root) => {
    const cwd = scratchGit(root);
    initGit(cwd);
    const path = call(cwd, 0, "init").path!;
    expect(call(cwd, 0, "check")).toEqual({ path, none: true, entries: [] });
    writeFileSync(path, body);
    for (const args of [["list"], ["check"], ["init"], ["approve", "--id", `S1=${hash(first)}`]]) {
      expect(call(cwd, 1, ...args).path).toBe(path);
      expect(readFileSync(path, "utf8")).toBe(body);
    }
  }),
  programTestLimit,
);
