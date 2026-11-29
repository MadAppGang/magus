#!/usr/bin/env bun
/**
 * layout.ts — the computed-layout linter over `capture.json` documents.
 *
 * Every number it judges was read from the rendering engine by `capture.ts` (boxes and
 * `PROPERTIES`) or derived from those boxes by `lib/layout.ts` (gaps, insets, alignment,
 * overflow). Limits come from `lib/measure-contract.ts` and `lib/rules.ts`.
 *
 * Usage:
 *   bun scripts/layout.ts lint <capture.json>… --expect <designer-expect.json>
 *       [--links design-links.json | --project DIR] [--story <title|id>]
 *     G1: each declared expectation against the captures it targets.
 *   bun scripts/layout.ts consistency <capture.json>… [--links FILE | --project DIR]
 *     G2 across the captures (one component, one look), G3 within each (equal sibling gaps).
 *   bun scripts/layout.ts relations <capture.json> [--story <title|id>]
 *     The derived relations, with G4 (unintended overflow) and V6 (sibling gaps off the
 *     spacing scale).
 *   bun scripts/layout.ts --help
 *
 * `--links` (or the links manifest `--project`'s `.claude/designer.json` names) lets a
 * Storybook capture's component roots resolve to their ds ids by `data-slot`; without it only
 * `data-ds-id` identifies a component. `--story` names the story of a capture whose source is
 * not a Storybook URL.
 *
 * Output: one JSON document on stdout.
 * Exit codes: 0 measured, no finding; 1 bad arguments; 2 could not measure (an input unreadable
 * or invalid, a selector a capture cannot answer, a scale that needs the theme); 3 measured, with
 * findings.
 */

import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  consistencyFindings,
  deriveRelations,
  lintExpectations,
  overflowFindings,
  siblingSpacingFindings,
  spacingFindings,
  storyIdFromName,
  storyIdOf,
  type LayoutFinding,
  type NamedCapture,
} from "./lib/layout.ts";
import { SchemaError, readDocument, type LinksManifest } from "./lib/schema.ts";

const HELP = `layout.ts — computed-layout linter over capture.json documents

Usage:
  bun scripts/layout.ts lint <capture.json>… --expect FILE [--links FILE | --project DIR] [--story NAME]
  bun scripts/layout.ts consistency <capture.json>… [--links FILE | --project DIR]
  bun scripts/layout.ts relations <capture.json> [--story NAME]

Commands:
  lint          G1: every entry of a designer-expect.json file against the captures it targets
  consistency   G2 across the captures (same ds id and variant, same values); G3 within each
  relations     derived gaps, insets, alignments and overflows, with G4 and V6 findings

Options:
  --expect FILE    the expectations (designer.expect/1)
  --links FILE     the links manifest (designer.links/1): resolves component roots to ds ids
  --project DIR    read the links manifest named by DIR/.claude/designer.json
  --story NAME     the story a capture renders, when its source is not a Storybook URL

Exit codes: 0 no finding; 1 bad arguments; 2 could not measure; 3 findings.
`;

/** An input could not be read or used; nothing was measured. */
class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

function emit(code: number, payload: Record<string, unknown>): number {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  return code;
}

async function loadCaptures(paths: readonly string[], story: string | undefined): Promise<NamedCapture[]> {
  const out: NamedCapture[] = [];
  for (const p of paths) {
    const path = resolve(p);
    try {
      const doc = await readDocument(path, "capture");
      out.push({ path, doc, story: storyIdOf(doc) ?? (story === undefined ? null : storyIdFromName(story)) });
    } catch (e) {
      if (e instanceof SchemaError) throw new InputError(e.message);
      throw e;
    }
  }
  return out;
}

async function loadLinks(linksPath: string | undefined, project: string | undefined): Promise<LinksManifest | null> {
  try {
    if (linksPath !== undefined) return await readDocument(resolve(linksPath), "links");
    if (project === undefined) return null;
    const dir = resolve(project);
    const config = await readDocument(join(dir, ".claude", "designer.json"), "config");
    return await readDocument(resolve(dir, config.links), "links");
  } catch (e) {
    if (e instanceof SchemaError) throw new InputError(e.message);
    throw e;
  }
}

function summary(findings: readonly LayoutFinding[]): Record<string, number> {
  const byRule: Record<string, number> = {};
  for (const f of findings) byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
  return byRule;
}

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        help: { type: "boolean", short: "h" },
        expect: { type: "string" },
        links: { type: "string" },
        project: { type: "string" },
        story: { type: "string" },
      },
    });
  } catch (e) {
    process.stderr.write(`layout.ts: ${(e as Error).message}\n\n${HELP}`);
    return 1;
  }
  const { values, positionals } = parsed;
  if (values.help === true) {
    process.stdout.write(HELP);
    return 0;
  }
  const [command, ...files] = positionals;
  if (values.links !== undefined && values.project !== undefined) {
    process.stderr.write("layout.ts: give --links or --project, not both\n");
    return 1;
  }

  try {
    switch (command) {
      case "lint": {
        if (files.length === 0 || values.expect === undefined) {
          process.stderr.write(`layout.ts: lint needs at least one capture.json and --expect FILE\n\n${HELP}`);
          return 1;
        }
        const captures = await loadCaptures(files, values.story);
        const links = await loadLinks(values.links, values.project);
        let expect;
        try {
          expect = await readDocument(resolve(values.expect), "expect");
        } catch (e) {
          if (e instanceof SchemaError) throw new InputError(e.message);
          throw e;
        }
        const result = lintExpectations(captures, expect, links);
        const errors = result.entries.filter((e) => e.status === "error");
        const code = errors.length > 0 ? 2 : result.findings.length > 0 ? 3 : 0;
        return emit(code, {
          status: errors.length > 0 ? "error" : "ok",
          command: "lint",
          expect: resolve(values.expect),
          captures: captures.map((c) => ({ capture: c.path, story: c.story })),
          entries: result.entries.map((e) => ({ index: e.index, status: e.status, measured: e.measured, reason: e.reason, target: e.entry.target, measure: e.entry.measure, expect: e.entry.expect })),
          counts: summary(result.findings),
          findings: result.findings,
        });
      }
      case "consistency": {
        if (files.length === 0) {
          process.stderr.write(`layout.ts: consistency needs at least one capture.json\n\n${HELP}`);
          return 1;
        }
        const captures = await loadCaptures(files, values.story);
        const links = await loadLinks(values.links, values.project);
        const findings = [...consistencyFindings(captures, links), ...captures.flatMap((c) => siblingSpacingFindings(c))];
        return emit(findings.length > 0 ? 3 : 0, {
          status: "ok",
          command: "consistency",
          captures: captures.map((c) => ({ capture: c.path, story: c.story })),
          counts: summary(findings),
          findings,
        });
      }
      case "relations": {
        if (files.length !== 1) {
          process.stderr.write(`layout.ts: relations takes exactly one capture.json\n\n${HELP}`);
          return 1;
        }
        const [c] = await loadCaptures(files, values.story);
        const capture = c as NamedCapture;
        const relations = deriveRelations(capture.doc.elements);
        const findings = [...overflowFindings(capture, relations), ...spacingFindings(capture, relations)];
        return emit(findings.length > 0 ? 3 : 0, {
          status: "ok",
          command: "relations",
          capture: capture.path,
          story: capture.story,
          counts: summary(findings),
          findings,
          relations,
        });
      }
      default:
        process.stderr.write(`layout.ts: choose lint, consistency or relations\n\n${HELP}`);
        return 1;
    }
  } catch (e) {
    if (e instanceof InputError) return emit(2, { status: "error", code: "INPUT", message: e.message });
    throw e;
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
