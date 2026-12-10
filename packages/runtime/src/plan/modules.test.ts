// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import type { Flow } from '@initfinity/flow-schema';
import { moduleLayer, moduleManifestProblem } from './modules.js';

const manifest = { type: 'custom.x', version: 1, inputs: { in: { kind: 'any' } }, outputs: { out: { kind: 'any' } } };
const flow = (modules: object) => ({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [], edges: [], modules }) as unknown as Flow;

describe('moduleLayer', () => {
  it('resolves a custom type as an untrusted node and keeps its code for the host', () => {
    const l = moduleLayer(flow({ 'custom.x': { manifest: { ...manifest, needs: ['net'] }, code: 'c' } }));
    expect(l.diagnostics).toEqual([]);
    expect(l.registry.resolve('custom.x')).toMatchObject({ executor: 'quickjs', manifest: { type: 'custom.x' } });
    expect(l.impls['custom.x']).toEqual({ executor: 'quickjs', code: 'c', needs: ['net'] });
    expect(l.registry.resolve('std.const')).toBeUndefined();
  });
  it('hashes the manifest and the code, so a change to either changes the type hash', () => {
    const h = (code: string) => moduleLayer(flow({ 'custom.x': { manifest, code } })).registry.resolve('custom.x')!.hash;
    expect(h('a')).not.toBe(h('b'));
    expect(h('a')).toBe(h('a'));
  });
  it('refuses what an untrusted module may not have', () => {
    expect(moduleManifestProblem('custom.x', { ...manifest, needs: ['secrets'] })).toMatch(/needs/);
    expect(moduleManifestProblem('custom.x', { ...manifest, config: { k: { kind: 'credential' } } })).toMatch(/credentials/);
    expect(moduleManifestProblem('custom.x', { ...manifest, type: 'custom.y' })).toMatch(/type/);
    expect(moduleManifestProblem('custom.x', { ...manifest, run: 'x' })).toMatch(/not allowed/);
    expect(moduleManifestProblem('custom.x', { ...manifest, inputs: { in: { kind: 'wat' } } })).toMatch(/kind/);
    expect(moduleManifestProblem('custom.x', { ...manifest, timeoutMs: 10 ** 9 })).toMatch(/timeoutMs/);
  });
  it('reports a type outside custom.* and leaves it unresolved', () => {
    const l = moduleLayer(flow({ 'std.const': { manifest: { ...manifest, type: 'std.const' }, code: 'c' } }));
    expect(l.diagnostics).toHaveLength(1);
    expect(l.registry.resolve('std.const')).toBeUndefined();
  });
});
