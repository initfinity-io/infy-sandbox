// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { suggest } from '../argv.js';
import { defineCommand } from '../define.js';
import { DIAGNOSTIC_DOCS } from '../diagnostics-docs.js';
import { IF_HELP } from '../if-help.js';
import { CliError } from '../errors.js';

export default defineCommand({
  path: ['explain'],
  summary: 'Explain a diagnostic code from `check`',
  keywords: ['meaning', 'code', 'diagnostic', 'warning', 'error', 'understand'],
  examples: [{ cmd: 'initfinity explain edge-missing-node', why: 'Learn why an edge was flagged and how to fix it' }],
  input: z.object({ code: z.string().meta({ positional: true, description: 'Diagnostic code, for example edge-missing-node or IF1006' }) }),
  output: z.object({ code: z.string(), summary: z.string(), why: z.string(), fix: z.string(), example: z.string().optional() }),
  errors: ['NOT_FOUND'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  handler: (input) => {
    const ifCode = /^if\d{4}$/i.exec(input.code) ? input.code.toUpperCase() : undefined;
    if (ifCode) {
      // Engine codes: the row of the registry that holds this code (a row can cover a range, such as IF1001 to IF1006).
      const row = IF_HELP.find((r) => r.first <= ifCode && ifCode <= r.last);
      if (!row) throw new CliError('NOT_FOUND', `No explanation for "${ifCode}"`, { pointer: input.code, hint: 'Engine codes run from IF1001 to IF9002; see the diagnostics reference.' });
      return { code: ifCode, summary: row.meaning, why: row.cause ?? `Part of the diagnostics registry row ${row.codes}.`, fix: row.fix ?? 'Read the message the diagnostic carries; it names the node and the setting.', ...(row.example ? { example: row.example } : {}) };
    }
    const doc = DIAGNOSTIC_DOCS[input.code];
    if (!doc) {
      const guess = suggest(input.code, Object.keys(DIAGNOSTIC_DOCS));
      throw new CliError('NOT_FOUND', `No explanation for "${input.code}"`, { pointer: input.code, hint: guess ? `Did you mean "${guess}"?` : 'Codes appear in `initfinity check` output.' });
    }
    return { code: input.code, ...doc };
  },
  render: (d) => [`${d.code}: ${d.summary}`, '', d.why, '', `Fix: ${d.fix}`, ...(d.example ? ['', `Example: ${d.example}`] : [])].join('\n'),
});
