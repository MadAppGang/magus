import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boardPanes, withNewToken, type BoardFile } from "./board-file";
import { sandbox } from "./process-testdata";

const key = "t-0123456789ab";
const now = 90_000;
const version = "3.2.1";
const watcher = { pid: 401, procStart: "Thu Jan  1 00:00:00 2026" };
const file: BoardFile = { schema: 1, key, mux: "herdr", pane: "w1:p2", witness: "term_2",
  token: "0123456789abcdef", version, watcher, openedAt: now - 15_000 };
test("[REQ-1156] rotating a token preserves identity but clears the watcher and resets the age and version", () => {
  const token = "0011223344556677";
  expect(withNewToken(file, token, "3.2.2", now)).toEqual({ ...file, token, version: "3.2.2", watcher: null, openedAt: now });
  expect(file.watcher).toEqual(watcher);
});

test("[REQ-1157] a moved board is found by witness, not by a pane id that another terminal now uses", () => {
  const s = sandbox();
  try {
    const dir = join(s.ctx.stateDir, "boards");
    mkdirSync(dir);
    writeFileSync(join(dir, key + ".json"), JSON.stringify(file));
    writeFileSync(join(dir, "t-000000000001.json"), JSON.stringify({ ...file, key: "t-000000000001", pane: "w1:p8", witness: "old-terminal" }));
    const live: Parameters<typeof boardPanes>[1] = new Map<string, string>([
      ["w1:p2", "new-terminal"], ["w2:p4", file.witness], ["w1:p8", "replacement"],
    ]);
    expect([...boardPanes(s.ctx, live)]).toEqual(["w2:p4"]);
  } finally { s.cleanup(); }
});
