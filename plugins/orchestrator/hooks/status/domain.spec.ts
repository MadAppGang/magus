import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { PLUGIN_VERSION, STATUS_GLYPH, STATUS_FILL, foldedText } from './domain';

test('[REQ-1143] the module version matches the plugin manifest', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../.claude-plugin/plugin.json', import.meta.url), 'utf8'));
  expect(manifest.version).toEqual(expect.any(String));
  expect(PLUGIN_VERSION).toBe(manifest.version);
});

test('REQ-5: gone uses a dash and a neutral status fill', () => {
  expect(STATUS_GLYPH.gone).toBe('–');
  expect(STATUS_FILL.gone).toBe('subtle');
});

test('[REQ-1111] the closing count reports ended sessions', () => {
  expect(foldedText(1)).toMatch(/^\(1 sessions? ended\)$/);
  expect(foldedText(10)).toBe('(10 sessions ended)');
});
