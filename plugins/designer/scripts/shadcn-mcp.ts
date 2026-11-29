#!/usr/bin/env bun
/**
 * shadcn-mcp.ts — the `.mcp.json` launcher for the shadcn MCP server.
 *
 * When the project (`CLAUDE_PROJECT_DIR`, else the working directory) has a `components.json`,
 * this process runs the pinned shadcn CLI's `mcp` command from the dependency location
 * `doctor.ts` accepts, as `process.execPath <shadcn>/dist/index.js mcp` (the `.bin` link's
 * shebang needs `node`, and only `bun` is declared). stdin goes to the child; the child's stdout
 * comes straight back, so stdout carries only the server's JSON-RPC frames; its stderr goes to
 * stderr.
 *
 * Without `components.json`, or without the pinned binary, it serves a stdio MCP server with no
 * tools (initialize, `tools/list` → `[]`) and logs the reason to stderr, so the session stays
 * healthy. It writes nothing to stdout itself except those frames.
 *
 * Dependency-free: it imports no package and nothing that could print to stdout.
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const PLUGIN_ROOT = resolve(import.meta.dir, "..");

function warn(message: string): void {
  process.stderr.write(`designer shadcn-mcp: ${message}\n`);
}

function pinnedVersion(): string | null {
  try {
    const data = JSON.parse(readFileSync(join(PLUGIN_ROOT, "data", "registries.json"), "utf8")) as { cli?: { version?: unknown } };
    return typeof data.cli?.version === "string" ? data.cli.version : null;
  } catch {
    return null;
  }
}

/** The plugin data directory, as `lib/deps.ts` derives it (kept in step by hand: this file imports nothing). */
function dataDir(): string | null {
  const env = process.env.CLAUDE_PLUGIN_DATA;
  if (env !== undefined && env.trim() !== "") return resolve(env);
  const version = PLUGIN_ROOT;
  const plugin = dirname(version);
  const marketplace = dirname(plugin);
  const cache = dirname(marketplace);
  if (basename(cache) !== "cache") return null;
  return join(dirname(cache), "data", `${basename(plugin)}-${basename(marketplace)}`.replace(/[^A-Za-z0-9._-]/g, "-"));
}

/** `shadcn/dist/index.js` at the pinned version: the plugin root first, then the data directory's install. */
function shadcnEntry(version: string): { entry: string } | { reason: string } {
  const dirs = [PLUGIN_ROOT];
  const data = dataDir();
  if (data !== null && existsSync(join(PLUGIN_ROOT, "bun.lock"))) {
    const sha = createHash("sha256").update(readFileSync(join(PLUGIN_ROOT, "bun.lock"))).digest("hex").slice(0, 16);
    dirs.push(join(data, "deps", sha));
  }
  const seen: string[] = [];
  for (const dir of dirs) {
    const pkg = join(dir, "node_modules", "shadcn", "package.json");
    if (!existsSync(pkg)) continue;
    try {
      const meta = JSON.parse(readFileSync(pkg, "utf8")) as { version?: string; bin?: string | Record<string, string> };
      seen.push(`${meta.version ?? "?"} in ${dir}`);
      if (meta.version !== version) continue;
      const bin = typeof meta.bin === "string" ? meta.bin : (meta.bin?.shadcn ?? "./dist/index.js");
      const entry = join(dirname(pkg), bin);
      if (existsSync(entry)) return { entry };
    } catch {
      seen.push(`unreadable ${pkg}`);
    }
  }
  return { reason: seen.length === 0 ? `shadcn ${version} is not installed (run bun "${join(PLUGIN_ROOT, "scripts", "doctor.ts")}" --fix)` : `shadcn ${version} not found (found ${seen.join(", ")})` };
}

/** A stdio MCP server with no tools: newline-delimited JSON-RPC 2.0, as Claude Code speaks it. */
function serveNoTools(reason: string): void {
  warn(`serving no tools: ${reason}`);
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const reply = (id: unknown, body: { result: unknown } | { error: { code: number; message: string } }) => {
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...body })}\n`);
  };
  rl.on("line", (line) => {
    if (line.trim() === "") return;
    let msg: { id?: unknown; method?: unknown; params?: { protocolVersion?: unknown } };
    try {
      msg = JSON.parse(line) as typeof msg;
    } catch {
      reply(null, { error: { code: -32700, message: "parse error" } });
      return;
    }
    const hasId = msg.id !== undefined && msg.id !== null;
    switch (msg.method) {
      case "initialize":
        reply(msg.id, {
          result: {
            protocolVersion: typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "2025-06-18",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "shadcn (designer: inactive)", version: pinnedVersion() ?? "unknown" },
            instructions: `No shadcn tools in this session: ${reason}`,
          },
        });
        return;
      case "tools/list":
        reply(msg.id, { result: { tools: [] } });
        return;
      case "ping":
        reply(msg.id, { result: {} });
        return;
      default:
        if (hasId) reply(msg.id, { error: { code: -32601, message: `method not found: ${String(msg.method)}` } });
    }
  });
  rl.on("close", () => process.exit(0));
}

function main(): void {
  const project = resolve(process.env.CLAUDE_PROJECT_DIR !== undefined && process.env.CLAUDE_PROJECT_DIR !== "" ? process.env.CLAUDE_PROJECT_DIR : process.cwd());
  if (!existsSync(join(project, "components.json"))) {
    serveNoTools(`${project} has no components.json (run /designer:create-style init, then start a new session)`);
    return;
  }
  const version = pinnedVersion();
  if (version === null) {
    serveNoTools(`${join(PLUGIN_ROOT, "data", "registries.json")} names no pinned shadcn version`);
    return;
  }
  const found = shadcnEntry(version);
  if ("reason" in found) {
    serveNoTools(found.reason);
    return;
  }
  const child = spawn(process.execPath, ["--no-env-file", found.entry, "mcp"], { cwd: project, stdio: ["pipe", "pipe", "inherit"], env: process.env });
  process.stdin.pipe(child.stdin);
  child.stdout.pipe(process.stdout);
  child.on("error", (e) => {
    warn(`shadcn mcp failed to start: ${e.message}`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => process.exit(code ?? (signal === null ? 1 : 0)));
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => child.kill(sig));
  process.stdin.on("end", () => child.stdin.end());
}

main();
