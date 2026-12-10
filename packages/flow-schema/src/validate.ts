// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic } from './diagnostic.js';
import { FLOW_FORMAT, MODULE_LIMITS, MODULE_TYPE, parsePortRef, type Flow } from './types.js';

const NODE_ID = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const TRIGGER_KINDS = new Set(['manual', 'cron', 'webhook', 'event']);
const EDGE_KINDS = new Set(['data', 'loop', 'error']);

const err = (code: string, slug: string, message: string, extra: Partial<Diagnostic> = {}): Diagnostic => ({ code, slug, severity: 'error', message, ...extra });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Structural validation only: the checks that need no node registry.
 * Registry-dependent checks (types, ports, config) belong to the runtime compile step.
 * Reports every problem found, never just the first.
 */
export function validateFlow(input: unknown): { flow?: Flow; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  if (!isObject(input)) return { diagnostics: [err('IF1303', 'unknown-format', 'A flow must be a JSON object')] };
  if (input.format !== FLOW_FORMAT) {
    diagnostics.push(err('IF1303', 'unknown-format', `Unknown flow format ${JSON.stringify(input.format)}; expected ${FLOW_FORMAT}`, { path: '/format' }));
    return { diagnostics };
  }
  for (const key of ['id', 'name'] as const) {
    if (typeof input[key] !== 'string' || input[key] === '') diagnostics.push(err('IF1003', 'config-schema', `Flow ${key} must be a non-empty string`, { path: `/${key}` }));
  }
  if (!Array.isArray(input.nodes)) diagnostics.push(err('IF1003', 'config-schema', 'nodes must be an array', { path: '/nodes' }));
  if (!Array.isArray(input.edges)) diagnostics.push(err('IF1003', 'config-schema', 'edges must be an array', { path: '/edges' }));
  const nodes = Array.isArray(input.nodes) ? input.nodes : [];
  const edges = Array.isArray(input.edges) ? input.edges : [];

  const ids = new Set<string>();
  nodes.forEach((n, i) => {
    const path = `/nodes/${i}`;
    if (!isObject(n) || typeof n.id !== 'string' || !NODE_ID.test(n.id)) {
      diagnostics.push(err('IF1003', 'config-schema', 'Node id must match [A-Za-z_][A-Za-z0-9_-]*', { path }));
      return;
    }
    if (ids.has(n.id)) diagnostics.push(err('IF1301', 'duplicate-node-id', `Duplicate node id "${n.id}"`, { node: n.id, path }));
    ids.add(n.id);
    if (typeof n.type !== 'string' || typeof n.version !== 'number' || !Number.isInteger(n.version) || n.version < 1) {
      diagnostics.push(err('IF1003', 'config-schema', `Node "${n.id}" needs a string type and an integer version of at least 1`, { node: n.id, path }));
    }
    if (!isObject(n.config)) diagnostics.push(err('IF1003', 'config-schema', `Node "${n.id}" config must be an object`, { node: n.id, path: `${path}/config` }));
  });

  edges.forEach((e, i) => {
    const path = `/edges/${i}`;
    if (!isObject(e) || typeof e.from !== 'string' || typeof e.to !== 'string') {
      diagnostics.push(err('IF1003', 'config-schema', 'Edge needs string from and to', { path }));
      return;
    }
    if (e.kind !== undefined && !EDGE_KINDS.has(e.kind as string)) diagnostics.push(err('IF1003', 'config-schema', `Unknown edge kind ${JSON.stringify(e.kind)}`, { path: `${path}/kind` }));
    for (const end of ['from', 'to'] as const) {
      const ref = parsePortRef(e[end] as string);
      if (!ref) diagnostics.push(err('IF1003', 'config-schema', `Edge ${end} must be "node.port"`, { path: `${path}/${end}` }));
      else if (!ref.node.startsWith('$') && !ids.has(ref.node)) diagnostics.push(err('IF1302', 'edge-missing-node', `Edge ${end} refers to missing node "${ref.node}"`, { path: `${path}/${end}`, node: ref.node }));
    }
    if (e.kind === 'error' && parsePortRef(e.from as string)?.port !== 'error') {
      diagnostics.push(err('IF1002', 'unknown-port', 'An error edge must start at the "error" port', { path: `${path}/from` }));
    }
  });

  const triggerIds = new Set<string>();
  if (Array.isArray(input.triggers)) {
    input.triggers.forEach((t, i) => {
      const path = `/triggers/${i}`;
      if (!isObject(t) || typeof t.id !== 'string') { diagnostics.push(err('IF1306', 'invalid-trigger-config', 'Trigger needs an id', { path })); return; }
      if (!TRIGGER_KINDS.has(t.kind as string)) diagnostics.push(err('IF1304', 'unknown-trigger-kind', `Unknown trigger kind ${JSON.stringify(t.kind)}`, { path: `${path}/kind` }));
      if (triggerIds.has(t.id)) diagnostics.push(err('IF1305', 'duplicate-trigger-id', `Duplicate trigger id "${t.id}"`, { path }));
      triggerIds.add(t.id);
      const problem = triggerConfigProblem(t.kind, t.config);
      if (problem) diagnostics.push(err('IF1306', 'invalid-trigger-config', problem, { path: `${path}/config` }));
    });
  }

  if (input.modules !== undefined) diagnostics.push(...moduleProblems(input.modules));

  return diagnostics.some((d) => d.severity === 'error') ? { diagnostics } : { flow: input as unknown as Flow, diagnostics };
}

const byteLength = (s: string): number => new TextEncoder().encode(s).length;

/** Embedded node modules: a `custom.<name>` id, a manifest object and module text, within the size limits. */
function moduleProblems(modules: unknown): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (!isObject(modules)) return [err('IF1003', 'config-schema', 'modules must be an object', { path: '/modules' })];
  const entries = Object.entries(modules);
  if (entries.length > MODULE_LIMITS.count) out.push(err('IF1003', 'config-schema', `A flow can carry up to ${MODULE_LIMITS.count} modules`, { path: '/modules' }));
  let total = 0;
  for (const [type, m] of entries) {
    const path = `/modules/${type}`;
    if (!MODULE_TYPE.test(type)) out.push(err('IF1003', 'config-schema', `Module type "${type}" must look like custom.<name> (lowercase letters, digits and hyphens)`, { path }));
    if (!isObject(m) || !isObject(m.manifest) || typeof m.code !== 'string') { out.push(err('IF1003', 'config-schema', `Module "${type}" needs a manifest object and its code as text`, { path })); continue; }
    const size = byteLength(m.code);
    total += size;
    if (size > MODULE_LIMITS.codeBytes) out.push(err('IF1003', 'config-schema', `Module "${type}" is over ${MODULE_LIMITS.codeBytes} bytes`, { path: `${path}/code` }));
  }
  if (total > MODULE_LIMITS.totalBytes) out.push(err('IF1003', 'config-schema', `Modules together are over ${MODULE_LIMITS.totalBytes} bytes`, { path: '/modules' }));
  return out;
}

/** Cron needs five fields and an IANA zone, webhook a method and path, event a host source. */
function triggerConfigProblem(kind: unknown, config: unknown): string | undefined {
  if (kind !== 'cron' && kind !== 'webhook' && kind !== 'event') return undefined;
  const c = isObject(config) ? config : {};
  if (kind === 'cron') {
    if (typeof c.expression !== 'string' || c.expression.trim().split(/\s+/).length !== 5) return 'A cron trigger needs a 5-field expression';
    if (typeof c.timezone !== 'string' || c.timezone === '') return 'A cron trigger needs an explicit IANA time zone';
  } else if (kind === 'webhook') {
    if (typeof c.method !== 'string' || typeof c.path !== 'string') return 'A webhook trigger needs a method and a path';
  } else if (typeof c.source !== 'string' || !c.source.startsWith('host:')) return 'An event trigger needs a source such as "host:<name>"';
  return undefined;
}
