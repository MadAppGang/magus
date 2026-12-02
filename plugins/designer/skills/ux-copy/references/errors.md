# Errors: where, when and how they appear

Rules E1 to E7, on the wording, are in `SKILL.md`. These cover the decisions around the
wording. Source names are listed in `sources.md`.

| ID | Rule | Source |
|---|---|---|
| E8 | Put the message next to the field that caused it. On a form, also summarise the errors at the top | NN/g Error messages; GOV.UK Error message |
| E9 | Use the same wording next to the field and in the summary | GOV.UK Error message |
| E10 | Keep what the user typed | NN/g Error messages; GOV.UK Error message |
| E11 | Do not show an error while the user is still typing | NN/g Error messages |
| E12 | Match the component to the severity: a quiet inline message for a minor problem, a modal only when the user must resolve it before continuing | NN/g Error messages; Apple HIG Alerts |
| E13 | A problem the user cannot fix, such as eligibility or capacity, gets its own page, not a field error | GOV.UK Error message |

## Checking a set of error messages

Read each message aloud; a message that sounds wrong spoken is wrong on screen (GOV.UK
Error message; Apple HIG Writing). Where the product records how often each error is
shown, the most frequent ones are the ones to fix first, and often the fix is in the form,
not the message (GOV.UK Error message).
