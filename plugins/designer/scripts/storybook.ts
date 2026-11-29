#!/usr/bin/env bun
/**
 * storybook.ts — one Storybook per project, shared by every designer run through leases.
 *
 * `ensure --run RUN_DIR` gives the run a Storybook URL and a lease on it. When the project's
 * record (`lib/lease.ts`) names a live designer-started server, the run joins it. When the
 * configured port already serves a Storybook that no record describes and that answers the
 * source-tag transform's project marker with this directory's identity, that server is used as
 * `foreign` and never stopped. Otherwise `serve` starts detached on `127.0.0.1` at a free port.
 *
 * A designer-started server stops itself: `serve` watches the record and exits, with its
 * Storybook child and that child's descendants, once no live lease is left (every run released,
 * or every remaining lease idle past the expiry). Nothing kills a server another run still
 * leases.
 *
 * Each server `ensure` starts gets a random origin secret, kept in its record and handed to
 * `serve` in the environment. The server on the port proves it holds it
 * (`lib/origin-proof.ts`): `serve` answers the challenge itself in static mode, and loads a
 * preload into `storybook dev` that answers it in dev mode. That proof, not a process
 * listing, is what makes the origin a live designer Storybook.
 *
 * Usage:
 *   bun scripts/storybook.ts ensure --run RUN_DIR [--project DIR] [--session ID]
 *       [--mode dev|static] [--static-dir DIR] [--idle-minutes N] [--timeout-s N]
 *   bun scripts/storybook.ts stories --run RUN_DIR
 *   bun scripts/storybook.ts touch --run RUN_DIR
 *   bun scripts/storybook.ts release --run RUN_DIR
 *   bun scripts/storybook.ts reap
 *   bun scripts/storybook.ts status [--project DIR]
 *   bun scripts/storybook.ts serve --project DIR --port N --mode dev|static [--static-dir DIR]   (internal)
 *
 * Output: one JSON document on stdout (serve writes only to its log).
 * Exit codes: 0 done; 1 bad arguments; 2 could not (no Storybook, a server that never became
 * ready, an unreadable record); 3 the run holds no lease (stories, touch).
 */

import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { storybookRecordDir } from "./lib/capture-policy.ts";
import {
  DEFAULT_IDLE_MS,
  LeaseError,
  designerServerState,
  killTree,
  listRecords,
  liveLeases,
  newRecord,
  nowIso,
  originOf,
  pidAlive,
  projectHash,
  readRecord,
  reap,
  recordPath,
  renewLease,
  sameServer,
  withLease,
  withRecord,
  withoutLease,
  type ServerState,
} from "./lib/lease.ts";
import { ORIGIN_SECRET_ENV, answerOriginChallenge, isOriginSecret, newOriginSecret, nodeOptionsWithPreload, proveOrigin } from "./lib/origin-proof.ts";
import { SchemaError, readDocument, type StorybookRecord } from "./lib/schema.ts";

const HELP = `storybook.ts — a leased Storybook per project

Usage:
  bun scripts/storybook.ts ensure --run RUN_DIR [--project DIR] [--session ID] [--mode dev|static]
      [--static-dir DIR] [--idle-minutes N] [--timeout-s N]
  bun scripts/storybook.ts stories --run RUN_DIR
  bun scripts/storybook.ts touch --run RUN_DIR
  bun scripts/storybook.ts release --run RUN_DIR
  bun scripts/storybook.ts reap
  bun scripts/storybook.ts status [--project DIR]

Commands:
  ensure    URL + a lease for this run: join the project's designer server, use a foreign one on
            the configured port, or start one (dev: storybook dev; static: serve storybook-static)
  stories   the story index of the run's Storybook (renews the lease)
  touch     renew the run's lease (every designer script call by the run does)
  release   drop this run's lease; a designer server with no live lease left stops itself
  reap      drop expired leases and records whose server is gone
  status    every record, with its live leases

Options:
  --run DIR           the run directory: the lease's identity
  --project DIR       the project (default: the current directory)
  --session ID        recorded on the lease (default: CLAUDE_CODE_SESSION_ID)
  --mode dev|static   how a new server runs (default dev)
  --static-dir DIR    the built Storybook for --mode static (default <project>/storybook-static)
  --idle-minutes N    lease expiry for a new server's record (default 30)
  --timeout-s N       how long ensure waits for the server to answer (default 180)

Exit codes: 0 done; 1 bad arguments; 2 could not; 3 the run holds no lease.
`;

class StorybookError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "StorybookError";
  }
}

function emit(code: number, payload: Record<string, unknown>): number {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  return code;
}

function log(message: string): void {
  process.stderr.write(`storybook.ts [${nowIso()} pid ${process.pid}]: ${message}\n`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------------------------------------------------------------------------
// Project settings
// ---------------------------------------------------------------------------

interface ProjectSettings {
  dir: string;
  port: number;
  configDir: string;
}

async function projectSettings(dir: string): Promise<ProjectSettings> {
  const abs = resolve(dir);
  const configPath = join(abs, ".claude", "designer.json");
  if (!existsSync(configPath)) return { dir: abs, port: 6006, configDir: ".storybook" };
  try {
    const config = await readDocument(configPath, "config");
    return { dir: abs, port: config.storybook.port, configDir: config.storybook.configDir };
  } catch (e) {
    if (e instanceof SchemaError) throw new StorybookError(e.message, { cause: e });
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Probing
// ---------------------------------------------------------------------------

export interface IndexEntry {
  id: string;
  title: string;
  name: string;
  type: string;
  importPath: string;
}

/** The story index a Storybook at `url` serves, or null when nothing answers like one. */
async function fetchIndex(url: string, timeoutMs = 1500): Promise<IndexEntry[] | null> {
  try {
    const res = await fetch(`${url}/index.json`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = (await res.json()) as { entries?: Record<string, { id?: unknown; title?: unknown; name?: unknown; type?: unknown; importPath?: unknown }> };
    if (body.entries === undefined || typeof body.entries !== "object") return null;
    return Object.values(body.entries)
      .filter((e) => typeof e.id === "string")
      .map((e) => ({ id: String(e.id), title: String(e.title ?? ""), name: String(e.name ?? ""), type: String(e.type ?? "story"), importPath: String(e.importPath ?? "") }));
  } catch {
    return null;
  }
}

/**
 * Whether a Storybook not started by designer serves this project. Every story's `importPath`
 * must name a file in it, and the server must answer the source-tag transform's project marker
 * with this directory's identity: a sibling worktree holds the same relative story paths, so the
 * index alone cannot tell the two apart. A server without the marker is not reused.
 */
async function serverServesProject(url: string, entries: readonly IndexEntry[], projectDir: string): Promise<boolean> {
  const stories = entries.filter((e) => e.type === "story" && e.importPath !== "");
  if (stories.length === 0 || !stories.every((e) => existsSync(resolve(projectDir, e.importPath)))) return false;
  try {
    const res = await fetch(`${url}${PROJECT_MARKER_PATH}`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const body = (await res.json()) as { project?: unknown };
    return body.project === projectHash(projectDir);
  } catch {
    return false;
  }
}

/** The path the source-tag transform answers with `{ project: <projectHash> }`. */
const PROJECT_MARKER_PATH = "/__designer/project.json";

async function freePort(): Promise<number> {
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = listener.port;
  listener.stop(true);
  return port;
}

// ---------------------------------------------------------------------------
// ensure
// ---------------------------------------------------------------------------

interface EnsureOptions {
  run: string;
  project: string;
  session: string | null;
  mode: "dev" | "static";
  staticDir: string | null;
  idleMs: number;
  timeoutMs: number;
}

type Plan =
  | { kind: "reuse"; record: StorybookRecord }
  | { kind: "foreign"; record: StorybookRecord }
  | { kind: "start"; replaces: StorybookRecord | null };

function spawnServe(opts: EnsureOptions, port: number, logPath: string, secret: string): ChildProcess {
  const args = ["--no-env-file", join(import.meta.dir, "storybook.ts"), "serve", "--project", opts.project, "--port", String(port), "--mode", opts.mode];
  if (opts.staticDir !== null) args.push("--static-dir", opts.staticDir);
  const out = openSync(logPath, "a");
  const env = { ...process.env, [ORIGIN_SECRET_ENV]: secret };
  const launch = (detached: boolean) => spawn(process.execPath, args, { cwd: opts.project, detached, stdio: ["ignore", out, out], env });
  let child: ChildProcess;
  try {
    try {
      child = launch(true);
    } catch (e) {
      // setsid can be refused inside a sandbox; the server still stops itself through the record.
      log(`detached spawn failed (${(e as Error).message}); starting attached`);
      child = launch(false);
    }
  } finally {
    closeSync(out);
  }
  child.unref();
  if (child.pid === undefined) throw new StorybookError(`could not start ${process.execPath} ${args.join(" ")}`);
  return child;
}

async function ensure(opts: EnsureOptions): Promise<number> {
  const settings = await projectSettings(opts.project);
  await reap();
  const path = recordPath(settings.dir);

  // Decide under the lock; probing a foreign port happens first, outside it.
  let configured = await fetchIndex(originOf(settings.port));
  const portHeldByOther = configured !== null && !(await serverServesProject(originOf(settings.port), configured, settings.dir));
  if (portHeldByOther) {
    log(`port ${settings.port} serves a Storybook that does not identify as this project; it is not used`);
    configured = null;
  }
  const runAbs = resolve(opts.run);
  // Who answers on the recorded port is asked outside the lock; inside it the verdict holds only
  // for the same record. A record written since (another run's new server) is starting.
  const probed = readRecord(path);
  const probe: ServerState | null = probed !== null && probed.startedBy === "designer" ? await designerServerState(probed) : null;
  const serverUsable = (current: StorybookRecord): boolean => {
    if (current.startedBy !== "designer" || current.pid === null) return false;
    if (sameServer(current, probed)) return probe !== null && probe.state !== "dead";
    return pidAlive(current.pid);
  };
  const plan = await withRecord(path, (current): { next: StorybookRecord | null | undefined; result: Plan } => {
    if (current !== null && serverUsable(current)) {
      if (current.mode === opts.mode) return { next: withLease(current, opts.run, opts.session), result: { kind: "reuse", record: current } };
      // A static server serves a finished build and a dev server the live source: a run never
      // measures one while asking for the other. Replace it only when no other run holds it.
      const holders = liveLeases(current).filter((l) => l.runDir !== runAbs);
      if (holders.length > 0) {
        throw new StorybookError(`a ${current.mode} Storybook started by designer serves this project for ${holders.length} other run(s); a --mode ${opts.mode} run cannot use it. Wait for those runs to release it, then retry`);
      }
      return { next: null, result: { kind: "start", replaces: current } };
    }
    if (current !== null && current.startedBy === "foreign" && configured !== null && current.port === settings.port) {
      return { next: withLease(current, opts.run, opts.session), result: { kind: "foreign", record: current } };
    }
    if (configured !== null) {
      const rec = newRecord({ projectDir: settings.dir, startedBy: "foreign", pid: null, port: settings.port, mode: "foreign", idleMs: opts.idleMs });
      return { next: withLease(rec, opts.run, opts.session), result: { kind: "foreign", record: rec } };
    }
    return { next: current === null ? undefined : null, result: { kind: "start", replaces: null } };
  });

  let record: StorybookRecord;
  let started = false;
  if (plan.kind === "start") {
    if (plan.replaces?.pid != null) await killTree(plan.replaces.pid);
    const port = await freePort();
    const logPath = path.replace(/\.json$/, ".log");
    const secret = newOriginSecret();
    const child = spawnServe(opts, port, logPath, secret);
    const pid = child.pid as number;
    record = await withRecord(path, (current) => {
      if (current !== null && current.startedBy === "designer" && current.pid !== null && current.pid !== pid && pidAlive(current.pid)) {
        // Another run started a server while this one was spawning: keep theirs, stop ours.
        // Theirs in the other mode is not usable here; that surfaces below as a refusal.
        if (current.mode !== opts.mode) return { next: undefined, result: current };
        return { next: withLease(current, opts.run, opts.session), result: current };
      }
      const rec = withLease(newRecord({ projectDir: settings.dir, startedBy: "designer", pid, port, mode: opts.mode, idleMs: opts.idleMs, secret }), opts.run, opts.session);
      return { next: rec, result: rec };
    });
    if (record.pid !== pid) {
      await killTree(pid);
      if (record.mode !== opts.mode) throw new StorybookError(`another run started a ${record.mode} Storybook for this project meanwhile; a --mode ${opts.mode} run cannot use it. Wait for that run to release it, then retry`);
    } else started = true;
  } else {
    record = plan.record;
  }

  const url = originOf(record.port);
  const deadline = Date.now() + opts.timeoutMs;
  let entries = record.startedBy === "foreign" ? configured : null;
  while (entries === null) {
    if (record.pid !== null && !pidAlive(record.pid)) {
      await withRecord(path, (current) => ({ next: current !== null && current.pid === record.pid ? null : undefined, result: null }));
      throw new StorybookError(`the Storybook server (serve pid ${record.pid}) exited before answering at ${url}; see ${path.replace(/\.json$/, ".log")}`);
    }
    if (Date.now() > deadline) {
      await withRecord(path, (current) => ({ next: current === null ? undefined : withoutLease(current, opts.run), result: null }));
      throw new StorybookError(`no Storybook answered at ${url}/index.json within ${opts.timeoutMs / 1000} s; see ${path.replace(/\.json$/, ".log")}`);
    }
    await sleep(500);
    entries = await fetchIndex(url);
  }
  configured = null;
  if (record.startedBy === "designer") {
    // A story index alone could come from any server on the port; the record's secret cannot.
    const proof = record.secret === undefined ? null : await proveOrigin(url, record.secret);
    if (proof === null || proof.state !== "proven") {
      await withRecord(path, (current) => ({ next: current === null ? undefined : withoutLease(current, opts.run), result: null }));
      throw new StorybookError(`the server answering at ${url} is not the Storybook designer started there (${proof === null ? "its record carries no origin secret" : proof.why}); see ${path.replace(/\.json$/, ".log")}`);
    }
  }
  if (!entries.some((e) => e.type === "story")) {
    await withRecord(path, (current) => ({ next: current === null ? undefined : withoutLease(current, opts.run), result: null }));
    throw new StorybookError(`the Storybook at ${url} answered with no stories; check that the stories globs in ${settings.configDir}/main match at least one stories file`);
  }
  return emit(0, {
    status: "ok",
    command: "ensure",
    url,
    port: record.port,
    startedBy: record.startedBy,
    pid: record.pid,
    mode: record.mode,
    started,
    reused: plan.kind === "reuse",
    ...(portHeldByOther ? { note: `port ${settings.port} serves a Storybook that does not identify as this project; not used` } : {}),
    stories: entries.length,
    lease: { runDir: resolve(opts.run), sessionId: opts.session },
    record: path,
  });
}

// ---------------------------------------------------------------------------
// Commands over an existing lease
// ---------------------------------------------------------------------------

function recordsLeasedBy(run: string): { path: string; record: StorybookRecord }[] {
  const runAbs = resolve(run);
  return listRecords()
    .filter((f): f is { path: string; record: StorybookRecord; error: null } => f.record !== null)
    .filter((f) => f.record.leases.some((l) => l.runDir === runAbs))
    .map((f) => ({ path: f.path, record: f.record }));
}

async function stories(run: string): Promise<number> {
  const held = recordsLeasedBy(run);
  if (held.length === 0) return emit(3, { status: "error", code: "NO_LEASE", message: `run ${resolve(run)} holds no Storybook lease; run storybook.ts ensure first` });
  await renewLease(run);
  const { record } = held[0] as { record: StorybookRecord };
  const url = originOf(record.port);
  const entries = await fetchIndex(url, 5000);
  if (entries === null) return emit(2, { status: "error", code: "STORYBOOK", message: `no story index at ${url}/index.json` });
  return emit(0, { status: "ok", command: "stories", url, count: entries.length, entries });
}

async function touch(run: string): Promise<number> {
  const renewed = await renewLease(run);
  if (renewed.length === 0) return emit(3, { status: "error", code: "NO_LEASE", message: `run ${resolve(run)} holds no Storybook lease` });
  return emit(0, { status: "ok", command: "touch", runDir: resolve(run), records: renewed, touchedAt: nowIso() });
}

async function release(run: string): Promise<number> {
  const runAbs = resolve(run);
  const released: { record: string; remaining: number; stops: boolean }[] = [];
  for (const f of listRecords()) {
    if (f.record === null || !f.record.leases.some((l) => l.runDir === runAbs)) continue;
    const r = await withRecord(f.path, (current) => {
      if (current === null) return { next: undefined, result: null };
      const next = withoutLease(current, runAbs);
      const remaining = liveLeases(next).length;
      // A foreign record without leases is only bookkeeping; a designer record stays until serve exits.
      if (next.startedBy === "foreign" && remaining === 0) return { next: null, result: { record: f.path, remaining, stops: false } };
      return { next, result: { record: f.path, remaining, stops: next.startedBy === "designer" && remaining === 0 } };
    });
    if (r !== null) released.push(r);
  }
  return emit(0, { status: "ok", command: "release", runDir: runAbs, released });
}

async function status(project: string | undefined): Promise<number> {
  const only = project === undefined ? null : recordPath(resolve(project));
  const now = Date.now();
  const records = listRecords()
    .filter((f) => only === null || f.path === only)
    .map((f) =>
      f.record === null
        ? { path: f.path, error: f.error }
        : {
            path: f.path,
            projectDir: f.record.projectDir,
            startedBy: f.record.startedBy,
            pid: f.record.pid,
            pidAlive: f.record.pid === null ? null : pidAlive(f.record.pid),
            url: originOf(f.record.port),
            mode: f.record.mode,
            leases: f.record.leases.map((l) => ({ ...l, live: liveLeases({ ...f.record!, leases: [l] }, now).length === 1 })),
          },
    );
  return emit(0, { status: "ok", command: "status", dir: storybookRecordDir(), records });
}

// ---------------------------------------------------------------------------
// serve (internal): the process a record's pid names
// ---------------------------------------------------------------------------

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

function storybookBin(projectDir: string): string {
  const bin = join(projectDir, "node_modules", ".bin", "storybook");
  if (!existsSync(bin)) throw new StorybookError(`${bin} is missing; install the project's dependencies (storybook is a devDependency /designer:create-style init adds)`);
  return bin;
}

async function runToCompletion(cmd: string[], cwd: string): Promise<void> {
  log(`running ${cmd.join(" ")}`);
  const child = Bun.spawn(cmd, { cwd, stdout: "inherit", stderr: "inherit", stdin: "ignore", env: { ...process.env, STORYBOOK_DISABLE_TELEMETRY: "1" } });
  const code = await child.exited;
  if (code !== 0) throw new StorybookError(`${cmd.join(" ")} exited ${code}`);
}

async function serve(opts: { project: string; port: number; mode: "dev" | "static"; staticDir: string | null }): Promise<number> {
  const secret = process.env[ORIGIN_SECRET_ENV];
  delete process.env[ORIGIN_SECRET_ENV];
  if (!isOriginSecret(secret)) throw new StorybookError(`serve needs the origin secret in ${ORIGIN_SECRET_ENV}; it is started by storybook.ts ensure`);
  const settings = await projectSettings(opts.project);
  const path = recordPath(settings.dir);
  let child: ReturnType<typeof Bun.spawn> | null = null;
  let server: ReturnType<typeof Bun.serve> | null = null;
  let stopping = false;

  const stop = async (why: string, code: number): Promise<never> => {
    if (!stopping) {
      stopping = true;
      log(`stopping: ${why}`);
      await withRecord(path, (current) => ({ next: current !== null && current.pid === process.pid ? null : undefined, result: null })).catch((e) => log(`record cleanup failed: ${(e as Error).message}`));
      server?.stop(true);
      if (child !== null && child.pid !== undefined) await killTree(child.pid);
    }
    process.exit(code);
  };
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => void stop(sig, 0));

  if (opts.mode === "static") {
    const root = resolve(opts.staticDir ?? join(settings.dir, "storybook-static"));
    if (!existsSync(join(root, "index.json"))) {
      await runToCompletion([storybookBin(settings.dir), "build", "--config-dir", settings.configDir, "--output-dir", root, "--quiet"], settings.dir);
    }
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: opts.port,
      fetch(req) {
        const url = new URL(req.url);
        const proof = answerOriginChallenge(secret, url, opts.port);
        if (proof !== null) return proof;
        let rel: string;
        try {
          rel = decodeURIComponent(url.pathname);
        } catch {
          return new Response("bad request", { status: 400 });
        }
        if (rel.endsWith("/")) rel += "index.html";
        const file = resolve(root, `.${rel}`);
        if (!file.startsWith(`${root}/`) && file !== root) return new Response("forbidden", { status: 403 });
        if (!existsSync(file) || !statSync(file).isFile()) return new Response("not found", { status: 404 });
        return new Response(Bun.file(file), { headers: { "content-type": MIME[extname(file)] ?? "application/octet-stream" } });
      },
    });
    log(`serving ${root} at ${originOf(opts.port)}`);
  } else {
    const cmd = [storybookBin(settings.dir), "dev", "--port", String(opts.port), "--host", "127.0.0.1", "--config-dir", settings.configDir, "--ci", "--no-open"];
    log(`starting ${cmd.join(" ")}`);
    // The preload answers the origin challenge inside storybook dev, keyed by the secret.
    const env = { ...process.env, STORYBOOK_DISABLE_TELEMETRY: "1", NODE_OPTIONS: nodeOptionsWithPreload(process.env.NODE_OPTIONS), [ORIGIN_SECRET_ENV]: secret };
    child = Bun.spawn(cmd, { cwd: settings.dir, stdout: "inherit", stderr: "inherit", stdin: "ignore", env });
    void child.exited.then((code) => {
      if (!stopping) void stop(`storybook dev exited ${code}`, 1);
    });
  }

  // The record names this process once ensure writes it; give it a moment, then watch.
  const graceUntil = Date.now() + 15_000;
  for (;;) {
    await sleep(1000);
    let record: StorybookRecord | null = null;
    try {
      record = listRecords().find((f) => f.path === path)?.record ?? null;
    } catch (e) {
      log(`record unreadable: ${(e as Error).message}`);
    }
    if (record === null || record.pid !== process.pid) {
      if (Date.now() < graceUntil) continue;
      await stop(record === null ? "the record is gone" : `the record names pid ${record.pid}`, 0);
    } else if (child !== null && child.pid !== undefined && record.childPid !== child.pid) {
      const childPid = child.pid;
      await withRecord(path, (current) => ({ next: current !== null && current.pid === process.pid ? { ...current, childPid } : undefined, result: null }));
    } else if (liveLeases(record).length === 0) {
      // Re-check under the lock: a run may be adding a lease right now.
      const empty = await withRecord(path, (current) => {
        if (current === null || current.pid !== process.pid) return { next: undefined, result: true };
        return liveLeases(current).length === 0 ? { next: null, result: true } : { next: undefined, result: false };
      });
      if (empty) await stop("no live lease", 0);
    }
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        help: { type: "boolean", short: "h" },
        run: { type: "string" },
        project: { type: "string" },
        session: { type: "string" },
        mode: { type: "string" },
        "static-dir": { type: "string" },
        "idle-minutes": { type: "string" },
        "timeout-s": { type: "string" },
        port: { type: "string" },
      },
    });
  } catch (e) {
    process.stderr.write(`storybook.ts: ${(e as Error).message}\n\n${HELP}`);
    return 1;
  }
  const { values: v, positionals } = parsed;
  if (v.help === true) {
    process.stdout.write(HELP);
    return 0;
  }
  const [command] = positionals;
  const needRun = (): string | null => {
    if (v.run === undefined) {
      process.stderr.write(`storybook.ts: ${command} needs --run RUN_DIR\n`);
      return null;
    }
    return resolve(v.run);
  };
  const mode = v.mode ?? "dev";
  if (mode !== "dev" && mode !== "static") {
    process.stderr.write("storybook.ts: --mode is dev or static\n");
    return 1;
  }
  const positive = (s: string | undefined, def: number, what: string): number | null => {
    if (s === undefined) return def;
    const n = Number(s);
    if (!Number.isFinite(n) || n <= 0) {
      process.stderr.write(`storybook.ts: ${what} must be a positive number\n`);
      return null;
    }
    return n;
  };

  try {
    switch (command) {
      case "ensure": {
        const run = needRun();
        const idle = positive(v["idle-minutes"], DEFAULT_IDLE_MS / 60_000, "--idle-minutes");
        const timeout = positive(v["timeout-s"], 180, "--timeout-s");
        if (run === null || idle === null || timeout === null) return 1;
        return await ensure({
          run,
          project: resolve(v.project ?? process.cwd()),
          session: v.session ?? process.env.CLAUDE_CODE_SESSION_ID ?? null,
          mode,
          staticDir: v["static-dir"] === undefined ? null : resolve(v["static-dir"]),
          idleMs: Math.round(idle * 60_000),
          timeoutMs: Math.round(timeout * 1000),
        });
      }
      case "stories": {
        const run = needRun();
        return run === null ? 1 : await stories(run);
      }
      case "touch": {
        const run = needRun();
        return run === null ? 1 : await touch(run);
      }
      case "release": {
        const run = needRun();
        return run === null ? 1 : await release(run);
      }
      case "reap":
        return emit(0, { status: "ok", command: "reap", reaped: await reap() });
      case "status":
        return await status(v.project);
      case "serve": {
        const port = Number(v.port);
        if (v.project === undefined || !Number.isInteger(port) || port < 1 || port > 65535) {
          process.stderr.write("storybook.ts: serve needs --project DIR and --port N\n");
          return 1;
        }
        return await serve({ project: resolve(v.project), port, mode, staticDir: v["static-dir"] === undefined ? null : resolve(v["static-dir"]) });
      }
      default:
        process.stderr.write(`storybook.ts: choose ensure, stories, touch, release, reap or status\n\n${HELP}`);
        return 1;
    }
  } catch (e) {
    if (e instanceof StorybookError || e instanceof LeaseError) return emit(2, { status: "error", code: "STORYBOOK", message: e.message });
    throw e;
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
