// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Json } from '@initfinity/node-api';

const j = (v: unknown): Json => (v === undefined ? null : (v as Json));
const present = (v: unknown): boolean => v !== undefined && v !== null;
const text = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v ?? null));

/** Writes the input to the run log at the chosen level and passes it on. The prefix leads the message. */
export const log = defineNode({
  type: 'log', version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.any() },
  config: { level: field.select(['info', 'warn', 'error'], 'info'), prefix: field.string({ default: 'LOG:' }) },
  run: ({ in: v }, ctx) => {
    const level = ctx.config.level === 'warn' || ctx.config.level === 'error' ? ctx.config.level : 'info';
    const prefix = ctx.config.prefix === undefined || ctx.config.prefix === null ? 'LOG:' : String(ctx.config.prefix);
    ctx.log[level](`${prefix} ${text(v)}`.trim(), j(v));
    return { out: j(v) };
  },
});

/** A random number from `min` up to but not including `max`. Drawn through the host and recorded, so a replay gives the same value. */
export const random = defineNode({
  type: 'random', version: 1,
  inputs: {},
  outputs: { out: port.number() },
  config: { min: field.number({ default: 0 }), max: field.number({ default: 100 }), integer: field.boolean({ default: true }) },
  run: async (_i, ctx) => {
    const min = Number(ctx.config.min ?? 0);
    const max = Number(ctx.config.max ?? 100);
    const val = (await ctx.random()) * (max - min) + min;
    return { out: (ctx.config.integer ?? true) ? Math.floor(val) : val };
  },
});

const FORMATS = ['locale', 'iso', 'date', 'time', 'relative'] as const;

/** Formats a time. The input is milliseconds, seconds (below 1e12) or a date string; without one it formats the run clock. An empty locale means en-US, so the text is the same on every host. */
export const dateFormat = defineNode({
  type: 'date.format', version: 1,
  inputs: { in: port.any({ optional: true }), format: port.string({ optional: true }), locale: port.string({ optional: true }) },
  outputs: { out: port.string() },
  config: { format: field.select(FORMATS, 'locale'), locale: field.string({ default: '' }) },
  run: async ({ in: v, format, locale: loc }, ctx) => {
    const now = await ctx.now();
    const fmt = String(format || ctx.config.format || 'locale');
    const locale = String(loc || ctx.config.locale || 'en-US');
    const d = new Date(!v ? now : typeof v === 'number' && v < 1e12 ? v * 1000 : (v as string | number));
    if (Number.isNaN(d.getTime())) throw new NodeError('invalid-date', `"${text(v)}" is not a date.`);
    try {
      if (fmt === 'iso') return { out: d.toISOString() };
      if (fmt === 'date') return { out: d.toLocaleDateString(locale) };
      if (fmt === 'time') return { out: d.toLocaleTimeString(locale) };
      if (fmt === 'relative') {
        const s = Math.floor((now - d.getTime()) / 1000);
        const m = Math.floor(s / 60);
        const h = Math.floor(m / 60);
        const days = Math.floor(h / 24);
        return { out: days > 0 ? `${days}d ago` : h > 0 ? `${h}h ago` : m > 0 ? `${m}m ago` : `${s}s ago` };
      }
      return { out: d.toLocaleString(locale) };
    } catch (e) {
      throw new NodeError('invalid-locale', e instanceof Error ? e.message : 'The locale is not valid.');
    }
  },
});

/** Adds `step` to a named count each time it runs and gives the new count. A truthy `reset` starts again from zero first. The count belongs to the run, so it starts at zero in every run. */
export const counter = defineNode({
  type: 'counter', version: 1,
  inputs: { in: port.any({ optional: true }), reset: port.any({ optional: true }) },
  outputs: { count: port.number() },
  config: { name: field.string({ default: 'counter1' }), step: field.number({ default: 1 }) },
  run: async ({ reset }, ctx) => {
    const key = `counter:${ctx.config.name || 'default'}`;
    const before = reset === true || reset === 'true' ? 0 : Number((await ctx.state.get(key)) ?? 0);
    const count = before + Number(ctx.config.step || 1);
    await ctx.state.set(key, count);
    return { count };
  },
});

/** A named value shared by the nodes of one run. In `set` mode a wired value is stored; the output is the stored value, else `defaultValue`. */
export const variable = defineNode({
  type: 'variable', version: 1,
  inputs: { value: port.any({ optional: true }) },
  outputs: { out: port.any() },
  config: { name: field.string({ default: 'myVar' }), mode: field.select(['get', 'set'], 'get'), defaultValue: field.string({ default: '' }) },
  run: async ({ value }, ctx) => {
    const key = `var:${String(ctx.config.name || 'var1')}`;
    if (ctx.config.mode === 'set' && present(value)) await ctx.state.set(key, j(value));
    const stored = await ctx.state.get(key);
    return { out: present(stored) ? (stored as Json) : j(ctx.config.defaultValue ?? '') };
  },
});
