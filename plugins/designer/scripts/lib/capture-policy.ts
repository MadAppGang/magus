/**
 * capture-policy.ts — what a capture may reach, decided by the input's trust class.
 *
 * Trust comes from explicit provenance, never from a path alone. The caller asks for a class;
 * this module can only lower it:
 *
 *   trusted-local  accepted only for (a) a URL whose origin is a live designer Storybook's
 *                  `127.0.0.1:<port>` origin (one that proves it is the server designer
 *                  recorded, `lib/origin-proof.ts`), or (b) an `.html` file matching the project's
 *                  `app` globs that is not under `.designer/` or the run directory and has no
 *                  `*.source.json` sidecar. Anything else asked as trusted-local is refused.
 *   untrusted      the default. The page reaches the network only through the egress proxy,
 *                  which refuses local and private destinations (`BLOCKED_RANGES`).
 *   offline        no network beyond `data:` and `blob:`: the same proxy in deny-all mode.
 *
 * A sidecar whose `origin` is not the project, or whose own `trust` is `offline`, lowers an
 * untrusted capture to offline. Every class gets a fresh context with no stored state.
 *
 * This file owns the blocked-range table; the egress proxy takes its classifier from here.
 */

import { existsSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { validateDocument, type DesignerConfig, type SourceSidecar, type Trust } from "./schema.ts";

// ---------------------------------------------------------------------------
// Blocked destination ranges
// ---------------------------------------------------------------------------

interface Range4 {
  cidr: string;
  base: number;
  bits: number;
}

interface Range6 {
  cidr: string;
  bytes: number[];
  bits: number;
}

function v4(cidr: string): Range4 {
  const [addr, bits] = cidr.split("/") as [string, string];
  const parsed = parseIPv4(addr);
  if (parsed === null) throw new Error(`bad range ${cidr}`);
  return { cidr, base: parsed, bits: Number(bits) };
}

function v6(cidr: string): Range6 {
  const [addr, bits] = cidr.split("/") as [string, string];
  const parsed = parseIPv6(addr);
  if (parsed === null) throw new Error(`bad range ${cidr}`);
  return { cidr, bytes: parsed, bits: Number(bits) };
}

/** Destinations an untrusted page may never reach, in IPv4 and IPv6 forms. */
export const BLOCKED_RANGES_V4: readonly Range4[] = [
  v4("127.0.0.0/8"),
  v4("0.0.0.0/8"),
  v4("10.0.0.0/8"),
  v4("172.16.0.0/12"),
  v4("192.168.0.0/16"),
  v4("169.254.0.0/16"),
  v4("100.64.0.0/10"),
  v4("192.0.0.0/24"),
  v4("192.0.2.0/24"),
  v4("198.18.0.0/15"),
  v4("198.51.100.0/24"),
  v4("203.0.113.0/24"),
  v4("224.0.0.0/4"),
  v4("240.0.0.0/4"),
];

export const BLOCKED_RANGES_V6: readonly Range6[] = [
  v6("::1/128"),
  v6("::/128"),
  v6("fc00::/7"),
  v6("fe80::/10"),
  v6("fec0::/10"),
  v6("ff00::/8"),
  v6("100::/64"),
  v6("2001:db8::/32"),
  // Local-use NAT64: where the IPv4 address sits depends on the site's prefix length, so the
  // translated destination cannot be checked; the whole range is refused.
  v6("64:ff9b:1::/48"),
];

/**
 * The IPv4 address an IPv6 address carries, for the forms that reach it: IPv4-mapped
 * (`::ffff:0:0/96`), IPv4-compatible (`::/96`), well-known NAT64 (`64:ff9b::/96`), 6to4
 * (`2002::/16`) and Teredo (`2001::/32`, the client address inverted). Null otherwise; the
 * local-use NAT64 range is refused outright in `BLOCKED_RANGES_V6`.
 */
function embeddedV4(bytes: readonly number[]): { value: number; form: string } | null {
  const word = (i: number): number => (((bytes[i] ?? 0) * 2 ** 24 + (bytes[i + 1] ?? 0) * 2 ** 16 + (bytes[i + 2] ?? 0) * 2 ** 8 + (bytes[i + 3] ?? 0)) >>> 0);
  const zero = (from: number, to: number): boolean => bytes.slice(from, to).every((b) => b === 0);
  if (zero(0, 10) && bytes[10] === 255 && bytes[11] === 255) return { value: word(12), form: "maps to" };
  if (zero(0, 12)) return { value: word(12), form: "is IPv4-compatible with" };
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && zero(4, 12)) return { value: word(12), form: "translates (NAT64) to" };
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return { value: word(2), form: "tunnels (6to4) to" };
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0 && bytes[3] === 0) return { value: (word(12) ^ 0xffffffff) >>> 0, form: "tunnels (Teredo) to" };
  return null;
}

export function parseIPv4(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

/** 16 bytes of an IPv6 address (a trailing dotted IPv4 part and a `%zone` are accepted). */
export function parseIPv6(address: string): number[] | null {
  let text = address.replace(/^\[|\]$/g, "");
  const zone = text.indexOf("%");
  if (zone !== -1) text = text.slice(0, zone);
  if (isIP(text) !== 6) return null;
  let tail: number[] = [];
  const lastColon = text.lastIndexOf(":");
  const last = text.slice(lastColon + 1);
  if (last.includes(".")) {
    const four = parseIPv4(last);
    if (four === null) return null;
    tail = [(four >>> 24) & 255, (four >>> 16) & 255, (four >>> 8) & 255, four & 255];
    text = `${text.slice(0, lastColon + 1)}0:0`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const groups = (s: string): string[] => (s === "" ? [] : s.split(":"));
  const head = groups(halves[0] ?? "");
  const rest = halves.length === 2 ? groups(halves[1] ?? "") : [];
  const fill = 8 - head.length - rest.length;
  if (fill < 0 || (halves.length === 1 && fill !== 0)) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill("0"), ...rest];
  const bytes: number[] = [];
  for (const g of all) {
    const n = Number.parseInt(g, 16);
    if (!/^[0-9a-fA-F]{1,4}$/.test(g) || Number.isNaN(n)) return null;
    bytes.push((n >> 8) & 255, n & 255);
  }
  if (tail.length === 4) bytes.splice(12, 4, ...tail);
  return bytes;
}

function inRange4(value: number, range: Range4): boolean {
  if (range.bits === 0) return true;
  const shift = 32 - range.bits;
  return Math.floor(value / 2 ** shift) === Math.floor(range.base / 2 ** shift);
}

function inRange6(bytes: number[], range: Range6): boolean {
  let bits = range.bits;
  for (let i = 0; i < 16 && bits > 0; i++, bits -= 8) {
    const mask = bits >= 8 ? 255 : (255 << (8 - bits)) & 255;
    if (((bytes[i] ?? 0) & mask) !== ((range.bytes[i] ?? 0) & mask)) return false;
  }
  return true;
}

/**
 * Why `address` is blocked (the range it falls in), or null when an untrusted page may reach
 * it. IPv4-mapped IPv6 addresses (`::ffff:a.b.c.d`) are judged by their IPv4 part. A string
 * that is not an IP address is blocked: the proxy connects only to addresses it resolved.
 */
export function blockedReason(address: string): string | null {
  const four = parseIPv4(address);
  if (four !== null) {
    const hit = BLOCKED_RANGES_V4.find((r) => inRange4(four, r));
    return hit === undefined ? null : `${address} is in ${hit.cidr}`;
  }
  const bytes = parseIPv6(address);
  if (bytes === null) return `${address} is not an IP address`;
  // `::` and `::1` are judged as themselves before the IPv4-compatible form reads them as 0.0.0.x.
  const own = BLOCKED_RANGES_V6.find((r) => inRange6(bytes, r));
  if (own !== undefined) return `${address} is in ${own.cidr}`;
  const embedded = embeddedV4(bytes);
  if (embedded !== null) {
    const hit = BLOCKED_RANGES_V4.find((r) => inRange4(embedded.value, r));
    return hit === undefined ? null : `${address} ${embedded.form} ${hit.cidr}`;
  }
  return null;
}

export function isLoopbackHost(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (bare === "localhost" || bare.endsWith(".localhost")) return true;
  const four = parseIPv4(bare);
  if (four !== null) return inRange4(four, v4("127.0.0.0/8"));
  const six = parseIPv6(bare);
  return six !== null && inRange6(six, v6("::1/128"));
}

// ---------------------------------------------------------------------------
// Chromium launch flags
// ---------------------------------------------------------------------------

/**
 * Chromium flags for a trust class. Untrusted and offline captures send every request,
 * loopback included, through the egress proxy; Chromium cannot resolve any name itself, and
 * QUIC and non-proxied WebRTC UDP are off.
 */
export function chromiumArgs(trust: Trust, proxyPort: number | null): string[] {
  if (trust === "trusted-local") return [];
  if (proxyPort === null) throw new Error(`a ${trust} capture needs the egress proxy`);
  return [
    `--proxy-server=http://127.0.0.1:${proxyPort}`,
    "--proxy-bypass-list=<-loopback>",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--disable-quic",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  ];
}

/** Context options every capture shares, whatever its trust: nothing persists, nothing is granted. */
export const ISOLATED_CONTEXT = {
  serviceWorkers: "block",
  acceptDownloads: false,
  permissions: [] as string[],
  hasTouch: false,
  isMobile: false,
} as const;

// ---------------------------------------------------------------------------
// Inputs and trust decisions
// ---------------------------------------------------------------------------

export type CaptureInput =
  | { kind: "url"; url: URL }
  | { kind: "html"; path: string; url: URL };

export interface TrustContext {
  /** The project root: `.claude/designer.json` and the `app` globs are relative to it. */
  projectDir: string;
  /** The run directory; files under it are never trusted-local. */
  runDir: string | null;
  /** The project's designer config, or null when it has none. */
  config: DesignerConfig | null;
  /** Origins (`http://127.0.0.1:<port>`) of live designer Storybooks (`designerStorybookOrigins` in `lib/lease.ts`). */
  storybookOrigins: readonly string[];
}

export type TrustDecision =
  | { ok: true; trust: Trust; sidecar: SourceSidecar | null; notes: string[] }
  | { ok: false; message: string };

/** `artboard-x.html` → `artboard-x.source.json`, beside it. */
export function sidecarPath(htmlPath: string): string {
  const ext = extname(htmlPath);
  return join(resolve(htmlPath, ".."), `${basename(htmlPath, ext)}.source.json`);
}

export function readSidecar(htmlPath: string): { sidecar: SourceSidecar | null; error: string | null } {
  const path = sidecarPath(htmlPath);
  if (!existsSync(path)) return { sidecar: null, error: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return { sidecar: null, error: `${path} is not valid JSON: ${(e as Error).message}` };
  }
  const result = validateDocument("source", parsed);
  if (!result.ok) return { sidecar: null, error: `${path}: ${result.issues.map((i) => `${i.path} ${i.message}`).join("; ")}` };
  return { sidecar: result.value, error: null };
}

function isUnder(path: string, dir: string): boolean {
  const rel = relative(resolve(dir), resolve(path));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function matchesAny(globs: readonly string[], projectRelative: string): boolean {
  return globs.some((g) => new Bun.Glob(g).match(projectRelative));
}

/** The trust a capture of `input` runs under, given what the caller asked for. */
export function decideTrust(requested: Trust, input: CaptureInput, ctx: TrustContext): TrustDecision {
  const notes: string[] = [];
  let sidecar: SourceSidecar | null = null;
  if (input.kind === "html") {
    const read = readSidecar(input.path);
    if (read.error !== null) return { ok: false, message: read.error };
    sidecar = read.sidecar;
  }

  if (requested === "trusted-local") {
    if (input.kind === "url") {
      if (!ctx.storybookOrigins.includes(input.url.origin)) {
        return { ok: false, message: `trusted-local is accepted only for a live designer Storybook origin; ${input.url.origin} is not one` };
      }
      return { ok: true, trust: "trusted-local", sidecar, notes };
    }
    if (sidecar !== null) return { ok: false, message: `trusted-local refused: ${sidecarPath(input.path)} records where this file came from` };
    if (ctx.config === null) return { ok: false, message: "trusted-local refused: the project has no .claude/designer.json, so no app globs" };
    if (!isUnder(input.path, ctx.projectDir)) return { ok: false, message: `trusted-local refused: ${input.path} is outside the project` };
    if (isUnder(input.path, join(ctx.projectDir, ".designer"))) return { ok: false, message: `trusted-local refused: ${input.path} is under .designer/` };
    if (ctx.runDir !== null && isUnder(input.path, ctx.runDir)) return { ok: false, message: `trusted-local refused: ${input.path} is under the run directory` };
    const rel = relative(resolve(ctx.projectDir), resolve(input.path)).split(sep).join("/");
    if (!matchesAny(ctx.config.app.globs, rel)) return { ok: false, message: `trusted-local refused: ${rel} matches no app glob` };
    return { ok: true, trust: "trusted-local", sidecar, notes };
  }

  if (requested === "offline") return { ok: true, trust: "offline", sidecar, notes };

  if (sidecar !== null && (sidecar.origin !== "project" || sidecar.trust === "offline")) {
    notes.push(`lowered to offline by ${sidecarPath((input as { path: string }).path)} (origin ${sidecar.origin})`);
    return { ok: true, trust: "offline", sidecar, notes };
  }
  return { ok: true, trust: "untrusted", sidecar, notes };
}

// ---------------------------------------------------------------------------
// Storybook records
// ---------------------------------------------------------------------------

/** Where `lib/lease.ts` keeps its Storybook records. */
export function storybookRecordDir(env: NodeJS.ProcessEnv = process.env): string {
  const cache = env.XDG_CACHE_HOME !== undefined && env.XDG_CACHE_HOME !== "" ? env.XDG_CACHE_HOME : join(homedir(), ".cache");
  return join(cache, "magus", "designer", "storybook");
}

// ---------------------------------------------------------------------------
// file: requests
// ---------------------------------------------------------------------------

/** A `file:` request is allowed only for the input file itself. */
export function fileRequestAllowed(requestUrl: string, input: CaptureInput): boolean {
  if (input.kind !== "html") return false;
  try {
    return resolve(fileURLToPath(new URL(requestUrl))) === resolve(input.path);
  } catch {
    return false;
  }
}
