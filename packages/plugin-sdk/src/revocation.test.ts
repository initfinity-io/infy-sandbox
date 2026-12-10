// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { compareVersions, findRevocation, isValidRange, versionInRange } from './revocation.js';

describe('revocation ranges', () => {
  it('orders versions, with a pre-release before its release', () => {
    expect(compareVersions('1.2.3', '1.10.0')).toBe(-1);
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1);
    expect(compareVersions('1.0.0-beta', '1.0.0')).toBe(-1);
    expect(compareVersions('1.0.0+build', '1.0.0')).toBe(0);
    expect(compareVersions('one', '1.0.0')).toBeNull();
  });

  it('matches exact, below, at-or-below and all', () => {
    expect(versionInRange('1.2.3', '1.2.3')).toBe(true);
    expect(versionInRange('1.2.4', '1.2.3')).toBe(false);
    expect(versionInRange('1.2.3', '<1.2.3')).toBe(false);
    expect(versionInRange('1.2.2', '<1.2.3')).toBe(true);
    expect(versionInRange('1.2.3', '<=1.2.3')).toBe(true);
    expect(versionInRange('9.9.9', '*')).toBe(true);
  });

  it('never matches a range it cannot read', () => {
    expect(isValidRange('^1.0.0')).toBe(false);
    expect(versionInRange('1.0.0', '^1.0.0')).toBe(false);
    expect(versionInRange('x', '*')).toBe(true);
  });

  it('finds the revocation for a plugin and version', () => {
    const list = [{ name: 'a-b-c', versionRange: '<2.0.0', reason: 'bad', revokedAt: 't' }];
    expect(findRevocation(list, 'a-b-c', '1.9.0')?.reason).toBe('bad');
    expect(findRevocation(list, 'a-b-c', '2.0.0')).toBeUndefined();
    expect(findRevocation(list, 'other', '1.0.0')).toBeUndefined();
  });
});
