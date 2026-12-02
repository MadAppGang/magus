/**
 * checkout.ts — where a write or an index build lands when the setup CLI runs in a linked
 * git worktree.
 *
 * A linked worktree reads its main checkout's settings and starts from its index, so setup
 * done for the worktree alone is lost to every later worktree, which then asks again. By
 * default (`--checkout main`) `configure`, `dismiss` and `index` therefore act on the main
 * checkout too: settings go to the main checkout's untracked `settings.local.json`, and the
 * index is built there before this worktree gets its own. `--checkout worktree` keeps the
 * write or build in this worktree only.
 *
 * Outside a linked worktree (a main checkout, a directory git does not know, a worktree
 * whose main checkout cannot be proved) the answer is `{ linked: false }` and nothing
 * changes.
 */

import { resolveWorktree, type ReadPort, type WorktreeLayout } from "../../mcp/core/worktree";
import type { SetupContext } from "./io";

export type CheckoutChoice = "main" | "worktree";
export const CHECKOUT_CHOICES: readonly CheckoutChoice[] = ["main", "worktree"];

export type LinkedLayout = Extract<WorktreeLayout, { kind: "linked" }>;

export type Checkout =
  | { linked: false }
  | {
      linked: true;
      /** Default "main". */
      checkout: CheckoutChoice;
      /** true when --checkout was given on the command line. */
      explicit: boolean;
      layout: LinkedLayout;
      /** This project directory inside the main checkout. */
      mainProjectDir: string;
    };

export function resolveCheckout(io: ReadPort, ctx: SetupContext, flag: CheckoutChoice | undefined): Checkout {
  const layout = resolveWorktree(ctx.projectDir, io);
  if (layout.kind !== "linked") return { linked: false };
  return {
    linked: true,
    checkout: flag ?? "main",
    explicit: flag !== undefined,
    layout,
    mainProjectDir: layout.mainProjectDir,
  };
}

/** True when this run writes or builds in the main checkout. */
export function atMainCheckout(c: Checkout): c is Extract<Checkout, { linked: true }> & { checkout: "main" } {
  return c.linked && c.checkout === "main";
}
