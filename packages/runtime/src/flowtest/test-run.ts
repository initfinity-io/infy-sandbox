// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { startRun, type Host, type Invocation, type Logged, type Outcome } from '../driver/index.js';
import type { Json } from '../events/index.js';
import type { Plan } from '../plan/index.js';
import type { TraceRecord } from '../trace/index.js';

/** A test is a recorded log plus the plan it was recorded against. */
export interface Recording { planHash: string; events: Logged[]; outputs: Record<string, Json>; shape: ShapeEntry[] }
export interface ShapeEntry { activation: string; status: string; cached?: boolean; attempts?: number }
export interface Assertion { path: string; equals: Json }
export interface Mock { node: string; output: { [port: string]: Json | undefined } }

export interface TestOptions { assertions?: Assertion[]; mocks?: Mock[] }

export interface Difference { kind: 'output' | 'trace-shape' | 'divergence'; activation?: string; expected?: unknown; actual?: unknown }
export interface TestResult {
  result: 'pass' | 'fail' | 'review';
  firstDifference?: Difference;
  assertionFailed?: string;
  diagnostics: Array<{ code: string; slug: string; message: string }>;
  error?: { slug: string; code: string };
  /** Effects the replay performed beyond the recorded ones; always 0 on a pass. */
  liveEffects: number;
  report: { substitutions: string[] };
}

/** Retry markers come from NodeRetried events: a replay re-opens an attempt without it being a retry. */
const shapeOf = (trace: readonly TraceRecord[], events: readonly Logged[]): ShapeEntry[] => trace.map((t) => {
  const retries = events.filter((e) => e.type === 'NodeRetried' && e.activation === t.activation).length;
  return { activation: t.activation, status: t.status === 'replayed' ? 'succeeded' : t.status, ...(t.cached ? { cached: true } : {}), ...(retries > 0 ? { attempts: retries + 1 } : {}) };
});

/** What a replay may do with an attempt that was open when the log ended. */
const cut = (events: readonly Logged[]): Logged[] => events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'NodeFailed' && e.type !== 'RunFinished');

const withMocks = (host: Host, mocks: Mock[] = []): Host => mocks.length === 0 ? host : {
  ...host,
  execute: (inv: Invocation): Promise<Outcome> => {
    const m = mocks.find((x) => x.node === inv.node.id);
    return m ? Promise.resolve({ kind: 'completed', outputs: m.output }) : host.execute(inv);
  },
};

/** Run live and keep what a later test compares against. Use the same `mocks` when testing. */
export async function record(plan: Plan, host: Host, o: Pick<TestOptions, 'mocks'> & { inputs?: Record<string, Json> } = {}): Promise<Recording> {
  const r = await startRun(plan, withMocks(host, o.mocks), o.inputs ? { inputs: o.inputs } : {}).done;
  return { planHash: plan.hash, events: r.events, outputs: r.state.outputs as Record<string, Json>, shape: shapeOf(r.trace, r.events) };
}

/** `$.node.port` or `$.node.port.deeper.path`: the output key is the first two segments. */
export function readPath(outputs: Record<string, Json>, path: string): Json | undefined {
  const [, node, port, ...rest] = path.split('.');
  let v: Json | undefined = outputs[`${node}.${port}`];
  for (const k of rest) v = v !== null && typeof v === 'object' ? (v as Record<string, Json>)[k] : undefined;
  return v;
}

/**
 * Replays the recording against the current plan with every effect served from the log, then compares
 * outputs and trace shape. Never re-executes a diverged activation.
 */
export async function runTest(plan: Plan, host: Host, rec: Recording, o: TestOptions = {}): Promise<TestResult> {
  const base: TestResult = { result: 'pass', diagnostics: [], liveEffects: 0, report: { substitutions: (o.mocks ?? []).map((m) => m.node) } };
  if (rec.planHash !== plan.hash) {
    return { ...base, result: 'review', diagnostics: [{ code: 'IF4001', slug: 'test-plan-changed', message: 'The flow changed since this test was recorded; review the difference and update it.' }] };
  }
  const r = await startRun(plan, withMocks(host, o.mocks), { log: cut(rec.events) }).done;
  const recorded = rec.events.filter((e) => e.type === 'EffectRecorded').length;
  const liveEffects = Math.max(0, r.events.filter((e) => e.type === 'EffectRecorded').length - recorded);
  const out = { ...base, liveEffects };
  if (r.error?.slug === 'replay-divergence') {
    const failed = r.events.find((e) => e.type === 'NodeFailed' && (e.error as { slug: string }).slug === 'replay-divergence');
    return { ...out, result: 'fail', error: { slug: r.error.slug, code: r.error.code }, firstDifference: { kind: 'divergence', activation: failed && 'activation' in failed ? failed.activation : undefined } };
  }
  const shape = shapeOf(r.trace, r.events);
  for (let i = 0; i < Math.max(shape.length, rec.shape.length); i++) {
    if (JSON.stringify(shape[i]) !== JSON.stringify(rec.shape[i])) {
      return { ...out, result: 'fail', firstDifference: { kind: 'trace-shape', activation: (rec.shape[i] ?? shape[i])?.activation, expected: rec.shape[i], actual: shape[i] } };
    }
  }
  const keys = [...new Set([...Object.keys(rec.outputs), ...Object.keys(r.state.outputs)])].sort();
  for (const k of keys) {
    const actual = (r.state.outputs as Record<string, Json>)[k];
    if (JSON.stringify(actual) !== JSON.stringify(rec.outputs[k])) {
      return { ...out, result: 'fail', firstDifference: { kind: 'output', activation: k, expected: rec.outputs[k], actual } };
    }
  }
  for (const a of o.assertions ?? []) {
    if (JSON.stringify(readPath(r.state.outputs as Record<string, Json>, a.path)) !== JSON.stringify(a.equals)) {
      return { ...out, result: 'fail', assertionFailed: `${a.path} == ${JSON.stringify(a.equals)}` };
    }
  }
  return out;
}

/** `infy test --update`: the new recording replaces the old one only after the user confirms. */
export async function updateRecording(current: Recording, fresh: Recording, confirm: () => boolean | Promise<boolean>): Promise<{ recording: Recording; updated: boolean; prompted: boolean }> {
  const changed = JSON.stringify([current.planHash, current.outputs, current.shape]) !== JSON.stringify([fresh.planHash, fresh.outputs, fresh.shape]);
  if (!changed) return { recording: current, updated: false, prompted: false };
  const ok = await confirm();
  return { recording: ok ? fresh : current, updated: ok, prompted: true };
}
