// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError } from '@initfinity/node-api';
import { encodeBytes, ENCODINGS, md5, messageText } from './bytes.js';

const PART_KEYS = ['year', 'month', 'day', 'hour', 'minute', 'second'] as const;

/** The parts of an instant in a time zone (any IANA name). Throws a `bad-time-zone` NodeError for an unknown one. */
export function zoneParts(ms: number, timeZone: string): { [k in (typeof PART_KEYS)[number]]: number } {
  let parts: Intl.DateTimeFormatPart[];
  try { parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(ms); } catch { throw new NodeError('bad-time-zone', `"${timeZone}" is not a time zone.`); }
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Object.fromEntries(PART_KEYS.map((k) => [k, get(k)])) as { [k in (typeof PART_KEYS)[number]]: number };
}

/** The run's clock, recorded as an effect, so a replay sees the same instant. The calendar parts are in `timeZone` (UTC unless set). */
export const timeNow = defineNode({
  type: 'time.now', version: 1, inputs: { after: port.any({ optional: true }) },
  outputs: { ms: port.number(), iso: port.string(), unix: port.number(), year: port.number(), month: port.number(), day: port.number(), hour: port.number(), minute: port.number(), second: port.number() },
  config: { timeZone: field.string({ default: 'UTC' }) },
  run: async (_i, ctx) => {
    const ms = await ctx.now();
    return { ms, iso: new Date(ms).toISOString(), unix: Math.floor(ms / 1000), ...zoneParts(ms, String(ctx.config.timeZone || 'UTC')) };
  },
});

/** Marks a start on the run clock, or measures the time since a start that was marked earlier (wire the `startTime` of a mark into `in`). */
export const timeElapsed = defineNode({
  type: 'time.elapsed', version: 1, inputs: { in: port.any({ optional: true }) },
  outputs: { startTime: port.number(), elapsed: port.number(), seconds: port.number(), marked: port.boolean() },
  config: { mode: field.select(['mark', 'measure'], 'mark') },
  run: async ({ in: v }, ctx) => {
    const now = await ctx.now();
    if (ctx.config.mode === 'measure') {
      const start = Number(v) || now;
      return { startTime: start, elapsed: now - start, seconds: (now - start) / 1000, marked: false };
    }
    return { startTime: now, elapsed: 0, seconds: 0, marked: true };
  },
});

/** Digest of a message: SHA-2 through Web Crypto, or MD5 for old checksums. Non-text input is hashed as its JSON. The result is text in `encoding`. */
export const cryptoHash = defineNode({
  type: 'crypto.hash', version: 1, inputs: { in: port.any({ optional: true }) }, outputs: { out: port.string() },
  config: { algorithm: field.select(['sha-256', 'sha-384', 'sha-512', 'md5'], 'sha-256'), encoding: field.select(ENCODINGS, 'hex') },
  run: async ({ in: v }, ctx) => {
    const algo = String(ctx.config.algorithm ?? 'sha-256').toUpperCase();
    const bytes = new TextEncoder().encode(messageText(v));
    if (algo === 'MD5') return { out: encodeBytes(md5(bytes), String(ctx.config.encoding ?? 'hex')) };
    if (!['SHA-256', 'SHA-384', 'SHA-512'].includes(algo)) throw new NodeError('bad-algorithm', `Unknown algorithm ${algo}.`);
    return { out: encodeBytes(new Uint8Array(await globalThis.crypto.subtle.digest(algo, bytes)), String(ctx.config.encoding ?? 'hex')) };
  },
});

const NANO = 'useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict';
const dashed = (b: Uint8Array): string => {
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/**
 * An ID from the run's recorded sources, so replays repeat it. `v4` is a random UUID, `v7` a UUID that starts with the run clock in
 * milliseconds (so IDs sort by time), `nanoid` a URL-safe ID of `length` characters (4 to 64).
 */
export const cryptoUuid = defineNode({
  type: 'crypto.uuid', version: 1, inputs: { after: port.any({ optional: true }) }, outputs: { out: port.string() },
  config: { format: field.select(['v4', 'v7', 'nanoid'], 'v4'), length: field.number({ default: 21 }) },
  run: async (_i, ctx) => {
    const format = String(ctx.config.format ?? 'v4');
    if (format === 'nanoid') {
      const n = Math.min(64, Math.max(4, Math.floor(Number(ctx.config.length) || 21)));
      // 64 symbols divide 256 evenly, so masking the low 6 bits is unbiased.
      return { out: Array.from(await ctx.randomBytes(n), (x) => NANO[x & 63]).join('') };
    }
    const b = new Uint8Array(16);
    for (let i = 0; i < 16; i += 4) { const r = Math.floor((await ctx.random()) * 2 ** 32); b[i] = r >>> 24; b[i + 1] = r >>> 16; b[i + 2] = r >>> 8; b[i + 3] = r; }
    if (format === 'v7') {
      let ms = await ctx.now();
      for (let i = 5; i >= 0; i--) { b[i] = ms % 256; ms = Math.floor(ms / 256); }
      b[6] = (b[6]! & 0x0f) | 0x70;
    } else b[6] = (b[6]! & 0x0f) | 0x40;
    b[8] = (b[8]! & 0x3f) | 0x80;
    return { out: dashed(b) };
  },
});

/** Passes `in` through after waiting `ms`. */
export const delay = defineNode({
  type: 'delay', version: 1, inputs: { in: port.any() }, outputs: { out: port.any() },
  config: { ms: field.number({ default: 1000 }) },
  run: async ({ in: v }, ctx) => { await ctx.sleep(Number(ctx.config.ms ?? 1000)); return { out: v as never }; },
});

/** Emits `count` ticks, `interval` ms apart. Each tick opens a wave for everything downstream, so a node wired to `index` runs once per tick. */
export const interval = defineNode({
  type: 'interval', version: 1, stream: true, inputs: {},
  outputs: { out: port.boolean(), ticks: port.array(port.any()), index: port.number() },
  config: { interval: field.number({ default: 1000 }), count: field.number({ default: 5 }) },
  run: async (_i, ctx) => {
    const ms = Math.max(1, Number(ctx.config.interval) || 1000);
    const count = Math.max(1, Math.floor(Number(ctx.config.count) || 5));
    const ticks: Array<{ tick: number; time: number }> = [];
    for (let i = 0; i < count; i++) {
      await ctx.sleep(ms);
      ticks.push({ tick: i + 1, time: await ctx.now() });
      await ctx.emit!({ out: true, ticks: ticks.map((t) => ({ ...t })), index: i });
    }
    return {};
  },
});
