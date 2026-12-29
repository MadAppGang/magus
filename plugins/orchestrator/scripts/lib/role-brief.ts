// The rules a session gets at its start: the marked part of its role's skill,
// with the paths of the texts it reads when it needs more. Pure: the caller
// reads the skill file.

const OPEN = "<!-- role-rules -->";
const CLOSE = "<!-- /role-rules -->";
/** The longest brief that is still given to a session. */
export const ROLE_BRIEF_MAX = 6_000;

/**
 * The text between `<!-- role-rules -->` and `<!-- /role-rules -->` in a role's
 * SKILL.md (`skill`), plus the paths to read. Throws without both markers, with
 * nothing between them, or when the brief is over 6000 characters.
 */
export function roleBrief(role: "manager" | "child", skill: string, paths: { skill: string; levels: string; ticketText: string | null }): string {
  const from = skill.indexOf(OPEN);
  const to = from === -1 ? -1 : skill.indexOf(CLOSE, from + OPEN.length);
  if (to === -1) throw new Error(`the ${role} skill has no ${OPEN} … ${CLOSE} part`);
  const rules = skill.slice(from + OPEN.length, to).trim();
  if (rules === "") throw new Error(`the ${role} skill has nothing between ${OPEN} and ${CLOSE}`);
  const brief = [
    rules,
    "",
    `The whole ${role} skill: ${paths.skill}`,
    `How triage, managers and children work together: ${paths.levels}`,
    ...(paths.ticketText === null ? [] : [`The ticket's text in the tracker when this session was started: ${paths.ticketText}`]),
  ].join("\n");
  if (brief.length > ROLE_BRIEF_MAX) throw new Error(`the ${role} brief is ${brief.length} characters, over ${ROLE_BRIEF_MAX}`);
  return brief;
}
