// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Flow } from '@initfinity/flow-schema';
import type { Json } from '../events/index.js';
import { createDispatcher, mapTriggerInput } from './index.js';

/** The `trigger-concurrency` corpus area. Runs are fakes that finish when the test says so. */
const DIR = join(__dirname, '../../corpus/trigger-concurrency');
interface Case { title: string; host: { fire: Array<{ trigger: string; payload: Json }>; limits?: { hostRunCap?: number } }; expect: { decisions?: string[]; runsCanceled?: number[]; runsStarted?: number; droppedReason?: string; startOrder?: number[]; completeEach?: boolean; diagnostics?: Array<{ code: string; severity: string }>; effectiveMax?: string } }

function harness(flow: Flow, hostRunCap?: number) {
  const started: number[] = [], canceled: number[] = [];
  const finishers: Array<() => void> = [];
  const d = createDispatcher({
    triggers: flow.triggers ?? [], hostRunCap, now: () => 0,
    start: (_t, payload) => {
      const n = ((payload as { i?: number } | null)?.i ?? started.length);
      started.push(n);
      let done!: () => void;
      const p = new Promise<void>((r) => { done = r; });
      finishers.push(done);
      return { cancel: () => { canceled.push(n); done(); }, done: p };
    },
  });
  return { d, started, canceled, finishers };
}

describe('trigger concurrency corpus', () => {
  for (const name of readdirSync(DIR)) {
    const c = JSON.parse(readFileSync(join(DIR, name, 'case.json'), 'utf8')) as Case;
    const flow = JSON.parse(readFileSync(join(DIR, name, 'flow.json'), 'utf8')) as Flow;
    it(`${name}: ${c.title}`, async () => {
      const h = harness(flow, c.host.limits?.hostRunCap);
      const got = c.host.fire.map((f) => h.d.fire(f.trigger, f.payload));
      const e = c.expect;
      if (e.decisions) expect(got.map((g) => g.decision)).toEqual(e.decisions);
      if (e.runsCanceled) expect(h.canceled).toEqual(e.runsCanceled);
      if (e.droppedReason) expect(got.find((g) => g.decision === 'dropped')).toMatchObject({ reason: e.droppedReason });
      if (e.runsStarted !== undefined) { await Promise.resolve(); expect(h.started.length).toBe(e.runsStarted); }
      if (e.completeEach) {
        for (let i = 0; i < 3; i++) { h.finishers[i]!(); await new Promise((r) => setTimeout(r, 0)); }
        expect(h.started).toEqual(e.startOrder);
      }
      if (e.diagnostics) for (const w of e.diagnostics) expect(h.d.diagnostics.some((x) => x.code === w.code && x.severity === w.severity)).toBe(true);
      if (e.effectiveMax === 'hostcap') expect(h.d.effectiveMax(flow.triggers![0]!.id)).toBe(c.host.limits!.hostRunCap);
    });
  }
  it('a dropped fire does not use up its idempotency key', () => {
    const flow = JSON.parse(readFileSync(join(DIR, 'idempotency-before-concurrency/flow.json'), 'utf8')) as Flow;
    const h = harness(flow);
    expect(h.d.fire('t1', { id: 'a' }).decision).toBe('started');
    expect(h.d.fire('t1', { id: 'a' }).decision).toBe('deduped');
    expect(h.d.fire('t1', { id: 'b' })).toMatchObject({ decision: 'dropped', reason: 'overflow' });
  });
});

describe('mapTriggerInput', () => {
  it('maps payload paths onto flow inputs and skips what is absent', () => {
    const t = { input: { who: '$.user.name', n: '$.count', gone: '$.nope' } };
    expect(mapTriggerInput(t, { user: { name: 'ada' }, count: 3 })).toEqual({ who: 'ada', n: 3 });
    expect(mapTriggerInput({}, { a: 1 })).toEqual({});
  });
});
