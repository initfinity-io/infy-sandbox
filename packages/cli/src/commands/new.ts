// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { writeFlowFdl } from '@initfinity/fdl';
import type { Flow } from '@initfinity/flow-schema';
import { z } from 'zod/v4';
import { suggest } from '../argv.js';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { TEMPLATES_V1 } from '../templates-v1.js';

const BLANK = (name: string) => `#fdl 1\nflow ${JSON.stringify(name)}\n`;
export const TEMPLATE_IDS = ['blank', ...TEMPLATES_V1.map((t) => t.id)];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'flow';

export default defineCommand({
  path: ['new'],
  summary: 'Create a flow file from a template',
  description: `Templates: ${TEMPLATE_IDS.join(', ')}. The file is written to flows/<name>.fdl (the directory is created if needed).`,
  keywords: ['create', 'scaffold', 'template', 'start', 'blank', 'flow', 'file'],
  examples: [{ cmd: 'initfinity new "Daily report" --template http-fetch', why: 'Start from the HTTP fetch template' }],
  input: z.object({
    name: z.string().meta({ positional: true, description: 'Flow name' }),
    format: z.enum(['fdl', 'json']).default('fdl').meta({ description: 'fdl (FDL 1, the default) or json for an initfinity.flow/1 starter' }),
    template: z.string().default('blank').meta({ alias: 't', description: 'Template id' }),
    out: z.string().optional().meta({ alias: 'o', description: 'Output path (default flows/<slug>.fdl, or .json with --format json)' }),
    force: z.boolean().default(false).meta({ description: 'Overwrite an existing file' }),
  }),
  output: z.object({ path: z.string(), template: z.string(), bytes: z.number() }),
  errors: ['USAGE_INVALID_VALUE', 'CONFLICT'],
  scopes: [],
  effect: 'write',
  idempotent: false,
  handler: async (input, ctx) => {
    let text: string;
    if (input.template === 'blank' && input.format === 'fdl') text = BLANK(input.name);
    else {
      const t = TEMPLATES_V1.find((x) => x.id === (input.template === 'blank' ? 'hello' : input.template));
      if (!t) {
        const guess = suggest(input.template, TEMPLATE_IDS);
        throw new CliError('USAGE_INVALID_VALUE', `Unknown template "${input.template}"`, {
          pointer: '--template',
          hint: `Templates: ${TEMPLATE_IDS.join(', ')}${guess ? `. Did you mean "${guess}"?` : ''}`,
        });
      }
      const flow = { ...t.flow, id: slug(input.name), name: input.name };
      text = input.format === 'json' ? JSON.stringify(flow, null, 2) + '\n' : writeFlowFdl(flow as unknown as Flow).text;
    }
    const rel = input.out ?? path.join('flows', `${slug(input.name)}.${input.format === 'json' ? 'json' : 'fdl'}`);
    const abs = path.resolve(ctx.cwd, rel);
    if (!input.force && (await ctx.fs.exists(abs))) {
      throw new CliError('CONFLICT', `${rel} already exists`, { pointer: rel, hint: 'Pick another name or pass --force to overwrite.' });
    }
    await ctx.fs.writeFile(abs, text);
    return { path: rel, template: input.template, bytes: new TextEncoder().encode(text).length };
  },
  render: (d) => `Created ${d.path} from the ${d.template} template`,
});
