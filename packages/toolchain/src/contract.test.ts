// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import type { Flow } from '@initfinity/flow-schema';
import { checkAgainst } from './contract.js';
import { mcpToolOf } from './mcp-tool.js';
import { applyPatch } from './patch.js';
import { isSubschema } from './subschema.js';

describe('isSubschema', () => {
  const num = { type: 'number' };
  it('accepts a narrower schema and rejects a wider one', () => {
    expect(isSubschema({ type: 'number', minimum: 0 }, num)).toBe(true);
    expect(isSubschema(num, { type: 'number', minimum: 0 })).toBe(false);
    expect(isSubschema({ type: 'integer' }, num)).toBe(true);
    expect(isSubschema({ type: ['number', 'string'] }, num)).toBe(false);
    expect(isSubschema({ enum: [1, 2] }, num)).toBe(true);
    expect(isSubschema({ enum: [1, 'a'] }, num)).toBe(false);
    expect(isSubschema({ type: 'string', maxLength: 5 }, { type: 'string', maxLength: 10 })).toBe(true);
    expect(isSubschema({ type: 'string', maxLength: 50 }, { type: 'string', maxLength: 10 })).toBe(false);
  });
  it('compares objects, arrays and unions', () => {
    const obj = (props: object, required: string[] = []) => ({ type: 'object', properties: props, required });
    expect(isSubschema(obj({ a: num, b: num }, ['a']), obj({ a: num }))).toBe(true);
    expect(isSubschema(obj({ a: num }), obj({ a: num }, ['a']))).toBe(false);
    expect(isSubschema({ type: 'array', items: { type: 'integer' } }, { type: 'array', items: num })).toBe(true);
    expect(isSubschema({ type: 'array', items: num }, { type: 'array', items: { type: 'integer' } })).toBe(false);
    expect(isSubschema(num, { anyOf: [num, { type: 'string' }] })).toBe(true);
    expect(isSubschema({ anyOf: [num, { type: 'string' }] }, num)).toBe(false);
  });
  it('treats a keyword it does not understand as not provably narrower, unless the schemas are identical', () => {
    expect(isSubschema({ type: 'number', multipleOf: 2 }, { type: 'number', multipleOf: 2 })).toBe(true);
    expect(isSubschema({ type: 'number', multipleOf: 4 }, { type: 'number', multipleOf: 2 })).toBe(false);
  });
});

describe('checkAgainst', () => {
  const prev = { version: '1.0.0', inputs: { x: { type: 'number' } }, outputs: { y: { type: 'number' } } };
  const run = (patch: object[], version = '1.1.0') => checkAgainst(prev, applyPatch({ version, inputs: prev.inputs, outputs: prev.outputs }, patch as never));
  it('lets additions through', () => {
    expect(run([{ op: 'add', path: '/inputs/k', value: { type: 'number' } }])).toMatchObject({ breaking: false, diagnostics: [] });
    expect(run([{ op: 'add', path: '/outputs/w', value: { type: 'number' } }])).toMatchObject({ breaking: false, diagnostics: [] });
  });
  it('names each breaking change, asks for a major bump, and passes once it is made', () => {
    const r = run([{ op: 'remove', path: '/outputs/y' }]);
    expect(r).toMatchObject({ breaking: true, requiresMajor: true, changes: [{ kind: 'output-removed', name: 'y' }] });
    expect(r.diagnostics[0]).toMatchObject({ code: 'IF1402', severity: 'error', path: '/outputs/y' });
    expect(run([{ op: 'remove', path: '/outputs/y' }], '2.0.0').diagnostics).toEqual([]);
    expect(run([{ op: 'add', path: '/inputs/x/minimum', value: 0 }]).changes).toEqual([{ kind: 'input-narrowed', name: 'x' }]);
    expect(run([{ op: 'add', path: '/inputs/k', value: { type: 'number', required: true } }]).changes).toEqual([{ kind: 'input-added-required', name: 'k' }]);
    expect(run([{ op: 'replace', path: '/outputs/y/type', value: 'string' }]).changes).toEqual([{ kind: 'output-widened', name: 'y' }]);
  });
  it('needs a version to count as bumped', () => {
    expect(checkAgainst(prev, { inputs: prev.inputs }).diagnostics).toHaveLength(1);
  });
});

describe('mcpToolOf', () => {
  const flow = { format: 'initfinity.flow/1', id: 'f', name: 'F', inputs: { x: { type: 'number', required: true }, o: { type: 'string' } }, outputs: { y: { type: 'number' } }, nodes: [], edges: [] } as unknown as Flow;
  it('builds the tool schemas from the declared inputs and outputs', () => {
    const { tool } = mcpToolOf(flow);
    expect(tool).toMatchObject({ name: 'f', inputSchema: { type: 'object', properties: { x: { type: 'number' }, o: { type: 'string' } }, required: ['x'] }, outputSchema: { properties: { y: { type: 'number' } } } });
  });
  it('refuses a flow with no declarations', () => {
    const r = mcpToolOf({ ...flow, inputs: undefined, outputs: undefined });
    expect(r.tool).toBeUndefined();
    expect(r.diagnostics[0]).toMatchObject({ severity: 'error' });
  });
});

describe('applyPatch', () => {
  it('adds, replaces, removes and does not touch the input', () => {
    const doc = { a: { b: 1 }, l: [1, 2] };
    expect(applyPatch(doc, [{ op: 'add', path: '/a/c', value: 2 }, { op: 'replace', path: '/a/b', value: 3 }, { op: 'remove', path: '/l/0' }])).toEqual({ a: { b: 3, c: 2 }, l: [2] });
    expect(doc).toEqual({ a: { b: 1 }, l: [1, 2] });
    expect(() => applyPatch(doc, [{ op: 'remove', path: '/zz' }])).toThrow();
  });
});
