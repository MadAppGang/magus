/**
 * io.ts — the ONE injected IO surface of the setup CLI.
 *
 * Every file write, process, fetch and line of output goes through `SetupIo`, so a test
 * can run any subcommand against a temp HOME with a fake that throws on `run` and prove
 * nothing was installed. The read half is `CheckIo` from `mcp/setup/check.ts`, shared
 * with the SessionStart hook and the MCP server.
 *
 * Processes run with NO SHELL: `spawn(argv[0], argv.slice(1))`. An install command is
 * data from the catalog, never a string a shell gets to reinterpret, and nothing here
 * pipes a download into an interpreter.
 */

import {
  closeSync,
  fchmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";

import type { IndexDescriptor, IndexSource, IndexState } from "../../mcp/core/index-descriptor";
import type { InheritOutcome } from "../../mcp/core/worktree";
import type { CheckIo, RunOptions, RunResult } from "../../mcp/setup/check";
import { makeNodeCheckIo } from "../../mcp/setup/node-io";
import type { InheritInput } from "../../mcp/worktree/inherit";
import { acquireLockFile } from "../../mcp/worktree/lock";
import type { RebuildInput } from "../../mcp/worktree/rebuild";
import {
  makeMcpClient,
  type McpClient,
  type McpClientOptions,
  type McpClientSpec,
} from "../../mcp/transport/mcp-stdio-client";
import { runProcess } from "../../mcp/transport/run-process";

export type EntryKind = "missing" | "file" | "directory" | "symlink" | "other";

/** What `lstat` says about a path, without following a symlink. */
export interface EntryInfo {
  type: "file" | "directory" | "symlink" | "socket" | "fifo" | "other";
  uid: number;
  /** Permission bits only (`mode & 0o7777`). */
  mode: number;
  /** `<dev>:<ino>`, exact (from a bigint stat): which object the name pointed at. */
  id: string;
}

/** Where a subcommand acts. Resolved once by `setup.ts`, passed to every handler. */
export interface SetupContext {
  /** This plugin's root: the directory holding `scripts/`, `mcp/`, `assets/`. */
  pluginRoot: string;
  projectDir: string;
  home: string;
}

export interface SetupIo extends CheckIo {
  run(argv: readonly string[], opts: RunOptions): Promise<RunResult>;
  fetchText(url: string, timeoutMs: number): Promise<string | undefined>;
  cwd(): string;
  /** The runtime executing this script, used to start the plugin's own MCP server. */
  execPath: string;
  stdout(text: string): void;
  stderr(text: string): void;
  /** What is at `path` itself, NOT following a symlink. */
  lstatKind(path: string): EntryKind;
  /** Permission bits of the file `path` resolves to, or undefined. */
  modeOf(path: string): number | undefined;
  mkdirp(dir: string): void;
  /** Creates `path` exclusively (fails if it exists), writes `data`, sets `mode` exactly. */
  writeNew(path: string, data: string | Uint8Array, mode: number): void;
  /** Appends `data` to `path` in one O_APPEND write, creating it with mode 0o644 when
   *  missing. Never rewrites the bytes already there. */
  appendFile(path: string, data: string): void;
  rename(from: string, to: string): void;
  /** A hard link `to` → `from`'s inode. Throws (code `EEXIST`) when `to` exists: unlike
   *  `rename`, it never replaces anything, which is what makes it a safe "create". */
  link(from: string, to: string): void;
  /** Removes the name `path` (never a directory). Throws, with the errno code, when it
   *  cannot: unlike `removeQuietly`, the caller reports the failure. */
  unlink(path: string): void;
  /** Never throws: a temp file that is already gone is the outcome wanted. */
  removeQuietly(path: string): void;
  /** A suffix unique enough for a temp file name in a shared directory. */
  uniqueSuffix(): string;
  /** An MCP client over stdio. `verify` starts the plugin's own server through it. */
  connect(spec: McpClientSpec, opts: McpClientOptions): McpClient;
  /** `lstat` of `path`; undefined when it does not exist or cannot be read. Never throws.
   *  The settings writer and `remove-rg-shim` compare `id`s to tell whether a name still
   *  points at the object they read. */
  lstatInfo(path: string): EntryInfo | undefined;
  /** ms; `index` measures its one deadline with it. */
  now(): number;
  /** An exclusive lock file (`mcp/worktree/lock.ts`): polls until `waitMs`, reclaims one older than `staleMs`. */
  acquireLock(
    path: string,
    o: { staleMs: number; waitMs: number },
  ): Promise<{ ok: true; release(): Promise<void> } | { ok: false }>;
  /** Copy the main checkout's index into this worktree: the start hook's use case. Never rejects. */
  inheritIndex(input: InheritInput): Promise<InheritOutcome>;
  /** Build this worktree's own index: the start hook's use case for a `rebuild` descriptor. Never rejects. */
  rebuildIndex(input: RebuildInput): Promise<InheritOutcome>;
  /** What a copyable index at `projectDir` records (read-only); `complete: false` on any doubt. */
  inspectIndex(projectDir: string, descriptor: CopyDescriptor): Promise<IndexState>;
}

export type CopyDescriptor = Extract<IndexDescriptor, { worktrees: "copy" }>;

export function makeNodeSetupIo(env: Readonly<Record<string, string | undefined>> = process.env): SetupIo {
  const read = makeNodeCheckIo(env);
  let counter = 0;

  return {
    ...read,
    run(argv: readonly string[], opts: RunOptions): Promise<RunResult> {
      return runProcess(argv, opts, env);
    },
    async fetchText(url: string, timeoutMs: number): Promise<string | undefined> {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
        return response.ok ? await response.text() : undefined;
      } catch {
        return undefined;
      }
    },
    cwd: () => process.cwd(),
    execPath: process.execPath,
    stdout(text: string): void {
      process.stdout.write(text);
    },
    stderr(text: string): void {
      process.stderr.write(text);
    },
    lstatKind(path: string): EntryKind {
      try {
        const stats = lstatSync(path);
        if (stats.isSymbolicLink()) return "symlink";
        if (stats.isFile()) return "file";
        if (stats.isDirectory()) return "directory";
        return "other";
      } catch {
        return "missing";
      }
    },
    modeOf(path: string): number | undefined {
      try {
        return statSync(path).mode & 0o7777;
      } catch {
        return undefined;
      }
    },
    mkdirp(dir: string): void {
      mkdirSync(dir, { recursive: true });
    },
    writeNew(path: string, data: string | Uint8Array, mode: number): void {
      const fd = openSync(path, "wx", mode);
      try {
        const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
        let offset = 0;
        while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
        // The umask applies to openSync's mode; the copied mode must hold exactly.
        fchmodSync(fd, mode);
      } finally {
        closeSync(fd);
      }
    },
    appendFile(path: string, data: string): void {
      const fd = openSync(path, "a", 0o644);
      try {
        const bytes = Buffer.from(data, "utf8");
        let offset = 0;
        while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
      } finally {
        closeSync(fd);
      }
    },
    rename(from: string, to: string): void {
      renameSync(from, to);
    },
    link(from: string, to: string): void {
      linkSync(from, to);
    },
    unlink(path: string): void {
      unlinkSync(path);
    },
    removeQuietly(path: string): void {
      try {
        unlinkSync(path);
      } catch {
        // Already gone.
      }
    },
    uniqueSuffix(): string {
      counter += 1;
      return `${process.pid}.${Date.now().toString(36)}.${counter}`;
    },
    connect(spec: McpClientSpec, opts: McpClientOptions): McpClient {
      return makeMcpClient(spec, opts);
    },
    lstatInfo(path: string): EntryInfo | undefined {
      try {
        const stats = lstatSync(path, { bigint: true });
        let type: EntryInfo["type"] = "other";
        if (stats.isSymbolicLink()) type = "symlink";
        else if (stats.isFile()) type = "file";
        else if (stats.isDirectory()) type = "directory";
        else if (stats.isSocket()) type = "socket";
        else if (stats.isFIFO()) type = "fifo";
        return { type, uid: Number(stats.uid), mode: Number(stats.mode & 0o7777n), id: `${stats.dev}:${stats.ino}` };
      } catch {
        return undefined;
      }
    },
    now: () => Date.now(),
    acquireLock(path: string, o: { staleMs: number; waitMs: number }) {
      return acquireLockFile(path, o);
    },
    // The worktree modules load SQLite; imported here, on use, so `status` and `configure`
    // never load them.
    async inheritIndex(input: InheritInput): Promise<InheritOutcome> {
      const [{ inheritWorktreeIndex }, { makeNodeWorktreeIo }] = await Promise.all([
        import("../../mcp/worktree/inherit"),
        import("../../mcp/worktree/node-io"),
      ]);
      return inheritWorktreeIndex(input, makeNodeWorktreeIo(env));
    },
    async rebuildIndex(input: RebuildInput): Promise<InheritOutcome> {
      const [{ rebuildWorktreeIndex }, { makeNodeWorktreeIo }] = await Promise.all([
        import("../../mcp/worktree/rebuild"),
        import("../../mcp/worktree/node-io"),
      ]);
      return rebuildWorktreeIndex(input, makeNodeWorktreeIo(env));
    },
    async inspectIndex(projectDir: string, descriptor: CopyDescriptor): Promise<IndexState> {
      let source: IndexSource | undefined;
      try {
        const { makeNodeWorktreeIo } = await import("../../mcp/worktree/node-io");
        source = makeNodeWorktreeIo(env).openIndexSource(projectDir);
        return descriptor.copy.inspect(source);
      } catch {
        return { complete: false };
      } finally {
        try {
          source?.close();
        } catch {
          // Already closed.
        }
      }
    },
  };
}
