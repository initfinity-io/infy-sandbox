// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Flow } from '@initfinity/flow-schema';
import { applyUpgrade, checkPins, checkPublish, planUpgrade, type PackInfo } from './upgrade.js';

/** The `upgrades` corpus area. `run` and the deployed-bundle case assert that nothing here changes pins on its own. */
const DIR = join(__dirname, '../../runtime/corpus/upgrades');
interface Spec { current?: string; candidate?: string; deprecated?: boolean; addsNeeds?: string[]; addsHosts?: string[]; version?: string; sinks?: string[] }
interface Case { title: string; host: { command: string; confirm?: boolean; deployed?: boolean; packs: Record<string, Spec> }; expect: Record<string, unknown> & { publish?: { accepted?: boolean; rejected?: boolean; code?: string } } }
const load = (n: string) => ({ c: JSON.parse(readFileSync(join(DIR, n, 'case.json'), 'utf8')) as Case, flow: JSON.parse(readFileSync(join(DIR, n, 'flow.json'), 'utf8')) as Flow });
const infos = (packs: Record<string, Spec>) => {
  const current: Record<string, PackInfo> = {}, candidate: Record<string, PackInfo> = {};
  for (const [k, s] of Object.entries(packs)) {
    if (!s.current) continue;
    current[k] = { version: s.current, needs: [], hosts: [], deprecated: s.deprecated && !s.candidate ? true : undefined };
    candidate[k] = { version: s.candidate!, needs: s.addsNeeds ?? [], hosts: s.addsHosts ?? [] };
  }
  return { current, candidate };
};
const pinsOf = (cur: Record<string, PackInfo>) => Object.fromEntries(Object.entries(cur).map(([k, v]) => [k, v.version]));

describe('upgrades corpus', () => {
  for (const name of readdirSync(DIR)) {
    const { c, flow } = load(name);
    const cmd = c.host.command;
    it(`${name}: ${c.title}`, () => {
      const e = c.expect as Record<string, any>;
      if (cmd === 'publish' || cmd === 'pack publish') {
        const p = c.host.packs;
        const [prev, next] = cmd === 'publish'
          ? (() => { const { current, candidate } = infos(p); const k = Object.keys(current)[0]!; return [current[k]!, candidate[k]!]; })()
          : [{ version: p.current!.version!, sinks: p.current!.sinks }, { version: p.next!.version!, sinks: p.next!.sinks }];
        const r = checkPublish(prev, next);
        expect(r.accepted).toBe(e.publish.accepted ?? !e.publish.rejected);
        if (e.publish.code) expect(r.diagnostics.map((d) => d.code)).toContain(e.publish.code);
        return;
      }
      const { current, candidate } = infos(c.host.packs);
      const pins = pinsOf(current);
      if (cmd === 'check') {
        const withDep = Object.fromEntries(Object.entries(current).map(([k, v]) => [k, { ...v, deprecated: c.host.packs[k]!.deprecated }]));
        const r = checkPins({ flow, current: withDep, candidate });
        expect(r.diagnostics.map((d) => d.severity)).toEqual(['warning']);
        expect(r.upgradesAvailable.length > 0).toBe(e.upgradeAvailableReported);
      } else if (cmd === 'run') {
        expect(checkPins({ flow, current, candidate }).upgradesAvailable.length > 0).toBe(e.upgradeAvailableReported);
        expect(pinsOf(current)).toEqual(pins);
      } else {
        const plan = planUpgrade({ flow, current, candidate });
        if (e.upgrade) {
          expect(plan.changedNodes).toEqual(e.upgrade.changedNodes);
          expect(plan.diff.needs.added).toEqual(e.upgrade.needsDiff.added);
          expect(plan.recheck).toBe(e.upgrade.recheck);
        }
        const r = applyUpgrade(pins, plan, c.host.confirm === true);
        if ('pinsUpdated' in e) expect(r.pinsUpdated).toBe(e.pinsUpdated);
        if ('reprompt' in e) expect(r.reprompt).toBe(e.reprompt);
        if (e.deployedPins) expect(pins).toEqual(e.deployedPins);
      }
    });
  }
});

describe('upgrade details', () => {
  const flow = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'a', type: 't.add', version: 1 }], edges: [] } as unknown as Flow;
  const cur = { 't.add': { version: '1.0.0' } }, cand = { 't.add': { version: '2.0.0', sinks: ['exec'] } };
  it('a failing re-check is reported, and an unconfirmed upgrade changes nothing', () => {
    const plan = planUpgrade({ flow, current: cur, candidate: cand, recheck: () => [{ code: 'IF1101', slug: 'x', severity: 'error', message: 'm' }] });
    expect(plan.recheck).toHaveLength(1);
    expect(plan.diff.sinks.added).toEqual(['exec']);
    expect(applyUpgrade({ 't.add': '1.0.0' }, plan, false)).toEqual({ pins: { 't.add': '1.0.0' }, pinsUpdated: false, reprompt: false });
  });
});
