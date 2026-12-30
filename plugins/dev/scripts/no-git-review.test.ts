import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inScratch } from "../gate-program-test-support.ts";

const review = join(import.meta.dir, "../skills/core/team-gate/code-review.md");

function listBlock(): string {
  const markdown = readFileSync(review, "utf8").replace(/\r\n/g, "\n");
  const heading = /^### With no git repo[ \t]*$/m.exec(markdown);
  if (!heading) throw new Error("Missing the 'With no git repo' section in code-review.md");
  const rest = markdown.slice(heading.index + heading[0].length);
  const blocks: string[] = [];
  for (const match of rest.matchAll(/^[ \t]*(\x60{3,}|~{3,})[^\n]*\n([\s\S]*?)^[ \t]*\1[ \t]*$|^#{1,3}[ \t]+/gm)) {
    const block = match[2];
    if (block === undefined) break;
    if (block.includes("files.txt") && ["FILES", "REPO", "GATE_DIR"].every((name) =>
      new RegExp("\\$(?:\\{" + name + "\\}|" + name + "\\b)").test(block))) {
      blocks.push(block);
    }
  }
  expect(blocks, "Expected one shell block that writes files.txt using FILES, REPO and GATE_DIR").toHaveLength(1);
  return blocks[0];
}

function runListBlock(shell: string, root: string, repo: string, files: string): string[] {
  const listPath = join(root, "input files.txt");
  const gate = join(root, "review output");
  mkdirSync(gate);
  writeFileSync(listPath, files);

  const result = spawnSync(shell, ["-c", listBlock()], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: root, LC_ALL: "C", FILES: listPath, REPO: repo, GATE_DIR: gate },
    encoding: "utf8",
    timeout: 10_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);

  const [explanation, ...rows] = readFileSync(join(gate, "files.txt"), "utf8").split("\n");
  expect(explanation.trim()).not.toBe("");
  expect(explanation).not.toMatch(/^(?:\d+\s+\d+\s+|deleted: )/);
  if (rows.at(-1) === "") rows.pop();
  return rows;
}

function checksum(path: string): string {
  const result = spawnSync("cksum", [path], { encoding: "utf8", timeout: 10_000 });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trimEnd();
}

for (const shell of ["bash", "zsh"]) {
  // Bash is required. Zsh is tested wherever it is installed.
  const shellTest = test.skipIf(shell === "zsh" && !Bun.which(shell));

  shellTest("[REQ-8153] " + shell + " lists each file once, with checksums or deletion rows", () =>
    inScratch((scratch) => {
      const root = realpathSync(scratch);
      const repo = join(root, "project root");
      mkdirSync(repo);
      const relative = "relative file.txt";
      const absolute = join(repo, "absolute file.txt");
      const missingRelative = "missing relative.txt";
      const missingAbsolute = join(repo, "missing absolute.txt");
      const last = "last file.txt";
      writeFileSync(join(repo, relative), "first\n");
      writeFileSync(absolute, "second\nwith another line\n");
      writeFileSync(join(repo, last), "third");
      const files = ["", relative, absolute, "", missingRelative, relative, missingAbsolute, last].join("\n");

      const rows = runListBlock(shell, root, repo, files);

      expect(rows.sort()).toEqual([
        checksum(join(repo, relative)),
        checksum(absolute),
        "deleted: " + join(repo, missingRelative),
        "deleted: " + missingAbsolute,
        checksum(join(repo, last)),
      ].sort());
    }), 30_000);

  shellTest("[REQ-8153] " + shell + " writes no file rows for an empty list", () =>
    inScratch((root) => {
      const repo = join(root, "project");
      mkdirSync(repo);

      expect(runListBlock(shell, root, repo, "")).toEqual([]);
    }), 30_000);
}
