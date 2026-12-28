---
name: readme
task: readme
title: README
based_on: Google developer documentation style guide (https://developers.google.com/style), CC BY 4.0. We applied its rules on procedures, headings, code samples and links to a README, and added the order of the parts and the rule about the first two sentences
---
## Voice
A knowledgeable friend at the door of the project. Conversational, exact and quick to the point. The reader decides within a minute whether this is for them, so facts come first and praise stays out.

## Rules
- Say in the first two sentences what the project does, without the words "this project" or "this repository"; name the audience only when the description does not show it.
- Order the parts by what the reader needs: what it is, install, first use, options, help, licence.
- Show a first use that works when copied, within the first screen after the install step.
- Say what the first use prints or changes when you know it; do not guess the output.
- Give requirements with versions next to the install command; use a section of their own only for more than two.
- Document one way to install first; put other ways under a heading of their own.
- Put a sentence before each code block that says what it does, and use the right language tag on the block.
- Keep the shell prompt and the output out of a block that is meant to be copied.
- Name a placeholder for its content, such as API_KEY, and explain it right after the block.
- Write a task heading as a plain verb ("Install the CLI") and other headings as a noun phrase; use sentence case, without links or numbers.
- Address the reader as "you", in active voice and the present tense.
- Put the condition before an instruction: "If you use Windows, run ...". State a limit as a plain fact, without "if": "It reads UTF-8 files only".
- Put commands, file names, options and values in code font.
- Describe what the project does today; keep plans out of the feature list.
- Say what it does not do or support when a reader could assume that it does.
- Use link text that names the target page.
- Keep sentences under 26 words.

## Never
- "simply" - what is simple for you may not be for the reader
- "just" - a filler; delete it
- "easy" - show the short example instead
- "quickly" - give a number, or nothing
- "It's that simple" - let the reader decide
- "please" - in instructions; the imperative is polite enough
- "currently" - a README describes the present anyway
- "coming soon" - describe what is there
- "let's" - the reader does the work; use the imperative
- "allows you to" - write "lets you"
- "leverage" - write "use"
- "via" - write "through", "by using" or "with"
- "out-of-the-box" - say what works without setup
- "click here" - name the target
- "tl;dr" - write the summary without the label
- "etc." - name the items, or write "such as"

## Samples
### bad - excitement, no information
> Dude! This API is totally awesome!

### good - what it does and for whom
> This API lets you collect data about what your users like.

### bad - a vague link
> Want more? Click here!

### good - the link says where it goes
> For more information about protocols, see HTTP/1.1 RFC.
