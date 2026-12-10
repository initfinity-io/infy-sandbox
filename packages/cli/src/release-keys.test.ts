// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { parsePublicKey } from './minisign.js';
import { RELEASE_PUBLIC_KEYS } from './release-keys.js';

describe('release keys', () => {
  it('every built-in key parses and key ids are unique', () => {
    const ids = RELEASE_PUBLIC_KEYS.map((k) => parsePublicKey(k).keyId.toString('hex'));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
