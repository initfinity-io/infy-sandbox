// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Flow } from '@initfinity/flow-schema';
import { fixtureRegistry } from '@initfinity/runtime-testing';
import { bundleFiles, createBundle, type Bundle } from './bundle.js';

/** Corpus cases whose `host.command` is a toolchain command run here as functions, with no process. */
const CORPUS = join(__dirname, '../../runtime/corpus');
const COMMANDS = ['bundle'];
const BUNDLE_KEYS = ['format', 'hasTimestamps', 'hashStable', 'fields', 'excludesValues', 'packs', 'packBytesByHash', 'subflows'];

interface Case { title: string; host?: { command?: string; credentials?: Record<string, string>; host?: { runs?: number }; tamper?: string }; expect: { bundle?: Record<string, unknown> } }
const found: Array<{ id: string; c: Case; flow: Flow }> = [];
const skipped: string[] = [];
for (const area of readdirSync(CORPUS)) {
  if (!statSync(join(CORPUS, area)).isDirectory()) continue;
  for (const name of readdirSync(join(CORPUS, area))) {
    const dir = join(CORPUS, area, name);
    if (!existsSync(join(dir, 'case.json'))) continue;
    const c = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as Case;
    if (!COMMANDS.includes(c.host?.command ?? '')) continue;
    const bundleExpect = Object.keys(c.expect.bundle ?? {});
    const flow = JSON.parse(readFileSync(join(dir, 'flow.json'), 'utf8')) as Flow;
    // A case that checks something this slice does not build is skipped, never run with a weaker check.
    if (bundleExpect.some((k) => !BUNDLE_KEYS.includes(k))) { skipped.push(`${area}/${name}`); continue; }
    found.push({ id: `${area}/${name}`, c, flow });
  }
}

const registry = fixtureRegistry();
const pack = (b: Bundle) => Object.fromEntries(b.packs.map((p) => [p.hash, new TextEncoder().encode(p.name)]));

describe('toolchain corpus: bundle', () => {
  it('finds the cases', () => { expect(found.map((f) => f.id).filter((i) => i.startsWith('bundle/'))).toHaveLength(4); });
  for (const { id, c, flow } of found) {
    it(`${id}: ${c.title}`, () => {
      const first = createBundle(flow, registry);
      expect(first.bundle, JSON.stringify(first.diagnostics)).toBeDefined();
      const b = first.bundle!;
      const want = c.expect.bundle!;
      const text = JSON.stringify(b);
      if (want.format) expect(b.format).toBe(want.format);
      if (want.hasTimestamps === false) expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:|"(at|createdAt|builtAt|timestamp)"/);
      if (want.hashStable) for (let i = 0; i < (c.host?.host?.runs ?? 2); i++) expect(createBundle(structuredClone(flow), registry).hash).toBe(first.hash);
      if (want.fields) expect(Object.keys(b)).toEqual(expect.arrayContaining(['format', ...(want.fields as string[])]));
      if (want.excludesValues) for (const v of want.excludesValues as string[]) expect(text).not.toContain(v);
      for (const p of (want.packs ?? []) as Array<{ name: string; hashPresent?: boolean }>) {
        const ref = b.packs.find((x) => x.name === p.name);
        expect(ref, `pack ${p.name}`).toBeDefined();
        if (p.hashPresent) expect(ref!.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
      }
      for (const s of (want.subflows ?? []) as Array<{ hashPresent?: boolean }>) { expect(b.subflows.length).toBeGreaterThan(0); if (s.hashPresent) expect(b.subflows[0]!.hash).toMatch(/^sha256:[0-9a-f]{64}$/); }
      if (want.packBytesByHash) for (const p of b.packs) expect([...bundleFiles(b, pack(b)).keys()]).toContain(`packs/${p.hash.replace(':', '-')}`);
    });
  }
  it('skips no bundle case', () => { expect(skipped.filter((s) => s.startsWith('bundle/'))).toEqual([]); });
});
