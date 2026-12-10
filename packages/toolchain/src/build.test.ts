// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@initfinity/runtime';
import { build, checkBuilder, flowText, lockPath } from './build.js';
import { memoryFs } from './fs.js';

const flow = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'a', type: 't.const', version: 1, config: { value: 1 } }], edges: [] };
const setup = (source = 'v1') => { const fs = memoryFs({ 'f.builder.ts': source }); let runs = 0; return { fs, runs: () => runs, o: { fs, source: 'f.builder.ts', out: 'f.json', run: async () => { runs++; return structuredClone(flow); } } }; };

describe('build', () => {
  it('writes the flow JSON and a lock holding both hashes; two builds give identical bytes', async () => {
    const { fs, o } = setup();
    const r = await build(o);
    expect(r).toMatchObject({ ok: true, overwritten: false });
    expect(fs.files.get('f.json')).toBe(flowText(flow));
    expect(JSON.parse(fs.files.get(lockPath('f.json'))!)).toMatchObject({ builderSourceHash: sha256Hex('v1'), outputJsonHash: sha256Hex(flowText(flow)) });
    const before = fs.files.get('f.json');
    expect((await build(o)).ok).toBe(true);
    expect(fs.files.get('f.json')).toBe(before);
  });

  it('refuses to replace hand-edited JSON, and replaces it with force', async () => {
    const { fs, o } = setup();
    await build(o);
    fs.files.set('f.json', '{"edited":true}\n');
    const refused = await build(o);
    expect(refused).toMatchObject({ ok: false, overwritten: false });
    expect(refused.diagnostics[0]).toMatchObject({ code: 'IF1401', severity: 'error' });
    expect(fs.files.get('f.json')).toBe('{"edited":true}\n');
    expect(await build({ ...o, force: true })).toMatchObject({ ok: true, overwritten: true });
  });

  it('refuses JSON that exists but has no lock, so a first build never destroys a hand-written flow', async () => {
    const { fs, o } = setup();
    fs.files.set('f.json', flowText(flow));
    expect((await build(o)).ok).toBe(false);
  });

  it('fails IF1406 when two runs differ, and writes nothing', async () => {
    const fs = memoryFs({ 's.ts': 'x' });
    let n = 0;
    const r = await build({ fs, source: 's.ts', out: 'f.json', run: async () => ({ ...flow, nodes: [{ ...flow.nodes[0]!, id: `n${n++}` }] }) });
    expect(r).toMatchObject({ ok: false });
    expect(r.diagnostics[0]).toMatchObject({ code: 'IF1406', severity: 'error' });
    expect(fs.writes).toEqual([]);
  });

  it('reports a flow that is not valid and a missing source', async () => {
    const fs = memoryFs({ 's.ts': 'x' });
    expect((await build({ fs, source: 's.ts', out: 'f.json', run: async () => ({ nodes: 3 }) })).ok).toBe(false);
    expect((await build({ fs, source: 'none.ts', out: 'f.json', run: async () => flow })).ok).toBe(false);
  });

  it('writes only the flow and the lock, never a layout file', async () => {
    const { fs, o } = setup();
    fs.files.set('f.layout.json', '{"a":1}');
    fs.writes.length = 0;
    await build(o);
    expect(fs.writes.sort()).toEqual(['f.builder.lock', 'f.json']);
    expect(fs.files.get('f.layout.json')).toBe('{"a":1}');
  });
});

describe('checkBuilder', () => {
  it('is quiet after a build, warns IF1401 when the source or the JSON changed, and never runs the builder', async () => {
    const { fs, runs, o } = setup();
    expect(await checkBuilder(o)).toEqual([]);
    await build(o);
    const afterBuild = runs();
    expect(await checkBuilder(o)).toEqual([]);
    fs.files.set('f.builder.ts', 'v2');
    expect((await checkBuilder(o)).map((d) => [d.code, d.severity, d.path])).toEqual([['IF1401', 'warning', 'f.builder.ts']]);
    fs.files.set('f.json', '{}');
    expect((await checkBuilder(o)).map((d) => d.path)).toEqual(['f.builder.ts', 'f.json']);
    expect(runs()).toBe(afterBuild);
  });
});
