// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';

const output = z.object({
  files: z.array(z.object({ path: z.string(), findings: z.array(z.object({ code: z.string(), message: z.string(), at: z.string() })) })),
  errors: z.number(),
});

export default defineCommand({
  path: ['pack', 'lint'],
  summary: 'Find module-level mutable state in pack source (IF1404)',
  description: 'Source that runs inline must not keep state outside run(). Reports top-level let and var, empty collections and removed globals. Exits 3 when it finds any.',
  keywords: ['module-level', 'mutable', 'IF1404'],
  examples: [{ cmd: 'initfinity pack lint src/echo.js', why: 'Scan one source file for shared state' }],
  input: z.object({ files: z.array(z.string()).min(1).meta({ positional: true, description: 'Source files (.js, .mjs, .ts)' }) }),
  output,
  errors: ['NOT_FOUND'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  untrusted: ['files[].findings[].message'],
  exitCode: (d) => (d.errors > 0 ? 3 : 0),
  async handler(input, ctx) {
    const { lintNodeSource } = await import('@initfinity/toolchain');
    const files = [];
    let errors = 0;
    for (const f of input.files) {
      const abs = path.resolve(ctx.cwd, f);
      if (!(await ctx.fs.exists(abs))) throw new CliError('NOT_FOUND', `No such file: ${f}`, { pointer: abs });
      const findings = lintNodeSource(await ctx.fs.readText(abs), f).map((d) => ({ code: d.code, message: d.message, at: d.path ?? f }));
      errors += findings.length;
      files.push({ path: f, findings });
    }
    return { files, errors };
  },
  render: (d) => [...d.files.flatMap((f) => f.findings.map((x) => `${x.at} ${x.code}: ${x.message}`)), `${d.files.length} file(s) linted, ${d.errors} finding(s)`].join('\n'),
});
