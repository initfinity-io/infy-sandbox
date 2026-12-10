// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';

import { CLI_VERSION } from '../version.js';

export { CLI_VERSION };

export default defineCommand({
  path: ['version'],
  summary: 'Print the CLI version',
  keywords: ['installed', 'current', 'number'],
  examples: [{ cmd: 'initfinity version', why: 'Show the installed version' }],
  input: z.object({
    verbose: z.boolean().default(false).meta({ alias: 'v', description: 'Include runtime details' }),
  }),
  output: z.object({ version: z.string(), node: z.string().optional() }),
  errors: [],
  scopes: [],
  effect: 'read',
  idempotent: true,
  handler: (input) => ({ version: CLI_VERSION, ...(input.verbose ? { node: process.versions.node } : {}) }),
  render: (data) => data.version,
});
