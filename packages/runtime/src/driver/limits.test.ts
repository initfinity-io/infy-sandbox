// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, hashJson, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { fixtureHost } from '../testing/driver-host.js';
import { startRun } from './index.js';

const CORPUS = join(__dirname, '../../corpus');
const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const load = (area: string, name: string) => ({
  flow: JSON.parse(readFileSync(join(CORPUS, area, name, 'flow.json'), 'utf8')),
  c: JSON.parse(readFileSync(join(CORPUS, area, name, 'case.json'), 'utf8')) as { host?: { limits?: object; permissionsRun2?: unknown }; expect: Record<string, any> },
});
const plan = (flow: object, host: HostInfo = HOST) => { const r = compile(flow, fixtureRegistry(), host); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); return r.plan!; };

describe('output limits', () => {
  it('port-output-truncated: an oversize port becomes a marker with IF3007', async () => {
    const { flow, c } = load('limits', 'port-output-truncated');
    const r = await startRun(plan(flow), fixtureHost()).done;
    expect(r.status).toBe('succeeded');
    expect(r.state.outputs['p.out']).toEqual(c.expect.outputs['p.out']);
    expect(r.diagnostics).toMatchObject([{ code: 'IF3007', severity: 'warning', location: 'b.out' }]);
  });

  it('run-output-limit: bytes held across the run over the cap fail with output-limit (IF3003)', async () => {
    const { flow, c } = load('limits', 'run-output-limit');
    const r = await startRun(plan(flow), fixtureHost(), { limits: c.host!.limits as never }).done;
    expect(r.status).toBe('failed');
    expect(r.error).toMatchObject(c.expect.error);
  });

  it('a resumed run counts the bytes already held', async () => {
    const { flow, c } = load('limits', 'run-output-limit');
    const p = plan(flow);
    const first = await startRun(p, fixtureHost(), { limits: { runBytes: 100_000_000 } }).done;
    expect(first.status).toBe('succeeded');
    const cut = first.events.filter((e) => e.type !== 'RunFinished');
    const again = await startRun(p, fixtureHost(), { log: cut, limits: c.host!.limits as never }).done;
    expect(again.status).toBe('succeeded');
  });
});

describe('error port is data', () => {
  it('error-port-is-data: a truthy output named error without an error edge does not fail the node', async () => {
    const { flow, c } = load('errors', 'error-port-is-data');
    const r = await startRun(plan(flow), fixtureHost()).done;
    expect(r.status).toBe('succeeded');
    for (const [k, v] of Object.entries(c.expect.outputs)) expect(r.state.outputs[k]).toEqual(v);
  });
});

describe('plan hash and declaration', () => {
  it('trigger-changes-flow-hash-not-plan-hash: a trigger changes the flow hash and declaration, not the plan hash', () => {
    const { flow, c } = load('triggers', 'trigger-changes-flow-hash-not-plan-hash');
    const patched = { ...flow, triggers: [{ id: 't1', kind: 'webhook', config: { method: 'POST', path: '/in' } }] };
    const [a, b] = [plan(flow), plan(patched)];
    expect(hashJson(flow)).not.toBe(hashJson(patched));
    expect(b.declaration.triggers).toEqual(c.expect.declaration.triggers);
    expect(b.hash).toBe(a.hash);
  });

  it('permission-boundary: a host that does not grant the node needs makes the flow not runnable (IF1201)', () => {
    const { flow, c } = load('cache', 'permission-boundary');
    expect(compile(flow, fixtureRegistry(), HOST).plan).toBeDefined();
    const narrow: HostInfo = { ...HOST, permissions: { ...HOST.permissions, net: false, secrets: false } };
    const r = compile(flow, fixtureRegistry(), narrow);
    expect(r.plan).toBeUndefined();
    expect(r.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining(c.expect.diagnostics[0])]));
  });
});

describe('subflow ranges', () => {
  for (const [area, name] of [['diagnostics', 'range-without-lock'], ['contracts', 'run-never-resolves-range']] as const) {
    it(`${name}: a range with no lock entry fails compile with IF1311`, () => {
      const { flow } = load(area, name);
      const withRange = area === 'contracts' ? { ...flow, nodes: [...flow.nodes, { id: 'sub', type: 't.sub', version: 1, config: { ref: { name: 'summarize', range: '^1.0.0' } } }], edges: flow.edges } : flow;
      const r = compile(withRange, fixtureRegistry(), { ...HOST, lock: {} });
      expect(r.plan).toBeUndefined();
      expect(r.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'IF1311', severity: 'error' })]));
    });
  }
});
