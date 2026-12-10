// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { execFile } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { projectFs } from '../project-fs.js';
import { msg } from '../run-messages.js';

/** Runs a builder as `node <source>` and reads the flow it prints. A `.ts` builder runs with type stripping. */
export const nodeBuilder = (cwd: string) => (source: string): Promise<unknown> => new Promise((resolve, reject) => {
  const args = source.endsWith('.ts') ? ['--experimental-strip-types', source] : [source];
  execFile(process.execPath, args, { cwd, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
    if (err) return reject(new CliError('INTERNAL', `The builder failed: ${stderr.trim() || err.message}`, { pointer: source }));
    try { resolve(JSON.parse(stdout)); } catch { reject(new CliError('INTERNAL', 'The builder must print the flow as JSON.', { pointer: source })); }
  });
});

const diag = z.object({ code: z.string(), severity: z.string(), message: z.string() });

export default defineCommand({
  path: ['build'],
  summary: 'Generate a flow file from its builder source',
  description: 'Runs the builder twice and refuses output that differs between runs (random ids). It writes the flow JSON and a .builder.lock beside it, and never overwrites a file edited by hand unless --force is given.',
  keywords: ['builder', 'generate', 'typescript'],
  examples: [],
  input: z.object({
    source: z.string().meta({ positional: true, description: 'Builder file that prints the flow as JSON' }),
    out: z.string().meta({ description: 'Flow JSON this builder owns' }),
    force: z.boolean().default(false).meta({ description: 'Overwrite output that was edited by hand' }),
  }),
  output: z.object({ ok: z.boolean(), overwritten: z.boolean(), diagnostics: z.array(diag) }),
  errors: ['NOT_FOUND', 'INTERNAL'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  exitCode: (d) => (d.ok ? 0 : 3),
  async handler(input, ctx) {
    const fs = projectFs(ctx);
    if ((await fs.read(input.source)) === undefined) throw new CliError('NOT_FOUND', msg('build.noSource', { file: input.source }), { pointer: path.resolve(ctx.cwd, input.source) });
    const tc = await import('@initfinity/toolchain');
    const run = (ctx.builderRunner as ((s: string) => Promise<unknown>) | undefined) ?? nodeBuilder(ctx.cwd);
    const r = await tc.build({ fs, source: input.source, out: input.out, run, force: input.force });
    return { ok: r.ok, overwritten: r.overwritten, diagnostics: r.diagnostics.map((d) => ({ code: d.code, severity: d.severity, message: d.message })) };
  },
  render: (d) => (d.ok ? 'Built.' : d.diagnostics.map((x) => `${x.code} ${x.message}`).join('\n')),
});
