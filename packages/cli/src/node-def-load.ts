// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import vm from 'node:vm';

/** Evaluates `export const definition = {...}` from module text in an empty sandbox with a time limit. */
export function loadNodeDefinition(source: string): { def?: unknown; error?: string } {
  const body = source
    .replace(/^\s*import\s[^;]*;\s*$/gm, '')
    .replace(/export\s+const\s+definition\s*(?::\s*[A-Za-z]+)?\s*=/, 'globalThis.__def =');
  if (!body.includes('globalThis.__def')) return { error: 'no `export const definition = { ... }` found' };
  const sandbox: { __def?: unknown } = {};
  try {
    vm.runInNewContext(body, sandbox, { timeout: 500 });
  } catch (e) {
    return { error: `the definition could not be read: ${e instanceof Error ? e.message : String(e)}` };
  }
  return sandbox.__def === undefined ? { error: 'the definition is empty' } : { def: sandbox.__def };
}
