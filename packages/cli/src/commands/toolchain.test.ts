// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRegistry } from './index.js';
import { HELLO_FLOW_JSON, testContext } from '../testing.js';

const reg = createRegistry();
const flowWith = (value: number) => JSON.stringify({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value } }], edges: [] });
const go = async (argv: string[], files: Record<string, string> = { '/work/flows/hello.json': HELLO_FLOW_JSON }, extra: object = {}) => {
  const ctx = Object.assign(testContext(files), extra);
  const r = await reg.run(argv, ctx);
  return { ...r, ctx, data: (r.envelope as { data?: any }).data, error: (r.envelope as { error?: any }).error };
};

describe('bundle', () => {
  it('writes a bundle with a stable hash, and reports a flow that does not compile', async () => {
    const a = await go(['bundle', 'flows/hello.json', '--out', 'dist/bundle.json']);
    expect(a.exit).toBe(0);
    expect(JSON.parse(await a.ctx.fs.readText('/work/dist/bundle.json'))).toMatchObject({ format: 'initfinity.bundle/1' });
    const b = await go(['bundle', 'flows/hello.json']);
    expect(b.data.hash).toBe(a.data.hash);
    const bad = await go(['bundle', 'x.json'], { '/work/x.json': JSON.stringify({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'n', type: 'std.nope', version: 1, config: {} }], edges: [] }) });
    expect(bad.exit).toBe(3);
  });
  it('missing and non-v1 files use the tool codes', async () => {
    expect((await go(['bundle', 'nope.json'])).exit).toBe(5);
    expect((await go(['bundle', 'a.json'], { '/work/a.json': '{"format":"x"}' })).exit).toBe(2);
  });
});

describe('build', () => {
  it('writes the flow and a lock, then refuses to overwrite a hand edit without --force', async () => {
    const runner = { builderRunner: async () => JSON.parse(HELLO_FLOW_JSON) };
    const files = { '/work/b/flow.ts': 'export {}' };
    const first = await go(['build', 'b/flow.ts', '--out', 'flows/out.json'], files, runner);
    expect(first.exit).toBe(0);
    expect(await first.ctx.fs.exists('/work/flows/out.builder.lock')).toBe(true);
    await first.ctx.fs.writeFile('/work/flows/out.json', '{"edited":true}');
    const second = await reg.run(['build', 'b/flow.ts', '--out', 'flows/out.json'], Object.assign(first.ctx, runner));
    expect(second.exit).toBe(3);
    expect((await reg.run(['build', 'b/flow.ts', '--out', 'flows/out.json', '--force'], Object.assign(first.ctx, runner))).exit).toBe(0);
  });
  it('a builder that makes different output each run is rejected', async () => {
    let n = 0;
    const r = await go(['build', 'b/flow.ts', '--out', 'o.json'], { '/work/b/flow.ts': 'x' }, { builderRunner: async () => ({ ...JSON.parse(HELLO_FLOW_JSON), id: `r${n++}` }) });
    expect(r.exit).toBe(3);
    expect(r.data.diagnostics.map((d: { code: string }) => d.code)).toContain('IF1406');
  });
});

describe('test', () => {
  it('records, replays to pass, and fails after the flow output changes', async () => {
    const files = { '/work/flows/f.json': flowWith(1) };
    const rec = await go(['test', 'flows/f.json', '--record'], files);
    expect(rec.data.result).toBe('recorded');
    expect((await reg.run(['test', 'flows/f.json'], rec.ctx)).exit).toBe(0);
    expect((await reg.run(['test', 'flows/f.json', '--record'], rec.ctx)).exit).toBe(6);
    await rec.ctx.fs.writeFile('/work/flows/f.json', flowWith(2));
    const changed = await reg.run(['test', 'flows/f.json'], rec.ctx);
    expect(changed.exit).toBe(3);
    expect((changed.envelope as { data: { result: string } }).data.result).toBe('review');
  });
  it('--update re-records only after confirmation', async () => {
    const files = { '/work/flows/f.json': flowWith(1) };
    const rec = await go(['test', 'flows/f.json', '--record'], files);
    await rec.ctx.fs.writeFile('/work/flows/f.json', flowWith(2));
    const declined = await reg.run(['test', 'flows/f.json', '--update'], rec.ctx);
    expect((declined.envelope as { data: { result: string } }).data.result).toBe('unchanged');
    const yes = await reg.run(['test', 'flows/f.json', '--update', '--yes'], rec.ctx);
    expect((yes.envelope as { data: { result: string } }).data.result).toBe('updated');
    expect((await reg.run(['test', 'flows/f.json'], rec.ctx)).exit).toBe(0);
  });
  it('a missing test is not found', async () => { expect((await go(['test', 'flows/hello.json'])).exit).toBe(5); });
});

describe('new --format json', () => {
  it('writes a v1 starter that runs, and lists the choices on a wrong id', async () => {
    const made = await go(['new', 'My Flow', '--format', 'json', '--template', 'approval-gate']);
    expect(made.exit).toBe(0);
    expect(made.data.path).toBe(path.join('flows', 'my-flow.json'));
    expect(JSON.parse(await made.ctx.fs.readText('/work/flows/my-flow.json'))).toMatchObject({ format: 'initfinity.flow/1', id: 'my-flow', name: 'My Flow' });
    const hello = await go(['new', 'Hi', '--format', 'json']);
    expect((await reg.run(['run', 'flows/hi.json'], hello.ctx)).exit).toBe(0);
    const bad = await go(['new', 'X', '--format', 'json', '--template', 'nope']);
    expect(bad.exit).toBe(2);
    expect(bad.error.hint).toContain('http-fetch');
  });
});

describe('pack lint', () => {
  it('flags module-level state and exits 3; clean files exit 0', async () => {
    const bad = await go(['pack', 'lint', 'n.js'], { '/work/n.js': 'let cache = [];\nexport default { run() {} };' });
    expect(bad.exit).toBe(3);
    expect(bad.data.files[0].findings[0].code).toBe('IF1404');
    expect((await go(['pack', 'lint', 'n.js'], { '/work/n.js': 'export default { run() { let x = 1; return x; } };' })).exit).toBe(0);
    expect((await go(['pack', 'lint', 'gone.js'], {})).exit).toBe(5);
  });
});
