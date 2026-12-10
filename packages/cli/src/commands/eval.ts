// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { projectFs } from '../project-fs.js';
import { msg } from '../run-messages.js';
import { loadFlowV1 } from '../v1-flow.js';
import { withModules } from '../modules-v1.js';
import { llmFromEnv } from '../local-host.js';

const output = z.object({
  cases: z.array(z.object({ name: z.string(), status: z.enum(['scored', 'no-recording', 'review']), score: z.number() })),
  mean: z.number(),
  passed: z.boolean(),
  recorded: z.boolean(),
  next: z.string().optional(),
});

export default defineCommand({
  path: ['eval'],
  summary: 'Score a flow against a file of cases',
  description: 'An eval file (initfinity.eval/1) names a flow and lists cases with inputs and expected outputs. Cases replay their stored recording, so CI is free and repeatable; --live runs them for real and stores the new recordings after you confirm. Set "scorer": "judge" (and optional "criteria") in the file to have a model grade each case on a live run; the score is stored beside the recording, so replays stay free. The judge model comes from INFY_LLM_MODEL, INFY_LLM_KEY and INFY_LLM_BASE_URL (or INFY_LLM_PROVIDER=anthropic). Exits 3 when the mean score is under --min-score or a case has no usable recording.',
  keywords: ['evaluate', 'score', 'benchmark', 'cases', 'model'],
  examples: [{ cmd: 'initfinity eval evals/hello.eval.json --live --yes', why: 'Run every case for real and store the recordings' }],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Eval file (initfinity.eval/1)' }),
    live: z.boolean().default(false).meta({ description: 'Run the cases for real instead of replaying recordings' }),
    minScore: z.number().min(0).max(1).default(1).meta({ description: 'Lowest mean score that passes' }),
    yes: z.boolean().default(false).meta({ description: 'Store --live recordings without asking' }),
  }),
  output,
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE'],
  scopes: [],
  effect: 'write',
  idempotent: false,
  exitCode: (d) => (d.passed ? 0 : 3),
  async handler(input, ctx) {
    const fs = projectFs(ctx);
    const raw = await fs.read(input.file);
    if (raw === undefined) throw new CliError('NOT_FOUND', `No such file: ${input.file}`, { pointer: path.resolve(ctx.cwd, input.file) });
    const [rt, tc, std, hn] = await Promise.all([import('@initfinity/runtime'), import('@initfinity/toolchain'), import('@initfinity/nodes-std'), import('@initfinity/host-node')]);
    let file: import('@initfinity/toolchain').EvalFile;
    try { file = JSON.parse(raw); } catch { throw new CliError('USAGE_INVALID_VALUE', msg('eval.badJson'), { pointer: input.file }); }
    if (file.format !== tc.EVAL_FORMAT || !Array.isArray(file.cases) || typeof file.flow !== 'string') throw new CliError('USAGE_INVALID_VALUE', msg('eval.notEval'), { pointer: input.file });
    const { flow } = await loadFlowV1(ctx, path.join(path.dirname(input.file), file.flow));
    const nodes = std.stdImpls() as Record<string, unknown>;
    const modules = withModules(rt, flow as never, std.stdRegistry(), nodes);
    const nh = hn.createNodeHost({ nodes: nodes as never, permissions: { net: false, fs: false, env: false, exec: false, code: true, secrets: false, caps: [] } });
    try {
      const compiled = rt.compile(flow, modules.registry, nh.info);
      const errors = [...modules.diagnostics, ...compiled.diagnostics.filter((d) => d.severity === 'error')] as typeof compiled.diagnostics;
      if (!compiled.plan || errors.length > 0) throw new CliError('USAGE_INVALID_VALUE', msg('run.invalid', { codes: errors.map((d) => d.code).join(', ') }), { pointer: input.file });
      const host = nh.forPlan(compiled.plan);
      let judge: import('@initfinity/toolchain').Judge | undefined;
      if (file.scorer === 'judge' && input.live) {
        const server = llmFromEnv(ctx.env, hn, ctx.llmFetch);
        if (!server?.model) throw new CliError('USAGE_INVALID_VALUE', msg('eval.needsJudge'), { pointer: input.file });
        const { provider: llm, model } = server;
        judge = async (a) => tc.parseJudgeScore((await llm.complete({ model, messages: [{ role: 'user', content: tc.judgePrompt(a) }], temperature: 0, maxTokens: 16 })).text);
      }
      const { results, mean } = await tc.evalCases({ plan: compiled.plan, host, file, live: input.live, ...(judge ? { judge } : {}) });
      host.dispose();
      let recorded = false;
      if (input.live && (input.yes || (await ctx.confirm('Store the new recordings in the eval file?')))) {
        const next = { ...file, cases: file.cases.map((c, i) => ({ ...c, recording: results[i]!.recording, ...(results[i]!.judgment ? { judgment: results[i]!.judgment } : {}) })) };
        await fs.write(input.file, JSON.stringify(next, null, 2) + '\n');
        recorded = true;
      }
      const missing = results.some((r) => r.status !== 'scored');
      return {
        cases: results.map(({ name, status, score }) => ({ name, status, score })), mean, recorded,
        passed: !missing && mean >= input.minScore,
        ...(missing ? { next: msg('eval.needsLive') } : {}),
      };
    } finally { nh.dispose(); }
  },
  render: (d) => [...d.cases.map((c) => `${c.status === 'scored' ? c.score.toFixed(2) : c.status}  ${c.name}`), `mean ${d.mean.toFixed(2)}: ${d.passed ? 'pass' : 'fail'}`, ...(d.next ? [d.next] : [])].join('\n'),
});
