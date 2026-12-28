import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { collect, script, spawnEval, type Sandbox } from "./process-testdata";

export async function waitForMarker(path: string, ms = 4_000): Promise<void> {
  const deadline = performance.now() + ms;
  while (!existsSync(path)) {
    if (performance.now() >= deadline) throw new Error("Missing process marker: " + path);
    await Bun.sleep(10);
  }
}

export function spawnWriter(s: Sandbox, source: string) {
  const p = spawnEval(s, source);
  const result = collect(p, "", 14_000);
  void result.catch(() => {});
  return { result, stop: async () => { if (p.exitCode === null) p.kill(); await result.catch(() => {}); } };
}

export function storePrelude(s: Sandbox) {
  return `
    import * as store from ${JSON.stringify(script("scripts/lib/record-store.ts"))};
    import { existsSync, writeFileSync } from "node:fs";
    const ctx = ${JSON.stringify(s.ctx)};
    const mark = path => writeFileSync(path, "");
    const wait = path => {
      const deadline = performance.now() + 9_000;
      while (!existsSync(path)) {
        if (performance.now() >= deadline) throw new Error("Missing release marker: " + path);
        Bun.sleepSync(10);
      }
    };
  `;
}

export async function whileLockHeld<T>(s: Sandbox, lock: string, run: () => Promise<T>, minimumMs = 0): Promise<T> {
  const held = join(s.root, "holder-ready"), release = join(s.root, "holder-release");
  const holder = spawnWriter(s, storePrelude(s) + `
    store.withLock(ctx, ${JSON.stringify(lock)}, 0, () => {
      mark(${JSON.stringify(held)});
      wait(${JSON.stringify(release)});
    });
  `);
  try {
    await waitForMarker(held);
    const minimum = Bun.sleep(minimumMs);
    const value = await run();
    await minimum;
    writeFileSync(release, "");
    const result = await holder.result;
    if (result.code !== 0) throw new Error(result.stderr);
    return value;
  } finally {
    await holder.stop();
  }
}
