import { expect, test } from "bun:test";
import { decide, isOwn, ownTicketOf, type GuardInput } from "./guard-core";
import { MAX_ALSO_TICKETS, parseArgs } from "./window";
import { parseClaim, parseIdentity, recordFromClaim } from "./state-core";
import { claim, identity, NOW, PRODUCT, SELF } from "../../tests/testdata";

const ref = (id: string) => ({ id, url: null });
const primary = ref("DEMO-7");
const secondary = ref("DEMO-8");
const repo = "example/product";
const bound = [secondary, ref(`${repo}#2`), ref(`${repo}#3`), ref("example/other#4")];
const owner = () => ownTicketOf(primary, bound);
type Role = GuardInput["role"];
const bash = (command: string, role: Role, own = owner()) =>
  decide({ role, own, toolName: "Bash", toolInput: { command } });
const comment = (issueId: string, role: Role, own = owner()) =>
  decide({ role, own, toolName: "mcp__linear-server__save_comment", toolInput: { issueId, body: "progress" } });

const launcher = "scripts/ticket-window.ts";
const copy = "out/ticket-window.old.ts";
const pane = "scripts/child-pane.ts";
for (const role of ["manager", "child"] as const) {
  for (const tool of ["diff", "cmp", "shasum", "sha256sum", "md5", "md5sum"]) {
    test(`G1.1 ${role}: ${tool} passes only as a plain inspection`, () => {
      for (const path of [launcher, pane]) {
        expect(bash(`${tool} ${path} other`, role).kind).toBe("allow");
      }
      for (const cmd of [`env ${tool} ${launcher}`, `A=1 ${tool} ${launcher}`, `${tool} ${launcher} $OTHER`,
        `${tool} ${launcher} $(date)`, `${tool} ${launcher} \`date\``]) {
        expect({ cmd, kind: bash(cmd, role).kind }).toEqual({ cmd, kind: "deny" });
      }
    });
  }
  for (const tool of ["cp", "mv"]) {
    test(`G1.2 ${role}: ${tool} accepts recognisable destinations and separate supported flags`, () => {
      for (const args of [`${launcher} ${copy}`, `${launcher} out/`, `${pane} out/child-pane.ts`,
        `${launcher} sibling out/`, `${launcher} out/ticket-window.backup`, `${launcher} ticket-window-cache/file`,
        ...["-p", "-f", "-n", "-i", "-v", "-p -v"].map(f => `${f} ${pane} out/child-pane.ts`)]) {
        expect({ args, kind: bash(`${tool} ${args}`, role).kind }).toEqual({ args, kind: "allow" });
      }
    });
    test(`G1.2 ${role}: ${tool} rejects a missing, disguised or dynamic destination and unsupported flags`, () => {
      for (const cmd of [`${tool} ${launcher}`, `${tool} ${launcher} out/x.ts`, `${tool} ${pane} out/y.ts`,
        `${tool} ${pane} out/not-child-pane.ts`, `${tool} ${pane} out/child-pane.ts/file`,
        `${tool} ${launcher} ${copy} out/x`, `A=1 ${tool} ${launcher} ${copy}`, `${tool} $SRC ${copy}`,
        `${tool} ${launcher} $DEST/${copy}`, `${tool} $(date) ${copy}`, `${tool} \`date\` ${copy}`,
        ...["-R", "-r", "-t", "--target-directory=out", "-pf", "--"].map(f => `${tool} ${f} ${launcher} ${copy}`)]) {
        expect({ cmd, kind: bash(cmd, role).kind }).toEqual({ cmd, kind: "deny" });
      }
    });
  }
  for (const runtime of ["bun", "node"]) {
    test(`G1.3 ${role}: copying passes but launching the copy with ${runtime} does not`, () => {
      const first = `cp ${launcher} ${copy}`;
      expect(bash(first, role).kind).toBe("allow");
      expect(bash(`${first}; ${runtime} ${copy} --name example --colour red`, role).kind).toBe("deny");
    });
  }
}
for (const role of [null, "triage", "manager", "child"] as const) {
  test(`G1.4 ${role}: the role determines whether a rename is restricted`, () => {
    expect(bash(`mv ${launcher} out/other.ts`, role, role === null ? null : owner()).kind)
      .toBe(role === null || role === "triage" ? "allow" : "deny");
  });
}

const base = ["--name", "review", "--colour", "blue"];
for (const mode of ["start", "print-line"] as const) {
  const argv = mode === "start" ? base : ["--print-line", ...base];
  const parse = (...extra: string[]) => parseArgs([...argv, "--ticket", primary.id, ...extra], {});
  test(`G2.1 ${mode}: trims each ID and accepts the five-ID and 80-character boundaries`, () => {
    const ids = ["#2", "example/repo#3", "9x.y_z-1", "X".repeat(80), "ABC-5"];
    expect(MAX_ALSO_TICKETS).toBe(5);
    expect(parse("--also-ticket", ` ${ids.join(" , ")} `)).toMatchObject({ ok: true, args: { mode, alsoTickets: ids } });
    const absent = parse();
    if (!absent.ok) throw new Error(absent.error);
    expect(absent.args).not.toHaveProperty("alsoTickets");
  });
  test(`G2.1 ${mode}: rejects invalid IDs, duplicate flags, six IDs and a missing primary`, () => {
    for (const value of ["DEMO-8,bad id", "/invalid", "A".repeat(81), "A,,B"]) {
      expect(parse("--also-ticket", value)).toMatchObject({ ok: false, error: expect.stringContaining("in --also-ticket") });
    }
    expect(parse("--also-ticket", "A,B,C,D,E,F").ok).toBe(false);
    expect(parse("--also-ticket", "DEMO-8", "--also-ticket", "DEMO-9").ok).toBe(false);
    expect(parseArgs([...argv, "--also-ticket", "DEMO-8"], {})).toMatchObject({ ok: false, error: expect.stringContaining("--also-ticket needs --ticket") });
  });
}
test("G2.1 delivery refuses additional bindings", () => {
  const args = ["--deliver-to", "%7", "--mux", "tmux", "--prompt", "hello"];
  expect(parseArgs(args, {}).ok).toBe(true);
  expect(parseArgs([...args, "--also-ticket", secondary.id], {}).ok).toBe(false);
});

for (const [name, build, decode] of [["claim", claim, parseClaim], ["identity", identity, parseIdentity]] as const) {
  test(`G2.2 ${name}: missing or malformed bindings yield an empty list; valid entries survive malformed siblings`, () => {
    const { alsoTickets: _ignored, ...base } = build();
    const parsed = (extra: object) => decode(JSON.stringify({ ...base, ...extra }))?.alsoTickets;
    expect(parsed({})).toEqual([]);
    for (const alsoTickets of [null, secondary, secondary.id, [null, {}, 2]]) {
      expect(parsed({ alsoTickets })).toEqual([]);
    }
    expect(parsed({ alsoTickets: [null, secondary, {}, ref(`${repo}#2`), 3] })).toEqual([secondary, ref(`${repo}#2`)]);
  });
}
test("G2.2 binding preserves additional IDs and null URLs on the session identity", () => {
  const parsed = parseClaim(JSON.stringify(claim({ ticket: primary, alsoTickets: bound })));
  if (!parsed) throw new Error("Expected a valid claim");
  const facts = { sessionId: SELF, cwd: PRODUCT, pid: null, procStart: null, herdr: null, mux: null, now: NOW };
  expect(recordFromClaim(parsed, facts, PRODUCT)).toMatchObject({ ticket: primary, alsoTickets: bound });
});

test("G2.3 additional identities use the primary form and omit unparseable IDs", () => {
  const one = ownTicketOf(primary);
  expect(one).toMatchObject({ tracker: "key", key: primary.id });
  expect(one).not.toHaveProperty("also");
  expect(ownTicketOf(primary, [])).toEqual(one);
  expect(ownTicketOf(primary, [ref("not a ref")])).toEqual(one);
  expect(ownTicketOf(null, bound)).toBeNull();
  expect(ownTicketOf(primary, [ref("not a ref"), ...bound])).toEqual({ ...one!, also: bound.map(t => ownTicketOf(t)!) });
});

test("G2.4 primary and secondary keys ignore case; GitHub ownership pairs each repo with its own number", () => {
  const own = owner();
  for (const id of [primary.id, secondary.id]) expect(isOwn(own, { tracker: "key", key: id.toLowerCase() })).toBe(true);
  expect(isOwn(own, { tracker: "key", key: "DEMO-9" })).toBe(false);
  for (const [repository, number, wanted] of [[repo, 2, true], ["EXAMPLE/OTHER", 4, true], [repo, 4, false],
    ["example/other", 2, false], [null, 2, false], [repo, 99, false]] as const) {
    expect(isOwn(own, { tracker: "github", repo: repository, number })).toBe(wanted);
  }
});

test("G2.5 manager can comment on primary and bound IDs but not on a foreign ID", () => {
  expect(comment(primary.id, "manager").kind).toBe("allow");
  expect(comment(secondary.id, "manager").kind).toBe("allow");
  expect(comment("DEMO-9", "manager").kind).toBe("deny");
});
for (const [args, kind] of [
  [`comment 2 -R ${repo} --body x`, "allow"], ["comment 4 -R example/other --body x", "allow"],
  [`comment 4 -R ${repo} --body x`, "deny"], ["comment 2 -R foreign/project --body x", "deny"],
  ["comment 2 --body x", "deny"], [`comment 2 -R ${repo} -R example/other --body x`, "deny"],
  [`close 2 3 -R ${repo}`, "allow"], [`close 2 9 -R ${repo}`, "deny"], [`close 9 2 -R ${repo}`, "deny"],
] as const) {
  test(`G2.5 manager: ${args} returns ${kind}`, () => expect(bash(`gh issue ${args}`, "manager").kind).toBe(kind));
}

test("G2.6 a refusal identifies the primary and every additional binding", () => {
  const third = ref("DEMO-19");
  for (const extra of [[], [secondary, third]]) {
    const decision = comment("DEMO-99", "manager", ownTicketOf(primary, extra));
    if (decision.kind !== "deny") throw new Error("Expected a refusal for a foreign write");
    expect(decision.reason).toContain(primary.id);
    for (const t of [secondary, third]) {
      expect(decision.reason.includes(t.id)).toBe(extra.includes(t));
    }
  }
});

test("G2.7 a child cannot write even when the identical request is allowed for the manager", () => {
  const writes = [
    (role: Role) => comment(primary.id, role), (role: Role) => comment(secondary.id, role),
    (role: Role) => bash(`gh issue comment 2 -R ${repo} --body x`, role),
    (role: Role) => bash(`gh issue close 2 3 -R ${repo}`, role),
  ];
  for (const write of writes) {
    expect(write("manager").kind).toBe("allow");
    expect(write("child").kind).toBe("deny");
  }
});
