// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateFlow } from './validate.js';

const corpus = path.resolve(import.meta.dirname, '../../runtime/corpus');
const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'));

describe('validateFlow', () => {
  it('accepts a minimal flow', () => {
    const r = validateFlow({ format: 'initfinity.flow/1', id: 'a', name: 'a', nodes: [{ id: 'x', type: 't', version: 1, config: {} }], edges: [] });
    expect(r.diagnostics).toEqual([]);
    expect(r.flow?.id).toBe('a');
  });
  it('reports every structural problem', () => {
    const r = validateFlow({ format: 'initfinity.flow/1', id: 'a', name: 'a', nodes: [{ id: 'x', type: 't', version: 1, config: {} }, { id: 'x', type: 't', version: 1, config: {} }], edges: [{ from: 'x.out', to: 'gone.in' }] });
    expect(r.diagnostics.map((d) => d.code).sort()).toEqual(['IF1301', 'IF1302']);
  });
  it('rejects an unknown format', () => {
    expect(validateFlow({ format: 'initfinity.flow/2' }).diagnostics[0]?.code).toBe('IF1303');
  });
  it('requires error edges to start at the error port', () => {
    const r = validateFlow({ format: 'initfinity.flow/1', id: 'a', name: 'a', nodes: [{ id: 'x', type: 't', version: 1, config: {} }, { id: 'y', type: 't', version: 1, config: {} }], edges: [{ from: 'x.out', to: 'y.in', kind: 'error' }] });
    expect(r.diagnostics[0]?.code).toBe('IF1002');
  });
});

describe('corpus flows', () => {
  const cases: string[] = [];
  for (const area of existsSync(corpus) ? readdirSync(corpus, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []) {
    const dir = path.join(corpus, area);
    for (const c of readdirSync(dir)) if (existsSync(path.join(dir, c, 'flow.json'))) cases.push(path.join(dir, c));
  }
  it('finds the corpus', () => expect(cases.length).toBeGreaterThan(200));
  it.each(cases.map((c) => [path.relative(corpus, c), c]))('%s is structurally valid unless the case expects the diagnostic', (_name, dir) => {
    const errors = validateFlow(read(path.join(dir as string, 'flow.json'))).diagnostics.filter((d) => d.severity === 'error');
    if (errors.length === 0) return;
    const expected = (read(path.join(dir as string, 'case.json')).expect?.diagnostics ?? []).map((d: { code?: string }) => d.code);
    expect(errors.map((d) => d.code).every((c) => expected.includes(c))).toBe(true);
  });
});

describe('embedded modules', () => {
  const base = { format: 'initfinity.flow/1', id: 'a', name: 'a', nodes: [], edges: [] };
  const mod = { manifest: { type: 'custom.x', version: 1 }, code: 'export default defineNode({ run() { return {}; } });' };
  it('accepts a custom module', () => {
    expect(validateFlow({ ...base, modules: { 'custom.x': mod } }).diagnostics).toEqual([]);
  });
  it('rejects a type outside custom.*, a missing manifest, and code that is too large', () => {
    const r = validateFlow({ ...base, modules: { 'std.x': mod, 'custom.y': { code: 'a' }, 'custom.z': { ...mod, code: 'x'.repeat(70_000) } } });
    expect(r.diagnostics.map((d) => d.path).sort()).toEqual(['/modules/custom.y', '/modules/custom.z/code', '/modules/std.x']);
  });
});
