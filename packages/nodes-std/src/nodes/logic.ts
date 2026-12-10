// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError } from '@initfinity/node-api';

/** Outputs a fixed value. A value wired to `in` replaces it (a wired null counts as nothing wired). */
export const constant = defineNode({
  type: 'const', version: 1, inputs: { in: port.any({ optional: true }) }, outputs: { out: port.any() }, config: { value: field.json({ optional: true }) },
  run: ({ in: wired }, ctx) => ({ out: (wired !== undefined && wired !== null ? wired : ctx.config.value ?? null) as never }),
});

const OPS = ['truthy', 'falsy', 'nullish', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte'] as const;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Sends `in` down `then` or `else`; the other port gets a skip. */
export const ifNode = defineNode({
  type: 'if', version: 1,
  inputs: { in: port.any() }, outputs: { then: port.any(), else: port.any() },
  config: { op: field.select(OPS, 'truthy'), than: field.json({ optional: true }) },
  run: ({ in: v }, ctx) => {
    const t = ctx.config.than as never;
    const op = String(ctx.config.op ?? 'truthy');
    const hit =
      op === 'truthy' ? Boolean(v) : op === 'falsy' ? !v : op === 'nullish' ? v == null :
      op === 'eq' ? same(v, t) : op === 'neq' ? !same(v, t) :
      (() => { const [a, b] = [Number(v), Number(t)]; return op === 'gt' ? a > b : op === 'gte' ? a >= b : op === 'lt' ? a < b : a <= b; })();
    return hit ? { then: v as never } : { else: v as never };
  },
});

/** First value that arrived, in edge order; skipped inputs are already omitted. */
export const first = defineNode({
  type: 'first', version: 1, inputs: { items: port.array(port.any()) }, outputs: { out: port.any() },
  run: ({ items }) => ({ out: ((items as unknown[])[0] ?? null) as never }),
});

/** Every value that arrived, in edge order. */
export const merge = defineNode({
  type: 'merge', version: 1, inputs: { items: port.array(port.any()) }, outputs: { out: port.array(port.any()) },
  run: ({ items }) => ({ out: (items ?? []) as never }),
});

export const math = defineNode({
  type: 'math', version: 1, inputs: { a: port.number(), b: port.number({ optional: true }) }, outputs: { out: port.number() },
  config: { op: field.select(['add', 'sub', 'mul', 'div', 'mod', 'min', 'max', 'pow'], 'add') },
  run: ({ a, b }, ctx) => {
    const [x, y] = [Number(a), Number(b ?? 0)];
    const op = String(ctx.config.op ?? 'add');
    if (op === 'div' && y === 0) throw new NodeError('division-by-zero', 'Cannot divide by zero.');
    const out = { add: x + y, sub: x - y, mul: x * y, div: x / y, mod: x % y, min: Math.min(x, y), max: Math.max(x, y), pow: x ** y }[op];
    if (out === undefined) throw new NodeError('bad-op', `Unknown operation ${op}.`);
    return { out };
  },
});
