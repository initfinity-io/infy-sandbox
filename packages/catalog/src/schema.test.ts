// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { catalogJsonSchema, parseCatalog, CATALOG_SCHEMA_VERSION } from './index.js';

const node = {
  typeKey: 'math',
  label: 'Math',
  category: 'processor',
  runsIn: ['browser', 'cloud'],
  keywords: ['calculate'],
  fields: [{ key: 'formula', label: 'Formula', type: 'string', defaultValue: 'a + b' }],
  ports: [
    { id: 'a', direction: 'input', dataType: 'any' },
    { id: 'result', direction: 'output', dataType: 'number' },
  ],
  credentials: [],
};
const catalog = { catalogSchema: CATALOG_SCHEMA_VERSION, catalogRevision: '0123456789abcdef', appVersion: '1.0.0', generatedAt: '2026-01-01T00:00:00Z', lang: 'en', nodes: [node] };

describe('catalog schema', () => {
  it('accepts a valid catalog', () => {
    expect(parseCatalog(catalog).ok).toBe(true);
  });

  it('rejects unknown keys at the root, node, field and port level', () => {
    const variants = [
      { ...catalog, extra: 1 },
      { ...catalog, nodes: [{ ...node, handler: 'return 1' }] },
      { ...catalog, nodes: [{ ...node, fields: [{ ...node.fields[0], control: 'input' }] }] },
      { ...catalog, nodes: [{ ...node, ports: [{ ...node.ports[0], style: {} }] }] },
    ];
    for (const v of variants) expect(parseCatalog(v).ok).toBe(false);
  });

  it('rejects bad versions, revisions, categories and empty runsIn', () => {
    expect(parseCatalog({ ...catalog, catalogSchema: 2 }).ok).toBe(false);
    expect(parseCatalog({ ...catalog, catalogRevision: 'xyz' }).ok).toBe(false);
    expect(parseCatalog({ ...catalog, nodes: [{ ...node, category: 'other' }] }).ok).toBe(false);
    expect(parseCatalog({ ...catalog, nodes: [{ ...node, runsIn: [] }] }).ok).toBe(false);
  });

  it('reports readable error paths', () => {
    const r = parseCatalog({ ...catalog, nodes: [{ ...node, label: 5 }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain('nodes.0.label');
  });

  it('produces a JSON Schema for editors', () => {
    expect(JSON.stringify(catalogJsonSchema())).toContain('catalogRevision');
  });
});
