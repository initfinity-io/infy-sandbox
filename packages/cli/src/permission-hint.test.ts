// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { withGrantHint } from './permission-hint.js';

describe('withGrantHint', () => {
  it('adds the flag for a permission the CLI can grant', () => {
    expect(withGrantHint('Running untrusted code is not allowed.', 'code')).toBe('Running untrusted code is not allowed. Allow it with --allow-code.');
    expect(withGrantHint('x', 'fs')).toContain('--allow-fs <path>');
  });
  it('leaves the message alone when there is no flag for it', () => {
    expect(withGrantHint('The host capability ui is not allowed.', 'cap:ui')).toBe('The host capability ui is not allowed.');
    expect(withGrantHint('plain', undefined)).toBe('plain');
  });
});
