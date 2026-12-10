// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { testClock } from '../testing/test-clock.js';
import { startRun, type Host, type Invocation, type Outcome } from './index.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const plan = (timeoutMs?: number) => {
  const f = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'm', type: 't.hang', version: 1, config: {}, ...(timeoutMs ? { timeoutMs } : {}) }], edges: [] };
  const r = compile(f, fixtureRegistry(), HOST);
  return r.plan!;
};
const host = (clock = testClock(), cancel: () => Promise<void> | void, honors: boolean): Host => ({
  clock,
  execute: (inv: Invocation) => new Promise<Outcome>((_, reject) => {
    inv.onCancel('mcp', cancel);
    if (honors) inv.signal.addEventListener('abort', () => reject(new Error('aborted')));
  }),
});
const delivered = (events: Array<{ type: string }>) => events.filter((e) => e.type === 'CancelDelivered') as unknown as Array<{ kind: string; ok: boolean; detail?: string }>;
const order = (events: Array<{ type: string }>) => events.map((e) => e.type).filter((t) => t === 'CancelDelivered' || t === 'NodeCanceled');

describe('cancel delivery', () => {
  it('sends the cancel and logs its outcome before the activation is canceled', async () => {
    const clock = testClock();
    let sent = 0;
    const run = startRun(plan(), host(clock, () => void sent++, true));
    await clock.advance(10);
    run.cancel();
    await clock.advance(1);
    const r = await run.done;
    expect(sent).toBe(1);
    expect(delivered(r.events)).toEqual([expect.objectContaining({ kind: 'mcp', ok: true })]);
    expect(order(r.events)).toEqual(['CancelDelivered', 'NodeCanceled']);
    expect(r.status).toBe('canceled');
  });

  it('a failing cancel is logged with its reason and does not stop the run from ending', async () => {
    const clock = testClock();
    const run = startRun(plan(), host(clock, () => { throw new Error('server gone'); }, true));
    await clock.advance(10);
    run.cancel();
    await clock.advance(1);
    const r = await run.done;
    expect(delivered(r.events)).toEqual([expect.objectContaining({ ok: false, detail: 'server gone' })]);
    expect(r.status).toBe('canceled');
  });

  it('a cancel that outlives the grace period is logged as expired and the node is force-stopped', async () => {
    const clock = testClock();
    const run = startRun(plan(), host(clock, () => new Promise<void>(() => undefined), false));
    await clock.advance(10);
    run.cancel();
    await clock.advance(5000);
    const r = await run.done;
    expect(delivered(r.events)).toEqual([expect.objectContaining({ ok: false, detail: 'grace-expired' })]);
    expect(r.events.find((e) => e.type === 'NodeCanceled')).toMatchObject({ forced: true });
  });

  it('a node timeout also sends the cancel', async () => {
    const clock = testClock();
    let sent = 0;
    const run = startRun(plan(100), host(clock, () => void sent++, true));
    await clock.advance(100);
    await clock.advance(1);
    const r = await run.done;
    expect(sent).toBe(1);
    expect(r.events.some((e) => e.type === 'NodeFailed' && e.error.slug === 'timeout')).toBe(true);
  });
});
