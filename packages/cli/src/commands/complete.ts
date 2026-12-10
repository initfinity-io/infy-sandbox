// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { completeWords } from '../complete-words.js';
import { defineCommand } from '../define.js';

export default defineCommand({
  path: ['complete'],
  summary: 'Print completion candidates for a partly typed command line (called by the shell scripts)',
  description:
    'Plumbing for `initfinity completion <shell>`: pass the words typed after the program name, ending with the word under the cursor (empty if none), after `--`. Prints one candidate per line; a final line `:files` asks the shell to add file names too. Completes commands, flags, enum flag values, node types, diagnostic codes, doc slugs and flow files, all from local data.',
  examples: [{ cmd: 'initfinity complete -- nodes describe http', why: 'Node types that start with "http"' }],
  input: z.object({ words: z.array(z.string()).default([]).meta({ positional: true, description: 'The command line so far; the last word is the one being completed' }) }),
  output: z.object({ words: z.array(z.string()), files: z.boolean() }),
  errors: [],
  scopes: [],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => completeWords(ctx, input.words),
  render: (d) => [...d.words, ...(d.files ? [':files'] : [])].join('\n'),
});
