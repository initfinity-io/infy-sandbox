// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { fixtureHost } from '../testing/driver-host.js';
import { testClock } from '../testing/test-clock.js';
import { memoryBlobs } from '../state/index.js';
import { startRun } from './index.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const plan = (name: string) => { const f = JSON.parse(readFileSync(join(__dirname, '../../corpus/progress', name, 'flow.json'), 'utf8')); const r = compile(f, fixtureRegistry(), HOST); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); return r.plan!; };
const run = async (name: string) => {
  const clock = testClock();
  const h = startRun(plan(name), fixtureHost({ clock }));
  for (let i = 0; i < 200; i++) await clock.advance(10);
  return h.done;
};
const progress = (events: Array<{ type: string }>) => events.filter((e) => e.type === 'NodeProgress') as unknown as Array<{ at: number; fraction: number }>;

describe('progress and previews', () => {
  it('coalesces to at most 10 events per second and keeps the last value', async () => {
    const r = await run('coalesced-to-ten-per-second');
    const p = progress(r.events);
    expect(p.length).toBeGreaterThan(1);
    expect(p.length).toBeLessThanOrEqual(11);
    for (let i = 1; i < p.length; i++) expect(p[i]!.at - p[i - 1]!.at).toBeGreaterThanOrEqual(100);
    expect(p.at(-1)!.fraction).toBe(0.99);
    expect(r.status).toBe('succeeded');
    // The first run in the file also loads the sandbox, which can pass the default 5 s on a busy Windows runner.
  }, 30_000);

  it('keeps the last three previews and counts all six', async () => {
    const r = await run('previews-keep-last-three');
    expect(r.previews['p@0.0']).toHaveLength(3);
    expect(r.trace.find((t) => t.nodeId === 'p')?.previewCount).toBe(6);
    expect(r.trace.find((t) => t.nodeId === 'p')?.lastPreview?.mime).toBe('image/png');
    expect(r.events.filter((e) => e.type === 'NodePreview')).toHaveLength(6);
  });

  it('never changes status or output', async () => {
    const r = await run('progress-does-not-change-output');
    expect(r.status).toBe('succeeded');
    expect(r.state.outputs['after.out']).toBe(1);
  });

  it('a replay that emits different progress still matches', async () => {
    const clock = testClock();
    const p = plan('replay-ignores-progress');
    const first = await startRun(p, fixtureHost({ clock })).done;
    const cut = first.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished' && e.type !== 'NodeProgress');
    const again = await startRun(p, fixtureHost({ clock }), { log: cut }).done;
    expect(again.state.outputs).toEqual(first.state.outputs);
    expect(again.status).toBe('succeeded');
  });

  it('frees evicted preview bytes so many previews fit a small budget', async () => {
    const f = JSON.parse(readFileSync(join(__dirname, '../../corpus/progress/previews-keep-last-three/flow.json'), 'utf8'));
    f.nodes[1].config = { previews: 50 };
    const r = compile(f, fixtureRegistry(), HOST).plan!;
    const blobs = memoryBlobs(5);
    const clock = testClock();
    const res = await startRun(r, { ...fixtureHost({ clock }), blobs }).done;
    expect(res.status).toBe('succeeded');
    expect(blobs.count()).toBe(3);
  });

  it('keeps an evicted preview that run state still references', async () => {
    const f = JSON.parse(readFileSync(join(__dirname, '../../corpus/progress/previews-keep-last-three/flow.json'), 'utf8'));
    f.nodes[1].config = { previews: 5 };
    const r = compile(f, fixtureRegistry(), HOST).plan!;
    const blobs = memoryBlobs();
    const base = fixtureHost({ clock: testClock() });
    const host = { ...base, blobs, execute: async (inv: Parameters<typeof base.execute>[0]) => {
      if (inv.node.id !== 'p') return base.execute(inv);
      const first = await inv.blob.put(new Uint8Array([9, 9]), 'image/png');
      inv.state.set('keep', first as never);
      inv.preview(first);
      for (let i = 0; i < 4; i++) inv.preview(await inv.blob.put(new Uint8Array([i]), 'image/png'));
      return { kind: 'completed' as const, outputs: { out: 1 } };
    } };
    const first0 = { $blob: '', mime: 'image/png', size: 2 };
    const res = await startRun(r, { ...host, execute: async (inv: Parameters<typeof base.execute>[0]) => { const o = await host.execute(inv); if (inv.node.id === 'p') first0.$blob = String((inv.state.get('keep') as { $blob: string }).$blob); return o; } }).done;
    expect(res.status).toBe('succeeded');
    await expect(blobs.read(first0)).resolves.toEqual(new Uint8Array([9, 9]));
  });
});
