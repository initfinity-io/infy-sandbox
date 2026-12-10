// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { createNodeHost, runFlow } from '@initfinity/host-node';
import { compile, type Permissions } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from './index.js';
import { parseFeed, parsePreview, webUrl } from './nodes/web.js';

const RSS = `<?xml version="1.0"?><rss><channel><title>News &amp; Views</title>
<item><title><![CDATA[First <b>post</b>]]></title><link>/p/1</link><description>Hello &lt;world&gt;</description><pubDate>Mon, 02 Jan 2026 10:00:00 GMT</pubDate></item>
<item><title>Second</title><link>https://x.test/p/2</link></item></channel></rss>`;
const ATOM = `<feed><title>Atom</title><entry><title>A1</title><link rel="self" href="/self"/><link rel="alternate" href="/a1"/><summary>S</summary><updated>2026-01-01T00:00:00Z</updated></entry></feed>`;
const PAGE = `<html><head><title>Fallback</title><link rel="shortcut icon" href="/f.ico"><meta property="og:title" content="Real &amp; Title"><meta name="description" content="Plain desc"><meta property="og:image" content="/i.png"></head></html>`;

describe('web parsing', () => {
  it('reads RSS and Atom, decodes entities and resolves links', () => {
    const r = parseFeed(RSS, 'https://x.test/feed', 10);
    expect(r.title).toBe('News & Views');
    expect(r.items[0]).toMatchObject({ title: 'First post', link: 'https://x.test/p/1', summary: 'Hello <world>', published: 'Mon, 02 Jan 2026 10:00:00 GMT' });
    expect(parseFeed(RSS, 'https://x.test/feed', 1).items).toHaveLength(1);
    expect(parseFeed(ATOM, 'https://x.test/feed', 10).items[0]).toMatchObject({ title: 'A1', link: 'https://x.test/a1', summary: 'S' });
    expect(() => parseFeed('<html></html>', 'https://x.test', 5)).toThrow(/not an RSS/);
  });
  it('reads Open Graph with fallbacks', () => {
    expect(parsePreview(PAGE, 'https://x.test/a')).toEqual({ url: 'https://x.test/a', title: 'Real & Title', description: 'Plain desc', image: 'https://x.test/i.png', siteName: 'x.test', favicon: 'https://x.test/f.ico' });
  });
  it('accepts only http and https', () => {
    expect(webUrl('example.com/a')).toBe('https://example.com/a');
    expect(() => webUrl('file:///etc/passwd')).toThrow(/http and https/);
    expect(() => webUrl('')).toThrow(/No URL/);
  });
});

describe('std.rss and std.link-preview', () => {
  const perms: Permissions = { net: {}, fs: false, env: false, exec: false, code: true, secrets: false, caps: [] };
  it('fetch through the guard from a declared host and fail on an error status', async () => {
    const server = http.createServer((req, res) => { if (req.url === '/gone') { res.statusCode = 404; return res.end('no'); } res.end(req.url === '/page' ? PAGE : RSS); });
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as { port: number }).port;
    const go = async (type: string, path: string) => {
      const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, allowPrivate: true });
      const f = { format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: [{ id: 'n', type, version: 1, config: { url: `http://localhost:${port}${path}` }, needs: { net: ['localhost'] } }], edges: [] };
      const c = compile(f as never, stdRegistry(), nh.info);
      expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      const r = await (await runFlow(c.plan!, nh)).done;
      nh.dispose();
      return r;
    };
    try {
      const feed = await go('std.rss', '/feed');
      expect(feed.state.outputs).toMatchObject({ 'n.title': 'News & Views', 'n.count': 2, 'n.titles': ['First post', 'Second'], 'n.latestTitle': 'First post', 'n.latestLink': `http://localhost:${port}/p/1` });
      expect((await go('std.link-preview', '/page')).state.outputs).toMatchObject({ 'n.title': 'Real & Title' });
      expect((await go('std.rss', '/gone')).status).toBe('failed');
    } finally { server.close(); }
  });
});
