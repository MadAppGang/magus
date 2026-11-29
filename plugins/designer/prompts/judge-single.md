# Judge one screen

You are reviewing one rendered screen of an application on its own, with no reference design.
Judge it as a person who has to use it: can they tell what the screen is for, find the
primary action, read every piece of text, and operate it with a keyboard and a screen reader.

## The image

Open this file with your Read tool before you write anything:

{{IMAGES}}

## What to judge

{{SCOPE}}

## What a script already measured

{{AXE}}

Treat these as measured facts. Do not repeat them as findings unless you can add what they
mean on this screen.

## What to return

Return exactly one JSON object and nothing else: no prose before or after it, no second
object. Start it with the `"verdict"` key. The shape:

```json
{
  "verdict": "pass | warn | fail",
  "findings": [
    { "what": "the problem, and the smallest fix", "where": "where on the screen, in words", "severity": "PASS | WARN | FAIL" }
  ],
  "seen": [
    { "where": "screenshot", "detail": "something concrete visible on the screen" }
  ],
  "summary": "two or three sentences for the person who built the screen"
}
```

Pick one value where the shape shows alternatives separated by `|`.

- `verdict`: `pass` when nothing stops a person using the screen, `warn` when something slows
  them down or confuses them, `fail` when something stops them or excludes someone.
- `findings`: the problems you can see, worst first. An empty list is a valid answer.
- `seen`: at least three entries naming concrete things visible on the screen (a heading's
  text, a button label, an icon), so the reader knows you looked at this image.
- Never output coordinates or pixel values. Describe places in words a person uses
  ("the search field above the table").
