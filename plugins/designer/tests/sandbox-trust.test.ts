import { expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

import { json, workspace } from "./driver";
import { recordPath } from "../scripts/lib/lease.ts";
import { ORIGIN_PRELOAD, proveOrigin } from "../scripts/lib/origin-proof.ts";

const SCRIPTS = join(import.meta.dir, "../scripts");
const darwin = process.platform === "darwin";
/** macOS's sandbox-exec denies exec of the setuid `ps`, as madbench's Session sandbox does. */
const MAC_SANDBOX = ["sandbox-exec", "-p", "(version 1)(allow default)"];

type W = ReturnType<typeof workspace>;

/** Runs a designer script without blocking this process, so a server in the test can answer it. */
async function run(w: W, name: string, args: string[], opts: { env?: Record<string, string>; sandboxed?: boolean } = {}) {
  const cmd = [...(opts.sandboxed ? MAC_SANDBOX : []), process.execPath, "--no-env-file", join(SCRIPTS, `${name}.ts`), ...args];
  const child = Bun.spawn(cmd, { cwd: w.root, env: { ...process.env, XDG_CACHE_HOME: w.path("cache"), ...opts.env }, stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => child.kill(), 60_000);
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  clearTimeout(timer);
  return { stdout, stderr, code };
}

function staticStorybook(w: W): string {
  w.put("src/a.stories.tsx", "export default {};\n");
  w.put("static/index.json", { v: 5, entries: { "a--one": { id: "a--one", title: "A", name: "One", type: "story", importPath: "./src/a.stories.tsx" } } });
  w.put("static/iframe.html", '<!doctype html><html><body><h1 style="font:16px sans-serif">story</h1></body></html>');
  return w.path("static");
}

function designerRecord(w: W, fields: { pid: number; port: number; secret: string }) {
  const path = recordPath(w.root, join(w.path("cache"), "magus", "designer", "storybook"));
  w.put(path.slice(w.root.length + 1), {
    schema: "designer.storybook/1",
    projectDir: w.root,
    startedBy: "designer",
    pid: fields.pid,
    childPid: null,
    port: fields.port,
    mode: "static",
    startedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    idleMs: 1_800_000,
    leases: [],
    secret: fields.secret,
  });
  return path;
}

function trustedCapture(w: W, origin: string, out: string, opts: { sandboxed?: boolean } = {}) {
  return run(w, "capture", [`${origin}/iframe.html`, "--trust", "trusted-local", "--project", w.root, "--viewport", "240x180", "--out", w.path(out)], opts);
}

async function until(check: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await Bun.sleep(200);
  }
  return check();
}

test("REQ-7 a Storybook designer started is trusted-local by its origin proof, with ps denied on macOS", async () => {
  const w = workspace();
  try {
    const dir = staticStorybook(w);
    const ensured = await run(w, "storybook", ["ensure", "--run", w.path("run"), "--project", w.root, "--mode", "static", "--static-dir", dir, "--timeout-s", "30"], { sandboxed: darwin });
    expect({ code: ensured.code, out: ensured.code === 0 ? "" : ensured.stdout + ensured.stderr }).toEqual({ code: 0, out: "" });
    const { url, record } = JSON.parse(ensured.stdout) as { url: string; record: string };
    expect(statSync(record).mode & 0o777).toBe(0o600);

    const shot = await trustedCapture(w, url, "tl", { sandboxed: darwin });
    expect({ code: shot.code, out: shot.code === 0 ? "" : shot.stdout + shot.stderr }).toEqual({ code: 0, out: "" });
    const doc = json(w.path("tl", "capture.json"));
    expect(doc.source.trust).toBe("trusted-local");
    expect(doc.source.sandbox).toBe("none");

    expect((await run(w, "storybook", ["release", "--run", w.path("run")])).code).toBe(0);
    expect(await until(() => !existsSync(record), 10_000)).toBe(true);
  } finally {
    await run(w, "storybook", ["reap"]);
    w.clean();
  }
}, 120_000);

test("REQ-7 trusted-local refuses a server on the recorded port that cannot prove the record's secret", async () => {
  const w = workspace();
  let forged = true;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/__designer/origin") {
        return forged ? Response.json({ pid: process.pid, proof: "0".repeat(64) }) : new Response("not found", { status: 404 });
      }
      if (path === "/iframe.html") return new Response("<!doctype html><p>foreign</p>", { headers: { "content-type": "text/html" } });
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const port = server.port as number;
    designerRecord(w, { pid: process.pid, port, secret: randomBytes(32).toString("hex") });
    const origin = `http://127.0.0.1:${port}`;
    for (const mode of ["forged proof", "no proof"]) {
      forged = mode === "forged proof";
      const r = await trustedCapture(w, origin, `foreign-${forged}`);
      expect({ mode, code: r.code }).toEqual({ mode, code: 2 });
      expect(r.stdout).toContain(`trusted-local is accepted only for a live designer Storybook origin; ${origin} is not one`);
      expect(existsSync(w.path(`foreign-${forged}`, "capture.json"))).toBe(false);
    }
  } finally {
    server.stop(true);
    w.clean();
  }
}, 60_000);

test("REQ-7 a stale record (serve gone, nothing on its port) is not trusted and is reaped", async () => {
  const w = workspace();
  try {
    const exited = Bun.spawn([process.execPath, "-e", "0"]);
    await exited.exited;
    const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const port = listener.port;
    listener.stop(true);
    const path = designerRecord(w, { pid: exited.pid, port, secret: randomBytes(32).toString("hex") });

    const r = await trustedCapture(w, `http://127.0.0.1:${port}`, "stale");
    expect(r.code).toBe(2);
    expect(r.stdout).toContain("trusted-local is accepted only for a live designer Storybook origin");

    const reaped = JSON.parse((await run(w, "storybook", ["reap"])).stdout) as { reaped: { path: string; removed: boolean }[] };
    expect(reaped.reaped).toEqual([expect.objectContaining({ path, removed: true })]);
    expect(existsSync(path)).toBe(false);
  } finally {
    w.clean();
  }
}, 60_000);

test("REQ-7 the dev-mode preload answers the origin challenge inside a Node server and passes other requests through", async () => {
  const secret = randomBytes(32).toString("hex");
  const program = [
    "const http = require('node:http');",
    "const s = http.createServer((q, r) => r.end('app ' + (process.env.DESIGNER_STORYBOOK_SECRET === undefined ? 'no-secret' : 'secret-visible')));",
    "s.listen(0, '127.0.0.1', () => console.log(s.address().port));",
  ].join("\n");
  const node = Bun.spawn(["node", "--require", ORIGIN_PRELOAD, "-e", program], { env: { ...process.env, DESIGNER_STORYBOOK_SECRET: secret }, stdout: "pipe", stderr: "inherit" });
  try {
    const reader = node.stdout.getReader();
    const { value } = await reader.read();
    const origin = `http://127.0.0.1:${Number(new TextDecoder().decode(value).trim())}`;

    expect(await proveOrigin(origin, secret)).toEqual({ state: "proven", pid: node.pid });
    expect((await proveOrigin(origin, randomBytes(32).toString("hex"))).state).toBe("refuted");
    expect(await (await fetch(`${origin}/index.json`)).text()).toBe("app no-secret");
  } finally {
    node.kill();
    await node.exited;
  }
}, 30_000);

test("REQ-7 untrusted captures launch inside Chromium's sandbox unless DESIGNER_OUTER_SANDBOX=1, and record which", async () => {
  const w = workspace();
  try {
    const page = w.put("page.html", '<!doctype html><p style="font:14px sans-serif">untrusted</p>');
    const plain = await run(w, "capture", [page, "--viewport", "240x180", "--out", w.path("plain")]);
    expect({ code: plain.code, out: plain.code === 0 ? "" : plain.stdout + plain.stderr }).toEqual({ code: 0, out: "" });
    expect(json(w.path("plain", "capture.json")).source).toEqual(expect.objectContaining({ trust: "untrusted", sandbox: "chromium" }));
    expect(plain.stderr).not.toContain("DESIGNER_OUTER_SANDBOX");

    const outer = await run(w, "capture", [page, "--viewport", "240x180", "--out", w.path("outer")], { env: { DESIGNER_OUTER_SANDBOX: "1" } });
    expect({ code: outer.code, out: outer.code === 0 ? "" : outer.stdout + outer.stderr }).toEqual({ code: 0, out: "" });
    expect(json(w.path("outer", "capture.json")).source).toEqual(expect.objectContaining({ trust: "untrusted", sandbox: "outer" }));
    expect(outer.stderr).toContain("DESIGNER_OUTER_SANDBOX=1: this untrusted capture runs with Chromium's own sandbox off");

    // Only the exact value 1 turns it off.
    const other = await run(w, "capture", [page, "--viewport", "240x180", "--out", w.path("other")], { env: { DESIGNER_OUTER_SANDBOX: "true" } });
    expect(other.code).toBe(0);
    expect(json(w.path("other", "capture.json")).source.sandbox).toBe("chromium");
  } finally {
    w.clean();
  }
}, 120_000);

test.skipIf(!darwin)("REQ-7 inside a macOS sandbox, doctor reports Chromium's sandbox unusable and an untrusted capture refuses without the opt-in", async () => {
  const w = workspace();
  try {
    const doctor = JSON.parse((await run(w, "doctor", ["--check"], { sandboxed: true })).stdout) as { sandbox: { usable: boolean; problem: string; fix: string; outerSandbox: boolean } };
    expect(doctor.sandbox.usable).toBe(false);
    expect(doctor.sandbox.problem).toContain("inside a macOS sandbox");
    expect(doctor.sandbox.fix).toContain("DESIGNER_OUTER_SANDBOX=1");
    expect(JSON.parse((await run(w, "doctor", ["--check"])).stdout).sandbox.usable).toBe(true);

    const page = w.put("page.html", "<!doctype html><p>untrusted</p>");
    const refused = await run(w, "capture", [page, "--viewport", "240x180", "--out", w.path("refused")], { sandboxed: true });
    expect(refused.code).toBe(2);
    expect(refused.stdout).toContain("designer never renders such content without it");
    expect(refused.stdout).toContain("set DESIGNER_OUTER_SANDBOX=1");
    expect(existsSync(w.path("refused", "capture.json"))).toBe(false);

    const allowed = await run(w, "capture", [page, "--viewport", "240x180", "--out", w.path("allowed")], { sandboxed: true, env: { DESIGNER_OUTER_SANDBOX: "1" } });
    expect({ code: allowed.code, out: allowed.code === 0 ? "" : allowed.stdout + allowed.stderr }).toEqual({ code: 0, out: "" });
    expect(json(w.path("allowed", "capture.json")).source.sandbox).toBe("outer");
  } finally {
    w.clean();
  }
}, 120_000);

