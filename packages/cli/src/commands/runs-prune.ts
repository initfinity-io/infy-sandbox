// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';

const DAY = 86_400_000;
const output = z.object({
  dir: z.string(),
  kept: z.number(),
  removed: z.array(z.object({ id: z.string(), bytes: z.number() })),
  freedBytes: z.number(),
  applied: z.boolean(),
  next: z.string().optional(),
});

export default defineCommand({
  path: ['runs', 'prune'],
  summary: 'Delete old local run logs from .infy/runs',
  description: 'Lists the stored runs that are older than --older-than days, or past the newest --keep runs, and deletes them only with --yes (or on confirmation). Without --yes in a script it only reports. A run you may still resume should be kept.',
  keywords: ['clean', 'delete', 'old', 'history', 'disk'],
  examples: [{ cmd: 'initfinity runs prune --older-than 14 --keep 20', why: 'Preview which run logs would go' }],
  input: z.object({
    olderThan: z.number().min(0).optional().meta({ description: 'Remove runs last changed more than this many days ago' }),
    keep: z.number().int().min(0).optional().meta({ description: 'Keep only the newest this many runs' }),
    yes: z.boolean().default(false).meta({ description: 'Delete without asking' }),
  }),
  output,
  errors: ['USAGE_MISSING_ARGUMENT'],
  scopes: [],
  effect: 'destructive',
  idempotent: false,
  async handler(input, ctx) {
    if (input.olderThan === undefined && input.keep === undefined) throw new CliError('USAGE_MISSING_ARGUMENT', 'Give --older-than <days>, --keep <count>, or both.', { pointer: '--older-than' });
    const host = await import('@initfinity/host-node');
    const dir = path.join(ctx.cwd, '.infy', 'runs');
    const store = host.fileRunStore(dir);
    const now = ctx.now?.() ?? Date.now();
    const all = (await Promise.all((await store.list()).map(async (id) => ({ id, st: await store.stat(id) })))).flatMap((r) => (r.st ? [{ id: r.id, ...r.st }] : []));
    all.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const doomed = all.filter((r, i) => (input.keep !== undefined && i >= input.keep) || (input.olderThan !== undefined && now - r.mtimeMs > input.olderThan * DAY));
    const removed = doomed.map((r) => ({ id: r.id, bytes: r.bytes }));
    const freedBytes = removed.reduce((n, r) => n + r.bytes, 0);
    const go = removed.length > 0 && (input.yes || (await ctx.confirm(`Delete ${removed.length} run log(s)?`)));
    if (go) for (const r of removed) await store.remove(r.id);
    return { dir, kept: all.length - (go ? removed.length : 0), removed, freedBytes, applied: go, ...(removed.length > 0 && !go ? { next: 'Run again with --yes to delete them.' } : {}) };
  },
  render: (d) => [`${d.applied ? 'removed' : 'would remove'} ${d.removed.length} run(s), ${d.freedBytes} bytes; ${d.kept} kept`, ...(d.next ? [d.next] : [])].join('\n'),
});
