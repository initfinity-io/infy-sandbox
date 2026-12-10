// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { CONFIG_FILE, CONFIG_SCHEMA_URL } from '../config.js';
import { defineCommand } from '../define.js';


const GITATTRIBUTES = `# Initfinity flows are text; keep line endings stable and mark generated binaries.
*.fdl text eol=lf
*.flob binary
`;

export default defineCommand({
  path: ['init'],
  summary: 'Set up a flows repository',
  description: 'Creates flows/, initfinity.json and .gitattributes in the target directory. Existing files are kept, never overwritten.',
  keywords: ['project', 'configuration', 'config', 'settings', 'file', 'setup', 'initialise', 'repository'],
  examples: [{ cmd: 'initfinity init my-flows', why: 'Scaffold a new flows directory' }],
  input: z.object({ dir: z.string().default('.').meta({ positional: true, description: 'Target directory' }) }),
  output: z.object({ dir: z.string(), created: z.array(z.string()), kept: z.array(z.string()) }),
  errors: [],
  scopes: [],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const root = path.resolve(ctx.cwd, input.dir);
    const created: string[] = [];
    const kept: string[] = [];
    const put = async (rel: string, content: string) => {
      const abs = path.join(root, rel);
      if (await ctx.fs.exists(abs)) kept.push(rel);
      else {
        await ctx.fs.writeFile(abs, content);
        created.push(rel);
      }
    };
    await put(CONFIG_FILE, JSON.stringify({ $schema: CONFIG_SCHEMA_URL, flows: 'flows', extraCatalogs: [] }, null, 2) + '\n');
    await put('.gitattributes', GITATTRIBUTES);
    await put('flows/.gitkeep', '');
    return { dir: input.dir, created, kept };
  },
  render: (d) => [...d.created.map((f) => `created ${f}`), ...d.kept.map((f) => `kept    ${f}`), 'Next: initfinity new "My flow" --template hello'].join('\n'),
});
