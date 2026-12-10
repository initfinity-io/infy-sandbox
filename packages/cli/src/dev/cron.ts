// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC

const FIELDS: [name: string, min: number, max: number][] = [['minute', 0, 59], ['hour', 0, 23], ['day', 1, 31], ['month', 1, 12], ['weekday', 0, 7]];

export interface CronSpec { minute: Set<number>; hour: Set<number>; day: Set<number>; month: Set<number>; weekday: Set<number>; dayAny: boolean; weekdayAny: boolean }

/** Parses a 5-field expression: `*`, numbers, lists, ranges and steps. Throws a readable message on bad input. */
export function parseCron(expression: string): CronSpec {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error('A cron expression has 5 fields');
  const sets = parts.map((part, i) => {
    const [name, min, max] = FIELDS[i]!;
    const out = new Set<number>();
    for (const item of part.split(',')) {
      const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(item);
      if (!m) throw new Error(`Bad ${name} field "${part}"`);
      const step = m[2] === undefined ? 1 : Number(m[2]);
      if (step < 1) throw new Error(`Bad step in ${name} field "${part}"`);
      let lo = min;
      let hi = max;
      if (m[1] !== '*') {
        const [a, b] = m[1]!.split('-').map(Number) as [number, number | undefined];
        lo = a;
        hi = b ?? (m[2] === undefined ? a : max);
      }
      if (lo < min || hi > max || lo > hi) throw new Error(`The ${name} field "${part}" is out of range ${min}-${max}`);
      for (let v = lo; v <= hi; v += step) out.add(i === 4 && v === 7 ? 0 : v);
    }
    return out;
  });
  return { minute: sets[0]!, hour: sets[1]!, day: sets[2]!, month: sets[3]!, weekday: sets[4]!, dayAny: parts[2]!.startsWith('*'), weekdayAny: parts[4]!.startsWith('*') };
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const partsIn = (zone: string) => {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' });
  return (ms: number) => {
    const p: Record<string, string> = {};
    for (const x of f.formatToParts(ms)) p[x.type] = x.value;
    return { month: Number(p.month), day: Number(p.day), hour: Number(p.hour), minute: Number(p.minute), weekday: WEEKDAYS[p.weekday!]! };
  };
};

/** The first matching minute strictly after `after` (epoch ms) in the zone, or undefined within about five years. */
export function nextFire(spec: CronSpec, zone: string, after: number): number | undefined {
  const at = partsIn(zone);
  let t = Math.floor(after / 60000) * 60000 + 60000;
  const limit = after + 5 * 366 * 86400000;
  while (t <= limit) {
    const p = at(t);
    const dayOk = spec.dayAny && spec.weekdayAny ? true : spec.dayAny ? spec.weekday.has(p.weekday) : spec.weekdayAny ? spec.day.has(p.day) : spec.day.has(p.day) || spec.weekday.has(p.weekday);
    if (!spec.month.has(p.month) || !dayOk) { t += (1440 - p.hour * 60 - p.minute) * 60000; continue; }
    if (!spec.hour.has(p.hour)) { t += (60 - p.minute) * 60000; continue; }
    if (!spec.minute.has(p.minute)) { t += 60000; continue; }
    return t;
  }
  return undefined;
}

export interface CronTrigger { id: string; kind: string; config?: unknown }
export interface CronHost { now(): number; fire(id: string, payload: { scheduledAt: string }): void; setTimer(fn: () => void, ms: number): unknown; clearTimer(t: unknown): void; warn(message: string): void }

const MAX_DELAY = 2 ** 31 - 1;

/** Arms one timer per cron trigger. Returns a stop function. A trigger that cannot be scheduled is reported and skipped. */
export function armCron(triggers: readonly CronTrigger[], host: CronHost): () => void {
  const timers = new Map<string, unknown>();
  let stopped = false;
  const arm = (t: CronTrigger, spec: CronSpec, zone: string, from: number): void => {
    const due = nextFire(spec, zone, from);
    if (due === undefined) { host.warn(`dev: cron trigger ${t.id} never fires`); return; }
    const wait = (): void => {
      if (stopped) return;
      const left = due - host.now();
      if (left > 0) { timers.set(t.id, host.setTimer(wait, Math.min(left, MAX_DELAY))); return; }
      host.fire(t.id, { scheduledAt: new Date(due).toISOString() });
      arm(t, spec, zone, due);
    };
    wait();
  };
  for (const t of triggers) {
    if (t.kind !== 'cron') continue;
    const c = (t.config ?? {}) as { expression?: string; timezone?: string };
    try {
      const zone = c.timezone ?? 'UTC';
      new Intl.DateTimeFormat('en-US', { timeZone: zone });
      arm(t, parseCron(c.expression ?? ''), zone, host.now());
    } catch (e) { host.warn(`dev: cron trigger ${t.id}: ${e instanceof Error ? e.message : String(e)}`); }
  }
  return () => { stopped = true; for (const h of timers.values()) host.clearTimer(h); timers.clear(); };
}
