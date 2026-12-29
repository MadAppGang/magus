import { expect } from "claude-code/testing";
import { test } from "./kit";
import { PLUGIN_VERSION, versionNote } from "../hooks/status/domain";
import { machine, seedFamily, start } from "./fake-machine";
import { SURFACES, mountBand, type Mounted } from "./ui";
import { ROOT } from "./testdata";

const READ_INTERVAL_MS = 30_000;
const TICK_MS = 2000;
const reloadText = (version: string) => `plugin ${version} installed: run /reload-plugins`;

test("[REQ-1143] the version notice names only a newer install", () => {
  expect(versionNote("1.0.0", "2.0.0")).toContain(reloadText("2.0.0"));
  expect(versionNote("2.0.0", "1.0.0")).toBeNull();
  expect(versionNote("2.0.0", "2.0.0")).toBeNull();
  expect(versionNote("2.0.0", null)).toBeNull();
  // [REQ-1123] Both prefix and suffix must make an otherwise newer value invalid.
  for (const value of ["v3.0.0", "3.0.0-dev", "3.0.0 build", "3.0.0.1", "3.0", "3.0.0\n"]) {
    expect(versionNote("2.0.0", value)).toBeNull();
  }
});

async function headerOf(band: Mounted): Promise<string> {
  const nodes = await band.findAll({ type: "Text" });
  const first = nodes.findIndex(n => n.text.startsWith("orchestrator ·"));
  expect(first).toBeGreaterThanOrEqual(0);
  const nextRow = nodes.findIndex((n, i) => i > first && n.text.includes("triage"));
  expect(nextRow).toBeGreaterThan(first);
  return nodes.slice(first, nextRow).map(n => n.text.trim()).join(" ");
}

for (const surface of SURFACES) {
  test(`[REQ-1143] ${surface} header names the installed mismatch and rereads the version file at most every 30 seconds`, async ($, on) => {
    const h = machine(on); seedFamily(h);
    const path = h.stateDir + "/plugin-root.json";
    const readTimes = () => h.fsCalls.filter(c => c.op === "read" && c.path === path).map(c => c.at);
    const installed = `${Number(PLUGIN_VERSION.split(".")[0]) + 1}.0.0`;
    const writeVersion = (version: string) => h.files.set(path, JSON.stringify({
      schema: 1, root: ROOT + "/config/plugins/cache/market/orchestrator/" + version, version,
    }));
    const pollWindow = async () => {
      for (let elapsed = 0; elapsed < READ_INTERVAL_MS + TICK_MS; elapsed += TICK_MS) {
        await h.clock.advance(TICK_MS);
      }
    };

    await start($, h, surface);
    const band = await mountBand($, surface);
    expect(await headerOf(band)).not.toContain("/reload-plugins");

    writeVersion(installed);
    await pollWindow();
    expect(await headerOf(band)).toContain("· " + reloadText(installed));
    const staleRead = readTimes().at(-1);
    expect(staleRead).toBeDefined();

    writeVersion(PLUGIN_VERSION);
    await h.clock.advance(TICK_MS);
    expect(readTimes().at(-1)).toBe(staleRead);
    expect(await headerOf(band)).toContain(reloadText(installed));

    await pollWindow();
    expect(await headerOf(band)).not.toContain("/reload-plugins");
    const times = readTimes();
    expect(times.at(-1)!).toBeGreaterThan(staleRead!);
    for (let i = 1; i < times.length; i++) {
      expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(READ_INTERVAL_MS);
    }
  });
}
