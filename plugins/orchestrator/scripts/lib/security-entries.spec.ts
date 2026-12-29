import { createHash } from "node:crypto";
import { expect, test } from "bun:test";
import { parseSecurity } from "./security-entries";

const header = "# Security decisions: work/api";
const body = [
  "## S1: Restrict export access",
  "Where: Export API",
  "Choice: Limit to the current account",
  "Risk: Export exposes account data",
  "Alternative: Require a separate export role",
];
const canonical = body.join("\n");
const digest = createHash("sha256").update(canonical).digest("hex").slice(0, 12);
const file = (entry: string) => header + "\n\n" + entry + "\n";

test("[REQ-1304] distinguishes an empty sitting from an incomplete security file", () => {
  expect(parseSecurity(file("No security decisions"))).toEqual({ ok: true, none: true, entries: [] });
  expect(parseSecurity(file(""))).toMatchObject({ ok: false, error: expect.any(String) });
});

test("[REQ-1304] computes each entry digest without its Status or trailing whitespace", () => {
  const first = body.map(line => line + "  ").join("\n");
  const second = canonical.replace("S1: Restrict export access", "S2: Review retention");
  const result = parseSecurity(file(first + "\nStatus: approved " + digest + "\n \n\n" + second + "\nStatus: draft"));
  expect(result).toMatchObject({ ok: true, none: false, entries: [
    { id: "S1", title: "Restrict export access", digest, state: "approved" },
    { id: "S2", title: "Review retention", digest: createHash("sha256").update(second).digest("hex").slice(0, 12), state: "draft" },
  ] });
});

for (const index of [0, 1, 2, 3, 4]) {
  test(`[REQ-1304] an edit to ${body[index]!.split(":")[0]} invalidates approval`, () => {
    const changed = body.map((line, i) => i === index ? line + " revised" : line).join("\n");
    expect(parseSecurity(file(changed + "\nStatus: approved " + digest))).toMatchObject({
      ok: true, none: false, entries: [{
        id: "S1", state: "changed", digest: createHash("sha256").update(changed).digest("hex").slice(0, 12),
      }],
    });
  });
}

test("[REQ-1304] a repeated ID, missing field or invalid status does not parse", () => {
  const draft = canonical + "\nStatus: draft";
  expect(parseSecurity(file(draft))).toMatchObject({ ok: true, entries: [{ id: "S1", state: "draft", digest }] });
  const malformed = [
    draft + "\n\n" + draft,
    ...[1, 2, 3, 4].map(index => body.filter((_, i) => i !== index).join("\n") + "\nStatus: draft"),
    canonical,
    canonical + "\nStatus: accepted",
    canonical + "\nStatus: approved",
  ];
  for (const entry of malformed) {
    expect(parseSecurity(file(entry))).toMatchObject({ ok: false, error: expect.any(String) });
  }
});

for (const [caseName, content, line, allowed] of [
  ["prose before the first entry", "Unexpected text\n" + canonical + "\nStatus: draft", 3, canonical + "\nStatus: draft"],
  ["an empty marker repeated", "No security decisions\nNo security decisions", 4, "No security decisions"],
  ["an empty marker beside an entry", "No security decisions\n\n" + canonical + "\nStatus: draft", 3, canonical + "\nStatus: draft"],
] as const) {
  test(`[REQ-1115] security file reports the line for ${caseName}`, () => {
    expect(parseSecurity(file(content))).toMatchObject({
      ok: false, error: expect.stringMatching(new RegExp("\\bline " + line + "\\b", "i")),
    });
    expect(parseSecurity(file(allowed)).ok).toBe(true);
  });
}
