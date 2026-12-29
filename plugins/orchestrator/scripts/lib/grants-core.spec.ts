import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { devDeploy, devDeployOf, grantQuestion, labelsIn, notOffered, offersFor, plainCommand, pushRefusal, runnerConfig, settingsFor, unasked, workbookLine, type Grants } from "./grants-core";
import { filesOf } from "./grants-file";
import { gitCheckout, sandbox } from "./process-testdata";

const lines = { command: "deploy --env=dev", target: "dev", check: "where-deploys", files: "ops/config, ops/scripts" };
const deploy = { ...lines, files: ["ops/config", "ops/scripts"] };
const workbook = [
  "## Merge rule",
  "- Merging deploys production: no",
  "- Release branch: `staging-release`",
  ...Object.entries(lines).map(([key, value]) => "- Dev deploy " + key + ": `" + value + "`"),
].join("\n");

test("[REQ-1300] plain words preserve punctuation and assignments in arguments", () => {
  expect(plainCommand("./bin/deploy @scope/a%2B --env=dev foo:bar,baz +x_1")).toEqual([
    "./bin/deploy", "@scope/a%2B", "--env=dev", "foo:bar,baz", "+x_1",
  ]);
});

for (const command of ["", " deploy", "deploy ", "deploy  dev", "deploy\tdev", "deploy\ndev",
  "deploy 'dev'", 'deploy "dev"', "deploy $X", "A=b deploy", "deploy | check", "deploy > out",
  "deploy *", "deploy dev;check", "deploy $(check)", "deploy dev\\x"]) {
  test(`[REQ-1300] refuses non-plain command ${JSON.stringify(command)}`, () => {
    expect(plainCommand(command)).toBeNull();
  });
}

test("[REQ-1301] deploy proof takes a literal target argument or an equals suffix", () => {
  expect(devDeploy(lines)).toEqual({ ...deploy, words: ["deploy", "--env=dev"], checkWords: ["where-deploys"] });
  expect(devDeploy({ ...lines, command: "deploy dev" })?.words).toEqual(["deploy", "dev"]);
  expect(devDeploy({ ...lines, command: "deploy product-dev" })).toBeNull();
  expect(devDeploy({ ...lines, command: "dev deploy" })).toBeNull();
  expect(devDeploy({ ...lines, command: "make deploy" })).toBeNull();
});

for (const field of ["command", "target", "check", "files"] as const) {
  test(`[REQ-1301] refuses a missing ${field} line`, () => {
    expect(devDeploy({ ...lines, [field]: null })).toBeNull();
  });
}

test("[REQ-1301] refuses production words, unsafe commands and invalid file lists", () => {
  for (const command of ["deploy dev prod", "deploy-production dev", "deploy dev --fallback=live", "deploy dev | spy"]) {
    expect(devDeploy({ ...lines, command })).toBeNull();
  }
  for (const target of ["prod", "pre-production", "live.stage"]) {
    expect(devDeploy({ ...lines, target, command: "deploy --env=" + target })).toBeNull();
  }
  expect(devDeploy({ ...lines, check: "where-deploys | spy" })).toBeNull();
  for (const files of ["", "  ", "/ops/config", "../outside", "ops/../config", "ops/config, ../outside"]) {
    expect(devDeploy({ ...lines, files })).toBeNull();
  }
  expect(devDeploy({ ...lines, target: "product-dev", command: "deploy --env=product-dev" })?.target).toBe("product-dev");
});

test("[REQ-1302] default and explicit release branches refuse; fallback names are words", () => {
  for (const release of ["ship", "none", null]) expect(pushRefusal("main", "main", release)).not.toBeNull();
  expect(pushRefusal("ship", "main", "ship")).not.toBeNull();
  expect(pushRefusal("work/release", "main", "ship")).toBeNull();
  expect(pushRefusal("work/release", "main", "none")).toBeNull();
  for (const branch of ["prod", "ops/production", "ops-live", "v/release-candidate"]) {
    expect(pushRefusal(branch, "main", null)).not.toBeNull();
  }
  expect(pushRefusal("work/product", "main", null)).toBeNull();
});

test("[REQ-1100] distinguishes a canonical workbook field from an absent one", () => {
  const name = "Release branch";
  expect(workbookLine(workbook, name)).toEqual({ value: "staging-release" });
  expect(workbookLine("## Release\nThe Release branch is described in the merge section.", name)).toEqual({ value: null });
  expect(workbookLine(null, name)).toEqual({ value: null });
});

for (const line of [
  "* Release branch: prod", "+ Release branch: prod", "1. Release branch: prod",
  "Release branch: prod", "Release branch | prod", "Release branch = prod",
  "- Release branch: ``",
]) {
  test(`[REQ-1100] reports the noncanonical or empty workbook line ${line}`, () => {
    expect(workbookLine("## Merge rule\n" + line, "Release branch")).toMatchObject({
      problem: expect.stringContaining(line),
    });
    expect(workbookLine("## Merge rule\n- Release branch: prod", "Release branch")).toEqual({ value: "prod" });
  });
}

test("[REQ-1100] refuses a duplicate instead of picking either release branch", () => {
  const line = "- Release branch: duplicate";
  expect(workbookLine(workbook + "\n" + line, "Release branch")).toMatchObject({ problem: expect.any(String) });
  expect(workbookLine(workbook, "Release branch")).toEqual({ value: "staging-release" });
});

for (const fence of ["```", "~~~"]) {
  test(`[REQ-1100] ignores a ${fence} code fence, including a heading and malformed field`, () => {
    const example = fence + "markdown\n### Merge rules for this example\n| Release branches | prod |\n- Release branch: other\n" + fence;
    const section = "## Merge rule\n" + example + "\nThe Release branch: is described below.\n";
    expect(workbookLine(section, "Release branch")).toEqual({ value: null });
    expect(workbookLine(section + "- Release branch: work/ship", "Release branch")).toEqual({ value: "work/ship" });
  });
}

test("[REQ-1302] only the applicable powers are offered and deploy discloses its proof", () => {
  const ids = (text: string | null) => offersFor(text).map(o => o.id).sort();
  expect(ids(null)).toEqual(["push"]);
  expect(ids(workbook)).toEqual(["deploy-dev", "merge-own", "push"]);
  expect(ids(workbook.replace("production: no", "production: yes"))).toEqual(["deploy-dev", "push"]);
  expect(ids(workbook.replace(lines.check, "check | other"))).toEqual(["merge-own", "push"]);
  const offer = offersFor(workbook).find(o => o.id === "deploy-dev");
  expect(offer).toMatchObject({ id: "deploy-dev", label: "Deploy to dev", deploy });
  expect(offer?.description).toContain(lines.command);
  expect(offer?.description).toContain(lines.target);
  expect(offer?.description).toContain(lines.check);
  expect(offer?.description.trim()).toMatch(/ops\/config, ops\/scripts[.]?$/);
});

test("[REQ-1303] asks about this repository using exact labels, including None", () => {
  const repo = "/example/checkout";
  const question = grantQuestion(repo, offersFor(workbook)).questions;
  expect(question).toHaveLength(1);
  expect(question[0]?.question).toContain(repo);
  expect(question[0]?.multiSelect).toBe(true);
  const labels = question[0]!.options.map(o => o.label);
  expect([...labels].sort()).toEqual(["Deploy to dev", "Merge its own green PR", "None", "Push a branch"]);
  expect(labelsIn("Push a branch", labels)).toEqual(["Push a branch"]);
  expect(labelsIn("Deploy to dev, Push a branch", labels)).toEqual(["Deploy to dev", "Push a branch"]);
  expect(labelsIn("None", labels)).toEqual(["None"]);
  expect(labelsIn("Push a branch, looks good", labels)).toBeNull();
  expect(labelsIn("go ahead", labels)).toBeNull();
});

test("[REQ-1303] an answered power is not asked again unless its deploy proof changes", () => {
  const offers = offersFor(workbook);
  const state: Grants = { schema: 1, repo: "/example/checkout", grants: [],
    offered: offers.map(({ id, deploy }) => ({ id, deploy, at: 1 })) };
  expect(unasked(offers, null)).toEqual(offers);
  expect(unasked(offers, state)).toEqual([]);
  for (const [before, after] of [
    ["deploy --env=dev", "deploy dev"], ["target: `dev`", "target: `qa`"],
    ["where-deploys", "where-now"], ["ops/config,", "ops/stage,"],
  ]) {
    let next = workbook.replace(before!, after!);
    if (before!.startsWith("target:")) next = next.replace("--env=dev", "--env=qa");
    expect(unasked(offersFor(next), state).map(o => o.id)).toEqual(["deploy-dev"]);
  }
  expect(unasked(offers, { ...state, offered: state.offered.filter(o => o.id !== "merge-own") }).map(o => o.id)).toEqual(["merge-own"]);
});

test("[REQ-1303] settings allow one exact routine command for each held power", () => {
  const empty: Grants = { schema: 1, repo: "/example/checkout", offered: [], grants: [] };
  const root = "/example/orchestrator";
  expect(settingsFor(empty, root).permissions.allow).toEqual([]);
  for (const grant of offersFor(workbook)) {
    const allow = settingsFor({ ...empty, grants: [{
      id: grant.id, deploy: grant.deploy, at: 1, session: "manager", toolUseId: "tool-1",
    }] }, root).permissions.allow;
    expect(allow).toHaveLength(1);
    expect(allow[0]).toStartWith("Bash(");
    expect(allow[0]).not.toContain("*");
    expect(allow[0]).toContain(root + "/scripts/routine.ts");
    expect(allow[0]).toEndWith(" " + grant.id + ")");
  }
});

test("[REQ-1104] an invalid explicit deploy proof gives a reason rather than a deploy offer", () => {
  const bad = workbook.replace(lines.command, "deploy --env=qa");
  expect(devDeployOf(bad)).toEqual({ why: expect.any(String) });
  expect(notOffered(bad)).toContainEqual({ id: "deploy-dev", why: expect.stringMatching(/\S/) });
  expect(devDeployOf(workbook)).toMatchObject({ deploy });
  expect(notOffered(workbook)).toEqual([]);
});

for (const [command, allowed] of [
  ["csh ./deploy.sh dev", "./deploy.sh dev"],
  ["tcsh ./deploy.sh dev", "./deploy.sh dev"],
  ["su deployer ./deploy.sh dev", "./deploy.sh dev"],
  ["timeout 10 ./deploy.sh dev", "./deploy.sh dev"],
  ["env ./deploy.sh dev", "./deploy.sh dev"],
  ["sh -c deploy dev", "./deploy.sh dev"],
  ["bash -c deploy dev", "./deploy.sh dev"],
] as const) {
  test(`[REQ-1102] refuses ${command} but allows ${allowed}`, () => {
    const s = sandbox();
    try {
      const root = gitCheckout(s);
      const files = "deploy.sh, deploy.py, deploy.js, deploy.ts";
      for (const name of files.split(", ")) writeFileSync(join(root, name), "");
      expect(devDeploy({ ...lines, command, files }, filesOf(root))).toBeNull();
      expect(devDeploy({ ...lines, command: allowed, files }, filesOf(root))?.command).toBe(allowed);
    } finally { s.cleanup(); }
  });
}

test("[REQ-1103] Bun uses a listed repo entry file or an explicitly listed package.json", () => {
  const s = sandbox();
  try {
    const root = gitCheckout(s);
    mkdirSync(join(root, "ops"));
    writeFileSync(join(root, "ops", "deploy.ts"), "");
    writeFileSync(join(root, "package.json"), "{}");
    const fileOf = filesOf(root);
    const direct = { ...lines, command: "bun ops/deploy.ts dev", files: "ops/deploy.ts" };
    expect(devDeploy(direct)).toBeNull();
    expect(devDeploy(direct, fileOf)?.files).toEqual(["ops/deploy.ts"]);
    expect(devDeploy({ ...direct, files: "package.json" }, fileOf)).toBeNull();
    const script = { ...lines, command: "bun run deploy dev", files: "package.json" };
    expect(devDeploy(script, fileOf)?.files).toEqual(["package.json"]);
    expect(devDeploy({ ...script, files: "ops/deploy.ts" }, fileOf)).toBeNull();
  } finally { s.cleanup(); }
});

test("[REQ-1103] make requires every makefile whose name exists in the repo", () => {
  const names = ["GNUmakefile", "makefile", "Makefile"];
  const fileOf = (word: string) => names.includes(word) ? word : null;
  const inputs = { ...lines, command: "make dev", files: names.join(", ") };
  expect(devDeploy(inputs, fileOf)?.files).toEqual(names);
  for (const missing of names) {
    expect(devDeploy({ ...inputs, files: names.filter(n => n !== missing).join(", ") }, fileOf)).toBeNull();
  }
});

test("[REQ-1120] folder arguments require the folder in the deploy file list", () => {
  const s = sandbox();
  try {
    const root = gitCheckout(s);
    for (const name of ["ops", "dev", "ship"]) mkdirSync(join(root, name));
    const fileOf = filesOf(root);
    expect(fileOf("ops")).toBe("ops/");
    expect(fileOf("absent")).toBeNull();
    for (const [command, used] of [
      ["deploy dev ops", "ops"],
      ["deploy dev --config=ops", "ops"],
      ["deploy dev --config=base,ops", "ops"],
      ["deploy dev -Cops", "ops"],
      ["deploy ENV=dev", "dev"],
      ["deploy ship --env=dev", "ship"],
    ] as const) {
      const base = used === "dev" ? "unrelated" : "dev";
      expect({ command, proof: devDeploy({ ...lines, command, files: base }, fileOf) }).toEqual({ command, proof: null });
      const files = [base, used];
      expect(devDeploy({ ...lines, command, files: files.join(", ") }, fileOf)?.files).toEqual(files);
    }
  } finally { s.cleanup(); }
});

function workbookFor(input: typeof lines): string {
  return "## Merge rule\n" + Object.entries(input)
    .map(([name, value]) => "- Dev deploy " + name + ": `" + value + "`")
    .join("\n");
}

type RepoFileOf = (word: string) => string | null;

function expectDeployForm(field: "command" | "check", allowed: string, refused: string,
  files: string, reason: string | RegExp, fileOf?: RepoFileOf): void {
  const good = { ...lines, [field]: allowed, files };
  const bad = { ...lines, [field]: refused, files };
  const wordField = field === "command" ? "words" : "checkWords";
  expect(devDeploy(good, fileOf)?.[wordField]).toEqual(allowed.split(" "));
  expect(devDeployOf(workbookFor(good), fileOf)).toMatchObject({ deploy: { [field]: allowed } });
  expect(devDeploy(bad, fileOf)).toBeNull();
  const prefix = field === "command" ? "the command " : "the check ";
  const result = devDeployOf(workbookFor(bad), fileOf);
  expect(result).toHaveProperty("why");
  if ("why" in result) {
    expect(result.why).toStartWith(prefix);
    const why = result.why.slice(prefix.length);
    if (typeof reason === "string") expect(why).toBe(reason);
    else expect(why).toMatch(reason);
  }
}

const outsidePath = join(sep, "outside", "config");
const gluedPath = "-sC" + outsidePath;
const deployFields = ["command", "check"] as const;
const justRefusal = 'has to be "just <recipe> …", with no word that begins with "-" or holds a "/"';

for (const [runner, files] of [
  ["make", "Makefile"], ["gmake", "Makefile"], ["task", "Taskfile.yml"],
  ["go-task", "Taskfile.yml"], ["just", "justfile"],
] as const) {
  const allowed = runner + " deploy verify ENV=dev";
  for (const words of [
    ["--file", "deploy", "dev"],
    ["deploy", "--quiet", "dev"],
    ["-C", "infra", "deploy", "dev"],
    ["deploy", "--", "dev"],
    [gluedPath, "deploy", "dev"],
    ["ENV=dev"],
  ]) {
    const refused = [runner, ...words].join(" ");
    test(`[REQ-1380] ${runner} accepts a target and assignment but refuses ${refused}`, () => {
      for (const field of deployFields) {
        expectDeployForm(field, allowed, refused, files, runner === "just" ? justRefusal : /^has to be .*<target> NAME=value/);
      }
    });
  }
}

for (const refused of ["just infra/deploy dev", "just deploy ENV=dev CONFIG=infra/config"]) {
  test(`[REQ-1380] just refuses a slash in any word: ${refused}`, () => {
    for (const field of deployFields) {
      expectDeployForm(field, "just deploy ENV=dev CONFIG=config", refused, "justfile", justRefusal);
    }
  });
}

test("[REQ-1384] a listed nested makefile cannot stand in for a root makefile", () => {
  const names = new Set(["Makefile", "ops/Makefile"]);
  const fileOf = (word: string) => word === "ops" ? "ops/" : names.has(word) ? word : null;
  const input = { ...lines, command: "make ops dev", files: "ops, Makefile" };
  expect(devDeploy(input, fileOf)?.files).toEqual(["ops", "Makefile"]);
  expect(devDeploy({ ...input, files: "ops, ops/Makefile" }, fileOf)).toBeNull();
  expect(devDeploy({ ...input, files: "Makefile" }, fileOf)).toBeNull();
});

for (const [bad, ok] of [
  ["-C../x", "-Ca..b/x"], ["-sC../x", "-sCa..b/x"], ["--dir=ops/../x", "--dir=ops/a..b/x"],
] as const) {
  test(`[REQ-1122] refuses parent components but permits embedded dots in script arguments: ${bad}`, () => {
    const fileOf = (word: string) => word === "./deploy.sh" ? "deploy.sh" : null;
    for (const field of deployFields) {
      const input = { ...lines, files: "deploy.sh", [field]: "./deploy.sh dev " + ok };
      expect(devDeploy(input, fileOf)?.[field]).toBe(input[field]);
      expect(devDeploy({ ...input, [field]: "./deploy.sh dev " + bad }, fileOf)).toBeNull();
    }
  });
}

for (const [runner, file, option] of [
  ["python3", "deploy.py", "-m"], ["node", "deploy.js", "-e"],
  ["deno", "deploy.ts", "--quiet"], ["bun", "deploy.ts", "--no-env-file"],
] as const) {
  const files = [file, "tools/deploy", "run", "x", "-entry.ts"];
  const fileOf = (word: string) => files.includes(word) ? word : null;
  const allowed = `${runner} ${file} ${option} dev`;
  for (const scriptWords of [
    [option, file], ["--cwd", "infra", file], ["x"], ["-entry.ts"], ["missing.ts"],
    ...(runner === "bun" ? [] : [["run"]]),
  ]) {
    const refused = [runner, ...scriptWords, "dev"].join(" ");
    test(`[REQ-1382] ${runner} requires the script file first: ${refused}`, () => {
      for (const field of deployFields) {
        expectDeployForm(field, allowed, refused, files.join(", "),
          /has to name a script file of the repo right after/, fileOf);
      }
    });
  }
  test(`[REQ-1382] ${runner} accepts a repo script path with a slash or dot and passes later options to it`, () => {
    const inputs = { ...lines, command: allowed, files: files.join(", ") };
    expect(devDeploy(inputs, fileOf)?.command).toBe(allowed);
    expect(devDeploy({ ...inputs, command: `${runner} tools/deploy dev ${gluedPath}` }, fileOf)?.words)
      .toEqual([runner, "tools/deploy", "dev", gluedPath]);
    expect(devDeploy(inputs)).toBeNull();
    expect(devDeploy({ ...inputs, files: "tools/deploy" }, fileOf)).toBeNull();
  });
}

test("[REQ-1382] deno takes a script directly rather than a run verb", () => {
  const fileOf = (word: string) => ["run", "deploy.ts"].includes(word) ? word : null;
  for (const field of deployFields) {
    expectDeployForm(field, "deno deploy.ts dev", "deno run deploy.ts dev", "run, deploy.ts",
      /has to name a script file of the repo right after deno/, fileOf);
  }
});

test("[REQ-1382] the interpreter error explains where the script file goes", () => {
  const fileOf = (word: string) => word === "deploy.py" ? word : null;
  for (const field of deployFields) {
    expectDeployForm(field, "python3 deploy.py -m dev", "python3 -m deploy.py dev", "deploy.py",
      /^has to name a script file of the repo right after python3, not "-m".*"python3 <file>/, fileOf);
  }
});

for (const wrapper of ["setsid", "busybox", "sh", "bash"]) {
  test(`[REQ-1124] refuses the ${wrapper} wrapper and permits the script directly`, () => {
    const fileOf = (word: string) => word === "./deploy.sh" ? "deploy.sh" : null;
    const input = { ...lines, command: "./deploy.sh dev", files: "deploy.sh" };
    expect(devDeploy({ ...input, command: wrapper + " " + input.command }, fileOf)).toBeNull();
    expect(devDeploy(input, fileOf)?.command).toBe(input.command);
  });
}

for (const [fetcher, runner] of [["npx", "npm"], ["pnpx", "pnpm"], ["bunx", "bun"]] as const) {
  test(`[REQ-1383] ${fetcher} is refused because it can fetch code; ${runner} run is accepted`, () => {
    for (const field of deployFields) {
      expectDeployForm(field, `${runner} run deploy dev`, `${fetcher} deploy dev`, "package.json",
        "may fetch the code it runs: " + fetcher);
    }
  });
}

for (const runner of ["npm", "pnpm", "yarn", "bun"]) {
  const files = "package.json, x";
  const fileOf = (word: string) => ["package.json", "x"].includes(word) ? word : null;
  for (const [allowed, refused] of [
    ["run deploy dev", "--silent run deploy dev"],
    ["run deploy dev", "run --silent deploy dev"],
    ["run deploy -- --silent dev", "run deploy --silent dev"],
    ["run deploy -- --filter=web dev", "--filter=web run deploy dev"],
    ["run deploy -- --workspace=web dev", "run deploy --workspace=web dev"],
    [`run deploy -- ${gluedPath} dev`, `run deploy ${gluedPath} dev`],
    ["run deploy dev", "deploy dev"],
  ] as const) {
    test(`[REQ-1381] ${runner} accepts ${allowed} but refuses ${refused}`, () => {
      for (const field of deployFields) {
        const reason = runner === "bun" && !refused.startsWith("run ")
          ? /\S/ : /^has to be .*run <script>.*no word that begins with "-"/;
        expectDeployForm(field, `${runner} ${allowed}`, `${runner} ${refused}`, files, reason, fileOf);
      }
    });
  }
  test(`[REQ-1381] ${runner} run needs a script even in the check line`, () => {
    expectDeployForm("check", `${runner} run deploy`, `${runner} run`, files, /\S/, fileOf);
  });
  for (const script of ["exec", "x", "dlx"]) {
    test(`[REQ-1381] ${runner} accepts ${script} after run as a script name, not a fetch verb`, () => {
      for (const field of deployFields) {
        expectDeployForm(field, `${runner} run ${script} dev`, `${runner} ${script} dev`, files,
          /^(?!may fetch the code it runs: )\S/, fileOf);
      }
    });
  }
}

test("[REQ-1383] an external command needs a path in its own word or after equals", () => {
  const files = "infra";
  const fileOf = (word: string) => ["infra", "infra/dev"].includes(word) ? word + "/" : null;
  for (const field of deployFields) {
    expectDeployForm(field, "deploy dev -sC infra", "deploy dev " + gluedPath, files,
      "has a path glued to an option, which has to be a word of its own: " + gluedPath, fileOf);
    const input = { ...lines, files, [field]: "deploy dev -chdir=infra/dev" };
    expect(devDeploy(input, fileOf)?.[field]).toBe(input[field]);
    expect(devDeploy({ ...input, files: "other" }, fileOf)).toBeNull();
  }
});

test("[REQ-1383] a repo script can take a glued path in an argument", () => {
  const fileOf = (word: string) => word === "./deploy.sh" ? "deploy.sh" : null;
  for (const field of deployFields) {
    const input = { ...lines, files: "deploy.sh", [field]: "./deploy.sh dev " + gluedPath };
    expect(devDeploy(input, fileOf)?.[field]).toBe(input[field]);
    expect(devDeploy({ ...input, files: "other" }, fileOf)).toBeNull();
  }
});

test("[REQ-1384] file arguments after -- still need to be listed", () => {
  const fileOf = (word: string) => ["package.json", "ops/config"].includes(word) ? word : null;
  for (const field of deployFields) {
    const input = { ...lines, [field]: "npm run deploy dev -- --config=ops/config", files: "package.json, ops/config" };
    expect(devDeploy(input, fileOf)?.files).toEqual(["package.json", "ops/config"]);
    expect(devDeploy({ ...input, files: "package.json" }, fileOf)).toBeNull();
  }
});

test("[REQ-1384] runnerConfig names root config even when absent and excludes nested config", () => {
  for (const present of [false, true]) {
    const fileOf = (word: string) => {
      if (word === "ops") return "ops/";
      return ["package.json", "ops/.npmrc"].includes(word) || (present && word === ".npmrc") ? word : null;
    };
    const proof = devDeploy({ ...lines, command: "npm run deploy dev -- ops", files: "package.json, ops" }, fileOf);
    expect(proof?.files).toEqual(["package.json", "ops"]);
    const config = runnerConfig(proof!);
    expect(config).toContain(".npmrc");
    expect([...config].every((path: string) => !path.replace(/^\.\//, "").includes("/"))).toBe(true);
  }
});

const workbookFields = ["Merging deploys production", "Release branch", "Dev deploy command",
  "Dev deploy target", "Dev deploy check", "Dev deploy files"];
const workbookFieldsText = workbookFields.map(name => `- ${name}: example`).join("\n");
const canonicalWorkbook = "## Merge rule\n" + workbookFieldsText;

for (const [name, line] of [
  ["Release branch", "Release branch applies here"],
  ["Release branch", "- **Release branch**: other"],
  ["Release branch", "| Release branches | other |"],
  ["Release branch", "# Release branch: other"],
  ["Dev deploy command", "1. **Dev deploy commands**"],
  ["Dev deploy target", "| **Dev deploy targets** | other |"],
  ["Dev deploy check", "+ Dev deploy checks = other"],
  ["Dev deploy files", "* Dev deploy files | other"],
  ["Merging deploys production", "- **Merging deploys production:** yes"],
] as const) {
  test(`[REQ-1385] only ${name} reports the malformed field line ${line}`, () => {
    const expected = { problem: `the line "${line}" is not written as "- ${name}: <value>"` };
    expect(workbookLine("## Merge rule\n" + line, name)).toEqual(expected);
    expect(workbookLine(canonicalWorkbook + "\n" + line, name)).toEqual(expected);
    expect(workbookLine("## Other\n" + line + "\n" + canonicalWorkbook, name)).toEqual(expected);
    for (const other of workbookFields) {
      expect(workbookLine(canonicalWorkbook, other)).toEqual({ value: "example" });
      if (other !== name) expect(workbookLine(canonicalWorkbook + "\n" + line, other)).toEqual({ value: "example" });
    }
  });
}

for (const name of workbookFields) {
  test(`[REQ-1385] ${name} reports a canonical line in a different section`, () => {
    const line = `- ${name}: other`;
    const problem = { problem: `the line "${line}" does not stand in "## Merge rule"` };
    expect(workbookLine("## Other\n" + line, name)).toEqual(problem);
    expect(workbookLine("## Other\n" + line + "\n" + canonicalWorkbook, name)).toEqual(problem);
    expect(workbookLine(canonicalWorkbook + "\n## Other\n" + line, name)).toEqual(problem);
    expect(workbookLine(canonicalWorkbook, name)).toEqual({ value: "example" });
    for (const other of workbookFields.filter(field => field !== name)) {
      expect(workbookLine(canonicalWorkbook + "\n## Other\n" + line, other)).toEqual({ value: "example" });
    }
  });

  test(`[REQ-1126] ${name} reports an empty field value`, () => {
    const empty = "- " + name + ":";
    expect(workbookLine("## Merge rule\n" + empty, name)).toEqual({ problem: `the line "${empty}" has no value` });
    expect(workbookLine(canonicalWorkbook, name)).toEqual({ value: "example" });
  });
}

for (const heading of [
  "### Merge rule", "## merge rule", "## **Merge rule**", "## Merge rule:",
  "## 1. Merge rule", "## Merge rules", "## Merge rule for this project", "# Notes on merge rules",
  "Merge rule\n----------", "Project merge rules\n===================",
]) {
  test(`[REQ-1386] every workbook field reports the noncanonical heading ${JSON.stringify(heading)}`, () => {
    for (const name of workbookFields) {
      for (const source of [
        heading + "\n" + workbookFieldsText,
        heading + "\n" + canonicalWorkbook,
        canonicalWorkbook + "\n\n" + heading,
      ]) {
        if (heading.includes("\n")) {
          expect(workbookLine(source, name)).toEqual({
            problem: expect.stringMatching(/^the heading .* is not written as "## Merge rule"$/s),
          });
        } else {
          expect(workbookLine(source, name)).toEqual({
            problem: `the heading "${heading}" is not written as "## Merge rule"`,
          });
        }
      }
      expect(workbookLine(canonicalWorkbook, name)).toEqual({ value: "example" });
    }
  });
}

for (const [open, close] of [["- ```text", "```"], ["1. ~~~text", "~~~"]] as const) {
  test(`[REQ-1126] an unclosed fence after a list marker is a problem even outside the merge section: ${open}`, () => {
    const name = "Release branch";
    const good = "## Merge rule\n- Release branch: work/ship\n## Example\n";
    const example = open + "\n- Release branch: ignored\n";
    for (const workbook of [good + example, "## Example\n" + example + good]) {
      expect(workbookLine(workbook, name)).toMatchObject({
        problem: expect.stringMatching(/the code block that begins with .* has no end/),
      });
    }
    expect(workbookLine(good + example + "- " + close + "\n", name)).toHaveProperty("problem");
    expect(workbookLine(good + example + close + "\n", name)).toEqual({ value: "work/ship" });
    expect(workbookLine("## Example\n" + example + close + "\n" + good, name)).toEqual({ value: "work/ship" });
  });
}

