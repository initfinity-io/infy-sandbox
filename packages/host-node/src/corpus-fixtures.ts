// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { LlmProvider } from './llm.js';
import { NodeError, type Json } from '@initfinity/node-api';
import type { NodeImpl } from './host.js';

type Run = (i: Record<string, Json | undefined>, ctx: {
  blob: { put(d: Uint8Array, o: { mime: string }): Promise<Json> }; progress(i: { fraction?: number }): void; preview(b: Json): void; signal: AbortSignal; emit(o: Record<string, Json>): Promise<void>; fetch(url: string, init?: { auth?: { $credential: string } }): Promise<{ status: number; text(): Promise<string> }>; config: Record<string, Json>; run: { attempt: number }; suspend(r: { kind: string; data?: Json; timeout?: { ms: number; outputs?: Record<string, Json> } }): Promise<never>; now(): Promise<number>; random(): Promise<number>; state: { get(k: string): Promise<Json | undefined>; set(k: string, v: Json): Promise<void> } }) => Promise<Record<string, Json | undefined>> | Record<string, Json | undefined>;

const num = (v: unknown): number => v as number;
const wait = (ms: number, signal?: AbortSignal): Promise<boolean> => new Promise((resolve) => {
  const t = setTimeout(() => resolve(true), ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(false); }, { once: true });
});
const never = (signal?: AbortSignal): Promise<void> => new Promise((r) => signal?.addEventListener('abort', () => r(), { once: true }));

/** `speed` real milliseconds per virtual one (the corpus clock is virtual). */
const fixtures = (speed: number): { [name: string]: Run } => ({
  ...FIXTURES,
  'hang': async (_i, c) => {
    const k = c.config;
    if (typeof k.completeOnAttempt === 'number' && c.run.attempt >= k.completeOnAttempt) return { out: 1 };
    const after = typeof k.completeAfterMs === 'number' ? k.completeAfterMs : typeof k.releaseAfterMs === 'number' ? k.releaseAfterMs : undefined;
    const signal = k.ignoreSignal ? undefined : c.signal;
    if (after !== undefined) { await wait(after / speed, signal); return { out: 1 }; }
    await never(signal);
    throw new NodeError('canceled', 'canceled');
  },
  'stream': async (_i, c) => {
    const items = (c.config.items as Json[] | undefined) ?? [];
    const failAfter = typeof c.config.failAfter === 'number' ? c.config.failAfter : undefined;
    for (let n = 0; n < items.length; n++) {
      if (failAfter !== undefined && n >= failAfter) throw new NodeError('node-error', 'stream failed');
      await c.emit({ out: items[n]! });
    }
    if (failAfter !== undefined && failAfter <= items.length) throw new NodeError('node-error', 'stream failed');
    if (c.config.hold) await never(c.signal);
    return c.config.final === undefined ? {} : { out: c.config.final };
  },
  'llm': async (i, c) => ({ text: (await (c as unknown as { cap(n: 'llm'): LlmProvider }).cap('llm').complete({ model: 'fixture', messages: [{ role: 'user', content: String(i.prompt) }] })).text }),
  'exec': () => ({ out: 'ok' }),
  'blob': async (_i, c) => ({ out: await c.blob.put(new Uint8Array(num(c.config.bytes)).fill(num(c.config.fill)), { mime: String(c.config.mime) }) }),
  'blobuse': (i) => ({ out: i.in as Json }),
  'progress': async (i, c) => {
    const calls = num(c.config.calls ?? 0);
    const gap = calls > 0 ? num(c.config.overMs ?? 0) / calls : 0;
    for (let n = 0; n < calls; n++) { c.progress({ fraction: n / calls }); if (gap > 0) await wait(gap / speed); }
    for (let n = 0; n < num(c.config.previews ?? 0); n++) c.preview(await c.blob.put(new Uint8Array([n]), { mime: 'image/png' }));
    return { out: i.in as Json };
  },
  'cacheable': (i, c) => ({ out: num(i.in) + num(c.config.by ?? 1) }),
  'secretfetch': async (_i, c) => { const r = await c.fetch(String(c.config.url), { auth: { $credential: String(c.config.credential) } }); return { out: await r.text() }; },
  'fetch': async (_i, c) => { const r = await c.fetch(String(c.config.url)); return { out: await r.text() }; },
});

const FIXTURES: { [name: string]: Run } = {
  'const': (_i, c) => ({ out: c.config.value }),
  'add': (i, c) => ({ out: num(i.in) + num(c.config.by) }),
  'sum': (i) => ({ out: (i.items as number[]).reduce((a, b) => a + b, 0) }),
  'merge': (i) => ({ out: i.items as Json }),
  'if': (i, c) => (num(i.in) > num(c.config.than) ? { then: i.in } : { else: i.in }),
  'lt': (i, c) => (num(i.in) < num(c.config.n) ? { again: i.in } : { done: i.in }),
  'step': (i) => ({ out: num(i.loop ?? i.init) + 1 }),
  'inc': (i) => ({ out: num(i.in) + 1 }),
  'pass': (i) => ({ out: i.in }),
  'warn': () => ({ out: 1, error: 'just data' }),
  'fail': (_i, c) => { throw new NodeError(String(c.config.code ?? 'node-error'), String(c.config.message ?? 'failed')); },
  'failn': (_i, c) => { if (c.run.attempt <= num(c.config.times)) throw new NodeError(String(c.config.code), 'failed'); return { out: 1 }; },
  'ask': (_i, c) => c.suspend({ kind: 'ask', ...(c.config.options ? { data: { options: c.config.options as Json } } : {}) }),
  'approve': (i, c) => {
    const sec = c.config.timeoutSec;
    return c.suspend({
      kind: 'approve',
      data: { title: String(c.config.title ?? ''), ...(c.config.body ? { body: String(c.config.body) } : {}), ...(c.config.options ? { options: c.config.options as Json } : {}) },
      ...(typeof sec === 'number' ? { timeout: { ms: sec * 1000, outputs: { timeout: (i.in ?? null) as Json } } } : {}),
    });
  },
  'big': (_i, c) => ({ out: 'x'.repeat(Math.max(0, num(c.config.bytes) - 2)) }),
  'now': async (_i, c) => ({ out: await c.now() }),
  'random': async (_i, c) => ({ out: await c.random() }),
  'tick': async (_i, c) => { const n = num(await c.state.get('n') ?? 0) + 1; await c.state.set('n', n); return { out: n }; },
  'setstate': async (i, c) => { await c.state.set(String(c.config.key), i.in as Json); return { out: 1 }; },
  'getstate': async (_i, c) => ({ out: (await c.state.get(String(c.config.key))) ?? null }),
};

/** Fixtures that run as untrusted code in QuickJS: they probe what the sandbox hides. */
export const QUICKJS_FIXTURES: { [name: string]: string } = {
  clock: `export default { async run() { return { out: typeof Date.now === 'function' ? Date.now() : 'unavailable' }; } };`,
  rand: `export default { async run() { return { out: typeof Math.random === 'function' ? Math.random() : 'unavailable' }; } };`,
  date: `export default { async run(i, ctx) { try { const d = ctx.config.ms === undefined ? new Date() : new Date(ctx.config.ms); return { out: ctx.config.method ? d[ctx.config.method]() : d.toISOString() }; } catch (e) { return { out: 'unavailable' }; } } };`,
  timer: `export default { async run() { return { out: typeof setTimeout === 'function' ? 'available' : 'unavailable' }; } };`,
  globals: `export default { async run() { return { out: typeof fetch === 'function' || typeof XMLHttpRequest === 'function' ? 'available' : 'unavailable' }; } };`,
  leak: `export default { async run(i, ctx) { const k = ctx.config.kind; return { out: k === 'bigint' ? 10n : k === 'function' ? () => 1 : { z: -0, u: undefined } }; } };`,
  escape: `export default { async run() { try { const p = constructor.constructor('return process')(); return { out: p ? 'escaped' : 'contained' }; } catch (e) { return { out: 'contained' }; } } };`,
};

/** Fixture types the real-host corpus runner can run (`t.*`, corpus/README.md). */
export const FIXTURE_TYPES: readonly string[] = [...Object.keys(fixtures(1)), ...Object.keys(QUICKJS_FIXTURES), 'sub'].map((n) => `t.${n}`);

/** Inline implementations of the supported fixtures; ports are read from the registry manifests. */
export function fixtureImpls(manifests: (type: string) => never, speed = 1, counts: { [node: string]: number } = {}): { [type: string]: NodeImpl } {
  const sandboxed = Object.entries(QUICKJS_FIXTURES).map(([name, code]) => [`t.${name}`, { executor: 'quickjs' as const, code }] as const);
  return Object.fromEntries([...sandboxed, ...Object.entries(fixtures(speed)).map(([name, run]) => {
    const type = `t.${name}`;
    return [type, { executor: 'inline' as const, def: { ...(manifests(type) as object), ...(name === 'ask' || name === 'approve' ? { suspends: true } : {}), ...(name === 'llm' ? { needs: ['cap:llm'] } : {}), ...(['blob', 'blobuse', 'progress'].includes(name) ? { needs: [...((manifests(type) as { needs?: string[] }).needs ?? []), 'blob'] } : {}), run: ((i: never, c: { run: { nodeId: string } }) => { counts[c.run.nodeId] = (counts[c.run.nodeId] ?? 0) + 1; return run(i, c as never); }) as never } as never }];
  })]);
}
