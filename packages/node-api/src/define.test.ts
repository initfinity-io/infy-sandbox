// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { defineNode, field, NodeError, port } from './index.js';

describe('defineNode', () => {
  it('returns the definition', () => {
    const n = defineNode({ type: 'add', version: 1, inputs: { in: port.number() }, outputs: { out: port.number() }, config: { by: field.number({ default: 1 }) }, run: ({ in: v }, ctx) => ({ out: Number(v) + Number(ctx.config.by) }) });
    expect(n.type).toBe('add');
  });
  it('rejects a bad version', () => {
    expect(() => defineNode({ type: 'x', version: 0, inputs: {}, outputs: {}, run: () => ({}) })).toThrow(/version/);
  });
  it('rejects cacheable with raw secrets', () => {
    expect(() => defineNode({ type: 'x', version: 1, inputs: {}, outputs: {}, needs: ['secrets:raw'], cacheable: { effects: 'none' }, run: () => ({}) })).toThrow(/cacheable/);
  });
  it('NodeError carries a code and defaults to not retryable', () => {
    const e = new NodeError('upstream', 'HTTP 502', { retryable: true });
    expect([e.code, e.retryable, e.message]).toEqual(['upstream', true, 'HTTP 502']);
    expect(new NodeError('x', 'y').retryable).toBe(false);
  });
});
