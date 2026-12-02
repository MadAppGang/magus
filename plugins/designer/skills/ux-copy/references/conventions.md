# Conventions the sources disagree on

The positions below are each source's own. The default column is this skill's choice
between them, made by the five rules: the shorter and quieter option wins. The project's
existing copy overrides every default. Source names are listed in `sources.md`.

| Topic | Positions | Default |
|---|---|---|
| Capitalisation | Apple: title case for button and alert titles (Apple HIG Alerts). GOV.UK, Microsoft and Atlassian: sentence case (GOV.UK Button; Microsoft Capitalization; Atlassian Error messages) | Sentence case. Title case for buttons and alert titles on iOS and macOS |
| "We" | Apple: avoid it, "Unable to load content" (Apple HIG Writing). Atlassian: use "you", not "we" (Atlassian Error messages). Microsoft: use "we" (Microsoft Writing style) | No "we" |
| "Sorry" and "please" | GOV.UK: avoid both (GOV.UK Error message). Atlassian: only when the problem is severe and cannot be undone (Atlassian Error messages). NN/g: apologise for a total failure (NN/g Error messages) | Neither, except an apology when the whole product is down |
| Contractions | Microsoft: use them (Microsoft Writing style). GOV.UK: use them, except negative ones such as "can't" and "don't" (GOV.UK Clear language) | Use them. On a GOV.UK-style service, write "cannot" and "do not" |
| "OK" | Apple: only as the button of an alert that purely informs (Apple HIG Alerts) | A verb. "OK" only where the alert asks for nothing |
| Confirmation dialogs | Apple: no alert for a common action the user can undo, even a destructive one (Apple HIG Alerts) | Confirm only what cannot be undone. Otherwise offer undo |

Pick one style for each element type and keep it across the product (Apple HIG Writing).
When a project follows a named design system, that system's content guidance replaces
these defaults; read it in the project or on the system's site before writing.
