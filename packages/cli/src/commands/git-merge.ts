// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { describeV1Conflicts, mergeFlowFilesV1, v1KindOf } from '../flowmerge-v1.js';

export default defineCommand({
  path: ['git', 'merge-driver'],
  summary: 'Merge three versions of a flow by node and edge (the git merge driver)',
  description:
    'Called by git for flow files after `initfinity git setup`; you rarely run it yourself. Merges the common ancestor, your version and theirs by node id and edge ends, so reordering lines, moving nodes and edits to different nodes or fields never conflict. Two sides changing the same field differently, or one editing a node the other removed, leaves git-style conflict markers on just those lines and exits 6. The result is written over <ours>, as git expects. Binary flow files are decoded, merged and written back; they cannot hold conflict markers, so on a clash they keep your version and the conflicts are listed.',
  examples: [{ cmd: 'initfinity git merge-driver base.fdl ours.fdl theirs.fdl --path flows/hello.fdl', why: 'What git runs for a merge of flows/hello.fdl' }],
  input: z.object({
    base: z.string().meta({ positional: true, description: 'Common ancestor (git %O)' }),
    ours: z.string().meta({ positional: true, description: 'Your version; the result is written here (git %A)' }),
    theirs: z.string().meta({ positional: true, description: 'The other version (git %B)' }),
    path: z.string().optional().meta({ description: 'Path in the repository (git %P); its extension picks the format' }),
    'marker-size': z.coerce.number().int().min(1).max(64).default(7).meta({ description: 'Length of conflict markers (git %L)' }),
  }),
  output: z.object({ file: z.string(), status: z.literal('merged') }),
  errors: ['NOT_FOUND', 'CONFLICT'],
  scopes: [],
  effect: 'write',
  idempotent: false,
  silent: true,
  handler: async (input, ctx) => {
    const readBytes = async (f: string) => {
      try {
        return await ctx.fs.readFile(path.resolve(ctx.cwd, f));
      } catch (err) {
        throw new CliError('NOT_FOUND', `Cannot read ${f}`, { pointer: f, cause: err });
      }
    };
    const name = input.path ?? input.ours;
    const [bBytes, oBytes, tBytes] = [await readBytes(input.base), await readBytes(input.ours), await readBytes(input.theirs)];
    const v1 = v1KindOf(oBytes, tBytes);
    if (v1) {
      const dec = new TextDecoder();
      const side = (b: Uint8Array) => (v1 === 'flob' ? b : dec.decode(b));
      const r = await mergeFlowFilesV1({ kind: v1, base: side(bBytes), ours: side(oBytes), theirs: side(tBytes), markerSize: input['marker-size'] });
      const target = path.resolve(ctx.cwd, input.ours);
      if (r.status === 'merged') {
        await ctx.fs.writeFile(target, r.bytes ?? r.text ?? '');
        return { file: name, status: 'merged' as const };
      }
      if (r.text !== undefined) await ctx.fs.writeFile(target, r.text);
      const why = r.status === 'unreadable' ? r.problem : describeV1Conflicts(r.conflicts);
      throw new CliError('CONFLICT', `${name}: ${why}`, {
        pointer: name,
        hint: v1 === 'flob' ? 'A .flob cannot hold conflict markers, so it keeps your version. Convert the three versions with `initfinity convert <file> --to fdl`, merge those, and convert back.' : 'The whole file is marked as a conflict. Edit it, then `git add` it.',
      });
    }
    throw new CliError('CONFLICT', `${name}: not an initfinity.flow/1 file, so it cannot be merged automatically`, { pointer: name, hint: 'Resolve it by hand, or open the three versions in the Initfinity web app to convert them first.' });
  },
  render: (d) => `${d.file}: merged`,
});
