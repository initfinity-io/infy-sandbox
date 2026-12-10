// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { startRun } from '../driver/index.js';
import { compile, type HostInfo } from '../plan/index.js';
import { fixtureRegistry } from '../testing/plan-fixtures.js';
import { fixtureHost } from '../testing/driver-host.js';
import { cacheKey } from '../plan/index.js';
import { CapError, approvalFor, checkApproval, createAccess } from './index.js';

const HOST: HostInfo = { executors: ['quickjs', 'inline'], permissions: { net: {}, fs: false, env: false, exec: true, code: true, secrets: true, caps: [] } };
const flow = (area: string, name: string) => JSON.parse(readFileSync(join(__dirname, '../../corpus', area, name, 'flow.json'), 'utf8'));
const plan = (f: object) => { const r = compile(f, fixtureRegistry(), HOST); expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]); return r.plan!; };

describe('permissions', () => {
  it('declaration is the sorted union of needs, hosts and credentials', () => {
    expect(plan(flow('permissions', 'declaration-contents')).declaration).toMatchObject({ needs: ['exec', 'net', 'secrets'], hosts: ['api.example.com'], credentials: ['api'], executors: ['quickjs'] });
  });

  describe('approval pinned to hashes', () => {
    const f = flow('permissions', 'changed-hash-reprompts');
    it('an approval of the same plan passes and the run proceeds', async () => {
      const p = plan(f);
      expect(checkApproval(p, approvalFor(p))).toEqual({ ok: true, reasons: [] });
      const r = await startRun(p, fixtureHost({ dns: { 'api.example.com': '93.184.216.34' } }), { approval: approvalFor(p) }).done;
      expect(r.status).toBe('succeeded');
    });

    it('a stale pin fails the run with permission-denied (IF3101) before anything runs', async () => {
      const p = plan(f);
      const stale = { ...approvalFor(p), planHash: 'sha256:stale' };
      const r = await startRun(p, fixtureHost(), { approval: stale }).done;
      expect(r).toMatchObject({ status: 'failed', error: { slug: 'permission-denied', code: 'IF3101' } });
      expect(r.events).toHaveLength(0);
    });

    it('no approval, a changed type hash or a changed declaration each invalidate it', () => {
      const p = plan(f);
      expect(checkApproval(p, undefined).ok).toBe(false);
      const a = approvalFor(p);
      expect(checkApproval(p, { ...a, typeHashes: { ...a.typeHashes, [p.nodes[0]!.id]: 'sha256:other' } }).ok).toBe(false);
      expect(checkApproval(p, { ...a, declaration: { ...a.declaration, hosts: [...a.declaration.hosts, 'evil.example'] } }).reasons).toEqual(['The permissions the flow asks for changed.']);
    });
  });

  describe('call-time access', () => {
    const denied = (fn: () => void): string => { try { fn(); } catch (e) { expect(e).toBeInstanceOf(CapError); expect((e as CapError).slug).toBe('permission-denied'); expect((e as CapError).message, 'a message names no flag, so each host can say how to grant it').not.toMatch(/--/); return (e as CapError).grant ?? ''; } throw new Error('allowed'); };
    const open = createAccess({ net: {}, fs: { read: ['/data'], write: ['/out/'] }, env: ['HOME'], exec: true, code: true, secrets: true, caps: ['clock'] });
    const shut = createAccess({ net: false, fs: false, env: false, exec: false, code: false, secrets: false, caps: [] });

    it('fs honors roots and rejects traversal', () => {
      expect(() => open.fs('/data/a.txt', 'read')).not.toThrow();
      expect(() => open.fs('/out/x', 'write')).not.toThrow();
      expect(denied(() => open.fs('/data/a.txt', 'write'))).toBe('fs');
      expect(() => denied(() => open.fs('/data/../etc/passwd', 'read'))).not.toThrow();
      expect(() => denied(() => open.fs('/database', 'read'))).not.toThrow();
    });

    it('env, exec, code and caps name the flag that would allow them', () => {
      expect(() => open.env('HOME')).not.toThrow();
      expect(denied(() => open.env('SECRET'))).toBe('env');
      expect(denied(() => shut.exec())).toBe('exec');
      expect(denied(() => shut.code())).toBe('code');
      expect(() => open.cap('clock')).not.toThrow();
      expect(() => denied(() => open.cap('gpu'))).not.toThrow();
      expect(() => denied(() => shut.fs('/x', 'read'))).not.toThrow();
    });
  });

  it('the cache key includes credential names, never values', () => {
    const node = { typeHash: 'sha256:t', config: { url: 'u' } };
    const a = cacheKey({ ...node, cache: { credentials: ['a'] } }, {});
    const b = cacheKey({ ...node, cache: { credentials: ['b'] } }, {});
    expect(a).not.toBe(b);
    expect(a).toBe(cacheKey({ ...node, cache: { credentials: ['a'] } }, {}));
  });
});
