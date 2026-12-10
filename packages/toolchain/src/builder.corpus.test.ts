// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { build, checkBuilder, flowText } from './build.js';
import { memoryFs } from './fs.js';

/** The `builder` corpus area: build and check run as functions over an in-memory project. */
const DIR = join(__dirname, '../../runtime/corpus/builder');
interface Case { title: string; host: { command: 'build' | 'check'; edit?: 'json' | 'builder-source'; force?: boolean; layoutFile?: boolean; source?: string; runs?: number }; expect: { build?: Record<string, unknown>; diagnostics?: Array<{ code?: string; severity?: string }>; builderExecuted?: boolean; invariant?: string } }

for (const name of readdirSync(DIR)) {
  const c = JSON.parse(readFileSync(join(DIR, name, 'case.json'), 'utf8')) as Case;
  const flow = JSON.parse(readFileSync(join(DIR, name, 'flow.json'), 'utf8')) as { nodes: Array<{ id: string }> };
  describe(`builder/${name}`, () => {
    it(c.title, async () => {
      const fs = memoryFs({ 'f.builder.ts': 'builder v1', ...(c.host.layoutFile ? { 'f.layout.json': '{"a":{"x":1}}' } : {}) });
      let runs = 0;
      // `auto-ids` stands for a builder that numbers its nodes by call order, so two runs disagree.
      const run = async () => { runs++; return c.host.source === 'auto-ids' ? { ...flow, nodes: flow.nodes.map((n) => ({ ...n, id: `${n.id}-${runs}` })) } : structuredClone(flow); };
      const o = { fs, source: 'f.builder.ts', out: 'f.json', run };
      const edit = () => { if (c.host.edit === 'json') fs.files.set('f.json', `${fs.files.get('f.json') ?? ''}\n`); if (c.host.edit === 'builder-source') fs.files.set('f.builder.ts', 'builder v2'); };

      if (c.host.command === 'check') {
        await build(o);
        const ran = runs;
        edit();
        const found = await checkBuilder(o);
        for (const want of c.expect.diagnostics ?? []) expect(found.some((d) => d.code === want.code && d.severity === want.severity), JSON.stringify(found)).toBe(true);
        if (c.expect.builderExecuted === false) expect(runs).toBe(ran);
        return;
      }

      if (c.host.edit) { await build(o); edit(); }
      const edited = fs.files.get('f.json');
      fs.writes.length = 0;
      const r = await build({ ...o, force: c.host.force });
      const want = c.expect.build ?? {};
      if ('ok' in want) expect(r.ok).toBe(want.ok);
      if ('overwritten' in want) expect(r.overwritten).toBe(want.overwritten);
      if (want.overwritten === false) expect(fs.files.get('f.json')).toBe(edited);
      for (const d of c.expect.diagnostics ?? []) expect(r.diagnostics.some((x) => x.severity === d.severity)).toBe(true);
      if (want.layoutFileUnchanged) { expect(fs.files.get('f.layout.json')).toBe('{"a":{"x":1}}'); expect(fs.writes).not.toContain('f.layout.json'); }
      if (Array.isArray(want.lockHolds)) for (const k of want.lockHolds as string[]) expect(r.lock?.[k as 'outputJsonHash']).toMatch(/^sha256:[0-9a-f]{64}$/);
      if (want.idsAuthorGiven) expect(JSON.parse(fs.files.get('f.json')!).nodes.map((n: { id: string }) => n.id)).toEqual(flow.nodes.map((n) => n.id));
      if (want.canonicalJson) expect(fs.files.get('f.json')).toBe(flowText(JSON.parse(fs.files.get('f.json')!)));
      if (c.expect.invariant) { const again = memoryFs({ 'f.builder.ts': 'builder v1' }); await build({ ...o, fs: again }); expect(again.files.get('f.json')).toBe(fs.files.get('f.json')); }
    });
  });
}
