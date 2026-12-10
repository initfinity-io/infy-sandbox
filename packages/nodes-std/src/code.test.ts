// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createNodeHost, runFlow } from '@initfinity/host-node';
import { compile, type Permissions } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from './index.js';

const perms = (code: boolean): Permissions => ({ net: false, fs: false, env: false, exec: false, code, secrets: false, caps: [] });
const flow = (source: string) => ({
  format: 'initfinity.flow/1', id: 'f', name: 'f',
  nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value: 4 } }, { id: 'c', type: 'std.code', version: 1, config: { source } }],
  edges: [{ from: 'a.out', to: 'c.in' }],
});
const run = async (source: string, code = true) => {
  const nh = createNodeHost({ nodes: stdImpls(), permissions: perms(code) });
  const c = compile(flow(source) as never, stdRegistry(), nh.info);
  expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const r = await (await runFlow(c.plan!, nh)).done;
  nh.dispose();
  return r;
};

describe('std.code', () => {
  it('runs the source in the sandbox with inputs and ctx, and returns its value on out', async () => {
    const r = await run('const now = await ctx.now(); return { doubled: inputs.in * 2, hasNow: typeof now === "number" };');
    expect(r.status).toBe('succeeded');
    expect(r.state.outputs['c.out']).toEqual({ doubled: 8, hasNow: true });
  });
  it('fails the node when the code throws, and when the code permission is off', async () => {
    expect((await run('throw new Error("boom");')).status).toBe('failed');
    expect((await run('return 1;', false)).status).toBe('failed');
  });
});

describe('std.code declared ports', () => {
  const build = (config: object, extraNodes: object[] = [], edges: object[] = []) => ({
    format: 'initfinity.flow/1', id: 'f', name: 'f',
    nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value: 4 } }, { id: 'b', type: 'std.const', version: 1, config: { value: 3 } }, { id: 'c', type: 'std.code', version: 1, config }, ...extraNodes],
    edges: [{ from: 'a.out', to: 'c.x' }, { from: 'b.out', to: 'c.y' }, ...edges],
  });
  const exec = async (config: object) => {
    const nh = createNodeHost({ nodes: stdImpls(), permissions: perms(true) });
    const c = compile(build(config) as never, stdRegistry(), nh.info);
    const errors = c.diagnostics.filter((d) => d.severity === 'error');
    if (!c.plan) { nh.dispose(); return { errors }; }
    const r = await (await runFlow(c.plan, nh)).done;
    nh.dispose();
    return { errors, r };
  };
  it('declared inputs and outputs become ports, and the code sees the names', async () => {
    const { errors, r } = await exec({ inputs: ['x', 'y'], outputs: ['sum', 'product'], source: 'return { sum: inputs.x + inputs.y, product: inputs.x * inputs.y };' });
    expect(errors).toEqual([]);
    expect(r!.state.outputs).toMatchObject({ 'c.sum': 7, 'c.product': 12 });
  });
  it('a declared output the code leaves out is null; an undeclared key or a non-object fails the node', async () => {
    expect((await exec({ inputs: ['x', 'y'], outputs: ['a1', 'a2'], source: 'return { a1: 1 };' })).r!.state.outputs).toMatchObject({ 'c.a1': 1, 'c.a2': null });
    const extra = await exec({ inputs: ['x', 'y'], outputs: ['a1'], source: 'return { a1: 1, zz: 2 };' });
    expect(extra.r!.status).toBe('failed');
    expect(extra.r!.error?.message).toContain('"zz"');
    expect((await exec({ inputs: ['x', 'y'], outputs: ['a1'], source: 'return 5;' })).r!.status).toBe('failed');
  });
  it('bad name lists keep the default ports, so wiring to them is a compile error', async () => {
    for (const bad of [['in'], ['out'], ['a', 'a'], ['1x'], ['waytoolongnamethatexceedssixteen'], [3]]) {
      const { errors } = await exec({ inputs: bad, source: 'return 1;' });
      expect(errors.map((d) => d.code), JSON.stringify(bad)).toContain('IF1002');
    }
  });
  it('the compile-time and run-time name rules agree', async () => {
    const { declaredNames } = await import('./nodes/code.js');
    for (const v of [['a'], ['in'], ['a', 'a'], ['A_1'], [''], 'a', []]) {
      const ok = declaredNames(v) !== undefined;
      const { r } = await exec({ inputs: ['x', 'y'], outputs: v, source: 'return {};' });
      const refused = r ? r.status === 'failed' : false;
      if (!Array.isArray(v) || v.length === 0) expect(refused, JSON.stringify(v)).toBe(!Array.isArray(v));
      else expect(refused, JSON.stringify(v)).toBe(!ok);
    }
  });
  it('typed entries (name:type) give typed ports; a wrong type fails at run time, an unknown type keeps defaults', async () => {
    const ok = await exec({ inputs: ['x:number', 'y:number'], outputs: ['sum:number', 'label:string'], source: 'return { sum: inputs.x + inputs.y, label: "s" };' });
    expect(ok.errors).toEqual([]);
    expect(ok.r!.state.outputs).toMatchObject({ 'c.sum': 7, 'c.label': 's' });
    const wrong = await exec({ inputs: ['x', 'y'], outputs: ['sum:number'], source: 'return { sum: "seven" };' });
    expect(wrong.r!.status).toBe('failed');
    expect(wrong.r!.error?.message).toContain('"sum" must be number');
    const unknown = await exec({ inputs: ['x:float', 'y'], source: 'return 1;' });
    expect(unknown.errors.map((d) => d.code)).toContain('IF1002');
  });
  it('typed entries show up as typed ports in the registry', async () => {
    const { codePorts } = await import('./nodes/code.js');
    expect(codePorts({ inputs: ['x:number', 'y'], outputs: ['s:string'] })).toEqual({
      inputs: { x: { kind: 'number', optional: true }, y: { kind: 'any', optional: true } },
      outputs: { s: { kind: 'string' } },
    });
  });
  it('wiring a string port into a number port is IF1006; any and json stay lenient', () => {
    const nodes = (kind: string) => [
      { id: 'p', type: 'std.code', version: 1, config: { outputs: ['s:' + kind], source: 'return {};' } },
      { id: 'q', type: 'std.code', version: 1, config: { inputs: ['n:number'], source: 'return 1;' } },
    ];
    const check = (kind: string) => {
      const nh = createNodeHost({ nodes: stdImpls(), permissions: perms(true) });
      const c = compile({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: nodes(kind), edges: [{ from: 'p.s', to: 'q.n' }] } as never, stdRegistry(), nh.info);
      nh.dispose();
      return c.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    };
    expect(check('string')).toEqual(['IF1006']);
    expect(check('number')).toEqual([]);
    expect(check('any')).toEqual([]);
    expect(check('json')).toEqual([]);
  });
  it('the typed compile-time and run-time rules agree', async () => {
    const { declaredNames } = await import('./nodes/code.js');
    for (const v of [['a:number'], ['a:nope'], ['a:number:x'], [':number']]) {
      const ok = declaredNames(v) !== undefined;
      const { r } = await exec({ inputs: ['x', 'y'], outputs: v, source: 'return {};' });
      expect(r ? r.status === 'failed' : false, JSON.stringify(v)).toBe(!ok);
    }
  });
});

describe('std.code network access', () => {
  const withNet = (hosts: string[] | undefined, source: string) => ({
    format: 'initfinity.flow/1', id: 'f', name: 'f',
    nodes: [{ id: 'c', type: 'std.code', version: 1, config: { source }, ...(hosts ? { needs: { net: hosts } } : {}) }], edges: [],
  });
  const go = async (flowDef: object, net: boolean) => {
    const nh = createNodeHost({ nodes: stdImpls(), permissions: { ...perms(true), net: net ? {} : false } });
    const c = compile(flowDef as never, stdRegistry(), nh.info);
    const errors = c.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    if (!c.plan) { nh.dispose(); return { errors }; }
    const r = await (await runFlow(c.plan, nh)).done;
    nh.dispose();
    return { errors, r };
  };
  it('ctx.fetch is absent unless the node lists hosts in needs.net', async () => {
    const r = (await go(withNet(undefined, 'return typeof ctx.fetch;'), true)).r!;
    expect(r.state.outputs['c.out']).toBe('undefined');
  });
  it('listing hosts without the net permission is IF1201', async () => {
    expect((await go(withNet(['example.test'], 'return 1;'), false)).errors).toContain('IF1201');
  });
  it('a listed host makes ctx.fetch exist, and an unlisted host is refused', async () => {
    const r = (await go(withNet(['example.test'], 'return typeof ctx.fetch;'), true)).r!;
    expect(r.state.outputs['c.out']).toBe('function');
    const blocked = (await go(withNet(['example.test'], 'const x = await ctx.fetch("https://other.test/"); return await x.text();'), true)).r!;
    expect(blocked.status).toBe('failed');
  });
});

describe('compile robustness', () => {
  it('a top-level edge to $output does not crash the compiler', () => {
    const nh = createNodeHost({ nodes: stdImpls(), permissions: perms(true) });
    const f = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'a', type: 'std.const', version: 1, config: { value: 1 } }], edges: [{ from: 'a.out', to: '$output.r' }] };
    const c = compile(f as never, stdRegistry(), nh.info);
    expect(c.diagnostics.map((d) => [d.code, d.severity])).toEqual([['IF1314', 'warning']]);
    nh.dispose();
  });
});
