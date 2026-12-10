// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Doc } from './docs.js';

export function llmsTxt(docs: readonly Doc[], full: boolean): string {
  const head = ['# Initfinity CLI', '', '> Offline-first command line for Initfinity flows (FDL files). Run `initfinity cli search "<task>"` to find a command.', ''];
  if (full) return [...head, ...docs.map((d) => `## ${d.title}\n\n${d.body}\n`)].join('\n');
  return [...head, '## Pages', '', ...docs.map((d) => `- ${d.slug}: ${d.title}`), ''].join('\n');
}
