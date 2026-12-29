// What the first prompt of a manager or a child must say: the workflow it
// starts, and for a child who answers its questions. No IO.

import { INLINE_PROMPT_LIMIT } from "./child-pane-core.ts";

export type Workflow = "dev:dev" | "dev:fix" | "dev:debug";

/** Separates a prompt's command and arguments from its brief. */
const BRIEF_SEPARATOR = " — ";

/** The workflow a prompt starts with, or null. Only its very first characters count. */
export function workflowOf(prompt: string): Workflow | null {
  return (/^\/(dev:dev|dev:fix|dev:debug)(?!\S)/.exec(prompt)?.[1] as Workflow | undefined) ?? null;
}

/** The workflow a ticket's colour stands for: red is a bug, green and blue are a feature and an improvement. */
export function workflowForColour(colour: string): Workflow | null {
  if (colour === "red") return "dev:fix";
  return colour === "green" || colour === "blue" ? "dev:dev" : null;
}

/** Whether `prompt` may be a session's first one: it starts with a workflow, or the caller said that none is meant. */
export function checkPrompt(prompt: string, managementOnly: boolean): { ok: true; workflow: Workflow | null } | { ok: false; error: string } {
  const workflow = workflowOf(prompt);
  if (workflow !== null || managementOnly) return { ok: true, workflow };
  return { ok: false, error: "the prompt must start with /dev:dev, /dev:fix or /dev:debug; pass --management-only for a session that runs no workflow" };
}

/** The sentence that tells a child who answers its questions. */
export function childSentence(manager: string): string {
  return `You are a child session of ${manager}: send every question to it with SendMessage, and open no question dialog and no plan dialog.`;
}

/**
 * What the first prompt to a child gets, once each: `childSentence(manager)`
 * for every prompt, and for `/dev:dev` the depth and the automation it does not
 * name itself; only a value /dev:dev knows counts as named. They go before the first " — ", or at the end when there is
 * none, so they stay in the typed line when the rest moves to a brief file.
 */
export function withDefaults(prompt: string, manager: string): string {
  const added: string[] = [];
  const sentence = childSentence(manager);
  if (!prompt.includes(sentence)) added.push(sentence);
  if (workflowOf(prompt) === "dev:dev") {
    if (!/\bdepth:\s*(quick|standard|full)\b/i.test(prompt)) added.push("Depth: standard.");
    if (!/\bautomation:\s*(interactive|guided|autonomous)\b/i.test(prompt)) added.push("Automation: autonomous.");
  }
  if (added.length === 0) return prompt;
  const cut = prompt.indexOf(BRIEF_SEPARATOR);
  const [head, rest] = cut === -1 ? [prompt.trimEnd(), ""] : [prompt.slice(0, cut), prompt.slice(cut)];
  return `${head} ${added.join(" ")}${rest}`;
}

/**
 * A later prompt too long to type: the one line that is typed, and the text for
 * the brief file at `path` it names. Null when the prompt is short enough, or
 * starts with "/" and so needs its command on the typed line (`inlinePrompt`).
 */
export function laterBrief(prompt: string, path: string): { typed: string; file: string } | null {
  if (prompt.length <= INLINE_PROMPT_LIMIT || prompt.startsWith("/")) return null;
  return { typed: `Read ${path} now, in full, and do what it says before anything else.`, file: prompt };
}
