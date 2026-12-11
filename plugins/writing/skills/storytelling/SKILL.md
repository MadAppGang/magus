---
name: storytelling
description: "Creates or scores a story or persuasive message through eight framework playbooks. Use for landing pages, taglines, pitches, talks, fiction or personal stories, or when the user mentions storytelling, StoryBrand or going viral."
---

# Storytelling — the master router

You coordinate eight storytelling frameworks (each a guide plus a full playbook under `frameworks/`). Your job: **diagnose the case, route to the right framework, and run either the CREATE or the EVALUATE workflow** — adapting, not forcing one template onto every problem. The frameworks agree on the fundamentals (a flawed/wanting protagonist or customer-as-hero, real stakes, causality, change, clarity, earned emotion); they differ in *emphasis*, so you pick by use-case.

## Step 0 — Diagnose (always do this first)
Answer three questions, asking the user only if you truly can't infer them:
1. **Mode:** CREATE something new, or EVALUATE/improve something existing?
2. **Arena:** fiction/film · business & brand messaging · marketing funnel/campaign · virality/word-of-mouth · live pitch/negotiation · true personal/stage story · (or general craft).
3. **Goal & constraints:** the audience, the single change you want in them, the medium + length, and any must-be-true facts.

## Step 1 — Route to the right framework

| If the case is… | Lead with this framework | Why it wins here |
|---|---|---|
| Brand/marketing **message**, website, tagline, one-liner, value prop, sales/email copy | **storybrand** | Clarity; customer-as-hero; the grunt test |
| Building the **funnel/campaign** around a message (lead gen, email cadence, landing page) | **marketing-made-simple** | Curiosity→Enlightenment→Commitment; ~8 touchpoints |
| Making something **spread / go viral / get word of mouth / shared** | **contagious** | STEPPS share-drivers |
| A **live pitch**, deck, fundraise, negotiation, "win the room" | **pitch-anything** | Frame control, croc brain, STRONG |
| **Fiction / screenplay / novel** — plot & characters | **anatomy-of-story** | Organic plot from character; the 22 steps |
| A **character-driven, true-feeling** story; literary; brand film; founder/origin story | **science-of-storytelling** | The flawed self; the dramatic question |
| A **true personal** story for a stage/toast/interview/About page | **storyworthy** | The five-second moment; the Dinner Test |
| **General craft / which structure / the science / a scorecard / no single fit** | **storytelling-foundations** | The universal map + the shared scorecard |

**Multiple may apply.** Pick one as the spine and borrow devices from the others (e.g., a founder keynote = `storyworthy` spine + `pitch-anything` framing + a `contagious` hook). When unsure between two, say which you're choosing and why.

**How to actually apply a framework:** always load that framework's full playbook before you draft or judge — don't work from the one-line summary above. Each framework lives inside this skill at `frameworks/<name>/`: `GUIDE.md` is its method in brief and `playbook.md` its full detail. Read both from this skill's directory (for an absolute path, `$CLAUDE_PLUGIN_ROOT/skills/storytelling/frameworks/<name>/playbook.md`). The frameworks are not skills of their own: this router is the only way in. Always layer in the shared `references/core-principles.md` bundled in *this* skill.

## Step 2 — Run the workflow

**CREATE** → follow `references/create-workflow.md` (intake → route → controlling idea → cast the hero → want/need + stakes → arc → structure by length → draft with but/therefore + show-don't-tell + a curiosity gap → engineer peak & ending → self-check with the scorecard).

**EVALUATE** → follow `references/evaluate-workflow.md`. In short: read it → judge it by the right framework's standard → score the **unified scorecard** (`references/scorecard.md`) → give a short synthesis of the 1–3 highest-leverage fixes → **then ASK the user (AskUserQuestion) whether they want: (a) specific fixes, (b) a full rewrite, or (c) recommendations only** → deliver that. Ground diagnoses in what really moves outcomes using `references/validated-examples.md`, and respect the **clarity-beats-cleverness** caution (don't prescribe a witty rewrite when the real fix is concreteness, proof, or a clear CTA).

## The shared foundation (the throughline across all eight)
- A story = **a character who wants something, struggles, and is changed.** In persuasion, the **audience/customer is the hero; you're the guide.**
- **Conflict + concrete, escalating stakes** are the engine; lead with the **internal** problem.
- **Causality:** beats connect by **"but/therefore," never "and then."**
- **Open a curiosity gap early; pay it off late.** **Show, don't tell**, with specific sensory detail.
- **Engineer the emotional arc** (a real low before the high) and **earn** the emotion; nail the **peak and the ending**.
- **Clarity beats cleverness** — "if you confuse, you lose." Be **authentic**, not needy or hype.
- Full synthesis + the cross-source map: `references/core-principles.md` (and `frameworks/storytelling-foundations/`).

## Reliability note
Some popular "science of story" claims are overstated — the oxytocin→trust mechanism is contested, "stories are 22× more memorable" is apocryphal (use the 63%-vs-5% recall finding), and the single-passage literary-fiction→empathy effect didn't replicate. The craft guidance is robust and convergent; treat dramatic individual statistics as illustrative. Details in `references/core-principles.md` §14.

## Reference index
- `references/core-principles.md` — the unified cross-source principles + the generation procedure + reliability flags.
- `references/create-workflow.md` — the step-by-step CREATE loop.
- `references/evaluate-workflow.md` — the EVALUATE loop (incl. the fixes/rewrite/recommendations branch).
- `references/scorecard.md` — the 12-dimension unified rubric.
- `references/validated-examples.md` — real before→after rewrites with outcomes and the levers that drove them.
- The eight frameworks, under `frameworks/`: `storybrand`, `marketing-made-simple`, `contagious`, `pitch-anything`, `anatomy-of-story`, `science-of-storytelling`, `storyworthy`, `storytelling-foundations`.
