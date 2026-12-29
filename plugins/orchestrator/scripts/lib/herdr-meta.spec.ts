import { describe, expect, test } from "bun:test";
import { herdrTitle, herdrLabels, herdrMetaArgv, herdrClearArgv } from "./herdr-meta";
import { record, taskRows, NOW, MANAGER } from "../../tests/testdata";

describe("herdr metadata [R2.1–R2.3; §4.5, final metadata decisions]", () => {
  test("[REQ-10, REQ-11] TEST-402 only an explicit block marks title; idle labels omit session dependencies", () => {
    const r = record({
      tasks: taskRows(),
      deps: [
        { kind: "session", ref: "worker", since: NOW - 300, doneAt: null, note: null },
        { kind: "pr", ref: "https://github.com/example/product/pull/9", since: NOW - 200, doneAt: NOW - 100, note: null },
        { kind: "release", ref: "api 2.0", since: NOW - 100, doneAt: null, note: null },
      ],
    });
    expect(herdrTitle(r)).toBe("manager · example/product#7");
    expect(herdrLabels(r)).toEqual([
      "working=example/product#7 1/2",
      "idle=example/product#7 1/2 · waits release api 2.0",
      "blocked=example/product#7 needs you", "done=example/product#7 done",
    ]);
    expect(herdrTitle({ ...r, blocked: { reason: "choose", since: NOW } })).toBe("manager · example/product#7 · blocked");
    expect(herdrTitle({ ...r, ticket: null })).toBe("manager · api-manager");
    expect(herdrTitle({ ...r, ticket: null, name: null })).toBe("manager · " + MANAGER);
    expect(herdrLabels({ ...r, tasks: [], deps: [r.deps[0]!] })[1]).toBe("idle=example/product#7");
  });

  test("[REQ-10, REQ-11] TEST-403 publishes pane-first full labels with record updatedAt, clears both fields with current sequence", () => {
    const r = record({ herdr: { pane: "pane-a", tab: null, workspace: null }, updatedAt: NOW });
    expect(herdrMetaArgv(r, NOW + 99)).toEqual([
      "herdr", "pane", "report-metadata", "pane-a", "--source", "orchestrator",
      "--title", "manager · example/product#7",
      "--state-label", "working=example/product#7", "--state-label", "idle=example/product#7",
      "--state-label", "blocked=example/product#7 needs you", "--state-label", "done=example/product#7 done",
      "--seq", String(NOW),
    ]);
    expect(herdrMetaArgv({ ...r, herdr: null })).toBeNull();
    expect(herdrClearArgv("pane-a", NOW + 1)).toEqual([
      "herdr", "pane", "report-metadata", "pane-a", "--source", "orchestrator",
      "--clear-title", "--clear-state-labels", "--seq", String(NOW + 1),
    ]);
  });
});

test("[REQ-1111] herdr directs a blocked child's needs to its manager", () => {
  const manager = record({ blocked: { reason: "Choose a region", since: NOW } });
  const child = { ...manager, role: "child" as const, ticket: null, name: "api-child" };
  expect(herdrLabels(child)).toContain("blocked=api-child blocked, with its manager");
  expect(herdrLabels(child)).not.toContain("blocked=api-child needs you");
  expect(herdrLabels(manager)).toContain("blocked=example/product#7 needs you");
});
