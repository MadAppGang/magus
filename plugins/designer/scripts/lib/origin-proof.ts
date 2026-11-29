/**
 * origin-proof.ts — proves which server answers on a recorded Storybook origin.
 *
 * `storybook.ts ensure` gives each server it starts a random secret, stored only in the
 * server's record (a user-only file) and in the environment of the processes it spawns. The
 * server on the recorded port answers `GET /__designer/origin?nonce=<hex>` with its pid and an
 * HMAC-SHA256 over the nonce, that pid and the port the request arrived on, keyed by the
 * secret. The secret never travels: a fresh nonce per check means a recorded answer cannot be
 * replayed, and a server that does not hold the secret (another program on the same port, or
 * a server started for a newer record) cannot produce the proof.
 *
 * Static mode: `serve` answers itself (`answerOriginChallenge`). Dev mode: `storybook dev` is
 * a Node process designer does not control, so `serve` starts it with `origin-proof-preload.cjs`
 * in `NODE_OPTIONS`; the preload answers the same path before Storybook sees the request.
 *
 * No process is spawned to check a proof: it is one loopback HTTP request.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { join } from "node:path";

/** The path a designer-started Storybook answers the challenge on. */
export const ORIGIN_PROOF_PATH = "/__designer/origin";

/** The environment variable that carries the secret from `ensure` to `serve` to `storybook dev`. */
export const ORIGIN_SECRET_ENV = "DESIGNER_STORYBOOK_SECRET";

/** The Node preload that answers the challenge inside `storybook dev`. */
export const ORIGIN_PRELOAD = join(import.meta.dir, "origin-proof-preload.cjs");

const HEX64 = /^[0-9a-f]{64}$/;
const NONCE = /^[0-9a-f]{32}$/;

/** A new 256-bit secret, as 64 hex characters. */
export function newOriginSecret(): string {
  return randomBytes(32).toString("hex");
}

export function isOriginSecret(value: unknown): value is string {
  return typeof value === "string" && HEX64.test(value);
}

/** The proof a holder of `secret` gives for `nonce`, answering as `pid` on `port`. */
export function originProof(secret: string, nonce: string, pid: number, port: number): string {
  return createHmac("sha256", secret).update(`${nonce}:${pid}:${port}`).digest("hex");
}

/**
 * The answer to a challenge at `url`, or null when `url` is not the challenge path. The same
 * computation lives in `origin-proof-preload.cjs`, which Node loads without TypeScript.
 */
export function answerOriginChallenge(secret: string, url: URL, port: number, pid: number = process.pid): Response | null {
  if (url.pathname !== ORIGIN_PROOF_PATH) return null;
  const nonce = url.searchParams.get("nonce") ?? "";
  const headers = { "content-type": "application/json", "cache-control": "no-store" };
  if (!NONCE.test(nonce)) return new Response(JSON.stringify({ error: "nonce must be 32 hex characters" }), { status: 400, headers });
  return new Response(JSON.stringify({ pid, proof: originProof(secret, nonce, pid, port) }), { headers });
}

export type OriginProof =
  /** The answering server holds the secret; `pid` is the process that answered. */
  | { state: "proven"; pid: number }
  /** Nothing answered: no listener, or no answer in time. */
  | { state: "silent"; why: string }
  /** Something answered, without the proof: it is not the server the record names. */
  | { state: "refuted"; why: string };

/** Challenges the server at `origin` (`http://127.0.0.1:<port>`) to prove it holds `secret`. */
export async function proveOrigin(origin: string, secret: string, timeoutMs = 1500): Promise<OriginProof> {
  let port: number;
  try {
    const u = new URL(origin);
    port = Number(u.port === "" ? 80 : u.port);
  } catch {
    return { state: "refuted", why: `${origin} is not an origin` };
  }
  const nonce = randomBytes(16).toString("hex");
  let res: Response;
  try {
    res = await fetch(`${origin}${ORIGIN_PROOF_PATH}?nonce=${nonce}`, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    return { state: "silent", why: `nothing answered at ${origin} (${(e as Error).message})` };
  }
  let body: { pid?: unknown; proof?: unknown };
  try {
    body = (await res.json()) as typeof body;
  } catch {
    return { state: "refuted", why: `${origin}${ORIGIN_PROOF_PATH} answered HTTP ${res.status} without a proof` };
  }
  if (!res.ok || typeof body.pid !== "number" || !Number.isInteger(body.pid) || typeof body.proof !== "string" || !HEX64.test(body.proof)) {
    return { state: "refuted", why: `${origin}${ORIGIN_PROOF_PATH} answered HTTP ${res.status} without a proof` };
  }
  const expected = Buffer.from(originProof(secret, nonce, body.pid, port), "hex");
  if (!timingSafeEqual(expected, Buffer.from(body.proof, "hex"))) {
    return { state: "refuted", why: `the server at ${origin} does not hold the secret its record names` };
  }
  return { state: "proven", pid: body.pid };
}

/** `existing` NODE_OPTIONS with the preload added, the path quoted for Node's option parser. */
export function nodeOptionsWithPreload(existing: string | undefined): string {
  const quoted = `"${ORIGIN_PRELOAD.replace(/(["\\])/g, "\\$1")}"`;
  const own = `--require ${quoted}`;
  return existing === undefined || existing.trim() === "" ? own : `${existing} ${own}`;
}
