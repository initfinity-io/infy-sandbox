// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Json } from '@initfinity/node-api';

const MAX_BYTES = 1024 * 1024;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const decode = (s: string): string => s
  .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
  .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)))
  .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
const plain = (s: string, max: number): string => decode(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, max);
const tag = (block: string, name: string): string => new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block)?.[1] ?? '';
const attr = (tagText: string, name: string): string => new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tagText)?.[2] ?? new RegExp(`\\s${name}\\s*=\\s*'([^']*)'`, 'i').exec(tagText)?.[1] ?? '';

/** Only http and https are read, and a bare host gets https. Anything else is a failed node, not a request. */
export function webUrl(v: unknown): string {
  const s = String(v ?? '').trim();
  if (!s) throw new NodeError('bad-url', 'No URL was given.');
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
  let u: URL;
  try { u = new URL(full); } catch { throw new NodeError('bad-url', 'That is not a valid URL.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new NodeError('bad-url', 'Only http and https URLs are supported.');
  return u.href;
}

const absolute = (v: string, base: string): string => { try { const u = new URL(decode(v), base); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };

async function read(url: string, ctx: { fetch?: (u: string, i?: never) => Promise<{ ok: boolean; status: number; text(): Promise<string> }> }): Promise<string> {
  if (!ctx.fetch) throw new NodeError('permission-denied', 'Network access is not granted.');
  const res = await ctx.fetch(url);
  if (!res.ok) throw new NodeError('http-error', `HTTP ${res.status}`, { retryable: res.status >= 500, data: { status: res.status } as Json });
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new NodeError('too-large', 'The page is larger than 1 MB.');
  return text;
}

export interface FeedItem { title: string; link: string; summary: string; published: string }

/** Items of an RSS 2.0 or Atom feed, in document order. */
export function parseFeed(xml: string, base: string, limit: number): { title: string; items: FeedItem[] } {
  const atom = /<feed[\s>]/i.test(xml);
  const blocks = xml.match(atom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi);
  if (!blocks && !/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) throw new NodeError('not-a-feed', 'The page is not an RSS or Atom feed.');
  const head = xml.replace(atom ? /<entry[\s>][\s\S]*$/i : /<item[\s>][\s\S]*$/i, '');
  const items = (blocks ?? []).slice(0, Math.max(0, limit)).map((b): FeedItem => {
    let link = '';
    if (atom) {
      const links = b.match(/<link\b[^>]*>/gi) ?? [];
      const pick = links.find((l) => !attr(l, 'rel') || attr(l, 'rel') === 'alternate') ?? links[0];
      link = pick ? attr(pick, 'href') : '';
    } else link = plain(tag(b, 'link'), 2000) || plain(tag(b, 'guid'), 2000);
    return {
      title: plain(tag(b, 'title'), 300), link: absolute(link, base),
      summary: plain(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content'), 500),
      published: plain(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date'), 60),
    };
  });
  return { title: plain(tag(head, 'title'), 200), items };
}

/** Reads an RSS or Atom feed from a declared host. */
export const rss = defineNode({
  type: 'rss', version: 1, needs: ['net'], cacheable: { effects: 'fetch' },
  inputs: { url: port.string({ optional: true }), limit: port.number({ optional: true }) },
  outputs: { title: port.string(), items: port.array(port.object()), count: port.number(), titles: port.array(port.string()), links: port.array(port.string()), latestTitle: port.any(), latestLink: port.any() },
  config: { url: field.string({ optional: true }), limit: field.number({ default: 20 }) },
  run: async ({ url, limit }, ctx) => {
    const target = webUrl(url ?? ctx.config.url);
    const feed = parseFeed(await read(target, ctx as never), target, Number(limit ?? ctx.config.limit ?? 20));
    return { title: feed.title, items: feed.items as unknown as Json[], count: feed.items.length, titles: feed.items.map((i) => i.title), links: feed.items.map((i) => i.link), latestTitle: feed.items[0]?.title ?? null, latestLink: feed.items[0]?.link ?? null };
  },
});

/** Title, description and image of a page, from its Open Graph and standard meta tags. */
export function parsePreview(html: string, pageUrl: string): { url: string; title: string; description: string; image: string; siteName: string; favicon: string } {
  const head = html.slice(0, 200_000);
  const meta: Record<string, string> = {};
  for (const m of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = (attr(m, 'property') || attr(m, 'name')).toLowerCase();
    const content = attr(m, 'content');
    if (key && content && !(key in meta)) meta[key] = content;
  }
  const links = head.match(/<link\b[^>]*>/gi) ?? [];
  const canonical = links.find((l) => attr(l, 'rel').toLowerCase() === 'canonical');
  const host = new URL(pageUrl).hostname;
  return {
    url: absolute(meta['og:url'] ?? (canonical ? attr(canonical, 'href') : ''), pageUrl) || pageUrl,
    title: plain(meta['og:title'] ?? meta['twitter:title'] ?? tag(head, 'title'), 200),
    description: plain(meta['og:description'] ?? meta['twitter:description'] ?? meta.description ?? '', 400),
    image: absolute(meta['og:image'] ?? meta['twitter:image'] ?? '', pageUrl),
    siteName: plain(meta['og:site_name'] ?? '', 100) || host,
    favicon: absolute(attr((links.find((l) => /(^|\s)icon(\s|$)/i.test(attr(l, 'rel'))) ?? ''), 'href'), pageUrl),
  };
}

/** Reads a page from a declared host and returns its preview fields. */
export const linkPreview = defineNode({
  type: 'link-preview', version: 1, needs: ['net'], cacheable: { effects: 'fetch' },
  inputs: { url: port.string({ optional: true }) },
  outputs: { url: port.string(), title: port.string(), description: port.string(), image: port.string(), siteName: port.string(), favicon: port.string() },
  config: { url: field.string({ optional: true }) },
  run: async ({ url }, ctx) => {
    const target = webUrl(url ?? ctx.config.url);
    return parsePreview(await read(target, ctx as never), target);
  },
});
