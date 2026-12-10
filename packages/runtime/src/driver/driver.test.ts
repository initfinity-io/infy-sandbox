// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { BEHAVIORS } from '../testing/fixture-nodes.js';
import { testClock } from '../testing/test-clock.js';
import { startRun, type CacheEntry, type Host, type Invocation, type Outcome } from './index.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const flowOf = (nodes: object[], edges: object[] = []) => ({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: nodes.map((n) => ({ version: 1, config: {}, ...n })), edges });
const plan = (f: object) => { const r = compile(f, fixtureRegistry(), HOST); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); return r.plan!; };
const sleepForever = (inv: Invocation) => new Promise<Outcome>(() => { void inv; });

function hostWith(clock = testClock(), custom?: (inv: Invocation) => Promise<Outcome> | undefined, cache?: Host['cache']): Host {
  return {
    clock, cache,
    execute: async (inv) => {
      const own = custom?.(inv);
      if (own) return own;
      return { kind: 'completed', outputs: BEHAVIORS[inv.node.type.slice(2)]!(inv.inputs, inv.node.config) };
    },
  };
}

describe('driver', () => {
  it('runs a flow and logs events with seq and runId', async () => {
    const p = plan(flowOf([{ id: 'a', type: 't.const', config: { value: 1 } }, { id: 'b', type: 't.add', config: { by: 2 } }], [{ from: 'a.out', to: 'b.in' }]));
    const r = await startRun(p, hostWith()).done;
    expect(r.status).toBe('succeeded');
    expect(r.state.outputs['b.out']).toBe(3);
    expect(r.events.map((e) => e.seq)).toEqual(r.events.map((_, i) => i));
    expect(r.events.every((e) => e.runId === 'run')).toBe(true);
  });

  it('fails a node that outlives its timeout, then retries it', async () => {
    const clock = testClock();
    const f = flowOf([{ id: 'h', type: 't.hang', timeoutMs: 100, retry: { max: 1, backoff: 'fixed', delayMs: 500 } }]);
    let calls = 0;
    const p = plan(f);
    const run = startRun(p, hostWith(clock, (inv) => (++calls === 1 ? sleepForever(inv) : Promise.resolve({ kind: 'completed', outputs: { out: 1 } }))));
    await clock.advance(100);
    await clock.advance(1000);
    const r = await run.done;
    expect(r.status).toBe('succeeded');
    expect(r.events.some((e) => e.type === 'NodeFailed' && e.error.slug === 'timeout')).toBe(true);
    expect(r.events.some((e) => e.type === 'NodeRetried' && e.code === 'timeout')).toBe(true);
  });

  it('signals cancel, then force-stops a node that ignores it after the grace period', async () => {
    const clock = testClock();
    const p = plan(flowOf([{ id: 'h', type: 't.hang' }]));
    const run = startRun(p, hostWith(clock, sleepForever));
    await clock.advance(10);
    run.cancel();
    await clock.advance(4999);
    expect(run.answer('h@0.0', 1).ok).toBe(false);
    await clock.advance(1);
    const r = await run.done;
    expect(r.status).toBe('canceled');
    expect(r.events.find((e) => e.type === 'NodeCanceled')).toMatchObject({ forced: true });
  });

  it('a node that honors the signal is canceled without force', async () => {
    const clock = testClock();
    const p = plan(flowOf([{ id: 'h', type: 't.hang' }]));
    const run = startRun(p, hostWith(clock, (inv) => new Promise<Outcome>((_, reject) => inv.signal.addEventListener('abort', () => reject(new Error('aborted'))))));
    await clock.advance(10);
    run.cancel();
    await clock.advance(1);
    const r = await run.done;
    expect(r.events.find((e) => e.type === 'NodeCanceled')).toMatchObject({ forced: false });
  });

  it('ends failed with run-timeout when the run outlives its limit', async () => {
    const clock = testClock();
    const p = plan(flowOf([{ id: 'h', type: 't.hang' }]));
    const run = startRun(p, hostWith(clock, (inv) => new Promise<Outcome>((_, rej) => inv.signal.addEventListener('abort', () => rej(new Error('x'))))), { runTimeoutMs: 1000 });
    await clock.advance(1000);
    await clock.advance(1);
    const r = await run.done;
    expect(r.status).toBe('failed');
    expect(r.error).toMatchObject({ slug: 'run-timeout', code: 'IF3006' });
  });

  describe('suspend and resume', () => {
    const f = flowOf([{ id: 'seed', type: 't.const', config: { value: 7 } }, { id: 'a', type: 't.approve', config: { title: 'ok?' } }, { id: 'p', type: 't.pass' }], [{ from: 'seed.out', to: 'a.in' }, { from: 'a.approved', to: 'p.in' }]);
    const ask = (inv: Invocation): Promise<Outcome> | undefined => (inv.node.type === 't.approve' ? Promise.resolve({ kind: 'suspended', suspend: { kind: 'approve', prompt: { title: 'ok?' } } }) : undefined);

    it('suspends with awaiting, rejects invalid answers with IF4301 and resumes from the log', async () => {
      const p = plan(f);
      const clock = testClock();
      const first = startRun(p, hostWith(clock, ask));
      const a = await first.done;
      expect(a).toMatchObject({ status: 'suspended', awaiting: ['a@0.0'] });
      await expect(startRun(p, hostWith(clock, ask), { log: a.events, answer: { activation: 'a@0.0', answer: 'maybe' } }).done).resolves.toMatchObject({ status: 'suspended', error: { code: 'IF4301' } });
      const second = await startRun(p, hostWith(clock, ask), { log: a.events, answer: { activation: 'a@0.0', answer: 'approve', by: 'me' } }).done;
      expect(second.status).toBe('succeeded');
      expect(second.state.outputs['p.out']).toBe(7);
    });

    it('an answer after the deadline loses to the timeout', async () => {
      const g = flowOf([{ id: 'seed', type: 't.const', config: { value: 7 } }, { id: 'a', type: 't.approve', config: { title: 't', timeoutSec: 10 } }, { id: 'p', type: 't.pass' }], [{ from: 'seed.out', to: 'a.in' }, { from: 'a.timeout', to: 'p.in' }]);
      const p = plan(g);
      const clock = testClock();
      const a = await startRun(p, hostWith(clock, (inv) => (inv.node.type === 't.approve' ? Promise.resolve({ kind: 'suspended', suspend: { kind: 'approve', timeout: { ms: 10_000, outputs: { timeout: 7 } } } }) : undefined))).done;
      await clock.advance(11_000);
      const r = await startRun(p, hostWith(clock, ask), { log: a.events, answer: { activation: 'a@0.0', answer: 'approve' } }).done;
      expect(r.resumeError).toMatchObject({ code: 'IF4302' });
      expect(r.status).toBe('succeeded');
    });
  });

  describe('effects', () => {
    const f = flowOf([{ id: 'n', type: 't.now' }]);
    const exec = (inv: Invocation): Promise<Outcome> => inv.effects.now().then((v) => ({ kind: 'completed', outputs: { out: v } }));

    it('records now and replays the same value without the clock', async () => {
      const p = plan(f);
      const clock = testClock(1234);
      const first = await startRun(p, hostWith(clock, exec)).done;
      expect(first.events.filter((e) => e.type === 'EffectRecorded')).toMatchObject([{ kind: 'now', value: 1234, index: 0 }]);
      // Crash right after the effect: drop the completion and run the attempt again on a different clock.
      const cut = first.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished');
      const later = await startRun(p, hostWith(testClock(999_999), exec), { log: cut }).done;
      expect(later.state.outputs['n.out']).toBe(1234);
      expect(later.events.filter((e) => e.type === 'EffectRecorded')).toHaveLength(1);
    });

    it('random is seeded and recorded', async () => {
      const p = plan(flowOf([{ id: 'n', type: 't.now' }]));
      const rnd = (inv: Invocation): Promise<Outcome> => inv.effects.random().then((v) => ({ kind: 'completed', outputs: { out: v } }));
      const a = await startRun(p, hostWith(testClock(), rnd), { seed: 5 }).done;
      const b = await startRun(p, hostWith(testClock(), rnd), { seed: 5 }).done;
      expect(a.state.outputs['n.out']).toBe(b.state.outputs['n.out']);
    });

    it('a fresh run draws its own seed, and a replay of its log repeats it', async () => {
      const p = plan(flowOf([{ id: 'n', type: 't.now' }]));
      const rnd = (inv: Invocation): Promise<Outcome> => inv.effects.random().then((v) => ({ kind: 'completed', outputs: { out: v } }));
      const runs = await Promise.all([1, 2, 3].map(() => startRun(p, hostWith(testClock(), rnd)).done));
      expect(new Set(runs.map((r) => r.state.outputs['n.out'])).size).toBe(3);
      const again = await startRun(p, hostWith(testClock(), rnd), { log: runs[0]!.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished') as never }).done;
      expect(again.state.outputs['n.out']).toBe(runs[0]!.state.outputs['n.out']);
    });

    it('a call that differs from the recorded one fails with replay-divergence (IF4101)', async () => {
      const p = plan(f);
      const first = await startRun(p, hostWith(testClock(1), exec)).done;
      const cut = first.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished');
      const flaky = (inv: Invocation): Promise<Outcome> => inv.effects.call('fetch', () => 'x').then(() => ({ kind: 'completed', outputs: { out: 1 } }));
      const r = await startRun(p, hostWith(testClock(), flaky), { log: cut }).done;
      expect(r.status).toBe('failed');
      expect(r.error).toMatchObject({ slug: 'replay-divergence', code: 'IF4101', node: 'n' });
    });

    it('fetch results taint the output with http', async () => {
      const p = plan(flowOf([{ id: 'n', type: 't.now' }]));
      const r = await startRun(p, hostWith(testClock(), (inv) => inv.effects.call('fetch', () => 'body').then((v) => ({ kind: 'completed', outputs: { out: v } })))).done;
      expect(r.state.acts['n@0.0']?.taint?.labels).toEqual(['http']);
    });
  });

  it('stores and reuses cache entries, treating a corrupted entry as a miss', async () => {
    const store = new Map<string, CacheEntry>();
    const cache = { get: (k: string) => store.get(k), set: (k: string, e: CacheEntry) => void store.set(k, e) };
    const p = plan(flowOf([{ id: 's', type: 't.const', config: { value: 1 } }, { id: 'c', type: 't.cacheable', cache: true }], [{ from: 's.out', to: 'c.in' }]));
    let runs = 0;
    const counting = (inv: Invocation): Promise<Outcome> | undefined => (inv.node.type === 't.cacheable' ? (runs++, undefined) : undefined);
    await startRun(p, hostWith(testClock(), counting, cache)).done;
    const hit = await startRun(p, hostWith(testClock(), counting, cache)).done;
    expect(runs).toBe(1);
    expect(hit.events.some((e) => e.type === 'CacheHit')).toBe(true);
    for (const e of store.values()) e.outputs = { out: 'bad' };
    await startRun(p, hostWith(testClock(), counting, cache)).done;
    expect(runs).toBe(2);
  });
});

describe('resume of a finished run', () => {
  it('reports the recorded result and appends nothing', async () => {
    const p = plan(flowOf([{ id: 'a', type: 't.const', config: { value: 1 } }]));
    const first = await startRun(p, hostWith()).done;
    const again = await startRun(p, hostWith(), { log: first.events }).done;
    expect(again.status).toBe('succeeded');
    expect(again.events).toHaveLength(first.events.length);
  });
});
