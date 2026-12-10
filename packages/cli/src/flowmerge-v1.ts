// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { decodeFlowFlob, encodeFlowFlob, parseFlowFdl, writeFlowFdl } from '@initfinity/fdl';
import type { Flow } from '@initfinity/flow-schema';
import { stable } from './flowdiff.js';
import { isFlowV1Bytes, isFlowV1Text } from './v1-flow.js';

/** The whole file as a conflict, the way git writes it when it cannot merge line by line. */
export function wholeFileConflict(ours: string, theirs: string, size = 7): string {
  const nl = (s: string) => (s === '' || s.endsWith('\n') ? s : s + '\n');
  return `${'<'.repeat(size)} ours\n${nl(ours)}${'='.repeat(size)}\n${nl(theirs)}${'>'.repeat(size)} theirs\n`;
}

/**
 * Three-way merge of `initfinity.flow/1` flows, for git's merge driver and `infy merge`: nodes and triggers by id,
 * edges by their two ends, every other field one by one. Moving a node or reordering lines never conflicts; a
 * conflict is two sides changing the same thing in different ways. The layout section never conflicts: ours wins.
 */
export interface V1Conflict { kind: 'flow-field' | 'node-field' | 'node-added' | 'node-removed' | 'trigger' | 'edge-dangling'; id: string; field?: string; message: string }
export interface V1Merge { flow: Flow; conflicts: V1Conflict[] }

type Obj = Record<string, unknown>;
const same = (a: unknown, b: unknown) => stable(a) === stable(b);
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const show = (v: unknown) => (v === undefined ? '(unset)' : JSON.stringify(v));

/** One value, three versions. `conflict` is set when both sides changed it differently; ours is kept then. */
function pick3(b: unknown, o: unknown, t: unknown): { value: unknown; conflict: boolean } {
  if (same(o, t)) return { value: o, conflict: false };
  if (same(o, b)) return { value: t, conflict: false };
  if (same(t, b)) return { value: o, conflict: false };
  return { value: o, conflict: true };
}

/** Merges objects field by field, going one level into `config` so two sides editing different config keys both land. */
function mergeFields(b: Obj | undefined, o: Obj, t: Obj, onConflict: (field: string, ours: unknown, theirs: unknown) => void): Obj {
  const out: Obj = {};
  for (const k of new Set([...Object.keys(o), ...Object.keys(t), ...Object.keys(b ?? {})])) {
    let r: { value: unknown; conflict: boolean };
    if (k === 'config' && isObj(o[k]) && isObj(t[k])) {
      const inner: Obj = {};
      const bc = isObj(b?.[k]) ? (b![k] as Obj) : {};
      for (const c of new Set([...Object.keys(o[k] as Obj), ...Object.keys(t[k] as Obj), ...Object.keys(bc)])) {
        const p = pick3(bc[c], (o[k] as Obj)[c], (t[k] as Obj)[c]);
        if (p.conflict) onConflict(`config.${c}`, (o[k] as Obj)[c], (t[k] as Obj)[c]);
        if (p.value !== undefined) inner[c] = p.value;
      }
      out[k] = inner;
      continue;
    }
    r = pick3(b?.[k], o[k], t[k]);
    if (r.conflict) onConflict(k, o[k], t[k]);
    if (r.value !== undefined) out[k] = r.value;
  }
  return out;
}

/** Merges a list of entities that have an `id`: added, removed and changed by either side. Ours keeps its order, then theirs' additions. */
function mergeById<T extends { id: string }>(base: T[] = [], ours: T[] = [], theirs: T[] = [], what: 'node' | 'trigger', conflicts: V1Conflict[]): T[] {
  const index = (l: T[]) => new Map(l.map((x) => [x.id, x]));
  const [b, o, t] = [index(base), index(ours), index(theirs)];
  const ids = [...o.keys(), ...[...t.keys()].filter((id) => !o.has(id))];
  const out: T[] = [];
  const kind = what === 'node' ? ('node-field' as const) : ('trigger' as const);
  for (const id of ids) {
    const [bn, on, tn] = [b.get(id), o.get(id), t.get(id)];
    if (on && tn) {
      if (!bn && !same(on, tn)) conflicts.push({ kind: what === 'node' ? 'node-added' : 'trigger', id, message: `${what} ${id} was added on both sides with different contents` });
      out.push(bn ? (mergeFields(bn as Obj, on as Obj, tn as Obj, (field, a, c) => conflicts.push({ kind, id, field, message: `${what} ${id}: ${field} is ${show(a)} on ours and ${show(c)} on theirs` })) as T) : on);
    } else if (on) {
      // Theirs removed it: fine when ours left it alone, a conflict when ours changed it.
      if (bn && !same(bn, on)) conflicts.push({ kind: 'node-removed', id, message: `${what} ${id} was removed on theirs and changed on ours` });
      if (!bn || !same(bn, on)) out.push(on);
    } else if (tn) {
      if (bn && !same(bn, tn)) { conflicts.push({ kind: 'node-removed', id, message: `${what} ${id} was removed on ours and changed on theirs` }); out.push(tn); }
      else if (!bn) out.push(tn);
    }
  }
  return out;
}

export function mergeFlowsV1(base: Flow, ours: Flow, theirs: Flow): V1Merge {
  const conflicts: V1Conflict[] = [];
  const top = (f: Flow): Obj => { const { nodes: _n, edges: _e, triggers: _t, layout: _l, ...rest } = f as unknown as Obj; return rest; };
  const merged = mergeFields(top(base), top(ours), top(theirs), (field, a, c) => conflicts.push({ kind: 'flow-field', id: field, field, message: `${field} is ${show(a)} on ours and ${show(c)} on theirs` }));
  const nodes = mergeById(base.nodes, ours.nodes, theirs.nodes, 'node', conflicts);
  const triggers = mergeById(base.triggers ?? [], ours.triggers ?? [], theirs.triggers ?? [], 'trigger', conflicts);

  const key = (e: { from: string; to: string; kind?: string }) => `${e.from} ${e.kind ?? 'data'} ${e.to}`;
  const set = (l: Flow['edges']) => new Map(l.map((e) => [key(e), e]));
  const [b, o, t] = [set(base.edges), set(ours.edges), set(theirs.edges)];
  const edges = [...o.values(), ...[...t.entries()].filter(([k]) => !o.has(k)).map(([, e]) => e)]
    .filter((e) => { const k = key(e); return !(b.has(k) && (!o.has(k) || !t.has(k))); });
  const ids = new Set(nodes.map((n) => n.id));
  for (const e of edges) {
    for (const end of [e.from, e.to]) {
      const n = end.slice(0, end.indexOf('.'));
      if (!n.startsWith('$') && !ids.has(n)) conflicts.push({ kind: 'edge-dangling', id: key(e), message: `edge ${e.from} -> ${e.to} points at ${n}, which no longer exists` });
    }
  }
  const layout = ours.layout ?? theirs.layout;
  const flow = { ...merged, nodes, edges, ...(triggers.length ? { triggers } : {}), ...(layout ? { layout } : {}) } as unknown as Flow;
  return { flow, conflicts };
}

export type V1Kind = 'fdl' | 'json' | 'flob';
export type V1FileMerge =
  | { status: 'merged'; text?: string; bytes?: Uint8Array; conflicts: [] }
  | { status: 'conflict'; text?: string; conflicts: V1Conflict[] }
  | { status: 'unreadable'; problem: string; text?: string; conflicts: [] };

const emptyFlow = (like: Flow): Flow => ({ format: like.format, id: like.id, name: like.name, nodes: [], edges: [] });

async function readV1(kind: V1Kind, side: string | Uint8Array): Promise<{ flow: Flow } | { error: string }> {
  try {
    if (kind === 'flob') return { flow: await decodeFlowFlob(side as Uint8Array) };
    const text = side as string;
    if (kind === 'json') return { flow: JSON.parse(text) as Flow };
    const p = parseFlowFdl(text);
    if (!p.ok) return { error: p.diagnostics.find((d) => d.severity === 'error')?.message ?? 'not valid FDL 1' };
    return { flow: p.flow as Flow };
  } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
}

/** Merges three versions of one flow/1 file in the same form (`fdl`, `json` or `flob`). A conflicted text file comes back as one whole-file conflict. */
export async function mergeFlowFilesV1(input: { kind: V1Kind; base: string | Uint8Array; ours: string | Uint8Array; theirs: string | Uint8Array; markerSize?: number }): Promise<V1FileMerge> {
  const [o, t] = [await readV1(input.kind, input.ours), await readV1(input.kind, input.theirs)];
  const bad = ('error' in o && `ours: ${o.error}`) || ('error' in t && `theirs: ${t.error}`);
  const whole = () => (input.kind === 'flob' ? undefined : wholeFileConflict(input.ours as string, input.theirs as string, input.markerSize));
  if (bad) return { status: 'unreadable', problem: bad, ...(whole() !== undefined ? { text: whole()! } : {}), conflicts: [] };
  const ours = (o as { flow: Flow }).flow, theirs = (t as { flow: Flow }).flow;
  const baseRead = (input.kind === 'flob' ? (input.base as Uint8Array).length : (input.base as string).trim().length) ? await readV1(input.kind, input.base) : { error: 'empty' };
  const base = 'flow' in baseRead ? baseRead.flow : emptyFlow(ours);
  const m = mergeFlowsV1(base, ours, theirs);
  if (m.conflicts.length) return { status: 'conflict', ...(whole() !== undefined ? { text: whole()! } : {}), conflicts: m.conflicts };
  if (input.kind === 'flob') return { status: 'merged', bytes: await encodeFlowFlob(m.flow), conflicts: [] };
  if (input.kind === 'json') return { status: 'merged', text: JSON.stringify(m.flow, null, 2) + '\n', conflicts: [] };
  return { status: 'merged', text: writeFlowFdl(m.flow, { canonical: true }).text, conflicts: [] };
}

/** Which flow/1 form the two sides are in, or undefined when neither is. */
export function v1KindOf(ours: Uint8Array, theirs: Uint8Array): V1Kind | undefined {
  for (const side of [ours, theirs]) {
    if (side.length === 0) continue;
    if (isFlowV1Bytes(side)) return 'flob';
    // A JSON flow is read whole (its format key may follow thousands of nodes); an FDL file shows `#fdl 1` at the top.
    const head = new TextDecoder().decode(side.subarray(0, 8192));
    const text = head.trimStart().startsWith('{') ? new TextDecoder().decode(side) : head;
    if (isFlowV1Text(text)) return /^\s*#fdl/.test(text) ? 'fdl' : 'json';
  }
  return undefined;
}

export const describeV1Conflicts = (c: V1Conflict[]): string => `${c.length} conflict(s): ${c.slice(0, 5).map((x) => x.message).join('; ')}${c.length > 5 ? `; and ${c.length - 5} more` : ''}`;
