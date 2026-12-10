// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { formatFlowFdl } from '@initfinity/fdl';
import { isFlowV1Text } from '../v1-flow.js';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { findConfig } from '../config.js';
import { expandPaths, reportPath } from '../flowpaths.js';

const output = z.object({
  files: z.array(z.object({ path: z.string(), changed: z.boolean(), ok: z.boolean(), error: z.string().optional() })),
  /** Formatted text, only when --stdout is used. */
  text: z.string().optional(),
  summary: z.object({ files: z.number(), changed: z.number(), failed: z.number() }),
});

export default defineCommand({
  path: ['format'],
  summary: 'Rewrite FDL files in canonical form',
  description:
    'Rewrites FDL 1 files in place. With --check nothing is written and the exit code is 3 when a file would change. Files with errors are left untouched.',
  keywords: ['pretty', 'print', 'prettify', 'tidy', 'whitespace', 'indentation', 'clean', 'canonical', 'normalise', 'style'],
  examples: [
    { cmd: 'initfinity format flows/hello.fdl --check', why: 'Fail in CI when a file is not canonical' },
    { cmd: 'initfinity format flows/hello.fdl', why: 'Rewrite the file in place' },
  ],
  input: z.object({
    paths: z.array(z.string()).default([]).meta({ positional: true, description: 'Files or directories (default: current directory)' }),
    check: z.boolean().default(false).meta({ description: 'Do not write; report files that would change' }),
    stdout: z.boolean().default(false).meta({ description: 'Print the formatted text of a single file instead of writing it' }),
    'strip-layout': z.boolean().default(false).meta({ description: 'Drop node positions so layout moves do not show up in diffs' }),
  }),
  output,
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE', 'FDL_PARSE'],
  scopes: [],
  untrusted: ['files[].error'],
  effect: 'write',
  idempotent: true,
  exitCode: (data) => (data.files.some((f) => !f.ok || f.error === 'would change') ? 3 : 0),
  handler: async (input, ctx) => {
    const files = await expandPaths(ctx, input.paths, ['fdl']);
    if (input.stdout && files.length !== 1) {
      throw new CliError('USAGE_INVALID_VALUE', '--stdout needs exactly one file', { pointer: '--stdout' });
    }
    const stripLayout = input['strip-layout'] || ((await findConfig(ctx.fs, ctx.cwd)).config.format?.stripLayout ?? false);
    const results: z.infer<typeof output>['files'] = [];
    let text: string | undefined;
    for (const file of files) {
      const source = await ctx.fs.readText(file);
      if (!isFlowV1Text(source)) {
        results.push({ path: file, changed: false, ok: false, error: 'not FDL 1 (needs a "#fdl 1" first line)' });
        continue;
      }
      const r = formatFlowFdl(source, { stripLayout });
      if (!r.ok) {
        const first = r.diagnostics.find((d) => d.severity === 'error');
        results.push({ path: file, changed: false, ok: false, error: first ? `${first.line}:${first.column} ${first.message}` : 'parse error' });
        continue;
      }
      if (input.stdout) text = r.text;
      else if (input.check) {
        results.push({ path: file, changed: r.changed, ok: true, ...(r.changed ? { error: 'would change' } : {}) });
        continue;
      } else if (r.changed) await ctx.fs.writeFile(file, r.text);
      results.push({ path: file, changed: r.changed, ok: true });
    }
    return {
      files: results,
      ...(text !== undefined ? { text } : {}),
      summary: { files: files.length, changed: results.filter((f) => f.changed).length, failed: results.filter((f) => !f.ok).length },
    };
  },
  render: (data, ctx) => {
    if (data.text !== undefined) return data.text.replace(/\n$/, '');
    const rel = (p: string) => reportPath(p, ctx.cwd);
    const lines = data.files.filter((f) => f.changed || !f.ok).map((f) => `${rel(f.path)}: ${f.ok ? (f.error ?? 'formatted') : `not formatted (${f.error})`}`);
    lines.push(`${data.summary.files} file(s), ${data.summary.changed} changed, ${data.summary.failed} failed`);
    return lines.join('\n');
  },
});
