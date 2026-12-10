// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { FLOW_FDL_EXAMPLES, FLOW_FDL_PROMPT_SYNTAX } from '@initfinity/fdl';
import type { CommandContext } from './define.js';
import { DIAGNOSTIC_DOCS } from './diagnostics-docs.js';
import { ERROR_TABLE } from './errors.js';

export interface Doc {
  slug: string;
  title: string;
  body: string;
}

export const EXIT_CODES = [
  [0, 'Success'],
  [1, 'Generic failure (a command could not run)'],
  [2, 'Usage error (bad command, flag or value)'],
  [3, 'Ran fine but found problems (check errors, format --check, plan cycles)'],
  [4, 'Sign-in required or token scope missing'],
  [5, 'Not found'],
  [6, 'Conflict (the remote copy changed)'],
  [7, 'Rate limit or quota reached'],
  [8, 'Network, registry or MCP server not reachable'],
  [9, 'The CLI\'s own --wait or --timeout expired; the run is still going'],
  [10, 'A run failed: a node threw or a limit was hit (read the IF code and trace)'],
  [11, 'A run is suspended and waits on a person (the envelope names the activation and the answer command)'],
  [12, 'A run was canceled'],
  [13, 'A declaration diff or capability grant needs approval; nothing ran'],
  [130, 'Interrupted (Ctrl-C)'],
  [143, 'Terminated (SIGTERM)'],
] as const;

/** Bundled documentation, all generated from the same sources the commands use. */
export function buildDocs(ctx: CommandContext): Doc[] {
  const docs: Doc[] = [];
  docs.push({
    slug: 'fdl',
    title: 'FDL 1 syntax',
    body: `${FLOW_FDL_PROMPT_SYNTAX}\n\n${FLOW_FDL_EXAMPLES.map((e) => `### ${e.title}\n\n\`\`\`\n${e.fdl.trimEnd()}\n\`\`\``).join('\n\n')}`,
  });
  docs.push({ slug: 'exit-codes', title: 'Exit codes', body: EXIT_CODES.map(([c, t]) => `${c}  ${t}`).join('\n') });
  docs.push({
    slug: 'errors',
    title: 'Error codes',
    body: Object.entries(ERROR_TABLE).map(([code, e]) => `${code} (exit ${e.exit}): ${e.summary}. ${e.hint}`).join('\n'),
  });
  docs.push({
    slug: 'diagnostics',
    title: 'Diagnostic codes reported by check',
    body: Object.entries(DIAGNOSTIC_DOCS).map(([code, d]) => `${code}: ${d.summary}. ${d.why} Fix: ${d.fix}`).join('\n'),
  });
  for (const c of ctx.registry?.list() ?? []) {
    docs.push({
      slug: `command/${c.path.join('-')}`,
      title: `initfinity ${c.path.join(' ')}`,
      body: [c.summary, c.description ?? '', ...c.examples.map((e) => `${e.cmd}  # ${e.why}`)].filter(Boolean).join('\n'),
    });
  }
  return docs;
}
