// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { runSync } from '../testing/run-sync.js';
import { fold, reinvoke, resume, step } from './index.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const plan = (path: string) => compile(JSON.parse(readFileSync(join(__dirname, '../../corpus', path, 'flow.json'), 'utf8')), fixtureRegistry(), HOST).plan!;

describe('resume', () => {
  it('refuses a changed plan with IF4201', () => {
    const p = plan('suspend/ask-then-resume');
    const r = resume(p, runSync(p).events, { activation: 'ask@0.0', outputs: { out: 5 } }, 'sha256:other');
    expect(r).toMatchObject({ ok: false, error: { code: 'IF4201' } });
  });

  it('refuses an answer for an activation that is not awaiting (IF4302)', () => {
    const p = plan('suspend/ask-then-resume');
    expect(resume(p, runSync(p).events, { activation: 'seed@0.0', outputs: {} })).toMatchObject({ ok: false, error: { code: 'IF4302' } });
  });

  it('folding a finished log rebuilds the same state', () => {
    const p = plan('suspend/ask-then-resume');
    const run = runSync(p, { resume: [{ activation: 'ask@0.0', answer: 5 }] });
    expect(fold(p, run.events).outputs).toEqual(run.state.outputs);
  });

  it('continues from the recorded attempt after a crash between retries', () => {
    const p = plan('retries/resume-mid-attempt');
    const full = runSync(p).events;
    const cut = full.findIndex((e) => e.type === 'NodeRetried') + 1;
    const state = fold(p, full.slice(0, cut));
    expect(state.acts['f@0.0']).toMatchObject({ status: 'sleeping', attempt: 1 });
    const r = step(p, state, { type: 'TimerFired', activation: 'f@0.0' });
    expect(r.state.acts['f@0.0']!.attempt).toBe(2);
    expect(r.commands).toMatchObject([{ type: 'Invoke', activation: { id: 'f@0.0' } }]);
  });

  it('re-invokes an attempt that was running when the log ended', () => {
    const p = plan('retries/resume-mid-attempt');
    const full = runSync(p).events;
    const state = fold(p, full.slice(0, 1));
    expect(state.acts['f@0.0']!.status).toBe('running');
    expect(reinvoke(p, state)).toMatchObject([{ type: 'Invoke', activation: { id: 'f@0.0' } }]);
  });
});
