// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { describeV1Conflicts, mergeFlowFilesV1, v1KindOf } from '../flowmerge-v1.js';

export default defineCommand({
  path: ['merge'],
  summary: 'Merge two changed versions of a flow with their common ancestor',
  description:
    'Three-way merge by node id and edge ends, the same engine as the git merge driver. Edits to different nodes or fields merge cleanly, and layout never conflicts. Binary flow files work too: the result then needs -o, and a clash is reported but cannot be marked in the file. Without -o the merged flow is printed; with -o it is written there (the inputs are never changed). Two sides changing the same field differently leaves git-style conflict markers on just those lines and exits 6.',
  keywords: ['three-way', 'conflict', 'branch', 'combine', 'resolve'],
  examples: [{ cmd: 'initfinity merge base.fdl ours.fdl theirs.fdl -o merged.fdl', why: 'Merge two edited copies of a flow into merged.fdl' }],
  input: z.object({
    base: z.string().meta({ positional: true, description: 'Common ancestor' }),
    ours: z.string().meta({ positional: true, description: 'Your version' }),
    theirs: z.string().meta({ positional: true, description: 'The other version' }),
    output: z.string().optional().meta({ alias: 'o', description: 'Write the result here instead of printing it' }),
  }),
  output: z.object({ file: z.string().optional(), text: z.string().optional(), status: z.literal('merged') }),
  errors: ['NOT_FOUND', 'CONFLICT'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const bytes = async (f: string) => {
      try {
        return await ctx.fs.readFile(path.resolve(ctx.cwd, f));
      } catch (err) {
        throw new CliError('NOT_FOUND', `Cannot read ${f}`, { pointer: f, cause: err });
      }
    };
    const [bB, oB, tB] = [await bytes(input.base), await bytes(input.ours), await bytes(input.theirs)];
    const v1 = v1KindOf(oB, tB);
    if (v1) {
      const dec = new TextDecoder();
      const side = (b: Uint8Array) => (v1 === 'flob' ? b : dec.decode(b));
      if (v1 === 'flob' && !input.output) throw new CliError('USAGE_MISSING_VALUE', 'A merged .flob is binary; give -o <file>', { pointer: '--output' });
      const r = await mergeFlowFilesV1({ kind: v1, base: side(bB), ours: side(oB), theirs: side(tB) });
      if (r.status === 'merged') {
        if (input.output) await ctx.fs.writeFile(path.resolve(ctx.cwd, input.output), r.bytes ?? r.text ?? '');
        else (ctx.stdio?.raw?.write ?? ctx.stdio?.write)?.(r.text ?? '');
        return { ...(input.output ? { file: input.output } : { text: r.text }), status: 'merged' as const };
      }
      if (r.text !== undefined) {
        if (input.output) await ctx.fs.writeFile(path.resolve(ctx.cwd, input.output), r.text);
        else (ctx.stdio?.raw?.write ?? ctx.stdio?.write)?.(r.text);
      }
      throw new CliError('CONFLICT', r.status === 'unreadable' ? r.problem : describeV1Conflicts(r.conflicts), { pointer: input.ours, hint: v1 === 'flob' ? 'Nothing was written. Convert the three versions with `initfinity convert <file> --to fdl`, merge those, and convert back.' : 'The whole file is marked as a conflict. Resolve it by hand.' });
    }
    throw new CliError('CONFLICT', `${input.ours} is not an initfinity.flow/1 file, so it cannot be merged automatically`, { pointer: input.ours, hint: 'Open the three versions in the Initfinity web app to convert them, then merge those.' });
  },
  render: (d) => d.text ?? `${d.file}: merged`,
});
