# Sub-skill: pinker-curse-of-knowledge

> **When to use:** Make expert writing followable by outsiders — Pinker's curse-of-knowledge cure. The writer's inability to imagine not knowing what they know is the chief cause of unreadable prose; this skill de-jargons, unpacks chunked concepts, climbs down the abstraction ladder, and tests text against a cold reader. Use when explaining anything technical to a wider audience — docs, talks, onboarding, blog posts, API guides — when a reader says "I got lost", or before publishing any explainer YOU draft; especially valuable for developer-to-business and engineer-to-stage translation. Based on Pinker's The Sense of Style Ch3. Part of the writing library.

# Curse of Knowledge — Write for the Person You Used to Be

Pinker's diagnosis: bad writing isn't usually laziness or pretension — it's the writer's inability to simulate a mind that lacks their knowledge. You can't *feel* what a reader doesn't know; you must check for it mechanically.

## The de-cursing pass

1. **Hunt the chunks.** Experts compress ideas into chunked labels ("the deployment pipeline", "self-preference bias") and forget the labels are opaque. For every compact noun phrase, ask when *you* learned it. If after your reader's likely stage — unpack it once, concretely, before using the label.
2. **Hunt functional fixedness.** Experts name things by their role in their own work, not by what the thing is or does ("the stimulus", "the artifact", "the harness"). Rename by what the reader would see it as; describe what it does before what it's called.
3. **Climb down the abstraction ladder.** Each abstract claim gets an example within a sentence or two. The expert's "models exhibit evaluator bias" becomes a model grading its own essay higher than a rival's identical one.
4. **Spell out the connecting steps.** What's obvious to you ("so naturally the scores inflate") is a leap for the reader. Restore the middle step; one short sentence is enough.
5. **Ration new terms.** Each genuinely needed term: introduce, gloss in plain words, use consistently. Terms used once — delete and say the plain thing.
6. **Test on a reader — the only reliable check.** Self-editing can't cure the curse (you can't unknow). Give the text to someone matching the audience, or simulate one ruthlessly: read each sentence asking "what must the reader already know for this to land?" Where the answer includes anything they may lack — fix. Also: re-read after days away; your own returning-stranger eyes catch some of it.

## Signature symptoms

- A noun phrase three modifiers deep ("cross-model jury disagreement rate")
- Acronyms before their expansions, or never expanded
- "Simply", "just", "obviously", "of course" before anything not obvious
- Examples promised, never given; or one abstract example explaining another abstraction
- A paragraph correct in every sentence yet incomprehensible without insider context

## Checklist

- [ ] Every chunked term unpacked at first use or replaced with plain words
- [ ] Things named by what they are/do for the reader, not their role in my workflow
- [ ] Each abstraction grounded with a concrete example nearby
- [ ] No missing inferential steps; no "simply/obviously" papering gaps
- [ ] New terms rationed, glossed, used consistently
- [ ] Text tested on (or read as) a genuine outsider

## Reference

Full chapter — the bias family, chunking and fixedness mechanics, why self-editing fails, demonstrations, ✗/✓ pairs: [references/curse-of-knowledge.md](references/curse-of-knowledge.md).

## Related skills

Style diseases on top of the curse → `pinker-classic-style`. Sentence-level tangles → `pinker-sentence-trees`. Order of information → `pinker-coherence`. Science/tech explainer form → `zinsser-nonfiction-forms`. Info-dumps in narrative → `leguin-story-shape`.
