import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Sandbox } from "./process-testdata";

export function installPlaceTmux(s: Sandbox, pane = "%8", pid = process.pid): void {
  const path = join(s.bin, "tmux");
  writeFileSync(path, "#!" + process.execPath + " --no-env-file\n" + [
    "const args = process.argv.slice(2);",
    "if (!['display', 'display-message', 'list-panes'].includes(args[0])) process.exit(1);",
    "const fields = " + JSON.stringify({ pane_id: pane, pane_pid: String(pid), window_id: "@4", session_id: "$7", session_name: "test-session" }) + ";",
    "const format = args.find(s => s.includes('#{')) ?? '';",
    "console.log(format.replace(/#{(\\w+)}/g, (_, field) => fields[field] ?? ''));",
  ].join("\n"));
  chmodSync(path, 0o755);
}
