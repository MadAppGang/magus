/**
 * How an approved plan becomes the files of a /dev:dev run.
 *
 * Step 3.9 of skills/feature-phases/phase3-planning.md holds the same text. Both are needed:
 * a hook reaches the model at the moment the plan is approved, the file reaches a resumed run.
 */
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "../..");

export const PLAN_HANDOFF = `1. No session directory yet: run Phase 0 Steps 0.2-0.4 first, with the depth and automation
   already chosen, and record a \`reviewers:\` line of the footer as \`<model_selection>\` in
   dev.md does. Step 0.3 takes request.md from the plan's "## Request". Then write
   architecture.md, by the rules of item 2, and only after it run Step 0.7 with its question.
   The directory is there but \`show\` (item 6) prints "next": "phase0": first write
   architecture.md, by the rules of item 2, because the approved plan is nowhere else on disk.
   Then finish Phase 0. When one of its commands fails, keep the file, report the error and
   stop.
2. From the plan write architecture.md (its "## Architecture"), and codebase-context.md
   (its "## Codebase context") when that file does not exist. When the plan has a
   "## Requirements", it is what the user approved: it replaces requirements.md.
   When reviews/plan-review/consolidated.md, reviews/plan-review/previous.md or
   implementation-log.md exists, architecture.md and an existing requirements.md are newer than
   the plan: leave them. One exception: plan-approval.json is there with another state than
   approved, and architecture.md does not hold this plan, not even with the changes of a review. Then this
   plan is the newer one. When you do replace an architecture.md, first take the lines of its
   "## Decisions changed", and end the new file with that section: those lines, then the
   plan's own that are not among them.
3. No context.json: write the detector's JSON if you still have it, otherwise run Step 0.5.
   Without the Agent tool, write it yourself from the package manifests and the plan.
4. Compare the security entries with the final architecture.md. Write down every security decision
   that has no entry yet, and change the entry of one that the plan changed, as "Writing an entry"
   in \${CLAUDE_PLUGIN_ROOT}/skills/core/team-gate/security-sitting.md says.
5. At Standard depth Phase 3 ends here: when plan-approval.json exists in the session directory,
   set its state to approved now, as step d of <resume_protocol> in dev.md shows. At Full depth
   Step 3.13 does it, after the review of this plan.
6. Run: bun "\${CLAUDE_PLUGIN_ROOT}/scripts/run-state.ts" show "\${SESSION_PATH}"
   and continue at its "next": Phase 4 at Standard depth, the plan review (Step 3.10) at
   Full. Where next is phase1, write its files from the answers you already have, ask only
   for the rest, and end with its Steps 1f and 1.7. Where it is phase2, write research.md from
   what plan mode found, or skip the phase with the reason.`;

/** The handoff with the plugin's path filled in, and the run's path when there is a run. */
export function planHandoff(runPath: string | null): string {
  const text = PLAN_HANDOFF.replaceAll("${CLAUDE_PLUGIN_ROOT}", () => PLUGIN_ROOT);
  return runPath === null ? text : text.replaceAll("${SESSION_PATH}", () => runPath);
}
