// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createRegistry } from './index.js';
import { HELLO_FLOW_JSON, testContext } from '../testing.js';

const reg = createRegistry();
const SUM = JSON.stringify({ format: 'initfinity.flow/1', id: 's', name: 's', inputs: { a: { type: 'number' }, b: { type: 'number' } }, nodes: [{ id: 's', type: 'std.math', version: 1, config: { op: 'add' } }], edges: [{ from: '$input.a', to: 's.a' }, { from: '$input.b', to: 's.b' }] });
const EVAL = (extra: object = {}) => JSON.stringify({ format: 'initfinity.eval/1', flow: 'sum.json', cases: [{ name: 'two plus three', inputs: { a: 2, b: 3 }, expected: { 's.out': 5 } }, { name: 'wrong on purpose', inputs: { a: 1, b: 1 }, expected: { 's.out': 3 } }], ...extra });
const go = async (argv: string[], files: Record<string, string>) => {
  const ctx = testContext(files);
  const r = await reg.run(['eval', ...argv], ctx);
  return { ...r, ctx, data: (r.envelope as { data?: any }).data };
};
const TRIPLE = JSON.stringify({
  format: 'initfinity.flow/1', id: 't', name: 't', inputs: { n: { type: 'number' } },
  modules: { 'custom.triple': { manifest: { type: 'custom.triple', version: 1, inputs: { in: { kind: 'number' } }, outputs: { out: { kind: 'number' } } }, code: 'export default defineNode({ run(i) { return { out: i.in * 3 }; } });' } },
  nodes: [{ id: 't', type: 'custom.triple', version: 1, config: {} }], edges: [{ from: '$input.n', to: 't.in' }],
});
const files = { '/work/evals/sum.json': SUM, '/work/evals/t.eval.json': EVAL(), '/work/evals/h.json': HELLO_FLOW_JSON };

describe('eval', () => {
  it('without recordings it asks for --live and exits 3', async () => {
    const r = await go(['evals/t.eval.json'], files);
    expect(r.exit).toBe(3);
    expect(r.data.cases.map((c: any) => c.status)).toEqual(['no-recording', 'no-recording']);
  });
  it('--live scores and stores recordings; the next run replays them for free', async () => {
    const live = await go(['evals/t.eval.json', '--live', '--yes', '--min-score', '0.5'], files);
    expect(live.data).toMatchObject({ mean: 0.5, passed: true, recorded: true });
    expect(live.data.cases.map((c: any) => c.score)).toEqual([1, 0]);
    const stored = JSON.parse(await live.ctx.fs.readText('/work/evals/t.eval.json'));
    expect(stored.cases[0].recording.outputs['s.out']).toBe(5);
    const replay = await go(['evals/t.eval.json', '--min-score', '1'], { ...files, '/work/evals/t.eval.json': JSON.stringify(stored) });
    expect(replay.data).toMatchObject({ mean: 0.5, passed: false });
    expect(replay.exit).toBe(3);
  });
  it('a changed flow makes stored recordings need review; a bad file is a usage error', async () => {
    const live = await go(['evals/t.eval.json', '--live', '--yes'], files);
    const stored = await live.ctx.fs.readText('/work/evals/t.eval.json');
    const changed = JSON.stringify({ ...JSON.parse(SUM), nodes: [{ id: 's', type: 'std.math', version: 1, config: { op: 'sub' } }] });
    const r = await go(['evals/t.eval.json'], { ...files, '/work/evals/t.eval.json': stored, '/work/evals/sum.json': changed });
    expect(r.data.cases.map((c: any) => c.status)).toEqual(['review', 'review']);
    expect((await go(['evals/t.eval.json'], { '/work/evals/t.eval.json': '{"format":"x"}' })).exit).toBe(2);
    expect((await go(['gone.json'], files)).exit).toBe(5);
  });
});

describe('eval with the judge scorer', () => {
  const env = { INFY_LLM_MODEL: 'm', INFY_LLM_KEY: 'k', INFY_LLM_BASE_URL: 'https://llm.example.test/v1' };
  const judged = { '/work/evals/sum.json': SUM, '/work/evals/j.eval.json': EVAL({ scorer: 'judge', criteria: 'The sum is right.' }) };
  const fake = (replies: string[]) => { const seen: string[] = []; return { seen, fetch: (async (_u: string, init: RequestInit) => { seen.push(String(init.body)); return new Response(JSON.stringify({ choices: [{ message: { content: replies.shift() ?? '0' } }] })); }) as unknown as typeof fetch }; };
  const run = async (argv: string[], files: Record<string, string>, extra: object) => {
    const ctx = Object.assign(testContext(files), extra);
    const r = await reg.run(['eval', ...argv], ctx);
    return { ...r, ctx, data: (r.envelope as { data?: any }).data };
  };
  it('scores live with the model, stores the judgments, and replays them without calling it', async () => {
    const f = fake(['1', '0.25']);
    const live = await run(['evals/j.eval.json', '--live', '--yes', '--min-score', '0.5'], judged, { env, llmFetch: f.fetch });
    expect(live.data.cases.map((c: any) => c.score)).toEqual([1, 0.25]);
    expect(f.seen[0]).toContain('The sum is right.');
    const stored = await live.ctx.fs.readText('/work/evals/j.eval.json');
    const none = fake([]);
    const replay = await run(['evals/j.eval.json', '--min-score', '0.5'], { ...judged, '/work/evals/j.eval.json': stored }, { env: {}, llmFetch: none.fetch });
    expect(replay.data).toMatchObject({ mean: 0.625, passed: true });
    expect(none.seen).toHaveLength(0);
  });
  it('--live without a model setting is a usage error, and a replay with no judgment asks for --live', async () => {
    expect((await run(['evals/j.eval.json', '--live'], judged, { env: {} })).exit).toBe(2);
    const exact = await go(['evals/t.eval.json', '--live', '--yes'], files);
    const stored = JSON.parse(await exact.ctx.fs.readText('/work/evals/t.eval.json'));
    const r = await run(['evals/j.eval.json'], { ...judged, '/work/evals/j.eval.json': JSON.stringify({ ...stored, scorer: 'judge' }) }, { env: {} });
    expect(r.data.cases.map((c: any) => c.status)).toEqual(['no-recording', 'no-recording']);
  });
});

describe('eval with a flow\'s own node types', () => {
  it('scores a flow that carries a custom.* node', async () => {
    const evalFile = JSON.stringify({ format: 'initfinity.eval/1', flow: 'triple.json', cases: [{ name: 'seven', inputs: { n: 7 }, expected: { 't.out': 21 } }] });
    const r = await go(['evals/triple.eval.json', '--live', '--yes'], { '/work/evals/triple.json': TRIPLE, '/work/evals/triple.eval.json': evalFile });
    expect(r.data).toMatchObject({ mean: 1, passed: true });
  });
});
