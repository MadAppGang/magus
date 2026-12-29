// The folder a command was called from. A command line of this plugin runs under
// `bun --cwd <plugin folder>`, so `process.cwd()` is the plugin and not the
// caller; Bun leaves `PWD` as the shell set it.

import { realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

type Env = Readonly<Record<string, string | undefined>>;

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function isFolder(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

/** `env.PWD` when `cwd` is the plugin folder and `PWD` is an existing absolute folder; else `cwd`. */
export function callerCwd(env: Env, cwd: string, pluginRoot: string): string {
  const pwd = env.PWD;
  if (pwd === undefined || !isAbsolute(pwd) || real(cwd) !== real(pluginRoot)) return cwd;
  try {
    return isFolder(pwd) ? pwd : cwd;
  } catch {
    return cwd;
  }
}

/** An absolute path as it is; a relative one against `callerCwd`. */
export function callerPath(arg: string, env: Env, cwd: string, pluginRoot: string): string {
  return isAbsolute(arg) ? arg : resolve(callerCwd(env, cwd, pluginRoot), arg);
}
