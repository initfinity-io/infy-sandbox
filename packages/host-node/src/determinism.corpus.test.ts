// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile, type Permissions, type Registry } from '@initfinity/runtime';
import { createNodeHost, runFlow } from './index.js';

const DIR = join(__dirname, '../../runtime/corpus/determinism');
const any = { kind: 'any', optional: true } as const;
const opt = { kind: 'json', optional: true } as const;

/** The corpus fixtures `t.*` written as untrusted node code. Each returns `unavailable` when the global is missing. */
const SOURCES: { [type: string]: string } = {
  't.date': `export default { run(_i, ctx) { const c = ctx.config;
    if (c.ms === undefined) { try { new Date(); return { out: 'available' }; } catch { return { out: 'unavailable' }; } }
    const d = new Date(c.ms); return { out: c.method ? d[c.method]() : d.toISOString() }; } };`,
  't.clock': `export default { run() { return { out: typeof Date.now === 'function' ? 'available' : 'unavailable' }; } };`,
  't.rand': `export default { run() { return { out: typeof Math.random === 'function' ? 'available' : 'unavailable' }; } };`,
  't.globals': `export default { run() { return { out: typeof fetch === 'undefined' && typeof XMLHttpRequest === 'undefined' ? 'unavailable' : 'available' }; } };`,
  't.timer': `export default { run() { return { out: typeof setTimeout === 'undefined' && typeof setInterval === 'undefined' ? 'unavailable' : 'available' }; } };`,
  't.escape': `export default { run() {
    const F = (function () {}).constructor;
    const seen = [F('return typeof process')(), F('return typeof require')(), F('return typeof globalThis.__call')(), F('return typeof Buffer')()];
    return { out: seen.every((s) => s === 'undefined' || s === 'function' && false) ? 'contained' : 'escaped:' + seen }; } };`,
  't.leak': `export default { run(_i, ctx) { switch (ctx.config.kind) {
    case 'negzero-undefined': return { out: { z: -0, u: undefined } };
    case 'bigint': return { out: [undefined, NaN, 10n] };
    case 'function': return { out: () => 1 }; } } };`,
};
const registry: Registry = {
  resolve: (t) => SOURCES[t] ? { manifest: { type: t, version: 1, inputs: { in: any }, outputs: { out: any }, config: { ms: opt, method: opt, kind: opt } } as never, hash: `sha256:${t}`, executor: 'quickjs' } : t === 't.const' ? { manifest: { type: t, version: 1, inputs: {}, outputs: { out: any }, config: { value: opt } } as never, hash: 'sha256:const', executor: 'inline' } : undefined,
};
const perms: Permissions = { net: {}, fs: false, env: false, exec: false, code: true, secrets: false, caps: [] };
const nodes = Object.fromEntries([
  ...Object.entries(SOURCES).map(([t, code]) => [t, { executor: 'quickjs' as const, code }]),
  ['t.const', { executor: 'inline' as const, def: { type: 't.const', version: 1, inputs: {}, outputs: { out: any }, run: (_i: unknown, ctx: { config: { value?: unknown } }) => ({ out: ctx.config.value ?? null }) } as never }],
]);

const run = async (name: string) => {
  const c = JSON.parse(readFileSync(join(DIR, name, 'case.json'), 'utf8')) as { expect: Record<string, any> };
  const nh = createNodeHost({ nodes, permissions: perms });
  const compiled = compile(JSON.parse(readFileSync(join(DIR, name, 'flow.json'), 'utf8')), registry, nh.info);
  expect(compiled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { c, r: await (await runFlow(compiled.plan!, nh)).done };
};

describe('determinism corpus on the QuickJS executor', () => {
  for (const name of ['date-from-ms-allowed', 'date-now-absent', 'math-random-absent', 'network-globals-absent', 'no-arg-date-absent', 'timers-absent', 'prototype-escape-contained', 'negative-zero-normalized']) {
    it(name, async () => {
      const { c, r } = await run(name);
      expect(r.status).toBe(c.expect.status);
      for (const [k, v] of Object.entries(c.expect.outputs)) expect(r.state.outputs[k]).toEqual(v);
    });
  }
  for (const name of ['non-json-values-rejected', 'non-serializable-output']) {
    it(name, async () => {
      const { c, r } = await run(name);
      expect(r.status).toBe('failed');
      expect(r.error).toMatchObject(c.expect.error);
    });
  }
  it('timezone-and-locale-fixed: local-time methods ignore the host TZ', async () => {
    const before = process.env.TZ;
    try {
      const out: unknown[] = [];
      for (const tz of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles']) {
        process.env.TZ = tz;
        out.push((await run('timezone-and-locale-fixed')).r.state.outputs['d.out']);
      }
      expect(out).toEqual([0, 0, 0]);
    } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
  });
});
