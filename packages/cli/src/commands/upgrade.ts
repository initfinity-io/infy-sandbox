// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { createHash } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod/v4';
import { checkV1 } from '../check-v1.js';
import { readFlowText } from '../v1-flow.js';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { projectFs } from '../project-fs.js';

const delta = z.object({ added: z.array(z.string()), removed: z.array(z.string()) });
const diag = z.object({ code: z.string(), severity: z.string(), message: z.string() });
const output = z.object({
  changedNodes: z.array(z.string()),
  diff: z.object({ needs: delta, hosts: delta, executors: delta, credentials: delta, sinks: delta }),
  declarationChanged: z.boolean(),
  deprecations: z.array(diag),
  recheck: z.union([z.literal('ok'), z.array(diag)]),
  pins: z.record(z.string(), z.string()),
  pinsUpdated: z.boolean(),
  /** A pack now asks for more than the pins were approved with; run again with --accept. */
  reprompt: z.boolean(),
  next: z.string(),
});
type Output = z.infer<typeof output>;

const PACKS = '.infy/packs.json';
type PackFile = { installed?: Record<string, never>; pins?: Record<string, string> };

export default defineCommand({
  path: ['upgrade'],
  summary: 'Show what newer pack versions change for a flow, and move the pins on confirmation',
  description: 'Compares the installed packs the flow uses (.infy/packs.json) with the candidates in --candidates: node versions that change, declarations (needs, hosts, executors, credentials, sinks) that grow or shrink, deprecations, and whether the flow still checks. Pins move only with --yes, and a pack that asks for more than before also needs --accept. Use `self-update` to update the CLI itself.',
  keywords: ['pack', 'pins', 'newer', 'candidate', 'declaration', 'deprecated', 'update'],
  examples: [
    { cmd: 'initfinity upgrade flows/hello.json --candidates candidates.json', why: 'See what moving to the candidate versions would change' },
    { cmd: 'initfinity upgrade flows/hello.json --candidates candidates.json --yes', why: 'Move the pins when nothing new is requested' },
  ],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Flow file (initfinity.flow/1)' }),
    candidates: z.string().meta({ description: 'JSON file mapping a pack name to {version, needs, hosts, executors, credentials, sinks, deprecated, manifest}; with a manifest the flow is compiled against it' }),
    yes: z.boolean().default(false).meta({ description: 'Move the pins' }),
    accept: z.boolean().default(false).meta({ description: 'Also accept a pack asking for more than the pins were approved with' }),
  }),
  output,
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  untrusted: ['deprecations[].message', 'recheck'],
  exitCode: (d: Output) => (d.reprompt ? 13 : 0),
  async handler(input, ctx): Promise<Output> {
    const read = async (file: string): Promise<unknown> => {
      const abs = path.resolve(ctx.cwd, file);
      if (!(await ctx.fs.exists(abs))) throw new CliError('NOT_FOUND', `No such file: ${file}`, { pointer: abs });
      try { return JSON.parse(await ctx.fs.readText(abs)); } catch { throw new CliError('USAGE_INVALID_VALUE', `${file} is not valid JSON`, { pointer: abs }); }
    };
    const abs = path.resolve(ctx.cwd, input.file);
    if (!(await ctx.fs.exists(abs))) throw new CliError('NOT_FOUND', `No such file: ${input.file}`, { pointer: abs });
    const flowText = await readFlowText(ctx, abs);
    const checked = await checkV1(flowText.text, flowText.ext, false);
    if (!checked.flow) throw new CliError('USAGE_INVALID_VALUE', `${input.file} is not a valid initfinity.flow/1 file`, { pointer: abs });
    const candidate = (await read(input.candidates)) as Record<string, never>;
    const packsAbs = path.resolve(ctx.cwd, PACKS);
    const file = ((await ctx.fs.exists(packsAbs)) ? await read(PACKS) : {}) as PackFile;
    const current = (file.installed ?? {}) as Record<string, never>;
    const [tc, rt, std] = await Promise.all([import('@initfinity/toolchain'), import('@initfinity/runtime'), import('@initfinity/nodes-std')]);
    // A candidate that carries its manifest replaces the installed node of that type for the re-check.
    const recheck = (merged: Record<string, { manifest?: unknown; version: string }>) => {
      const base = std.stdRegistry();
      const registry = { resolve: (t: string) => { const m = merged[t]?.manifest; return m ? { manifest: m as never, hash: 'sha256:' + createHash('sha256').update(JSON.stringify(m)).digest('hex'), executor: 'inline', pack: { name: t, version: merged[t]!.version } } : base.resolve(t); } };
      const host = { executors: ['quickjs', 'inline', 'native'], permissions: { net: {}, fs: { read: [], write: [] }, env: [], exec: true, code: true, secrets: true, caps: [], mcp: Object.keys((checked.flow as { mcpServers?: object }).mcpServers ?? {}) } };
      return rt.compile(checked.flow as never, registry as never, host as never).diagnostics.filter((d) => d.severity === 'error' && d.code !== 'IF1201');
    };
    const plan = tc.planUpgrade({ flow: checked.flow as never, current, candidate, recheck: recheck as never });
    const accepted = input.yes && (!plan.declarationChanged || input.accept);
    const applied = tc.applyUpgrade(file.pins ?? {}, plan, accepted);
    if (applied.pinsUpdated) {
      const installed = { ...current, ...Object.fromEntries(Object.keys(plan.next).filter((k) => candidate[k]).map((k) => [k, candidate[k]])) };
      await projectFs(ctx).write(packsAbs, JSON.stringify({ installed, pins: applied.pins }, null, 2) + '\n');
    }
    const reprompt = input.yes && plan.declarationChanged && !input.accept;
    const shown = (l: Array<{ code: string; severity: string; message: string }>) => l.map(({ code, severity, message }) => ({ code, severity, message }));
    return {
      changedNodes: plan.changedNodes, diff: plan.diff, declarationChanged: plan.declarationChanged, deprecations: shown(plan.deprecations),
      recheck: plan.recheck === 'ok' ? 'ok' : shown(plan.recheck), pins: applied.pins, pinsUpdated: applied.pinsUpdated, reprompt,
      next: reprompt ? 'A pack asks for more than before; review the diff and run again with --accept.' : applied.pinsUpdated ? 'Pins updated.' : input.yes ? 'Nothing to change.' : 'Run again with --yes to move the pins.',
    };
  },
  render: (d) => [
    ...d.changedNodes.map((n) => `node version changes: ${n}`),
    ...(Object.entries(d.diff) as Array<[string, { added: string[]; removed: string[] }]>).flatMap(([k, v]) => [...v.added.map((x) => `+ ${k}: ${x}`), ...v.removed.map((x) => `- ${k}: ${x}`)]),
    ...d.deprecations.map((x) => `${x.code}: ${x.message}`),
    d.next,
  ].join('\n'),
});
