# Density: dialogs, flows, grouping and what to hide

Rules D1 to D7 are in `SKILL.md`. Source names are listed in `sources.md`.

## Dialogs and alerts

| ID | Rule | Source |
|---|---|---|
| D8 | An alert has a title, optional text, and at most three buttons | Apple HIG Alerts |
| D9 | A destructive action in a dialog always comes with Cancel, and Cancel is never the default | Apple HIG Alerts |
| D10 | Use alerts sparingly: none that only inform, none at launch, none to confirm a common action the user can undo | Apple HIG Alerts |
| D11 | Mark the preferred action by style, not by size | Apple HIG Buttons |

Apple allows one or two prominent buttons in a view (Apple HIG Buttons). GOV.UK says to
avoid more than one (GOV.UK Button). Rule D1 takes the stricter reading; on an Apple
platform a second prominent button is acceptable when both actions are equally likely.

## What to show and what to hide

| ID | Rule | Source |
|---|---|---|
| D12 | Whatever is on the first screen reads as important, so put only important things there | NN/g Progressive disclosure |
| D13 | Choose what to show from how often each feature is used and from the task, not from opinion | NN/g Progressive disclosure |

For each action or block, ask in this order:

1. Does the task on this screen need it? No: cut it.
2. Is it used often, or does skipping it cause an error? Yes: show it.
3. Otherwise it goes behind the one disclosure control (D3), named for what it holds (D4).

Usage data settles question 2. Without data, say that the answer is a judgement and name
what it rests on: the task description, the order of the existing screen, or the domain.

No study gives a general limit on the number of options. A meta-analysis of 50 experiments
found the average effect of offering more options to be close to zero, with wide variation
between studies (Scheibehenne et al. 2010). Do not justify a cut with a fixed number.

## Grouping

| ID | Rule | Source |
|---|---|---|
| D14 | Keep things that are used together on the same screen. Split into steps only where the steps are independent, and keep the number of steps small | NN/g Progressive disclosure |
| D15 | Do not make the user remember something from an earlier step. Show it again, or keep it on screen | NN/g Working memory |

Within a group, lead with the most important item, use bullets for parallel items and
numbered steps for a sequence, and use bold rarely (NN/g F-pattern).
