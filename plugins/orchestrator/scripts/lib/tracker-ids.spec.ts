import { expect, test } from "bun:test";
import { issueOf, issuesIn, learn, oneLayer, type TrackerIds } from "./tracker-ids";
import { OWN, SUB, OTHER, OWN_KEY, SUB_KEY, OTHER_KEY, SERVER, issuePage } from "./testdata/linear-issues";

const at = 10_000;
const day = 24 * 60 * 60 * 1000;
const claimed = [OWN_KEY];
const empty = (): TrackerIds => ({ schema: 1, key: "l-000000000002", servers: {} });
const seeded = () => learn(empty(), SERVER, issuesIn(issuePage()), claimed, at);

for (const [name, response] of [
  ["object", issuePage()],
  ["JSON string", JSON.stringify(issuePage())],
  ["text blocks", [{ type: "text", text: JSON.stringify(issuePage()) }, { type: "text", text: "{}" }]],
] as const) {
  test(`[REQ-907] extracts one issue and its untyped sub-issue from ${name}`, () => {
    expect(issuesIn(response)).toEqual([{
      key: OWN_KEY, uuid: OWN, parent: { key: null },
      subIssues: { complete: true, items: [{ key: SUB_KEY, uuid: SUB }] },
    }]);
  });
}

test("[REQ-907] never parses an issue-shaped description or a second encoded layer", () => {
  const embedded = JSON.stringify(issuePage());
  expect(issuesIn(JSON.stringify({ description: embedded }))).toEqual([]);
  expect(issuesIn(JSON.stringify(embedded))).toEqual([]);
  expect(oneLayer("{")).toBeNull();
});

for (const [offset, more] of [[1, false], [0, true]] as const) {
  test(`[REQ-908] partial page offset=${offset} hasMore=${more} adds without removing`, () => {
    const patch = issuePage(offset, more, [{ id: OTHER, title: "Another child", identifier: OTHER_KEY }]);
    const ids = learn(seeded(), SERVER, issuesIn(patch), claimed, at + 100);
    expect(ids.servers[SERVER]?.[SUB_KEY]).toEqual({ uuid: SUB, parent: OWN_KEY, at });
    expect(ids.servers[SERVER]?.[OTHER_KEY]).toEqual({ uuid: OTHER, parent: OWN_KEY, at: at + 100 });
  });
}

test("[REQ-908] a complete page replaces an old child and refreshes the ones it shows", () => {
  const initial = learn(seeded(), SERVER, issuesIn(issuePage(0, true, [{ id: OTHER, title: "Another child", identifier: OTHER_KEY }])), claimed, at);
  const ids = learn(initial, SERVER, issuesIn(issuePage()), claimed, at + 100);
  expect(ids.servers[SERVER]?.[SUB_KEY]).toEqual({ uuid: SUB, parent: OWN_KEY, at: at + 100 });
  expect(issueOf(ids, SERVER, OTHER, claimed, at + 100)).toBeNull();
});

test("[REQ-908] direct parent evidence refreshes, missing evidence leaves it alone, and a move removes it", () => {
  const child = { type: "Issue", id: SUB, identifier: SUB_KEY };
  const ids = learn(empty(), SERVER, issuesIn({ ...child, parentIssue: { identifier: OWN_KEY } }), claimed, at);
  expect(issueOf(ids, SERVER, SUB_KEY, claimed, at)).toEqual({ key: SUB_KEY, relation: "sub-issue" });
  expect(learn(ids, SERVER, issuesIn(child), claimed, at + 1)).toBe(ids);
  expect(learn(ids, SERVER, issuesIn({ ...child, parentIssue: { id: OWN } }), claimed, at + 1)).toBe(ids);
  for (const parentIssue of [null, { identifier: OTHER_KEY }]) {
    expect(issueOf(learn(ids, SERVER, issuesIn({ ...child, parentIssue }), claimed, at + 1), SERVER, SUB, claimed, at + 1)).toBeNull();
  }
});

test("[REQ-908] direct evidence expires after 24 hours, own IDs do not, and lookup stays on one server", () => {
  const ids = seeded();
  expect(issueOf(ids, SERVER, SUB, claimed, at + day)).toEqual({ key: SUB_KEY, relation: "sub-issue" });
  expect(issueOf(ids, SERVER, SUB, claimed, at + day + 1)).toEqual({ key: SUB_KEY, relation: "stale" });
  expect(issueOf(ids, SERVER, OWN, claimed, at + 30 * day)).toEqual({ key: OWN_KEY, relation: "own" });
  expect(issueOf(ids, "another-linear", OWN, claimed, at)).toBeNull();
});

for (const name of ["ListIssues", "list_issues"]) {
  test(`[REQ-920] ${name} reads valid top-level rows in each text document`, () => {
    const block = (value: unknown) => ({ type: "text", text: JSON.stringify(value) });
    const rows = [
      { id: OWN, identifier: OWN_KEY },
      { id: "", identifier: SUB_KEY }, { id: 42, identifier: SUB_KEY },
      { id: SUB, identifier: "" }, { id: SUB, identifier: null },
    ];
    const response = [
      block({ issues: rows, metadata: { issues: [{ id: SUB, identifier: "DEMO-10" }] } }),
      block({ issues: [{ id: OTHER, identifier: OTHER_KEY }] }),
      block({ entities: [{ type: "Issue", id: SUB, identifier: SUB_KEY }] }),
    ];

    expect(issuesIn(response, name).map(({ key, uuid }) => [key, uuid]).sort()).toEqual([
      [OWN_KEY, OWN], [SUB_KEY, SUB], [OTHER_KEY, OTHER],
    ]);
  });
}

test("[REQ-920] ListIssues uses an empty issues array and falls back only when there is no issues array", () => {
  const entities = [{ type: "Issue", id: OWN, identifier: OWN_KEY }];

  for (const name of ["ListIssues", "list_issues"]) {
    expect(issuesIn({ issues: [], entities }, name)).toEqual([]);
    expect(issuesIn({ issues: null, entities }, name).map(({ key }) => key)).toEqual([OWN_KEY]);
  }
});

test("[REQ-920] tools other than ListIssues require an Issue type, even at the top-level issues array", () => {
  const response = { issues: [
    { id: OWN, identifier: OWN_KEY },
    { type: "Issue", id: SUB, identifier: SUB_KEY },
  ] };

  for (const name of [undefined, "RetrieveEntities", "get_issue", "SearchEntities"]) {
    expect(issuesIn(response, name).map(({ key }) => key)).toEqual([SUB_KEY]);
  }
});

test("[REQ-921] the walk stops at valid and malformed typed issues, exposing only their relations", () => {
  const nested = { type: "Issue", id: OTHER, identifier: OTHER_KEY };
  const valid = {
    ...issuePage().entities[0]!,
    description: { nested },
    parentIssue: nested,
    subIssues: {
      page: { offset: 0, hasMore: false },
      items: [{ type: "Issue", id: SUB, identifier: SUB_KEY }],
    },
  };

  expect(issuesIn({ entities: [valid, { type: "Issue", id: OWN, nested }] })).toEqual([{
    key: OWN_KEY, uuid: OWN, parent: { key: OTHER_KEY },
    subIssues: { complete: true, items: [{ key: SUB_KEY, uuid: SUB }] },
  }]);
  expect(issuesIn({ type: "Issue", identifier: OWN_KEY, nested })).toEqual([]);
});

test("[REQ-922] malformed sub-issue items make the page partial without removing a known child", () => {
  const parent = issuePage().entities[0]!;
  const found = issuesIn({ ...parent, subIssues: { ...parent.subIssues, items: [
    { id: OTHER, identifier: OTHER_KEY },
    { id: SUB }, { identifier: SUB_KEY }, { id: 1, identifier: SUB_KEY },
  ] } });

  expect(found[0]?.subIssues).toEqual({
    complete: false, items: [{ key: OTHER_KEY, uuid: OTHER }],
  });
  const ids = learn(seeded(), SERVER, found, claimed, at + 100);
  expect(ids.servers[SERVER]?.[SUB_KEY]).toEqual({ uuid: SUB, parent: OWN_KEY, at });
});

test("[REQ-922] either non-string sub-issue field by itself makes a page incomplete", () => {
  const parent = issuePage().entities[0]!;
  for (const row of [{ id: OTHER, identifier: 42 }, { id: 42, identifier: OTHER_KEY }]) {
    const found = issuesIn({ ...parent, subIssues: { page: { offset: 0, hasMore: false }, items: [row] } });

    expect(found[0]?.subIssues).toEqual({ complete: false, items: [] });
    const ids = learn(seeded(), SERVER, found, claimed, at + 100);
    expect(ids.servers[SERVER]?.[SUB_KEY]).toEqual({ uuid: SUB, parent: OWN_KEY, at });
  }
});

test("[REQ-922] an empty complete page removes known children, but incorrect page field types do not", () => {
  const parent = issuePage(0, false, []).entities[0]!;
  for (const [page, complete] of [
    [{ offset: 0, hasMore: false }, true],
    [{ offset: "0", hasMore: false }, false],
    [{ offset: 0, hasMore: "false" }, false],
    [{ offset: 0 }, false],
    [{ hasMore: false }, false],
  ] as const) {
    const found = issuesIn({ ...parent, subIssues: { page, items: [] } });
    expect(found[0]?.subIssues).toEqual({ complete, items: [] });
    const ids = learn(seeded(), SERVER, found, claimed, at + 100);
    if (complete) expect(issueOf(ids, SERVER, SUB, claimed, at + 100)).toBeNull();
    else expect(issueOf(ids, SERVER, SUB, claimed, at + 100)).toEqual({ key: SUB_KEY, relation: "sub-issue" });
  }
});
