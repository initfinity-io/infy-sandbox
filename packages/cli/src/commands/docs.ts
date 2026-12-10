// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { bm25 } from '../bm25.js';
import { defineCommand } from '../define.js';
import { buildDocs } from '../docs.js';
import { CliError } from '../errors.js';
import { llmsTxt } from '../llms.js';

const snippet = (body: string, n = 240) => (body.length > n ? body.slice(0, n).trimEnd() + '...' : body);

export const docsSearch = defineCommand({
  path: ['docs', 'search'],
  summary: 'Search the bundled documentation',
  description: 'FDL syntax, exit codes, error and diagnostic codes, and every command. Works offline.',
  examples: [{ cmd: 'initfinity docs search "quote a number string"', why: 'Find the FDL rule about number-like strings' }],
  input: z.object({
    question: z.string().meta({ positional: true, description: 'Question or keywords' }),
    limit: z.number().int().positive().max(20).default(5).meta({ description: 'Maximum results' }),
  }),
  output: z.object({ results: z.array(z.object({ slug: z.string(), title: z.string(), snippet: z.string() })) }),
  errors: [],
  scopes: [],
  effect: 'read',
  idempotent: true,
  handler: (input, ctx) => {
    const docs = buildDocs(ctx);
    const hits = bm25(docs.map((d) => ({ item: d, fields: [{ text: d.title, weight: 4 }, { text: d.body, weight: 1 }] })), input.question, input.limit);
    return { results: hits.map(({ item }) => ({ slug: item.slug, title: item.title, snippet: snippet(item.body) })) };
  },
  render: (d) => (d.results.length ? d.results.map((r) => `${r.slug}  ${r.title}\n    ${r.snippet.replace(/\n/g, ' ')}`).join('\n') : 'No results'),
});

export const docsGet = defineCommand({
  path: ['docs', 'get'],
  summary: 'Print one documentation page',
  examples: [{ cmd: 'initfinity docs get fdl', why: 'Read the FDL syntax and examples' }],
  input: z.object({ slug: z.string().meta({ positional: true, description: 'Slug from `docs search`' }) }),
  output: z.object({ slug: z.string(), title: z.string(), body: z.string() }),
  errors: ['NOT_FOUND'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  handler: (input, ctx) => {
    const doc = buildDocs(ctx).find((d) => d.slug === input.slug);
    if (!doc) throw new CliError('NOT_FOUND', `No page "${input.slug}"`, { pointer: input.slug, hint: 'Run `initfinity docs search <words>` to find a slug.' });
    return doc;
  },
  render: (d) => `${d.title}\n\n${d.body}`,
});

export const docsLlms = defineCommand({
  path: ['docs', 'llms'],
  summary: 'Print llms.txt for the CLI documentation',
  description: 'Generated from the command registry and bundled docs. Use --full for llms-full.txt.',
  examples: [{ cmd: 'initfinity docs llms', why: 'Print the index that is served at /llms.txt' }],
  input: z.object({ full: z.boolean().default(false).meta({ description: 'Include the full text of every page' }) }),
  output: z.object({ text: z.string() }),
  errors: [],
  scopes: [],
  effect: 'read',
  idempotent: true,
  handler: (input, ctx) => ({ text: llmsTxt(buildDocs(ctx), input.full) }),
  render: (d) => d.text.replace(/\n$/, ''),
});
