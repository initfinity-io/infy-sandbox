// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { bm25 } from '../bm25.js';
import { defineCommand } from '../define.js';

export default defineCommand({
  path: ['cli', 'search'],
  summary: 'Find the command for a task',
  description: 'Offline search over command names, summaries and examples. Use this instead of chaining --help calls.',
  examples: [{ cmd: 'initfinity cli search "validate my flow"', why: 'Find the command that lints a flow' }],
  input: z.object({
    task: z.string().meta({ positional: true, description: 'What you want to do, in plain words' }),
    limit: z.number().int().positive().max(20).default(5).meta({ description: 'Maximum results' }),
  }),
  output: z.object({
    matches: z.array(z.object({ command: z.string(), summary: z.string(), scopes: z.array(z.string()), example: z.string().optional() })),
  }),
  errors: [],
  scopes: [],
  effect: 'read',
  idempotent: true,
  handler: (input, ctx) => {
    // `complete` is plumbing for the shell scripts, not something to find.
    const cmds = (ctx.registry?.list() ?? []).filter((c) => c.path.join(' ') !== 'complete');
    const hits = bm25(
      cmds.map((c) => ({
        item: c,
        fields: [
          { text: c.path.join(' '), weight: 4 },
          { text: c.summary, weight: 3 },
          { text: c.description ?? '', weight: 1 },
          { text: c.examples.map((e) => `${e.cmd} ${e.why}`).join(' '), weight: 2 },
          { text: (c.keywords ?? []).join(' '), weight: 3 },
        ],
      })),
      input.task,
      input.limit,
    );
    return {
      matches: hits.map(({ item: c }) => ({
        command: `initfinity ${c.path.join(' ')}`,
        summary: c.summary,
        scopes: [...c.scopes],
        ...(c.examples[0] ? { example: c.examples[0].cmd } : {}),
      })),
    };
  },
  render: (d) => (d.matches.length ? d.matches.map((m) => `${m.command}\n    ${m.summary}${m.example ? `\n    e.g. ${m.example}` : ''}`).join('\n') : 'No matching command'),
});
