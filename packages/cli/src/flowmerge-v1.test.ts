// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { decodeFlowFlob, encodeFlowFlob, parseFlowFdl } from '@initfinity/fdl';
import { createRegistry } from './commands/index.js';
import { mergeFlowFilesV1 } from './flowmerge-v1.js';
import { testContext } from './testing.js';

const BASE = '#fdl 1\nflow "M" id=m\na(std.const) value=1\nb(std.const) value=2\ns(std.math) op=add\n\na.out -> s.a\nb.out -> s.b\n';
const reg = createRegistry();
const flowOf = (text: string) => parseFlowFdl(text).flow as { nodes: Array<{ id: string; config: Record<string, unknown> }>; edges: unknown[] };

describe('merging flow/1 files', () => {
  it('edits to different nodes and fields both land; adding a node and an edge merges', async () => {
    const ours = BASE.replace('value=1', 'value=10');
    const theirs = BASE.replace('op=add', 'op=mul') + 'c(std.const) value=9\nc.out -> s.b\n'.replace('s.b', 's.b');
    const r = await mergeFlowFilesV1({ kind: 'fdl', base: BASE, ours, theirs });
    expect(r.status).toBe('merged');
    const f = flowOf((r as { text: string }).text);
    expect(f.nodes.map((n) => n.id)).toEqual(['a', 'b', 's', 'c']);
    expect(f.nodes[0]!.config.value).toBe(10);
    expect(f.nodes[2]!.config.op).toBe('mul');
  });
  it('two sides changing the same field differently is a conflict with the whole file marked', async () => {
    const r = await mergeFlowFilesV1({ kind: 'fdl', base: BASE, ours: BASE.replace('value=1', 'value=10'), theirs: BASE.replace('value=1', 'value=11') });
    expect(r.status).toBe('conflict');
    expect(r.conflicts[0]).toMatchObject({ kind: 'node-field', id: 'a', field: 'config.value' });
    expect((r as { text: string }).text).toContain('<<<<<<< ours');
  });
  it('removing a node on one side and leaving it alone on the other removes it; editing it conflicts', async () => {
    const without = BASE.replace('b(std.const) value=2\n', '').replace('b.out -> s.b\n', '');
    const clean = await mergeFlowFilesV1({ kind: 'fdl', base: BASE, ours: without, theirs: BASE.replace('value=1', 'value=5') });
    expect(clean.status).toBe('merged');
    const edited = await mergeFlowFilesV1({ kind: 'fdl', base: BASE, ours: without, theirs: BASE.replace('value=2', 'value=7') });
    expect(edited.conflicts.map((c) => c.kind)).toContain('node-removed');
  });
  it('an edge to a node the other side removed is reported', async () => {
    const without = BASE.replace('b(std.const) value=2\n', '').replace('b.out -> s.b\n', '');
    const r = await mergeFlowFilesV1({ kind: 'fdl', base: BASE, ours: BASE + 'x(std.const) value=0\nx.out -> b.in\n', theirs: without });
    expect(r.conflicts.map((c) => c.kind)).toContain('edge-dangling');
  });
  it('JSON and FLOB 1 merge the same way, and a FLOB keeps bytes canonical', async () => {
    const [b, o, t] = [BASE, BASE.replace('value=1', 'value=10'), BASE.replace('op=add', 'op=mul')].map(flowOf);
    const j = await mergeFlowFilesV1({ kind: 'json', base: JSON.stringify(b), ours: JSON.stringify(o), theirs: JSON.stringify(t) });
    expect(j.status).toBe('merged');
    const fb = await mergeFlowFilesV1({ kind: 'flob', base: await encodeFlowFlob(b as never), ours: await encodeFlowFlob(o as never), theirs: await encodeFlowFlob(t as never) });
    expect(fb.status).toBe('merged');
    const merged = await decodeFlowFlob((fb as { bytes: Uint8Array }).bytes);
    expect(merged).toEqual(JSON.parse((j as { text: string }).text));
    const clash = await mergeFlowFilesV1({ kind: 'flob', base: await encodeFlowFlob(b as never), ours: await encodeFlowFlob(o as never), theirs: await encodeFlowFlob(flowOf(BASE.replace('value=1', 'value=11')) as never) });
    expect(clash.status).toBe('conflict');
  });
  it('the merge command and the git driver use it, for text and binary', async () => {
    const ours = BASE.replace('value=1', 'value=10'), theirs = BASE.replace('op=add', 'op=mul');
    const ctx = testContext({ '/work/b.fdl': BASE, '/work/o.fdl': ours, '/work/t.fdl': theirs });
    expect((await reg.run(['merge', 'b.fdl', 'o.fdl', 't.fdl', '-o', 'm.fdl'], ctx)).exit).toBe(0);
    expect(flowOf(await ctx.fs.readText('/work/m.fdl')).nodes[2]!.config.op).toBe('mul');
    expect((await reg.run(['git', 'merge-driver', 'b.fdl', 'o.fdl', 't.fdl', '--path', 'x.fdl'], ctx)).exit).toBe(0);
    expect(flowOf(await ctx.fs.readText('/work/o.fdl')).nodes[0]!.config.value).toBe(10);
    const bin = testContext({});
    for (const [n, text] of [['b', BASE], ['o', ours], ['t', theirs]] as const) await bin.fs.writeFile(`/work/${n}.flob`, await encodeFlowFlob(flowOf(text) as never));
    expect((await reg.run(['merge', 'b.flob', 'o.flob', 't.flob', '-o', 'm.flob'], bin)).exit).toBe(0);
    expect((await decodeFlowFlob(await bin.fs.readFile('/work/m.flob'))).nodes.length).toBe(3);
    const clash = testContext({ '/work/b.fdl': BASE, '/work/o.fdl': ours, '/work/t.fdl': BASE.replace('value=1', 'value=11') });
    expect((await reg.run(['git', 'merge-driver', 'b.fdl', 'o.fdl', 't.fdl'], clash)).exit).toBe(6);
    expect(await clash.fs.readText('/work/o.fdl')).toContain('<<<<<<< ours');
  });
  it('textconv prints a flow/1 file as canonical FDL 1 for every form, and open sends it as FLOB 1', async () => {
    const f = flowOf(BASE);
    const ctx = testContext({ '/work/a.fdl': BASE, '/work/a.json': JSON.stringify(f) });
    await ctx.fs.writeFile('/work/a.flob', await encodeFlowFlob(f as never));
    const out = async (file: string) => ((await reg.run(['git', 'textconv', file], ctx)).envelope as { data: { text: string } }).data.text;
    const [x, y, z] = [await out('a.fdl'), await out('a.json'), await out('a.flob')];
    expect(x.startsWith('#fdl 1')).toBe(true);
    expect(y).toBe(z);
    expect(parseFlowFdl(y).flow?.nodes).toEqual(parseFlowFdl(x).flow?.nodes);
    // The editor reads flow/1, so the flow travels as FLOB 1.
    const staged = await reg.run(['open', 'a.fdl', '--print-url'], ctx);
    expect(staged.exit).toBe(0);
    const url = (staged.envelope as { data: { url: string } }).data.url;
    const bytes = Buffer.from(url.split('#open=v1.')[1]!, 'base64url');
    expect((await decodeFlowFlob(new Uint8Array(bytes))).nodes.length).toBe(f.nodes.length);
  });
});
