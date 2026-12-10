// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createRegistry } from './commands/index.js';
import { testContext, HELLO_FDL } from './testing.js';

const reg = createRegistry();
const ask = async (words: string[], files?: Record<string, string>) => {
  const ctx = testContext(files);
  const r = await reg.run(['complete', '--', ...words], ctx);
  expect(r.exit).toBe(0);
  return (r.envelope as { data: { words: string[]; files: boolean } }).data;
};

describe('complete', () => {
  it('completes command words and subcommands', async () => {
    expect((await ask(['ch'])).words).toEqual(['check']);
    expect((await ask(['git', ''])).words).toEqual(['merge-driver', 'setup', 'textconv']);
    expect((await ask(['agent', 'i'])).words).toEqual(['install']);
    expect((await ask(['catalog', ''])).words).toEqual(['update']);
    expect((await ask([''])).words).toContain('flows');
  });

  it('completes flags and global flags, and enum flag values', async () => {
    const flags = (await ask(['check', '--'])).words;
    expect(flags).toContain('--strict');
    expect(flags).toContain('--json');
    expect(flags).not.toContain('--paths');
    expect((await ask(['agent', 'install', '--target', ''])).words).toEqual(['agents', 'all', 'auto', 'claude', 'copilot', 'cursor']);
    expect((await ask(['agent', 'install', '--target', 'c'])).words).toEqual(['claude', 'copilot', 'cursor']);
    expect((await ask(['completion', ''])).words).toEqual(['bash', 'fish', 'powershell', 'zsh']);
  });

  it('completes node types, diagnostic codes and doc slugs', async () => {
    const nodes = (await ask(['nodes', 'describe', ''])).words;
    expect(nodes.length).toBeGreaterThan(0);
    expect(nodes).toEqual([...nodes].sort());
    expect((await ask(['nodes', 'describe', nodes[0].slice(0, 2)])).words).toContain(nodes[0]);
    expect((await ask(['explain', 'unknown-'])).words.every((w) => w.startsWith('unknown-'))).toBe(true);
    expect((await ask(['explain', 'unknown-'])).words.length).toBeGreaterThan(0);
    expect((await ask(['docs', 'get', 'e'])).words).toContain('errors');
  });

  it('offers flow files for path arguments, asks the shell for files too, and stops after the last positional', async () => {
    const files = { '/work/flows/hello.fdl': HELLO_FDL, '/work/flows/other.fdl': HELLO_FDL, '/work/package.json': '{}', '/work/notes.txt': 'x' };
    const c = await ask(['check', 'flows/h'], files);
    expect(c).toEqual({ words: ['flows/hello.fdl'], files: true });
    expect((await ask(['check', ''], files)).words).toEqual(['flows/hello.fdl', 'flows/other.fdl']);
    expect((await ask(['diff', 'flows/hello.fdl', 'flows/o'], files)).words).toEqual(['flows/other.fdl']);
    expect((await ask(['diff', 'flows/hello.fdl', 'flows/other.fdl', ''], files)).words).toEqual([]);
  });

  it('completes profile names from initfinity.json', async () => {
    const files = { '/work/initfinity.json': JSON.stringify({ profiles: { staging: { apiUrl: 'https://s.example.com' }, local: { apiUrl: 'http://localhost:1' } } }) };
    expect((await ask(['check', '--profile', ''], files)).words).toEqual(['local', 'staging']);
  });

  it('does not stumble on unknown commands', async () => {
    expect(await ask(['nope', ''])).toEqual({ words: [], files: false });
  });
});
