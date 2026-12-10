// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Host, Invocation, Outcome } from '../driver/index.js';
import type { Json } from '../events/index.js';
import { CapError, createEgress, resolveCredential, type CredentialStore } from '../caps/index.js';
import { BEHAVIORS, FixtureError } from './fixture-nodes.js';
import { testClock, type TestClock } from './test-clock.js';

export interface FixtureHostOptions {
  clock?: TestClock;
  /** Makes `t.fetch` fail with a transport error. */
  netFails?: boolean;
  /** Counts executions of `t.flaky`; a replayed run sees a higher count and so a different effect kind. */
  flakyRuns?: { n: number };
  /** Called instead of a real network for `t.fetch`. */
  fetched?: string[];
  /** Fake DNS for `t.fetch`; setting it routes fetches through the egress guard. */
  dns?: Record<string, string | string[]>;
  /** Fake redirects: url to Location. */
  redirects?: Record<string, string>;
  allowPrivate?: boolean;
  hostKind?: 'local' | 'hosted';
  /** Addresses the guard connected to. */
  connected?: string[];
  /** Hosts the flow is approved for, besides the node's own `needs.net`. */
  hosts?: string[];
  /** Auth provider for `t.secretfetch`. */
  credentials?: CredentialStore;
  /** Counts credential lookups. */
  resolved?: string[];
  /** Headers the transport received, per call. */
  sent?: Array<{ [name: string]: string } | undefined>;
}

/** Async-driver counterpart of runSync's behaviors for the effects fixtures (`t.now`, `t.random`, `t.fetch`, `t.flaky`) and the pure ones. */
export function fixtureHost(o: FixtureHostOptions = {}): Host & { clock: TestClock } {
  const clock = o.clock ?? testClock();
  return {
    clock,
    async execute(inv: Invocation): Promise<Outcome> {
      const name = inv.node.type.slice(2);
      try {
        switch (name) {
          case 'now': return { kind: 'completed', outputs: { out: await inv.effects.now() } };
          case 'random': return { kind: 'completed', outputs: { out: await inv.effects.random() } };
          case 'flaky': {
            const run = (o.flakyRuns ??= { n: 0 }).n++;
            return { kind: 'completed', outputs: { out: run === 0 ? await inv.effects.now() : await inv.effects.random() } };
          }
          case 'progress': {
            const calls = Number(inv.node.config.calls ?? 0);
            const gap = calls > 0 ? Number(inv.node.config.overMs ?? 0) / calls : 0;
            for (let i = 0; i < calls; i++) { inv.progress({ fraction: i / calls }); if (gap > 0) await clock.sleep(gap); }
            for (let i = 0; i < Number(inv.node.config.previews ?? 0); i++) inv.preview(await inv.blob.put(new Uint8Array([i]), 'image/png'));
            return { kind: 'completed', outputs: { out: inv.inputs.in as Json } };
          }
          case 'big': return { kind: 'completed', outputs: { out: 'x'.repeat(Math.max(0, Number(inv.node.config.bytes) - 2)) } };
          case 'ask': return { kind: 'suspended', suspend: { kind: 'ask' } };
          case 'blobuse': return { kind: 'completed', outputs: { out: inv.inputs.in as Json } };
          case 'tick': { const n = Number(inv.state.get('n') ?? 0) + 1; inv.state.set('n', n); return { kind: 'completed', outputs: { out: n } }; }
          case 'setstate': inv.state.set(String(inv.node.config.key), inv.inputs.in as Json); return { kind: 'completed', outputs: { out: 1 } };
          case 'getstate': return { kind: 'completed', outputs: { out: inv.state.get(String(inv.node.config.key)) ?? null } };
          case 'llm': return { kind: 'completed', outputs: { text: await inv.effects.call<Json>('llm', () => 'reply') } };
          case 'exec': return { kind: 'completed', outputs: { out: 'ok' } };
          case 'blob': return { kind: 'completed', outputs: { out: (await inv.blob.put(new Uint8Array(Number(inv.node.config.bytes)).fill(Number(inv.node.config.fill)), String(inv.node.config.mime))) as unknown as Json } };
          case 'fetch': case 'secretfetch': {
            const url = String(inv.node.config.url);
            const body = await inv.effects.call<Json>('fetch', async () => {
              const cred = name === 'secretfetch' ? String(inv.node.config.credential) : undefined;
              const secret = cred === undefined ? undefined : await resolveCredential({ resolve: (n) => { o.resolved?.push(n); return o.credentials?.resolve(n); } }, cred);
              if (o.dns) {
                const get = createEgress({
                  resolve: async (h) => { const d = o.dns![h]; return d === undefined ? [] : [d].flat(); },
                  connect: async (u, address, h) => { o.connected?.push(address); o.sent?.push(h); const to = o.redirects?.[u.href]; return to ? { status: 302, headers: { location: to } } : { status: 200, body: 'recorded body' }; },
                }, { hosts: [...(o.hosts ?? []), ...(((inv.node.node as { needs?: { net?: string[] } }).needs?.net) ?? [])], allowPrivate: o.allowPrivate, hostKind: o.hostKind, ...(secret === undefined ? {} : { headers: { authorization: `Bearer ${secret}` } }) });
                const res = await get(url);
                o.fetched?.push(url);
                return { status: res.status, body: String(res.body ?? '') };
              }
              if (o.netFails) throw new FixtureError('net-error', 'connection refused');
              o.fetched?.push(url);
              return { status: 200, body: 'recorded body' };
            });
            return { kind: 'completed', outputs: { out: body } };
          }
          default: return { kind: 'completed', outputs: BEHAVIORS[name]!(inv.inputs, inv.node.config) };
        }
      } catch (err) {
        if (err instanceof CapError) return { kind: 'failed', error: { slug: err.slug, message: err.message } };
        if (!(err instanceof FixtureError)) throw err;
        return { kind: 'failed', error: { slug: err.code, message: err.message } };
      }
    },
  };
}
