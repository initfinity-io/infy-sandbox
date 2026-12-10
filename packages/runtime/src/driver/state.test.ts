// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { memoryBlobs } from '../state/index.js';
import { fixtureHost } from '../testing/driver-host.js';
import { startRun } from './index.js';

const CORPUS = join(__dirname, '../../corpus');
const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const load = (area: string, name: string) => {
  const dir = join(CORPUS, area, name);
  const flow = JSON.parse(readFileSync(join(dir, 'flow.json'), 'utf8')) as object;
  const r = compile(flow, fixtureRegistry(), HOST);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { plan: r.plan!, c: JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as { host?: { limits?: Record<string, number> }; expect: { error?: Record<string, string> } } };
};

describe('run state', () => {
  it('shared-run-state: two nodes see the same state', async () => {
    const { plan } = load('state', 'shared-run-state');
    const r = await startRun(plan, fixtureHost()).done;
    expect(r.state.outputs).toMatchObject({ 'a.out': 1, 'b.out': 2 });
    expect(r.events.filter((e) => e.type === 'StateWritten')).toHaveLength(2);
  });

  it('resume-restores-state: state written before a suspend is back after resume', async () => {
    const { plan } = load('state', 'resume-restores-state');
    const first = await startRun(plan, fixtureHost()).done;
    expect(first.status).toBe('suspended');
    const second = await startRun(plan, fixtureHost(), { log: first.events, answer: { activation: 'ask@0.0', answer: 0 } }).done;
    expect(second.status).toBe('succeeded');
    expect(second.state.outputs).toMatchObject({ 'a.out': 1, 'b.out': 2 });
  });

  it('state-carries-taint: reading tainted state taints the reader', async () => {
    const { plan } = load('taint', 'state-carries-taint');
    const r = await startRun(plan, fixtureHost(), { limits: { interactive: false } }).done;
    expect(r.status).toBe('failed');
    expect(r.error).toMatchObject({ node: 'x', slug: 'taint-blocked', code: 'IF3501' });
    expect(r.events.find((e) => e.type === 'StateWritten')).toMatchObject({ labels: ['llm'] });
  });
});

describe('blobs', () => {
  it('blob-limit: passing the budget fails with IF3004', async () => {
    const { plan, c } = load('blobs', 'blob-limit');
    const r = await startRun(plan, fixtureHost(), { limits: c.host!.limits }).done;
    expect(r.status).toBe('failed');
    expect(r.error).toMatchObject(c.expect.error!);
  });

  it('dedupe: equal bytes are stored once', async () => {
    const { plan } = load('blobs', 'dedupe');
    const blobs = memoryBlobs();
    const host = { ...fixtureHost(), blobs };
    const r = await startRun(plan, host).done;
    expect(r.status).toBe('succeeded');
    expect(blobs.count()).toBe(1);
    expect(r.state.outputs['a.out']).toEqual(r.state.outputs['b.out']);
  });

  it('shared-limits: parent and child draw on one budget', async () => {
    const { plan, c } = load('subflows', 'shared-limits');
    const r = await startRun(plan, fixtureHost(), { limits: c.host!.limits }).done;
    expect(r.status).toBe('failed');
    expect(r.error).toMatchObject({ node: 's', slug: 'subflow-failed' });
    expect(r.state.acts['s@0.0']?.child?.state.acts['b@0.0']?.status).toBe('failed');
  });

  it('resume-moves-no-bytes: events hold handles, not bytes', async () => {
    const { plan } = load('blobs', 'resume-moves-no-bytes');
    const first = await startRun(plan, fixtureHost()).done;
    const second = await startRun(plan, fixtureHost(), { log: first.events, answer: { activation: 'ask@0.0', answer: 1 } }).done;
    expect(second.status).toBe('succeeded');
    expect(JSON.stringify(second.events).length).toBeLessThan(5000);
    expect(JSON.stringify(first.events)).toContain('$blob');
  });
});
