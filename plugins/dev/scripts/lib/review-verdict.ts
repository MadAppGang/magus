// When a review finding is one reviewer's alone, and the verdict of a review once
// such findings are settled. Pure: the caller reads and writes the files.

export type Votes = {
  approve: number;
  reject: number;
  abstain: number;
  /** reviewers with a CRITICAL or HIGH finding */
  severeFrom: number;
  unanimous: boolean;
};

export type Verdict = "PASS" | "CONDITIONAL" | "FAIL";

/** The two gates whose verdict line is computed from severity counts. */
export type Gate = "plan" | "code";

const SETTLED_HEADING = "### Settled after review";
const VERDICT_RE = /^VERDICT: *([A-Z][A-Z_]*)$/;

const PLAN_RULE = "FAIL: any CRITICAL · CONDITIONAL: any HIGH · PASS: otherwise";
const CODE_RULE_RE =
  /^PASS: 0 CRITICAL and fewer than (\d+) HIGH issues CONDITIONAL: 0 CRITICAL and (\d+)-(\d+) HIGH issues FAIL: 1\+ CRITICAL OR (\d+)\+ HIGH issues$/;

/**
 * Exactly one reviewer rejects, or nobody does and exactly one holds a CRITICAL or HIGH finding.
 * Never with fewer than two complete reviews, where there is nobody to stand apart from, and
 * never when the user asked for a unanimous vote.
 */
export function isSingle(v: Votes): boolean {
  if (v.unanimous || v.approve + v.reject + v.abstain < 2) return false;
  return v.reject === 1 || (v.reject === 0 && v.severeFrom === 1);
}

/** The rule on one line, without its list, quote and bold marks. */
function plain(thresholds: string): string {
  return thresholds
    .split("\n")
    .map((line) => line.replace(/^\s*[->]\s+/, "").replace(/\*\*/g, "").trim())
    .filter((line) => line !== "")
    .join(" ");
}

/**
 * The lines that state the gate's rule, from the text of the file that owns it: the plan
 * rule in phase3-planning.md, or the three lines of reviewer.md under "Apply verdict
 * thresholds". Throws when they are not there.
 */
export function thresholdsOf(gate: Gate, text: string): string {
  const lines = text.split("\n");
  if (gate === "plan") {
    const rule = lines.find((line) => /^\s*> FAIL:/.test(line));
    if (rule === undefined) throw new Error("the plan-review rule is not there");
    return rule;
  }
  const from = lines.findIndex((line) => line.includes("Apply verdict thresholds"));
  const rules = from === -1 ? [] : lines.slice(from + 1, from + 4);
  if (rules.length !== 3) throw new Error('the lines under "Apply verdict thresholds" are not there');
  return rules.join("\n");
}

/** thresholds: the three lines of reviewer.md Phase 5, or the plan rule of phase3-planning.md, as written there. Throws on a text it does not know. */
export function verdictFor(counts: { critical: number; high: number }, thresholds: string): Verdict {
  const { critical, high } = counts;
  const rule = plain(thresholds);
  if (rule === PLAN_RULE) {
    if (critical > 0) return "FAIL";
    return high > 0 ? "CONDITIONAL" : "PASS";
  }
  const [passBelow, conditionalFrom, conditionalTo, failFrom] = (CODE_RULE_RE.exec(rule) ?? []).slice(1).map(Number);
  // The three lines must cover every count once, or the word would depend on the line read first.
  if (
    passBelow === undefined || conditionalTo === undefined || failFrom === undefined ||
    conditionalFrom !== passBelow || conditionalTo < conditionalFrom || failFrom !== conditionalTo + 1
  ) {
    throw new Error(`these thresholds are not known: ${JSON.stringify(rule)}`);
  }
  if (critical > 0 || high >= failFrom) return "FAIL";
  return high >= passBelow ? "CONDITIONAL" : "PASS";
}

/** The word of the `VERDICT:` line that ends the text, or null when the text does not end in one. */
export function lastVerdict(text: string): string | null {
  const last = text.trimEnd().split("\n").at(-1) ?? "";
  return VERDICT_RE.exec(last.trim())?.[1] ?? null;
}

/**
 * Inserts "### Settled after review" with the lines, and replaces the last VERDICT line.
 * Throws when the text does not end in one. A second call adds its lines under the
 * heading that is there, and never one line twice.
 */
export function settle(consolidated: string, lines: readonly string[], verdict: string): string {
  if (lastVerdict(consolidated) === null) throw new Error("the text does not end in a VERDICT line");
  const body = consolidated.trimEnd().split("\n").slice(0, -1).join("\n").trimEnd();
  const present = body.split("\n");
  const from = present.lastIndexOf(SETTLED_HEADING);
  const settled = from === -1 ? [] : present.slice(from + 1);
  const added = lines.map((line) => line.trimEnd()).filter((line, i, all) => line !== "" && !settled.includes(line) && all.indexOf(line) === i);
  const parts = from === -1 ? [body, "", SETTLED_HEADING, ""] : [body];
  return `${[...parts, ...added, "", `VERDICT: ${verdict}`].join("\n")}\n`;
}
