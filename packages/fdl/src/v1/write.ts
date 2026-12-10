// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Flow, FlowEdge, FlowNode, JsonValue } from '@initfinity/flow-schema';
import { escapeQuoted, looksNumeric } from '../scan.js';
import type { Diagnostic } from '../types.js';
import { FDL_FLOW_VERSION, derivedFlowId, edgeKey, type FlowDocMeta } from './parse.js';

export interface FlowWriteOptions {
  /** Edges sorted by (from, to, kind); the form `format` writes. Without it the flow's own order is kept. */
  canonical?: boolean;
  /** Preferred config field order per node type. Unlisted fields follow in authored order. */
  fieldOrder?: (type: string) => readonly string[] | undefined;
  meta?: FlowDocMeta;
}

export interface FlowWriteResult {
  text: string;
  diagnostics: Diagnostic[];
}

const BARE = /^[a-zA-Z0-9][a-zA-Z0-9_.\/:+-]*$/;
const ID_OK = /^[A-Za-z0-9_-]+$/;
const TYPE_OK = /^[A-Za-z0-9_.-]+$/;
const KEY_OK = /^[A-Za-z0-9_-]+$/;
const PORT_OK = /^[A-Za-z0-9_.-]+$/;

const str = (s: string): string => (BARE.test(s) && s !== 'true' && s !== 'false' && !looksNumeric(s) ? s : `"${escapeQuoted(s)}"`);
const tick = (v: unknown): string => `\`${JSON.stringify(v).replace(/`/g, '\\u0060')}\``;

/** One scalar or structured value. */
export function formatFlowValue(v: unknown): string {
  if (typeof v === 'string') return str(v);
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : tick(null);
  if (typeof v === 'boolean') return String(v);
  return tick(v);
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function nodeLine(node: FlowNode, o: FlowWriteOptions): string {
  const parts: string[] = [];
  const keys = Object.keys(node.config).filter((k) => node.config[k] !== undefined);
  const plain = keys.every((k) => KEY_OK.test(k) && k !== '__proto__');
  let ordered = keys;
  const pref = o.canonical ? o.fieldOrder?.(node.type) : undefined;
  if (pref?.length) {
    const first = pref.filter((k) => keys.includes(k));
    ordered = [...first, ...keys.filter((k) => !first.includes(k))];
  }
  if (plain) for (const k of ordered) parts.push(`${k}=${formatFlowValue(node.config[k])}`);
  else if (keys.length) parts.push(`$config=${tick(node.config)}`);
  if (node.needs) parts.push(`$needs=${tick(node.needs)}`);
  if (node.retry) parts.push(`$retry=${tick(node.retry)}`);
  if (node.cache !== undefined) parts.push(`$cache=${formatFlowValue(node.cache)}`);
  if (node.timeoutMs !== undefined) parts.push(`$timeout=${node.timeoutMs}`);
  if (node.sanitize !== undefined) parts.push(`$sanitize=${node.sanitize}`);
  if (node.executor !== undefined) parts.push(`$executor=${str(node.executor)}`);
  const ver = node.version === 1 ? '' : `@${node.version}`;
  return `${node.id}(${node.type}${ver})${parts.length ? ' ' + parts.join(' ') : ''}`;
}

const arrow = (e: FlowEdge): string => (e.kind && e.kind !== 'data' ? `-${e.kind}->` : '->');

/** Serializes a flow to FDL text and reports anything FDL cannot represent. */
export function writeFlowFdl(flow: Flow, o: FlowWriteOptions = {}): FlowWriteResult {
  const diagnostics: Diagnostic[] = [];
  const warn = (code: string, message: string) => diagnostics.push({ severity: 'warning', code, message, line: 1, column: 1 });
  const out: string[] = [`#fdl ${FDL_FLOW_VERSION}`, ...(o.meta?.headerComments ?? [])];

  let header = `flow "${escapeQuoted(flow.name)}"`;
  if (flow.id !== derivedFlowId(flow.name)) header += ` id=${str(flow.id)}`;
  if (flow.version) header += ` version=${str(flow.version)}`;
  if (flow.description) header += ` description="${escapeQuoted(flow.description)}"`;
  out.push(header);

  const decls: string[] = [];
  const map = (kw: string, m: { [k: string]: unknown } | undefined) => {
    for (const [k, v] of Object.entries(m ?? {})) {
      if (!KEY_OK.test(k)) warn('unrepresentable-name', `${kw} name "${k}" cannot be written in FDL; it was left out`);
      else decls.push(`${kw} ${k}=${tick(v)}`);
    }
  };
  map('input', flow.inputs);
  map('output', flow.outputs);
  map('mcp', flow.mcpServers);
  for (const t of flow.triggers ?? []) {
    const f = [`kind=${t.kind}`, `config=${tick(t.config)}`];
    if (t.input) f.push(`input=${tick(t.input)}`);
    if (t.idempotency) f.push(`idempotency=${tick(t.idempotency)}`);
    if (t.concurrency) f.push(`concurrency=${tick(t.concurrency)}`);
    if (!ID_OK.test(t.id)) warn('invalid-trigger-id', `Trigger id "${t.id}" has characters FDL cannot read back`);
    decls.push(`trigger ${t.id} ${f.join(' ')}`);
  }
  for (const [type, m] of Object.entries(flow.modules ?? {})) {
    if (!/^\S+$/.test(type) || type === '__proto__') warn('unrepresentable-name', `Module "${type}" cannot be written in FDL; it was left out`);
    else decls.push(`module ${type} manifest=${tick(m.manifest)} code=${str(m.code)}`);
  }
  if (flow.retry) decls.push(`retry ${tick(flow.retry)}`);
  if (flow.limits) decls.push(`limits ${tick(flow.limits)}`);
  if (decls.length) out.push(...decls);
  out.push('');

  for (const n of flow.nodes) {
    if (!ID_OK.test(n.id)) warn('invalid-node-id', `Node id "${n.id}" has characters FDL cannot read back`);
    if (!TYPE_OK.test(n.type)) warn('invalid-type', `Node type "${n.type}" has characters FDL cannot read back`);
    out.push(...(o.meta?.nodeComments.get(n.id) ?? []), nodeLine(n, o));
  }
  out.push('');

  const edges = o.canonical ? [...flow.edges].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.kind ?? 'data', b.kind ?? 'data')) : flow.edges;
  for (const e of edges) {
    const ok = [e.from, e.to].every((r) => ID_OK.test(r.slice(0, Math.max(0, r.indexOf('.')))) && PORT_OK.test(r.slice(r.indexOf('.') + 1)) && r.includes('.'));
    if (!ok) warn('invalid-edge', `Edge ${e.from} -> ${e.to} has characters FDL cannot read back`);
    out.push(...(o.meta?.edgeComments.get(edgeKey(e)) ?? []), `${e.from} ${arrow(e)} ${e.to}`);
  }

  if (flow.layout && Object.keys(flow.layout).length) out.push('', `layout ${tick(flow.layout as JsonValue)}`);
  if (o.meta?.trailingComments.length) out.push('', ...o.meta.trailingComments);
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n', diagnostics };
}

/** Serializes a flow to FDL text. */
export function serializeFlow(flow: Flow, o: FlowWriteOptions = {}): string {
  return writeFlowFdl(flow, o).text;
}
