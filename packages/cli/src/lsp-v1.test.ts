// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createLspServer } from './lsp.js';
import { testContext } from './testing.js';

const URI = 'file:///work/flows/sum.fdl';
const SUM = '#fdl 1\nflow "Sum" id=sum\na(std.const) value=2\nb(std.const) value=3\ntotal(std.math) op=add\n\na.out -> total.a\nb.out -> total.b\n';

function harness() {
  const ctx = testContext();
  const out: any[] = [];
  const server = createLspServer({ fs: ctx.fs, cwd: ctx.cwd, send: (m) => void out.push(m) });
  let id = 0;
  const request = async (method: string, params: unknown) => { const rid = ++id; await server.handle({ jsonrpc: '2.0', id: rid, method, params }); return out.find((m) => m.id === rid)?.result; };
  const open = async (text: string) => { out.length = 0; await server.handle({ method: 'textDocument/didOpen', params: { textDocument: { uri: URI, text } } }); return out.find((m) => m.method === 'textDocument/publishDiagnostics')?.params.diagnostics as any[]; };
  return { request, open };
}
const at = (line: number, character: number) => ({ textDocument: { uri: URI }, position: { line, character } });

describe('lsp on #fdl 1 files', () => {
  it('a clean flow has no findings, and a bad one is pinned to its line', async () => {
    const h = harness();
    expect(await h.open(SUM)).toEqual([]);
    const bad = await h.open(SUM.replace('std.math', 'std.nope'));
    expect(bad[0]).toMatchObject({ code: 'IF1001', severity: 1, range: { start: { line: 4, character: 0 } } });
    const syntax = await h.open('#fdl 1\nflow "x"\na(std.const) value="oops\n');
    expect(syntax[0]).toMatchObject({ code: 'unterminated-string', range: { start: { line: 2 } } });
    const edge = await h.open(SUM.replace('total.a', 'total.zz'));
    expect(edge[0]).toMatchObject({ code: 'IF1002', range: { start: { line: 6 } } });
  });
  it('completes node types, ports on each side of an edge, config keys and select values', async () => {
    const h = harness();
    await h.open(SUM + 'x(std.m');
    const labels = async (line: number, ch: number) => ((await h.request('textDocument/completion', at(line, ch)))?.items ?? []).map((i: any) => i.label);
    await h.open(SUM + 'x(std.');
    expect(await labels(8, 6)).toContain('std.math');
    await h.open(SUM + 'total.');
    expect(await labels(8, 6)).toEqual(['out']);
    await h.open(SUM + 'a.out -> total.');
    expect(await labels(8, 15)).toEqual(['a', 'b']);
    await h.open(SUM + 'y(std.math) ');
    expect(await labels(8, 12)).toContain('op');
    await h.open(SUM + 'y(std.math) op=');
    expect(await labels(8, 15)).toContain('mul');
    await h.open(SUM + '');
    expect(await labels(8, 0)).toEqual(expect.arrayContaining(['std.const', 'edge']));
  });
  it('ports of a std.code node come from its declared inputs and outputs', async () => {
    const h = harness();
    await h.open(SUM + 'c(std.code) inputs=`["n:number"]` outputs=`["r:number"]` source="return 1;"\nc.');
    const items = (await h.request('textDocument/completion', at(9, 2))).items.map((i: any) => i.label);
    expect(items).toEqual(['r']);
  });
  it('hovers a type, a port and a config key', async () => {
    const h = harness();
    await h.open(SUM);
    expect((await h.request('textDocument/hover', at(4, 10))).contents.value).toContain('std.math');
    expect((await h.request('textDocument/hover', at(6, 15))).contents.value).toContain('Port `a` - input, number');
    expect((await h.request('textDocument/hover', at(4, 17))).contents.value).toContain('Options');
  });
  it('lists symbols, jumps to a definition, finds references and renames a node', async () => {
    const h = harness();
    await h.open(SUM);
    expect((await h.request('textDocument/documentSymbol', { textDocument: { uri: URI } })).map((s: any) => s.name)).toEqual(['a', 'b', 'total']);
    expect((await h.request('textDocument/definition', at(6, 11))).range.start.line).toBe(4);
    expect((await h.request('textDocument/references', { ...at(4, 1), context: { includeDeclaration: true } }))).toHaveLength(3);
    const edit = await h.request('textDocument/rename', { ...at(4, 1), newName: 'sum2' });
    expect(edit.changes[URI]).toHaveLength(3);
    expect((await harness().request('textDocument/rename', { ...at(4, 1), newName: 'bad name' })) ?? null).toBeNull();
  });
  it('formats with the FDL 1 formatter and shows a summary lens', async () => {
    const h = harness();
    await h.open(SUM.replace('a(std.const)', 'a(std.const)  ').replace('\n\n', '\n\n\n\n'));
    const edits = await h.request('textDocument/formatting', { textDocument: { uri: URI } });
    expect(edits[0].newText.startsWith('#fdl 1')).toBe(true);
    const lenses = await h.request('textDocument/codeLens', { textDocument: { uri: URI } });
    expect(lenses.map((l: any) => l.command.title).slice(0, 3)).toEqual(['Open in Initfinity', 'Show graph', '3 nodes']);
    expect(lenses[0].command).toMatchObject({ command: 'initfinity.open', arguments: [URI] });
  });

  it('draws the graph in layers, with each node on its line', async () => {
    const h = harness();
    await h.open(SUM);
    const g = await h.request('initfinity/graph', { textDocument: { uri: URI } });
    expect(g.name).toBe('Sum');
    expect(g.nodes.map((n: any) => [n.id, n.layer, n.category, n.line])).toEqual([['a', 0, 'source', 2], ['b', 0, 'source', 3], ['total', 1, 'sink', 4]]);
    expect(g.nodes.find((n: any) => n.id === 'b').row).toBe(1);
    expect(g.edges).toEqual([{ from: 'a', fromPort: 'out', to: 'total', toPort: 'a' }, { from: 'b', fromPort: 'out', to: 'total', toPort: 'b' }]);
    expect(await h.request('initfinity/graph', { textDocument: { uri: 'file:///nope.fdl' } })).toBeNull();
  });

  it('puts the nodes of a cycle in the last column', async () => {
    const h = harness();
    const cyc = '#fdl 1\nflow "C"\ns(std.const) value=1\nx(std.math) op=add\ny(std.math) op=add\ns.out -> x.a\nx.out -> y.a\ny.out -> x.b\n';
    await h.open(cyc);
    const g = await h.request('initfinity/graph', { textDocument: { uri: URI } });
    expect(g.nodes.filter((n: any) => n.cyclic).map((n: any) => n.id)).toEqual(['x', 'y']);
  });

  it('offers the nearest node type for a mistyped one and applies cleanly', async () => {
    const h = harness();
    const text = SUM.replace('std.math', 'std.mth');
    const diags = await h.open(text);
    const d = diags.find((x) => x.code === 'IF1001' || /std\.mth/.test(x.message));
    expect(d).toBeTruthy();
    const actions = await h.request('textDocument/codeAction', { textDocument: { uri: URI }, range: d.range, context: { diagnostics: [d] } });
    const fix = actions.find((a: any) => a.title === 'Change the type to std.math');
    expect(fix).toBeTruthy();
    const e = fix.edit.changes[URI][0];
    const line = text.split('\n')[e.range.start.line]!;
    expect(line.slice(0, e.range.start.character) + e.newText + line.slice(e.range.end.character)).toBe('total(std.math) op=add');
  });

  it('offers to format a flow that is not canonical, and nothing once it is', async () => {
    const h = harness();
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    await h.open(SUM);
    const first = await h.request('textDocument/codeAction', { textDocument: { uri: URI }, range, context: { diagnostics: [] } });
    expect(first.map((a: any) => a.title)).toEqual(['Format the flow']);
    const formatted = first[0].edit.changes[URI][0].newText as string;
    await h.open(formatted);
    expect(await h.request('textDocument/codeAction', { textDocument: { uri: URI }, range, context: { diagnostics: [] } })).toEqual([]);
  });

  it('renames a mistyped port from the compiler\'s fix', async () => {
    const h = harness();
    const text = SUM.replace('a.out -> total.a', 'a.ou -> total.a');
    const diags = await h.open(text);
    const d = diags.find((x) => x.data?.fixes?.length);
    expect(d).toBeTruthy();
    const actions = await h.request('textDocument/codeAction', { textDocument: { uri: URI }, range: d.range, context: { diagnostics: [d] } });
    const fix = actions.find((a: any) => /Rename port/.test(a.title));
    expect(fix).toBeTruthy();
    const e = fix.edit.changes[URI][0];
    const line = text.split('\n')[e.range.start.line]!;
    expect(line.slice(0, e.range.start.character) + e.newText + line.slice(e.range.end.character)).toBe('a.out -> total.a');
  });
});
