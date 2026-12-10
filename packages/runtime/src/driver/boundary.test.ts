// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { normalizeValue } from './boundary.js';

describe('node boundary', () => {
  it('normalizes -0, undefined properties and undefined array items', () => {
    expect(Object.is(normalizeValue(-0), 0)).toBe(true);
    expect(normalizeValue({ z: -0, u: undefined, a: [1, undefined, 3] })).toEqual({ z: 0, a: [1, null, 3] });
  });
  it.each([[NaN], [Infinity], [10n], [() => 1], [Symbol('x')]])('rejects %s', (v) => {
    expect(() => normalizeValue({ deep: [v] })).toThrow(/deep\[0\]/);
  });
  it('rejects cycles but allows a shared (non-cyclic) reference', () => {
    const a: Record<string, unknown> = {}; a.self = a;
    expect(() => normalizeValue(a)).toThrow(/cyclic/);
    const shared = { x: 1 };
    expect(normalizeValue({ a: shared, b: shared })).toEqual({ a: { x: 1 }, b: { x: 1 } });
  });
});
