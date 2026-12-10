// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from '../events/index.js';
import { nodeAt, type Plan } from '../plan/index.js';
import { byteLength, preview } from './preview.js';
import type { LogLine, TraceRecord, TraceStatus } from './types.js';

interface LoggedEvent { type: string; at?: number; activation?: string; [k: string]: unknown }

export interface TraceOptions {
  /** Literal secret values to scrub from previews. */
  secrets?: readonly string[];
  /** Inputs each activation was invoked with; the log does not carry them. */
  inputs?: { [activation: string]: { [port: string]: Json | Json[] | undefined } };
  /** Logs per activation, when the host captured them. */
  logs?: { [activation: string]: LogLine[] };
  /** Activations whose results came from the log on resume. */
  replayed?: ReadonlySet<string>;
}

/** Splits `p@0.0/c@2.1.3` into the leaf's wave, iteration vector and parent. */
export function parseActivation(id: string): { node: string; wave: number; iteration: number[]; parent?: string } {
  const cut = id.lastIndexOf('/');
  const leaf = cut < 0 ? id : id.slice(cut + 1);
  const [node = '', rest = '0.0'] = leaf.split('@');
  const [wave = '0', ...iter] = rest.split('.');
  return { node, wave: Number(wave), iteration: iter.map(Number), ...(cut < 0 ? {} : { parent: id.slice(0, cut) }) };
}

const ownLeaf = (id: string): boolean => !id.split('/').pop()!.startsWith('__');

/** One record per activation, derived from the driver's event log. Pure: same log, same trace. */
export function buildTrace(plan: Plan, events: readonly LoggedEvent[], opts: TraceOptions = {}): TraceRecord[] {
  const secrets = opts.secrets ?? [];
  const records = new Map<string, TraceRecord & { _end?: number }>();
  const outputs = new Map<string, Json>();

  const get = (id: string, at: number): TraceRecord => {
    let r = records.get(id);
    if (!r) {
      const p = parseActivation(id);
      const path = id.split('/').map((s) => s.split('@')[0]!).join('/');
      const found = nodeAt(plan, path);
      const node = found?.node;
      const inputs = opts.inputs?.[id];
      r = {
        activation: id, nodeId: p.node, type: node?.type ?? '', version: node?.version ?? 0, hash: node?.typeHash ?? '',
        wave: p.wave, iteration: p.iteration, ...(p.parent ? { parent: p.parent } : {}),
        status: 'succeeded', inputs: preview(inputs as Json | undefined, secrets), outputs: { bytes: 0 },
        logs: opts.logs?.[id] ?? [], startedAt: at, durationMs: 0,
        executor: found?.plan.host.executors[node?.id ?? ''] ?? '',
      };
      records.set(id, r);
    }
    return r;
  };
  const end = (r: TraceRecord, at: number): void => { r.durationMs = Math.max(0, at - r.startedAt); };
  const attempts = new Map<string, number>();

  for (const e of events) {
    const id = e.activation;
    if (!id || !ownLeaf(id)) continue;
    const at = e.at ?? 0;
    const r = get(id, at);
    switch (e.type) {
      case 'NodeStarted': {
        attempts.set(id, (attempts.get(id) ?? 0) + 1);
        r.attempts = attempts.get(id)!;
        break;
      }
      case 'NodeCompleted':
      case 'NodeResumed':
      case 'NodeEmitted': {
        const out = e.outputs as { [p: string]: Json } | undefined;
        outputs.set(id, out as Json);
        const labels = e.effects as string[] | undefined;
        if (labels?.length) r.taint = { sources: labels, path: [r.nodeId] };
        r.outputs = preview(out, secrets);
        if (e.type !== 'NodeEmitted') { r.status = 'succeeded'; end(r, at); }
        break;
      }
      case 'NodeFailed': {
        const err = e.error as { code: string; message: string };
        r.status = 'failed'; r.error = { code: err.code, message: err.message }; end(r, at);
        break;
      }
      case 'NodeRetried': r.status = 'failed'; break;
      case 'NodeSkipped': r.status = 'skipped'; break;
      case 'NodeSuspended': r.status = 'suspended'; end(r, at); break;
      case 'NodeCanceled': r.status = 'canceled'; end(r, at); break;
      case 'CacheHit': r.cached = true; break;
      case 'TaintCleared': r.taint = { sources: r.taint?.sources ?? [], path: r.taint?.path ?? [], cleared: { by: String(e.by ?? 'unknown'), at: String(at) } }; break;
      case 'NodePreview': r.previewCount = (r.previewCount ?? 0) + 1; r.lastPreview = { $blob: String(e.blob), mime: String(e.mime), size: Number(e.size) }; break;
      case 'LogWritten': r.logs.push({ at, level: String(e.level), message: String(e.message) }); break;
      default: break;
    }
  }

  const list = [...records.values()];
  for (const r of list) {
    if (opts.replayed?.has(r.activation) && r.status !== 'skipped') r.status = 'replayed';
    const inp = opts.inputs?.[r.activation];
    const fetches = events.filter((e) => e.type === 'EffectRecorded' && e.activation === r.activation && e.kind === 'fetch').length;
    r.usage = { bytesIn: inp ? byteLength(inp as Json) : 0, bytesOut: byteLength(outputs.get(r.activation)), fetches };
  }
  return list;
}

export type { TraceStatus };
