// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Json } from '@initfinity/node-api';

/** `a.b[0].c` style paths; no wildcards. */
export function readPath(value: unknown, path: string): unknown {
  let cur: unknown = value;
  for (const part of path.split(/[.[\]]+/).filter(Boolean)) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export const json = defineNode({
  type: 'json', version: 1, inputs: { in: port.any() }, outputs: { out: port.any() },
  config: { op: field.select(['parse', 'stringify', 'get'], 'get'), path: field.string({ optional: true }) },
  run: ({ in: v }, ctx) => {
    const op = String(ctx.config.op ?? 'get');
    if (op === 'stringify') return { out: JSON.stringify(v ?? null) };
    if (op === 'parse') {
      try { return { out: JSON.parse(String(v)) as Json }; } catch { throw new NodeError('parse-error', 'The input is not valid JSON.'); }
    }
    const got = readPath(v, String(ctx.config.path ?? ''));
    return { out: (got === undefined ? null : got) as Json };
  },
});

/** Replaces `{{path}}` in `template` with values from `values`; a missing path becomes an empty string. */
export const template = defineNode({
  type: 'text.template', version: 1, inputs: { values: port.any({ optional: true }) }, outputs: { out: port.string() },
  config: { template: field.string() },
  run: ({ values }, ctx) => ({
    out: String(ctx.config.template ?? '').replace(/\{\{\s*([^}]*?)\s*\}\}/g, (_m, p: string) => {
      const v = readPath(values, p);
      return v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
    }),
  }),
});

export const stateGet = defineNode({
  type: 'state.get', version: 1, inputs: { after: port.any({ optional: true }) }, outputs: { out: port.any() },
  config: { key: field.string() },
  run: async (_i, ctx) => ({ out: ((await ctx.state.get(String(ctx.config.key))) ?? null) as Json }),
});

export const stateSet = defineNode({
  type: 'state.set', version: 1, inputs: { in: port.any() }, outputs: { out: port.any() },
  config: { key: field.string() },
  run: async ({ in: v }, ctx) => { await ctx.state.set(String(ctx.config.key), (v ?? null) as Json); return { out: (v ?? null) as Json }; },
});
