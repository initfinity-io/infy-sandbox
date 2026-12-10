// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { findConfig } from '../config.js';
import { expandPaths, reportPath } from '../flowpaths.js';
import { CLI_VERSION } from './version.js';
import path from 'node:path';
import { checkV1, isV1Text, type V1Diagnostic } from '../check-v1.js';
import { readFlowText } from '../v1-flow.js';
import { CliError } from '../errors.js';

const diagnostic = z.object({
  severity: z.enum(['error', 'warning']),
  code: z.string(),
  message: z.string(),
  line: z.number(),
  column: z.number(),
  endColumn: z.number().optional(),
  nodeId: z.string().optional(),
  path: z.string().optional(),
  slug: z.string().optional(),
  });

const output = z.object({
  files: z.array(z.object({ path: z.string(), format: z.enum(['fdl', 'json', 'flob']), ok: z.boolean(), diagnostics: z.array(diagnostic) })),
  summary: z.object({ files: z.number(), errors: z.number(), warnings: z.number() }),
  /** GitHub workflow commands or SARIF, when --format asks for them. */
  text: z.string().optional(),
});

type Output = z.infer<typeof output>;

/** Escapes for GitHub workflow commands: message text, or a property value when `prop` is set. */
function gh(s: string, prop = false): string {
  const out = s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  return prop ? out.replace(/:/g, '%3A').replace(/,/g, '%2C') : out;
}

export function toGithub(files: Output['files'], cwd: string): string {
  const lines: string[] = [];
  for (const f of files) {
    const rel = reportPath(f.path, cwd);
    for (const d of f.diagnostics) {
      const level = d.severity === 'error' ? 'error' : 'warning';
      lines.push(`::${level} file=${gh(rel, true)},line=${d.line},col=${d.column}${d.endColumn ? `,endColumn=${d.endColumn}` : ''},title=${gh(d.code, true)}::${gh(d.message)}`);
    }
  }
  return lines.join('\n');
}

export function toSarif(files: Output['files'], cwd: string, version: string): string {
  const rules = new Map<string, string>();
  const results = files.flatMap((f) =>
    f.diagnostics.map((d) => {
      rules.set(d.code, d.code);
      return {
        ruleId: d.code,
        level: d.severity === 'error' ? 'error' : 'warning',
        message: { text: d.message },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: reportPath(f.path, cwd) },
              region: { startLine: d.line, startColumn: d.column, ...(d.endColumn ? { endColumn: d.endColumn } : {}) },
            },
          },
        ],
      };
    }),
  );
  return JSON.stringify({
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{ tool: { driver: { name: 'initfinity', version, informationUri: 'https://initfinity.io/docs/cli', rules: [...rules.keys()].map((id) => ({ id })) } }, results }],
  });
}

async function loadBaseline(ctx: Parameters<typeof expandPaths>[0], file: string): Promise<Record<string, unknown>> {
  const abs = path.resolve(ctx.cwd, file);
  if (!(await ctx.fs.exists(abs))) throw new CliError('NOT_FOUND', `No such file: ${file}`, { pointer: abs });
  const { text, ext } = await readFlowText(ctx, abs);
  const v1 = await checkV1(text, ext, false);
  if (!v1.flow) throw new CliError('USAGE_INVALID_VALUE', `${file} is not a valid flow to compare against`, { pointer: abs });
  return v1.flow;
}

async function againstDiagnostics(prev: Record<string, unknown>, next: Record<string, unknown>): Promise<V1Diagnostic[]> {
  const { checkAgainst, contractOf } = await import('@initfinity/toolchain');
  const report = checkAgainst(contractOf(prev as never), contractOf(next as never));
  return report.diagnostics.map((d) => ({ severity: d.severity === 'error' ? 'error' as const : 'warning' as const, code: d.code, slug: d.slug, message: d.message, line: 1, column: 1, ...(d.path ? { path: d.path } : {}) }));
}

export default defineCommand({
  path: ['check'],
  summary: 'Parse, validate and lint flow files',
  description: 'Reads initfinity.flow/1 files (.json, or .fdl written as FDL 1) and checks structure, ports and types; directories are scanned. --against compares the contract with an earlier version. Any other flow file is reported as `flow-format-old`. Exits 3 when any error is found.',
  keywords: ['validate', 'lint', 'verify', 'problems', 'errors', 'warnings', 'diagnostics', 'valid', 'invalid', 'ok', 'correct'],
  examples: [
    { cmd: 'initfinity check flows/hello.fdl', why: 'Check one file' },
    { cmd: 'initfinity check flows --strict', why: 'Check a directory and treat warnings as errors' },
  ],
  input: z.object({
    paths: z.array(z.string()).default([]).meta({ positional: true, description: 'Files or directories (default: current directory)' }),
    strict: z.boolean().default(false).meta({ description: 'Treat warnings as errors' }),
    format: z.enum(['text', 'github', 'sarif']).default('text').meta({ description: 'github prints workflow annotations; sarif prints SARIF 2.1.0. Both go in `text`' }),
    against: z.string().optional().meta({ description: 'Earlier version of the flow; a breaking contract change without a new major version is IF1402' }),
  }),
  output,
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE', 'CATALOG_MISSING'],
  scopes: [],
  untrusted: ['files[].diagnostics[].message'],
  effect: 'read',
  idempotent: true,
  exitCode: (data) => (data.summary.errors > 0 ? 3 : 0),
  handler: async (input, ctx) => {
    const files = await expandPaths(ctx, input.paths);
    const rules = (await findConfig(ctx.fs, ctx.cwd)).config.rules ?? {};
    const results: z.infer<typeof output>['files'] = [];
    const baseline = input.against ? await loadBaseline(ctx, input.against) : undefined;
    let errors = 0;
    let warnings = 0;
    for (const file of files) {
      const { text: raw, ext: textExt, problem } = await readFlowText(ctx, file);
      const ext = path.extname(file).toLowerCase();
      const format = ext === '.fdl' ? ('fdl' as const) : ext === '.flob' ? ('flob' as const) : ('json' as const);
      const v1 = problem
        ? { diagnostics: [{ severity: 'error' as const, code: 'invalid-flob', message: problem, line: 1, column: 1 }], flow: undefined }
        : isV1Text(raw, textExt)
          ? await checkV1(raw, textExt, input.strict)
          : { diagnostics: [{ severity: 'error' as const, code: 'flow-format-old', message: 'Not an initfinity.flow/1 file. If it came from the Initfinity web app, open it there and save it again.', line: 1, column: 1 }], flow: undefined };
      const all: V1Diagnostic[] = [...v1.diagnostics];
      if (v1.flow && baseline) all.push(...(await againstDiagnostics(baseline, v1.flow)));
      const diagnostics = all
        .filter((d) => rules[d.code] !== 'off')
        .map((d) => (rules[d.code] === 'warn' ? { ...d, severity: 'warning' as const } : rules[d.code] === 'error' ? { ...d, severity: 'error' as const } : d))
        .map((d) => (input.strict && d.severity === 'warning' ? { ...d, severity: 'error' as const } : d))
        .sort((a, b) => a.line - b.line || a.column - b.column);
      const e = diagnostics.filter((d) => d.severity === 'error').length;
      errors += e;
      warnings += diagnostics.length - e;
      results.push({ path: file, format, ok: e === 0, diagnostics });
    }
    const text = input.format === 'github' ? toGithub(results, ctx.cwd) : input.format === 'sarif' ? toSarif(results, ctx.cwd, CLI_VERSION) : undefined;
    return { files: results, summary: { files: files.length, errors, warnings }, ...(text !== undefined ? { text } : {}) };
  },
  render: (data, ctx) => {
    if (data.text !== undefined) return data.text;
    const lines: string[] = [];
    for (const f of data.files) {
      const rel = reportPath(f.path, ctx.cwd);
      for (const d of f.diagnostics) lines.push(`${rel}:${d.line}:${d.column} ${d.severity} ${d.code}: ${d.message}`);
    }
    const { files, errors, warnings } = data.summary;
    lines.push(`${files} file${files === 1 ? '' : 's'} checked: ${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`);
    return lines.join('\n');
  },
});
