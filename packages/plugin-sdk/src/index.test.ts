// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { definePlugin, PLUGIN_API_VERSION } from './index.js';

describe('definePlugin', () => {
  it('returns the plugin unchanged', () => {
    const plugin = { manifest: { name: 'a', version: '1.0.0' }, register: () => {} };
    expect(definePlugin(plugin)).toBe(plugin);
  });
  it('exposes the api version', () => {
    expect(PLUGIN_API_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
