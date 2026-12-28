import { expect, test } from "bun:test";
import { isDeleteName, isLinearServer, linearClass, showsIssues, snakeName } from "./tracker-tools";
import catalog from "./testdata/linear-tool-names.json";

const entries = Object.entries(catalog);
const snake = (name: string) => name.replace(/[A-Z]/g, (letter, i) => (i ? "_" : "") + letter.toLowerCase());

test("[REQ-901] the captured catalog has 62 reads, four scoped writes, and 115 refused names", () => {
  expect(entries.filter(([, kind]) => kind === "read")).toHaveLength(62);
  expect(entries.filter(([, kind]) => kind === "refused")).toHaveLength(115);
  expect(entries.filter(([, kind]) => kind !== "read" && kind !== "refused")).toHaveLength(4);
});

for (const [name, kind] of entries) {
  for (const spelling of [name, snake(name)]) {
    test(`[REQ-901, REQ-902] classifies ${spelling} as ${kind}`, () => {
      expect<string>(linearClass(spelling)).toBe(kind);
    });
  }
}

for (const [name, kind] of [
  ["GetIssueTimeline", "read"], ["GetAndDeleteIssue", "refused"], ["ListAndArchive", "refused"],
  ["GetUpdateHistory", "refused"], ["ProbeIssue", "refused"], ["issue_read", "refused"],
] as const) {
  test(`[REQ-902] fallback classifies ${name} as ${kind}`, () => expect(linearClass(name)).toBe(kind));
}

test("[REQ-901, REQ-902] normalizes tool names and recognizes Linear servers and deletes", () => {
  expect(snakeName("getJiraIssue")).toBe("get_jira_issue");
  expect(snakeName("retrieve_entities")).toBe("retrieve_entities");
  expect(isLinearServer("claude_ai_Linear")).toBe(true);
  expect(isLinearServer("jira")).toBe(false);
  for (const name of ["DeleteComment", "RemoveIssue", "BulkDeleteIssues", "delete_attachment"]) {
    expect(isDeleteName(name)).toBe(true);
  }
  expect(isDeleteName("GetDeletedIssues")).toBe(false);
});

test("[REQ-909] only the four exact issue reads are trusted for learning", () => {
  for (const name of ["RetrieveEntities", "SearchEntities", "ListIssues", "get_issue"]) expect(showsIssues(name)).toBe(true);
  for (const name of ["ReadFile", "ListIssueLabels", "GetIssueTimeline", "UpdateIssue"]) expect(showsIssues(name)).toBe(false);
});

for (const word of [
  "and", "or", "then",
  "accept", "apply", "approve", "change", "check", "complete", "copy",
  "decline", "execute", "link", "lock", "modify", "notify", "patch",
  "promote", "react", "reject", "reply", "snooze", "split", "toggle", "vote",
]) {
  const pascal = word[0]!.toUpperCase() + word.slice(1);
  test(`[REQ-923] fallback refuses ${word} after a read verb in either spelling`, () => {
    expect(linearClass(`Get${pascal}Issue`)).toBe("refused");
    expect(linearClass(`get_${word}_issue`)).toBe("refused");
  });
}

for (const name of ["GetIssueMutate", "QueryMutation", "FetchIssueReassign"]) {
  test(`[REQ-933] fallback refuses ${name} in either spelling`, () => {
    expect(linearClass(name)).toBe("refused");
    expect(linearClass(snake(name))).toBe("refused");
  });
}

for (const name of ["CheckIssue", "CheckOutIssue", "ReadAllNotifications"]) {
  test(`[REQ-923] fallback keeps ${name} a read in either spelling`, () => {
    expect(linearClass(name)).toBe("read");
    expect(linearClass(snake(name))).toBe("read");
  });
}
