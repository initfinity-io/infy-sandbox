// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import type { Flow } from '@initfinity/flow-schema';
import { hashJson, sha256Hex } from '@initfinity/runtime';
import { fixtureRegistry } from '@initfinity/runtime-testing';
import { bundleFiles, createBundle, verifyBundle } from './bundle.js';

const registry = fixtureRegistry();
const flow = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'a', type: 't.const', version: 1, config: { value: 1 } }, { id: 'b', type: 't.add', version: 1, config: { by: 1 } }], edges: [{ from: 'a.out', to: 'b.in' }] } as Flow;

describe('createBundle', () => {
  it('records the flow hash, packs, declaration and triggers, and the same input gives the same hash', () => {
    const a = createBundle(flow, registry);
    expect(a.bundle).toMatchObject({ format: 'initfinity.bundle/1', flowHash: hashJson(flow), triggers: [] });
    expect(a.bundle!.packs.map((p) => p.name)).toEqual(['t']);
    expect(createBundle(structuredClone(flow), registry).hash).toBe(a.hash);
    expect(JSON.stringify(a.bundle)).not.toMatch(/"(at|createdAt|builtAt|timestamp)"/);
  });

  it('reports a flow that does not compile instead of bundling it', () => {
    const bad = { ...flow, nodes: [{ id: 'x', type: 'nope.missing', version: 1, config: {} }], edges: [] } as Flow;
    const r = createBundle(bad, registry);
    expect(r.bundle).toBeUndefined();
    expect(r.diagnostics.length).toBeGreaterThan(0);
  });

  it('does not refuse a flow whose needs a host would deny: the owner approves the declaration later', () => {
    const net = { ...flow, nodes: [{ id: 'f', type: 't.fetch', version: 1, config: { url: 'https://x.test/' } }], edges: [] } as Flow;
    expect(createBundle(net, registry).bundle?.declaration.needs).toContain('net');
  });

  it('hashes 1 and 1.0 and key order the same way', () => {
    expect(hashJson({ b: 1, a: [1.0] })).toBe(hashJson({ a: [1], b: 1 }));
  });

  it('records an inline callee by the hash of its canonical JSON', () => {
    const callee = { name: 'c', inputs: {}, outputs: {}, nodes: [], edges: [] };
    const sub = { ...flow, nodes: [{ id: 's', type: 't.sub', version: 1, config: { flow: callee } }], edges: [] } as Flow;
    expect(createBundle(sub, registry).bundle?.subflows).toEqual([{ ref: 's', hash: hashJson(callee) }]);
  });
});

describe('bundleFiles and verifyBundle', () => {
  const bytes = new TextEncoder().encode('export default {}');
  const hash = sha256Hex(bytes);
  const withPack = { resolve: (t: string) => { const r = registry.resolve(t); return r ? { ...r, hash, pack: { name: 't', version: '1.2.0' } } : undefined; } };

  it('ships pack bytes under their hash and accepts an untouched bundle', () => {
    const { bundle } = createBundle(flow, withPack);
    expect(bundle!.packs).toEqual([{ name: 't', version: '1.2.0', hash }]);
    expect([...bundleFiles(bundle!, { [hash]: bytes }).keys()]).toEqual(['bundle.json', `packs/${hash.replace(':', '-')}`]);
    expect(verifyBundle(bundle!, { [hash]: bytes }, withPack)).toEqual([]);
  });

  it('rejects a changed flow, changed pack bytes and a forged declaration with IF5301', () => {
    const { bundle } = createBundle(flow, withPack);
    const tamper = (b: object) => verifyBundle(b as never, { [hash]: bytes }, withPack).map((d) => d.code);
    expect(tamper({ ...bundle, flow: { ...flow, name: 'other' } })).toEqual(['IF5301']);
    expect(verifyBundle(bundle!, { [hash]: new TextEncoder().encode('evil') }, withPack).map((d) => d.code)).toEqual(['IF5301']);
    expect(tamper({ ...bundle, declaration: { ...bundle!.declaration, hosts: ['evil.test'] } })).toEqual(['IF5301']);
  });
});

describe('a flow that carries its own node types', () => {
  const triple = { manifest: { type: 'custom.triple', version: 1, inputs: { in: { kind: 'number' } }, outputs: { out: { kind: 'number' } } }, code: 'export default defineNode({ run(i) { return { out: i.in * 3 }; } });' };
  const own = { ...flow, nodes: [...flow.nodes, { id: 'c', type: 'custom.triple', version: 1, config: {} }], edges: [...flow.edges, { from: 'b.out', to: 'c.in' }], modules: { 'custom.triple': triple } } as unknown as Flow;

  it('bundles it, records a custom pack, and verifies without pack bytes for it', () => {
    const { bundle, diagnostics } = createBundle(own, registry);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(bundle!.packs.map((p) => p.name)).toEqual(['custom', 't']);
    expect(bundle!.declaration.executors).toContain('quickjs');
    const tHash = bundle!.packs.find((p) => p.name === 't')!.hash;
    expect(verifyBundle(bundle!, { [tHash]: new Uint8Array() }, registry, { builtin: (n) => n === 't' })).toEqual([]);
  });

  it('changing the module changes the bundle hash', () => {
    const edited = { ...own, modules: { 'custom.triple': { ...triple, code: triple.code + ' ' } } } as unknown as Flow;
    expect(createBundle(edited, registry).hash).not.toBe(createBundle(own, registry).hash);
  });

  it('refuses a module that shadows a built-in or has a bad manifest', () => {
    const bad = { ...own, modules: { 'custom.triple': { ...triple, manifest: { ...triple.manifest, needs: ['exec'] } } } } as unknown as Flow;
    const r = createBundle(bad, registry);
    expect(r.bundle).toBeUndefined();
    expect(r.diagnostics[0]?.code).toBe('IF1003');
  });
});
