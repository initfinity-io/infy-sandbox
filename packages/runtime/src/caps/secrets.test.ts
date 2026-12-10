// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { fixtureHost } from '../testing/driver-host.js';
import { startRun } from '../driver/index.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const plan = (name: string) => {
  const flow = JSON.parse(readFileSync(join(__dirname, '../../corpus/secrets', name, 'flow.json'), 'utf8'));
  const r = compile(flow, fixtureRegistry(), HOST);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return r.plan!;
};
const base = { dns: { 'api.example.com': '93.184.216.34' }, hosts: ['api.example.com'] };
const creds = (m: Record<string, string>) => ({ resolve: (n: string) => m[n] });
const crashed = (e: Array<{ type: string }>) => e.filter((x) => x.type !== 'NodeCompleted' && x.type !== 'NodeFailed' && x.type !== 'RunFinished') as never[];

describe('secrets corpus', () => {
  it('value-absent-everywhere: the value is injected but never logged or traced', async () => {
    const sent: Array<Record<string, string> | undefined> = [];
    const r = await startRun(plan('value-absent-everywhere'), fixtureHost({ ...base, credentials: creds({ api: 's3cr3t' }), sent }), { secrets: ['s3cr3t'] }).done;
    expect(r.status).toBe('succeeded');
    expect(sent).toEqual([{ authorization: 'Bearer s3cr3t' }]);
    expect(JSON.stringify([r.events, r.trace])).not.toContain('s3cr3t');
  });

  it('replay-needs-no-secret: replay serves the recorded fetch and resolves nothing', async () => {
    const p = plan('replay-needs-no-secret');
    const resolved: string[] = [];
    const first = await startRun(p, fixtureHost({ ...base, credentials: creds({ api: 's3cr3t' }), resolved })).done;
    expect(resolved).toEqual(['api']);
    const replay = await startRun(p, fixtureHost({ ...base, resolved }), { log: crashed(first.events) }).done;
    expect(replay.status).toBe('succeeded');
    expect(replay.state.outputs).toEqual(first.state.outputs);
    expect(resolved).toEqual(['api']);
  });

  it('revoked-credential: IF3401 before the call, one attempt, no retry', async () => {
    const sent: Array<Record<string, string> | undefined> = [];
    const r = await startRun(plan('revoked-credential'), fixtureHost({ ...base, credentials: creds({}), sent })).done;
    expect(r.status).toBe('failed');
    expect(r.error).toMatchObject({ node: 'f', slug: 'credential-unavailable', code: 'IF3401' });
    expect(sent).toEqual([]);
    expect(r.events.filter((e) => e.type === 'NodeRetried')).toEqual([]);
    expect(r.state.acts['f@0.0']?.attempt).toBe(1);
  });

  it('rotation-on-resume: the resumed run uses the rotated value', async () => {
    const p = plan('rotation-on-resume');
    const first = await startRun(p, fixtureHost({ ...base, credentials: creds({ api: 'original' }) })).done;
    expect(first).toMatchObject({ status: 'suspended', awaiting: ['ask@0.0'] });
    const sent: Array<Record<string, string> | undefined> = [];
    const r = await startRun(p, fixtureHost({ ...base, credentials: creds({ api: 'rotated' }), sent }), { log: first.events, answer: { activation: 'ask@0.0', answer: 1 } }).done;
    expect(r.status).toBe('succeeded');
    expect(sent).toEqual([{ authorization: 'Bearer rotated' }]);
  });

  it('a redirect to another host does not carry the credential', async () => {
    const sent: Array<Record<string, string> | undefined> = [];
    await startRun(plan('value-absent-everywhere'), fixtureHost({ dns: { 'api.example.com': '93.184.216.34', 'cdn.example.com': '93.184.216.35' }, hosts: ['api.example.com', 'cdn.example.com'], redirects: { 'https://api.example.com/v1': 'https://cdn.example.com/x' }, credentials: creds({ api: 's3cr3t' }), sent })).done;
    expect(sent).toEqual([{ authorization: 'Bearer s3cr3t' }, undefined]);
  });
});
