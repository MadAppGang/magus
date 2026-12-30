import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const command = readFileSync(new URL("../commands/dev.md", import.meta.url), "utf8");
const resume = command.match(/<resume_protocol>([\s\S]*?)<\/resume_protocol>/)?.[1] ?? "";

function step(letter: string, next: string): string {
  return resume.match(new RegExp(
    "^\\s*" + letter + "\\.([\\s\\S]*?)(?=^\\s*" + next + "\\.)",
    "m",
  ))?.[1].replace(/[*\x60]/g, "").replace(/\s+/g, " ").trim() ?? "";
}

const materialise = step("c", "d");
const derive = step("d", "e");


test("REQ-806: resume announces the selected session and phase as soon as show supplies them", () => {
  const steps = resume.split(/^[ \t]*(?:\*\*)?[a-z]\.[ \t]+/mi);
  const message = "Resuming /dev:dev session {id} at {phase}.";
  const stepWithMessage = steps.find(part => part.replace(/[\x60*]/g, "").replace(/\s+/g, " ").includes(message)) ?? "";
  const text = stepWithMessage.replace(/[\x60*]/g, "").replace(/\s+/g, " ");
  expect(text).toContain(message);
  const beforeMessage = text.slice(0, text.indexOf(message));
  const show = /\brun-state\.ts["']?\s+show\b/.exec(beforeMessage);
  expect(show).not.toBeNull();
  const instruction = beforeMessage.slice(show!.index + show![0].length);
  expect(instruction).toMatch(/\b(?:say|tell|send|announce|print|show|write|output|message)\b[^.?!]*$/i);
  expect(instruction).not.toMatch(/\b(?:then run|then execute|wait for|ask the user)\b/i);
});

describe("dev resume command contract", () => {
  test("[REQ-1527] step c writes the approved plan first, preserves the current design, and limits the state write", () => {
    expect(materialise).toMatch(/\bfirst\b.{0,60}\bbefore any other (?:step|action)\b/i);
    expect(materialise).toMatch(/\bWrite\b[^.;]*architecture\.md[^.;]*context\.json/);
    expect(materialise).toMatch(/\bBash\b[^.;]*security (?:program|check)[^.;]*plan-approval\.json/);
    expect(materialise).toMatch(/(?:already (?:holds|contains) this plan)[^.;]*(?:stays|preserve|keep)[^.;]*(?:changes|edits)[^.;]*\breview\b/i);
    expect(materialise).toMatch(/\bLast\b[^.;]*Standard[^.;]*,\s*write approved\b[^.;]*\b(?:when|if)\b[^.;]*plan-approval\.json exists/i);
    expect(materialise).not.toMatch(/\b(?:do not|never)\s+(?:use (?:Write|Bash)|preserve|keep)\b/i);
  });

  test("[REQ-1528] step d drops old Phase 3 questions and records answers before deleting and acting", () => {
    const waiting = derive.match(/waiting\.json[\s\S]*?(?= - plan-approval\.json)/)?.[0] ?? "";
    expect(waiting).toMatch(/Phase 3[^.]*plan-approval\.json[^.]*\bfirst\b/i);
    const approved = waiting.match(/\bapproved\b([^;]*);\s*planning\b/i)?.[1] ?? "";
    expect(approved).toMatch(/\b(?:every|all)\b[^;]*\bPhase 3\b[^;]*\b(?:old|retire|discard)\w*\b/i);
    expect(approved).not.toMatch(/\b(?:not|never|only)\b/i);

    const planning = waiting.match(/;\s*planning\b([^)]*\))/i)?.[1] ?? "";
    expect(planning).toMatch(/\bonly\b[^()]*\bapproval\b/i);
    expect(new Set(planning.match(/\b3\.\d+[a-z]?\b/g))).toEqual(
      new Set(["3.4", "3.7b", "3.8", "3.9", "3.11"]),
    );
    expect(waiting).toMatch(/\bdelete\b[^.]*\bold question\b[^.]*\b(?:do not|never)\s+ask\b/i);
    const answerFirst = waiting.split(/\bwithout an answer\b/i)[0];
    expect(answerFirst).toMatch(/\banswer\b[^.]*\brecord\b[^.]*\bthen delete\b[^.]*\bthen\b[^.]*\b(?:do the work|act)\b/i);
    expect(waiting).toMatch(/\b(?:any other|remaining) question\b[^.]*\bopen\b[^.]*\bchild\b[^.]*\bagain\b/i);
    expect(waiting).toMatch(/\b(?:any other|non-child) session asks\b/i);
  });

  test("[REQ-1529] a newer Full-depth design records missing decisions and gets a full review; otherwise replan", () => {
    const planning = derive.match(/- planning,([\s\S]*?)(?= - pending:)/)?.[1] ?? "";
    expect(planning).toMatch(/\bFull depth\b[^;]*\bplanning\b[^;]*architecture\.md"\s+-nt\s+"[^"]*plan-approval\.json"/i);
    expect(planning).toMatch(/[:;]\s*record\b[^.]*security decisions[^.]*(?:no entry|missing)[^.]*\bthen\b[^.]*Step 3\.10[^.]*(?:whole|full) review/i);
    expect(planning).toMatch(/(?:every other case|otherwise)[^.]*Step 3\.4/i);
  });

  test("[REQ-1530] non-children ask only for plan approval and mark it approved at the correct depth", () => {
    const pending = derive.match(/- pending:([\s\S]*?)(?= - A session that is not a child)/)?.[1] ?? "";
    expect(pending).toMatch(/\b(?:any other|non-child) session\s+(?:takes|uses)\s+architecture\.md[^.]*\bdesign\b[^.]*\bapproved by its user\b[^.]*Step 3\.4/i);
    expect(pending).toMatch(/\bone question\b[^.]*waiting\.json[^;]*Phase 3[^;]*\bdeleted\b[^.]*\bnot asked\b/i);

    const approved = derive.match(/- A session that is not a child([\s\S]*?)(?= - "securitySitting")/)?.[1] ?? "";
    expect(approved).toMatch(/\bwrite[s]? approved\b[^:]*\b(?:when|if)\b[^:]*\bfile exists\b/i);
    expect(approved).toMatch(/Step 3\.13 at Full\b/i);
    expect(approved).toMatch(/Step 3\.9,?\s+or in step c,?\s+at Standard\b/i);
  });

  test("[REQ-1537] retry archives the prior iteration and acceptance skips Phase 7 with a quoted positional reason", () => {
    const escalation = command.match(/<outer_loop_escalation>([\s\S]*?)<\/outer_loop_escalation>/)?.[1] ?? "";
    const accept = escalation.match(/^\s*-\s*Accept:\s*([\s\S]*?)(?=^\s*-\s|(?![\s\S]))/mi)?.[1] ?? "";
    const instruction = accept.replace(/\x60/g, "").replace(/\s+/g, " ");
    expect(instruction).toMatch(
      /\brun-state\.ts"?\s+skip\s+(?:"[^"]+"|'[^']+'|[^"'\s]+)\s+phase7\s+(?:"\s*[^"\s][^"]*"|'\s*[^'\s][^']*')(?=$|[\s.,;:)\]])/,
    );
    expect(instruction).not.toMatch(/--reason\b/);
    const loop = derive + " " + escalation.replace(/\s+/g, " ");
    expect(loop).toMatch(/\bstart-iteration\b/);
    expect(loop).toMatch(/\barchiv\w*\b.{0,100}\b(?:iteration|files|artifacts)\b|\b(?:iteration|files|artifacts)\b.{0,100}\barchiv\w*\b/i);
    expect(loop).not.toMatch(/\b(?:validation_override|checkpoint\.nextPhase)\b/);
    expect(derive).not.toMatch(/\b(?:no|without|lacks?)\s+(?:a\s+)?PASS\b[^.]*\bPhase 3\b/i);
  });

  test("[REQ-1538] step d resumes unsettled findings, unaccepted FAILs, and unfinished answers", () => {
    const gates = derive.match(/- (?:The end|The tail) of gates\.log[\s\S]*?(?=\bBefore you go to Phase 4)/i)?.[0] ?? "";
    expect(gates).toMatch(/\blast VERDICT:\s*line of each consolidated\.md\b/i);
    expect(gates).toMatch(/\b(?:go on|resume|continue) at the step they name,?\s+not at the next phase\b/i);
    expect(gates).toMatch(/single finding open:[^;]*(?:no closing|no matching)\s+single finding:/i);
    expect(gates).toMatch(/\b(?:last|final) verdict is FAIL\s+and no answer:\s*line accepts it\b/i);
    expect(gates).toMatch(/\bwork\b[^;]*\banswer:\s*line[^;]*\b(?:is not done|is unfinished|is incomplete)\b/i);
  });

  test("[REQ-1539] at Full depth a non-child approval restarts the review even if the design did not change", () => {
    const pending = derive.match(/- pending:([\s\S]*?)(?= - A session that is not a child)/)?.[1] ?? "";
    const full = pending.match(/\bAt Full depth,?([\s\S]*)/i)?.[1] ?? "";
    expect(full).toMatch(/\b(?:once|after) the user (?:approved|approves)[^,]*,\s*(?:write|set) planning\b/i);
    expect(full).toMatch(/\bplanning\b[^,]*,\s*then\s+(?:(?:write|rewrite)\s+)?architecture\.md\b[^;]*\b(?:nothing in it changed|it is unchanged|unchanged)\b[^;]*\b(?:go on at|resume at|continue at) Step 3\.10\b/i);
  });

  test("[REQ-1531] check security before resuming at Phase 4 or later and handle every specified exit", () => {
    const check = derive.match(/\bBefore\b[^,]*Phase 4[^,]*later phase[^,]*,\s*run check\b[\s\S]*/i)?.[0] ?? "";
    expect(check).toContain("security-sitting.md");
    const missing = check.split(/\bExit 1\b/i)[0];
    expect(missing).toMatch(/\bExit 2\b[\s\S]*?:\s*record\b[\s\S]*?architecture\.md[\s\S]*?\bfirst\b/i);
    expect(check).toMatch(/\bExit 1:\s*(?:repair|fix)\b/i);
    expect(check).toMatch(/\bExit 0 and 3:\s*(?:go on|continue|proceed)\b/i);
  });
});
