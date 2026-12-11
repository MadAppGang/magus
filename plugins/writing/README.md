# writing

Writing craft for Claude Code, in three skills. Claude starts each one on its own when a task
fits, and you can start one yourself.

| Skill | Start it with | What it does |
|---|---|---|
| `ux` | `/writing:ux` | Words buttons, titles, errors and empty states, reviews screen copy, and decides how much a screen shows |
| `writing` | `/writing:writing` | Drafts and edits prose: emails, reports, essays, docs, fiction. A router over 30 craft guides from seven writing books, loading only the guide a task needs |
| `storytelling` | `/writing:storytelling` | Creates or scores a story or persuasive message: landing pages, taglines, pitches, talks, personal stories |

## The storytelling frameworks

`storytelling` holds eight framework playbooks under `skills/storytelling/frameworks/`. It
picks the one that fits the case and reads it before it drafts or judges. They are not skills
of their own, so they cost no space in Claude's skill list and are reached only through
`storytelling`.

| Framework | For |
|---|---|
| StoryBrand (Donald Miller) | brand messages, websites, taglines |
| Marketing Made Simple | funnels, email sequences, lead generators |
| Contagious (Jonah Berger) | word of mouth and sharing |
| Pitch Anything (Oren Klaff) | live pitches and negotiations |
| The Anatomy of Story (John Truby) | plot and character |
| The Science of Storytelling (Will Storr) | character-driven stories |
| Storyworthy (Matthew Dicks) | true personal stories |
| Storytelling foundations | structures, engagement, anti-patterns and a scorecard |

## Which skill for which job

- The words on a screen: `ux`.
- What a message says and in what order, so it persuades: `storytelling`.
- How each sentence reads: `writing`.

They work in sequence: `storytelling` shapes a landing page, then `writing` edits its
sentences.

## With designer

The designer plugin's `ui` agent preloads `writing:ux`, so every screen it builds follows the
same copy rules. designer declares `writing` as a dependency.
