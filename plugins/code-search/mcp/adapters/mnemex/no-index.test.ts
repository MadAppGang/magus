/**
 * mnemex answers a project it has never indexed with an isError tool result, not an empty
 * payload. The text below was captured from mnemex v0.36.2 against an unindexed project.
 * That answer must read as index_missing with the index remedy, the same as the
 * empty-result path, and never as backend_unavailable.
 *
 * Run: bun test plugins/code-search/mcp/adapters/mnemex/no-index.test.ts
 */

import { describe, expect, test } from "bun:test";

import type { McpClient } from "../../transport/mcp-stdio-client";
import { create as createMnemex, INDEX_REMEDY } from "./index";

const NO_INDEX_TEXT = "Error: No index found at /tmp/unindexed/project. Run 'mnemex index' first.";

function clientAnswering(text: string): McpClient {
  const client: Partial<McpClient> = {
    listTools: async () => ({ ok: true, tools: [] }),
    call: async () => ({ ok: true, isError: true, content: [{ type: "text", text }] }),
    isPermanentlyUnready: () => false,
    lastFailure: () => undefined,
    dispose: async () => undefined,
    failureSeq: () => 0,
    streak: () => 0,
  };
  return client as McpClient;
}

function engineAnswering(text: string) {
  return createMnemex(
    { command: "unused" },
    {
      client: clientAnswering(text),
      projectDir: "/tmp/unindexed/project",
      fileExists: () => false,
      now: () => 0,
      log: () => undefined,
      probeTtlMs: 60_000,
    },
  );
}

describe("mnemex: an unindexed project's error", () => {
  test("reads as index_missing with the index remedy", async () => {
    const out = await engineAnswering(NO_INDEX_TEXT).capabilities.locateSymbol?.(
      { name: "withFileLock" },
      { limit: 20 },
    );
    expect(out?.results).toEqual([]);
    expect(out?.notes).toHaveLength(1);
    expect(out?.notes[0]).toMatchObject({ level: "error", code: "index_missing", remedy: INDEX_REMEDY });
    expect(out?.notes[0]?.message).toContain("No index found");
  });

  test("any other upstream error keeps its own code", async () => {
    const out = await engineAnswering("Error: database is locked").capabilities.locateSymbol?.(
      { name: "withFileLock" },
      { limit: 20 },
    );
    expect(out?.notes[0]?.code).not.toBe("index_missing");
  });
});
