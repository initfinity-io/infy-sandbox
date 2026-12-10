// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { armCron, nextFire, parseCron } from './cron.js';

const iso = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString());

describe('cron', () => {
  it('finds the next minute, hour and day', () => {
    const t = Date.UTC(2026, 0, 5, 10, 7); // Monday
    expect(iso(nextFire(parseCron('*/15 * * * *'), 'UTC', t))).toBe('2026-01-05T10:15:00.000Z');
    expect(iso(nextFire(parseCron('0 9 * * *'), 'UTC', t))).toBe('2026-01-06T09:00:00.000Z');
    expect(iso(nextFire(parseCron('30 8 * * 1-5'), 'UTC', Date.UTC(2026, 0, 9, 9, 0)))).toBe('2026-01-12T08:30:00.000Z');
    expect(iso(nextFire(parseCron('0 0 1 3 *'), 'UTC', t))).toBe('2026-03-01T00:00:00.000Z');
  });
  it('honors the zone', () => {
    expect(iso(nextFire(parseCron('0 9 * * *'), 'America/New_York', Date.UTC(2026, 0, 5, 10, 0)))).toBe('2026-01-05T14:00:00.000Z');
  });
  it('rejects bad expressions', () => {
    expect(() => parseCron('* * * *')).toThrow(/5 fields/);
    expect(() => parseCron('61 * * * *')).toThrow(/out of range/);
    expect(() => parseCron('a * * * *')).toThrow(/Bad minute/);
  });
  it('arms timers, fires on schedule and stops', () => {
    let now = Date.UTC(2026, 0, 5, 10, 0);
    const timers: { fn: () => void; ms: number; live: boolean }[] = [];
    const fired: string[] = [];
    const warnings: string[] = [];
    const stop = armCron(
      [{ id: 'tick', kind: 'cron', config: { expression: '*/5 * * * *', timezone: 'UTC' } }, { id: 'bad', kind: 'cron', config: { expression: 'x', timezone: 'UTC' } }, { id: 'hook', kind: 'webhook' }],
      { now: () => now, fire: (id, p) => fired.push(`${id}@${p.scheduledAt}`), setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; }, clearTimer: (t) => { (t as { live: boolean }).live = false; }, warn: (m) => warnings.push(m) },
    );
    expect(warnings[0]).toContain('cron trigger bad');
    expect(timers.at(-1)!.ms).toBe(5 * 60000);
    now += 5 * 60000;
    timers.at(-1)!.fn();
    expect(fired).toEqual(['tick@2026-01-05T10:05:00.000Z']);
    expect(timers.at(-1)!.ms).toBe(5 * 60000);
    stop();
    expect(timers.at(-1)!.live).toBe(false);
    now += 5 * 60000;
    timers.at(-1)!.fn();
    expect(fired.length).toBe(1);
  });
});
