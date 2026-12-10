// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fileBlobs } from './blobs.js';
import { comfyui, genericRest } from './remote-adapters.js';

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;
let server: Server | undefined;
const seen: Array<{ method?: string; url?: string; headers: IncomingMessage['headers']; body: string }> = [];
async function serve(h: Handler): Promise<string> {
  seen.length = 0;
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => { const body = Buffer.concat(chunks).toString(); seen.push({ method: req.method, url: req.url, headers: req.headers, body }); h(req, res, body); });
  });
  await new Promise<void>((r) => server!.listen(0, r));
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}
afterEach(() => { server?.close(); server = undefined; });
const json = (res: ServerResponse, v: unknown, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(v)); };
const sig = () => new AbortController().signal;
const opts = { allowPrivate: true };

describe('generic-rest adapter', () => {
  it('submits with an idempotency key, polls, fetches the result and cancels', async () => {
    let polls = 0;
    const base = await serve((req, res) => {
      if (req.method === 'POST') return json(res, { id: 'j1' }, 202);
      if (req.url === '/jobs/j1' && req.method === 'GET') return json(res, ++polls < 2 ? { status: 'running', progress: 0.5 } : { status: 'completed' });
      if (req.url === '/jobs/j1/result') return json(res, { text: 'hello' });
      if (req.method === 'DELETE') { res.statusCode = 204; return res.end(); }
      res.statusCode = 404; res.end();
    });
    const a = genericRest({ ...opts, headers: () => ({ authorization: 'Bearer k' }) });
    const { jobId } = await a.submit({ endpoint: `${base}/jobs`, request: { prompt: 'x' }, idempotencyKey: 'run:n:0', signal: sig() });
    expect(jobId).toBe(`${base}/jobs/j1`);
    expect(seen[0]!.headers['idempotency-key']).toBe('run:n:0');
    expect(seen[0]!.headers.authorization).toBe('Bearer k');
    expect(JSON.parse(seen[0]!.body)).toEqual({ prompt: 'x' });
    expect(await a.status(jobId, sig())).toEqual({ state: 'running', progress: { fraction: 0.5 } });
    expect((await a.status(jobId, sig())).state).toBe('succeeded');
    expect(await a.result(jobId, { blob: fileBlobs(mkdtempSync(join(tmpdir(), 'b-'))), signal: sig() })).toEqual({ text: 'hello' });
    await a.cancel(jobId);
    expect(seen.at(-1)!.method).toBe('DELETE');
  });

  it('stores a non-JSON result as a blob and maps failures', async () => {
    const base = await serve((req, res) => {
      if (req.url?.endsWith('/result')) { res.setHeader('content-type', 'image/png'); return res.end(Buffer.from([1, 2, 3])); }
      if (req.method === 'GET') return json(res, { state: 'failed', error: 'out of memory' });
      json(res, { jobId: 7 });
    });
    const a = genericRest(opts);
    const { jobId } = await a.submit({ endpoint: base, request: {}, idempotencyKey: 'k', signal: sig() });
    expect(await a.status(jobId, sig())).toEqual({ state: 'failed', error: 'out of memory' });
    const blobs = fileBlobs(mkdtempSync(join(tmpdir(), 'b-')));
    const out = await a.result(jobId, { blob: blobs, signal: sig() });
    expect(out.out).toMatchObject({ mime: 'image/png', size: 3 });
  });

  it('refuses private addresses by default and server errors are retryable net errors', async () => {
    const base = await serve((_q, res) => json(res, { error: 'down' }, 503));
    await expect(genericRest().submit({ endpoint: base, request: {}, idempotencyKey: 'k', signal: sig() })).rejects.toMatchObject({ slug: 'net-error' });
    await expect(genericRest(opts).submit({ endpoint: base, request: {}, idempotencyKey: 'k', signal: sig() })).rejects.toMatchObject({ slug: 'net-error', retryable: true });
  });
});

describe('comfyui adapter', () => {
  it('submits a workflow with a stable prompt id, polls the queue and history, downloads outputs, cancels only its own job', async () => {
    let phase: 'pending' | 'running' | 'done' = 'pending';
    let promptId = '';
    const base = await serve((req, res, body) => {
      if (req.url === '/prompt') { promptId = (JSON.parse(body) as { prompt_id: string }).prompt_id; return json(res, { prompt_id: promptId, number: 1 }); }
      if (req.url === '/queue' && req.method === 'GET') return json(res, { queue_running: phase === 'running' ? [[0, promptId, {}]] : [], queue_pending: phase === 'pending' ? [[0, promptId, {}]] : [] });
      if (req.url?.startsWith('/history/')) return json(res, phase === 'done' ? { [promptId]: { status: { status_str: 'success', completed: true }, outputs: { '9': { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] } } } } : {});
      if (req.url?.startsWith('/view')) { res.setHeader('content-type', 'image/png'); return res.end(Buffer.from([9, 9])); }
      if (req.url === '/interrupt' || req.url === '/queue') { res.statusCode = 200; return res.end(); }
      res.statusCode = 404; res.end();
    });
    const a = comfyui(opts);
    const first = await a.submit({ endpoint: base, request: { '3': { class_type: 'KSampler', inputs: {} } }, idempotencyKey: 'run:n:0', signal: sig() });
    const body = JSON.parse(seen[0]!.body) as { prompt: object; prompt_id: string; client_id: string };
    expect(body.prompt).toEqual({ '3': { class_type: 'KSampler', inputs: {} } });
    expect(body.client_id).toBe('run:n:0');
    // The same key names the same job after a lost reply.
    const again = await a.submit({ endpoint: base, request: {}, idempotencyKey: 'run:n:0', signal: sig() });
    expect(again.jobId).toBe(first.jobId);
    expect((await a.status(first.jobId, sig())).state).toBe('queued');
    phase = 'running';
    expect((await a.status(first.jobId, sig())).state).toBe('running');
    await a.cancel(first.jobId);
    expect(seen.at(-1)!.url).toBe('/interrupt');
    phase = 'pending';
    await a.cancel(first.jobId);
    expect(JSON.parse(seen.at(-1)!.body)).toEqual({ delete: [promptId] });
    phase = 'done';
    expect((await a.status(first.jobId, sig())).state).toBe('succeeded');
    const out = await a.result(first.jobId, { blob: fileBlobs(mkdtempSync(join(tmpdir(), 'b-'))), signal: sig() });
    expect(out.images).toHaveLength(1);
    expect((out.images as unknown as Array<{ mime: string }>)[0]!.mime).toBe('image/png');
  });

  it('reports an execution error as a failed job', async () => {
    const base = await serve((req, res) => json(res, { x: { status: { status_str: 'error', completed: false } } }));
    expect((await comfyui(opts).status(`${base}|x`, sig()))).toMatchObject({ state: 'failed' });
  });
});
