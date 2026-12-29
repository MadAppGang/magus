// The plugin folders a launch line hands to Claude Code with `--plugin-dir`:
// this plugin and everything it depends on, found beside it. The started
// session then has them whatever the repo it works in installs.

import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export type Chain = { ok: true; dirs: string[] } | { ok: false; error: string };

interface Dependency {
  name: string;
  /** A semver range; null accepts any version. */
  range: string | null;
}

/** The characters a path may hold when a shell line carries it with no quotes. */
const UNQUOTED_CHARS = "A-Za-z0-9_./@+=:,-";
const UNQUOTED_RE = new RegExp(`^/[${UNQUOTED_CHARS}]+$`);
const VERSION_RE = /^\d+\.\d+\.\d+/;

/** True when a shell line can carry the absolute path `path` with no quotes around it. */
export function carriesUnquoted(path: string): boolean {
  return UNQUOTED_RE.test(path);
}

/** Why `path` cannot stand unquoted in a shell line, naming the first character at fault. */
export function unquotedError(path: string): string {
  const bad = new RegExp(`[^${UNQUOTED_CHARS}]`, "u").exec(path)?.[0];
  const why = bad === undefined ? "it is not an absolute path" : `it contains ${JSON.stringify(bad)}`;
  return `the plugin folder ${JSON.stringify(path)} cannot go in the launch line: ${why}`;
}

/** The name and the dependencies in a plugin folder's manifest; null when it has no readable one. */
function readManifest(dir: string): { name: string; dependencies: Dependency[] } | null {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(join(dir, ".claude-plugin", "plugin.json"), "utf8"));
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { name, dependencies } = data as { name?: unknown; dependencies?: unknown };
  if (typeof name !== "string") return null;
  const listed = Array.isArray(dependencies) ? (dependencies as unknown[]) : [];
  return {
    name,
    dependencies: listed.flatMap((entry): Dependency[] => {
      if (typeof entry === "string") return [{ name: entry, range: null }];
      const { name: dep, version } = (entry ?? {}) as { name?: unknown; version?: unknown };
      return typeof dep === "string" ? [{ name: dep, range: typeof version === "string" ? version : null }] : [];
    }),
  };
}

/** `<parent>/<name>/<version>` with the highest version in range that holds a manifest, or null. */
function newestInRange(parent: string, dep: Dependency): string | null {
  let versions: string[];
  try {
    versions = readdirSync(join(parent, dep.name)).filter((v) => VERSION_RE.test(v));
  } catch {
    return null;
  }
  const { range } = dep;
  const fitting = versions.filter((v) => range === null || Bun.semver.satisfies(v, range)).sort((a, b) => Bun.semver.order(b, a));
  return fitting.map((v) => join(parent, dep.name, v)).find((dir) => readManifest(dir) !== null) ?? null;
}

/**
 * This plugin's folder first, then every dependency once, depth first. In the
 * plugin cache (`<marketplace>/<name>/<version>`) a dependency is its highest
 * installed version in range; in a source tree (`plugins/<name>`) it is the
 * sibling folder. An error names the plugin that is missing, or the folder the
 * launch line cannot carry unquoted.
 */
export function pluginChain(pluginRoot: string): Chain {
  const root = readManifest(pluginRoot);
  if (root === null) return { ok: false, error: `no plugin manifest in ${pluginRoot}` };
  const cached = VERSION_RE.test(basename(pluginRoot)) && basename(dirname(pluginRoot)) === root.name;
  const siblings = cached ? dirname(dirname(pluginRoot)) : dirname(pluginRoot);

  const dirs: string[] = [];
  const seen = new Set<string>();
  const visit = (dir: string, plugin: { name: string; dependencies: Dependency[] }): string | null => {
    seen.add(plugin.name);
    if (!carriesUnquoted(dir)) return unquotedError(dir);
    dirs.push(dir);
    for (const dep of plugin.dependencies) {
      if (seen.has(dep.name)) continue;
      const found = cached ? newestInRange(siblings, dep) : join(siblings, dep.name);
      const manifest = found === null ? null : readManifest(found);
      if (found === null || manifest === null) {
        const wanted = dep.range === null ? dep.name : `${dep.name} ${dep.range}`;
        return `the plugin ${wanted}, which ${plugin.name} needs, was not found in ${siblings}`;
      }
      const error = visit(found, manifest);
      if (error !== null) return error;
    }
    return null;
  };
  const error = visit(pluginRoot, root);
  return error === null ? { ok: true, dirs } : { ok: false, error };
}
