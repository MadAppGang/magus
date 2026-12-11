# Sub-skill: pinker-sentence-trees

> **When to use:** Untangle sentences using parsing psychology — Pinker's tree model. Fix garden-path sentences, structural ambiguity, center-embedding, agreement-attraction errors ("the list of names were"), heavy phrases in the wrong slot, who/whom and case errors, dangling and squinting modifiers — with the rearrangement toolkit (light-before-heavy, passives that help, converse verbs, extraposition). Use when a sentence makes readers back up and re-read, when long sentences must stay long but read clearly, or as the deep-repair tool when ordinary editing can't say WHY a sentence is hard. Based on Pinker's The Sense of Style Ch4. Part of the writing library.

# Sentence Trees — Why Sentences Tangle, How to Untangle

Pinker's model: a sentence is a tree the reader must rebuild from a string of words, holding branches in memory as they go. Hard sentences overload that rebuild. This skill names the overloads and applies the geometric fixes — it's the diagnostic layer beneath ordinary line editing.

## Diagnose the overload

1. **Garden paths** — the reader parses early words wrongly and must back up ("The old man the boats"). Triggers: ambiguous part-of-speech words, omitted *that*, reduced relatives ("the horse raced past the barn fell"), noun pileups. Fix: restore function words (*that*, *which*, *of*), choose unambiguous word forms, or reorder.
2. **Center-embedding** — clause inside clause inside clause ("The paper the student the professor advised wrote won"). Memory chokes in the middle. Fix: flatten to right-branching — let the sentence grow at its end.
3. **Heavy-early** — a long subject or modifier before a short verb buries the structure. **Light before heavy**: short bits first, the heavy constituent last, where memory is free.
4. **Agreement attraction** — verb agrees with the nearest noun, not the head ("The list of names were…"). Find the head of the subject tree; match it.
5. **Case and gap errors** — "between you and I", whom-fear, "than me/I" — resolve by reconstructing the tree (drop the conjunct; restore the gap: "who do you think __ won").
6. **Squinting/dangling modifiers** — the modifier's branch attaches to the wrong host. Move it next to its host, or give it one.
7. **Structural ambiguity** — two legal trees ("we discussed running on the beach"). Pick the geometry that forces one reading; punctuation can disambiguate but reordering is stronger.

## The rearrangement toolkit

English offers constructions precisely so you can put branches where memory wants them:

- Passive — when the doer is heavy or given-later: "The bill was killed by the committee that…"
- Extraposition — "It surprised us that…" to push a heavy subject rightward
- There-insertion, clefting ("It was the data that…"), preposing — to control what comes first
- Converse verbs (give/receive, buy/sell, lend/borrow) — same event, swapped slots
- The needed *that* — restore it whenever its absence invites a garden path

The choice among these is not stylistic whim: pick the one that makes the tree shallow, right-branching, and light-before-heavy — while keeping the topic in front (coherence pulls rank; see `pinker-coherence`).

## Checklist

- [ ] No sentence forces re-reading (garden-path sweep done)
- [ ] No center-embedding deeper than one level; growth at sentence end
- [ ] Heavy constituents last; subjects short
- [ ] Verbs agree with subject heads, not nearest nouns
- [ ] Modifiers adjacent to their hosts; no danglers or squinters
- [ ] Ambiguous strings reordered to one legal tree
- [ ] Omitted *that* restored where parsing needs it

## Reference

Full model, all error families, the seven garden-path lures, branching geometry, the complete toolkit with ✗/✓ pairs: [references/syntax-trees.md](references/syntax-trees.md).

## Related skills

Flow BETWEEN sentences → `pinker-coherence`. Narrative sentence rhythm → `leguin-sentence-craft`. Plain-word swaps → `zinsser-simplicity`. Standard grammar reference → `collins-writing-proofread`. Usage disputes → `pinker-usage-verdicts`.
