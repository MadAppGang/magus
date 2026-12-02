import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { paneIO } from "./mux/io";

type Marks = Record<string, string | null>;

const cleanup: (() => void)[] = [];
const testTimeout = 12_000;

afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

function startWindow() {
  const dir = mkdtempSync(join(tmpdir(), "qa-mux-"));
  const socket = join(dir, "sock");
  const env = { ...process.env };
  delete env.TMUX;
  delete env.TMUX_PANE;
  delete env.ENV;
  let started = false;

  function tmux(argv: readonly string[]): { ok: boolean; out: string } {
    const result = Bun.spawnSync(["tmux", "-S", socket, "-f", devNull, ...argv], {
      cwd: dir,
      env,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 2_000,
    });
    const ok = result.exitCode === 0;
    const stdout = result.stdout.toString().trim();
    return { ok, out: ok ? stdout : [stdout, result.stderr.toString().trim()].filter(Boolean).join("\n") };
  }

  function run(...argv: string[]): string {
    const result = tmux(argv);
    if (!result.ok) throw new Error(`tmux ${argv.join(" ")} failed: ${result.out}`);
    return result.out;
  }

  cleanup.push(() => {
    try {
      if (started) run("kill-server");
      else tmux(["kill-server"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const main = run("new-session", "-d", "-s", "qa", "-x", "120", "-y", "40", "-P", "-F", "#{pane_id}", "sh", "-i");
  started = true;

  function split(...flags: string[]): string {
    return run("split-window", "-d", "-h", "-t", main, "-P", "-F", "#{pane_id}", ...flags, "sh", "-i");
  }

  function stamp(id: string, overrides: Marks = {}): void {
    const marks: Marks = {
      "@mcp_pane": id,
      "@mcp_owner": "agent",
      "@mcp_session": "current-session",
      "@mcp_kind": "beside",
      "@mcp_agent": main,
      "@mcp_slot": "1",
      ...overrides,
    };
    for (const [key, value] of Object.entries(marks)) {
      if (value !== null) run("set-option", "-p", "-t", id, key, value);
    }
  }

  function family() {
    const result = paneIO("tmux", { tmux }).family(main);
    if (!result.ok) throw new Error(`family(${main}) failed: ${result.error}`);
    return result;
  }

  return { main, run, split, stamp, family };
}

describe("tmux family()", () => {
  test("[REQ-19] includes a slot stamped for the manager", () => {
    const window = startWindow();
    const slot = window.split();
    window.stamp(slot);

    expect(window.family().slots).toEqual(new Set([slot]));
  }, testTimeout);

  test("[REQ-19] excludes a slot stamped for another pane", () => {
    const window = startWindow();
    const other = window.split();
    const slot = window.split();
    window.stamp(slot, { "@mcp_agent": other });

    expect(window.family().slots).toEqual(new Set());
  }, testTimeout);

  test("[REQ-19] excludes a slot without an opener stamp", () => {
    const window = startWindow();
    const slot = window.split();
    window.stamp(slot, { "@mcp_agent": null });

    expect(window.family().slots).toEqual(new Set());
  }, testTimeout);

  test("[REQ-19] includes both current and earlier sessions' slots when the manager stamp matches", () => {
    const window = startWindow();
    const current = window.split();
    const earlier = window.split();
    window.stamp(current);
    window.stamp(earlier, { "@mcp_session": "earlier-session", "@mcp_slot": "2" });

    expect(window.family().slots).toEqual(new Set([current, earlier]));
  }, testTimeout);

  const incomplete = [
    ["no slot mark", (): Marks => ({ "@mcp_slot": null })],
    ["a non-agent owner", (): Marks => ({ "@mcp_owner": "user" })],
    ["a mismatched pane witness", (main: string): Marks => ({ "@mcp_pane": main })],
  ] as const;

  for (const [description, override] of incomplete) {
    test(`[REQ-19] excludes a pane with ${description}`, () => {
      const window = startWindow();
      const pane = window.split();
      window.stamp(pane, override(window.main));

      expect(window.family().slots).toEqual(new Set());
    }, testTimeout);
  }

  test("[REQ-19] excludes an ordinary split with no marks", () => {
    const window = startWindow();
    window.split();

    expect(window.family().slots).toEqual(new Set());
  }, testTimeout);

  test("[REQ-20] reports pane-index order, active pane and the full window size", () => {
    const window = startWindow();
    const left = window.split("-b");
    const right = window.split();
    window.run("select-pane", "-t", right);
    window.run("resize-window", "-t", "qa:", "-x", "132", "-y", "46");

    const { order, active, size, tab } = window.family();

    expect({ order, active, size, tab }).toEqual({
      order: [left, window.main, right],
      active: right,
      size: { columns: 132, rows: 46 },
      tab: null,
    });
  }, testTimeout);
});
