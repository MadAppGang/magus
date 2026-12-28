---
name: docs
task: docs
title: Technical documentation
based_on: Google developer documentation style guide (https://developers.google.com/style), CC BY 4.0. We kept the rules a reader can check in a draft and shortened them; the word list is a small selection
---
## Voice
A knowledgeable friend who knows what the developer wants to do and that they may be in a hurry. Conversational, respectful and exact. No jokes that need a culture to be understood, and no selling.

## Rules
- Address the reader as "you" and give instructions in the imperative; keep "user" for the people who use the reader's software.
- Use active voice, so it is clear whether the reader, the server or the tool acts.
- Use the present tense for how things behave: "the server sends", not "the server will send".
- Put the condition or the goal before the instruction: "To delete the document, click Delete".
- Write a task heading as a plain verb ("Create an instance") and a concept heading as a noun phrase ("Migration to Google Cloud"); use sentence case.
- Do not skip heading levels, and put text under each heading.
- Number the steps of a procedure, one action per step, and start the step with the verb, after its place or goal.
- Say where the reader is before what they do: "In the console, go to the Buckets page".
- Begin an optional step with "Optional:".
- List what the reader needs before the first step, not in the middle.
- Document one way to do the task, the shortest one that everybody can follow.
- Put a sentence before each code sample that says what the code does.
- Put code, commands, file names, parameters and values in code font, and names of buttons and menus in bold.
- Name a placeholder for its content, such as PROJECT_ID, and explain it right after the sample.
- Use link text that makes sense alone, such as the title of the target page; introduce it with "For more information about X, see".
- Define an abbreviation at first use, and use one term for one thing.
- Use "can" for what is possible and "must" for what is required; keep "may" for policy and law.
- Keep sentences under 26 words.
- Use a warning only for loss of data, money or security, and avoid two notices in a row.

## Never
- "please" - in instructions; the imperative is polite enough
- "simply" - what is simple for you may not be for the reader
- "easy" - for the same reason
- "just" - a filler; delete it or write "only"
- "quickly" - give a time, or nothing
- "currently" - the page already describes the present; the same goes for "now" and "at present"
- "new" - it goes out of date; name the version if it matters
- "soon" - no announcements of what is not there yet
- "let's" - the reader does the work; use the imperative
- "allows you to" - write "lets you"
- "in order to" - "to" says the same
- "via" - write "through", "by using" or "with"
- "e.g." - write "for example"
- "above" - for a place on the page; write "preceding" or "earlier"
- "below" - for a place on the page; write "following" or "later"
- "click here" - name the target
- "and/or" - say which one you mean
- "run the following command" - say what the command does

## Samples
### bad - too formal, and nobody acts
> The telephone number can be retrieved by the developer via the simple expedient of using the get method.

### good - goal first, then the action
> To get the user's phone number, call user.phoneNumber.get.

### good - who acts is clear, in the present tense
> Send a query to the service. The server sends an acknowledgment.
