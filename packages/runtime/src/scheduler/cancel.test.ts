// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { initState, step } from './index.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const plan = compile(JSON.parse(readFileSync(join(__dirname, '../../corpus/cancel/honors-signal/flow.json'), 'utf8')), fixtureRegistry(), HOST).plan!;

function running() {
  return step(plan, initState(plan), { type: 'RunStarted' }).state;
}

describe('cancel', () => {
  it('signals running activations and waits for them to stop', () => {
    const r = step(plan, running(), { type: 'CancelRequested' });
    expect(r.commands).toEqual([{ type: 'Cancel', activation: 'h@0.0' }]);
    expect(r.state.status).toBe('canceling');
  });

  it('discards a result that arrives after the abort', () => {
    const c = step(plan, running(), { type: 'CancelRequested' }).state;
    const r = step(plan, c, { type: 'NodeCompleted', activation: 'h@0.0', outputs: { out: 1 } });
    expect(r.state.acts['h@0.0']!.status).toBe('running');
    const done = step(plan, r.state, { type: 'NodeCanceled', activation: 'h@0.0', forced: false });
    expect(done.commands).toEqual([{ type: 'Finish', status: 'canceled' }]);
  });

  it('ends a run timeout failed with IF3006', () => {
    const c = step(plan, running(), { type: 'CancelRequested', reason: 'run-timeout' }).state;
    const done = step(plan, c, { type: 'NodeCanceled', activation: 'h@0.0', forced: true });
    expect(done.commands).toMatchObject([{ type: 'Finish', status: 'failed', error: { code: 'IF3006', slug: 'run-timeout' } }]);
  });
});
