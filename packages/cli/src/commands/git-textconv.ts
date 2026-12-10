// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { decodeFlowFlob, formatFlowFdl, writeFlowFdl } from '@initfinity/fdl';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { v1KindOf } from '../flowmerge-v1.js';

export default defineCommand({
  path: ['git', 'textconv'],
  summary: 'Print a flow as canonical text without layout (the git diff filter)',
  description:
    'Called by git for `git diff` and `git log -p` after `initfinity git setup`. Prints the flow in canonical FDL with node positions removed and edges sorted, so a diff shows what changed in the flow and not where nodes were dragged. Works for initfinity.flow/1 files (.fdl, .flow, .json and .flob); anything else is printed as it is. A file that cannot be read is printed unchanged, so a diff never fails.',
  examples: [{ cmd: 'initfinity git textconv flows/hello.fdl', why: 'See a flow the way git diff will (a .flob is read the same way)' }],
  input: z.object({ file: z.string().meta({ positional: true, description: 'Flow file (git passes a temporary copy)' }) }),
  output: z.object({ text: z.string() }),
  errors: ['NOT_FOUND'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  silent: true,
  handler: async (input, ctx) => {
    const file = path.resolve(ctx.cwd, input.file);
    let text: string;
    try {
      text = await canonical(ctx, file);
    } catch (err) {
      if (err instanceof CliError && err.code === 'NOT_FOUND') throw err;
      text = await ctx.fs.readText(file).catch(() => '');
    }
    // git reads stdout; without stdio wiring (tests, library use) the text is only returned.
    (ctx.stdio?.raw?.write ?? ctx.stdio?.write)?.(text);
    return { text };
  },
  render: (d) => d.text,
});

/** A flow/1 file (FDL 1, JSON or FLOB 1) as canonical FDL 1 without its layout; undefined for anything else. */
async function canonicalV1(ctx: import('../define.js').CommandContext, file: string): Promise<string | undefined> {
  const bytes = await ctx.fs.readFile(file);
  const kind = v1KindOf(bytes, new Uint8Array());
  if (!kind) return undefined;
  if (kind === 'fdl') return formatFlowFdl(new TextDecoder().decode(bytes), { stripLayout: true }).text;
  const flow = kind === 'flob' ? await decodeFlowFlob(bytes) : JSON.parse(new TextDecoder().decode(bytes));
  const { layout: _layout, ...rest } = flow as Record<string, unknown>;
  return writeFlowFdl(rest as never, { canonical: true }).text;
}

async function canonical(ctx: Parameters<typeof canonicalV1>[0], file: string): Promise<string> {
  // A file that is not flow/1 is shown as it is, so a diff never fails.
  return (await canonicalV1(ctx, file)) ?? (await ctx.fs.readText(file));
}
