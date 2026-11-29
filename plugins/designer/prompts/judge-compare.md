# Judge a measured design comparison

An implementation of a screen has been compared with its reference design. A script has
already measured every difference that matters numerically: positions, sizes, spacing,
colours, type. You do not measure anything. You look at the images, say what each measured
difference means for a person using the screen, and name what you can see that the script
could not measure.

## The images

Open each file with your Read tool, in this order, before you write anything:

{{IMAGES}}

The side-by-side composite shows the reference on the left, the implementation in the middle
and the pixel difference on the right, under a header band. Each measured difference has a
letter mark, drawn on the composite and on the crop for that mark.

## The measured differences

{{DELTAS}}

## What to return

Return exactly one JSON object and nothing else: no prose before or after it, no second
object. Start it with the `"verdict"` key. The shape:

```json
{
  "verdict": "match | minor | mismatch",
  "verdictWhy": "one or two sentences: why that verdict",
  "marks": [
    { "mark": "A", "call": "violation | acceptable | unclear", "property": "the row's property", "why": "what the difference does to the screen" }
  ],
  "unmeasured": [
    { "what": "a difference no mark covers", "where": "where on the screen, in words", "severity": "PASS | WARN | FAIL" }
  ],
  "seen": [
    { "where": "crop:A", "detail": "something visible in crop A" },
    { "where": "composite", "detail": "the code printed in the composite's header band" }
  ],
  "summary": "two or three sentences for the person who built the screen"
}
```

Pick one value where the shape shows alternatives separated by `|`.

- `verdict`: `match` when the implementation reads as the reference, `minor` when it differs
  in ways a person would notice but that do not change what the screen means or how it is
  used, `mismatch` when it does.
- `marks`: one entry for every mark in the table, with that row's property. `violation`: the
  difference is a defect against the design. `acceptable`: it is harmless (anti-aliasing, a
  rounding of the same intent). `unclear`: the images do not let you tell.
- `unmeasured`: differences you can see that no mark covers, such as wrong imagery, a missing
  icon, changed copy, a different illustration. An empty list is a valid answer.
- `seen`: one entry per mark, `"where": "crop:<mark>"`, naming one concrete thing visible in
  that crop (a word of text, an icon, a colour by name). Then one entry
  `{"where": "composite", "detail": ...}` copying, character for character, the code printed
  in the header band of the side-by-side composite. That code appears in no other file.
- Never output coordinates, pixel values or measurements. The table carries the numbers.
- Describe places in words a person uses ("the primary button in the card footer").
