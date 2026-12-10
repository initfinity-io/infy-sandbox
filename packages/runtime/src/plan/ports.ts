// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow } from '@initfinity/flow-schema';
import { parsePortRef } from '@initfinity/flow-schema';
import type { PortType } from '@initfinity/node-api';
import type { Resolved } from './resolve.js';

type Types = Map<string, Resolved>;

function nearest(name: string, options: string[]): string | undefined {
  let best: string | undefined;
  let bestD = Infinity;
  for (const o of options) {
    const d = distance(name, o);
    if (d < bestD) { bestD = d; best = o; }
  }
  return best !== undefined && bestD <= Math.max(2, Math.floor(name.length / 2)) ? best : undefined;
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length]!;
}

// Kinds that must match exactly across an edge. any, json, array, blob and trigger are left alone.
const CONCRETE = new Set(['string', 'number', 'boolean', 'object']);

// True when a value of mime "from" is accepted by the pattern "to": exact, a type wildcard such as image/star, or star/star.
export function mimeAccepts(to: string, from: string): boolean {
  if (to === '*/*' || to === from) return true;
  const [tt, ts] = to.split('/');
  const [ft] = from.split('/');
  if (ts === '*') return tt === ft;
  return false;
}

/** IF1002, IF1004, IF1005 and IF1006 over the resolved edges. Edges touching unresolved nodes are skipped. */
export function checkPorts(flow: Flow, types: Types): Diagnostic[] {
  const out: Diagnostic[] = [];
  const scalarIn = new Map<string, number[]>();
  flow.edges.forEach((edge, i) => {
    const from = parsePortRef(edge.from);
    const to = parsePortRef(edge.to);
    if (!from || !to) return;
    const src = types.get(from.node);
    const dst = types.get(to.node);
    let srcPort: PortType | undefined;
    let dstPort: PortType | undefined;
    if (src) {
      const names = Object.keys(src.outputs);
      srcPort = src.outputs[from.port];
      const errorPort = edge.kind === 'error' && from.port === 'error';
      if (!srcPort && !errorPort) out.push(unknownPort(`/edges/${i}/from`, from.node, from.port, names, 'outputs'));
    }
    if (dst) {
      const names = Object.keys(dst.inputs);
      dstPort = dst.inputs[to.port];
      if (!dstPort) out.push(unknownPort(`/edges/${i}/to`, to.node, to.port, names, 'inputs'));
      else if (dstPort.kind !== 'array' && edge.kind !== 'loop') {
        const key = `${to.node}.${to.port}`;
        scalarIn.set(key, [...(scalarIn.get(key) ?? []), i]);
      }
    }
    if (srcPort && dstPort && srcPort.kind !== dstPort.kind && CONCRETE.has(srcPort.kind) && CONCRETE.has(dstPort.kind)) {
      out.push({
        code: 'IF1006', slug: 'kind-mismatch', severity: 'error', path: `/edges/${i}/to`,
        message: `Edge ${edge.from} to ${edge.to} sends a ${srcPort.kind} into a port that takes a ${dstPort.kind}.`,
        expected: dstPort.kind, found: srcPort.kind,
      });
    }
    if (srcPort?.kind === 'blob' && dstPort?.kind === 'blob' && srcPort.mime && dstPort.mime && !mimeAccepts(dstPort.mime, srcPort.mime)) {
      out.push({
        code: 'IF1005', slug: 'blob-mime', severity: 'error', path: `/edges/${i}/to`,
        message: `Edge ${edge.from} to ${edge.to} sends ${srcPort.mime} into a port that accepts ${dstPort.mime}.`,
        expected: dstPort.mime, found: srcPort.mime,
      });
    }
  });
  for (const [key, idx] of scalarIn) {
    if (idx.length < 2) continue;
    out.push({
      code: 'IF1004', slug: 'scalar-fan-in', severity: 'error', node: key.split('.')[0]!, path: `/edges/${idx[1]}/to`,
      message: `Port ${key} takes one value but ${idx.length} edges feed it. Use an array port or a join node.`,
      expected: 1, found: idx.length,
    });
  }
  return out;
}

function unknownPort(path: string, node: string, port: string, names: string[], side: string): Diagnostic {
  const close = nearest(port, names);
  const d: Diagnostic = {
    code: 'IF1002', slug: 'unknown-port', severity: 'error', node, path,
    message: `Node ${node} has no ${side.slice(0, -1)} port "${port}". Available ${side}: ${names.join(', ') || 'none'}.`,
    expected: names, found: port,
  };
  if (close) d.fixes = [{ title: `Rename port to ${close}`, safe: false, patch: [{ op: 'replace', path, value: `${node}.${close}` }] }];
  return d;
}
