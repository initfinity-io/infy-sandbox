// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Json } from '@initfinity/node-api';

/** The one host each of these nodes reaches. A flow node lists it in `needs.net`; the editor and the migration add it. */
export const FIXED_HOSTS: { [type: string]: string[] } = { 'std.currency.rates': ['api.frankfurter.dev'], 'std.dns.lookup': ['cloudflare-dns.com'] };

type Get = (url: string, init?: { headers?: { [k: string]: string } }) => Promise<{ ok: boolean; status: number; json(): Promise<Json> }>;
const net = (ctx: { fetch?: unknown }): Get => {
  if (!ctx.fetch) throw new NodeError('permission-denied', 'Network access is not granted.');
  return ctx.fetch as Get;
};

const code = (v: unknown): string => String(v == null ? '' : v).trim().toUpperCase();
const validCode = (c: string): boolean => /^[A-Z0-9]{2,10}$/.test(c);

/**
 * Converts an amount between currencies with daily reference rates from Frankfurter (api.frankfurter.dev, blended from central banks). Not an invoice-grade source.
 * `quotes` limits which rates come back in `rates` (the target is always included); with none, every currency does.
 */
export const currencyRates = defineNode({
  type: 'currency.rates', version: 1, needs: ['net'], cacheable: { effects: 'fetch' },
  inputs: { amount: port.number({ optional: true }), from: port.string({ optional: true }), to: port.string({ optional: true }), date: port.string({ optional: true }) },
  outputs: { converted: port.number(), rate: port.number(), rateDate: port.string(), rates: port.object() },
  config: { amount: field.number({ default: 1 }), from: field.string({ default: 'USD' }), to: field.string({ default: 'EUR' }), date: field.string({ default: '' }), quotes: field.string({ default: '' }) },
  run: async (i, ctx) => {
    const amount = Number(i.amount ?? ctx.config.amount ?? 1);
    if (!Number.isFinite(amount)) throw new NodeError('bad-amount', 'Amount must be a number.');
    const from = code(i.from ?? ctx.config.from ?? 'USD'), to = code(i.to ?? ctx.config.to ?? 'EUR');
    for (const c of [from, to]) if (!validCode(c)) throw new NodeError('bad-currency', `Invalid currency code: ${c}`);
    const date = String(i.date ?? ctx.config.date ?? '').trim();
    if (date && !(/^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)))) throw new NodeError('bad-date', 'Date must be YYYY-MM-DD.');
    const wanted = String(ctx.config.quotes ?? '').split(',').map(code).filter(Boolean);
    for (const q of wanted) if (!validCode(q)) throw new NodeError('bad-currency', `Invalid currency code: ${q}`);
    const quotes = wanted.length ? [...new Set([...wanted, to])] : [];
    const url = `https://api.frankfurter.dev/v2/rates?base=${from}${quotes.length ? `&quotes=${quotes.join(',')}` : ''}${date ? `&date=${date}` : ''}`;
    const res = await net(ctx)(url, { headers: { Accept: 'application/json' } });
    const data = await res.json().catch(() => null) as { message?: string } | Array<{ quote: string; rate: number; date: string }> | null;
    if (!res.ok) throw new NodeError('lookup-failed', data && !Array.isArray(data) && data.message ? String(data.message) : `The rate service returned HTTP ${res.status}.`, { retryable: res.status >= 500 });
    if (!Array.isArray(data) || data.length === 0) throw new NodeError('no-rates', 'No rates are available for that date.');
    const rates: { [k: string]: number } = {};
    for (const r of data) rates[r.quote] = r.rate;
    const rate = rates[to];
    if (typeof rate !== 'number') throw new NodeError('no-rates', `No rate is available for ${to}.`);
    return { converted: Math.round(amount * rate * 1e8) / 1e8, rate, rateDate: data[0]!.date, rates };
  },
});

const TYPES: { [k: string]: number } = { A: 1, AAAA: 28, MX: 15, TXT: 16, CNAME: 5, NS: 2 };
const STATUS: { [k: number]: string } = { 0: 'NOERROR', 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED' };

/** Looks up DNS records over HTTPS with Cloudflare's resolver (cloudflare-dns.com). A name that does not exist is a result (`status` is `NXDOMAIN`), not a failure. */
export const dnsLookup = defineNode({
  type: 'dns.lookup', version: 1, needs: ['net'], cacheable: { effects: 'fetch' },
  inputs: { hostname: port.string({ optional: true }) },
  outputs: { answers: port.array(port.string()), first: port.any(), ttl: port.any(), status: port.string() },
  config: { hostname: field.string({ default: '' }), recordType: field.select(Object.keys(TYPES), 'A') },
  run: async ({ hostname }, ctx) => {
    const type = String(ctx.config.recordType ?? 'A').toUpperCase();
    if (!(type in TYPES)) throw new NodeError('bad-record-type', `Unsupported record type: ${type}`);
    let host = String(hostname ?? ctx.config.hostname ?? '').trim();
    if (host.endsWith('.')) host = host.slice(0, -1);
    if (!host) throw new NodeError('no-hostname', 'No hostname: set Hostname or connect the hostname input.');
    if (host.length > 253) throw new NodeError('bad-hostname', 'The hostname is too long.');
    // Only a bare name goes into the URL.
    if (/[\s\\/?#@:%\u0000-\u001f]/.test(host)) throw new NodeError('bad-hostname', 'Invalid hostname.');
    const res = await net(ctx)(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { headers: { Accept: 'application/dns-json' } });
    if (!res.ok) throw new NodeError('lookup-failed', `The DNS service returned HTTP ${res.status}.`, { retryable: res.status >= 500 });
    const data = await res.json() as { Status: number; Answer?: Array<{ type: number; data: unknown; TTL: number }> };
    // An A query can also return the CNAME chain; keep only records of the type asked for.
    const wanted = (Array.isArray(data.Answer) ? data.Answer : []).filter((r) => r.type === TYPES[type]);
    const answers = wanted.map((r) => { const v = String(r.data); return type === 'TXT' && v.length >= 2 && v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v; });
    return { answers, first: answers[0] ?? null, ttl: wanted.length ? Number(wanted[0]!.TTL) : null, status: STATUS[data.Status] ?? `RCODE${data.Status}` };
  },
});
