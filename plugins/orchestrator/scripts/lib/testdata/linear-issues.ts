export const OWN = "11111111-1111-4111-8111-111111111111";
export const SUB = "22222222-2222-4222-8222-222222222222";
export const OTHER = "33333333-3333-4333-8333-333333333333";
export const EXTERNAL = "44444444-4444-4444-8444-444444444444";
export const OWN_KEY = "DEMO-7";
export const SUB_KEY = "DEMO-8";
export const OTHER_KEY = "DEMO-9";
export const SERVER = "linear-server";

export function issuePage(offset = 0, hasMore = false, items = [{ id: SUB, title: "Child work", identifier: SUB_KEY }]) {
  return { entities: [{
    id: OWN, type: "Issue", identifier: OWN_KEY, parentIssue: null, entityName: "Issue",
    subIssues: { page: { offset, count: items.length, totalCount: items.length + offset + Number(hasMore), hasMore }, items },
  }] };
}

export function comment(id = OWN, type = "Issue") {
  return { target: { type, id }, body: "Progress note" };
}
