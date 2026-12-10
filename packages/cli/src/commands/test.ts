// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { projectFs } from '../project-fs.js';
import { msg } from '../run-messages.js';
import { loadFlowV1 } from '../v1-flow.js';

const TEST_EXIT = { pass: 0, review: 3, fail: 3, recorded: 0, updated: 0, unchanged: 0 } as const;

export default defineCommand({
  path: ['test'],
  summary: 'Replay a recorded run against the current flow',
  description: 'Replays the stored log with every effect served from it, so no network or secrets are needed, then compares outputs and trace shape. --record stores a live run as the test; --update re-records after you confirm.',
  keywords: ['replay', 'regression', 'golden', 'record'],
  examples: [{ cmd: 'initfinity test flows/hello.fdl --record', why: 'Record a run as the flow\'s test' }],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Flow file (FDL 1, FLOB, or initfinity.flow/1 JSON); the test is stored beside it as <name>.test.json' }),
    record: z.boolean().default(false).meta({ description: 'Run the flow live and store the run as its test' }),
    update: z.boolean().default(false).meta({ description: 'Re-record after confirming' }),
    yes: z.boolean().default(false).meta({ description: 'Confirm --update without asking' }),
  }),
  output: z.object({
    result: z.enum(['pass', 'fail', 'review', 'recorded', 'updated', 'unchanged']),
    firstDifference: z.object({ kind: z.string(), activation: z.string().optional() }).optional(),
    assertionFailed: z.string().optional(),
    diagnostics: z.array(z.object({ code: z.string(), message: z.string() })),
    next: z.string().optional(),
  }),
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE', 'CONFLICT'],
  scopes: [],
  effect: 'write',
  idempotent: false,
  exitCode: (d) => TEST_EXIT[d.result],
  async handler(input, ctx) {
    const fs = projectFs(ctx);
    const { flow } = await loadFlowV1(ctx, input.file);
    const testPath = input.file.replace(/\.(json|fdl|flow|flob)$/i, '') + '.test.json';
    const exists = (await fs.read(testPath)) !== undefined;

    const [rt, tc, std, hn] = await Promise.all([import('@initfinity/runtime'), import('@initfinity/toolchain'), import('@initfinity/nodes-std'), import('@initfinity/host-node')]);
    const nh = hn.createNodeHost({ nodes: std.stdImpls(), permissions: { net: false, fs: false, env: false, exec: false, code: true, secrets: false, caps: [] } });
    const compiled = rt.compile(flow, std.stdRegistry(), nh.info);
    const errors = compiled.diagnostics.filter((d) => d.severity === 'error');
    if (!compiled.plan || errors.length > 0) throw new CliError('USAGE_INVALID_VALUE', msg('run.invalid', { codes: errors.map((d) => d.code).join(', ') }), { pointer: input.file });
    const plan = compiled.plan;
    const host = nh.forPlan(plan);
    try {
      if (input.record) {
        if (exists) throw new CliError('CONFLICT', msg('test.exists', { file: testPath }), { pointer: testPath });
        await tc.createTest({ fs, path: testPath, plan, host });
        return { result: 'recorded' as const, diagnostics: [] };
      }
      if (!exists) throw new CliError('NOT_FOUND', msg('test.noTest', { file: testPath }), { pointer: testPath });
      if (input.update) {
        const r = await tc.updateTestFile({ fs, path: testPath, plan, host, confirm: async () => input.yes || ctx.confirm('Replace the recorded run with a fresh one?') });
        return { result: r.updated ? 'updated' as const : 'unchanged' as const, diagnostics: [], ...(r.prompted && !r.updated ? { next: msg('test.updateDeclined') } : {}) };
      }
      const r = (await tc.runTestFile({ fs, path: testPath, plan, host }))!;
      return {
        result: r.result, diagnostics: r.diagnostics.map((d) => ({ code: d.code, message: d.message })),
        ...(r.firstDifference ? { firstDifference: { kind: r.firstDifference.kind, ...(r.firstDifference.activation ? { activation: r.firstDifference.activation } : {}) } } : {}),
        ...(r.assertionFailed ? { assertionFailed: r.assertionFailed } : {}),
        ...(r.result === 'review' ? { next: msg('test.review') } : {}),
      };
    } finally { host.dispose(); nh.dispose(); }
  },
  render: (d) => [d.result, ...(d.firstDifference ? [`first difference: ${d.firstDifference.kind}${d.firstDifference.activation ? ` at ${d.firstDifference.activation}` : ''}`] : []), ...(d.assertionFailed ? [`assertion failed: ${d.assertionFailed}`] : []), ...d.diagnostics.map((x) => `${x.code} ${x.message}`), ...(d.next ? [d.next] : [])].join('\n'),
});
