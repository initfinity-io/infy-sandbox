// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Follows relative imports from the portable entry and returns every module it reaches. */
function reach(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const src = readFileSync(new URL(`./${entry}.ts`, import.meta.url), 'utf8');
  // `import type` and `export type` are erased, so they never load the module.
  for (const m of src.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from '\.\/([\w-]+)\.js'/gm)) reach(m[1]!, seen);
  return seen;
}

describe('the portable entry', () => {
  const files = [...reach('portable')];
  it('reaches no module that imports node:* or uses Buffer', () => {
    for (const f of files) {
      const src = readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8');
      expect(/from 'node:|require\(|\bBuffer\b/.test(src), `${f}.ts`).toBe(false);
    }
  });
  it('does not pull in the Node host, sandbox or transport', () => {
    for (const f of ['host', 'sandbox', 'transport', 'blobs', 'store', 'mcp-client']) expect(files, f).not.toContain(f);
  });
});
