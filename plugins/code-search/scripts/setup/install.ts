/**
 * install.ts — `install <engine>`, `upgrade <engine>`, `index <engine>`.
 *
 * Every command is an argv array from `mcp/adapters/catalog.ts`, run with no shell. No
 * `curl | sh` exists anywhere: when the package manager itself is missing, the answer is
 * `prerequisite_missing` with the page that explains how to install it, and the user
 * decides.
 *
 * Upgrades go through the INSTALLING package manager (npm for codegraph, not
 * `codegraph upgrade`), and only when the binary on PATH lives in that manager's own bin
 * directory — asked of the manager (`npm prefix -g`, `bun pm bin -g`, `uv tool dir --bin`),
 * never assumed. A binary anywhere else was installed some other way, and upgrading
 * through this manager would leave that one on PATH: `installed_elsewhere`.
 */

import { dirname, join } from "node:path";

import {
  PREREQUISITES,
  catalogEntry,
  shellQuote,
  withProjectDir,
  type CatalogEntry,
  type PackageManager,
  type ProjectStep,
} from "../../mcp/adapters/catalog";
import { rootBuildLockPath, type InheritOutcome, type SkipReason } from "../../mcp/core/worktree";
import {
  extrasRecorded,
  parseVersionLine,
  plainKind,
  setupCliCommand,
  whichOnPath,
  type RunResult,
} from "../../mcp/setup/check";
import { INHERIT_BUDGET_MS } from "../../mcp/worktree/inherit";
import { atMainCheckout, type Checkout } from "./checkout";
import { excludeFromMain, withExcluded } from "./exclude";
import type { SetupContext, SetupIo } from "./io";
import { failed, processFailure, processSucceeded, type Failure, type Outcome } from "./report";

/**
 * Deadline for an install, upgrade or index run. Under the ten minutes the guided skill
 * gives its Bash call, so this CLI reports the R8 failure itself instead of being killed
 * mid-sentence by the caller.
 */
export const LONG_RUN_TIMEOUT_MS = 540_000;
const QUERY_TIMEOUT_MS = 30_000;
const VERSION_TIMEOUT_MS = 15_000;

export interface RunFlags {
  dryRun: boolean;
}

export interface IndexFlags extends RunFlags {
  /** Resolved once by the CLI; absent means not a linked worktree. */
  checkout?: Checkout;
}

// ---------------------------------------------------------------------------
// install
// ---------------------------------------------------------------------------

export async function installEngine(io: SetupIo, ctx: SetupContext, id: string, flags: RunFlags): Promise<Outcome> {
  const command = `install ${id}`;
  const entry = mustEntry(id);
  const planned = shellQuote(entry.install);

  const prerequisite = checkPrerequisite(io, command, entry, planned);
  if (prerequisite !== undefined) return prerequisite;

  const missing = missingBinaries(io, entry);
  // A binary on PATH is not proof: graphify's server script exists without its [mcp]
  // extra, and only uv's receipt says whether the extra is there.
  const first = entry.binaries[0];
  const firstPath = first === undefined ? undefined : whichOnPath(first, io.env["PATH"], io);
  if (firstPath !== undefined && extrasRecorded(entry, firstPath, ctx.home, io) === false) {
    missing.push(`${entry.package.name}[${(entry.package.extras ?? []).join(",")}]`);
  }
  if (missing.length === 0) {
    return {
      command,
      ok: true,
      exitCode: 0,
      summary: `${id} is already installed (${entry.binaries.map((b) => whichOnPath(b, io.env["PATH"], io)).join(", ")}); nothing to do.`,
      actions: [],
      data: { installed: true, changed: false },
      details: [`To move to the latest release: ${setupCliCommand(ctx.pluginRoot, ["upgrade", id])}`],
    };
  }

  if (flags.dryRun) {
    return {
      command,
      ok: true,
      exitCode: 0,
      summary: `${command}: would run ${planned} (missing: ${missing.join(", ")}).`,
      dryRun: true,
      actions: [planned],
      data: { installed: false, missing },
    };
  }

  // cwd = HOME: a project's own .npmrc or bunfig.toml must not redirect a global install.
  const result = await io.run(entry.install, { cwd: ctx.home, timeoutMs: LONG_RUN_TIMEOUT_MS });
  if (!processSucceeded(result)) {
    return failed(
      command,
      {
        code: "install_failed",
        message: `${planned} did not succeed.`,
        remedy: `Run it yourself to see the whole output: ${planned}`,
        process: processFailure(entry.install, result),
      },
      { actions: [planned] },
    );
  }

  const installedPath = first === undefined ? undefined : whichOnPath(first, io.env["PATH"], io);
  if (installedPath !== undefined && extrasRecorded(entry, installedPath, ctx.home, io) === false) {
    return failed(
      command,
      {
        code: "extras_missing",
        message: `${planned} succeeded, but uv's receipt still does not record the [${(entry.package.extras ?? []).join(",")}] extra.`,
        remedy: `uv tool uninstall ${entry.package.name}, then ${planned}`,
      },
      { actions: [planned] },
    );
  }
  const stillMissing = missingBinaries(io, entry);
  if (stillMissing.length > 0) {
    const binDir = await packageManagerBinDir(io, entry.packageManager);
    return failed(
      command,
      {
        code: "not_on_path",
        message:
          `${planned} succeeded, but ${stillMissing.join(", ")} ${stillMissing.length === 1 ? "is" : "are"} not on PATH` +
          (binDir.dir === undefined ? "." : `; ${entry.packageManager} puts binaries in ${binDir.dir}.`),
        remedy:
          binDir.dir === undefined
            ? `Find where ${entry.packageManager} installed ${stillMissing.join(", ")} and add that directory to PATH.`
            : `Add ${binDir.dir} to PATH, then restart Claude Code.`,
      },
      { actions: [planned] },
    );
  }

  return {
    command,
    ok: true,
    exitCode: 0,
    summary: `Installed ${id}: ${entry.binaries.map((b) => whichOnPath(b, io.env["PATH"], io)).join(", ")}.`,
    actions: [planned],
    data: { installed: true, changed: true },
    details: [`Next: ${setupCliCommand(ctx.pluginRoot, ["configure", id])}`],
  };
}

// ---------------------------------------------------------------------------
// upgrade
// ---------------------------------------------------------------------------

export async function upgradeEngine(io: SetupIo, ctx: SetupContext, id: string, flags: RunFlags): Promise<Outcome> {
  const command = `upgrade ${id}`;
  const entry = mustEntry(id);
  const planned = shellQuote(entry.upgrade);

  const prerequisite = checkPrerequisite(io, command, entry, planned);
  if (prerequisite !== undefined) return prerequisite;

  const binary = entry.binaries[0];
  const found = binary === undefined ? undefined : whichOnPath(binary, io.env["PATH"], io);
  if (binary === undefined || found === undefined) {
    return failed(command, {
      code: "not_installed",
      message: `${binary ?? id} is not on PATH, so there is nothing to upgrade.`,
      remedy: setupCliCommand(ctx.pluginRoot, ["install", id]),
    });
  }

  const binDir = await packageManagerBinDir(io, entry.packageManager);
  if (binDir.dir === undefined) {
    return failed(command, {
      code: "bin_dir_unknown",
      message: `Could not ask ${entry.packageManager} for its bin directory, so ${found} cannot be proved to be its install.`,
      remedy: `Upgrade it yourself: ${planned}`,
      ...(binDir.failure === undefined ? {} : { process: binDir.failure }),
    });
  }
  if (!sameDir(dirname(found), binDir.dir, io)) {
    return failed(command, {
      code: "installed_elsewhere",
      message:
        `${binary} on PATH is ${found}, outside ${entry.packageManager}'s bin directory ${binDir.dir}; ` +
        `upgrading through ${entry.packageManager} would leave that one in place.`,
      remedy: `Upgrade ${binary} the way it was installed, or remove ${found} and run ${setupCliCommand(ctx.pluginRoot, ["install", id])}`,
      path: found,
    });
  }

  const before = await engineVersion(io, ctx, entry);
  if (flags.dryRun) {
    return {
      command,
      ok: true,
      exitCode: 0,
      summary: `${command}: would run ${planned} (installed: ${before ?? "version unknown"}, at ${found}).`,
      dryRun: true,
      actions: [planned],
      data: { path: found, binDir: binDir.dir, ...(before === undefined ? {} : { before }) },
    };
  }

  const result = await io.run(entry.upgrade, { cwd: ctx.home, timeoutMs: LONG_RUN_TIMEOUT_MS });
  if (!processSucceeded(result)) {
    return failed(
      command,
      {
        code: "upgrade_failed",
        message: `${planned} did not succeed.`,
        remedy: `Run it yourself to see the whole output: ${planned}`,
        process: processFailure(entry.upgrade, result),
      },
      { actions: [planned] },
    );
  }

  const after = await engineVersion(io, ctx, entry);
  return {
    command,
    ok: true,
    exitCode: 0,
    summary: `Upgraded ${id}: ${before ?? "?"} -> ${after ?? "?"}.`,
    actions: [planned],
    restartRequired: true,
    data: {
      path: found,
      ...(before === undefined ? {} : { before }),
      ...(after === undefined ? {} : { after }),
    },
  };
}

// ---------------------------------------------------------------------------
// index
// ---------------------------------------------------------------------------

export async function indexEngine(io: SetupIo, ctx: SetupContext, id: string, flags: IndexFlags): Promise<Outcome> {
  const command = `index ${id}`;
  const entry = mustEntry(id);
  const step = entry.projectStep;
  if (step === undefined) {
    return {
      command,
      ok: true,
      exitCode: 0,
      summary: `${id} has no per-project step; nothing to do.`,
      actions: [],
      data: { step: false },
    };
  }

  const checkout = flags.checkout ?? { linked: false };
  // A `rebuild` descriptor, in a linked worktree building there only: the start hook's build,
  // run now in the foreground and recorded like the hook's, so it replaces a failed build's
  // record or a dead background build's.
  const worktreeBuild =
    checkout.linked && !atMainCheckout(checkout) && entry.index?.worktrees === "rebuild" ? entry.index : undefined;
  const argv =
    worktreeBuild !== undefined
      ? withProjectDir(worktreeBuild.build, ctx.projectDir)
      : withProjectDir([...step.argv, ...(step.unattended ?? [])], ctx.projectDir);
  const planned = shellQuote(argv);
  const marker = join(ctx.projectDir, step.marker);
  const gitignore = gitignoreEntry(entry, step.marker);

  const binary = argv[0];
  if (binary === undefined || whichOnPath(binary, io.env["PATH"], io) === undefined) {
    return failed(command, {
      code: "engine_missing",
      message: `${binary ?? id} is not on PATH, so ${id} cannot index this project.`,
      remedy: setupCliCommand(ctx.pluginRoot, ["install", id]),
    });
  }

  // An engine that indexes each checkout itself on its first search (engine-managed) is
  // indexed in this worktree only, whichever checkout the flag names: an index in the main
  // checkout would not serve this worktree, and the engine edits the checkout it runs in.
  const engineManaged = checkout.linked && entry.index?.worktrees === "engine-managed";
  if (atMainCheckout(checkout) && !engineManaged) {
    return indexAtMainCheckout(io, ctx, id, entry, step, checkout, flags.dryRun);
  }
  // In a linked worktree with --checkout worktree, or an engine-managed index: today's build,
  // in this worktree only.
  const where = checkout.linked
    ? { checkout: checkout.checkout, ...(engineManaged ? { worktreeIndex: "engine" } : {}) }
    : {};

  if (flags.dryRun) {
    return {
      command,
      ok: true,
      exitCode: 0,
      summary: `${command}: would run ${planned} in ${ctx.projectDir}.`,
      dryRun: true,
      actions: [`cd ${shellQuote([ctx.projectDir])} && ${planned}`],
      details: [`Cost: ${step.cost}`],
      data: { ...where, marker, ...gitignoreField(gitignore), cost: step.cost },
    };
  }

  if (worktreeBuild !== undefined && checkout.linked) {
    const outcome = await io
      .rebuildIndex({
        layout: checkout.layout,
        projectDir: ctx.projectDir,
        home: ctx.home,
        env: io.env,
        engineId: id,
        descriptor: worktreeBuild,
        budgetMs: LONG_RUN_TIMEOUT_MS,
        retryFailed: true,
      })
      .catch((error: unknown): InheritOutcome => ({ kind: "blocked", stage: "state", reason: messageOf(error), advice: true }));
    const succeeded = outcome.kind === "built" || (outcome.kind === "skipped" && io.kind(marker) === "file");
    if (!succeeded) {
      const markerMissing = outcome.kind === "blocked" && outcome.markerMissing === true;
      const reason = outcome.kind === "blocked" ? `${outcome.stage}: ${outcome.reason}` : outcome.kind === "skipped" ? outcome.reason : outcome.kind;
      return failed(
        command,
        markerMissing
          ? {
              code: "index_marker_missing",
              message: `${planned} exited 0 in this worktree (${ctx.projectDir}), but ${step.marker} was not created; nothing was left half-built here.`,
              remedy: `Run it yourself in this worktree and read its output: ${planned}`,
              path: marker,
            }
          : {
              code: "index_failed",
              message: `Building this worktree's ${id} index did not finish (${reason}); nothing was left half-built here.`,
              remedy: `Run it yourself in this worktree to see the whole output: ${planned}`,
            },
        { actions: [planned], data: { ...where } },
      );
    }
    return {
      command,
      ok: true,
      exitCode: 0,
      summary:
        outcome.kind === "built"
          ? `Indexed this worktree with ${id}: ${step.marker} exists.`
          : `This worktree already has its ${id} index: ${step.marker} exists.`,
      actions: outcome.kind === "built" ? [planned] : [],
      data: { ...where, marker, ...gitignoreField(gitignore) },
      ...(gitignore === undefined
        ? {}
        : { details: [`Consider adding ${gitignore} to .gitignore: it is generated and machine-specific.`] }),
    };
  }

  const result = await io.run(argv, { cwd: ctx.projectDir, timeoutMs: LONG_RUN_TIMEOUT_MS });
  if (!processSucceeded(result)) {
    return failed(
      command,
      {
        code: "index_failed",
        message: `${planned} did not succeed in ${ctx.projectDir}.`,
        remedy: `Run it yourself in the project to see the whole output: ${planned}`,
        process: processFailure(argv, result),
      },
      { actions: [planned] },
    );
  }
  if (io.kind(marker) === "missing") {
    return failed(
      command,
      {
        code: "index_marker_missing",
        message: `${planned} exited 0, but ${step.marker} was not created.`,
        remedy: `Run it yourself in the project and read its output: ${planned}`,
        path: marker,
        process: processFailure(argv, result),
      },
      { actions: [planned] },
    );
  }

  return {
    command,
    ok: true,
    exitCode: 0,
    summary: engineManaged
      ? `Indexed this worktree with ${id}; ${id} indexes each later worktree itself on its first search.`
      : `Indexed this project with ${id}: ${step.marker} exists.`,
    actions: [planned],
    data: { ...where, marker, ...gitignoreField(gitignore) },
    ...(gitignore === undefined
      ? {}
      : { details: [`Consider adding ${gitignore} to .gitignore: it is generated and machine-specific.`] }),
  };
}

// ---------------------------------------------------------------------------
// index, from a linked worktree: the main checkout first, then this worktree
// ---------------------------------------------------------------------------

/**
 * The stale bound of the root-build lock: above `LONG_RUN_TIMEOUT_MS`, so a live builder is
 * never reclaimed.
 */
const ROOT_BUILD_LOCK_STALE_MS = 600_000;

type WorktreeIndex = "copy" | "build" | "own";

/**
 * `index` in a linked worktree, writing to the main checkout (the default):
 *
 *   1. the main checkout's index, built there when it has none, whatever this worktree has
 *      (under the root-build lock, re-checked under it and after a failed build);
 *   2. this worktree's: a copy of the main checkout's (`copy` descriptors), or its own
 *      build (`rebuild`, or no descriptor). An engine-managed index never comes here: it is
 *      built in this worktree only (see `indexEngine`).
 *
 * ONE deadline for the whole run, `LONG_RUN_TIMEOUT_MS` from its start: the lock wait, the
 * root build, the copy and the worktree build each get what remains, and the root step
 * leaves `INHERIT_BUDGET_MS` for the worktree step whenever there is one.
 */
async function indexAtMainCheckout(
  io: SetupIo,
  ctx: SetupContext,
  id: string,
  entry: CatalogEntry,
  step: ProjectStep,
  checkout: Extract<Checkout, { linked: true }>,
  dryRun: boolean,
): Promise<Outcome> {
  const command = `index ${id}`;
  const deadline = io.now() + LONG_RUN_TIMEOUT_MS;
  const remaining = (): number => deadline - io.now();
  const { layout, mainProjectDir } = checkout;
  const rel = join(layout.relative, step.marker);
  const descriptor = entry.index;
  const cli = (args: readonly string[]): string => setupCliCommand(ctx.pluginRoot, args);
  const worktreeOnly = cli(["index", id, "--checkout", "worktree"]);

  const rootArgv = withProjectDir([...step.argv, ...(step.unattended ?? [])], mainProjectDir);
  const rootPlanned = shellQuote(rootArgv);
  const rootMarker = join(mainProjectDir, step.marker);
  const rootPresent = (): boolean => plainKind(io, layout.mainRoot, rel) === "file";
  const ownPresent = (): boolean => plainKind(io, layout.root, rel) === "file";
  // A `rebuild` descriptor's build is what the start hook runs in a worktree; run and show the same.
  const wtArgv =
    descriptor?.worktrees === "rebuild"
      ? withProjectDir(descriptor.build, ctx.projectDir)
      : withProjectDir([...step.argv, ...(step.unattended ?? [])], ctx.projectDir);
  const gitignore = gitignoreEntry(entry, step.marker);
  const marker = join(ctx.projectDir, step.marker);
  const cd = (dir: string, cmd: string): string => `cd ${shellQuote([dir])} && ${cmd}`;

  const present = rootPresent();
  const planned: WorktreeIndex = ownPresent() ? "own" : descriptor?.worktrees === "copy" ? "copy" : "build";
  const worktreeCommand =
    planned === "copy" && descriptor?.worktrees === "copy"
      ? shellQuote(descriptor.copy.update)
      : planned === "build"
        ? shellQuote(wtArgv)
        : undefined;
  const base = {
    checkout: "main",
    marker,
    cost: step.cost,
    ...gitignoreField(gitignore),
  };

  if (dryRun) {
    const actions = [
      ...(present ? [] : [cd(mainProjectDir, rootPlanned)]),
      ...(worktreeCommand === undefined ? [] : [cd(ctx.projectDir, worktreeCommand)]),
    ];
    const details = [`Cost: ${step.cost}`];
    if (planned === "copy") details.push("copies the main checkout's index into this worktree first");
    return {
      command,
      ok: true,
      exitCode: 0,
      summary: `${command}: ${present ? "the main checkout is already indexed" : `would index the main checkout (${mainProjectDir})`}, then ${describeWorktreeStep(planned)}.`,
      dryRun: true,
      actions,
      details,
      data: { ...base, root: { projectDir: mainProjectDir, marker: rootMarker, present }, worktreeIndex: planned },
    };
  }

  // ---- 1. the main checkout ------------------------------------------------------------
  const actions: string[] = [];
  const reserve = planned === "copy" || planned === "build" ? INHERIT_BUDGET_MS : 0;
  const rootLeft = (): number => remaining() - reserve;
  const root = { projectDir: mainProjectDir, marker: rootMarker, present, built: false };
  const rootFailed = (failure: Failure): Outcome =>
    failed(command, failure, { actions, data: { ...base, root, worktreeIndex: "none" } });

  if (!present) {
    const lockPath = rootBuildLockPath(io.env, ctx.home, layout.mainRoot);
    const wait = rootLeft();
    let lock: Awaited<ReturnType<SetupIo["acquireLock"]>> = { ok: false };
    if (wait > 0) lock = await io.acquireLock(lockPath, { staleMs: ROOT_BUILD_LOCK_STALE_MS, waitMs: wait });
    if (!lock.ok) {
      return rootFailed({
        code: "index_failed",
        message: `Another setup is building the main checkout's index (${mainProjectDir}), and it did not finish in time; nothing was built here.`,
        remedy: `Run it again: ${cli(["index", id])}`,
      });
    }
    try {
      // Another run may have built it while this one waited.
      if (!rootPresent()) {
        const timeoutMs = rootLeft();
        if (timeoutMs <= 0) {
          return rootFailed({
            code: "index_failed",
            message: `No time was left to index the main checkout (${mainProjectDir}) after waiting for another setup; nothing was built.`,
            remedy: `Run it again: ${cli(["index", id])}`,
          });
        }
        actions.push(cd(mainProjectDir, rootPlanned));
        const result = await io.run(rootArgv, { cwd: mainProjectDir, timeoutMs });
        // A session in the main checkout may have built it meanwhile (its own engine lock then
        // fails this run): a complete index there is success.
        const builtElsewhere = async (): Promise<boolean> =>
          rootPresent() &&
          (descriptor?.worktrees !== "copy" || (await io.inspectIndex(mainProjectDir, descriptor)).complete);
        if (!processSucceeded(result) && !(await builtElsewhere())) {
          return rootFailed({
            code: "index_failed",
            message: `${rootPlanned} did not succeed in the main checkout (${mainProjectDir}); nothing was copied into this worktree.`,
            remedy: `Run it yourself in ${mainProjectDir} to see the whole output: ${rootPlanned}, or index only this worktree: ${worktreeOnly}`,
            process: processFailure(rootArgv, result),
          });
        }
        if (!rootPresent()) {
          return rootFailed({
            code: "index_marker_missing",
            message: `${rootPlanned} exited 0 in the main checkout (${mainProjectDir}), but ${step.marker} was not created there.`,
            remedy: `Run it yourself in ${mainProjectDir} and read its output: ${rootPlanned}, or index only this worktree: ${worktreeOnly}`,
            path: rootMarker,
            process: processFailure(rootArgv, result),
          });
        }
        root.built = processSucceeded(result);
      }
    } finally {
      await lock.release().catch(() => undefined);
    }
  }

  // The main checkout now holds the index: keep its directory out of git status there.
  const excluded = await excludeFromMain(io, layout.mainRoot, [join(layout.relative, step.marker.split("/")[0] ?? step.marker)]);

  // ---- 2. this worktree ----------------------------------------------------------------
  // Every outcome from here on reports the exclude step, which already happened.
  const failedAfterExclude = (...args: Parameters<typeof failed>): Outcome => withExcluded(failed(...args), excluded);
  const done = (worktreeIndex: string, summary: string, extra: Record<string, unknown> = {}): Outcome =>
    withExcluded(
      {
        command,
        ok: true,
        exitCode: 0,
        summary,
        actions,
        data: { ...base, root, worktreeIndex, ...extra },
        ...(gitignore === undefined
          ? {}
          : { details: [`Consider adding ${gitignore} to this worktree's .gitignore: it is generated and machine-specific.`] }),
      },
      excluded,
    );
  const rootLine = root.built
    ? `Indexed the main checkout (${mainProjectDir}) with ${id}`
    : `The main checkout (${mainProjectDir}) already has a ${id} index`;
  const own = (): Outcome => done("own", `${rootLine}; this worktree already has its own index, kept.`);
  const copyFailed = (message: string, remedy: string, path?: string): Outcome =>
    failedAfterExclude(
      command,
      { code: "index_copy_failed", message, remedy, ...(path === undefined ? {} : { path }) },
      { actions, data: { ...base, root, worktreeIndex: "none" } },
    );

  if (planned === "own" || ownPresent()) return own();

  const budgetMs = Math.min(INHERIT_BUDGET_MS, remaining());
  if (budgetMs <= 0) {
    return copyFailed(
      `The main checkout has its ${id} index, but no time was left to give this worktree its own.`,
      `Run it again: ${cli(["index", id])}`,
    );
  }
  const run = { layout, projectDir: ctx.projectDir, home: ctx.home, env: io.env, engineId: id, budgetMs, retryFailed: true };

  if (descriptor?.worktrees === "copy") {
    if (worktreeCommand !== undefined) actions.push(cd(ctx.projectDir, worktreeCommand));
    const outcome = await io.inheritIndex({ ...run, descriptor }).catch(
      (error: unknown): InheritOutcome => ({ kind: "blocked", stage: "state", reason: messageOf(error), advice: true }),
    );
    switch (outcome.kind) {
      case "inherited":
        return done(
          "copied",
          `${rootLine}; copied it into this worktree and brought it up to date with this branch.`,
          { refresh: outcome.refresh, ...(outcome.changed === undefined ? {} : { changed: outcome.changed }) },
        );
      case "built":
        return done("built", `${rootLine}; built this worktree's own.`);
      case "blocked":
        return copyFailed(
          `The main checkout has its ${id} index, but copying it into this worktree stopped at ${outcome.stage}: ${outcome.reason}. Nothing was left half-copied here.`,
          `Run it again (${cli(["index", id])}), or index only this worktree: ${worktreeOnly}`,
        );
      case "skipped":
        return copySkipped(outcome.reason);
    }
  }

  // A `rebuild` descriptor: the start hook's build, run now. No descriptor: today's build.
  if (descriptor?.worktrees === "rebuild") {
    if (worktreeCommand !== undefined) actions.push(cd(ctx.projectDir, worktreeCommand));
    const outcome = await io.rebuildIndex({ ...run, descriptor }).catch(
      (error: unknown): InheritOutcome => ({ kind: "blocked", stage: "state", reason: messageOf(error), advice: true }),
    );
    if (outcome.kind === "built" || outcome.kind === "inherited") return done("built", `${rootLine}; built this worktree's own.`);
    if (outcome.kind === "skipped" && (outcome.reason === "worktree_has_index" || ownPresent())) return own();
    const reason = outcome.kind === "blocked" ? `${outcome.stage}: ${outcome.reason}` : outcome.reason;
    if (outcome.kind === "blocked" && outcome.markerMissing === true) {
      return failedAfterExclude(
        command,
        {
          code: "index_marker_missing",
          message: `The main checkout has its ${id} index, but ${shellQuote(wtArgv)} exited 0 in this worktree (${ctx.projectDir}) and did not create ${step.marker} there; nothing was left half-built here.`,
          remedy: `Run it yourself in this worktree and read its output: ${shellQuote(wtArgv)}`,
          path: marker,
        },
        { actions, data: { ...base, root, worktreeIndex: "none" } },
      );
    }
    return failedAfterExclude(
      command,
      {
        code: "index_failed",
        message: `The main checkout has its ${id} index, but building this worktree's own did not finish (${reason}); nothing was left half-built here.`,
        remedy: `Run it again (${cli(["index", id])}), or run it yourself in this worktree: ${shellQuote(wtArgv)}`,
      },
      { actions, data: { ...base, root, worktreeIndex: "none" } },
    );
  }

  if (worktreeCommand !== undefined) actions.push(cd(ctx.projectDir, worktreeCommand));
  const result = await io.run(wtArgv, { cwd: ctx.projectDir, timeoutMs: budgetMs });
  if (!processSucceeded(result) || !ownPresent()) {
    return failedAfterExclude(
      command,
      {
        code: processSucceeded(result) ? "index_marker_missing" : "index_failed",
        message: `The main checkout has its ${id} index, but ${shellQuote(wtArgv)} did not leave ${step.marker} in this worktree (${ctx.projectDir}).`,
        remedy: `Run it yourself in this worktree to see the whole output: ${shellQuote(wtArgv)}`,
        path: marker,
        process: processFailure(wtArgv, result),
      },
      { actions, data: { ...base, root, worktreeIndex: "none" } },
    );
  }
  return done("built", `${rootLine}; built this worktree's own.`);

  /** Every skip the copy can return for the CLI's inputs (`setup: "active"`, `retryFailed`, a linked layout). */
  function copySkipped(reason: SkipReason): Outcome {
    switch (reason) {
      case "worktree_has_index":
        return own();
      case "path_unsafe":
        if (ownPresent()) return own();
        return copyFailed(
          `This worktree's index path (${marker}) is a link or a directory, or a file the VCS tracks sits under it; nothing was copied or deleted.`,
          `Move ${marker} (or what is under its directory) out of the way, then run it again: ${cli(["index", id])}`,
          marker,
        );
      case "command_missing":
        return copyFailed(
          `The main checkout has its ${id} index, but ${id}'s update command is not on PATH, so this worktree cannot catch a copy up.`,
          cli(["install", id]),
        );
      case "main_has_no_index":
        return copyFailed(
          `The main checkout's ${id} index disappeared after it was built, so nothing was copied into this worktree.`,
          `Run it again: ${cli(["index", id])}`,
        );
      default:
        // claudish_child, not_linked_worktree, main_tree_unknown, no_engine, setup_dismissed,
        // no_copy_descriptor, previous_attempt_failed: the CLI's inputs rule these out.
        throw new TypeError(`index: the copy skipped for a reason its inputs rule out: ${reason}`);
    }
  }
}

function describeWorktreeStep(planned: WorktreeIndex): string {
  switch (planned) {
    case "copy":
      return "copy it into this worktree and bring it up to date with this branch";
    case "build":
      return "build this worktree's own";
    case "own":
      return "keep this worktree's own index";
  }
}

/**
 * The directory to suggest for `.gitignore`, or undefined when the engine writes an ignore
 * file of its own into the index directory (a copy recipe that includes `<dir>/.gitignore`).
 * That file hides the index's contents but not necessarily the directory: codegraph's ends
 * in `!.gitignore`, so the file itself still shows as untracked. Only a suggestion is
 * suppressed here; in the main checkout `excludeFromMain` asks git what it really ignores.
 */
function gitignoreEntry(entry: CatalogEntry, marker: string): string | undefined {
  const top = marker.split("/")[0] ?? marker;
  const index = entry.index;
  if (index?.worktrees === "copy" && index.copy.include.includes(`${top}/.gitignore`)) return undefined;
  return `${top}/`;
}

function gitignoreField(gitignore: string | undefined): { gitignore?: string } {
  return gitignore === undefined ? {} : { gitignore };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

function mustEntry(id: string): CatalogEntry {
  const entry = catalogEntry(id);
  // The argument parser rejects unknown ids with exit 2 before a handler runs.
  if (entry === undefined) throw new TypeError(`${id} is not a catalog id`);
  return entry;
}

function checkPrerequisite(io: SetupIo, command: string, entry: CatalogEntry, planned: string): Outcome | undefined {
  const prerequisite = PREREQUISITES[entry.packageManager];
  if (whichOnPath(prerequisite.binary, io.env["PATH"], io) !== undefined) return undefined;
  return failed(
    command,
    {
      code: "prerequisite_missing",
      message: `${prerequisite.binary} is not on PATH, and ${command.split(" ")[1] ?? "this engine"} installs through it.`,
      remedy: `Install ${prerequisite.binary} yourself (${prerequisite.docsUrl}), then run this again.`,
    },
    { planned: [planned] },
  );
}

function missingBinaries(io: SetupIo, entry: CatalogEntry): string[] {
  return entry.binaries.filter((binary) => whichOnPath(binary, io.env["PATH"], io) === undefined);
}

/** The first line of the version probe, parsed. undefined when it cannot be read. */
async function engineVersion(io: SetupIo, ctx: SetupContext, entry: CatalogEntry): Promise<string | undefined> {
  const result = await io.run(entry.versionProbe.argv, { cwd: ctx.home, timeoutMs: VERSION_TIMEOUT_MS });
  if (result.spawnError !== undefined) return undefined;
  return parseVersionLine(result.stdout, entry.versionProbe.pattern);
}

/** Where the package manager puts global binaries, as the manager itself reports it. */
export async function packageManagerBinDir(
  io: SetupIo,
  manager: PackageManager,
): Promise<{ dir?: string; failure?: ReturnType<typeof processFailure> }> {
  const argv: readonly string[] =
    manager === "npm" ? ["npm", "prefix", "-g"] : manager === "bun" ? ["bun", "pm", "bin", "-g"] : ["uv", "tool", "dir", "--bin"];
  const result: RunResult = await io.run(argv, { timeoutMs: QUERY_TIMEOUT_MS });
  if (!processSucceeded(result)) return { failure: processFailure(argv, result) };
  const line = result.stdout.trim().split("\n").pop()?.trim() ?? "";
  if (line === "") return { failure: processFailure(argv, result) };
  // `npm prefix -g` names the prefix; its binaries live in <prefix>/bin on POSIX.
  return { dir: manager === "npm" ? join(line, "bin") : line };
}

function sameDir(a: string, b: string, io: SetupIo): boolean {
  if (a === b) return true;
  const ra = io.realpath(a);
  return ra !== undefined && ra === io.realpath(b);
}
