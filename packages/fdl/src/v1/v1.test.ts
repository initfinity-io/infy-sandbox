// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { validateFlow, type Flow } from '@initfinity/flow-schema';
import { formatFlowFdl, parseFlowFdl, serializeFlow } from './index.js';

const flow: Flow = {
  format: 'initfinity.flow/1', id: 'demo', name: 'Demo', version: '1.2.0', description: 'A "demo"',
  inputs: { q: { type: 'string' } }, outputs: { r: true },
  triggers: [{ id: 'cron1', kind: 'cron', config: { expression: '0 * * * *', timezone: 'UTC' }, concurrency: { max: 1, overflow: 'drop' } }],
  mcpServers: { s: { transport: 'http', url: 'https://x.test/mcp' } },
  retry: { max: 2, backoff: 'fixed', delayMs: 10 }, limits: { maxNodes: 5 },
  nodes: [
    { id: 'a', type: 't.add', version: 2, config: { x: 1, y: 'two', z: '42', flag: true, deep: { k: [1, 2] }, code: 'line1\nline2 `tick`' }, needs: { net: ['api.test'] }, cache: { ttlSec: 5 }, timeoutMs: 1000, sanitize: true, executor: 'quickjs', retry: { max: 1, backoff: 'fixed', delayMs: 1 } },
    { id: 'b', type: 'std.log', version: 1, config: { 'odd key': 1 } },
  ],
  edges: [{ from: 'a.out', to: 'b.in' }, { from: 'b.out', to: 'a.in', kind: 'loop' }, { from: 'a.error', to: 'b.err', kind: 'error' }],
  layout: { nodes: { a: { x: 1, y: 2 } } },
};

describe('FDL 1', () => {
  it('round-trips the node types a flow carries', () => {
    const withModules: Flow = {
      ...flow,
      modules: { 'custom.triple': { manifest: { type: 'custom.triple', version: 1, inputs: { in: 'number' }, outputs: { out: 'number' } }, code: 'export default defineNode({\n  run(i) { return { out: i.in * 3 }; }\n}); // `tick` "q"' } },
    };
    const text = serializeFlow(withModules);
    expect(text).toContain('module custom.triple ');
    const r = parseFlowFdl(text, { strict: true });
    expect(r.diagnostics).toEqual([]);
    expect(r.flow).toEqual(withModules);
    expect(serializeFlow(r.flow)).toBe(text);
  });

  it('warns on a module line that lacks its manifest or code', () => {
    const r = parseFlowFdl('#fdl 1\nflow "X"\nmodule custom.a code="x"\n');
    expect(r.diagnostics.map((d) => d.code)).toContain('invalid-module');
    expect(r.flow.modules).toBeUndefined();
  });

  it('round-trips every field of the flow model', () => {
    const text = serializeFlow(flow);
    const r = parseFlowFdl(text, { strict: true });
    expect(r.diagnostics).toEqual([]);
    expect(r.flow).toEqual(flow);
    expect(validateFlow(r.flow).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('format is idempotent and keeps comments', () => {
    const src = `#fdl 1\n# top\nflow "F"\n\n# first\na(t.add) x=1\nb(t.add)\n\nb.out -> a.in\na.out -> b.in\n`;
    const f = formatFlowFdl(src);
    expect(f.ok).toBe(true);
    expect(f.text).toContain('# first\na(t.add) x=1');
    expect(f.text.indexOf('a.out -> b.in')).toBeLessThan(f.text.indexOf('b.out -> a.in'));
    expect(formatFlowFdl(f.text).changed).toBe(false);
  });

  it('rejects unsupported and future versions with a pointer', () => {
    expect(parseFlowFdl('#fdl 0\nflow "x"\n').diagnostics[0]).toMatchObject({ code: 'legacy-version', severity: 'error' });
    expect(parseFlowFdl('#fdl 9\n').diagnostics[0]).toMatchObject({ code: 'unsupported-version' });
  });

  it('reports bad lines, duplicates and dangling edges with positions', () => {
    const r = parseFlowFdl('#fdl 1\nflow "x"\na(t)\na(t)\na.out -> ghost.in\na.out -> ghost.in\nwhat is this\n');
    expect(r.diagnostics.map((d) => d.code).sort()).toEqual(['duplicate-edge', 'duplicate-node-id', 'edge-missing-node', 'edge-missing-node', 'unknown-statement']);
    expect(r.diagnostics.find((d) => d.code === 'unknown-statement')).toMatchObject({ line: 7, column: 1 });
  });

  it('warnings become errors in strict mode', () => {
    expect(parseFlowFdl('#fdl 1\nflow "x"\nzzz\n', { strict: true }).ok).toBe(false);
    expect(parseFlowFdl('#fdl 1\nflow "x"\nzzz\n').ok).toBe(true);
  });

  it('round-trips a std.code node with typed ports, multi-line source and a needs.net host list', () => {
    const code: Flow = { format: 'initfinity.flow/1', id: 'f', name: 'f', edges: [], nodes: [{ id: 'c', type: 'std.code', version: 1, needs: { net: ['api.test'] }, config: { inputs: ['x:number'], outputs: ['s:string'], source: 'const r = await ctx.fetch("https://api.test/");\nreturn { s: await r.text() };' } }] };
    const text = serializeFlow(code);
    expect(text).toContain('$needs=`{"net":["api.test"]}`');
    const back = parseFlowFdl(text);
    expect(back.diagnostics).toEqual([]);
    expect(back.flow?.nodes).toEqual(code.nodes);
  });
});
