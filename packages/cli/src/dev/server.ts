// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PAGE } from './page.js';

/** What the local UI and its API need from the dev loop. */
export interface DevApi {
  state(): unknown;
  run(id: string): unknown;
  fire(trigger: string, payload: unknown): { status: number; body: unknown };
  answer(runId: string, activation: string, value: unknown): Promise<{ status: number; body: unknown }>;
}

const MAX_BODY = 1024 * 1024;

const readBody = (req: IncomingMessage): Promise<unknown> => new Promise((resolve, reject) => {
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { const t = Buffer.concat(chunks).toString('utf8'); try { resolve(t ? JSON.parse(t) : null); } catch (e) { reject(e); } });
  req.on('error', reject);
});

const send = (res: ServerResponse, status: number, body: unknown, type = 'application/json'): void => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(type === 'application/json' ? JSON.stringify(body) : String(body));
};

/**
 * Starts the loopback-only dev server. Every request needs the token (header or query) and a `Host` that names
 * this machine, so a web page on another origin cannot reach it (DNS rebinding).
 */
export async function startDevServer(api: DevApi, o: { port: number; token: string }): Promise<{ url: string; close(): Promise<void>; server: Server }> {
  const server = createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const host = (req.headers.host ?? '').replace(/:\d+$/, '');
        if (host !== '127.0.0.1' && host !== 'localhost') return send(res, 403, { error: 'bad host' });
        if ((req.headers['x-infy-token'] ?? url.searchParams.get('token')) !== o.token) return send(res, 401, { error: 'token needed' });
        const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
        if (req.method === 'GET' && parts.length === 0) return send(res, 200, PAGE, 'text/html; charset=utf-8');
        if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'state') return send(res, 200, api.state());
        if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'runs' && parts[2]) {
          const r = api.run(parts[2]);
          return r ? send(res, 200, r) : send(res, 404, { error: 'no such run' });
        }
        if (req.method === 'POST' && (parts[0] === 'api' && parts[1] === 'fire' || parts[0] === 'hook') && parts.at(-1)) {
          const r = api.fire(parts.at(-1)!, await readBody(req));
          return send(res, r.status, r.body);
        }
        if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'runs' && parts[2] && parts[3] === 'answer') {
          const b = (await readBody(req)) as { activation?: string; value?: unknown } | null;
          if (!b?.activation) return send(res, 400, { error: 'activation needed' });
          const r = await api.answer(parts[2], b.activation, b.value ?? null);
          return send(res, r.status, r.body);
        }
        send(res, 404, { error: 'not found' });
      } catch (e) {
        send(res, 400, { error: e instanceof Error ? e.message : String(e) });
      }
    })();
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(o.port, '127.0.0.1', resolve); });
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}/?token=${o.token}`, server, close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); }) };
}
