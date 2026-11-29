/**
 * browser.ts — launches Playwright's pinned Chromium and opens one isolated context per capture.
 *
 * The browser is the headless shell `doctor.ts` installed into the plugin data directory, never
 * the user's Chrome. Each capture gets a fresh non-persistent context under the policy of its
 * trust class (`capture-policy.ts`): no service workers, no downloads, no permissions, no
 * stored state, no touch emulation. Untrusted and offline captures run behind the egress
 * proxy, which this module starts and stops with the browser.
 */

import { readFileSync } from "node:fs";

import { dlopen, FFIType } from "bun:ffi";

import type { Browser, BrowserContext, Page, Route } from "playwright-core";

import { loadPlaywright } from "./deps.ts";
import { ISOLATED_CONTEXT, chromiumArgs, fileRequestAllowed, type CaptureInput } from "./capture-policy.ts";
import { startEgressProxy, type AllowedOrigin, type BlockedRequest, type EgressProxy, type EgressProxyOptions } from "./egress-proxy.ts";
import type { ColorScheme, ReducedMotion } from "./measure-contract.ts";
import type { RenderSandbox, Trust } from "./schema.ts";

export interface ContextContract {
  viewport: { width: number; height: number };
  dpr: number;
  colorScheme: ColorScheme;
  reducedMotion: ReducedMotion;
}

export interface CaptureSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  trust: Trust;
  /** How Chromium is confined for this capture (`chromiumLaunchSandbox`). */
  sandbox: RenderSandbox;
  proxy: EgressProxy | null;
  /** Requests refused by the route handler (file:, and any network in offline mode). */
  routeBlocked: BlockedRequest[];
  close(): Promise<void>;
}

export interface OpenOptions {
  trust: Trust;
  input: CaptureInput;
  contract: ContextContract;
  /** Test hooks for the egress proxy (resolver, classifier). */
  proxy?: Pick<EgressProxyOptions, "resolve" | "classify">;
  /**
   * An already launched browser to open this capture's context in, so a script capturing many
   * Storybook stories launches one browser per run. Accepted only for `trusted-local`, the one
   * class launched without proxy flags; `close()` then closes the context, not the browser.
   */
  browser?: Browser;
  /** Where `DESIGNER_OUTER_SANDBOX` is read (default `process.env`). */
  env?: NodeJS.ProcessEnv;
}

export interface SandboxStatus {
  /** False when this host is known to refuse Chromium's sandbox; true otherwise. */
  usable: boolean;
  /** Why the sandbox cannot start here, or null. */
  problem: string | null;
  /** The exact command or change that lets it start, or null. */
  fix: string | null;
  /** Whether `DESIGNER_OUTER_SANDBOX=1` is set, so untrusted captures launch without Chromium's sandbox. */
  outerSandbox: boolean;
}

/**
 * The operator's declaration that an OS sandbox around this process already confines whatever
 * Chromium renders. Only the exact value `1` counts.
 */
export const OUTER_SANDBOX_ENV = "DESIGNER_OUTER_SANDBOX";

export function outerSandboxDeclared(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[OUTER_SANDBOX_ENV] === "1";
}

/**
 * How Chromium is confined for a capture of `trust`. Trusted-local renders the project's own
 * code and launches without Chromium's sandbox. Untrusted and offline content renders inside
 * it, unless the operator declared an outer OS sandbox; there is no other way to turn it off.
 */
export function chromiumLaunchSandbox(trust: Trust, env: NodeJS.ProcessEnv = process.env): RenderSandbox {
  if (trust === "trusted-local") return "none";
  return outerSandboxDeclared(env) ? "outer" : "chromium";
}

let macSandboxCheck: ((pid: number) => number) | null | undefined;

/**
 * Whether this process runs inside a macOS sandbox (`sandbox-exec`, an app sandbox), asked of
 * the kernel through `sandbox_check` in libSystem; no process is spawned. Null when the call
 * is unavailable.
 */
export function insideMacSandbox(): boolean | null {
  if (process.platform !== "darwin") return false;
  if (macSandboxCheck === undefined) {
    try {
      const lib = dlopen("/usr/lib/libSystem.B.dylib", { sandbox_check: { args: [FFIType.i32, FFIType.ptr, FFIType.i32], returns: FFIType.i32 } });
      // sandbox_check(pid, NULL, SANDBOX_FILTER_NONE) answers whether pid is sandboxed at all.
      macSandboxCheck = (pid: number) => lib.symbols.sandbox_check(pid, null, 0);
    } catch {
      macSandboxCheck = null;
    }
  }
  return macSandboxCheck === null ? null : macSandboxCheck(process.pid) > 0;
}

function readProc(path: string): string | null {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return null;
  }
}

/**
 * Whether this host lets Chromium start its sandbox, read from the kernel; no browser is
 * launched and no process spawned. On macOS, Chromium cannot start its sandbox inside another
 * one, so a process already under `sandbox-exec` or an app sandbox cannot use it. On Linux it
 * needs unprivileged user namespaces, which Ubuntu 23.10 and later restrict through AppArmor by
 * default, and Chromium refuses its sandbox when it runs as root.
 */
export function chromiumSandboxStatus(env: NodeJS.ProcessEnv = process.env): SandboxStatus {
  const outerSandbox = outerSandboxDeclared(env);
  const blocked = (problem: string, fix: string): SandboxStatus => ({ usable: false, problem, fix, outerSandbox });
  if (process.platform === "darwin") {
    if (insideMacSandbox() === true) {
      return blocked(
        "designer is running inside a macOS sandbox (sandbox-exec or an app sandbox), and Chromium cannot start its own sandbox inside another one, so untrusted and offline pages cannot be captured",
        `run designer outside that sandbox; or, when that sandbox is what confines the pages designer renders, set ${OUTER_SANDBOX_ENV}=1 so untrusted captures run with Chromium's own sandbox off`,
      );
    }
    return { usable: true, problem: null, fix: null, outerSandbox };
  }
  if (process.platform !== "linux") return { usable: true, problem: null, fix: null, outerSandbox };
  if (process.getuid?.() === 0) return blocked("Chromium refuses its sandbox when it runs as root", "run designer as a non-root user (in a container, add a user and switch to it)");
  if (readProc("/proc/sys/kernel/apparmor_restrict_unprivileged_userns") === "1") {
    return blocked("AppArmor restricts unprivileged user namespaces", "sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0");
  }
  if (readProc("/proc/sys/kernel/unprivileged_userns_clone") === "0") {
    return blocked("unprivileged user namespaces are disabled", "sudo sysctl -w kernel.unprivileged_userns_clone=1");
  }
  if (readProc("/proc/sys/user/max_user_namespaces") === "0") {
    return blocked("user namespaces are disabled (max_user_namespaces is 0)", "sudo sysctl -w user.max_user_namespaces=15000");
  }
  return { usable: true, problem: null, fix: null, outerSandbox };
}

/** Launch the browser a `trusted-local` session may share (`OpenOptions.browser`). */
export async function launchTrustedLocalBrowser(): Promise<Browser> {
  const { chromium } = await loadPlaywright();
  return chromium.launch({ headless: true, args: chromiumArgs("trusted-local", null) });
}

/** The loopback origin the user typed as the input, which an untrusted capture may load. */
export function inputLoopbackOrigin(input: CaptureInput, isLoopback: (host: string) => boolean): AllowedOrigin | null {
  if (input.kind !== "url") return null;
  const { protocol, hostname } = input.url;
  if (protocol !== "http:" && protocol !== "https:") return null;
  if (!isLoopback(hostname)) return null;
  const scheme = protocol === "https:" ? "https" : "http";
  const port = input.url.port === "" ? (scheme === "https" ? 443 : 80) : Number(input.url.port);
  return { scheme, host: hostname.replace(/^\[|\]$/g, ""), port };
}

/**
 * Launch Chromium, start the egress proxy when the trust class needs it, and open the one
 * context and page this capture uses.
 */
export async function openCaptureSession(options: OpenOptions, isLoopback: (host: string) => boolean): Promise<CaptureSession> {
  if (options.browser !== undefined && options.trust !== "trusted-local") {
    throw new Error(`a shared browser carries no capture policy flags; a ${options.trust} capture launches its own`);
  }
  const { chromium } = await loadPlaywright();
  let proxy: EgressProxy | null = null;
  if (options.trust !== "trusted-local") {
    const origin = options.trust === "untrusted" ? inputLoopbackOrigin(options.input, isLoopback) : null;
    proxy = await startEgressProxy({
      mode: options.trust === "offline" ? "deny-all" : "filter",
      allowOrigins: origin === null ? [] : [origin],
      ...options.proxy,
    });
  }

  const shared = options.browser !== undefined;
  const env = options.env ?? process.env;
  const sandbox = chromiumLaunchSandbox(options.trust, env);
  if (sandbox === "outer") {
    process.stderr.write(`designer: ${OUTER_SANDBOX_ENV}=1: this ${options.trust} capture runs with Chromium's own sandbox off; the OS sandbox around designer is what confines it\n`);
  }
  // Content that is not the user's own renders inside Chromium's sandbox. A sandbox that cannot
  // start fails the browser launch or crashes the first page; either way the capture fails,
  // naming the host's reason, rather than rendering without one.
  const sandboxFailure = (e: unknown): Error => {
    const host = chromiumSandboxStatus(env);
    const cause = host.usable ? "" : ` ${host.problem}. Fix: ${host.fix}.`;
    return new Error(`Chromium could not start with its sandbox for an ${options.trust} capture, and designer never renders such content without it.${cause} ${(e as Error).message}`);
  };
  let browser: Browser;
  try {
    browser = options.browser ?? (await chromium.launch({ headless: true, chromiumSandbox: sandbox === "chromium", args: chromiumArgs(options.trust, proxy?.port ?? null) }));
  } catch (e) {
    await proxy?.close();
    throw sandbox === "chromium" ? sandboxFailure(e) : e;
  }

  let context: BrowserContext | null = null;
  const routeBlocked: BlockedRequest[] = [];
  let page: Page;
  try {
    context = await browser.newContext({
      ...ISOLATED_CONTEXT,
      permissions: [...ISOLATED_CONTEXT.permissions],
      viewport: { ...options.contract.viewport },
      deviceScaleFactor: options.contract.dpr,
      colorScheme: options.contract.colorScheme,
      reducedMotion: options.contract.reducedMotion,
      javaScriptEnabled: true,
      bypassCSP: false,
    });
    await context.route("**/*", async (route: Route) => {
      const url = route.request().url();
      const protocol = url.slice(0, url.indexOf(":") + 1).toLowerCase();
      if (protocol === "file:") {
        if (fileRequestAllowed(url, options.input)) return route.continue();
        routeBlocked.push({ url, reason: "file: other than the input" });
        return route.abort("accessdenied");
      }
      if (options.trust === "offline" && protocol !== "data:" && protocol !== "blob:") {
        routeBlocked.push({ url, reason: "offline capture: no network" });
        return route.abort("blockedbyclient");
      }
      return route.continue();
    });
    if (options.trust === "offline") {
      await context.routeWebSocket(/.*/, (ws) => {
        routeBlocked.push({ url: ws.url(), reason: "offline capture: no WebSockets" });
        void ws.close();
      });
    }
    page = await context.newPage();
  } catch (e) {
    await context?.close().catch(() => {});
    if (!shared) await browser.close().catch(() => {});
    await proxy?.close();
    throw sandbox === "chromium" ? sandboxFailure(e) : e;
  }
  const ctx = context;
  return {
    browser,
    context: ctx,
    page,
    trust: options.trust,
    sandbox,
    proxy,
    routeBlocked,
    async close() {
      await ctx.close().catch(() => {});
      if (!shared) await browser.close().catch(() => {});
      await proxy?.close();
    },
  };
}
