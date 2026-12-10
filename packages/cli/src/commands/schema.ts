// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { suggest } from '../argv.js';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';

export default defineCommand({
  path: ['schema'],
  summary: 'Print the JSON Schema of a command',
  description: 'Input and output schemas are generated from the same definitions that parse arguments and validate results.',
  examples: [{ cmd: 'initfinity schema check', why: 'See every option of check and the shape of its result' }],
  input: z.object({ command: z.array(z.string()).min(1).meta({ positional: true, description: 'Command words, for example: nodes describe' }) }),
  output: z.object({ command: z.string(), effect: z.string(), scopes: z.array(z.string()), untrusted: z.array(z.string()), untrustedDynamic: z.boolean(), errors: z.array(z.string()), input: z.unknown(), output: z.unknown() }),
  errors: ['NOT_FOUND'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  handler: (input, ctx) => {
    const cmds = ctx.registry?.list() ?? [];
    const key = input.command.join(' ');
    const c = cmds.find((x) => x.path.join(' ') === key);
    if (!c) {
      const guess = suggest(key, cmds.map((x) => x.path.join(' ')));
      throw new CliError('NOT_FOUND', `No command "${key}"`, { pointer: key, ...(guess ? { hint: `Did you mean "${guess}"?` } : {}) });
    }
    return {
      command: key,
      effect: c.effect,
      scopes: [...c.scopes],
      untrusted: Array.isArray(c.untrusted) ? [...c.untrusted] : [],
      untrustedDynamic: typeof c.untrusted === 'function',
      errors: [...c.errors],
      input: z.toJSONSchema(c.input, { io: 'input', unrepresentable: 'any' }),
      output: z.toJSONSchema(c.output, { unrepresentable: 'any' }),
    };
  },
  render: (d) => JSON.stringify({ input: d.input, output: d.output }, null, 2),
});
