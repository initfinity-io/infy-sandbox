// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { formatFlowFdl, parseFlowFdl } from '@initfinity/fdl';
import type { Registry } from '@initfinity/runtime';
import { checkV1 } from './check-v1.js';
import { EDGE, HEADER, lines, scan } from './fdl-scan.js';
import { planFlowV1 } from './plan-v1.js';

/** Language-server features for `#fdl 1` files (the initfinity.flow/1 text form). Plain functions over the document text. */
export interface Position { line: number; character: number }
export interface Range { start: Position; end: Position }

/** True when the document announces FDL 1. */
export const isFdl1 = (text: string): boolean => /^(?:﻿)?(?:[ \t]*\r?\n)*[ \t]*#fdl[ \t]+1\b/.test(text);

const word = (line: string, at: number): { word: string; start: number; end: number } | undefined => {
  const ok = (c: string | undefined) => !!c && /[A-Za-z0-9_$-]/.test(c);
  let s = at;
  let e = at;
  while (s > 0 && ok(line[s - 1])) s--;
  while (e < line.length && ok(line[e])) e++;
  return e > s ? { word: line.slice(s, e), start: s, end: e } : undefined;
};

const md = (parts: string[]) => ({ kind: 'markdown', value: parts.filter(Boolean).join('\n\n') });

type Port = { kind: string; optional?: boolean; description?: string };
type Def = { inputs: Record<string, Port>; outputs: Record<string, Port>; config: Record<string, { kind: string; options?: readonly string[]; default?: unknown; optional?: boolean }>; needs: readonly string[] };

export interface V1Language {
  diagnose(text: string): Promise<Array<Record<string, unknown>>>;
  completion(text: string, pos: Position): Promise<Record<string, unknown> | null>;
  hover(text: string, pos: Position): Promise<Record<string, unknown> | null>;
  symbols(text: string): Array<Record<string, unknown>>;
  definition(text: string, pos: Position, uri: string): Record<string, unknown> | null;
  references(text: string, pos: Position, includeDeclaration: boolean): Range[];
  idAt(text: string, pos: Position): { id: string; range: Range } | undefined;
  formatting(text: string): Array<Record<string, unknown>>;
  codeLenses(text: string, uri: string): Promise<Array<Record<string, unknown>>>;
  /** The nodes and edges of the flow in the shape the VS Code graph view draws; null when the text does not parse. */
  graph(text: string): V1Graph | null;
  /** Quick fixes for the findings in the request, and a format action when the text is not canonical. */
  codeActions(text: string, uri: string, diagnostics: Array<{ range: Range; code?: string; data?: unknown }>): Array<Record<string, unknown>>;
}

export interface V1Graph {
  name: string;
  nodes: Array<{ id: string; type: string; category: 'source' | 'processor' | 'sink'; layer: number; row: number; line: number; cyclic: boolean }>;
  edges: Array<{ from: string; fromPort: string; to: string; toPort: string }>;
}

/** Edit distance, for naming the node type a mistyped one most likely meant. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

export async function createV1Language(): Promise<V1Language> {
  const std = await import('@initfinity/nodes-std');
  const registry: Registry = std.stdRegistry();
  const types = std.stdNodes.map((d) => `std.${d.type}`);
  const defOf = (type: string, config?: Record<string, never>): Def | undefined => {
    const r = registry.resolve(type) as { manifest: Partial<Def>; ports?: (c: Record<string, never>) => { inputs?: Record<string, Port>; outputs?: Record<string, Port> } } | undefined;
    if (!r) return undefined;
    const dyn = r.ports && config ? r.ports(config) : undefined;
    return { inputs: dyn?.inputs ?? r.manifest.inputs ?? {}, outputs: dyn?.outputs ?? r.manifest.outputs ?? {}, config: r.manifest.config ?? {}, needs: r.manifest.needs ?? [] };
  };
  /** The node's config as parsed, so a `std.code` node's declared ports show up. */
  const configs = (text: string): Map<string, Record<string, never>> => {
    const p = parseFlowFdl(text);
    return new Map((p.flow?.nodes ?? []).map((n) => [n.id, n.config as Record<string, never>]));
  };
  const ports = (d: Def, dir: 'inputs' | 'outputs') => Object.entries(d[dir]).map(([id, p]) => ({ id, ...p }));
  const portText = (p: Port & { id: string }) => `\`${p.id}\` (${p.kind}${p.optional ? ', optional' : ''})`;
  const typeDoc = (type: string, d: Def) =>
    md([`**\`${type}\`**`, ports(d, 'inputs').length ? `Inputs: ${ports(d, 'inputs').map(portText).join(', ')}` : 'No inputs.', ports(d, 'outputs').length ? `Outputs: ${ports(d, 'outputs').map(portText).join(', ')}` : 'No outputs.',
      Object.keys(d.config).length ? `Config: ${Object.entries(d.config).map(([k, f]) => `\`${k}\` (${f.kind}${f.optional ? ', optional' : ''})`).join(', ')}` : '', d.needs.length ? `Needs: ${d.needs.join(', ')}` : '']);

  const graph = (text: string): V1Graph | null => {
    const p = parseFlowFdl(text);
    if (!p.flow) return null;
    const at = new Map(scan(text).nodes.map((n) => [n.id, n.line]));
    const edges = p.flow.edges.map((e) => { const [from, fromPort = ''] = String(e.from).split('.'); const [to, toPort = ''] = String(e.to).split('.'); return { from: from!, fromPort, to: to!, toPort, loop: e.kind === 'loop' }; });
    // Longest path from a node with nothing in front of it; whatever never settles is on a cycle and goes in the last column.
    const ids = p.flow.nodes.map((n) => n.id);
    const forward = edges.filter((e) => !e.loop && e.from !== e.to);
    const layer = new Map<string, number>();
    const pending = new Map(ids.map((id) => [id, forward.filter((e) => e.to === id).length]));
    const queue = ids.filter((id) => pending.get(id) === 0);
    queue.forEach((id) => layer.set(id, 0));
    while (queue.length) {
      const id = queue.shift()!;
      for (const e of forward.filter((x) => x.from === id)) {
        layer.set(e.to, Math.max(layer.get(e.to) ?? 0, (layer.get(id) ?? 0) + 1));
        pending.set(e.to, pending.get(e.to)! - 1);
        if (pending.get(e.to) === 0) queue.push(e.to);
      }
    }
    const cyclic = new Set(ids.filter((id) => !queue.includes(id) && (pending.get(id) ?? 0) > 0));
    const last = Math.max(0, ...[...layer.entries()].filter(([id]) => !cyclic.has(id)).map(([, l]) => l)) + (cyclic.size ? 1 : 0);
    const rows = new Map<number, number>();
    const fedBy = new Set(edges.map((e) => e.to));
    const sinks = new Set(ids.filter((id) => !edges.some((e) => e.from === id)));
    return {
      name: p.flow.name,
      nodes: p.flow.nodes.map((n) => {
        const l = cyclic.has(n.id) ? last : layer.get(n.id) ?? 0;
        const row = rows.get(l) ?? 0;
        rows.set(l, row + 1);
        return { id: n.id, type: n.type, category: !fedBy.has(n.id) ? 'source' : sinks.has(n.id) ? 'sink' : 'processor', layer: l, row, line: at.get(n.id) ?? 0, cyclic: cyclic.has(n.id) };
      }),
      edges: edges.map(({ loop: _loop, ...e }) => e),
    };
  };

  const codeActions = (text: string, uri: string, found: Array<{ range: Range; code?: string; data?: unknown }>) => {
    const all = lines(text);
    const { nodes, edges } = scan(text);
    const out: Array<Record<string, unknown>> = [];
    const edit = (title: string, range: Range, newText: string, diagnostic: unknown, preferred = false) =>
      out.push({ title, kind: 'quickfix', diagnostics: [diagnostic], ...(preferred ? { isPreferred: true } : {}), edit: { changes: { [uri]: [{ range, newText }] } } });
    for (const d of found) {
      const data = (d.data ?? {}) as { found?: unknown; fixes?: Array<{ title: string; patch?: Array<{ op: string; path: string; value?: unknown }> }> };
      // A mistyped node type: offer the closest listed ones.
      if (d.code === 'IF1001' && typeof data.found === 'string' && !data.found.startsWith('app.')) {
        const node = nodes.find((n) => n.line === d.range.start.line);
        if (node && node.type === data.found) {
          const start = node.idStart + node.id.length + 1;
          const range = { start: { line: node.line, character: start }, end: { line: node.line, character: start + node.type.length } };
          const near = types.map((t) => ({ t, d: distance(data.found as string, t) })).filter((x) => x.d <= Math.max(2, Math.floor(node.type.length / 3))).sort((a, b) => a.d - b.d).slice(0, 3);
          near.forEach((x, i) => edit(`Change the type to ${x.t}`, range, x.t, d, i === 0));
        }
      }
      // A fix the compiler attached: a port rename or turning a loop edge into an ordinary one.
      for (const fix of data.fixes ?? []) {
        const op = fix.patch?.[0];
        const m = op && /^\/edges\/(\d+)\/(from|to|kind)$/.exec(op.path);
        const e = m ? edges[Number(m[1])] : undefined;
        if (!op || !m || !e) continue;
        if (m[2] === 'kind' && op.op === 'remove') {
          const line = all[e.line]!;
          const arrow = /-loop->/.exec(line);
          if (arrow) edit(fix.title, { start: { line: e.line, character: arrow.index }, end: { line: e.line, character: arrow.index + arrow[0].length } }, '->', d);
        } else if ((m[2] === 'from' || m[2] === 'to') && op.op === 'replace' && typeof op.value === 'string') {
          const side = m[2] === 'from' ? e.from : e.to;
          const old = `${side.node}.${side.port}`;
          edit(fix.title, { start: { line: e.line, character: side.start }, end: { line: e.line, character: side.start + old.length } }, op.value, d);
        }
      }
    }
    const fmt = formatFlowFdl(text);
    if (fmt.ok && fmt.changed) out.push({ title: 'Format the flow', kind: 'source.fixAll', edit: { changes: { [uri]: [{ range: { start: { line: 0, character: 0 }, end: { line: all.length, character: 0 } }, newText: fmt.text }] } } });
    return out;
  };

  async function diagnose(text: string) {
    const { diagnostics } = await checkV1(text, '.fdl', false);
    const { nodes, edges } = scan(text);
    const all = lines(text);
    return diagnostics.map((d) => {
      let range: Range | undefined;
      const edge = /^\/edges\/(\d+)/.exec(d.path ?? '');
      const node = /^\/nodes\/(\d+)/.exec(d.path ?? '');
      const n = d.nodeId ? nodes.find((x) => x.id === d.nodeId) : node ? nodes[Number(node[1])] : undefined;
      if (edge && edges[Number(edge[1])]) { const e = edges[Number(edge[1])]!; range = { start: { line: e.line, character: e.from.start }, end: { line: e.line, character: all[e.line]!.trimEnd().length } }; }
      else if (n) range = { start: { line: n.line, character: n.idStart }, end: { line: n.line, character: n.idStart + n.id.length } };
      else {
        const line = Math.max(0, d.line - 1);
        const start = Math.max(0, d.column - 1);
        range = { start: { line, character: start }, end: { line, character: d.endColumn ? d.endColumn - 1 : start + 1 } };
      }
      return { range, severity: d.severity === 'error' ? 1 : 2, code: d.code, source: 'initfinity', message: d.message, ...(d.found !== undefined || d.fixes ? { data: { found: d.found, fixes: d.fixes } } : {}) };
    });
  }

  async function completion(text: string, pos: Position) {
    const full = lines(text)[pos.line] ?? '';
    const before = full.slice(0, pos.character);
    const { nodes } = scan(text);
    const cfg = configs(text);
    const flowLine = !lines(text).some((l) => /^flow\s/.test(l));
    if (/^\s*$/.test(before)) {
      const items: Array<Record<string, unknown>> = types.map((t) => ({ label: t, kind: 15, detail: 'New node', insertTextFormat: 2, insertText: `\${1:${t.split('.').pop()!.replace(/[^A-Za-z0-9_]/g, '_')}}(${t})` }));
      items.push({ label: 'edge', kind: 15, detail: 'Connect two nodes', insertTextFormat: 2, insertText: '${1:a}.${2:out} -> ${3:b}.${4:in}' });
      if (flowLine) items.push({ label: 'flow', kind: 15, detail: 'Flow header', insertTextFormat: 2, insertText: 'flow "${1:Name}"' });
      return { isIncomplete: false, items };
    }
    const typeCtx = /^\s*[A-Za-z0-9_-]+\(([A-Za-z0-9_.-]*)$/.exec(before);
    if (typeCtx) {
      const from = pos.character - typeCtx[1]!.length;
      return { isIncomplete: false, items: types.map((t) => ({ label: t, kind: 7, textEdit: { range: { start: { line: pos.line, character: from }, end: pos }, newText: t } })) };
    }
    const header = HEADER.exec(full);
    if (header && before.length > header[0].length) {
      const def = defOf(header[3]!, cfg.get(header[2]!));
      if (!def) return null;
      const valueCtx = /\s([A-Za-z0-9_$-]+)=([^\s"`]*)$/.exec(before);
      if (valueCtx) {
        const f = def.config[valueCtx[1]!];
        const values = f?.kind === 'select' ? [...(f.options ?? [])] : f?.kind === 'boolean' ? ['true', 'false'] : [];
        const from = pos.character - valueCtx[2]!.length;
        return { isIncomplete: false, items: values.map((v) => ({ label: v, kind: 12, textEdit: { range: { start: { line: pos.line, character: from }, end: pos }, newText: /^[A-Za-z0-9_.-]+$/.test(v) ? v : JSON.stringify(v) } })) };
      }
      const keyCtx = /\s([A-Za-z0-9_$-]*)$/.exec(before);
      if (keyCtx) {
        const set = new Set([...full.matchAll(/\s([A-Za-z0-9_$-]+)=/g)].map((m) => m[1]));
        const from = pos.character - keyCtx[1]!.length;
        return { isIncomplete: false, items: Object.entries(def.config).filter(([k]) => !set.has(k)).map(([k, f]) => ({ label: k, kind: 5, detail: f.kind, textEdit: { range: { start: { line: pos.line, character: from }, end: pos }, newText: `${k}=` } })) };
      }
      return null;
    }
    const portCtx = /([A-Za-z0-9_$-]+)\.([A-Za-z0-9_.-]*)$/.exec(before);
    if (portCtx && !full.trimStart().startsWith('#')) {
      const node = nodes.find((n) => n.id === portCtx[1]);
      const def = node ? defOf(node.type, cfg.get(node.id)) : undefined;
      if (!def) return null;
      const right = before.slice(0, portCtx.index).includes('->');
      const from = pos.character - portCtx[2]!.length;
      return { isIncomplete: false, items: ports(def, right ? 'inputs' : 'outputs').map((p) => ({ label: p.id, kind: 10, detail: `${right ? 'input' : 'output'}, ${p.kind}`, textEdit: { range: { start: { line: pos.line, character: from }, end: pos }, newText: p.id } })) };
    }
    return null;
  }

  async function hover(text: string, pos: Position) {
    const line = lines(text)[pos.line] ?? '';
    const w = word(line, pos.character);
    if (!w) return null;
    const range = { start: { line: pos.line, character: w.start }, end: { line: pos.line, character: w.end } };
    const { nodes } = scan(text);
    const cfg = configs(text);
    const nodeDef = (id: string) => { const n = nodes.find((x) => x.id === id); return n ? { n, d: defOf(n.type, cfg.get(n.id)) } : undefined; };
    const header = HEADER.exec(line);
    if (header) {
      const typeStart = header[1]!.length + header[2]!.length + 1;
      const d = defOf(header[3]!, cfg.get(header[2]!));
      const inType = pos.character >= typeStart && pos.character <= typeStart + header[3]!.length;
      if (inType || w.start === header[1]!.length) return { contents: d ? typeDoc(header[3]!, d) : md([header[3]!.startsWith('app.') ? `\`${header[3]}\` is available in the Initfinity app.` : `Unknown node type \`${header[3]}\`.`]), range };
      if (line[w.end] === '=' && d?.config[w.word]) { const f = d.config[w.word]!; return { contents: md([`\`${w.word}\` - ${f.kind}${f.optional ? ', optional' : ''}`, f.default !== undefined ? `Default: \`${JSON.stringify(f.default)}\`` : '', f.options ? `Options: ${f.options.map((o) => `\`${o}\``).join(', ')}` : '']), range }; }
      return null;
    }
    if (line[w.start - 1] === '.') {
      const owner = word(line, w.start - 2);
      const found = owner && nodeDef(owner.word);
      const p = found?.d && ({ ...found.d.inputs, ...found.d.outputs } as Record<string, Port>)[w.word];
      return p ? { contents: md([`Port \`${w.word}\` - ${found!.d!.outputs[w.word] ? 'output' : 'input'}, ${p.kind}${p.optional ? ', optional' : ''}`, p.description ?? '']), range } : null;
    }
    if (line[w.end] === '.') { const found = nodeDef(w.word); return found?.d ? { contents: typeDoc(found.n.type, found.d), range } : null; }
    return null;
  }

  const symbols = (text: string) => {
    const all = lines(text);
    return scan(text).nodes.map((h) => ({ name: h.id, detail: h.type, kind: 5, range: { start: { line: h.line, character: 0 }, end: { line: h.line, character: all[h.line]!.length } }, selectionRange: { start: { line: h.line, character: h.idStart }, end: { line: h.line, character: h.idStart + h.id.length } } }));
  };

  const idAt = (text: string, pos: Position) => {
    const line = lines(text)[pos.line] ?? '';
    const h = HEADER.exec(line);
    const at = (s: number, id: string) => ({ id, range: { start: { line: pos.line, character: s }, end: { line: pos.line, character: s + id.length } } });
    if (h) { const s = h[1]!.length; return pos.character >= s && pos.character <= s + h[2]!.length ? at(s, h[2]!) : undefined; }
    const e = EDGE.exec(line);
    if (!e) return undefined;
    const fromStart = e[1]!.length, toStart = fromStart + e[2]!.length + 1 + e[3]!.length + e[4]!.length;
    if (pos.character >= fromStart && pos.character <= fromStart + e[2]!.length) return at(fromStart, e[2]!);
    if (pos.character >= toStart && pos.character <= toStart + e[5]!.length) return at(toStart, e[5]!);
    return undefined;
  };

  const references = (text: string, pos: Position, includeDeclaration: boolean): Range[] => {
    const hit = idAt(text, pos);
    if (!hit) return [];
    const { nodes, edges } = scan(text);
    const out: Range[] = [];
    const r = (line: number, s: number, id: string): Range => ({ start: { line, character: s }, end: { line, character: s + id.length } });
    if (includeDeclaration) for (const n of nodes) if (n.id === hit.id) out.push(r(n.line, n.idStart, n.id));
    for (const e of edges) { if (e.from.node === hit.id) out.push(r(e.line, e.from.start, hit.id)); if (e.to.node === hit.id) out.push(r(e.line, e.to.start, hit.id)); }
    return out;
  };

  const definition = (text: string, pos: Position, uri: string) => {
    const hit = idAt(text, pos);
    if (!hit || HEADER.test(lines(text)[pos.line] ?? '')) return null;
    const target = scan(text).nodes.find((n) => n.id === hit.id);
    return target ? { uri, range: { start: { line: target.line, character: target.idStart }, end: { line: target.line, character: target.idStart + target.id.length } } } : null;
  };

  const formatting = (text: string) => {
    const r = formatFlowFdl(text);
    if (!r.ok || !r.changed) return [];
    return [{ range: { start: { line: 0, character: 0 }, end: { line: lines(text).length, character: 0 } }, newText: r.text }];
  };

  async function codeLenses(text: string, uri: string) {
    const all = lines(text);
    const flowLine = Math.max(0, all.findIndex((l) => /^flow\b/.test(l)));
    const at = (line: number) => ({ start: { line, character: 0 }, end: { line, character: 0 } });
    // Offered even while the file has errors: both commands cope with a flow that does not parse.
    const out: Array<Record<string, unknown>> = [
      { range: at(flowLine), command: { title: 'Open in Initfinity', command: 'initfinity.open', arguments: [uri] } },
      { range: at(flowLine), command: { title: 'Show graph', command: 'initfinity.showGraph', arguments: [uri] } },
    ];
    const p = parseFlowFdl(text);
    if (p.flow) {
      const plan = await planFlowV1(p.flow as never, registry);
      const n = plan.order.length;
      const parts = [`${n} ${n === 1 ? 'node' : 'nodes'}`];
      if (plan.cycles.length) parts.push('has a cycle');
      if (plan.declaration?.needs?.length) parts.push(`needs ${plan.declaration.needs.join(', ')}`);
      out.push({ range: at(flowLine), command: { title: parts.join(', '), command: '' } });
    }
    for (const h of scan(text).nodes) {
      const count = references(text, { line: h.line, character: h.idStart }, false).length;
      out.push({ range: at(h.line), command: { title: `${count} ${count === 1 ? 'reference' : 'references'}`, command: 'initfinity.showReferences', arguments: [uri, h.line, h.idStart] } });
    }
    return out;
  }

  return { diagnose, completion, hover, symbols, definition, references, idAt, formatting, codeLenses, graph, codeActions };
}
