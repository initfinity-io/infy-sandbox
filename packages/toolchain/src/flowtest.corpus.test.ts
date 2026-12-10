// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Flow } from '@initfinity/flow-schema';
import { compile, type Clock, type Host, type HostInfo, type Invocation, type Json, type Outcome } from '@initfinity/runtime';
import { fixtureRegistry } from '@initfinity/runtime-testing';
import { memoryFs } from './fs.js';
import { createTest, evalTask, runTestFile, updateTestFile } from './flowtest.js';
import { applyPatch } from './patch.js';

/** The `flow-tests` corpus area, run through the stored-test commands. */
const DIR = join(__dirname, '../../runtime/corpus/flow-tests');
const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const clock: Clock = { now: () => 5, sleep: async () => true };
const host = (kind = 'now'): Host => ({ clock, execute: async (inv: Invocation): Promise<Outcome> => {
  const t = inv.node.type;
  if (t === 't.const') return { kind: 'completed', outputs: { out: inv.node.config.value as Json } };
  if (t === 't.add') { if (inv.node.id === 'add' && kind !== 'now') await inv.effects.call(kind, () => 'x'); else if (kind === 'now') await inv.effects.call('now', () => 'x'); return { kind: 'completed', outputs: { out: Number(inv.inputs.in) + Number(inv.node.config.by) } }; }
  if (t === 't.now') return { kind: 'completed', outputs: { out: await inv.effects.now() } };
  return { kind: 'completed', outputs: { out: (inv.inputs.in ?? null) as Json } };
} });
const plan = (f: unknown) => { const r = compile(f, fixtureRegistry(), HOST); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); return r.plan!; };

interface Case { title: string; host: { command: string; flowPatch?: never[]; samePlan?: boolean; assertions?: Array<{ path: string; equals: Json }>; mocks?: Array<{ node: string; output: Record<string, Json> }>; update?: boolean; confirm?: boolean; divergeAt?: string; logDiffers?: string[]; scorer?: string }; expect: Record<string, any> }
const P = 'a.test.json';

describe('flow-tests corpus', () => {
  for (const name of readdirSync(DIR)) {
    const c = JSON.parse(readFileSync(join(DIR, name, 'case.json'), 'utf8')) as Case;
    const flow = JSON.parse(readFileSync(join(DIR, name, 'flow.json'), 'utf8')) as Flow;
    it(`${name}: ${c.title}`, async () => {
      const e = c.expect, h = c.host;
      const fs = memoryFs({});
      const base = plan(flow);
      const edited = plan(applyPatch(flow, h.flowPatch ?? []));
      if (h.command === 'eval') {
        const r = await evalTask({ plan: base, host: host(), expected: { 'add.out': 2 }, scorer: h.scorer as 'exact' });
        expect(r.score).toBe(1);
        return;
      }
      await createTest({ fs, path: P, plan: base, host: host(), mocks: h.mocks });
      if (h.update) {
        const r = await updateTestFile({ fs, path: P, plan: edited, host: host(), confirm: () => h.confirm === true });
        expect(r).toEqual({ updated: e.updated, prompted: e.prompted });
        return;
      }
      if (h.logDiffers?.includes('order')) {
        const file = JSON.parse((await fs.read(P))!); file.recording.shape.reverse(); await fs.write(P, JSON.stringify(file));
      } else if (h.logDiffers) {
        const file = JSON.parse((await fs.read(P))!); file.recording.events = file.recording.events.map((ev: object) => ({ ...ev, at: 99999, by: 'other', durationMs: 7 })); await fs.write(P, JSON.stringify(file));
      }
      if (h.samePlan) { const file = JSON.parse((await fs.read(P))!); file.recording.planHash = edited.hash; await fs.write(P, JSON.stringify(file)); }
      const r = (await runTestFile({ fs, path: P, plan: edited, host: host(h.divergeAt ? 'fetch' : 'now'), assertions: h.assertions }))!;
      if ('testResult' in e) expect(r.result).toBe(e.testResult);
      if (e.liveEffects !== undefined) expect(r.liveEffects).toBe(e.liveEffects);
      if (e.assertionFailed) expect(r.assertionFailed).toBe(e.assertionFailed);
      if (e.firstDifference?.kind) expect(r.firstDifference?.kind).toBe(e.firstDifference.kind);
      if (e.firstDifference?.activation) expect(r.firstDifference?.activation).toBe(e.firstDifference.activation);
      if (e.error) expect(r.error?.slug).toBe(e.error.slug);
      if (e.diagnostics) expect(r.diagnostics.map((d) => d.code)).toEqual(e.diagnostics.map((d: { code: string }) => d.code));
      if (e.report) expect(r.report.substitutions).toEqual(e.report.substitutions);
    });
  }
});
