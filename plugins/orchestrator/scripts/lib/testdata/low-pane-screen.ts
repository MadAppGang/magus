/** Draw a prompt with two reserved columns on each side and optional clipped rows. */
export function lowPaneScreen(line: string, width: number, {
  top = 0, bottom = 0, fillBeforeLongWord = false,
} = {}): string {
  const capacity = width - 4;
  const rows: string[] = [];
  let row = "";
  for (let word of line ? line.split(" ") : []) {
    if (row && row.length + 1 + word.length > capacity) {
      const remaining = capacity - row.length - 1;
      if (fillBeforeLongWord && word.length > capacity && remaining > 0) {
        row += " " + word.slice(0, remaining);
        word = word.slice(remaining);
      }
      rows.push(row);
      row = "";
    }
    while (word.length > capacity) {
      rows.push(word.slice(0, capacity));
      word = word.slice(capacity);
    }
    if (word) row += (row ? " " : "") + word;
  }
  if (row || rows.length === 0) rows.push(row);
  if (top + bottom >= rows.length) throw new Error("Leave at least one visible input row");

  const title = " sample-session ─";
  const topMark = top ? `─── ↑ ${top} more ` : "";
  const bottomMark = bottom ? `─── ↓ ${bottom} more ` : "";
  return [
    topMark.padEnd(width - title.length, "─") + title,
    ...rows.slice(top, rows.length - bottom).map((text, index) => (top || index ? "  " : "❯ ") + text),
    bottomMark.padEnd(width, "─"),
  ].join("\n");
}

// Keep the input and footer from the measured captures. Substitutions preserve column widths.
export const measuredLine = "/dev:dev EX-123 https://linear.app/x/issue/EX-123 You are a child session of 99aa507f-2525-43a4-b5c3-6d99751210c6: send every question to it with SendMessage, and open no question dialog and no plan dialog. — Your brief is in relative-dir/runner-501/s/877128190877/scratchpad/probes/live-r6/state/prompts/ex-123-initials-helper.1798548568423.brief.txt; read it before anything else.";
export const measuredScreens = [
  { height: 17, clipped: true, screen: [
    "                                            137662 tokens",
    "─── ↑ 5 more ───────────────────── ex-123-initials-helper ─",
    "  relative-dir/runner-501/s/877128190877/scratchpad/probe",
    "  s/live-r6/state/prompts/ex-123-initials-helper.17985485",
    "  68423.brief.txt; read it before anything else.",
    "───────────────────────────────────────────────────────────",
    "  * Opus |  wt:ex-123-initials-helper  |  I  | $1.63",
    "  14m42s | 󰍛 586M | 🤖 +47/-3 | ██░░░░ 34%",
  ].join("\n") },
  { height: 20, clipped: true, screen: [
    "                                            137662 tokens",
    "─── ↑ 5 more ───────────────────── ex-123-initials-helper ─",
    "  relative-dir/runner-501/s/877128190877/scratchpad/probe",
    "  s/live-r6/state/prompts/ex-123-initials-helper.17985485",
    "  68423.brief.txt; read it before anything else.",
    "───────────────────────────────────────────────────────────",
    "  * Opus |  wt:ex-123-initials-helper  |  I  | $1.63",
    "  14m37s | 󰍛 587M | 🤖 +47/-3 | ██░░░░ 34%",
    "  ----- 5h:0% 7d:11% ↻3d17h",
    "  -- INSERT -- ⏵⏵ auto mode on (shift+tab to cycle)",
  ].join("\n") },
  { height: 24, clipped: true, screen: [
    "                                            137662 tokens",
    "─── ↑ 3 more ───────────────────── ex-123-initials-helper ─",
    "  question to it with SendMessage, and open no question",
    "  dialog and no plan dialog. — Your brief is in",
    "  relative-dir/runner-501/s/877128190877/scratchpad/probe",
    "  s/live-r6/state/prompts/ex-123-initials-helper.17985485",
    "  68423.brief.txt; read it before anything else.",
    "───────────────────────────────────────────────────────────",
    "  * Opus |  wt:ex-123-initials-helper  |  I  | $1.63",
    "  14m33s | 󰍛 586M | 🤖 +47/-3 | ██░░░░ 34%",
    "  ----- 5h:0% 7d:11% ↻3d17h",
    "  -- INSERT -- ⏵⏵ auto mode on (shift+tab to cycle)",
  ].join("\n") },
  { height: 40, clipped: false, screen: [
    "                                            137662 tokens",
    "────────────────────────────────── ex-123-initials-helper ─",
    "❯ /dev:dev EX-123 https://linear.app/x/issue/EX-123 You",
    "  are a child session of",
    "  99aa507f-2525-43a4-b5c3-6d99751210c6: send every",
    "  question to it with SendMessage, and open no question",
    "  dialog and no plan dialog. — Your brief is in",
    "  relative-dir/runner-501/s/877128190877/scratchpad/probe",
    "  s/live-r6/state/prompts/ex-123-initials-helper.17985485",
    "  68423.brief.txt; read it before anything else.",
    "───────────────────────────────────────────────────────────",
    "  * Opus |  wt:ex-123-initials-helper  |  I  | $1.63",
    "  4m39s | 󰍛 647M | 🤖 +47/-3 | ██░░░░ 34%",
    "  ----- 5h:0% 7d:11% ↻3d18h",
    "  -- INSERT -- ⏵⏵ auto mode on (shift+tab to cycle)",
  ].join("\n") },
];
