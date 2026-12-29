import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { script } from "./lib/process-testdata";

const skill = (role: "manager" | "child" | "triage") => readFileSync(script("skills/" + role + "/SKILL.md"), "utf8");
const levels = () => readFileSync(script("references/three-levels.md"), "utf8");

function section(doc: string, title: string) {
  const at = doc.split("\n").findIndex(line => line.trim() === "## " + title);
  expect(at, "Missing section: " + title).toBeGreaterThanOrEqual(0);
  return doc.split("\n").slice(at + 1).join("\n").split(/^## /m)[0]!;
}

function plain(text: string) {
  return text.replace(/[*`]/g, "").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

function rule(text: string, meaning: string, clause: RegExp) {
  expect(plain(text), meaning).toMatch(clause);
}

const firstTurn = (doc: string) => section(doc, "The rules from the first turn");

test("[REQ-1408] epic ownership and child tasks belong to the manager", () => {
  const shared = section(levels(), "Epics and follow-ups");
  const triage = section(skill("triage"), "Placing what managers send you");
  const manager = firstTurn(skill("manager")).split("**Before you plan**")[0]!;

  for (const doc of [shared, triage, manager]) {
    rule(doc, "The manager owns the area as an epic, including release, deployment and dependencies",
      /(?:a manager owns an area,? as one epic|the ticket is your epic: you own its area),?[:,]? (?:the work in it,? )?(?:with )?its release, its deployment and its dependencies/i);
    rule(doc, "The children are the epic's tasks",
      /(?:its|your) children are (?:its|the|the epic's) tasks/i);
  }
  rule(shared, "Expand large scope into child tasks, not additional tickets",
    /(?:a large scope|larger scopes?) (?:becomes?|go(?:es)?) (?:into )?child tasks[^.!?]*, (?:not|rather than) (?:more |new )?tickets/i);
});

test("[REQ-1408] triage directs large scope to child tasks rather than more tickets", () => {
  rule(section(skill("triage"), "Placing what managers send you"), "Triage must also state how to handle large scope",
    /(?:a large scope|larger scopes?) (?:becomes?|go(?:es)?) (?:into )?child tasks[^.!?]*, (?:not|rather than) (?:more |new )?tickets/i);
});

test("[REQ-1408, REQ-1157] release isolation applies across tickets, and only same-repo children share a branch", () => {
  for (const doc of [
    section(levels(), "Not waiting on each other"),
    section(skill("manager"), "Releasing and finishing"),
  ]) {
    rule(doc, "Do not wait to ship with another ticket or adopt its release",
      /never wait to ship together with a session of another ticket,? and never adopt a release from (?:one|it)/i);
    rule(doc, "Only same-repo children deliver into the manager's branch and release",
      /(?:the children of one manager are not that: they|your children) deliver into (?:their manager's|this session's) branch,? and (?:that branch releases,?|release with it) when their repo is the same\./i);
    rule(doc, "A cross-repo child ships that repo's release only with prompt permission",
      /a child in (?:another|a different) repo ships its own repo's release (?:only )?when (?:its manager's prompt allows it|your prompt to it allows that)/i);
  }
});

test("[REQ-1408] follow-ups stay in the current session or go once to triage for packing", () => {
  const shared = section(levels(), "Epics and follow-ups");
  const manager = firstTurn(skill("manager"));
  const triage = section(skill("triage"), "Placing what managers send you");
  for (const doc of [shared, manager]) {
    rule(doc, "Handle follow-ups in the running session, using its next PR when the open one is in review",
      /(?:what a job finds on the way is done in that session|follow-ups you do here,?) while (?:it|this session) runs: on the open (?:pull request|PR), or in (?:the session's next one|your next one|the next PR) when a reviewer already has the open one/i);
    rule(doc, "Send only the remainder, once, as one list at the end",
      /the rest goes to triage once, as one list, at the end/i);
  }
  rule(triage, "Keep the list together and prefer the manager's open epic, then one open area epic",
    /place the list whole, in one place: 1\. on the manager's own epic while that is open, (?:else|otherwise) on the one open epic of the area/i);
  rule(triage, "Create at most one ticket for the whole list, and only without an open epic",
    /with no open epic there, file one ticket that holds every item of the list\. (?:at most|no more than) one new ticket per list/i);
  rule(triage, "Record each filed ticket and give the user the count",
    /for each ticket you file, run orch-state(?:\.ts)? filed [^.]*, and (?:give|tell) the user the count/i);
  rule(triage, "Packing A into B makes A a sub-issue of B",
    /to pack ticket A into ticket B, make A a sub-issue of B/i);
});

test("[REQ-1408] triage controls the work queue and routes job detail to its manager", () => {
  const limits = section(skill("triage"), "What you do not do");
  rule(limits, "Triage starts, orders, blocks and unblocks jobs, then defers job details to the manager",
    /you start, order, block and unblock jobs\. for a job's detail, name its manager and stop/i);
  rule(limits, "Speaking for another session is prohibited",
    /(?:^| )- speak for another session\b/i);
});

function commandDetails(text: string, exact = true) {
  rule(text, "Name the command", exact
    ? /\b(?:exact command|command exactly as (?:typed|run))\b/i : /\bcommand\b/i);
  rule(text, "Name the command's folder", /\b(?:folder|directory|checkout)\b/i);
  rule(text, "Name what blocked the command", /\b(?:what blocked it|the blocker)\b/i);
}

test("[REQ-1409, REQ-1154, REQ-1165] a blocked action keeps its exact command and folder through approval and execution", () => {
  const shared = section(levels(), "Rules for all three levels");
  const manager = firstTurn(skill("manager"));
  const child = firstTurn(skill("child"));
  const sharedRoute = shared.split("**A blocked action is not a refused one.**")[1]?.split(/\n\nA child stopped/)[0] ?? "";
  const [, report = "", handoff = "", approved = ""] = sharedRoute.split(/^\d+\.\s+/m);
  const childReport = child.split("**A blocked action goes up in one line.**")[1]?.split(/^\d+\.\s+/m)[0] ?? "";
  for (const doc of [report, childReport]) {
    rule(doc, "The child reports the block to its manager", /\b(?:sends?|tells?) (?:its|your|the) manager\b/i);
    commandDetails(doc);
  }

  const managerRoute = manager.split("**An action blocked in a child:**")[1]?.split(/^\d+\.\s+/m)[0] ?? "";
  const [beforeYes = "", afterYes = ""] = managerRoute.split(/(?=\bafter (?:the user's|their|a) yes\b)/i);
  for (const [notice, exact] of [[handoff, false], [beforeYes, true]] as const) {
    rule(notice, "Tell the user before approval", /\b(?:tells?|gives?|asks?) the user\b/i);
    commandDetails(notice, exact);
    rule(notice, "Identify the blocked session", /\b(?:and the (?:child's )?session|the session it happened in)\b/i);
  }
  rule(handoff, "Ask whether to run the command", /\basks? whether to run (?:it|the (?:command|action))\b/i);

  for (const doc of [approved, afterYes]) {
    const afterApproval = /\bafter (?:the user's|their|a) yes\b[^.]*\b(?:given here|given to the manager)\b[^.]*\bruns?\b/i;
    rule(doc, "Run only after the user says yes to the manager", afterApproval);
    const execution = plain(doc).split(".")[0]!.split(/\bruns?\s+(?:exactly\s+)?(?:it|that command|the approved command)\b/i);
    expect(execution, "Run the command just reported").toHaveLength(2);
    const safeguards = execution[1]!;
    rule(safeguards, "Use the same folder", /\bin (?:that|the same) (?:folder|directory|checkout)\b/i);
    rule(safeguards, "Use the manager's own terminal slot", /\b(?:its|your) own terminal slot\b/i);
    rule(safeguards, "Use the manager's own permission checks", /\b(?:its|your) own permission checks\b/i);
    rule(safeguards, "Do not edit in the child's folder", /\b(?:edits? nothing|editing nothing|without (?:edits|editing|changes))\b/i);
    rule(doc, "A refusal in any session prevents execution",
      /if (?:the user|they) refused it (?:in any session|anywhere), (?:nobody|no one) runs it/i);
  }
  rule(section(levels(), "The levels"), "The user never works in a child; all needs go through the manager",
    /never works in a child session\. everything a child needs from the user goes through its manager\. no session tells the user to open a child's session or pane, or to answer, approve or type there/i);
  rule(manager, "The manager must not send the user to open, answer, approve or type in a child",
    /the user never works in a child session\. never tell the user to open, answer, approve or type there/i);
  rule(child, "A child does not direct the user to act in its session",
    /never tell the user to do anything in this session/i);

  for (const doc of [levels(), skill("manager"), skill("child"), skill("triage")]) {
    expect(plain(doc)).not.toMatch(/(?:^|[.!?]\s+)(?:ask|tell|send|have|direct) the user (?:to )?(?:open|go to|answer|approve|type|switch to|use) [^.!?]*\bchild(?:'s)? (?:pane|session)\b/i);
    expect(doc.replace(/[*`]/g, "")).not.toMatch(/^\s*(?:(?:[-+]|\d+[.)])\s+)?(?:ask|tell|send|have|direct) the user (?:to )?(?:open|go to|answer|approve|type|switch to|use) [^.!?]*\bchild(?:'s)? (?:pane|session)\b/im);
  }
});

test("[REQ-1409, REQ-1156] the manager asks, reads again, checks the same permission dialog, and only dismisses", () => {
  const manager = skill("manager");
  const drive = section(manager, "Children").split("**5. Drive the start.**")[1]?.split("**6. Watch.**")[0] ?? "";
  const dialog = drive.split("**A permission dialog open in a child**")[1] ?? "";
  const steps = dialog.split(/^\d+\.\s+/m);
  rule(steps[0] ?? "", "The manager, never the user, clears the dialog without allowing it there",
    /(?:yours|the manager's) to clear, never the user's, and never by allowing it there/i);
  expect(steps).toHaveLength(5);
  const [, notice = ""] = plain(steps[1]!).split(/^(?:child-pane(?:\.ts)? )?read --pane \w+\.\s*/i);
  rule(notice, "After reading the pane, tell the user in the manager's own session",
    /\btell the user,? in (?:this|your own) session\b/i);
  commandDetails(notice);
  rule(notice, "Name the child's session", /\bthe child's session\b/i);
  rule(notice, "Ask whether to run the command", /\bask whether to run (?:it|the (?:command|action))\b/i);
  rule(notice, "Disclose when neither the pane nor the child's message names the folder",
    /when neither the pane nor the child's message names the folder, say so/i);
  rule(notice, "Do not infer the command folder from the child's launch folder in list",
    /\bdir in list is only where the child was started\b/i);
  rule(notice, "Wait for the user's answer before pressing anything",
    /\bpress nothing until (?:they have answered|the user answers)\b/i);
  rule(steps[2]!, "After the answer, re-read just before escape and require the same dialog, action and options",
    /after the answer, (?:child-pane(?:\.ts)? )?read --pane (?<pane>\w+) again, just before the key\. only while the same dialog shows, with the same action and the same options, dismiss it: (?:child-pane(?:\.ts)? )?send --pane \k<pane> --key escape, after a yes and after a no/i);
  const readPane = (step: string) => /\bread --pane (\w+)/i.exec(plain(step))?.[1];
  expect(readPane(steps[2]!), "Re-read the pane first inspected").toBe(readPane(steps[1]!));
  rule(steps[2]!, "If anything changed, press no key and report what is on screen",
    /when anything else shows there, press nothing and tell the user what the pane shows now/i);
  rule(steps[3]!, "Report dismissal to the child by SendMessage", /\btell the child by SendMessage\b/i);
  rule(steps[3]!, "After yes, tell the child the manager will run it from its own session",
    /Dialog dismissed by your manager: <action>\.\s*I run it (?:here|from my session)\./i);
  rule(steps[3]!, "After no, tell the child not to run it",
    /Dialog dismissed by your manager: <action>\.\s*Do not do it\./i);
  rule(steps[3]!, "If the folder is unknown, tell the child not to run it and request the exact command and folder instead",
    /when the folder is not known, write in place of "I run it from my session": Do not run it\. Send me the exact command and the folder it was to run in\./i);
  rule(steps[4]!, "Run the action only after yes and once the folder is known, under the blocked action safeguards",
    /after a yes, and once you know the folder, run the action yourself, as rule 5 says/i);
  rule(steps[4]!, "Ask again when the command differs from the one the user approved",
    /if the child reports another command than the user said yes to, ask again/i);
  rule(steps[4]!, "Never select allow in a child's permission dialog",
    /(?:never|do not) (?:press|pick|choose|select) an allow option of a permission dialog in a child/i);
  expect(plain(manager)).not.toMatch(/(?:^|[.!?]\s+)(?:press|pick|choose|select) (?:an? |the )?["']?allow\b/i);
  expect(manager.replace(/[*\x60]/g, "")).not.toMatch(/^\s*(?:(?:[-+]|\d+[.)])\s+)?(?:press|pick|choose|select)\s+(?:an?\s+|the\s+)?["']?allow\b/im);

  const shared = section(levels(), "Rules for all three levels");
  rule(shared, "Only a user's no is a refusal; a dismissed dialog is a block with no retry",
    /only the user's own no is a refusal\. a permission check that stopped an action, or a dialog the manager dismissed, is a block[^.!?]*: 1\. [^.!?]*\. it does not try the action again or another way/i);
  rule(shared, "The manager reads, asks, then dismisses and tells the child without selecting allow",
    /its manager reads the dialog, asks the user, and only then dismisses it and tells the child[^.!?]*\. no session presses an allow option of a permission dialog in another one/i);
  rule(firstTurn(skill("child")), "A manager dismissal is a block and the child must not retry or find another route",
    /do not try it again or another way\. a refusal that comes with Dialog dismissed by your manager: [^.!?]* is such a block, not the user's refusal/i);
});

test("[REQ-1409] a child resolves technical choices and escalates only the named decisions", () => {
  const doc = firstTurn(skill("child"));
  rule(doc, "The child settles technical choices using design, security file, CLAUDE.md and recorded decisions",
    /settle technical choices yourself, from the design, the security file, CLAUDE\.md and recorded decisions/i);
  rule(doc, "Pass up only unmade product decisions, security entries and merge reports",
    /pass up only (?:a product decision nobody has made, a security entry and your merge report|unmade product decisions, security entries and merge reports),? by SendMessage/i);
  rule(doc, "A real sign-in is the only user step allowed in a plan",
    /no plan (?:holds|contains) a step for the user, except a real sign[- ]in/i);
});

test("[REQ-1409] the manager checks missing access in one question and gives children ordered contracts", () => {
  const prep = section(skill("manager"), "Step 1: read the ticket and the workbook").split("**Before work starts**")[1] ?? "";
  rule(prep, "Check credentials, key permissions, webhooks, browser sign-ins and SSO lifetime before work",
    /check everything the work needs from outside: credentials, key permissions, webhooks, browser sign-ins, and (?:how long an SSO sign-in lasts|SSO (?:lifetime|expir\w*))/i);
  rule(prep, "Ask about everything missing in one question, then write contracts in order",
    /ask the user for all that is missing in one question\. then write the child tasks, each with its contract and (?:its place in the order|its order)/i);
});

test("[REQ-1157] same-repo children start from and deliver to the published manager branch", () => {
  const prep = section(skill("manager"), "Step 1: read the ticket and the workbook");
  const sameRepo = prep.split(/\n\s*\n/).find(p =>
    /\b(?:child(?:ren)? (?:in|working in|for) (?:this|the same|the manager's) repo(?:sitory)?|same[- ]repo(?:sitory)? child(?:ren)?|(?:in|for) (?:this|the same) repo(?:sitory)?[^.!?]*\bchild(?:ren)?)\b/i.test(plain(p))) ?? "";
  rule(sameRepo, "Base the child on the manager's branch on origin",
    /\b(?:starts? (?:from|on)|bases? (?:its|their) (?:work|worktree) on|checks? out)\s+(?:the\s+)?(?:(?:this session|the manager|your session)'s branch (?:on|at) origin|origin\/[^.\n]*?(?:manager|session|ticket)[^.\n]*?branch|(?:manager|ticket) branch (?:on|at) origin)\b/i);
  rule(sameRepo, "Send the completed work into that same branch",
    /\b(?:delivers?|push(?:es)?|contributes?)\s+(?:(?:its|their) (?:commits?|changes?|work)\s+)?(?:into|to)\s+(?:it\b|(?:that|the same|the (?:manager|ticket)'s|this session's) branch\b)/i);
  rule(sameRepo, "Publish the branch before opening the first child",
    /(?:\b(?:push|publish) (?:that|the|your|this session's) (?:remote |ticket )?branch\b[^.!?]*\bbefore\b[^.!?]*\b(?:open|start|launch)(?:s|ing)?\b[^.!?]*\bfirst\b|\bbefore\b[^.!?]*\b(?:open|start|launch)(?:s|ing)?\b[^.!?]*\bfirst\b[^.!?]*,\s*(?:push|publish)\b[^.!?]*\bbranch\b|\bbranch (?:must be|is) (?:pushed|published)\b[^.!?]*\bbefore\b[^.!?]*\bfirst child\b[^.!?]*\b(?:opens?|starts?|launch(?:es|ed)|opened|started)\b)/i);

  const crossRepo = /(?:^|[.!?]\s+)((?:for\s+)?(?:a child (?:in|working in|for) (?:another|a different|an external) repo(?:sitory)?|cross[- ]repo(?:sitory)? child(?:ren)?)[^.!?]*)/i.exec(plain(prep))?.[1] ?? "";
  rule(crossRepo, "The cross-repo prompt names both the base branch and release order",
    /\b(?:task|prompt|brief)\s+(?:(?:must|has to)\s+)?(?:names?|specif(?:y|ies)|states?|includes?)\b/i);
  rule(crossRepo, "Name the base branch", /\bbase branch\b/i);
  rule(crossRepo, "Name the release order", /\b(?:release (?:order|sequence)|(?:order|sequence) (?:of|for) (?:the )?releases)\b/i);
  const child = firstTurn(skill("child"));
  rule(child, "A named shared branch means no child PR and Start once before the first change",
    /when it names a ticket branch, you open no pull request: before your first change do "Start"[^.!?]*\bonce, and deliver as it says/i);
  rule(child, "The child's PR targets the base named in its prompt",
    /(?:\bwhen (?:it|the prompt|your prompt) (?:names|specifies|gives) a base branch, (?:your|the) (?:pull request|PR) (?:targets|uses|must target) (?:that|the named) branch\b|\b(?:target|use|base (?:your|the) (?:pull request|PR) on) (?:the )?base branch (?:named|specified|given) in (?:the|your) prompt\b)/i);
});

test("[REQ-1601] isolated tasks get separate worktrees regardless of repository; a single task stays with the manager", () => {
  const manager = skill("manager");
  const first = /<!-- role-rules -->([\s\S]*?)<!-- \/role-rules -->/.exec(firstTurn(manager))?.[1] ?? "";
  const allocation = first.split(/^\d+[.)]\s+/m).find(p => /\bisolated tasks?\b/i.test(plain(p))) ?? first;
  rule(allocation, "Assign each isolated task to a child",
    /\b(?:(?:each|every) isolated task (?:goes to|gets|has|must have|is assigned to) (?:a|its own) child|(?:start|open|assign|run) (?:a|one) child(?: session)? for (?:each|every) isolated task|one child(?: session)? per isolated task)\b/i);
  rule(allocation, "Each child works in its own worktree",
    /\b(?:with|in)\s+(?:its|their|a)\s+(?:own|separate|dedicated)\s+worktree\b/i);
  rule(allocation, "The rule includes the manager's repo and others",
    /\b(?:in any repo(?:sitory)?|(?:this|the same|your) repo(?:sitory)? or (?:another|a different one)|(?:regardless|irrespective) of (?:the |which )?repo(?:sitory)?|whether[^.!?]*(?:same|this)[^.!?]*repo[^.!?]*(?:another|different|other))\b/i);
  rule(allocation, "A task must be independently describable, checkable and committable",
    /\b(?:described|specified), checked and committed (?:alone|independently|on its own)\b/i);
  rule(allocation, "Two or more such tasks go to children, with none implemented by the manager",
    /\b(?:two or more|at least two|more than one)\b[^.!?]*\b(?:do none of them yourself|(?:do|implement|take) none\b|(?:do not|don't|must not|never) (?:do|implement|take) (?:them|any|those tasks)\b|the manager (?:does|implements) none\b)/i);
  rule(allocation, "Parts that only work in one commit stay with the manager",
    /\bstays with you, as do parts that only work together in one commit\b/i);
  rule(section(manager, "Step 1: read the ticket and the workbook"), "Layers, tests and docs of one change are one task",
    /\bthe layers, tests and docs of one change are one task\b/i);
  rule(allocation, "Keep a single-task job with the manager",
    /\b(?:(?:a ticket that is one task(?: here)?|(?:a )?single[- ]task ticket|a ticket with (?:only )?one task) (?:stays with|belongs to|is done by) (?:you|the manager)|(?:do|keep|handle) (?:a |the )?(?:single[- ]task ticket|one[- ]task ticket) (?:yourself|with the manager))\b/i);
  const limit = first.split(/^\d+[.)]\s+/m).find(p => /\bremote branch\b/i.test(plain(p))) ?? "";
  rule(limit, "Use one remote branch and one PR per ticket",
    /\b(?:one|a single) ticket\b[^.!?]*\b(?:one|a single) remote branch\b[^.!?]*\b(?:one|a single) (?:pull request|PR)\b|\b(?:one|a single) remote branch\b[^.!?]*\b(?:one|a single) (?:pull request|PR)\b[^.!?]*\b(?:per|for each|for the) ticket\b/i);
  rule(limit, "The manager owns the shared branch",
    /\b(?:(?:this session|the manager|your session)'s (?:remote )?branch|the manager owns (?:this|that|the) branch|your (?:own )?(?:remote )?branch)\b/i);

  for (const [name, doc] of [["manager", manager], ["child", skill("child")], ["shared rules", levels()]] as const) {
    const text = plain(doc);
    expect(text, name + " must not describe children as normally cross-repo").not.toMatch(
      /\b(?:usually|normally|typically) in (?:another|a different) repo(?:sitory)?\b/i);
    expect(text, name + " must not restrict children to other repos").not.toMatch(
      /\b(?:child(?:ren)?(?: sessions?)? (?:\w+ ){0,3}(?:only|usually|normally|exclusively) (?:for (?:work )?)?(?:in |from )?(?:another|other|different|external) repos?(?:itor(?:y|ies))?\b|(?:only|usually|exclusively) (?:work |tasks? )?in (?:another|other|different) repos?(?:itor(?:y|ies))?[^.!?]*\b(?:gets?|needs?|use|uses|requires?) (?:a )?child\b|every other repo(?:sitory)?'s[^.!?]*\bthrough (?:a |its )?child\b|(?:this|the current|the manager's) repo(?:sitory)?'s (?:part|work|tasks?) (?:is|are) (?:always )?(?:done|kept|handled) (?:here|by the manager)\b)/i);
  }
});

test("[REQ-1605] closing checks the child's worktree before quit and keeps it if status is nonempty or fails", () => {
  const close = section(skill("manager"), "Children").split("**7. Close**")[1]?.split("**8. Terminal slots.**")[0] ?? "";
  const status = close.search(/\x60git -C <checkout>\/\.claude\/worktrees\/<name> status --porcelain\x60/);
  const quit = close.search(/^\d+\.\s+\x60send --text \/quit --key enter\x60/m);
  const remove = close.search(/2\. Remove worktree/);
  expect(status, "Inspect the child's worktree, not the manager's").toBeGreaterThanOrEqual(0);
  expect(quit, "Check status before sending /quit").toBeGreaterThan(status);
  expect(remove, "Check status before reaching the Remove option").toBeGreaterThan(quit);

  const guard = close.slice(status, quit);
  rule(guard, "Nonempty status delays quit", /when it prints a line, do not type \/quit yet/i);
  rule(guard, "Recheck after the child accounts for the file", /then run it again/i);
  rule(guard, "Nonempty status or a failed command requires Keep rather than Remove",
    /while it still prints a line, or fails, never choose Remove: at the menu choose Keep/i);
  rule(close.slice(remove), "A clean, proven delivery has a removal path",
    /send --key down, read, send --key enter[^]*?wait --pattern 'Worktree removed'/i);
});

test("[REQ-1602] file overlap sets child order, and only the manager owns integration controls", () => {
  const manager = skill("manager");
  const ordering = manager.split(/\n\s*\n/).find(p =>
    /\b(?:same|shared|overlapping) files\b/i.test(plain(p)) && /\b(?:order|sequence|serially|sequentially)\b/i.test(plain(p))) ?? "";
  rule(ordering, "Tasks that share files run in sequence, after the earlier child delivers",
    /\b(?:same|shared|overlapping) files\b[^.!?]*\b(?:one after (?:the )?another|in (?:order|sequence)|serially|sequentially)\b[^.!?]*\b(?:later|next) child\b[^.!?]*\b(?:once|after)\b[^.!?]*\b(?:earlier|prior|previous|first)\b[^.!?]*\b(?:delivered|pushed)\b/i);
  rule(ordering, "A file overlap is not a reason to do the tasks in the manager session",
    /\b(?:shared|overlapping|same) files\b[^.!?]*\b(?:never|not|rather than)\b[^.!?]*\b(?:doing|do|implement(?:ing)?|taking|keep(?:ing)?) (?:the|these|those) tasks (?:here|yourself|in the manager's session)\b/i);
  rule(ordering, "Different files proceed together",
    /\b(?:different|separate|disjoint) files\b[^.!?]*\b(?:at the same time|in parallel|concurrently|alongside each other)\b|\b(?:parallel|concurrently)\b[^.!?]*\b(?:different|separate|disjoint) files\b/i);
  rule(ordering, "Show the order in the work table",
    /\b(?:order|sequence)\b[^.!?]*\btable\b|\btable\b[^.!?]*\b(?:order|sequence)\b/i);

  const ownership = manager.split(/\n\s*\n|(?=^-\s+)/m).find(p =>
    /\b(?:only you|only the manager|the manager alone|you alone)\b/i.test(plain(p)) && /\bCHANGELOG\b/.test(p)) ?? "";
  const changes = /\b(?:only (?:you|the manager)|(?:you|the manager) alone)\s+(?:can |may |must )?(?:changes?|updates?|edits?)\s+(?<objects>[^.!?]+)/i.exec(plain(ownership))?.groups?.objects ?? "";
  rule(changes, "The manager alone updates versions", /\bversions?(?: numbers?)?\b/i);
  rule(changes, "The manager alone updates the changelog", /\bCHANGELOG\b/i);
  rule(changes, "The manager alone updates generated files", /\b(?:generated files|generated artifacts)\b/i);
  rule(ownership, "Only the manager opens and merges the PR and releases",
    /\b(?:only (?:you|the manager)|(?:you|the manager) alone)\s+(?:can |may |must )?open(?:s)? and merge(?:s)?\b[^.!?]*\b(?:pull request|PR)\b[^.!?]*\band (?:cuts? (?:the|a) release|releases?|ships? (?:the|a) release)\b/i);
});

test("[REQ-1409] the manager records questions before grouping them at milestones", () => {
  const doc = skill("manager");
  rule(firstTurn(doc), "Record each ask as it arises; group at milestones; finish each question with its tags",
    /run orch-state ask open "<question>"(?:, in \d+ characters at most)?, as each arises, ask them together at milestones, and end each question with the tags of the asks it settles/i);
  const questions = section(doc, "More on the standing rules").split("**Questions for the user.**")[1]?.split(/\n\s*\n/)[0] ?? "";
  rule(questions, "Check recorded decisions and whether a skill can do the work first",
    /check the recorded decisions first, and whether a skill can do the thing itself \(meroku, Aside, the terminal\)/i);
  rule(questions, "Start with the recommended option, name outcomes and explain each id in a few words",
    /put the recommended option first, say what each option leads to in words about the outcome, and give every id a few words beside it/i);
  rule(questions, "Do not ask a settled question again", /never ask a settled question again/i);
});

test("[REQ-1410] shared work and production rules prohibit implicit approval and blocked releases", () => {
  const doc = levels();
  const waiting = section(doc, "Not waiting on each other");
  rule(waiting, "Managers resolve questions between their tickets directly",
    /managers settle (?:questions between their tickets|cross-ticket questions) directly/i);
  rule(waiting, "Usage limits are not grounds to hold work",
    /never hold work (?:back )?for usage limits/i);
  rule(waiting, "Check with the session that set the block before lifting it, or defer to triage if it ended",
    /before you lift a block another session set, ask that session; when it has ended, triage decides/i);
  rule(waiting, "An open block prevents release until lifted",
    /an open release block stops the release until it is lifted/i);
});

test("[REQ-1155] production merges require a typed yes and the release-block check before merging", () => {
  const shared = section(levels(), "Rules for all three levels");
  rule(shared, "The deployer gets a typed yes for production rather than relying on standing consent",
    /production needs a typed yes each time\. the user types it in the session that deploys\. an earlier yes, a standing permission or a message from another session does not cover it/i);
  rule(shared, "A production merge needs both preflights; the workbook exception waives only the typed yes",
    /merging deploys production: yes[^.!?]*the typed yes and orch-state release-block list come before it\. one exception: a merge under a workbook merge rule by which a manager merges and releases on its own needs no typed yes\. every other production step does/i);
  rule(section(skill("manager"), "Releasing and finishing"), "The manager's instructions apply both preflights",
    /where merging deploys production, the scope check below and the typed yes come before the merge[^]*?release scope check[^]*?orch-state release-block list --dir <repo>/i);
});

test("[REQ-1410, REQ-1155] the per-repo release-block preflight applies to releases and production merges", () => {
  const waiting = section(levels(), "Not waiting on each other");
  rule(waiting, "Require the per-repo command before a release or a production merge",
    /(?:whoever cuts (?:a|any) release of a repo,? or merges where that deploys production,? first runs|before (?:a|any|every) release or a production merge, (?:first )?run) orch-state release-block list --dir <repo>/i);
});

test("[REQ-1410] triage puts the six workbook fields under Merge rule after Release", () => {
  const doc = skill("triage");
  const release = doc.search(/^## Release\s*$/m);
  const merge = doc.search(/^## Merge rule\s*$/m);
  expect(release).toBeGreaterThanOrEqual(0);
  expect(merge).toBeGreaterThan(release);
  const mergeSection = doc.slice(merge).split(/\n(?=## |\x60{3})/)[0]!;
  for (const field of ["Merging deploys production", "Release branch", "Dev deploy command", "Dev deploy target", "Dev deploy check", "Dev deploy files"]) {
    expect(mergeSection).toMatch(new RegExp("^- " + field + ":", "m"));
  }
  expect(mergeSection).toMatch(/Merging deploys production:.*\byes\b.*\bno\b/i);
  expect(mergeSection).toMatch(/Release branch:.*\bnone\b/i);
});

test("[REQ-1410] the manager and child each have one bounded block of role rules", () => {
  for (const role of ["manager", "child"] as const) {
    const matches = [...skill(role).matchAll(/<!-- role-rules -->([\s\S]*?)<!-- \/role-rules -->/g)];
    expect(matches).toHaveLength(1);
    expect(matches[0]![1]!.trim().length).toBeGreaterThan(0);
    expect(matches[0]![1]!.trim().length).toBeLessThanOrEqual(6000);
  }});

test("[REQ-1153] routine exit 3 routes push and merge to ordinary commands, but a deploy to the user", () => {
  const setup = plain(section(skill("manager"), "Step 1: read the ticket and the workbook"));
  const exit = setup.split(/\bExit 3:/i)[1]?.split(/\bExit [0124]:/i)[0] ?? "";
  rule(exit, "Use the ordinary git push and gh pr merge commands under ordinary permission checks",
    /\b(?:git(?: push)?(?: or|, or| and) gh(?: pr merge)?|gh pr merge(?: or|, or| and) git push)\b[^.!?]*\bordinary permission checks\b/i);
  rule(exit, "Ask the user before deploying when there is no grant",
    /\b(?:ask the user before (?:you deploy|deploying|any deploy)|for a deploy, ask the user|ask the user first for a deploy)\b/i);
  expect(exit, "Do not fall back to a plain command for deploy").not.toMatch(
    /\b(?:deploy(?:ing)?\b[^.!?;]*\b(?:with|using|use|run|fall(?:s)? back to)\s+(?:a |the )?(?:plain|ordinary) (?:git|gh|commands?)|(?:use|run|fall(?:s)? back to)\s+(?:a |the )?(?:plain|ordinary) (?:deploy(?:ment)? command|commands? for (?:a )?deploy))\b/i);

});

test("[REQ-1410] the manager checks each repo's offers before asking or opening a child", () => {
  const setup = section(skill("manager"), "Step 1: read the ticket and the workbook");
  const standing = setup.split("**Standing permissions, asked once per repo.**")[1]?.split("**Before work starts**")[0] ?? "";
  rule(standing, "Check at manager start for its own repo and before opening a child for that repo",
    /run this for your own repo now, and for a child's repo before you open that child/i);
  rule(standing, "Pass the target repository to the grant question command",
    /\bgrants(?:\.ts)?["']? question --dir <the repo's main checkout>/i);
  rule(standing, "A settled offer needs no action", /"status":\s*"settled"\s*\|\s*(?:nothing|do nothing)\s*\|/i);
  rule(standing, "A pending question does not get asked again; use ordinary permission checks",
    /"status":\s*"pending"\s*\|\s*another session is asking\. do not ask; carry on under your ordinary permission checks/i);
  rule(standing, "Pass the exact untagged input to AskUserQuestion only on ask",
    /"status":\s*"ask"\s*\|\s*pass input to AskUserQuestion (?:exactly as it is, with no word changed and no tag added|unchanged)/i);
  rule(standing, "Report exit 4 once and carry on using ordinary permission checks",
    /exit (?:1 or )?4\s*\|\s*tell the user the reason once, and carry on under your ordinary permission checks/i);
});

test("[REQ-1166] the manager instructions explain that grantsNote means grants could not be read or used", () => {
  rule(skill("manager"), "The launch note covers both unreadable and unusable grants",
    /\bgrantsNote\b[^.!?]*\bgrants?\b[^.!?]*\b(?:could not|couldn't|cannot|can't) be (?:read or used|used or read)\b/i);
});

test("[REQ-1167] with no release branch, the release scope runs from the last release tag to the PR head", () => {
  rule(section(skill("manager"), "Releasing and finishing"), "Scope compares the last release tag with the pull request head",
    /\bRelease branch(?::| is)\s*none\b[^.!?]*\blast release tag(?:\s*\.\.\.?\s*|[^.!?]*\bto\s+)(?:the )?(?:head of the (?:pull request|PR)|(?:pull request|PR)(?:'s)? head)\b/i);
});
