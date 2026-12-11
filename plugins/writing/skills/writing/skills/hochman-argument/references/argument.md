# Argument Reference (Hochman, The Writing Revolution 2.0 — Ch 10 + task verbs)

The argument ladder: sentence-level argument activities; opinion vs argument; pro/con brainstorming, SPOs and paragraphs; pro/con TOs and MPOs; the argumentative essay with counterclaims; quotation framing; the argumentative terms list; expository task-verb glossary.

---

## Chapter 10 — Taking a Stand (Opinion, Pro/Con, and Argumentative Writing)

### Core claims

1. **Argument fails without a ladder.** Hochman opens with a cautionary picture: a teacher hands out debate prompts, gets enthusiasm, and receives back either (a) writers stalled after two sentences because they have no facts, or (b) fluent pieces built entirely on personal feeling, with no evidence and no acknowledgment of the other side. Her diagnosis: standards demand evidence-backed argument with counterclaims, but nobody has taught the *language and structures* that make that possible. Assigning argument is not teaching argument.

2. **Knowledge is the fuel.** As everywhere in the method, Hochman holds that argument topics should sit inside content the writer actually knows — material they've studied, not generic debate bait pulled from the internet. Two reasons: a writer with no knowledge has nothing but conviction to offer; and arguing *about* the material deepens command of it. For an adult: argue about whether your team should adopt event sourcing, not about pineapple on pizza.

3. **Three genres form a deliberate scaffold.** Hochman distinguishes:
   - **Opinion** — persuade the reader of one view; reasons may be personal; no obligation to address the other side. Easiest; entry level.
   - **Pro/con** — lay out *both* sides with the evidence for each, taking **no** position. The writer stays neutral.
   - **Argumentative** — present both sides, *then* judge which has more merit and defend it with evidence, while representing the opposition fairly.
   
   The pro/con stage is not filler: writing a fair case for a side you disagree with trains the exact muscle — accurate, charitable summary of opposition — that argumentative writing requires.

4. **All prior TWR strategies converge here.** Hochman maps each earlier tool to an argumentative function: because/but/so stems → linking claim to evidence and surfacing counterclaims; subordinating conjunctions (although/while) and change-of-direction transitions (however, on the other hand) → holding two opposing claims in one breath; sentence expansion on a position-taking kernel → stating a claim with context; topic sentences/thesis statements → naming the main contention; summarizing → compressing each side fairly; SPO/TO/MPO → organizing claims and evidence; quotation/paraphrase work → citing authority. Argument writing is the capstone that exercises everything at once.

5. **Why bother (her stated payoffs):** develops analytical and logical thinking; teaches sorting reliable from unreliable sources; builds organization; teaches effective citation of textual evidence; develops the ability to *rank* arguments by strength; reinforces domain knowledge and vocabulary. And, as with all outlining, the thinking benefit accrues even if the outline never becomes a finished essay.

### Argument machinery — every activity, with worked examples

*(All examples below are my own, built on adult/professional topics.)*

#### 1. Conjunction stems on a position (because / but / so)

Give a stem that *takes a stand*; completing it with each conjunction forces three different intellectual moves:
- **because** → supply supporting evidence for the proposition
- **but** → supply *opposing* evidence (the seed of counterclaim handling)
- **so** → derive a consequence or recommended action

**Worked example (product decision memo):**
- *We should sunset the legacy reporting module because* fewer than 3% of accounts opened it last quarter and it consumes a third of on-call incidents.
- *We should sunset the legacy reporting module, but* two enterprise contracts name it explicitly in their SLAs.
- *We should sunset the legacy reporting module, so* we need a migration path and a renegotiation plan before the next renewal cycle.

Hochman notes **but** is the hardest and the most valuable — it is the doorway to pro/con and argumentative writing.

#### 2. Subordinating-conjunction sentences (although / while / even though)

These let a writer acknowledge a counterclaim and assert a claim **in a single sentence** — and they let the writer avoid "I believe," which Hochman holds *weakens* authority.

**Worked example (code-review debate):**
- *Although rewriting the parser in Rust would eliminate a class of memory bugs, the six-month freeze on feature work would cost us the enterprise roadmap.*

Three usage levels she demonstrates (each step harder):
1. Stem supporting **one** side: "*Pair programming pays for itself because* defects get caught before review."
2. Stem forcing **both** sides: "*Although pair programming halves individual throughput, advocates point to fewer production incidents and faster onboarding.*" (neutral — pro/con register)
3. Stem that acknowledges the other side **and takes a position**: "*While critics of pair programming cite its cost in raw output, the reduction in incidents, knowledge silos, and onboarding time makes it a clear net gain.*" (argumentative register)

#### 3. Transition drills for argument

All five TWR transition families (Appendix C) have argumentative jobs:

| Family | Argumentative job | My example |
|---|---|---|
| Time & sequence (*in addition, moreover, finally*) | list the reasons on a side | "In addition, the vendor's pricing scales per seat." |
| Illustration (*for example, specifically*) | introduce evidence for a general claim | "Specifically, p95 latency dropped 40% in the pilot." |
| Emphasis (*most important, certainly*) | flag the strongest claim | "Most important, no customer data leaves our VPC." |
| Change of direction (*however, on the other hand, in contrast*) | introduce or concede the opposing claim | "On the other hand, the managed service removes our patching burden." |
| Conclusion (*thus, in the end*) | signal the wrap-up of an argument | "Thus the migration's risk is bounded and reversible." |

Two specific moves Hochman flags:
- When one paragraph carries the claim and the next the counterclaim, **open the second paragraph with a change-of-direction transition** ("On the other hand, …").
- A linked drill: give pairs of sentences with the connector blanked; the writer supplies the right transition (with a word bank early on, freestanding later). First with pairs on one side only, then with pairs that pivot between sides — e.g., "*Some engineers argue monorepos simplify dependency management. ______, critics say CI times balloon as the repo grows.*" → *On the other hand.*

#### 4. Sentence expansion on a position-taking kernel

Standard sentence expansion (kernel + question words), but the kernel asserts a stance. Then do it **again with the opposite kernel** — training the writer to inhabit both sides of the same facts.

**Worked example (tech-conference talk topic: live demos):**
- Kernel A: *The talk improved.* Who? — the speaker. When? — after cutting the live demo. Why? — no network roulette, tighter pacing. → "After cutting the live demo, the speaker's talk improved because it no longer depended on conference Wi-Fi and the pacing tightened."
- Kernel B (opposite): *The talk lost impact.* Who/when/why? — after cutting the live demo; the audience never saw the product actually work. → "After cutting the live demo, the talk lost impact because the audience never saw the product run and the claims felt unverified."

Same facts, two defensible expansions — exactly the pre-work an argumentative thesis needs.

#### 5. Opinion writing (entry tier)

One paragraph; one point of view; reasons may be personal experience; no duty to address the other side. But "I like it" is not enough — reasons are mandatory.

Hochman's key teaching move: when planning an opinion paragraph, point out that the **concluding sentence is the opinion and the listed details are the facts supporting it** — the fact/opinion distinction taught structurally, not abstractly.

**Fact vs. opinion — why it matters here:** opinions cannot carry pro/con or argumentative essays; those need evidence. So topic choice is the lever: prompts answerable only by taste ("best conference snack") train nothing; prompts where facts exist to be marshalled ("should our conference go single-track") train argument. Pick topics that admit *reasoned*, fact-based debate, and make sure the writer has the facts.

**My opinion-paragraph sketch (in outline form):**
- T.S.: Remote-first work suits senior engineers.
- 1. deep-work blocks / no commute
- 2. async writing culture → better decision records
- 3. wider hiring pool → stronger teammates
- C.S.: For experienced engineers, remote-first is the best arrangement going.

(The C.S. is the opinion; lines 1–3 are the factual supports.)

#### 6. Pro/con writing (middle tier)

A pro/con composition: introduction + one body paragraph per side (each with its evidence) + conclusion — and the author **never takes a position**.

The register marker Hochman insists on: hedged attribution language — "*some argue*," "*others say*," "*proponents claim*." Drop the attribution ("…it led to brittle code") and you've slid into argument; that sentence belongs in an argumentative essay, not a pro/con one.

✗ *Pro/con sentence gone wrong:* "Although some argue microservices add deployment flexibility, they create an operational nightmare." (second clause is the *author* arguing)
✓ *Pro/con done right:* "Although some argue microservices add deployment flexibility, **others contend** they create unsustainable operational overhead." (both claims attributed; author neutral)

#### 7. Matching opposing topic sentences with details (the on-ramp drill)

Provide **two SPO shells** — one pro topic sentence, one con — plus a scrambled pool of details in note form. The writer sorts each detail under the right topic sentence. Hochman's points:
- You've done the research *for* them; their whole job is judging **which evidence supports which claim** — pure analytical sorting.
- Embedded in real content, this forces close reading of source material.
- Model it orally with the whole group the first time.

**Worked example (product decision memo: adopt a third-party auth provider?):**

Detail pool (note form): *SOC 2 + compliance handled / vendor outage = our outage / per-seat pricing → cost balloons at scale / MFA + SSO out of the box / lock-in → migration painful later / security team freed for product work / breach at vendor = breach for every customer / faster enterprise sales (checkbox met)*

- T.S. *Outsourcing authentication to a managed provider strengthens the product.*
  1. SOC 2 + compliance handled
  2. MFA + SSO out of the box
  3. security team freed for product work
  4. faster enterprise sales (checkbox met)
- T.S. *Outsourcing authentication creates risks the company cannot control.*
  1. vendor outage = our outage
  2. per-seat pricing → cost balloons at scale
  3. lock-in → migration painful later
  4. breach at vendor = breach for every customer

**Ordering rule:** the *strongest* reason goes **last**, where it hits the reader hardest — so the drill includes ranking, not just sorting. (Ranking practice is itself preparation for the argumentative essay, where the writer must eventually decide which side wins.)

#### 8. Building pro/con SPOs from scratch

Next rung: the writer authors both SPOs — topic sentence, concluding sentence, and details in note form — one for each side. The T.S./C.S. use whichever of the three TWR strategies (sentence type, appositive, subordinating conjunction) the writer has in hand. For experienced writers, two extra demands: produce *different* topic sentences and *some different details* than any earlier matching exercise gave you, and **note the source next to each detail** so citations are ready when the outline becomes prose.

**Worked example (con SPO, conference-talk topic: "AI pair programmers in production teams"):**
- T.S.: Heavy reliance on AI pair programmers carries costs that teams underestimate.
  1. review fatigue → subtle bugs merged (DORA '25 rpt)
  2. juniors skip the struggle → shallow skills (Oakley, interview)
  3. license/IP provenance unclear (legal memo, Mar)
  4. prompt time ≠ free — context-switch tax (internal survey)
- C.S.: Although AI assistants speed up typing, teams should weigh what they quietly erode.

#### 9. Pro/con TOs and MPOs (multi-paragraph, still neutral)

Once both single-paragraph cases exist, merge them into a Transition Outline or Multiple-Paragraph Outline that presents both sides without a verdict. Process: teacher/author picks the topic; develop the **thesis statement first**. Topic must be *debatable* and *manageable* — neither so broad the evidence is unboundable nor so narrow there's nothing to say.

**Pro/con TO shape:** thesis statement (one sentence acknowledging both sides) → ¶1 Pro (T.S. + details) → ¶2 Con (T.S. + details) → concluding statement. The TO needs both a thesis statement *and* a concluding statement written out.

**Pro/con MPO shape (4 ¶):** ¶1 Introduction (G–S–T: general statement, specific statement, thesis) → ¶2 Pro → ¶3 Con → ¶4 Conclusion (T–S–G). The MPO requires the thesis statement up front but **no** concluding statement on the outline — the conclusion's sentences (reworded thesis, specific, general) get written at the drafting stage.

**Two valid pro/con thesis forms (my examples):**
- Plain: "There are arguments for and against requiring on-call rotations for all engineers."
- Subordinated: "Although some argue mandatory on-call spreads operational knowledge across the team, others claim it burns out specialists and degrades incident response."

#### 10. The pro/con ↔ argumentative thesis switch (the hinge of the chapter)

The entire genre distinction lives in one phrase. Keep the attribution on the second clause → pro/con. Drop it and own the claim → argumentative.

✗→✓ pair (same topic, two genres):
- **Pro/con thesis:** "Although some argue that rewriting the billing service will stall the roadmap, **others claim** the rewrite will pay for itself in reliability." (neutral — author invisible)
- **Argumentative thesis:** "Although rewriting the billing service will stall the roadmap for a quarter, the reliability gains will pay for the delay many times over." (author has weighed both sides and committed)

An argumentative thesis silently announces three things: I examined the evidence on both sides, I judged which is stronger, and I will defend that judgment with evidence. Hochman cautions: introduce this distinction early if you like, but don't move a writer to argumentative essays before they've had real pro/con practice.

#### 11. The argumentative essay

The capstone. The essay must be **persuasive and fair** simultaneously: convince the reader your side is stronger *while representing the opposing view accurately* — and the pro/con apprenticeship is what makes the fairness possible. Hochman calls argumentative writing the sharpest whetstone for analytical thinking of all the genres.

**Prerequisite:** you can't pick a side before you know both. Study the topic thoroughly first; only then choose a position.

**Thesis placement rule:** in an although/while thesis, **your own position goes last** — the clause order is concession first, claim second.
- ✗ "Although the migration brings real benefits, its risks cannot be ignored." — reads as *anti*-migration (claim landed on risks)
- ✓ "Although the migration carries real risks, the benefits it brings cannot be ignored." — pro-migration thesis, position in final position

**The 5-paragraph argumentative MPO:**
1. **¶1 — Introduction (GST).** On the outline, just write "GST"; the thesis is written in full on its line above the grid.
2. **¶2 — Background.** Lay out the issue's context *accurately*, but select and angle the evidence so it quietly leans toward your position.
3. **¶3 — Counterclaim.** Present the opposing claim and the evidence that supports it — fairly.
4. **¶4 — Your claim.** Deliver the strongest evidence for your own position. (Strongest material last in the essay, mirroring the strongest-detail-last rule inside paragraphs.)
5. **¶5 — Conclusion (TSG).** Reworded thesis → specific → general.

**Beginner variant (4 ¶):** drop ¶2 (background); go intro → counterclaim → claim → conclusion.

**Structural prohibition:** do **not** raise a counterclaim and rebut it inside the same paragraph — in Hochman's experience that produces fragmented, confusing prose. One paragraph per side; the rebuttal *is* the architecture (counterclaim ¶ followed by stronger claim ¶), not a sentence-level ping-pong.

**My MPO sketch (decision memo: "Adopt trunk-based development"):**
- Thesis: *Although trunk-based development demands discipline most teams haven't built, its effect on integration pain and release speed makes it the right default.*
- ¶1: GST
- ¶2 background: branch-model history at the company / merge-conflict hours per sprint (Jira export) / two release rollbacks traced to long-lived branches
- ¶3 counterclaim: critics — juniors need branch safety net / feature flags add complexity / partial work visible on main (Fowler debate thread)
- ¶4 claim: integration pain → near zero in pilot team / lead time −38% (DORA metrics) / flags double as kill switches / strongest: incidents from "merge day" eliminated entirely
- ¶5: TSG

#### 12. Evidence, citations, and quotation framing

Writers aren't experts in their topics, so they must borrow authority — citations, paraphrases, quotations — **for both sides**, while showing why their side's authorities are more convincing. On the MPO, evidence appears only as source notations on the detail lines; full quotes/footnotes arrive at drafting.

Two framing techniques that multiply a quotation's force:
1. **An appositive that establishes the source's authority** before the quote.
2. **A strong reporting verb** instead of *says/believes*: *endorses, asserts, emphasizes, reminds us, affirms.*

✗ flat: "Dr. Osei said, 'Most microservice migrations recreate the monolith's coupling over the network.'"
✓ framed: "Dr. Osei, **author of the most-cited study on distributed-system failure modes**, **affirms** this view when she writes, 'Most microservice migrations recreate the monolith's coupling over the network.'"

Third technique — an **illustration transition** as the on-ramp: "Practitioners who have run these migrations agree the coupling rarely disappears. **For example,** Dr. Osei has written that most migrations '…recreate the monolith's coupling over the network.'"

#### 13. Differentiating argumentative assignments

Hochman's tiering: beginners (Level 1) stay on opinion and pro/con until they can write general/specific/thesis statements, do research, and rank stronger vs. weaker arguments. Within an advanced group, those not ready for the full MPO plan their argumentative piece on a **TO** instead — same topic as everyone, lighter scaffold (no general/specific statements, shallower evidence) — still building toward the full essay.

#### 14. Argumentative terms (the complete catalogue — Exhibit 10.5)

For naming the parties and their speech acts without monotone *said*:

**Nouns:** advocates, adversaries, challengers, critics, defenders, naysayers, opponents, proponents, supporters, detractors

**Verbs:** acknowledge, advocate, argue, assert, believe, claim, concur, criticize, debate, defend, dispute, interpret, object, observe, oppose, propose, state, support

Usage pattern: "*Defenders of the rewrite argue…*" / "*Critics of the rewrite assert…*" — pair a party-noun with a stance-verb.

### Chapter 10 review — the full activity ladder (method, catalogued)

**Sentence level:** because/but/so on position stems (claim→evidence, counterclaim, cause/effect) → subordinating-conjunction sentences (while/although/even though: acknowledge counterclaim + state claim) → sentence expansion on position kernels → transition drills (present and evaluate reasons/evidence/claims).

**SPO level:** topic sentences summarizing one side (via sentence type / subordinating conjunction / appositive) → match opposing topic sentences to details → SPO for one position with evidence → SPO for the opposing position with evidence.

**TO/MPO pro/con:** neutral two-sided thesis ("Although many argue X benefits…, opponents believe…") → full pro/con TO or MPO presenting both sides, no verdict.

**Argumentative MPO (advanced):** argumentative thesis with **author's position last** → 4–5 ¶ MPO (GST / [background] / counterclaim / claim / TSG); TO substitute for those not ready.

**Drafting & revising:** generate general/specific statements; deploy all five transition families for their argumentative jobs; practice introducing and explaining quotations so they support a claim.

**Exit criteria (Hochman's "to sum up," restated):** distinguish fact from opinion; command the argumentative noun/verb lexicon; integrate quotations with introductions and explanations; plan opposing single paragraphs on SPOs; plan neutral pro/con essays on TOs; plan 4–5 ¶ argumentative essays on MPOs (or TOs); identify the strongest evidence and place it last.

### Chapter 10 self-edit checklist (apply to any argumentative draft)

- [ ] Is the topic genuinely two-sided, and do I actually know the material — or am I running on conviction?
- [ ] Which genre am I in: opinion (one side, personal reasons OK), pro/con (both sides, no verdict), or argumentative (both sides + verdict)? Does every sentence match that register?
- [ ] If pro/con: is every contentious claim attributed ("some argue," "proponents claim")? Any unattributed claim = I've accidentally taken a side.
- [ ] If argumentative: does my thesis use although/while, concede first, and put **my position last** in the sentence?
- [ ] Have I avoided first person ("I believe") in the thesis?
- [ ] Did I study/summarize both sides *before* choosing mine?
- [ ] Is the counterclaim in its own paragraph, presented fairly with its best evidence — not strawmanned, not rebutted line-by-line in the same paragraph?
- [ ] Does my own claim come *after* the counterclaim, carrying my strongest evidence — and is the strongest single point placed last?
- [ ] Is each quotation framed with an authority-establishing appositive and a strong verb (asserts, affirms, emphasizes) rather than "says"?
- [ ] Am I using precise party nouns (proponents, critics, detractors) and stance verbs (argue, dispute, concur) instead of "some people say"?
- [ ] Are change-of-direction transitions marking every pivot between sides (however, on the other hand)?
- [ ] Could a reader on the opposing side agree I represented them accurately?

---


---

## Appendix A (within range) — Expository task verbs (the glossary, catalogued)

The defined instruction verbs Hochman supplies for question-writing and assignment-reading — each names a distinct intellectual operation (paraphrased definitions):

- **Analyze** — lay out the main points, how they relate, and why they matter.
- **Comment** — discuss, critique, or explain the subject.
- **Compare** — show likenesses. / **Contrast** — show differences.
- **Criticize** — judge by strengths and weaknesses.
- **Define** — give the meaning of the term or concept.
- **Describe** — paint a sensory word-picture of a thing, person, situation, or sequence.
- **Discuss** — present ideas/opinions; consider from multiple angles.
- **Enumerate** — list the specified points one by one.
- **Evaluate** — render a judgment of importance; weigh strengths, weaknesses, advantages, limits.
- **Explain** — make clear; interpret.
- **Illustrate** — clarify via examples.
- **Interpret** — convey the meaning using examples, ideas, or opinions.
- **Justify** — give good reasons; support a position with facts.
- **Relate** — show connections or causal links.
- **State** — set down as clearly as possible.
- **Summarize** — present the main points briefly.
- **Trace** — follow an idea's progress or history.

*(Use: when writing self-test questions on material — Ch. 12's concurrent-strategies move — pick the verb that names the operation you want to force: "Trace the request through the gateway"; "Justify the cache TTL"; "Contrast optimistic and pessimistic locking.")*

