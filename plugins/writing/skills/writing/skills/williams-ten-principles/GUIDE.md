# Sub-skill: williams-ten-principles

> **When to use:** Run the Williams Ten Principles diagnostic — the capstone checklist of the writing library, from Style by Williams & Bizup (the book Pinker built on). Audit any prose against the ten principles for writing clearly (real rules vs folklore, characters as subjects, actions as verbs, familiar-first openings, quick main verbs, new-at-the-end, consistent topics, concision, sprawl control, the golden rule) and route each finding to the library skill that fixes it. Also the home of the three-kinds-of-rules taxonomy and the twelve gender-neutral rephrasing strategies. Use as a one-pass quality audit on any finished draft, when the user asks "rate/score/review my writing", or as the final gate before publishing. Part of the writing library.

# Williams' Ten Principles — The Library's Capstone Audit

Williams' frame: style is a series of informed choices in the service of readers, and unclear writing has real costs — for readers, it's a tax; for writers, lost trust. This skill runs his ten-principle audit over any prose and dispatches the findings.

## The audit

Score each principle pass/flag, cite the worst instance, route the fix:

| # | Principle | Test | Fix lives in |
|---|---|---|---|
| 1 | Distinguish real rules from folklore | Is any awkwardness here caused by obeying an invented rule (no split infinitives, no final prepositions, no initial *And*)? | `pinker-usage-verdicts`, reference §rule-taxonomy here |
| 2 | Subjects name characters | Are the doers of the story the grammatical subjects — or buried in abstractions ("The committee's rejection of the proposal" vs "The committee rejected…")? | `pinker-classic-style` (zombie nouns) |
| 3 | Verbs name actions | Are the important actions verbs, not nominalizations? | `pinker-classic-style`, `zinsser-simplicity` |
| 4 | Open with the familiar | Does each sentence start from what the reader already has? | `pinker-coherence` (given-before-new) |
| 5 | Get to the main verb quickly | Long introductory phrases? Long abstract subjects? Subject-verb interrupted? | `pinker-sentence-trees` |
| 6 | New/complex info at the end | Are heavy, new units pushed to sentence end? | `pinker-sentence-trees` / `pinker-coherence` |
| 7 | Consistent topics across sentences | Do related sentences share subjects/topics (a topic string)? | `pinker-coherence` |
| 8 | Be concise | Meaningless words, doubled words, obvious implications, phrases-for-words, negatives-for-affirmatives? | `zinsser-simplicity` |
| 9 | Control sprawl | Subordinate clause chained onto subordinate clause? Sentences extended gracefully (resumptive/summative/free modifiers, coordination after verbs) or by accretion? | `pinker-sentence-trees`, `leguin-sentence-craft` |
| 10 | The golden rule | Write to others as you would have others write to you — would *you* willingly read this cold? | `pinker-curse-of-knowledge`, `zinsser-voice` |

Output: a ten-row verdict table (✓/⚠ + worst instance + routed skill), then the top-three rewrites performed.

## The three kinds of rules (Lesson 2 — the foundation of principle 1)

1. **Real rules** — define English; native writers violate them only by accident (articles, word order). Observe always.
2. **Social rules** — standard-written-English markers (double negatives, *ain't* in formal prose). Observe in writing; only the insecure make a fuss about them.
3. **Invented rules ("folklore")** — grammarians' inventions never obeyed by good writers. Two grades: *folklore* (ignore freely: split infinitives, final prepositions, initial conjunctions, *that/which* as meaning, singular *they*) and *elegant options* (observe for formality's sake when the stakes call for it: *whom*, *shall*, fronted prepositions). The selective-observance test: observe a rule you know is folklore only when a reader with power over you cares — and know you're doing it.

When a "rule" question arises mid-audit, classify it here, arbitrate details in `pinker-usage-verdicts`.

## Gender-neutral writing (the twelve options)

Williams' option set, in preference order: plural subjects · second person · first-person plural · the bare role noun repeated · relative clause · gerund · nominalization · passive (watch cut characters) · infinitive phrase (watch danglers) · paired pronouns (he or she, sparingly) · alternating pronouns · singular *they* (now standard in all but the most formal registers). Dangers he flags: rephrasings that delete the doer (clarity cost — see principles 2-3) and danglers from infinitive openings.

## Scope note

Source: the 12th-edition opening (Ten Principles page + Lessons 1-2). Principles 2-9 are expanded in the routed skills — Pinker's Sense of Style descends directly from Williams, so the library's coverage of the missing lessons is genuine, via that lineage.

## Checklist

- [ ] Ten-row audit produced with instances, not vibes
- [ ] Findings routed to the owning skills; top rewrites done
- [ ] Rule complaints classified (real / social / folklore / elegant option)
- [ ] Gender-neutral strategy chosen without cutting characters
- [ ] Golden-rule read: I'd willingly read this cold

## Reference

Lessons 1-2 in full — the ethics of clarity, why smart people write badly, the complete rule classifications with verdicts, the twelve gender-neutral strategies: [references/style-as-choice.md](references/style-as-choice.md).

## Related skills

This skill audits and routes; the fixes live in `pinker-*`, `zinsser-*`, `collins-*`, `leguin-*`, `totten-*` skills per the table. Router: `writing`.
