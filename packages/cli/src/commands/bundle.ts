// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { projectFs } from '../project-fs.js';
import { msg } from '../run-messages.js';
import { loadFlowV1 } from '../v1-flow.js';

const diag = z.object({ code: z.string(), severity: z.string(), message: z.string() });

export default defineCommand({
  path: ['bundle'],
  summary: 'Pack a flow with its declaration into a bundle',
  description: 'Compiles the flow and writes bundle.json: the flow, its hash, the packs and subflows it uses, the permission declaration and the triggers. The same flow always gives the same bundle hash.',
  keywords: ['package', 'deploy', 'declaration', 'hash'],
  examples: [{ cmd: 'initfinity bundle flows/hello.json --out dist/bundle.json', why: 'Write the bundle for a flow' }],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Flow file (initfinity.flow/1 as JSON, FDL 1 or FLOB 1)' }),
    out: z.string().default('bundle.json').meta({ description: 'Where to write the bundle' }),
  }),
  output: z.object({ ok: z.boolean(), file: z.string().optional(), hash: z.string().optional(), packs: z.array(z.object({ name: z.string(), version: z.string(), hash: z.string() })), diagnostics: z.array(diag) }),
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  exitCode: (d) => (d.ok ? 0 : 3),
  async handler(input, ctx) {
    const fs = projectFs(ctx);
    const { flow } = await loadFlowV1(ctx, input.file);
    const [tc, std] = await Promise.all([import('@initfinity/toolchain'), import('@initfinity/nodes-std')]);
    const r = tc.createBundle(flow as never, std.stdRegistry());
    const diagnostics = r.diagnostics.map((d) => ({ code: d.code, severity: d.severity, message: d.message }));
    if (!r.bundle) return { ok: false, packs: [], diagnostics };
    await fs.write(input.out, JSON.stringify(r.bundle, null, 2) + '\n');
    return { ok: true, file: input.out, hash: r.hash, packs: r.bundle.packs, diagnostics };
  },
  render: (d) => (d.ok ? msg('bundle.written', { file: d.file!, hash: d.hash! }) : d.diagnostics.map((x) => `${x.code} ${x.message}`).join('\n')),
});
