// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '@initfinity/node-api';
import { sha256Hex } from '@initfinity/runtime';
import { guardedFetch, type McpClientOptions } from './mcp-client.js';
import { RemoteError, type RemoteAdapter, type RemoteStatus } from './remote.js';

export interface RestAdapterOptions extends Pick<McpClientOptions, 'allowPrivate' | 'resolve'> {
  /** Headers for every request to `host`, such as a resolved credential. */
  headers?: (host: string) => Promise<{ [name: string]: string }> | { [name: string]: string };
  /** Test seam: replaces the guarded fetch. */
  fetch?: typeof fetch;
}

const STATES: { [raw: string]: RemoteStatus['state'] } = {
  queued: 'queued', pending: 'queued', waiting: 'queued', starting: 'queued',
  running: 'running', processing: 'running', in_progress: 'running',
  succeeded: 'succeeded', success: 'succeeded', completed: 'succeeded', done: 'succeeded', finished: 'succeeded',
  failed: 'failed', error: 'failed', canceled: 'failed', cancelled: 'failed',
};

/** A fetch that maps transport failures to `net-error` and bad statuses to `remote-failed`. */
function http(o: RestAdapterOptions) {
  const f = o.fetch ?? guardedFetch(o);
  return async (url: string, init: RequestInit & { signal: AbortSignal }, ok: (status: number) => boolean = (s) => s >= 200 && s < 300): Promise<Response> => {
    const host = new URL(url).hostname;
    const extra = o.headers ? await o.headers(host) : {};
    let res: Response;
    try { res = await f(url, { ...init, headers: { ...extra, ...(init.headers as Record<string, string> | undefined) } }); }
    catch (e) { throw new RemoteError('net-error', `Request to ${host} failed: ${(e as Error).message}`); }
    if (!ok(res.status)) {
      const text = await res.text().catch(() => '');
      throw new RemoteError(res.status >= 500 ? 'net-error' : 'remote-failed', `${host} answered ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`, res.status >= 500);
    }
    return res;
  };
}

const pick = (o: unknown, ...keys: string[]): unknown => { for (const k of keys) { const v = (o as Record<string, unknown> | undefined)?.[k]; if (v !== undefined) return v; } return undefined; };

/**
 * `generic-rest`: POST `endpoint` with the request as JSON and an `Idempotency-Key`; the reply names the job (`id`, `jobId` or `job_id`, or a `Location` header).
 * The job id is the job resource URL, so a resumed run polls it without knowing the endpoint. `GET <job>` reports `state` or `status`, `GET <job>/result` returns the outputs, `DELETE <job>` cancels.
 */
export function genericRest(o: RestAdapterOptions = {}): RemoteAdapter {
  const call = http(o);
  return {
    async submit({ endpoint, request, idempotencyKey, signal }) {
      const res = await call(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey }, body: JSON.stringify(request), signal });
      const body = (await res.json().catch(() => undefined)) as unknown;
      const id = pick(body, 'id', 'jobId', 'job_id') ?? res.headers.get('location');
      if (typeof id !== 'string' && typeof id !== 'number') throw new RemoteError('remote-failed', 'The submit reply did not name a job.', false);
      return { jobId: new URL(String(id), `${endpoint.replace(/\/+$/, '')}/`).toString() };
    },
    async status(jobId, signal) {
      const body = (await (await call(jobId, { method: 'GET', signal })).json()) as unknown;
      const raw = String(pick(body, 'state', 'status') ?? '').toLowerCase();
      const state = STATES[raw];
      if (!state) throw new RemoteError('remote-failed', `The job reported an unknown state "${raw}".`, false);
      const fraction = pick(body, 'progress');
      const message = pick(body, 'message');
      return { state, ...(state === 'failed' ? { error: String(pick(body, 'error', 'message') ?? 'The remote job failed.') } : {}), ...(typeof fraction === 'number' || typeof message === 'string' ? { progress: { ...(typeof fraction === 'number' ? { fraction } : {}), ...(typeof message === 'string' ? { message } : {}) } } : {}) };
    },
    async result(jobId, { blob, signal }) {
      const res = await call(`${jobId.replace(/\/+$/, '')}/result`, { method: 'GET', signal });
      const type = res.headers.get('content-type') ?? 'application/octet-stream';
      if (!type.includes('json')) return { out: (await blob.put(new Uint8Array(await res.arrayBuffer()), type.split(';')[0]!)) as unknown as Json };
      const body = (await res.json()) as Json;
      return body && typeof body === 'object' && !Array.isArray(body) ? (body as { [port: string]: Json }) : { out: body };
    },
    async cancel(jobId) { await call(jobId, { method: 'DELETE', signal: AbortSignal.timeout(10_000) }, (s) => s < 500).catch(() => undefined); },
  };
}

const SEP = '|';
/** ComfyUI takes a client-chosen `prompt_id`; derive a UUID-shaped one from the idempotency key so a resubmit after a lost reply names the same job. */
const promptId = (key: string): string => { const h = sha256Hex(new TextEncoder().encode(key)); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`; };
const split = (jobId: string): { base: string; id: string } => { const i = jobId.lastIndexOf(SEP); return { base: jobId.slice(0, i).replace(/\/+$/, ''), id: jobId.slice(i + 1) }; };
const MIME: { [ext: string]: string } = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac' };

/**
 * `comfyui`: submits an API-format workflow (`request` is the workflow, or `{ prompt, ... }`) to `POST /prompt`, polls `/queue` and `/history/<id>`,
 * downloads output files from `/view` into the blob store, cancels with `/interrupt` and `/queue`. The job id is `<base url>|<prompt id>`.
 */
export function comfyui(o: RestAdapterOptions = {}): RemoteAdapter {
  const call = http(o);
  return {
    async submit({ endpoint, request, idempotencyKey, signal }) {
      const base = endpoint.replace(/\/+$/, '');
      const req = request as { [k: string]: Json };
      const id = promptId(idempotencyKey);
      const body = req && typeof req === 'object' && 'prompt' in req ? { client_id: idempotencyKey, prompt_id: id, ...req } : { client_id: idempotencyKey, prompt_id: id, prompt: request };
      const res = await call(`${base}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
      const reply = (await res.json().catch(() => ({}))) as { prompt_id?: string };
      return { jobId: `${base}${SEP}${reply.prompt_id ?? id}` };
    },
    async status(jobId, signal) {
      const { base, id } = split(jobId);
      const hist = (await (await call(`${base}/history/${encodeURIComponent(id)}`, { method: 'GET', signal })).json()) as { [id: string]: { status?: { status_str?: string; completed?: boolean; messages?: unknown[] } } };
      const entry = hist[id];
      if (entry) {
        const st = entry.status;
        if (st?.status_str === 'error') return { state: 'failed', error: 'ComfyUI reported an execution error.' };
        if (st?.completed !== false) return { state: 'succeeded' };
      }
      const q = (await (await call(`${base}/queue`, { method: 'GET', signal })).json()) as { queue_running?: unknown[][]; queue_pending?: unknown[][] };
      const inQueue = (list?: unknown[][]) => (list ?? []).some((row) => row[1] === id);
      if (inQueue(q.queue_running)) return { state: 'running' };
      if (inQueue(q.queue_pending)) return { state: 'queued' };
      return entry ? { state: 'running' } : { state: 'queued' };
    },
    async result(jobId, { blob, signal }) {
      const { base, id } = split(jobId);
      const hist = (await (await call(`${base}/history/${encodeURIComponent(id)}`, { method: 'GET', signal })).json()) as { [id: string]: { outputs?: { [node: string]: { [kind: string]: unknown } } } };
      const out: { [port: string]: Json[] } = {};
      for (const node of Object.values(hist[id]?.outputs ?? {})) {
        for (const [kind, items] of Object.entries(node)) {
          if (!Array.isArray(items)) continue;
          for (const item of items) {
            const f = item as { filename?: string; subfolder?: string; type?: string };
            if (!f || typeof f.filename !== 'string') { (out[kind] ??= []).push(item as Json); continue; }
            const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder ?? '', type: f.type ?? 'output' });
            const res = await call(`${base}/view?${q}`, { method: 'GET', signal });
            const mime = res.headers.get('content-type')?.split(';')[0] ?? MIME[f.filename.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream';
            (out[kind] ??= []).push((await blob.put(new Uint8Array(await res.arrayBuffer()), mime)) as unknown as Json);
          }
        }
      }
      return out;
    },
    async cancel(jobId) {
      const { base, id } = split(jobId);
      const s = AbortSignal.timeout(10_000);
      const q = (await (await call(`${base}/queue`, { method: 'GET', signal: s })).json().catch(() => ({}))) as { queue_running?: unknown[][] };
      // Interrupt only when this job is the one running; never stop someone else's work on a shared server.
      if ((q.queue_running ?? []).some((row) => row[1] === id)) await call(`${base}/interrupt`, { method: 'POST', signal: s }, (c) => c < 500).catch(() => undefined);
      else await call(`${base}/queue`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ delete: [id] }), signal: s }, (c) => c < 500).catch(() => undefined);
    },
  };
}
