// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/** Small BM25 index. Offline, no dependencies; queries never leave the machine. */
export interface IndexedDoc<T> {
  item: T;
  /** Weighted fields; a match in a heavier field counts more. */
  fields: Array<{ text: string; weight: number }>;
}

const STOP = new Set(['which', 'what', 'are', 'am', 'does', 'this', 'that', 'can', 'there', 'any', 'a', 'an', 'the', 'to', 'of', 'and', 'or', 'in', 'on', 'for', 'my', 'how', 'do', 'i', 'is', 'it', 'with', 'from']);

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !STOP.has(t))
    .map(stem);
}

function stem(t: string): string {
  if (t.length > 4 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 3 && t.endsWith('es')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s')) return t.slice(0, -1);
  return t;
}

/** Words people use for things the commands call something else. */
export const SYNONYMS: Record<string, string[]> = {
  lint: ['check'],
  validate: ['check'],
  verify: ['check'],
  error: ['check', 'explain'],
  export: ['convert'],
  import: ['convert'],
  transform: ['convert'],
  prettify: ['format'],
  beautify: ['format'],
  compare: ['diff'],
  difference: ['diff'],
  change: ['diff'],
  find: ['search'],
  browse: ['list'],
  create: ['new'],
  scaffold: ['init', 'new'],
  setup: ['init', 'doctor'],
  install: ['agent', 'completion'],
  debug: ['doctor', 'explain'],
  block: ['nodes'],
  node: ['nodes'],
  order: ['plan'],
  dependency: ['plan'],
  schema: ['schema'],
  valid: ['check'],
  invalid: ['check'],
  problem: ['check', 'doctor'],
  issue: ['check', 'doctor'],
  warning: ['check', 'explain'],
  whitespace: ['format'],
  tidy: ['format'],
  indent: ['format'],
  normalise: ['format'],
  normalize: ['format'],
  different: ['diff'],
  differs: ['diff'],
  modified: ['diff'],
  added: ['diff'],
  removed: ['diff'],
  connected: ['plan'],
  unconnected: ['plan'],
  disconnected: ['plan'],
  orphan: ['plan'],
  headless: ['plan'],
  broken: ['doctor'],
  wrong: ['doctor'],
  fails: ['doctor'],
  diagnose: ['doctor'],
  protocol: ['mcp'],
  assistant: ['agent', 'mcp'],
  newer: ['self-update'],
  latest: ['self-update'],
  outdated: ['self-update'],
  update: ['self-update'],
  rerun: ['watch'],
  save: ['watch'],
  monitor: ['watch'],
};

/** Query terms with weights: the words typed count fully, their synonyms about half. */
export function expandQuery(query: string): Array<{ term: string; weight: number }> {
  const out = tokens(query).map((term) => ({ term, weight: 1 }));
  for (const t of query.toLowerCase().split(/[^a-z0-9]+/)) for (const s of SYNONYMS[t] ?? []) out.push({ term: stem(s), weight: 0.5 });
  return out;
}

export function bm25<T>(docs: readonly IndexedDoc<T>[], query: string, limit = 5): Array<{ item: T; score: number }> {
  const q = expandQuery(query);
  if (q.length === 0 || docs.length === 0) return [];
  const k1 = 1.4;
  const b = 0.75;
  const prepared = docs.map((d) => {
    const tf = new Map<string, number>();
    let len = 0;
    for (const f of d.fields) {
      for (const t of tokens(f.text)) {
        tf.set(t, (tf.get(t) ?? 0) + f.weight);
        len += f.weight;
      }
    }
    return { item: d.item, tf, len };
  });
  const avg = prepared.reduce((n, d) => n + d.len, 0) / prepared.length || 1;
  const df = new Map<string, number>();
  for (const d of prepared) for (const t of new Set(d.tf.keys())) df.set(t, (df.get(t) ?? 0) + 1);

  return prepared
    .map((d) => {
      let score = 0;
      for (const { term: t, weight } of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        const n = df.get(t) ?? 0;
        const idf = Math.log(1 + (prepared.length - n + 0.5) / (n + 0.5));
        score += weight * idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avg)));
      }
      return { item: d.item, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b2) => b2.score - a.score)
    .slice(0, limit);
}
