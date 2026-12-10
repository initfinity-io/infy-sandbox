// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Flow } from '@initfinity/flow-schema';
import { sha256Hex, type Registry } from '@initfinity/runtime';
import { fixtureRegistry } from '@initfinity/runtime-testing';
import { bundleFiles, createBundle } from './bundle.js';
import { deploy, sigPath, verifierTarget, type Upload } from './deploy.js';

/** The deploy cases of the `bundle` and `determinism` areas against the open verifier. */
const ROOT = join(__dirname, '../../runtime/corpus');
interface Case { title: string; host?: { command?: string; tamper?: string; localApproved?: boolean; packInlineDev?: boolean }; expect: { deploy?: Record<string, unknown> } }
const base = fixtureRegistry();
/** Real pack hashes: every `t.*` type reports the SHA-256 of its pack's bytes, which are the pack name. */
const registry: Registry = { resolve: (type) => { const r = base.resolve(type); return r && { ...r, hash: sha256Hex(enc(type.split('.')[0]!)) }; } };
const countersign = (h: string) => sha256Hex(`countersign:${h}`);
const enc = (s: string) => new TextEncoder().encode(s);

const cases = ['bundle', 'determinism'].flatMap((area) => readdirSync(join(ROOT, area)).map((n) => join(ROOT, area, n)))
  .map((dir) => ({ dir, c: JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as Case }))
  .filter((x) => x.c.host?.command === 'deploy');

describe('deploy corpus', () => {
  it('finds the cases', () => { expect(cases).toHaveLength(7); });
  for (const { dir, c } of cases) {
    it(`${dir.split('/').slice(-2).join('/')}: ${c.title}`, async () => {
      const flow = JSON.parse(readFileSync(join(dir, 'flow.json'), 'utf8')) as Flow;
      const bundle = createBundle(flow, registry).bundle!;
      const packBytes = Object.fromEntries(bundle.packs.map((p) => [p.hash, enc(p.name)]));
      // The verifier trusts these bytes by hash, so the registry the receiver builds must report the same hashes.
      const countersignatures = Object.fromEntries(bundle.packs.map((p) => [p.hash, countersign(p.hash)]));
      const inner = verifierTarget({ registry, countersign });
      const seen: Upload[] = [];
      const want = c.expect.deploy!;
      const target = { receive: async (u: Upload) => {
        const copy: Upload = new Map(u);
        const t = c.host?.tamper;
        if (t === 'flow') { const b = JSON.parse(copy.get('bundle.json') as string); b.flow.name = 'tampered'; copy.set('bundle.json', JSON.stringify(b)); }
        if (t === 'declaration') { const b = JSON.parse(copy.get('bundle.json') as string); b.declaration = { ...b.declaration, hosts: ['evil.test'] }; copy.set('bundle.json', JSON.stringify(b)); }
        if (t === 'countersignature') for (const p of bundle.packs) copy.set(sigPath(p.hash), 'forged');
        seen.push(u);
        return inner.receive(copy);
      } };
      const r = await deploy({ bundle, packBytes, countersignatures, inlineDev: c.host?.packInlineDev ? ['dev.pack'] : undefined, target });
      if ('accepted' in want) expect(r.accepted).toBe(want.accepted);
      if (want.code) expect(r.diagnostics.map((d) => d.code)).toContain(want.code);
      if (want.uploadedBytesEqualBundle) {
        const sent = seen[0]!, built = bundleFiles(bundle, packBytes);
        for (const [k, v] of built) expect(sent.get(k)).toEqual(v);
      }
      if ('triggersAttached' in want) expect(r.triggersAttached).toBe(want.triggersAttached);
      if (want.awaitingOwnerApproval) expect(r.awaitingOwnerApproval).toBe(true);
      if (want.approvalPinnedTo === 'bundleHash') expect(r.approvalPinnedTo).toBe(r.bundleHash);
      if (want.until === 'declaration approved') { inner.approve(r.bundleHash!); expect(inner.attached(r.bundleHash!)).toBe(true); }
    });
  }
});
