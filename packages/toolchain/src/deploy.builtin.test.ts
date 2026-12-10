// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { fixtureRegistry } from '@initfinity/runtime-testing';
import { bundleFiles, createBundle } from './bundle.js';
import { verifierTarget } from './deploy.js';

const flow = { format: 'initfinity.flow/1' as const, id: 'f', name: 'f', nodes: [{ id: 'a', type: 't.const', version: 1, config: { value: 1 } }], edges: [] };

describe('built-in packs', () => {
  const bundle = createBundle(flow as never, fixtureRegistry()).bundle!;
  it('are rejected without bytes unless the host ships them itself', async () => {
    const files = bundleFiles(bundle, {});
    const strict = await verifierTarget({ registry: fixtureRegistry(), countersign: (h) => h }).receive(files);
    expect(strict.accepted).toBe(false);
    const hosted = await verifierTarget({ registry: fixtureRegistry(), countersign: (h) => h, builtin: () => true }).receive(files);
    expect(hosted).toMatchObject({ accepted: true, awaitingOwnerApproval: true });
  });
});
