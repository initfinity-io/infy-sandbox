// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Diagnostic, Flow } from '@initfinity/flow-schema';
import { compile, hashJson } from '@initfinity/runtime';
import { fixtureRegistry } from '@initfinity/runtime-testing';
import { createBundle } from './bundle.js';
import { checkAgainst, contractOf, type Contract } from './contract.js';
import { mcpToolOf } from './mcp-tool.js';
import { applyPatch } from './patch.js';

/** The `contracts` corpus area: contract diffs, the MCP tool, and range resolution at build. */
const DIR = join(__dirname, '../../runtime/corpus/contracts');
interface Want { code?: string; severity?: string }
interface Case { title: string; host?: { command?: string; previous?: Contract; patch?: never[] }; expect: { check?: { breaking?: boolean; requiresMajor?: boolean; diagnostics?: Want[] }; diagnostics?: Want[]; mcpServe?: { exposed?: boolean; diagnostics?: Want[] } } }
const load = (name: string) => ({ c: JSON.parse(readFileSync(join(DIR, name, 'case.json'), 'utf8')) as Case, flow: JSON.parse(readFileSync(join(DIR, name, 'flow.json'), 'utf8')) as Flow });
const holds = (found: Diagnostic[], want: Want[]) => { for (const w of want) expect(found.some((d) => (!w.code || d.code === w.code) && (!w.severity || d.severity === w.severity)), JSON.stringify(found)).toBe(true); };
const registry = fixtureRegistry();

describe('contracts: check --against', () => {
  for (const name of readdirSync(DIR)) {
    const { c, flow } = load(name);
    if (!c.host?.command?.startsWith('check')) continue;
    it(`${name}: ${c.title}`, () => {
      const next = applyPatch(flow, c.host!.patch ?? []);
      const r = checkAgainst(c.host!.previous!, contractOf(next));
      const want = c.expect.check ?? {};
      if ('breaking' in want) expect(r.breaking).toBe(want.breaking);
      if ('requiresMajor' in want) expect(r.requiresMajor).toBe(want.requiresMajor);
      const diags = [...(want.diagnostics ?? []), ...(c.expect.diagnostics ?? [])];
      holds(r.diagnostics, diags);
      if (diags.length === 0 && c.expect.diagnostics) expect(r.diagnostics).toEqual([]);
    });
  }
});

describe('contracts: one declaration, three uses', () => {
  it('the MCP tool and the bundle carry the inputs the flow declares', () => {
    const { flow } = load('one-schema-three-uses');
    const tool = mcpToolOf(flow).tool!;
    const strip = (m: Record<string, unknown>) => Object.fromEntries(Object.entries(m).map(([k, v]) => { const { required: _r, ...rest } = v as Record<string, unknown>; return [k, rest]; }));
    expect(tool.inputSchema.properties).toEqual(strip(flow.inputs ?? {}));
    expect(createBundle(flow, registry).bundle!.flow.inputs).toEqual(flow.inputs);
  });
  it('a flow with no declarations is not served', () => {
    const { c, flow } = load('untyped-not-an-mcp-tool');
    const r = mcpToolOf(flow);
    expect(r.tool === undefined).toBe(c.expect.mcpServe!.exposed === false);
    holds(r.diagnostics, c.expect.mcpServe!.diagnostics ?? []);
  });
});

describe('contracts: a subflow range resolves at build, never at run', () => {
  const { flow } = load('range-resolves-at-build');
  const ranged = { ...flow, nodes: [...flow.nodes, { id: 'sub', type: 't.sub', version: 1, config: { ref: { name: 'summarize', range: '^1.0.0' } } }] } as unknown as Flow;
  const locked = hashJson({ name: 'summarize', version: '1.2.3' });
  it('records the lock entry in the bundle', () => {
    const r = createBundle(ranged, registry, { lock: { summarize: locked } });
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.bundle!.subflows).toEqual([{ ref: 'sub', hash: locked }]);
  });
  it('a range with no lock entry fails the bundle and the compile with IF1311', () => {
    expect(createBundle(ranged, registry).diagnostics.map((d) => d.code)).toEqual(['IF1311']);
    const host = { executors: ['quickjs'], permissions: { net: {}, fs: false as const, env: false as const, exec: true, code: true, secrets: true, caps: [] } };
    expect(compile(ranged, registry, host).diagnostics.map((d) => d.code)).toContain('IF1311');
  });
});
