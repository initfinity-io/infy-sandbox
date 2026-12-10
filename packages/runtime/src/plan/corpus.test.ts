// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from './compile.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import type { HostInfo } from './types.js';

const CORPUS = join(__dirname, '../../corpus');
const HOST: HostInfo = {
  executors: ['quickjs', 'inline'],
  permissions: { net: {}, fs: { read: ['*'], write: ['*'] }, env: [], exec: true, code: true, secrets: true, caps: [] },
};

/** Compile-level codes this module owns. Cases expecting other codes belong to later modules. */
const OWNED = new Set(['IF1001', 'IF1002', 'IF1003', 'IF1004', 'IF1005', 'IF1101', 'IF1102', 'IF1103', 'IF1201', 'IF1202', 'IF1301', 'IF1302', 'IF1303', 'IF1304', 'IF1305', 'IF1306', 'IF1308', 'IF1309', 'IF1310', 'IF1313']);

interface Case { expect?: { status?: string; diagnostics?: Array<{ code: string; severity?: string; path?: string; expected?: unknown; found?: unknown; fixes?: unknown[] }> }; host?: { permissions?: { net?: unknown } } }

const cases: Array<{ id: string; flow: unknown; c: Case }> = [];
for (const area of readdirSync(CORPUS)) {
  const dir = join(CORPUS, area);
  if (!statSync(dir).isDirectory()) continue;
  for (const name of readdirSync(dir)) {
    try {
      cases.push({ id: `${area}/${name}`, flow: JSON.parse(readFileSync(join(dir, name, 'flow.json'), 'utf8')), c: JSON.parse(readFileSync(join(dir, name, 'case.json'), 'utf8')) });
    } catch { /* case has no single flow.json */ }
  }
}

describe('compile against the corpus', () => {
  for (const { id, flow, c } of cases) {
    const wanted = c.expect?.diagnostics ?? [];
    if ((c.host as { runs?: number } | undefined)?.runs) continue;
    if (c.expect?.status !== 'not-runnable' || wanted.length === 0 || !wanted.every((d) => OWNED.has(d.code))) continue;
    it(id, () => {
      const host: HostInfo = c.host?.permissions?.net ? { ...HOST, permissions: { ...HOST.permissions, net: false } } : HOST;
      const { plan, diagnostics } = compile(flow, fixtureRegistry(), host);
      expect(plan).toBeUndefined();
      for (const w of wanted) {
        const hit = diagnostics.find((d) => d.code === w.code && (w.path === undefined || d.path === w.path));
        expect(hit, `${w.code} ${w.path ?? ''} in ${JSON.stringify(diagnostics.map((d) => [d.code, d.path]))}`).toBeDefined();
        if (w.severity) expect(hit!.severity).toBe(w.severity);
        if (w.expected !== undefined) expect(hit!.expected).toEqual(w.expected);
        if (w.found !== undefined) expect(hit!.found).toEqual(w.found);
        if (w.fixes) expect(hit!.fixes).toMatchObject(w.fixes);
      }
    });
  }
});

describe('compile accepts runnable corpus flows', () => {
  const registry = fixtureRegistry();
  for (const { id, flow, c } of cases) {
    const f = flow as { nodes?: Array<{ type: string; executor?: string }>; triggers?: unknown[] };
    if (c.expect?.status === 'not-runnable' || (c.host as { runs?: number } | undefined)?.runs) continue;
    if (!f.nodes?.every((n) => registry.resolve(n.type) && !n.executor)) continue;
    it(id, () => {
      const { plan, diagnostics } = compile(flow, registry, HOST);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(plan?.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    });
  }
});

describe('compile is order independent', () => {
  for (const { id, flow } of cases.filter((x) => x.id.startsWith('loops/'))) {
    it(id, () => {
      const f = flow as { nodes: unknown[]; edges: unknown[] };
      const a = compile(flow, fixtureRegistry(), HOST);
      const b = compile({ ...f, nodes: [...f.nodes].reverse(), edges: [...f.edges].reverse() }, fixtureRegistry(), HOST);
      const codes = (r: typeof a) => r.diagnostics.map((d) => d.code).sort();
      expect(codes(b)).toEqual(codes(a));
      if (a.plan && b.plan) expect(b.plan.nodes.map((n) => n.id)).toEqual(a.plan.nodes.map((n) => n.id));
    });
  }
});
