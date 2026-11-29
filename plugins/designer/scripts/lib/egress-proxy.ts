/**
 * egress-proxy.ts — the network boundary for untrusted and offline captures.
 *
 * Chromium is launched with every request (loopback included) sent to this proxy and with no
 * name resolution of its own (`chromiumArgs` in `capture-policy.ts`). The proxy handles plain
 * HTTP (absolute-form requests) and `CONNECT` (which carries `https:`, `ws:` and `wss:`).
 *
 * For each request it resolves the host once, to every address; refuses when any address is
 * blocked; and connects to the exact address it checked, so a second lookup cannot rebind the
 * name. Redirects arrive as new requests and pass the same check. Each connection carries one
 * request (`Connection: close` both ways), so a kept-alive proxy connection cannot carry a
 * second request to another host past the check.
 *
 * Modes:
 *   filter    untrusted: refuse blocked destinations, allow the rest. `allowOrigins` names the
 *             one loopback origin the user typed as the input, which is allowed as-is.
 *   deny-all  offline: refuse everything.
 *
 * Every refusal is recorded in `blocked`. The resolver and the classifier are injectable for
 * tests; production uses the system resolver and `blockedReason`.
 */

import { lookup } from "node:dns/promises";
import { isIP, createConnection, createServer, type Server, type Socket } from "node:net";

import { blockedReason } from "./capture-policy.ts";

export interface AllowedOrigin {
  scheme: "http" | "https";
  host: string;
  port: number;
}

export interface BlockedRequest {
  url: string;
  reason: string;
}

export interface EgressProxyOptions {
  mode: "filter" | "deny-all";
  allowOrigins?: readonly AllowedOrigin[];
  /** Every address of `host`. Default: the system resolver. */
  resolve?: (host: string) => Promise<string[]>;
  /** Why an address is blocked, or null. Default: `blockedReason`. */
  classify?: (address: string) => string | null;
}

export interface EgressProxy {
  port: number;
  blocked: BlockedRequest[];
  /** Requests forwarded. */
  forwarded: number;
  close(): Promise<void>;
}

const MAX_HEAD_BYTES = 64 * 1024;

async function systemResolve(host: string): Promise<string[]> {
  const found = await lookup(host, { all: true, verbatim: true });
  return found.map((a) => a.address);
}

function stripBrackets(host: string): string {
  return host.replace(/^\[|\]$/g, "");
}

/** `host:port` of a CONNECT target, IPv6 literals in brackets. */
function parseAuthority(authority: string): { host: string; port: number } | null {
  const m = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(authority);
  if (m === null) return null;
  const port = Number(m[2]);
  if (port < 1 || port > 65535) return null;
  return { host: stripBrackets(m[1] as string), port };
}

function refuse(socket: Socket, status: string, reason: string): void {
  const body = `designer egress policy: ${reason}\n`;
  socket.end(`HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
}

export async function startEgressProxy(options: EgressProxyOptions): Promise<EgressProxy> {
  const resolveHost = options.resolve ?? systemResolve;
  const classify = options.classify ?? blockedReason;
  const allow = options.allowOrigins ?? [];
  const state: EgressProxy = { port: 0, blocked: [], forwarded: 0, close: async () => {} };

  const isAllowedOrigin = (scheme: "http" | "https" | "connect", host: string, port: number): boolean =>
    allow.some(
      (o) => stripBrackets(o.host).toLowerCase() === host.toLowerCase() && o.port === port && (scheme === "connect" || o.scheme === scheme),
    );

  /** Every address that passed the check, to try in order, or the reason the destination is refused. */
  const check = async (host: string, port: number, scheme: "http" | "connect"): Promise<{ addresses: string[] } | { reason: string }> => {
    if (options.mode === "deny-all") return { reason: "offline capture: no network" };
    let addresses: string[];
    if (isIP(host) !== 0) {
      addresses = [host];
    } else {
      try {
        addresses = await resolveHost(host);
      } catch (e) {
        return { reason: `${host} does not resolve (${(e as Error).message})` };
      }
    }
    if (addresses.length === 0) return { reason: `${host} does not resolve` };
    if (!isAllowedOrigin(scheme, host, port)) {
      for (const address of addresses) {
        const why = classify(address);
        if (why !== null) return { reason: `${host} resolves to a blocked address: ${why}` };
      }
    }
    return { addresses };
  };

  /**
   * Connects to the first of `addresses` that accepts, in order: `localhost` resolving to
   * `::1` first must still reach a server bound to 127.0.0.1 only.
   */
  const connectAny = (addresses: readonly string[], port: number): Promise<Socket> =>
    new Promise((ok, fail) => {
      let i = 0;
      const next = (): void => {
        const address = addresses[i++];
        if (address === undefined) {
          fail(new Error("no address accepted the connection"));
          return;
        }
        const s = createConnection({ host: address, port });
        const onError = (): void => {
          s.destroy();
          next();
        };
        s.once("error", onError);
        s.once("connect", () => {
          s.off("error", onError);
          ok(s);
        });
      };
      next();
    });

  /**
   * Relays an upstream HTTP response with its head rewritten to `Connection: close`, so the
   * browser never reuses this socket for a second request the proxy would not check.
   */
  const relayClosing = (client: Socket, upstream: Socket): void => {
    let head = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk]);
      let end = head.indexOf("\r\n\r\n");
      // Interim responses (100 Continue, 103 Early Hints) pass through as they are; the head
      // to rewrite is the final one that follows them.
      while (end !== -1 && /^HTTP\/1\.[01] 1(?!01)\d\d\b/.test(head.subarray(0, end).toString("latin1"))) {
        client.write(head.subarray(0, end + 4));
        head = head.subarray(end + 4);
        end = head.indexOf("\r\n\r\n");
      }
      if (end === -1) {
        if (head.length > MAX_HEAD_BYTES) {
          upstream.destroy();
          client.destroy();
        }
        return;
      }
      upstream.off("data", onData);
      const lines = head.subarray(0, end).toString("latin1").split("\r\n");
      const kept = lines.filter((l, n) => n === 0 || !/^(connection|proxy-connection|keep-alive):/i.test(l));
      client.write(`${[...kept, "Connection: close", "Proxy-Connection: close"].join("\r\n")}\r\n\r\n`, "latin1");
      const rest = head.subarray(end + 4);
      if (rest.length > 0) client.write(rest);
      upstream.pipe(client);
    };
    upstream.on("data", onData);
    client.pipe(upstream);
    const destroyBoth = (): void => {
      client.destroy();
      upstream.destroy();
    };
    client.on("error", destroyBoth);
    upstream.on("error", destroyBoth);
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.end());
  };

  const pipeTogether = (client: Socket, upstream: Socket): void => {
    client.pipe(upstream);
    upstream.pipe(client);
    const destroyBoth = (): void => {
      client.destroy();
      upstream.destroy();
    };
    client.on("error", destroyBoth);
    upstream.on("error", destroyBoth);
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.end());
  };

  const handle = (client: Socket): void => {
    let head = Buffer.alloc(0);
    client.on("error", () => client.destroy());
    const onData = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) {
        if (head.length > MAX_HEAD_BYTES) {
          client.off("data", onData);
          refuse(client, "431 Request Header Fields Too Large", "request head too large");
        }
        return;
      }
      client.off("data", onData);
      client.pause();
      const headText = head.subarray(0, end).toString("latin1");
      const rest = head.subarray(end + 4);
      void route(client, headText, rest);
    };
    client.on("data", onData);
  };

  const route = async (client: Socket, headText: string, rest: Buffer): Promise<void> => {
    const lines = headText.split("\r\n");
    const [method, target, version] = (lines[0] ?? "").split(" ");
    if (method === undefined || target === undefined || version === undefined) {
      refuse(client, "400 Bad Request", "malformed request line");
      return;
    }

    if (method.toUpperCase() === "CONNECT") {
      const authority = parseAuthority(target);
      if (authority === null) {
        refuse(client, "400 Bad Request", `bad CONNECT target ${target}`);
        return;
      }
      const verdict = await check(authority.host, authority.port, "connect");
      if ("reason" in verdict) {
        state.blocked.push({ url: `connect://${target}`, reason: verdict.reason });
        refuse(client, "403 Forbidden", verdict.reason);
        return;
      }
      connectAny(verdict.addresses, authority.port).then(
        (upstream) => {
          state.forwarded++;
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (rest.length > 0) upstream.write(rest);
          pipeTogether(client, upstream);
          client.resume();
        },
        () => {
          if (!client.destroyed) refuse(client, "502 Bad Gateway", `cannot connect to ${target}`);
        },
      );
      return;
    }

    let url: URL;
    try {
      url = new URL(target);
    } catch {
      refuse(client, "400 Bad Request", "proxy requests must use an absolute URL");
      return;
    }
    if (url.protocol !== "http:") {
      state.blocked.push({ url: target, reason: `${url.protocol} is not proxied` });
      refuse(client, "403 Forbidden", `${url.protocol} is not proxied`);
      return;
    }
    const host = stripBrackets(url.hostname);
    const port = url.port === "" ? 80 : Number(url.port);
    const verdict = await check(host, port, "http");
    if ("reason" in verdict) {
      state.blocked.push({ url: url.href, reason: verdict.reason });
      refuse(client, "403 Forbidden", verdict.reason);
      return;
    }

    const hop = /^(connection|proxy-connection|keep-alive|proxy-authorization|proxy-authenticate|te|trailer|upgrade):/i;
    const headers = lines.slice(1).filter((l) => l !== "" && !hop.test(l));
    const outHead = [`${method} ${url.pathname}${url.search} ${version}`, ...headers, "Connection: close", "", ""].join("\r\n");
    connectAny(verdict.addresses, port).then(
      (upstream) => {
        state.forwarded++;
        upstream.write(outHead, "latin1");
        if (rest.length > 0) upstream.write(rest);
        relayClosing(client, upstream);
        client.resume();
      },
      () => {
        if (!client.destroyed) refuse(client, "502 Bad Gateway", `cannot connect to ${url.host}`);
      },
    );
  };

  const server: Server = createServer(handle);
  const sockets = new Set<Socket>();
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => ok());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("egress proxy did not bind a TCP port");
  state.port = address.port;
  state.close = () =>
    new Promise<void>((ok) => {
      for (const s of sockets) s.destroy();
      server.close(() => ok());
    });
  return state;
}
