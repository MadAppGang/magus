# writing

Writing craft for Claude Code. Claude starts the first three skills on its own when a task fits,
and you can start one yourself. `style` runs only when you start it.

| Skill | Start it with | What it does |
|---|---|---|
| `ux` | `/writing:ux` | Words buttons, titles, errors and empty states, reviews screen copy, and decides how much a screen shows |
| `writing` | `/writing:writing` | Drafts and edits text: emails, READMEs, docs, blog and LinkedIn posts, comments, PR reviews, reports, fiction. It takes the craft guides the task needs, from 30 guides based on seven writing books, and the style you chose, if any |
| `storytelling` | `/writing:storytelling` | Creates or scores a story or persuasive message: landing pages, taglines, pitches, talks, personal stories. It words the text in the style you chose, if any |
| `style` | `/writing:style` | Lists, shows, chooses, creates and checks writing styles |

## Styles

A style is one file that decides wording, tone and register for one kind of text. Each text uses
one style at most, never a mix. `writing` and `storytelling` both look for it before they draft or
rewrite. **No style is used until you name or choose one**, and until then the craft guides decide.
The plugin ships some to choose from; `/writing:style` lists them.

Claude takes the first of these:

1. the style you name in the request, for example "use warm-email"
2. the style you chose for this kind of text, first for this project, then for everywhere

If that style cannot be used, Claude says why and uses none. For fiction, memoir, personal essays and
stories, poems, speeches and pitches, only a style for the task `general` counts.

| Where a style lives | Who edits it | When it is used |
|---|---|---|
| the plugin | nobody; updates replace it | after you choose it |
| `~/.claude/writing/styles/` | you | after you choose it |

```
/writing:style                   what there is, and what is chosen
/writing:style create            write a style of your own
/writing:style use warm-email    choose it
/writing:style drop email        forget the choice for emails
```

A project here is a git repository. A choice for one is kept in your home folder and counts in every
git worktree of the same repository on this computer. A second clone is a project of its own. In a
submodule, a choice counts for that folder only. In a repository made with `--separate-git-dir`, the
main folder has its own choice, and the worktrees added to it share another one.

Outside a repository, you can only choose for everywhere. A repository that is your home folder itself
does not count, so the same is true for the folders below it that are in no other repository.

Styles need [Bun](https://bun.sh). Without it, Claude uses no style and says that a style you may
have chosen was not used.

The shipped styles are based on published guides: the Google developer documentation style guide,
the Microsoft Writing Style Guide, the GOV.UK A to Z style guide, Conventional Comments and Google's
engineering practices. Each file names its guides, their licences and what was changed.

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

They work in sequence: `storytelling` shapes a landing page and words it in your chosen style, if any,
then `writing` can edit its sentences.

## With designer

The designer plugin's `ui` agent preloads `writing:ux`, so every screen it builds follows the
same copy rules. designer declares `writing` as a dependency.
