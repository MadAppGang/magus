# Sub-skill: pinker-coherence

> **When to use:** Make paragraphs and documents FLOW — Pinker's arcs of coherence. Fix text where every sentence is fine but the whole feels disjointed; topic strings and given-before-new ordering, the 15 coherence relations and the connectives that signal them (but, so, because, meanwhile, in contrast…), pronoun/antecedent clarity, elegant-variation repair, negation handling, and zigzagging-topic repair. Use when feedback says "doesn't flow", "feels choppy", "I lose the thread", when assembling sections written separately, or as the discourse pass on any explainer, report, or essay YOU draft. Based on Pinker's The Sense of Style Ch5. Part of the writing library.

# Coherence — The Arcs Between Sentences

Pinker's point: readers don't just parse sentences; they build a single growing model of the topic. Every sentence must say something *about* the running topic and connect to its neighbors by a nameable relation. "Doesn't flow" means those arcs are broken — and each break has a mechanical fix.

## The coherence pass

1. **Name the topic and the point.** For the piece and for each paragraph: what is it about (topic), and what is it saying about it (point)? Readers given the topic up front understand everything that follows; withholding it (mystery-novel structure) belongs in mysteries.
2. **Keep the topic in subject position.** A coherent paragraph runs a *topic string* — successive subjects refer to the running theme. Audit subjects down the page: if they hop (the model → the dataset → Stanford → the metric), re-anchor sentences so the theme stays the grammatical subject. This is the legitimate use of the passive.
3. **Given before new.** Each sentence opens with what the reader already has, then adds the new thing. New-first sentences feel like non sequiturs even when logically sound. Reorder within the sentence (the toolkit from `pinker-sentence-trees` exists for this).
4. **Signal the relation.** Every adjacent sentence pair stands in one of ~15 relations — elaboration, exemplification, contrast, cause, result, sequence, exception, generalization… Where the relation isn't obvious from content, mark it with the right connective (*for example, but, so, despite this, meanwhile*). Two failure modes: missing connectives (reader guesses) and wrong ones (*and* where *but* is meant). One connective per joint; don't stack.
5. **Fix the reference system.** Every *it, this, they, the former* must have one unmistakable antecedent. Bare *this/that* pointing at a whole previous sentence: add a noun ("this asymmetry"). And kill *elegant variation* — switching names for the same thing ("the model… the system… the network") reads as three different things; repeat the name or use a plain pronoun.
6. **Handle negation with care.** State things affirmatively where possible; deny only beliefs the reader might actually hold, and name the belief before denying it. Abstraction + negation + hedging is the unreadability trifecta.
7. **Check proportion and arc.** Outline what's actually on the page: do sizes match importance? Does the sequence follow one ordering scheme (time, space, general→specific, problem→solution) rather than drifting between schemes?

## Checklist

- [ ] Topic and point stated early (for piece and paragraphs)
- [ ] Topic string intact — subjects track the theme
- [ ] Every sentence opens given, ends new
- [ ] Every joint's relation obvious or marked with the right connective
- [ ] All pronouns/this/that have unique antecedents; no elegant variation
- [ ] Negations affirmed away or targeting named beliefs
- [ ] One ordering scheme; space proportional to importance

## Reference

Full taxonomy (15 relations + connectives), the reference system, negation psychology, topic-string demonstrations, ✗/✓ pairs: [references/coherence-arcs.md](references/coherence-arcs.md).

## Related skills

Within-sentence order tools → `pinker-sentence-trees`. Reader missing background → `pinker-curse-of-knowledge`. Document-level outlines → `collins-writing-process` / `zinsser-craft-methods`. Narrative trajectory → `leguin-story-shape`.
