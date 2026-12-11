# writing

Writing craft for Claude Code, in three skills Claude starts on its own and eight framework
playbooks behind one of them.

| Skill | Start it with | What it does |
|---|---|---|
| `ui-text` | `/writing:ui-text` | Words buttons, titles, errors and empty states, reviews screen copy, and decides how much a screen shows |
| `writing` | `/writing:writing` | Drafts and edits prose: emails, reports, essays, docs, fiction. A router over 30 craft guides from seven writing books, loading only the guide a task needs |
| `storytelling` | `/writing:storytelling` | Creates or scores a story or persuasive message: landing pages, taglines, pitches, talks, personal stories |

## The storytelling playbooks

`storytelling` picks one of eight framework playbooks and reads it before it drafts or
judges. The playbooks are skills too, hidden from Claude's skill list so they cost no listing
space. Start one yourself when you already know the framework you want:

| Skill | Framework |
|---|---|
| `/writing:storybrand` | StoryBrand (Donald Miller): brand messages, websites, taglines |
| `/writing:marketing-made-simple` | Marketing Made Simple: funnels, email sequences, lead generators |
| `/writing:contagious` | Contagious (Jonah Berger): word of mouth and sharing |
| `/writing:pitch-anything` | Pitch Anything (Oren Klaff): live pitches and negotiations |
| `/writing:anatomy-of-story` | The Anatomy of Story (John Truby): plot and character |
| `/writing:science-of-storytelling` | The Science of Storytelling (Will Storr): character-driven stories |
| `/writing:storyworthy` | Storyworthy (Matthew Dicks): true personal stories |
| `/writing:storytelling-foundations` | Structures, engagement, anti-patterns and a scorecard |

## Which skill for which job

- The words on a screen: `ui-text`.
- What a message says and in what order, so it persuades: `storytelling`.
- How each sentence reads: `writing`.

They work in sequence: `storytelling` shapes a landing page, then `writing` edits its
sentences.

## With designer

The designer plugin's `ui` agent preloads `writing:ui-text`, so every screen it builds follows
the same copy rules. designer declares `writing` as a dependency.
