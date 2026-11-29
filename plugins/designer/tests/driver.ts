import { expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";

export function workspace() {
  const root = mkdtempSync(join(tmpdir(), "designer-test-"));
  const path = (...parts: string[]) => join(root, ...parts);
  function put(name: string, content: unknown) {
    const file = path(name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
    return file;
  }
  function cli(name: string, args: string[], code?: number, env: Record<string,string> = {}) {
    const r = Bun.spawnSync([process.execPath, "--no-env-file", join(import.meta.dir, "../scripts", name + ".ts"), ...args], {
      cwd: root, env: {...process.env, XDG_CACHE_HOME: path("cache"), ...env}, timeout: 30000,
    });
    const stdout = r.stdout.toString();
    if (code !== undefined) expect({ code: r.exitCode, diagnostics: r.exitCode === code ? "" : stdout + r.stderr }).toEqual({code, diagnostics:""});
    return { stdout, stderr:r.stderr.toString(), code:r.exitCode };
  }
  function capture(label: string, html: string, flags: string[] = []) {
    cli("capture", [put(label + ".html", html), "--trust", "offline", "--viewport", "240x180", "--out", path(label), ...flags], 0);
    return path(label,"capture.json");
  }
  return { root, path, put, cli, capture, clean: () => rmSync(root,{recursive:true,force:true}) };
}
export const json = (file: string) => JSON.parse(readFileSync(file,"utf8"));
export function isolated(body:(w:ReturnType<typeof workspace>)=>void|Promise<void>) {
  return async () => { const w = workspace(); try { await body(w); } finally { w.clean(); } };
}
