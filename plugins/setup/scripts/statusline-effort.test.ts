/**
 * The effort level beside the model name.
 *
 * Claude Code passes the session's effort as `effort.level` and leaves the object out
 * when the model has none. The segment shows that value and nothing else: no value, or
 * one that is not a plain lowercase word, renders the model name alone.
 *
 * Each known level shows as a short code. Low levels stay quiet. From `high` up the code
 * is a filled badge, and at `max` the model name turns red with it.
 */

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = process.env.STATUSLINE_SCRIPT ?? join(import.meta.dir, "statusline.sh");

// One render forks a few dozen processes, which a loaded machine stretches to seconds.
setDefaultTimeout(30_000);

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

let home = "";

beforeAll(() => {
	home = mkdtempSync(join(tmpdir(), "statusline-effort-"));
	mkdirSync(join(home, ".claude"));
});

afterAll(() => {
	rmSync(home, { recursive: true, force: true });
});

function render(
	extra: Record<string, unknown>,
	opts: { config?: unknown; env?: Record<string, string>; model?: unknown } = {},
) {
	return stripAnsi(renderRaw(extra, opts));
}

function renderRaw(
	extra: Record<string, unknown>,
	opts: { config?: unknown; env?: Record<string, string>; model?: unknown } = {},
) {
	writeFileSync(
		join(home, ".claude", "statusline-config.json"),
		JSON.stringify(opts.config ?? {}),
	);
	const proc = Bun.spawnSync(["bash", SCRIPT], {
		stdin: Buffer.from(
			JSON.stringify({
				model: opts.model ?? { id: "claude-opus-5-6", display_name: "Opus 5.6" },
				cwd: home,
				cost: { total_cost_usd: 0.42, total_duration_ms: 120000 },
				context_window: { used_percentage: 25, context_window_size: 200000 },
				// Both windows with resets: with either missing the script asks the network.
				rate_limits: {
					five_hour: { used_percentage: 12, resets_at: 4102444800 },
					seven_day: { used_percentage: 8, resets_at: 4102444800 },
				},
				...extra,
			}),
		),
		env: {
			PATH: process.env.PATH ?? "/usr/bin:/bin",
			HOME: home,
			LANG: "en_US.UTF-8",
			LC_CTYPE: "en_US.UTF-8",
			COLUMNS: "234",
			STATUSLINE_APPEARANCE: "dark",
			...(opts.env ?? {}),
		},
	});
	expect(proc.exitCode).toBe(0);
	expect(proc.stderr.toString()).toBe("");
	return proc.stdout.toString();
}

/** The first section: everything before the first separator. */
const modelSection = (out: string) => out.split(" | ")[0]?.trimEnd();

describe("effort level in the status line", () => {
	const CODE: Record<string, string> = { low: "l", medium: "m", high: "h", xhigh: "xh", max: "mx" };

	for (const level of ["low", "medium"]) {
		test(`shows ${level} as a code joined to the model name`, () => {
			expect(modelSection(render({ effort: { level } }))).toBe(`* Opus·${CODE[level]}`);
		});
	}

	for (const level of ["high", "xhigh", "max"]) {
		test(`shows ${level} as a badge, padded on both sides`, () => {
			expect(render({ effort: { level } })).toStartWith(`* Opus  ${CODE[level]}  | `);
		});
	}

	// The colours in force where a piece of text starts, as one SGR list.
	const sgrAt = (raw: string, text: string) => {
		const at = raw.indexOf(text);
		expect(at).toBeGreaterThanOrEqual(0);
		const before = raw.slice(0, at);
		const codes = [...before.slice(before.lastIndexOf("\x1b[0m") + 1).matchAll(/\x1b\[([0-9;]*)m/g)];
		return codes.map((c) => c[1]).filter((c) => c !== "0");
	};
	const CYAN = { dark: "38;5;80", light: "38;5;30" };
	const GRAY = { dark: "38;5;244", light: "38;5;245" };
	const RED = { dark: "38;5;203", light: "38;5;160" };

	for (const appearance of ["dark", "light"] as const) {
		const env = { STATUSLINE_APPEARANCE: appearance };
		const raw = (level: string) => renderRaw({ effort: { level } }, { env });

		test(`${appearance}: low, medium and an unknown level are plain gray`, () => {
			for (const [level, shown] of [["low", "l"], ["medium", "m"], ["turbo", "turbo"]] as const) {
				expect(sgrAt(raw(level), `·${shown}`)).toEqual([GRAY[appearance]]);
			}
		});

		test(`${appearance}: high is an orange badge, the name keeps its colour`, () => {
			const out = raw("high");
			expect(sgrAt(out, " h ").sort()).toEqual(["1", "38;5;235", "48;5;208"]);
			expect(sgrAt(out, "* Opus")).toContain(CYAN[appearance]);
		});

		test(`${appearance}: xhigh is a red badge, the name keeps its colour`, () => {
			const out = raw("xhigh");
			expect(sgrAt(out, " xh ").sort()).toEqual(["1", "38;5;231", "48;5;160"]);
			expect(sgrAt(out, "* Opus")).toContain(CYAN[appearance]);
		});

		test(`${appearance}: max is a red badge beside a red model name`, () => {
			const out = raw("max");
			expect(sgrAt(out, " mx ").sort()).toEqual(["1", "38;5;231", "48;5;160"]);
			expect(sgrAt(out, "* Opus")).toContain(RED[appearance]);
			expect(sgrAt(out, "* Opus")).not.toContain(CYAN[appearance]);
		});
	}

	test("the model name is not red at max when the effort is turned off", () => {
		const config = { sections: { effort: false } };
		const out = renderRaw({ effort: { level: "max" } }, { config });
		expect(sgrAt(out, "* Opus")).toContain(CYAN.dark);
	});

	test("at max a provider's model name is red and its prefix is not", () => {
		const out = renderRaw(
			{ effort: { level: "max" } },
			{ model: { id: "x-ai/grok-9", display_name: "grok-9" } },
		);
		expect(sgrAt(out, "grok-9")).toContain(RED.dark);
		expect(sgrAt(out, "xai")).not.toContain(RED.dark);
	});

	test("shows a level this script has never heard of as the full word", () => {
		expect(modelSection(render({ effort: { level: "turbo" } }))).toBe("* Opus·turbo");
	});

	test("stands between the model name and the session name", () => {
		const out = render({ effort: { level: "high" }, session_name: "my-session" });
		expect(modelSection(out)).toBe("* Opus  h  my-session");
	});

	test("follows a model that renders with a provider prefix", () => {
		const out = render(
			{ effort: { level: "high" } },
			{ model: { id: "x-ai/grok-9", display_name: "grok-9" } },
		);
		expect(modelSection(out)).toBe("xai@grok-9  h");
	});

	const unknown: [string, Record<string, unknown>][] = [
		["no effort object", {}],
		["a null effort", { effort: null }],
		["an empty effort object", { effort: {} }],
		["a null level", { effort: { level: null } }],
		["an empty level", { effort: { level: "" } }],
		["a numeric level", { effort: { level: 3 } }],
		["an effort that is a bare string", { effort: "high" }],
		["a level with a shell command in it", { effort: { level: "$(echo high)" } }],
		["a level with an escape in it", { effort: { level: "high\\n" } }],
		["a level that ends in a newline", { effort: { level: "high\n" } }],
	];
	for (const [name, extra] of unknown) {
		test(`shows the model name alone for ${name}`, () => {
			const out = render(extra);
			expect(modelSection(out)).toBe("* Opus");
			// The rest of the line still renders.
			expect(out).toContain("$0.42");
		});
	}

	test("takes no value from the environment when stdin has none", () => {
		const env = { CLAUDE_EFFORT: "high", EFFORT: "high", EFFORT_LEVEL: "high" };
		expect(modelSection(render({}, { env }))).toBe("* Opus");
	});

	test("takes no value from the environment when stdin is not JSON", () => {
		// Only the effort is checked: the rest of a line with no input is not this test's.
		const proc = Bun.spawnSync(["bash", SCRIPT], {
			stdin: Buffer.from("{"),
			env: {
				PATH: process.env.PATH ?? "/usr/bin:/bin",
				HOME: home,
				LANG: "en_US.UTF-8",
				COLUMNS: "234",
				STATUSLINE_APPEARANCE: "dark",
				// Under claudish the script asks the network nothing.
				CLAUDISH_ACTIVE_MODEL_NAME: "x",
				EFFORT_LEVEL: "high",
			},
		});
		const out = stripAnsi(proc.stdout.toString());
		expect(out).not.toContain("high");
		expect(out).not.toMatch(/^\S* ?\S*  h  /);
	});

	test("a config value is never run as shell code", () => {
		const marker = join(home, "ran");
		const code = `true; touch '${marker}'`;
		const config = { sections: { effort: code, branch: code }, theme: code };
		render({ effort: { level: "high" } }, { config });
		expect(existsSync(marker)).toBe(false);
	});

	test("sections.effort: false turns it off and leaves the model name", () => {
		const config = { sections: { effort: false } };
		expect(modelSection(render({ effort: { level: "high" } }, { config }))).toBe("* Opus");
	});

	test("sections.model: false turns off the model name and the effort with it", () => {
		const config = { sections: { model: false } };
		const out = render({ effort: { level: "high" } }, { config });
		expect(out).not.toContain("high");
		expect(out).not.toContain(" h ");
	});
});
