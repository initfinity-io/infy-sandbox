// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { isFlowV1Bytes, isFlowV1Text, loadFlowV1, oldFormatError } from '../v1-flow.js';
import type { Flow } from '@initfinity/flow-schema';
import { diffFlows, renderDiff } from '../flowdiff.js';

const fieldChange = z.object({ key: z.string(), before: z.unknown().optional(), after: z.unknown().optional() });
const nodeRef = z.object({ id: z.string(), typeKey: z.string() });

export default defineCommand({
  path: ['diff'],
  summary: 'Show the semantic difference between two flows',
  description: 'Compares nodes, fields and edges by id, so reordering lines or moving nodes is not a change (use --layout to count moves). Works across FDL, JSON and FLOB.',
  keywords: ['compare', 'difference', 'different', 'changed', 'added', 'removed', 'branch', 'versions'],
  examples: [{ cmd: 'initfinity diff flows/hello.fdl flows/hello.fdl', why: 'Compare two files; identical files report no differences' }],
  input: z.object({
    a: z.string().meta({ positional: true, description: 'Original flow' }),
    b: z.string().meta({ positional: true, description: 'Changed flow' }),
    format: z.enum(['text', 'json', 'markdown']).default('text').meta({ description: 'Rendering of `text` in the result' }),
    layout: z.boolean().default(false).meta({ description: 'Count node moves as differences' }),
  }),
  output: z.object({
    identical: z.boolean(),
    nodes: z.object({ added: z.array(nodeRef), removed: z.array(nodeRef), changed: z.array(nodeRef.extend({ fields: z.array(fieldChange) })), moved: z.array(z.string()) }),
    edges: z.object({ added: z.array(z.string()), removed: z.array(z.string()) }),
    flow: z.object({ renamed: z.object({ before: z.string(), after: z.string() }).optional() }),
    text: z.string().optional(),
  }),
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE', 'FDL_PARSE'],
  scopes: [],
  untrusted: ['nodes.changed[].fields[].before', 'nodes.changed[].fields[].after', 'flow.renamed.before', 'flow.renamed.after'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const load = async (p: string) => {
      const abs = path.resolve(ctx.cwd, p);
      if (!(await ctx.fs.exists(abs))) throw new CliError('NOT_FOUND', `No such file: ${p}`, { pointer: p });
      const ok = path.extname(abs).toLowerCase() === '.flob' ? isFlowV1Bytes(await ctx.fs.readFile(abs)) : isFlowV1Text(await ctx.fs.readText(abs));
      if (!ok) throw oldFormatError(p);
      return (await loadFlowV1(ctx, p)).flow as unknown as Flow;
    };
    const d = diffFlows(await load(input.a), await load(input.b), { layout: input.layout });
    return input.format === 'json' ? d : { ...d, text: renderDiff(d, input.format) };
  },
  render: (d) => (d as { text?: string }).text ?? JSON.stringify(d, null, 2),
});
