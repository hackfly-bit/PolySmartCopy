import { describe, expect, test } from 'bun:test';
import { isMainEntrypoint } from './runtime-mode.js';

describe('isMainEntrypoint', () => {
  test('returns true for API entrypoint path', () => {
    expect(isMainEntrypoint('E:/Project/polymarket-js/src/index.ts', { allowInTest: true })).toBe(true);
  });

  test('returns true for worker entrypoint path', () => {
    expect(isMainEntrypoint('E:/Project/polymarket-js/src/worker/index.ts', { allowInTest: true })).toBe(true);
  });

  test('returns false for non-entrypoint path', () => {
    expect(isMainEntrypoint('E:/Project/polymarket-js/src/api/server.ts')).toBe(false);
  });
});
