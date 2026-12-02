# The state list

One JSON file the agent writes per project, outside the repo (the run directory). Every
script reads it: `capture-reference.ts`, the live-capture spec, and `pair.ts`. A full
example is `assets/states.example.json`. Validate it before any capture:

```bash
bun "$POW/scripts/capture-reference.ts" --check "$RUN/states.json"
```

## Shape

```json
{
  "viewport": { "width": 1280, "height": 800 },
  "states": [
    {
      "slug": "04-settings-billing",
      "title": "Settings: Billing tab",
      "note": "The plan names come from the test data, not the design.",
      "reference": { "story": "screens-settings--default", "steps": [ … ] },
      "result":    { "path": "/settings", "steps": [ … ] }
    }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `viewport` | no | Both captures use it. Default and recommended: 1280x800. |
| `slug` | yes | `a-z`, `0-9`, `-`; unique. Start with a two-digit number so files sort in screen order. Every file for the state is named after it. |
| `title` | yes | What the reviewer reads: the screen in plain words, then the state ("Members: invite dialog"). No story ids, routes or test names. |
| `note` | no | An agreed difference, written for the reviewer. Leave it out when there is none, so "only screens with a note" stays short. |
| `reference.story` | yes | The Storybook story id (`iframe.html?id=…`). |
| `reference.query` | no | Appended to the story URL, e.g. `globals=theme:dark` or `args=open:true`. |
| `reference.colorScheme` / `result.colorScheme` | no | `light` or `dark`; emulates the browser preference. |
| `reference.steps` / `result.steps` | no | How to reach the state from where the page opens. |
| `result.path` | yes | The app path to open after sign-in, starting with `/`. |
| `result.prepare` | no | The name of a preparation in the spec's `PREPARE` map, for state the app cannot reach by clicking: an empty list, an error from the mock backend. |

## Steps

Each step is an object with exactly one key. A pause of 700 ms follows every step except
`wait`.

| Step | Does |
|---|---|
| `{ "click": T }` | clicks the target |
| `{ "hover": T }` | hovers it (tooltips, hover cards) |
| `{ "fill": T + "value" }` | types into a field: `{ "fill": { "role": "textbox", "name": "Search", "value": "acme" } }` |
| `{ "waitFor": T }` | waits until the target is visible |
| `{ "press": "Escape" }` | presses a key |
| `{ "wait": 500 }` | waits that many milliseconds |

A target `T` names one of `role`, `text` or `selector`; the first match wins.

| Key | Meaning |
|---|---|
| `role` + `name` | an accessible role and name: `{ "role": "button", "name": "Save" }`. Prefer this. |
| `text` | visible text: `{ "text": "Update available" }` |
| `selector` | a CSS selector, when nothing accessible identifies the element |
| `within` | a CSS selector that scopes the search: `"main"`, `"nav"`, `"[role=dialog]"` |
| `exact` | `true` to match the name or text exactly |

`name` and `text` written as `"/pattern/flags"` are regular expressions: `"/Invite/"`,
`"/^Operations/i"`.

## Writing the two sides of one state

The two sides reach the same state by different roads. A story usually opens on its
default screen and needs clicks (open the sidebar group, pick the item, pick the tab); the
app can usually open the route directly and needs only the in-page interaction (open the
dialog). Write each side the shortest way it gets there.

When the app's navigation hides an item inside a collapsed group, click the group first,
as its own step. When one state cannot be reached on one side at all, keep it in the list:
the capture records why, and the page shows that side as missing with the reason.
