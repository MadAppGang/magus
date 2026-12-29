// Whether a pane's shell is ready to take a command line.

import type { PaneIO } from "./io.ts";

/** How long a new pane's shell may take to draw its prompt; on a loaded machine that is well over 15 s. */
export const SHELL_READY_MS = 45_000;
const SHELL_STABLE_MS = 700;
const SCREEN_POLL_MS = 100;

/**
 * Waits up to `waitMs` for the pane's shell. It is ready once it runs nothing
 * else and has drawn its prompt: a non-empty screen unchanged for a moment.
 */
export function waitForShell(io: PaneIO, pane: string, waitMs = SHELL_READY_MS): boolean {
  const deadline = Date.now() + waitMs;
  let last = "";
  let stableSince = 0;
  for (;;) {
    const read = io.read(pane, { lines: 0, source: "visible" });
    const screen = read.ok ? read.text.trim() : "";
    const now = Date.now();
    if (screen !== last) {
      last = screen;
      stableSince = now;
    } else if (screen !== "" && now - stableSince >= SHELL_STABLE_MS && io.shellForeground(pane) === true) {
      return true;
    }
    if (now > deadline) return false;
    Bun.sleepSync(SCREEN_POLL_MS);
  }
}
