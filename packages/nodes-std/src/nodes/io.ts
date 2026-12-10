// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Credential, type Json } from '@initfinity/node-api';

export const http = defineNode({
  type: 'http', version: 1, needs: ['net'], cacheable: { effects: 'fetch' },
  inputs: { body: port.any({ optional: true }) },
  outputs: { status: port.number(), body: port.string(), json: port.any() },
  config: {
    // `url` may stay empty when `urlSecret` names a credential that holds the whole URL (a chat webhook URL is itself the secret).
    url: field.string({ optional: true }), urlSecret: field.credential({ optional: true, scheme: { type: 'url' } }), method: field.select(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], 'GET'),
    headers: field.json({ optional: true }), auth: field.credential({ optional: true }),
  },
  run: async ({ body }, ctx) => {
    if (!ctx.fetch) throw new NodeError('permission-denied', 'Network access is not granted.');
    const method = String(ctx.config.method ?? 'GET');
    const secretUrl = typeof ctx.config.urlSecret === 'string' && ctx.config.urlSecret ? ctx.config.urlSecret : undefined;
    const url = String(ctx.config.url ?? '');
    if (!secretUrl && !url) throw new NodeError('bad-url', 'The node needs a url or a urlSecret credential.');
    const res = await ctx.fetch(secretUrl ? 'https://secret.invalid/' : url, {
      method,
      headers: (ctx.config.headers ?? undefined) as Record<string, string> | undefined,
      // Config holds the credential's name; a handle object is accepted too.
      auth: secretUrl ? { $credential: secretUrl, scheme: { type: 'url' } } : typeof ctx.config.auth === 'string' && ctx.config.auth ? { $credential: ctx.config.auth } : (ctx.config.auth as Credential | undefined) || undefined,
      ...(body === undefined || method === 'GET' ? {} : { body: body as Json }),
    });
    const text = await res.text();
    if (!res.ok) throw new NodeError('http-error', `HTTP ${res.status}`, { retryable: res.status >= 500, data: { status: res.status } as Json });
    let parsed: Json = null;
    try { parsed = JSON.parse(text) as Json; } catch { /* not JSON */ }
    return { status: res.status, body: text, json: parsed };
  },
});

export const approve = defineNode({
  type: 'approve', version: 1, suspends: true,
  inputs: { in: port.any({ optional: true }) }, outputs: { approved: port.any(), rejected: port.any(), timeout: port.any() },
  config: { title: field.string(), body: field.string({ optional: true }), timeoutSec: field.number({ optional: true }) },
  run: ({ in: v }, ctx) => {
    const sec = ctx.config.timeoutSec;
    return ctx.suspend!({
      kind: 'approve',
      data: { title: String(ctx.config.title), ...(ctx.config.body ? { body: String(ctx.config.body) } : {}) },
      ...(typeof sec === 'number' ? { timeout: { ms: sec * 1000, outputs: { timeout: (v ?? null) as Json } } } : {}),
    }) as never;
  },
});

export const ask = defineNode({
  type: 'ask', version: 1, suspends: true,
  inputs: { in: port.any({ optional: true }), message: port.any({ optional: true }) },
  outputs: { out: port.any() },
  config: { title: field.string({ default: 'Enter a value:' }), body: field.string({ optional: true }), schema: field.json({ optional: true }), default: field.json({ optional: true }) },
  run: ({ message }, ctx) => ctx.suspend!({
    kind: 'ask',
    // A wired `message` replaces the configured title (text, or the first usable field of an object).
    data: { title: (message !== undefined && message !== null ? questionText(message) : '') || String(ctx.config.title), ...(ctx.config.body ? { body: String(ctx.config.body) } : {}), ...(ctx.config.schema ? { schema: ctx.config.schema as Json } : {}),
      ...(ctx.config.default !== undefined && ctx.config.default !== null ? { default: ctx.config.default as Json } : {}),
      // The driver checks answers against `options`; a schema with an enum supplies them. Full JSON Schema validation is not implemented yet.
      ...(Array.isArray((ctx.config.schema as { enum?: Json[] } | undefined)?.enum) ? { options: (ctx.config.schema as { enum: Json[] }).enum } : {}) },
  }) as never,
});

const MESSAGE_KEYS = ['message', 'text', 'prompt', 'question', 'content', 'body'];
const NESTED_KEYS = ['value', 'payload', 'data', 'args'];
/** The question text from whatever was wired to `message`: a string, or the first usable field of an object or list. */
function questionText(value: unknown, depth = 0): string {
  if (depth > 4 || value === undefined || value === null) return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map((v) => questionText(v, depth + 1)).filter(Boolean).join('\n\n').trim();
  if (typeof value === 'object') {
    for (const k of [...MESSAGE_KEYS, ...NESTED_KEYS]) {
      if (Object.prototype.hasOwnProperty.call(value, k)) { const t = questionText((value as { [k: string]: unknown })[k], depth + 1); if (t) return t; }
    }
  }
  return typeof value === 'object' ? JSON.stringify(value).trim() : String(value).trim();
}

/** Asks the person to pick one of a list of options (one per line), answered like `std.ask`. The answer must be one of the options. */
export const choose = defineNode({
  type: 'choose', version: 1, suspends: true,
  inputs: { in: port.any({ optional: true }), message: port.any({ optional: true }), options: port.any({ optional: true }) },
  outputs: { out: port.any() },
  config: { message: field.string({ default: 'Choose an option:' }), options: field.string({ default: 'Option A\nOption B\nOption C' }), defaultValue: field.string({ default: '1' }) },
  run: ({ message, options }, ctx) => {
    const raw = options ?? ctx.config.options ?? '';
    const items = String(Array.isArray(raw) ? raw[0] ?? '' : raw).split('\n').map((s) => s.trim()).filter(Boolean);
    if (items.length === 0) throw new NodeError('no-options', 'std.choose needs at least one option.');
    const def = String(ctx.config.defaultValue ?? '1');
    let defaultIndex = parseInt(def, 10) - 1;
    if (!(defaultIndex >= 0 && defaultIndex < items.length)) { const i = items.indexOf(def); defaultIndex = i >= 0 ? i : 0; }
    const title = questionText(message ?? ctx.config.message ?? 'Choose an option:') || 'Choose an option:';
    return ctx.suspend!({ kind: 'ask', data: { title, options: items, defaultIndex } }) as never;
  },
});
