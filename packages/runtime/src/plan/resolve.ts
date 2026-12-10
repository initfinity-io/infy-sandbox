// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow, FlowNode, JsonValue } from '@initfinity/flow-schema';
import type { FieldType, Json, PortType } from '@initfinity/node-api';
import type { HostInfo, Registry, ResolvedType } from './types.js';

export interface Resolved {
  type: ResolvedType;
  version: number;
  /** Executor that will run the node: the flow's override when set, else the pack's. */
  executor: string;
  inputs: Record<string, PortType>;
  outputs: Record<string, PortType>;
  config: { [key: string]: JsonValue };
}

/** Resolves every node type, applies migrations and checks config against the declared fields (IF1001, IF1003, IF1202). */
export function resolveNodes(flow: Flow, registry: Registry, host: HostInfo): { resolved: Map<string, Resolved>; diagnostics: Diagnostic[] } {
  const resolved = new Map<string, Resolved>();
  const diagnostics: Diagnostic[] = [];
  flow.nodes.forEach((node, i) => {
    const type = registry.resolve(node.type);
    const base = `/nodes/${i}`;
    if (!type) {
      diagnostics.push({
        code: 'IF1001', slug: 'unknown-type', severity: 'error', node: node.id, path: `${base}/type`,
        // The app.* namespace is reserved: such a type is not a typo, so suggest nothing.
        message: `Node ${node.id} uses type "${node.type}", which no installed pack provides.${node.type.startsWith('app.') ? ' It is available in the Initfinity app.' : didYouMean(node.type, registry.keys?.() ?? [])}`,
        found: node.type,
      });
      return;
    }
    const latest = type.manifest.version;
    if (node.version > latest) {
      diagnostics.push({
        code: 'IF1001', slug: 'unknown-type', severity: 'error', node: node.id, path: `${base}/version`,
        message: `Node ${node.id} asks for ${node.type} version ${node.version}, but the newest installed is ${latest}.`,
        expected: latest, found: node.version,
      });
      return;
    }
    let config: Record<string, Json> = node.config as Record<string, Json>;
    for (let v = node.version; v < latest; v++) {
      const step = type.manifest.migrate?.[v];
      if (!step) {
        diagnostics.push({
          code: 'IF1001', slug: 'unknown-type', severity: 'error', node: node.id, path: `${base}/version`,
          message: `${node.type} has no migration from version ${v}.`, expected: latest, found: node.version,
        });
        return;
      }
      config = step(config);
    }
    diagnostics.push(...checkConfig(node, base, type, config));
    for (const p of type.check?.(config as { [key: string]: JsonValue }) ?? []) {
      diagnostics.push({ code: 'IF1003', slug: 'config-schema', severity: 'error', node: node.id, path: `${base}/config/${p.path}`, message: p.message });
    }
    const executor = node.executor ?? type.executor;
    if (!host.executors.includes(executor)) {
      diagnostics.push({
        code: 'IF1202', slug: 'executor-unavailable', severity: 'error', node: node.id, path: base,
        message: `Node ${node.id} needs the "${executor}" executor, which this host does not provide.`,
        expected: host.executors, found: executor,
      });
    }
    const dyn = type.ports?.(config as { [key: string]: JsonValue });
    resolved.set(node.id, { type, version: latest, executor, inputs: dyn?.inputs ?? type.manifest.inputs, outputs: dyn?.outputs ?? type.manifest.outputs, config: config as { [key: string]: JsonValue } });
  });
  return { resolved, diagnostics };
}

function checkConfig(node: FlowNode, base: string, type: ResolvedType, config: Record<string, Json>): Diagnostic[] {
  const fields = type.manifest.config ?? {};
  const out: Diagnostic[] = [];
  const bad = (key: string, message: string, expected?: unknown, found?: unknown): void => {
    out.push({ code: 'IF1003', slug: 'config-schema', severity: 'error', node: node.id, path: `${base}/config/${key}`, message, expected, found });
  };
  for (const [key, field] of Object.entries(fields)) {
    const value = config[key];
    if (value === undefined) {
      if (!isOptional(field)) bad(key, `Node ${node.id} is missing required config "${key}".`, field.kind);
      continue;
    }
    const problem = mismatch(field, value);
    if (problem) bad(key, `Config "${key}" of node ${node.id} should be ${problem.expected}.`, problem.expected, typeName(value));
  }
  for (const key of Object.keys(config)) {
    if (!(key in fields)) bad(key, `Node ${node.id} has no config field "${key}". Known fields: ${Object.keys(fields).join(', ') || 'none'}.`, Object.keys(fields), key);
  }
  return out;
}

const isOptional = (f: FieldType): boolean => f.optional === true || ('default' in f && f.default !== undefined);

function mismatch(field: FieldType, v: Json): { expected: string } | undefined {
  switch (field.kind) {
    case 'string': return typeof v === 'string' ? undefined : { expected: 'a string' };
    case 'number': return typeof v === 'number' ? undefined : { expected: 'a number' };
    case 'boolean': return typeof v === 'boolean' ? undefined : { expected: 'a boolean' };
    case 'json': return undefined;
    case 'select': return typeof v === 'string' && field.options.includes(v) ? undefined : { expected: `one of ${field.options.join(', ')}` };
    case 'credential': return typeof v === 'string' ? undefined : { expected: 'a credential name' };
  }
}

const typeName = (v: Json): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** What a resolved node needs: the type's own answer for this config, else the manifest's list. */
export function needsOf(r: Resolved): { needs: string[]; hosts: string[] } {
  const d = r.type.needsFor?.(r.config);
  return { needs: [...(d ? d.needs : r.type.manifest.needs ?? [])], hosts: d?.hosts ?? [] };
}

/** Edit distance, for the nearest-name hint on an unknown type. */
function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length]!;
}

function didYouMean(word: string, candidates: readonly string[]): string {
  let best: string | undefined;
  let bestScore = Math.max(2, Math.floor(word.length / 3));
  for (const c of candidates) {
    const d = distance(word.toLowerCase(), c.toLowerCase());
    if (d <= bestScore) { best = c; bestScore = d; }
  }
  return best ? ` Did you mean "${best}"?` : '';
}
