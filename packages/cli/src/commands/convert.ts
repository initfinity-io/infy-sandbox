// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { decodeFlowFlob, encodeFlowFlob, parseFlowFdl, serializeFlow } from '@initfinity/fdl';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { formatOf } from '../flowpaths.js';
import { isFlowV1Bytes, isFlowV1Text, oldFormatError } from '../v1-flow.js';

const TARGETS = ['fdl', 'json', 'flob'] as const;

const output = z.object({
  from: z.enum(TARGETS),
  to: z.enum(TARGETS),
  out: z.string().optional(),
  bytes: z.number(),
  /** Flow properties the target format cannot carry. */
  dropped: z.array(z.string()),
  text: z.string().optional(),
});

export default defineCommand({
  path: ['convert'],
  summary: 'Convert a flow between FDL 1, JSON and FLOB 1',
  description:
    'The target comes from --to, then from the extension of --out, then defaults to FDL (or JSON when the input is FDL). FLOB is binary and needs --out.',
  keywords: ['export', 'import', 'transform', 'translate', 'json', 'flob', 'fdl', 'format', 'conversion'],
  examples: [
    { cmd: 'initfinity convert flows/hello.fdl --to json', why: 'Print the flow as JSON' },
    { cmd: 'initfinity convert flows/hello.fdl --out hello.flob', why: 'Write a compact binary file' },
  ],
  input: z.object({
    input: z.string().meta({ positional: true, description: 'Source file (.fdl, .flow, .json or .flob)' }),
    to: z.enum(TARGETS).optional().meta({ description: 'Target format' }),
    out: z.string().optional().meta({ alias: 'o', description: 'Write to this file instead of stdout' }),
  }),
  output,
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE', 'FDL_PARSE'],
  scopes: [],
  untrusted: ['text'],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const src = path.resolve(ctx.cwd, input.input);
    const exists = await ctx.fs.exists(src);
    if (exists && formatOf(src) === 'flob') {
      const bytes = await ctx.fs.readFile(src);
      if (isFlowV1Bytes(bytes)) {
        try { return await convertV1(input, ctx, src, { flow: await decodeFlowFlob(bytes) }); } catch (e) {
          if (e instanceof CliError) throw e;
          throw new CliError('FDL_PARSE', `${input.input}: ${e instanceof Error ? e.message : String(e)}`, { pointer: input.input });
        }
      }
    }
    const text = exists && formatOf(src) !== 'flob' ? await ctx.fs.readText(src) : undefined;
    if (text !== undefined && isFlowV1Text(text)) return convertV1(input, ctx, src, { text });
    if (!exists) throw new CliError('NOT_FOUND', `No such file: ${input.input}`, { pointer: input.input });
    throw oldFormatError(input.input);
  },
  render: (data) => (data.text !== undefined ? data.text.replace(/\n$/, '') : `Wrote ${data.out} (${data.to}, ${data.bytes} bytes)`),
});

/** `initfinity.flow/1` files: FDL 1, JSON and FLOB 1 convert in every direction. */
async function convertV1(input: { input: string; to?: 'fdl' | 'json' | 'flob' | undefined; out?: string | undefined }, ctx: import('../define.js').CommandContext, src: string, source: { text: string } | { flow: unknown }): Promise<z.infer<typeof output>> {
  const from = 'flow' in source ? 'flob' : formatOf(src) === 'fdl' ? 'fdl' : 'json';
  const outExt = input.out ? formatOf(input.out) : undefined;
  const to = input.to ?? outExt ?? (from === 'fdl' ? 'json' : 'fdl');
  if (to === 'flob' && !input.out) throw new CliError('USAGE_INVALID_VALUE', 'FLOB is binary; pass --out <file>', { pointer: '--out' });
  let flow: unknown;
  if ('flow' in source) flow = source.flow;
  else if (from === 'fdl') {
    const p = parseFlowFdl(source.text);
    if (!p.ok) {
      const bad = p.diagnostics.find((d) => d.severity === 'error');
      throw new CliError('FDL_PARSE', `${input.input}:${bad?.line ?? 1}:${bad?.column ?? 1} ${bad?.message ?? 'could not be read'}`, { pointer: input.input });
    }
    flow = p.flow;
  } else flow = JSON.parse(source.text);
  const payload: string | Uint8Array = to === 'flob' ? await encodeFlowFlob(flow as never) : to === 'json' ? JSON.stringify(flow, null, 2) + '\n' : serializeFlow(flow as never);
  const bytes = typeof payload === 'string' ? new TextEncoder().encode(payload).length : payload.length;
  if (input.out) {
    await ctx.fs.writeFile(path.resolve(ctx.cwd, input.out), payload);
    return { from, to, out: input.out, bytes, dropped: [] };
  }
  return { from, to, bytes, dropped: [], text: payload as string };
}
