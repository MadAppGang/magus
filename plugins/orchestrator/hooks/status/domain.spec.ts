import { expect, test } from 'bun:test';
import { STATUS_GLYPH, STATUS_FILL, foldedText } from './domain';

test('REQ-5: gone uses a dash and a neutral status fill', () => {
  expect(STATUS_GLYPH.gone).toBe('–');
  expect(STATUS_FILL.gone).toBe('subtle');
});

test('REQ-8: the closing count distinguishes one task from many', () => {
  expect(foldedText(1)).toBe('(1 task done)');
  expect(foldedText(10)).toBe('(10 tasks done)');
});
