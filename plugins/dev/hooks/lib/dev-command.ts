/** A `/dev:dev` that the user typed, told apart from text that only mentions it. */

const TYPED_RE = /^\s*\/dev:dev(?=\s|$)/;
const RESUME_RE = /^\s*\/dev:dev\s+--resume(?=\s|$)/;

/**
 * Only when the prompt itself starts with /dev:dev; leading spaces allowed. A message
 * from another session, a task notification and ordinary text all reach the same hook,
 * and any of them may hold the command somewhere inside.
 *
 * `resume` needs the flag right after the command: "add a --resume flag to the uploader"
 * is a feature request.
 */
export function typedDevCommand(prompt: string): { resume: boolean } | null {
  if (!TYPED_RE.test(prompt)) return null;
  return { resume: RESUME_RE.test(prompt) };
}
