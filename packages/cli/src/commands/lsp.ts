// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { createDeframer, createLspServer, frame } from '../lsp.js';

export default defineCommand({
  path: ['lsp'],
  summary: 'Run the FDL 1 language server over stdio',
  description:
    'Speaks the Language Server Protocol: diagnostics, completion for node types, fields, options and ports, hover documentation, go to node, outline and formatting. Editors start it for you; the VS Code extension in packages/vscode does. Other editors: configure a language server with the command `initfinity lsp` for .fdl files.',
  examples: [],
  input: z.object({ stdio: z.boolean().default(false).meta({ hidden: true, description: 'Accepted for editors that always pass --stdio; stdio is the only transport' }) }),
  output: z.object({ messages: z.number(), clean: z.boolean() }),
  errors: ['INTERNAL'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  silent: true,
  exitCode: (d) => (d.clean ? 0 : 1),
  handler: async (_input, ctx) => {
    const raw = ctx.stdio?.raw;
    if (!raw) throw new CliError('INTERNAL', 'lsp needs raw stdio');
    let n = 0;
    const server = createLspServer({ fs: ctx.fs, cwd: ctx.cwd, send: (m) => raw.write(frame(m)) });
    // Messages are handled one at a time, in order, so a change is never analysed before the open it follows.
    let chain: Promise<void> = Promise.resolve();
    const feed = createDeframer((m) => {
      n++;
      chain = chain.then(() => server.handle(m));
    });
    for await (const chunk of raw.input) {
      feed(chunk);
      await chain;
      if (server.exited) break;
    }
    await chain;
    return { messages: n, clean: server.exitCode === 0 };
  },
});
