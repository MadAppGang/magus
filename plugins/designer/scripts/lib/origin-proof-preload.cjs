/**
 * origin-proof-preload.cjs — loaded into `storybook dev` through NODE_OPTIONS by `storybook.ts serve`.
 *
 * Answers `GET /__designer/origin?nonce=<32 hex>` on every HTTP server this Node process runs,
 * before the server's own handlers see the request, with `{ pid, proof }`: proof is HMAC-SHA256
 * over `<nonce>:<pid>:<local port>`, keyed by the secret in DESIGNER_STORYBOOK_SECRET. The
 * computation matches `originProof` in `origin-proof.ts`.
 *
 * The secret is removed from this process's environment once read, so processes Storybook
 * spawns do not inherit it. Without the variable the preload does nothing.
 */
"use strict";

const { createHmac } = require("node:crypto");
const http = require("node:http");

const PATH = "/__designer/origin";
const NONCE = /^[0-9a-f]{32}$/;
const secret = process.env.DESIGNER_STORYBOOK_SECRET;
delete process.env.DESIGNER_STORYBOOK_SECRET;

if (typeof secret === "string" && /^[0-9a-f]{64}$/.test(secret)) {
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function designerOriginEmit(event, req, res) {
    if (event === "request" && typeof req.url === "string" && (req.url === PATH || req.url.startsWith(`${PATH}?`))) {
      const nonce = new URL(req.url, "http://127.0.0.1").searchParams.get("nonce") || "";
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      if (!NONCE.test(nonce)) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "nonce must be 32 hex characters" }));
        return true;
      }
      const port = req.socket.localPort;
      const proof = createHmac("sha256", secret).update(`${nonce}:${process.pid}:${port}`).digest("hex");
      res.end(JSON.stringify({ pid: process.pid, proof }));
      return true;
    }
    return emit.apply(this, arguments);
  };
}
