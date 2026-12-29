import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandbox } from "./lib/process-testdata";

const timeout = 60_000;
const defaultBranch = "main";
const sharedBranch = "work/join-parts";
const remoteRef = "refs/heads/" + sharedBranch;
const remoteTracking = "origin/" + sharedBranch;
const force = /(?:^|\s)(?:-f|--force(?:-with-lease)?)(?=$|\s|=)|(?:^|\s)\+/;

function instructions() {
  const skill = readFileSync(join(import.meta.dir, "..", "skills", "child", "SKILL.md"), "utf8");
  const section = skill.split(/^## Delivering into the ticket's branch\s*$/m)[1]?.split(/^## /m)[0];
  expect(section, "Child skill delivery section").toBeDefined();

  function numbered(label: string) {
    const marker = new RegExp(String.raw`^\s*\*\*${label}\*\*`, "mi");
    const block = section!.split(marker)[1]?.split(/^\s*\*\*\w/m)[0] ?? "";
    const rows = [...block.matchAll(/^\s*(\d+)\.\s+(.+)$/gm)];
    expect(rows.map(row => Number(row[1])), label + " steps").toEqual(
      rows.map((_, i) => i + 1),
    );
    return rows.map(row => row[2]!.trim());
  }

  const startRows = numbered("Start");
  const deliverRows = numbered("Deliver");
  for (const step of [...startRows, ...deliverRows]) {
    expect(step.replace(/[\x60'"]/g, ""), step).not.toMatch(force);
  }

  function step(rows: string[], command: string) {
    const matches = rows.filter(row => row === "\x60" + command + "\x60" || row.startsWith("\x60" + command + " "));
    expect(matches, command).toHaveLength(1);
    return matches[0]!;
  }

  const start = {
    status: step(startRows, "git status"),
    fetch: step(startRows, "git fetch"),
    log: step(startRows, "git log"),
    rebase: step(startRows, "git rebase"),
    verify: step(startRows, "git rev-parse"),
  };
  const deliver = {
    status: step(deliverRows, "git status"),
    fetch: step(deliverRows, "git fetch"),
    rebase: step(deliverRows, "git rebase"),
    push: step(deliverRows, "git push"),
  };
  const checks = deliverRows.filter(row =>
    !row.includes("\x60") && /\b(?:checks?|tests?|validation)\b.*\b(?:again|rerun)\b/i.test(row));
  expect(checks, "Run the checks again on the rebased result").toHaveLength(1);
  expect(startRows).toEqual([start.status, start.fetch, start.log, start.rebase, start.verify]);
  expect(deliverRows).toEqual([deliver.status, deliver.fetch, deliver.rebase, checks[0]!, deliver.push]);
  for (const status of [start.status, deliver.status]) expect(status).toBe("\x60git status --porcelain\x60");
  expect(section!.replace(/\s+/g, " "), "Nonempty delivery status requires action and a restart")
    .toMatch(/Line 1 prints something:[^]*?commit what belongs to your part, a new file too[^]*?Name any other file to your manager and wait\. Then start at 1\./i);
  const abort = section!.match(/\x60(git rebase --abort)\x60/)?.[1];
  expect(abort, "Child skill names how to abort an unresolved rebase").toBeDefined();
  return { start, deliver, abort: abort! };
}

function withRepo(use: (repo: ReturnType<typeof setupRepo>) => void) {
  const box = sandbox();
  try {
    use(setupRepo(box));
  } finally {
    box.cleanup();
  }
}

function setupRepo(box: ReturnType<typeof sandbox>) {
  const origin = join(box.root, "origin.git");
  const seed = join(box.root, "seed");
  const template = join(box.root, "empty-template");
  mkdirSync(template);
  mkdirSync(seed);
  const env = {
    ...box.env,
    GIT_ALLOW_PROTOCOL: "file",
    GIT_TEMPLATE_DIR: template,
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "Test Author",
    GIT_AUTHOR_EMAIL: "author@example.invalid",
    GIT_COMMITTER_NAME: "Test Committer",
    GIT_COMMITTER_EMAIL: "committer@example.invalid",
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "commit.gpgsign",
    GIT_CONFIG_VALUE_0: "false",
    GIT_CONFIG_KEY_1: "core.hooksPath",
    GIT_CONFIG_VALUE_1: template,
  };

  function run(cwd: string, argv: string[]) {
    const result = Bun.spawnSync(argv, { cwd, env: { ...env, PWD: cwd }, timeout: 20_000 });
    return { code: result.exitCode, out: result.stdout.toString().trim(), err: result.stderr.toString().trim() };
  }

  function ok(argv: string[], result: ReturnType<typeof run>) {
    expect(result.code, argv.join(" ") + "\n" + result.out + "\n" + result.err).toBe(0);
    return result.out;
  }

  function git(cwd: string, ...args: string[]) {
    const argv = ["git", ...args];
    return ok(argv, run(cwd, argv));
  }

  function commit(cwd: string, file: string, content: string, subject: string) {
    writeFileSync(join(cwd, file), content);
    git(cwd, "add", "--", file);
    git(cwd, "commit", "-m", subject);
    return git(cwd, "rev-parse", "HEAD");
  }

  // Run each documented plain command as one process, without a shell.
  function line(cwd: string, step: string, success = true) {
    const command = step.replace(/^\x60|\x60$/g, "")
      .replace(/<ticket branch>/g, sharedBranch)
      .replace(/<default>/g, defaultBranch);
    expect(command, "Use one plain Git command per step").toMatch(
      /^git (?:status|fetch|log|rebase|rev-parse|push)(?: [a-zA-Z0-9_/=.:^@-]+)+$/,
    );
    expect(command).not.toMatch(force);
    const argv = command.split(" ");
    if (argv[1] === "fetch" || argv[1] === "push") {
      expect(argv[2], "Use the temporary origin for remote operations").toBe("origin");
      expect(argv.slice(3).every(arg => !arg.startsWith("-")), "Remote operations take branch or refspec arguments only").toBe(true);
    }
    const result = run(cwd, argv);
    if (success) ok(argv, result);
    return result;
  }

  git(box.root, "init", "--bare", "--initial-branch=" + defaultBranch, origin);
  git(seed, "init", "--initial-branch=" + defaultBranch);
  git(seed, "remote", "add", "origin", origin);
  const base = commit(seed, "common.txt", "base\n", "Base");
  git(seed, "push", "origin", defaultBranch);
  const tip = () => git(origin, "rev-parse", remoteRef);
  const head = (cwd: string) => git(cwd, "rev-parse", "HEAD");

  function child(name: string) {
    const clone = join(box.root, name + "-checkout");
    const tree = join(box.root, name + "-worktree");
    git(box.root, "clone", origin, clone);
    git(clone, "worktree", "add", "-b", name, tree, defaultBranch);
    return tree;
  }

  function publish() {
    git(seed, "push", "origin", "HEAD:" + remoteRef);
  }

  function start(cwd: string, steps: ReturnType<typeof instructions>["start"], stopAt?: "status" | "log") {
    for (const stage of ["status", "fetch", "log", "rebase", "verify"] as const) {
      const step = steps[stage];
      const output = line(cwd, step).out;
      if (stage === stopAt) {
        expect(output, "Guard must report what prevents starting").not.toBe("");
        return output;
      }
      if (stage === "status" || stage === "log") expect(output, step).toBe("");
      if (stage === "verify") expect(output.split(/\s+/), step).toEqual([tip(), tip()]);
    }
    expect(head(cwd)).toBe(tip());
    return "";
  }

  function prepare(cwd: string, steps: ReturnType<typeof instructions>["deliver"], checks: () => void) {
    expect(line(cwd, steps.status).out).toBe("");
    line(cwd, steps.fetch);
    line(cwd, steps.rebase);
    checks();
  }

  return { origin, seed, base, git, commit, line, tip, head, child, publish, start, prepare };
}

test("[REQ-1603] Start excludes a newer default-branch commit", () => {
  const { start } = instructions();
  withRepo(repo => {
    repo.publish();
    const defaultOnly = repo.commit(repo.seed, "default.txt", "default only\n", "Default advances");
    repo.git(repo.seed, "push", "origin", defaultBranch);
    const child = repo.child("first");
    expect(repo.head(child)).toBe(defaultOnly);
    expect(repo.tip()).toBe(repo.base);
    repo.start(child, start);
    expect(repo.head(child)).toBe(repo.base);
    expect(repo.git(child, "ls-tree", "--name-only", "HEAD")).toBe("common.txt");
  });
}, timeout);

test("[REQ-1603] Start fetches and uses the newer shared branch", () => {
  const { start } = instructions();
  withRepo(repo => {
    const child = repo.child("first");
    const shared = repo.commit(repo.seed, "joined.txt", "shared work\n", "Shared branch advances");
    repo.publish();
    expect(repo.head(child)).toBe(repo.base);
    repo.start(child, start);
    expect(repo.head(child)).toBe(shared);
    expect(repo.git(child, "show", "HEAD:joined.txt")).toBe("shared work");
  });
}, timeout);

test("[REQ-1603] Start reports a modified file on line 1 without moving HEAD", () => {
  const { start } = instructions();
  withRepo(repo => {
    repo.publish();
    const child = repo.child("first");
    const before = repo.head(child);
    writeFileSync(join(child, "common.txt"), "unsaved to history\n");
    expect(repo.start(child, start, "status")).toContain("common.txt");
    expect(repo.head(child)).toBe(before);
    expect(readFileSync(join(child, "common.txt"), "utf8")).toBe("unsaved to history\n");
  });
}, timeout);

test("[REQ-1603] Start reports an existing local commit on line 3 without moving HEAD", () => {
  const { start } = instructions();
  withRepo(repo => {
    repo.publish();
    const child = repo.child("first");
    const local = repo.commit(child, "local.txt", "local work\n", "Work already present");
    expect(repo.start(child, start, "log")).toContain("Work already present");
    expect(repo.head(child)).toBe(local);
    expect(repo.tip()).toBe(repo.base);
  });
}, timeout);

test("[REQ-1603] Deliver retries a stale push and preserves both commits in linear history", () => {
  const { start, deliver } = instructions();
  withRepo(repo => {
    repo.publish();
    const first = repo.child("first");
    const second = repo.child("second");
    repo.start(first, start);
    repo.start(second, start);
    const firstCommit = repo.commit(first, "first.txt", "first change\n", "First change");
    const secondCommit = repo.commit(second, "second.txt", "second change\n", "Second change");

    const secondFileCheck = () => expect(repo.git(second, "show", "HEAD:second.txt")).toBe("second change");
    repo.prepare(first, deliver, () => {
      expect(repo.git(first, "show", "HEAD:first.txt")).toBe("first change");
    });
    repo.prepare(second, deliver, secondFileCheck);
    const push = deliver.push;
    repo.line(first, push);
    expect(repo.tip()).toBe(firstCommit);
    expect(repo.head(second)).toBe(secondCommit);

    const refused = repo.line(second, push, false);
    expect(refused.code, refused.err).not.toBe(0);
    expect(refused.err).toMatch(/\[rejected\][^\n]*(?:non-fast-forward|fetch first)/i);
    expect(repo.tip()).toBe(firstCommit);

    repo.prepare(second, deliver, () => {
      secondFileCheck();
      expect(repo.git(second, "show", "HEAD:first.txt")).toBe("first change");
      expect(repo.git(second, "rev-parse", remoteTracking)).toBe(firstCommit);
      expect(repo.tip()).toBe(firstCommit);
    });
    repo.line(second, push);
    const end = repo.tip();
    expect(end).toBe(repo.head(second));
    expect(repo.git(repo.origin, "rev-list", "--parents", repo.base + ".." + end)).toBe(
      end + " " + firstCommit + "\n" + firstCommit + " " + repo.base,
    );
    expect(repo.git(repo.origin, "log", "--reverse", "--format=%s", repo.base + ".." + end)).toBe(
      "First change\nSecond change",
    );
    for (const name of ["first", "second"]) {
      expect(repo.git(repo.origin, "show", end + ":" + name + ".txt")).toBe(name + " change");
    }
  });
}, timeout);

test("[REQ-1603] Deliver stops on a conflict; abort restores the child's commit without a push", () => {
  const { start, deliver, abort } = instructions();
  withRepo(repo => {
    repo.publish();
    const first = repo.child("first");
    const second = repo.child("second");
    repo.start(first, start);
    repo.start(second, start);
    const published = repo.commit(first, "common.txt", "first version\n", "First edit");
    const pending = repo.commit(second, "common.txt", "second version\n", "Second edit");
    repo.prepare(first, deliver, () => {
      expect(repo.git(first, "show", "HEAD:common.txt")).toBe("first version");
    });
    repo.line(first, deliver.push);
    expect(repo.tip()).toBe(published);

    expect(repo.line(second, deliver.status).out).toBe("");
    repo.line(second, deliver.fetch);
    const conflict = repo.line(second, deliver.rebase, false);
    expect(conflict.code, conflict.out + "\n" + conflict.err).not.toBe(0);
    expect(repo.git(second, "status", "--porcelain")).toBe("UU common.txt");
    expect(repo.tip()).toBe(published);
    repo.line(second, abort);
    expect(repo.head(second)).toBe(pending);
    expect(repo.git(second, "status", "--porcelain")).toBe("");
    expect(readFileSync(join(second, "common.txt"), "utf8")).toBe("second version\n");
    expect(repo.tip()).toBe(published);
    expect(repo.git(repo.origin, "show", published + ":common.txt")).toBe("first version");
  });
}, timeout);

test("[REQ-1603] Deliver reports an untracked file that rebase alone would accept", () => {
  const { start, deliver } = instructions();
  withRepo(repo => {
    repo.publish();
    const child = repo.child("first");
    repo.start(child, start);
    repo.commit(child, "finished.txt", "child work\n", "Child change");
    repo.commit(repo.seed, "upstream.txt", "upstream work\n", "Shared branch advances");
    repo.publish();
    const before = repo.tip();

    expect(repo.line(child, deliver.status).out).toBe("");
    writeFileSync(join(child, "untracked.txt"), "not committed\n");
    expect(repo.line(child, deliver.status).out).toBe("?? untracked.txt");

    // Bypass the status gate only to show what rebase alone misses.
    repo.line(child, deliver.fetch);
    repo.line(child, deliver.rebase);
    expect(repo.git(child, "rev-parse", "HEAD^")).toBe(before);
    expect(repo.line(child, deliver.status).out).toBe("?? untracked.txt");
    expect(repo.git(child, "ls-tree", "--name-only", "HEAD", "--", "untracked.txt")).toBe("");
    expect(repo.tip()).toBe(before);
  });
}, timeout);

test("[REQ-1603] Start and Deliver contain no force option or forced refspec", () => {
  instructions();
}, timeout);
