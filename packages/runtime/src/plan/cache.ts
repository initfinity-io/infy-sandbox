// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow } from '@initfinity/flow-schema';
import { hashJson } from './canonical.js';
import type { Resolved } from './resolve.js';

export interface CachePolicy {
  ttlSec?: number;
  /** Sorted credential names the node uses; part of the key, never their values. */
  credentials: string[];
}

/** Key = SHA-256 over canonical JSON of node, config, input hashes and credential names. */
export function cacheKey(node: { typeHash: string; config: unknown; cache?: CachePolicy }, inputs: { [port: string]: unknown }): string {
  const inputHashes = Object.fromEntries(Object.entries(inputs).filter(([, v]) => v !== undefined).map(([k, v]) => [k, hashJson(v)]));
  return hashJson({ nodeHash: node.typeHash, configHash: hashJson(node.config), inputHashes, credentials: node.cache?.credentials ?? [] });
}

/** The node's cache policy, or undefined when the flow did not opt in. Assumes `checkCache` passed. */
export function cachePolicy(node: Flow['nodes'][number], r: Resolved): CachePolicy | undefined {
  if (!node.cache) return undefined;
  const fields = r.type.manifest.config ?? {};
  const credentials = Object.entries(fields)
    .filter(([name, f]) => f.kind === 'credential' && typeof r.config[name] === 'string')
    .map(([name]) => r.config[name] as string)
    .sort();
  const ttlSec = typeof node.cache === 'object' ? node.cache.ttlSec : r.type.manifest.cacheable?.ttlSec;
  return { ...(ttlSec === undefined ? {} : { ttlSec }), credentials };
}

/** IF1310 for `cache` on a node whose manifest is not cacheable, or a fetch node with no ttlSec. */
export function checkCache(flow: Flow, resolved: Map<string, Resolved>): Diagnostic[] {
  const out: Diagnostic[] = [];
  flow.nodes.forEach((node, i) => {
    const r = resolved.get(node.id);
    if (!node.cache || !r) return;
    const path = `/nodes/${i}/cache`;
    const base = { code: 'IF1310', slug: 'invalid-cache', severity: 'error' as const, node: node.id, path };
    const c = r.type.manifest.cacheable;
    if (!c) out.push({ ...base, message: `Node ${node.id} (${node.type}) is not cacheable; remove cache.` });
    else if (c.effects === 'fetch' && cachePolicy(node, r)?.ttlSec === undefined) out.push({ ...base, message: `Node ${node.id} performs fetches, so cache needs a ttlSec.` });
  });
  return out;
}
