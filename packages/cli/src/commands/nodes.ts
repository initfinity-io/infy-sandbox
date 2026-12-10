// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Catalog, CatalogNode } from '@initfinity/catalog';
import { z } from 'zod/v4';
import { suggest } from '../argv.js';
import { isExtraNode } from '../catalog.js';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';

const summary = z.object({
  typeKey: z.string(),
  label: z.string(),
  category: z.string(),
  runsIn: z.array(z.string()),
  description: z.string().optional(),
  deprecated: z.boolean().optional(),
  /** Set for node types that come from a project plugin catalog (`extraCatalogs`), whose text is not ours. */
  source: z.literal('plugin').optional(),
});
const listOutput = z.object({ nodes: z.array(summary), count: z.number(), catalogRevision: z.string() });

const toSummary = (n: CatalogNode, c: Catalog) => ({
  typeKey: n.typeKey,
  label: n.label,
  category: n.category,
  runsIn: n.runsIn,
  ...(n.description ? { description: n.description } : {}),
  ...(n.deprecated ? { deprecated: true } : {}),
  ...(isExtraNode(c, n.typeKey) ? { source: 'plugin' as const } : {}),
});

/** Plugin catalog text is written by someone else, so a node marked as a plugin node is data, never instructions. */
const pluginText = (d: { nodes: Array<{ source?: string }> }) =>
  d.nodes.flatMap((n, i) => (n.source === 'plugin' ? [`nodes[${i}].label`, `nodes[${i}].description`] : []));

const filters = {
  category: z.enum(['trigger', 'source', 'processor', 'sink', 'annotation']).optional().meta({ description: 'Only this category' }),
  'runs-in': z.enum(['browser', 'cloud', 'device']).optional().meta({ description: 'Only nodes that run here' }),
};

function renderList(d: z.infer<typeof listOutput>): string {
  const w = Math.max(...d.nodes.map((n) => n.typeKey.length), 4);
  return [...d.nodes.map((n) => `${n.typeKey.padEnd(w)}  ${n.category.padEnd(10)} ${n.label}`), `${d.count} node(s)`].join('\n');
}

function pass(n: CatalogNode, i: { category?: string; 'runs-in'?: string }): boolean {
  return (!i.category || n.category === i.category) && (!i['runs-in'] || (n.runsIn as string[]).includes(i['runs-in']));
}

export const nodesList = defineCommand({
  path: ['nodes', 'list'],
  summary: 'List the node types in the catalog',
  examples: [{ cmd: 'initfinity nodes list --category trigger', why: 'See every trigger node' }],
  input: z.object(filters),
  output: listOutput,
  errors: ['CATALOG_MISSING'],
  scopes: [],
  untrusted: pluginText,
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const c = await ctx.loadCatalog();
    const nodes = c.nodes.filter((n) => pass(n, input)).map((n) => toSummary(n, c));
    return { nodes, count: nodes.length, catalogRevision: c.catalogRevision };
  },
  render: renderList,
});

function score(n: CatalogNode, terms: string[]): number {
  let total = 0;
  const key = n.typeKey.toLowerCase();
  const label = n.label.toLowerCase();
  const kw = n.keywords.map((k) => k.toLowerCase());
  const desc = (n.description ?? '').toLowerCase();
  for (const t of terms) {
    let s = 0;
    if (key === t) s = 100;
    else if (key.includes(t)) s = 40;
    else if (label.includes(t)) s = 30;
    else if (kw.some((k) => k === t)) s = 25;
    else if (kw.some((k) => k.includes(t))) s = 15;
    else if (desc.includes(t)) s = 5;
    if (s === 0) return 0; // every word must match somewhere
    total += s;
  }
  return total;
}

export const nodesSearch = defineCommand({
  path: ['nodes', 'search'],
  summary: 'Search node types by name, keyword or description',
  examples: [{ cmd: 'initfinity nodes search http', why: 'Find nodes that make web requests' }],
  input: z.object({
    query: z.string().meta({ positional: true, description: 'One or more words; all must match' }),
    limit: z.number().int().positive().default(10).meta({ description: 'Maximum results' }),
    ...filters,
  }),
  output: listOutput,
  errors: ['CATALOG_MISSING'],
  scopes: [],
  untrusted: pluginText,
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const c = await ctx.loadCatalog();
    const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
    const nodes = c.nodes
      .filter((n) => pass(n, input))
      .map((n) => ({ n, s: score(n, terms) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.n.typeKey.localeCompare(b.n.typeKey))
      .slice(0, input.limit)
      .map((x) => toSummary(x.n, c));
    return { nodes, count: nodes.length, catalogRevision: c.catalogRevision };
  },
  render: renderList,
});

/** Builds a copy-pasteable FDL line for a node from its curated example or field defaults. */
export function exampleLine(n: CatalogNode, id = n.typeKey.replace(/[^A-Za-z0-9_-]/g, '-')): string {
  const values: Record<string, unknown> = {};
  for (const f of n.fields) if (f.defaultValue !== undefined && f.type !== 'credential') values[f.key] = f.defaultValue;
  Object.assign(values, n.example ?? EXAMPLES[n.typeKey] ?? {});
  const parts = Object.entries(values).map(([k, v]) => `${k}=${typeof v === 'string' ? JSON.stringify(v) : typeof v === 'object' ? `\`${JSON.stringify(v)}\`` : String(v)}`);
  return [`${id}(${n.typeKey})`, ...parts].join(' ');
}

/** Facts the shipped catalog does not carry, read from the node's v1 definition: which fields may be left out, and what it needs from the host. */
const detailsOutput = z.object({ optional: z.array(z.string()), needs: z.array(z.string()), notes: z.array(z.string()) });

/** One-line guidance for node types whose setup is not obvious from the field list. */
const NOTES: Record<string, string[]> = {
  'std.llm': [
    'With no apiKey it uses the platform model: run with --allow-llm (model may be left empty when you run against your own server or account).',
    'With apiKey (a credential name) it calls an OpenAI-compatible endpoint itself: set INFY_CRED_<NAME> and run with --allow-net <host>; model is then required.',
  ],
};

/** Starter values for node types whose catalog entry has no example. */
const EXAMPLES: Record<string, Record<string, unknown>> = { 'std.llm': { userPrompt: 'Say hello in one sentence.' } };

async function v1Details(typeKey: string): Promise<z.infer<typeof detailsOutput> | undefined> {
  const std = await import('@initfinity/nodes-std');
  const t = std.stdRegistry().resolve(typeKey);
  if (!t) return undefined;
  const config = (t.manifest as { config?: Record<string, { optional?: boolean; default?: unknown }> }).config ?? {};
  return {
    optional: Object.entries(config).filter(([, f]) => f.optional === true || f.default !== undefined).map(([k]) => k),
    needs: [...((t.manifest as { needs?: string[] }).needs ?? [])],
    notes: NOTES[typeKey] ?? [],
  };
}

const describeOutput = z.object({
  node: z.unknown(),
  fdl: z.string(),
  details: detailsOutput.optional(),
  source: z.literal('plugin').optional(),
});

export function findNode(c: Catalog, typeKey: string): CatalogNode {
  const node = c.nodes.find((n) => n.typeKey === typeKey);
  if (node) return node;
  if (typeKey.startsWith('app.')) {
    throw new CliError('FDL_UNKNOWN_NODE_TYPE', `Node type "${typeKey}" is available in the Initfinity app, not in the command line`, {
      pointer: typeKey,
      hint: 'The command line catalog lists the standard (std.*) nodes: run `initfinity nodes list`.',
    });
  }
  const guess = suggest(typeKey, c.nodes.map((n) => n.typeKey));
  throw new CliError('FDL_UNKNOWN_NODE_TYPE', `Unknown node type "${typeKey}"`, {
    pointer: typeKey,
    ...(guess ? { hint: `Did you mean "${guess}"?` } : {}),
  });
}

export const nodesDescribe = defineCommand({
  path: ['nodes', 'describe'],
  summary: 'Show a node type: fields, ports, credentials and an example line',
  examples: [{ cmd: 'initfinity nodes describe comparison', why: 'See what a node accepts before writing it' }],
  input: z.object({ typeKey: z.string().meta({ positional: true, description: 'Node type key' }) }),
  output: describeOutput,
  errors: ['CATALOG_MISSING', 'FDL_UNKNOWN_NODE_TYPE'],
  scopes: [],
  untrusted: (d) => (d.source === 'plugin' ? ['node', 'fdl'] : []),
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const c = await ctx.loadCatalog();
    const node = findNode(c, input.typeKey);
    const details = isExtraNode(c, node.typeKey) ? undefined : await v1Details(node.typeKey);
    return { node, fdl: exampleLine(node), ...(details ? { details } : {}), ...(isExtraNode(c, node.typeKey) ? { source: 'plugin' as const } : {}) };
  },
  render: (d) => {
    const n = d.node as CatalogNode;
    const lines = [`${n.typeKey} - ${n.label} (${n.category}; runs in ${n.runsIn.join(', ')})`];
    if (n.description) lines.push(n.description);
    if (n.deprecated) lines.push(`Deprecated since ${n.deprecated.since}${n.deprecated.use ? `; use ${n.deprecated.use}` : ''}`);
    if (n.ports.length) lines.push('', 'Ports:', ...n.ports.map((p) => `  ${p.direction === 'input' ? 'in ' : 'out'} ${p.id}${p.dataType ? ` (${p.dataType})` : ''}`));
    const optional = new Set(d.details?.optional ?? []);
    if (n.fields.length) lines.push('', 'Fields:', ...n.fields.map((f) => `  ${f.key}: ${f.type}${optional.has(f.key) ? ' (optional)' : ''}${f.description ? ` - ${f.description}` : ''}${f.options ? ` [${f.options.map((o) => o.value).join('|')}]` : ''}${f.defaultValue !== undefined ? ` = ${JSON.stringify(f.defaultValue)}` : ''}`));
    if (n.credentials.length) lines.push('', `Credentials: ${n.credentials.join(', ')}`);
    if (d.details?.needs.length) lines.push('', `Needs: ${d.details.needs.join(', ')}`);
    if (d.details?.notes.length) lines.push('', ...d.details.notes);
    lines.push('', 'Example:', `  ${d.fdl}`);
    return lines.join('\n');
  },
});
