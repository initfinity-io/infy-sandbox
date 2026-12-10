// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { checkV1 } from './check-v1.js';

const own = (model: string, extra = ''): string => `#fdl 1
flow "f"

src(std.const) value=ping
  ask(std.llm) userPrompt=hi ${model} apiKey=k baseUrl=http://localhost:1/v1
out(std.log)

src.out -> ask.in
ask.text -> out.in
${extra}`;

describe('check line mapping in FDL', () => {
  it('puts a node finding on the node line and its id', async () => {
    const r = await checkV1(own(''), '.fdl', false);
    const d = r.diagnostics.find((x) => x.code === 'IF1003');
    expect(d).toMatchObject({ nodeId: 'ask', line: 5, column: 3, endColumn: 6 });
  });

  it('puts an edge finding on the edge line', async () => {
    const r = await checkV1(own('model=m', 'bogus.out -> out.in\n'), '.fdl', false);
    const d = r.diagnostics.find((x) => x.path?.startsWith('/edges/'));
    expect(d).toBeDefined();
    expect(d!.line).toBe(10);
    expect(d!.column).toBe(1);
  });

  it('keeps line 1 for JSON, which has no node lines to point at', async () => {
    const flow = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'ask', type: 'std.llm', version: 1, config: { userPrompt: 'hi', apiKey: 'k' } }], edges: [] };
    const r = await checkV1(JSON.stringify(flow), '.json', false);
    expect(r.diagnostics.find((x) => x.code === 'IF1003')).toMatchObject({ line: 1, column: 1 });
  });
});
