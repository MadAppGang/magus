/**
 * verify-current.ts — whether a `verify.json` still speaks for the run and the project tree.
 *
 * `verify.ts --check-current` and `design-link.ts prepublish` share these checks, so a
 * publish is refused for exactly the reasons a stale verification is.
 *
 * The seal: every time `verify.ts` writes a document it also writes a seal outside the run
 * directory (`<cache>/magus/designer/verify/<hash of the document path>.json`) holding the
 * sha256 of the document's exact bytes and the content hash of every project file
 * verification reads, taken before measuring began. A document whose bytes differ from its
 * seal was not written by `verify.ts`; a file whose hash differs, or that appeared or
 * disappeared, changed after verification looked at it.
 *
 * What the seal guards against: a document edited by hand or by an agent after `verify.ts`
 * wrote it, and a project that moved since. It is an unkeyed hash in a directory the same user
 * can write, so an agent that deliberately recomputes both the document and its seal is not
 * stopped by it; that is out of its scope.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { RULES, rulesSha } from "./rules.ts";
import { expectedVerdict, fingerprintLines, type DesignerConfig, type VerifyDocument } from "./schema.ts";
import { listFiles } from "./scan.ts";

export interface VerifySeal {
  schema: "designer.verify-seal/1";
  /** The absolute path of the document this seal speaks for. */
  document: string;
  /** sha256 of the document's exact bytes. */
  documentSha256: string;
  /** The project the file hashes were taken in, absolute. */
  projectDir: string;
  /** Project-relative path → sha256 of every file verification reads, before measuring. */
  files: Record<string, string>;
}

function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Where the seal of the document at `verifyFile` lives. */
export function sealPath(verifyFile: string, env: NodeJS.ProcessEnv = process.env): string {
  const cache = env.XDG_CACHE_HOME !== undefined && env.XDG_CACHE_HOME !== "" ? env.XDG_CACHE_HOME : join(homedir(), ".cache");
  return join(cache, "magus", "designer", "verify", `${sha256(resolve(verifyFile)).slice(0, 24)}.json`);
}

/**
 * Root-level files that decide how the project renders and builds: every tsconfig at the root
 * (import resolution, including the `tsconfig.app.json` a root config references or extends),
 * the Vite, PostCSS and Tailwind configs, and the lockfile that pins the resolved dependencies.
 */
const BUILD_INPUTS = ["tsconfig*.json", "jsconfig.json", "vite.config.*", "postcss.config.*", "tailwind.config.*", "bun.lock", "bun.lockb", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"];

/**
 * Project files verification reads — the app, library and chart globs, the theme, the Storybook
 * config, designer's own project files, and the project files that decide how those are read
 * and rendered: `components.json` (registry approval), `package.json` and `BUILD_INPUTS`.
 */
export function verifiedFiles(dir: string, config: DesignerConfig): string[] {
  const globs = [...config.app.globs, ...config.exempt, ...config.charts, `${config.storybook.configDir}/*`, ...BUILD_INPUTS];
  const explicit = [config.theme, ".claude/designer.json", ".claude/designer-expect.json", config.links, "components.json", "package.json"];
  return [...new Set([...listFiles(dir, globs), ...explicit.filter((f) => existsSync(join(dir, f)))])].sort();
}

/** The content hash of every file verification reads. */
export function projectSnapshot(dir: string, config: DesignerConfig): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of verifiedFiles(dir, config)) {
    try {
      out[f] = sha256(readFileSync(join(dir, f)));
    } catch {
      // Gone between the listing and the read: absent from the snapshot, so it reads as changed later.
    }
  }
  return out;
}

/** Writes the seal for the document just written at `verifyFile`. */
export function writeSeal(verifyFile: string, projectDir: string, files: Record<string, string>): void {
  const seal: VerifySeal = {
    schema: "designer.verify-seal/1",
    document: resolve(verifyFile),
    documentSha256: sha256(readFileSync(verifyFile)),
    projectDir: resolve(projectDir),
    files,
  };
  const path = sealPath(verifyFile);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(seal, null, 2)}\n`);
  renameSync(tmp, path);
}

/** The seal of `verifyFile`, or why there is none to trust. */
export function readSeal(verifyFile: string): VerifySeal | string {
  const path = sealPath(verifyFile);
  if (!existsSync(path)) return "unsealed: verify.ts did not write this document";
  let seal: Partial<VerifySeal>;
  try {
    seal = JSON.parse(readFileSync(path, "utf8")) as Partial<VerifySeal>;
  } catch (e) {
    return `unsealed: the seal is unreadable (${(e as Error).message})`;
  }
  if (seal.schema !== "designer.verify-seal/1" || typeof seal.documentSha256 !== "string" || typeof seal.projectDir !== "string" || typeof seal.files !== "object" || seal.files === null) {
    return "unsealed: the seal is not a designer.verify-seal/1 document";
  }
  if (seal.document !== resolve(verifyFile)) return `unsealed: the seal speaks for ${String(seal.document)}`;
  return seal as VerifySeal;
}

/**
 * Why `doc` is not this iteration's annotated document under the current rules and run, or is
 * not the document `verify.ts` wrote; empty when it is.
 */
export function staleReasons(doc: VerifyDocument, iteration: string, run: string, verifyFile: string): string[] {
  const reasons: string[] = [];
  if (doc.iteration !== iteration) reasons.push(`stale: iteration ${doc.iteration}, expected ${iteration}`);
  if (!doc.annotated) reasons.push("unannotated: the verifier did not run --annotate");
  if (doc.rulesSha !== rulesSha()) reasons.push("measured under different rules");
  if (resolve(doc.baseline) !== resolve(run)) reasons.push(`foreign: baseline ${doc.baseline} is not this run (${resolve(run)})`);
  reasons.push(...integrityReasons(doc, verifyFile));
  return reasons;
}

/** Whether the document is internally consistent and its bytes are the ones `verify.ts` sealed. */
function integrityReasons(doc: VerifyDocument, verifyFile: string): string[] {
  const reasons: string[] = [];
  if (doc.fingerprint !== sha256(fingerprintLines(doc.findings).join("\n"))) reasons.push("forged: the fingerprint does not match the findings");
  if (doc.verdict !== expectedVerdict(doc)) reasons.push(`forged: verdict ${doc.verdict} does not follow from the findings`);
  for (const f of doc.findings) {
    if (f.status !== "cleared") continue;
    const rule = RULES[f.rule];
    if (rule === undefined || rule.clearable === null) reasons.push(`forged: ${f.id} (${f.rule}) is cleared, and no verifier may clear it`);
    else if (f.cleared?.evidence.kind !== rule.clearable.evidence) reasons.push(`forged: ${f.id} (${f.rule}) is cleared without ${rule.clearable.evidence} evidence`);
  }
  const seal = readSeal(verifyFile);
  if (typeof seal === "string") reasons.push(seal);
  else if (existsSync(verifyFile) && seal.documentSha256 !== sha256(readFileSync(verifyFile))) reasons.push("edited: the document changed after verify.ts wrote it");
  return reasons;
}

/**
 * Project files that changed since verification measured: edited, added or deleted against the
 * hashes sealed before measuring began. Project-relative, sorted. Without a seal every verified
 * file is reported, since nothing says what was measured.
 */
export function filesChangedSince(dir: string, config: DesignerConfig, verifyFile: string): string[] {
  const seal = readSeal(verifyFile);
  const now = projectSnapshot(dir, config);
  if (typeof seal === "string") return Object.keys(now).sort();
  return snapshotDiff(seal.files, now);
}

/** Files edited, added or deleted between two snapshots; project-relative, sorted. */
export function snapshotDiff(before: Record<string, string>, after: Record<string, string>): string[] {
  const changed = new Set<string>();
  for (const [f, h] of Object.entries(after)) if (before[f] !== h) changed.add(f);
  for (const f of Object.keys(before)) if (!(f in after)) changed.add(f);
  return [...changed].sort();
}
