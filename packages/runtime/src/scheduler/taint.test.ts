// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { fold } from './index.js';
import { runSync } from '../testing/run-sync.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const load = (area: string, name: string) => JSON.parse(readFileSync(join(__dirname, '../../corpus', area, name, 'flow.json'), 'utf8'));
const build = (f: object) => compile(f, fixtureRegistry(), HOST);

describe('taint', () => {
  it('IF1403 names the path from source to sink', () => {
    const d = build(load('taint', 'lint-reports-path')).diagnostics.find((x) => x.code === 'IF1403');
    expect(d?.severity).toBe('warning');
    expect(d?.found).toEqual(['m', 'x']);
  });

  it('sanitize and approve nodes on the path silence the lint', () => {
    expect(build(load('taint', 'sanitize-clears')).diagnostics.filter((d) => d.code === 'IF1403')).toEqual([]);
  });

  it('an interactive run prompts with sink and path, and approval clears only that activation', () => {
    const plan = build(load('taint', 'approval-clears-one-activation')).plan!;
    const run = runSync(plan, { resume: [{ activation: 'x@0.0', answer: 'approve', by: 'me' }] });
    const prompt = run.events.find((e) => e.type === 'NodeSuspended');
    expect(prompt).toMatchObject({ kind: 'taint', prompt: { kind: 'taint', sink: 'exec', path: ['m', 'x'] } });
    expect(run.firstFinish?.awaiting).toEqual(['x@0.0']);
    expect(run.events.some((e) => e.type === 'TaintCleared' && e.activation === 'x@0.0')).toBe(true);
    expect(run.finish?.status).toBe('succeeded');
  });

  it('rejecting the prompt fails the sink with taint-blocked', () => {
    const plan = build(load('taint', 'approval-clears-one-activation')).plan!;
    const run = runSync(plan, { resume: [{ activation: 'x@0.0', answer: 'reject' }] });
    expect(run.finish?.error).toMatchObject({ slug: 'taint-blocked', code: 'IF3501' });
  });

  it('replay restores taint exactly and does not re-ask', () => {
    const plan = build(load('taint', 'approval-clears-one-activation')).plan!;
    const run = runSync(plan, { resume: [{ activation: 'x@0.0', answer: 'approve' }] });
    const state = fold(plan, run.events);
    expect(state.acts['m@0.0']?.taint).toEqual({ labels: ['llm'], path: ['m'] });
    expect(state.acts['x@0.0']?.cleared).toBe(true);
    expect(run.events.filter((e) => e.type === 'NodeSuspended')).toHaveLength(1);
  });

  it('a cache hit keeps the taint of its current inputs (hit-keeps-current-input-taint)', () => {
    const flow = load('cache', 'hit-keeps-current-input-taint');
    const first = structuredClone(flow);
    first.edges[1] = { from: 'p.out', to: 'c.in' };
    const cache = new Map();
    runSync(build(first).plan!, { cache, interactive: false });
    const second = runSync(build(flow).plan!, { cache, interactive: false });
    expect(second.cached).toEqual(['c@0.0']);
    expect(second.state.acts['c@0.0']?.taint?.labels).toEqual(['llm']);
    expect(second.finish?.error).toMatchObject({ node: 'x', slug: 'taint-blocked', code: 'IF3501' });
  });
});
