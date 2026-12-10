// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { currencyRates, dnsLookup, FIXED_HOSTS } from './nodes/lookup.js';

type Run = (i: unknown, c: unknown) => Promise<{ [k: string]: unknown }>;
const call = (node: unknown, inputs: object, config: object, reply: { ok?: boolean; status?: number; body: unknown } | null) => {
  const urls: string[] = [];
  const ctx = { config, fetch: reply ? async (u: string) => { urls.push(u); return { ok: reply.ok ?? true, status: reply.status ?? 200, json: async () => reply.body }; } : undefined };
  return { urls, result: (node as { run: Run }).run(inputs, ctx) };
};

describe('std.currency.rates', () => {
  const body = [{ date: '2026-11-28', base: 'USD', quote: 'EUR', rate: 0.9 }, { date: '2026-11-28', base: 'USD', quote: 'GBP', rate: 0.8 }];
  it('converts with the target rate and lists the quotes asked for', async () => {
    const c = call(currencyRates, { amount: 10 }, { from: 'usd', to: 'eur', quotes: 'gbp' }, { body });
    expect(await c.result).toEqual({ converted: 9, rate: 0.9, rateDate: '2026-11-28', rates: { EUR: 0.9, GBP: 0.8 } });
    expect(c.urls).toEqual(['https://api.frankfurter.dev/v2/rates?base=USD&quotes=GBP,EUR']);
  });
  it('asks for a date, and fails on bad input, a service error or a missing rate', async () => {
    const dated = call(currencyRates, {}, { date: '2026-01-02' }, { body }); await dated.result;
    expect(dated.urls[0]).toBe('https://api.frankfurter.dev/v2/rates?base=USD&date=2026-01-02');
    await expect(call(currencyRates, { amount: 'x' }, {}, { body }).result).rejects.toThrow(/Amount/);
    await expect(call(currencyRates, {}, { from: 'U$D' }, { body }).result).rejects.toThrow(/Invalid currency/);
    await expect(call(currencyRates, {}, { date: '01/02/2026' }, { body }).result).rejects.toThrow(/YYYY-MM-DD/);
    await expect(call(currencyRates, {}, {}, { ok: false, status: 503, body: null }).result).rejects.toMatchObject({ code: 'lookup-failed', retryable: true });
    await expect(call(currencyRates, {}, { to: 'JPY' }, { body }).result).rejects.toThrow(/No rate is available for JPY/);
    await expect(call(currencyRates, {}, {}, { body: [] }).result).rejects.toThrow(/No rates/);
    await expect(call(currencyRates, {}, {}, null).result).rejects.toThrow(/Network access/);
  });
});

describe('std.dns.lookup', () => {
  const answer = { Status: 0, Answer: [{ type: 5, data: 'alias.example.com.', TTL: 9 }, { type: 1, data: '93.184.216.34', TTL: 300 }, { type: 1, data: '93.184.216.35', TTL: 300 }] };
  it('keeps only records of the type asked for, and strips quotes from TXT', async () => {
    const c = call(dnsLookup, {}, { hostname: 'Example.com.', recordType: 'A' }, { body: answer });
    expect(await c.result).toEqual({ answers: ['93.184.216.34', '93.184.216.35'], first: '93.184.216.34', ttl: 300, status: 'NOERROR' });
    expect(c.urls[0]).toBe('https://cloudflare-dns.com/dns-query?name=Example.com&type=A');
    const t = await call(dnsLookup, { hostname: 'x.io' }, { recordType: 'TXT' }, { body: { Status: 0, Answer: [{ type: 16, data: '"v=spf1 -all"', TTL: 5 }] } }).result;
    expect(t.answers).toEqual(['v=spf1 -all']);
  });
  it('treats a missing name as a result, and fails on a bad host, type or service error', async () => {
    expect(await call(dnsLookup, {}, { hostname: 'nope.invalid' }, { body: { Status: 3 } }).result).toEqual({ answers: [], first: null, ttl: null, status: 'NXDOMAIN' });
    await expect(call(dnsLookup, {}, {}, { body: answer }).result).rejects.toThrow(/No hostname/);
    await expect(call(dnsLookup, {}, { hostname: 'a/b' }, { body: answer }).result).rejects.toThrow(/Invalid hostname/);
    await expect(call(dnsLookup, {}, { hostname: 'x.io', recordType: 'SRV' }, { body: answer }).result).rejects.toThrow(/Unsupported/);
    await expect(call(dnsLookup, {}, { hostname: 'x.io' }, { ok: false, status: 500, body: null }).result).rejects.toMatchObject({ retryable: true });
  });
  it('names the hosts the editor and migration declare', () => {
    expect(FIXED_HOSTS).toEqual({ 'std.currency.rates': ['api.frankfurter.dev'], 'std.dns.lookup': ['cloudflare-dns.com'] });
  });
});
