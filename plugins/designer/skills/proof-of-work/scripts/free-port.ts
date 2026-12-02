#!/usr/bin/env bun
/**
 * free-port.ts — prints one free TCP port on 127.0.0.1, for the frozen reference Storybook.
 *
 * Usage: bun free-port.ts
 */

const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
const { port } = server;
server.stop(true);
console.log(port);
