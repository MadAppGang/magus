---
name: ui-text
description: "Writes and reviews the words on a screen and decides how much it shows. Use when wording buttons, titles, errors or empty states, or when the user mentions microcopy, labels or UX copy."
---

# UX copy

Write the words on a screen, and decide how much the screen says. People scan a screen and
most do not read every word (NN/g F-pattern), so each word that stays has to earn its place.

## The five rules

These come first. When two conflict, the lower number wins.

1. **Correct terms.** Each thing has one name: the project's name for it. The same word
   everywhere, never a synonym.
2. **Clear.** Someone who reads only this string knows what the thing is or what happens next.
3. **Short.** The fewest words that still satisfy rule 2.
4. **No noise.** Remove what carries no information: a body that repeats its title, text
   that explains a button whose label is already clear, "please", "sorry", decoration.
5. **Little text.** Fewer strings on the screen beats shorter strings. Text nobody needs is
   removed, not trimmed.

The rule tables below are how these five apply to each kind of copy. Each rule has an ID
so a review can name it.

## Terms before words

Settle the terms before writing a string, because a wrong term makes a short, clear string
wrong.

**The project has a glossary** — a `GLOSSARY.md`, a `docs/glossary*` file, a terminology
section in a style guide, or a terms list in the locale files. It wins over everything
else, including what the code calls the thing.

**The project has no glossary.** Find the terms it already uses, in this order:

1. Strings users already see: locale and i18n files, then text in components.
2. i18n keys.
3. Names in the domain model: types, schemas, routes, tables.

Use the term the existing interface and the code agree on. Where they differ, the word
users already see wins. Where the interface itself uses two words for one thing, use the
more frequent one and report the other as an inconsistency; do not rename it silently.
A thing with no existing name takes its domain-model name in plain words, and the report
marks it as a new term.

| ID | Rule | Source |
|---|---|---|
| T1 | One term per thing, reused from the list above | Apple HIG Writing: keep a list of common terms and reference it |
| T2 | Explain a specialist term in plain words the first time it appears | GOV.UK Clear language |
| T3 | Spell out an abbreviation on first use | Microsoft Writing style; Mailchimp |
| T4 | Use the device's verb: tap on touch, click with a pointer | Apple HIG Writing |

## Two modes

**Write** — given a screen or a task. Return the copy, one string per element, then the
density decision when the screen has more than one action or block. Give one version of
each string; offer alternatives only when asked.

```
Title: Invoices
Empty state: No invoices yet. Create one to bill a client.
Primary: Create invoice
Visible: Import
Behind "More": Export, Archive
Cut: the intro paragraph (repeats the title)
Basis: judgement, no usage data
Terms: glossary — invoice, client
```

`Basis` says what the density decision rests on: usage data, the task, or judgement.
`Terms` says where the terms came from: the glossary, the existing strings, or the request
when the project has neither.

**Review** — given existing copy. Return a table of the strings that change, with the rule
each change applies. Leave out strings that already pass.

| Before | After | Rule |
|---|---|---|
| `Submit` | `Send invoice` | B1, B2 |
| `Invalid email` | `Enter an email address, like name@example.com` | E3, E5 |
| `Your Bills` | `Invoices` | T1, S7 |

In both modes the answer is the copy and nothing around it, because the answer is read the
way a screen is read: scanned. That means no preamble, no summary of the rules, no reasons
for a change beyond its rule ID, no account of what was searched or could not be checked,
and no list of options. After the block or the table, add at most one line, and only for a
choice the reader has to make, such as two terms in use for one thing. When this skill is
loaded while building a screen, put the strings in the code and report only term decisions
and what was cut.

## Buttons and links

| ID | Rule | Source |
|---|---|---|
| B1 | Start with a verb that names the action | Apple HIG Writing; GOV.UK Button |
| B2 | Name the specific result. Avoid "OK", "Submit", "Yes", "No" where a verb fits | NN/g OK-Cancel; Apple HIG Alerts |
| B3 | One or two words in a dialog or alert. Longer only when the action needs it, as in "Accept and claim a tax refund" | Apple HIG Alerts; Atlassian Error messages; GOV.UK Button |
| B4 | No full stop at the end | Apple HIG Alerts; Microsoft Writing style |
| B5 | Dialog buttons answer the dialog's title | Microsoft Writing style; Apple HIG Alerts |
| B6 | The button that cancels is labelled "Cancel" | Apple HIG Alerts |
| B7 | Link text says where it goes. Never "click here" | Apple HIG Writing; Mailchimp |
| B8 | The same action keeps the same label through a flow | Apple HIG Writing; GOV.UK Button |

## Screen titles and descriptions

| ID | Rule | Source |
|---|---|---|
| S1 | Put the most important thing first; the first two words of a heading carry it | NN/g F-pattern |
| S2 | A title makes sense read alone | GOV.UK Clear titles |
| S3 | Web page title: 65 characters or fewer, spaces included | GOV.UK Clear titles |
| S4 | Message title: 3 to 4 words, without the instruction in it. Alert title: 2 lines at most, never only "Error" or a code | Atlassian Error messages; Apple HIG Alerts |
| S5 | A description adds only what the title lacks, in 1 to 2 sentences. If it adds nothing, remove it | Atlassian Error messages; Apple HIG Alerts |
| S6 | Split a sentence longer than 25 words. Use the active voice and the plain word: "buy" over "purchase", "help" over "assist" | GOV.UK Clear language |
| S7 | No possessive in a label: "Favorites", not "Your Favorites" | Apple HIG Writing |

## Error messages

| ID | Rule | Source |
|---|---|---|
| E1 | Say what happened and how to fix it | NN/g Error messages; GOV.UK Error message |
| E2 | Be specific to the case: empty, too long, wrong format. Never "An error occurred" or "This field is required" | GOV.UK Error message |
| E3 | Empty field: an instruction, "Enter your first name". Bad value: a description, "Name must be 35 characters or less" | GOV.UK Error message |
| E4 | Reuse the words of the field's label | GOV.UK Error message |
| E5 | No blame. Avoid "invalid", "incorrect", "illegal", "forbidden", "you forgot" | NN/g Error messages; GOV.UK Error message |
| E6 | No jargon, no bare error code, no humour | NN/g Error messages |
| E7 | Cause unknown: say that something went wrong and give the next step. Do not invent a cause | Atlassian Error messages |

Read `references/errors.md` when the task also decides where an error appears, when it
appears, or which component shows it (rules E8 to E13).

## Empty states

| ID | Rule | Source |
|---|---|---|
| M1 | Never leave the area blank. Say that there is nothing, and why | NN/g Empty states |
| M2 | Say what the area is for and how it fills | NN/g Empty states; Apple HIG Writing |
| M3 | Give one direct action that fills it | NN/g Empty states; Apple HIG Writing |
| M4 | Do not show "no results" while content is still loading | NN/g Empty states |

## Density: how much the screen shows

Decide this before polishing any string, because the cheapest way to shorten a screen is
to remove a block.

| ID | Rule | Source |
|---|---|---|
| D1 | One primary action per view | GOV.UK Button |
| D2 | Never give the primary role to a destructive action | Apple HIG Buttons; NN/g OK-Cancel |
| D3 | Show the frequent and important actions. Put rare, advanced and error-prone ones behind one disclosure control | NN/g Progressive disclosure |
| D4 | The control that reveals more names what it reveals | NN/g Progressive disclosure |
| D5 | Two disclosure levels at most. If a third is needed, simplify | NN/g Progressive disclosure |
| D6 | Many secondary buttons: simplify the screen or split it before styling them | GOV.UK Button |
| D7 | One idea per screen. More than one: split it | Apple HIG Writing |

No source gives a maximum number of buttons, so do not quote one. Keep a visible action
because it is used often. The `Basis` line names the evidence.

Read `references/density.md` when the screen has a dialog or alert, a multi-step flow, more
actions than fit one row, or when you must decide how to group content (rules D8 to D15).

## Conventions the sources disagree on

The project's existing copy decides. Where it has no convention yet:

- Sentence case everywhere. On iOS and macOS, title case for buttons and alert titles.
- No "we": "Unable to load content", not "We're having trouble loading content".
- No "sorry" or "please", except an apology when the whole product is down.
- Contractions are fine.

Read `references/conventions.md` when the project targets a named platform or design
system, or when someone questions one of these defaults.

## Sources

Read `references/sources.md` when someone asks where a rule or a number comes from. It
lists each source named in the tables, why it is trusted, and its URL.
