// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createRegistry } from './commands/index.js';
import { createLazyRegistry, LAZY_COMMANDS } from './commands/lazy.js';
import { main } from './main.js';
import { testContext } from './testing.js';

describe('lazy command table', () => {
  it('matches the real definitions: same paths, same summaries', async () => {
    const real = createRegistry().list();
    expect(LAZY_COMMANDS.map((c) => c.path.join(' ')).sort()).toEqual(real.map((c) => c.path.join(' ')).sort());
    for (const stub of LAZY_COMMANDS) {
      const def = await stub.load();
      expect(def.path, stub.path.join(' ')).toEqual(stub.path);
      expect(def.summary, stub.path.join(' ')).toBe(stub.summary);
    }
  });

  it('marks exactly the commands that read the whole registry', async () => {
    const reg = createLazyRegistry();
    const seen: string[] = [];
    for (const stub of LAZY_COMMANDS) {
      const fresh = createLazyRegistry();
      await fresh.load(stub.path);
      if (fresh.list().length > 1) seen.push(stub.path.join(' '));
    }
    expect(seen).toEqual(LAZY_COMMANDS.filter((c) => c.all).map((c) => c.path.join(' ')));
    expect(reg.list()).toHaveLength(0);
  });

  it('loads only the command that runs', async () => {
    const reg = createLazyRegistry();
    const r = await reg.run(['version'], testContext());
    expect(r.envelope).toMatchObject({ ok: true });
    expect(reg.list().map((c) => c.path.join(' '))).toEqual(['version']);
    expect(reg.helpTop()).toContain('check');
  });

  it('gives the same help and unknown-command hint without loading everything', async () => {
    const lazy = createLazyRegistry();
    const bad = await lazy.run(['chek'], testContext());
    expect(bad.envelope).toMatchObject({ ok: false, error: { code: 'USAGE_UNKNOWN_COMMAND', hint: 'Did you mean "check"?' } });
    expect(lazy.helpTop()).toBe(createRegistry().helpTop());
    let out = '';
    await main(['nodes', 'list', '--help'], { stdout: (t) => void (out += t), stderr: () => {}, isTTY: false, env: {}, cwd: '/work' });
    expect(out).toContain('Usage: initfinity nodes list');
  });
});

describe('installed catalog', () => {
  // The full catalog is generated and is not in a fresh checkout; without it the checked-in fixture stands in.
  it('passes full validation, because start-up only checks its shape', async () => {
    const { parseCatalog } = await import('@initfinity/catalog');
    const { EMBEDDED_CATALOGS, loadInstalledCatalog } = await import('./catalog.js');
    const { nodeFs } = await import('./fs.js');
    const { TEST_CATALOG } = await import('./testing.js');
    const g = globalThis as Record<string, unknown>;
    try {
      await loadInstalledCatalog(nodeFs(), 'en');
    } catch {
      g[EMBEDDED_CATALOGS] = { en: TEST_CATALOG, de: TEST_CATALOG, es: TEST_CATALOG };
    }
    try {
      for (const lang of ['en', 'de', 'es']) {
        const cat = await loadInstalledCatalog(nodeFs(), lang);
        const parsed = parseCatalog(cat);
        expect(parsed.ok, parsed.ok ? '' : parsed.errors[0]).toBe(true);
      }
    } finally {
      delete g[EMBEDDED_CATALOGS];
    }
  });
});
