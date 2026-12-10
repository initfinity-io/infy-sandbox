// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { serializeFlow } from '@initfinity/fdl';
import { createRegistry } from './index.js';
import { HELLO_FLOW_JSON, testContext } from '../testing.js';

const reg = createRegistry();
const go = async (argv: string[], files: Record<string, string>) => {
  const r = await reg.run(argv, testContext(files));
  return { ...r, data: (r.envelope as { data?: any }).data, error: (r.envelope as { error?: any }).error };
};
const flow = (extra: object = {}, nodeType = 'std.const') => ({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'a', type: nodeType, version: 1, config: { value: 1 } }], edges: [], ...extra });

describe('check (initfinity.flow/1)', () => {
  it('passes a good JSON flow and a good FDL 1 flow', async () => {
    const fdl = serializeFlow(JSON.parse(HELLO_FLOW_JSON));
    const r = await go(['check', 'flows'], { '/work/flows/a.fdl': fdl });
    expect(r.exit).toBe(0);
    expect(r.data.summary).toMatchObject({ files: 1, errors: 0 });
    expect((await go(['check', 'h.json'], { '/work/h.json': HELLO_FLOW_JSON })).exit).toBe(0);
  });

  it('reports structure and compile findings with IF codes and exits 3', async () => {
    const r = await go(['check', 'x.json'], { '/work/x.json': JSON.stringify(flow({}, 'std.nope')) });
    expect(r.exit).toBe(3);
    expect(r.data.files[0].diagnostics[0].code).toMatch(/^IF\d{4}$/);
    const s = await go(['check', 'y.json'], { '/work/y.json': JSON.stringify({ format: 'initfinity.flow/1', nodes: 5 }) });
    expect(s.exit).toBe(3);
  });

  it('FDL syntax problems are reported and --strict promotes warnings', async () => {
    const files = { '/work/z.fdl': '#fdl 1\nflow "z"\nwhat is this\n' };
    expect((await go(['check', 'z.fdl'], files)).data.files[0].diagnostics[0]).toMatchObject({ code: 'unknown-statement', severity: 'warning' });
    expect((await go(['check', 'z.fdl', '--strict'], files)).exit).toBe(3);
  });

  it('--against flags a breaking contract change without a major bump (IF1402)', async () => {
    const prev = JSON.stringify(flow({ version: '1.0.0', inputs: { q: { type: 'string' } } }));
    const next = JSON.stringify(flow({ version: '1.1.0', inputs: {} }));
    const bad = await go(['check', 'next.json', '--against', 'prev.json'], { '/work/prev.json': prev, '/work/next.json': next });
    expect(bad.exit).toBe(3);
    expect(bad.data.files[0].diagnostics.map((d: any) => d.code)).toContain('IF1402');
    const major = JSON.stringify(flow({ version: '2.0.0', inputs: {} }));
    expect((await go(['check', 'next.json', '--against', 'prev.json'], { '/work/prev.json': prev, '/work/next.json': major })).exit).toBe(0);
    expect((await go(['check', 'next.json', '--against', 'gone.json'], { '/work/next.json': next })).exit).toBe(5);
  });
});

describe('upgrade (packs)', () => {
  const files = (cand: object) => ({
    '/work/f.json': JSON.stringify(flow()),
    '/work/cand.json': JSON.stringify(cand),
    '/work/.infy/packs.json': JSON.stringify({ installed: { 'std.const': { version: '1.0.0', needs: [] } }, pins: { 'std.const': '1.0.0' } }),
  });
  const up = async (argv: string[], cand: object) => {
    const ctx = testContext(files(cand));
    const r = await reg.run(['upgrade', ...argv], ctx);
    return { ...r, data: (r.envelope as { data?: any }).data, ctx };
  };
  it('shows the diff and changes nothing without --yes', async () => {
    const r = await up(['f.json', '--candidates', 'cand.json'], { 'std.const': { version: '2.0.0', needs: [] } });
    expect(r.data).toMatchObject({ changedNodes: ['std.const@1->2'], pinsUpdated: false, declarationChanged: false });
    expect(JSON.parse(await r.ctx.fs.readText('/work/.infy/packs.json')).pins['std.const']).toBe('1.0.0');
  });
  it('--yes moves the pins; a grown declaration needs --accept and exits 13', async () => {
    const ok = await up(['f.json', '--candidates', 'cand.json', '--yes'], { 'std.const': { version: '1.1.0', needs: [] } });
    expect(ok.exit).toBe(0);
    expect(JSON.parse(await ok.ctx.fs.readText('/work/.infy/packs.json')).pins['std.const']).toBe('1.1.0');
    const more = { 'std.const': { version: '1.1.0', needs: ['net'] } };
    const held = await up(['f.json', '--candidates', 'cand.json', '--yes'], more);
    expect(held).toMatchObject({ exit: 13 });
    expect(held.data.pinsUpdated).toBe(false);
    expect((await up(['f.json', '--candidates', 'cand.json', '--yes', '--accept'], more)).data.pinsUpdated).toBe(true);
  });
  it('re-checks the flow against a candidate that carries its manifest', async () => {
    const manifest = (config: object, version = 1) => ({ type: 'std.const', version, inputs: {}, outputs: { out: { kind: 'any' } }, config });
    const same = await up(['f.json', '--candidates', 'cand.json'], { 'std.const': { version: '1.1.0', manifest: manifest({ value: { kind: 'json' } }) } });
    expect(same.data.recheck, JSON.stringify(same.data.recheck)).toBe('ok');
    const major = await up(['f.json', '--candidates', 'cand.json'], { 'std.const': { version: '2.0.0', manifest: manifest({ value: { kind: 'json' } }, 2) } });
    expect(JSON.stringify(major.data.recheck)).toContain('no migration');
    const breaking = await up(['f.json', '--candidates', 'cand.json'], { 'std.const': { version: '1.2.0', manifest: manifest({ value: { kind: 'json' }, mode: { kind: 'string' } }) } });
    expect(Array.isArray(breaking.data.recheck) && breaking.data.recheck.length > 0).toBe(true);
  });
});
