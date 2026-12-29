import { expect, test } from "bun:test";
import type { Deps } from "../phase-completion-validator.ts";
import { deriveRunState } from "./dev-session-state.ts";

const session = "ai-docs/sessions/dev-feature-sample-20261201-120000-ab12";
const long = (text: string) => (text + "\n").repeat(60);
const approval = (state: string) => JSON.stringify({ schema: 1, state, at: 42 });

for (const depth of ["standard", "full"]) {
  test(`[REQ-1506] ${depth} keeps Phase 3 open for unfinished planning or pending approval`, () => {
    for (const [body, error] of [
      [approval("planning"), "plan not finished"],
      [approval("pending"), "plan approval pending"],
      ["{damaged", "plan not finished"],
      [approval("approved"), null],
      [undefined, null],
    ] as const) {
      const files = new Map(Object.entries({
        "session-meta.json": JSON.stringify({ sessionId: session.split("/").at(-1), feature: "sample", depth, status: "in_progress" }),
        "context.json": long("context"),
        "architecture.md": long("architecture and risk"),
        ...(depth === "full" ? {
          "requirements.md": long("requirements and acceptance criteria"),
          "validation-criteria.md": long("validation criteria and evidence"),
          "iteration-config.json": long("iteration configuration"),
          "reviews/plan-review/claude-internal.md": long("review analysis and recommendations"),
          "reviews/plan-review/consolidated.md": long("review analysis") + "\nVERDICT: PASS\n",
        } : {}),
        ...(body === undefined ? {} : { "plan-approval.json": body }),
      }).map(([name, text]) => [`${session}/${name}`, text]));
      const deps: Deps = {
        sizeOf: (path) => files.has(path) ? Buffer.byteLength(files.get(path)!) : null,
        read: (path) => files.get(path) ?? null,
        sessions: () => [session],
        dirtyPaths: () => [],
      };
      const result = deriveRunState(session, deps);
      if (depth === "full") {
        expect(result.phases.find((phase) => phase.phase === "phase1")?.state).toBe("complete");
      }
      const planning = result.phases.find((phase) => phase.phase === "phase3");
      expect(planning?.state, body ?? "no approval file").toBe(error ? "partial" : "complete");
      if (error) expect(planning?.errors).toContain(error);
      for (const other of ["plan not finished", "plan approval pending"]) {
        if (other !== error) expect(planning?.errors).not.toContain(other);
      }
      expect(result.nextPhase).toBe(error ? "phase3" : "phase4");
    }
  });
}
