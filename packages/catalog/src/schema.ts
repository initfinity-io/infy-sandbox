// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';

/** Bump when the shape of the catalog file changes. */
export const CATALOG_SCHEMA_VERSION = 1;

/** The license of the catalog data (not of this code). Written into every generated catalog file. */
export const CATALOG_DATA_LICENSE = 'Initfinity Catalog Data License 1.0, see DATA-LICENSE or https://initfinity.io/terms';

const optionSchema = z.strictObject({ value: z.string(), label: z.string() });

const fieldSchema = z.strictObject({
  key: z.string(),
  label: z.string(),
  type: z.enum(['string', 'number', 'boolean', 'select', 'json', 'code', 'color', 'credential']),
  defaultValue: z.unknown().optional(),
  options: z.array(optionSchema).optional(),
  placeholder: z.string().optional(),
  description: z.string().optional(),
  validation: z
    .strictObject({
      required: z.boolean().optional(),
      min: z.number().optional(),
      max: z.number().optional(),
      pattern: z.string().optional(),
    })
    .optional(),
  group: z.string().optional(),
  showIf: z.strictObject({ field: z.string(), value: z.union([z.string(), z.array(z.string())]) }).optional(),
});

const portSchema = z.strictObject({
  id: z.string(),
  label: z.string().optional(),
  direction: z.enum(['input', 'output']),
  kind: z.enum(['default', 'trigger', 'data']).optional(),
  dataType: z.enum(['string', 'number', 'boolean', 'object', 'array', 'any', 'trigger']).optional(),
});

export const nodeSchema = z.strictObject({
  typeKey: z.string().min(1),
  label: z.string(),
  description: z.string().optional(),
  icon: z.string().optional(),
  category: z.enum(['trigger', 'source', 'processor', 'sink', 'annotation']),
  runtimeKind: z.enum(['visual', 'io', 'compute', 'stream']).optional(),
  runsIn: z.array(z.enum(['browser', 'cloud', 'device'])).min(1),
  keywords: z.array(z.string()),
  since: z.string().optional(),
  deprecated: z.strictObject({ since: z.string(), use: z.string().optional() }).optional(),
  example: z.record(z.string(), z.unknown()).optional(),
  fields: z.array(fieldSchema),
  ports: z.array(portSchema),
  credentials: z.array(z.string()),
});

export const catalogSchema = z.strictObject({
  catalogSchema: z.literal(CATALOG_SCHEMA_VERSION),
  /** Optional so files made before this field existed still parse. */
  license: z.string().optional(),
  /** Content hash of `nodes` (not of this header), so an unchanged catalog keeps its revision. */
  catalogRevision: z.string().regex(/^[0-9a-f]{16}$/),
  appVersion: z.string(),
  generatedAt: z.string(),
  lang: z.string(),
  nodes: z.array(nodeSchema),
});

export type CatalogNode = z.infer<typeof nodeSchema>;
export type CatalogField = CatalogNode['fields'][number];
export type CatalogPort = CatalogNode['ports'][number];
export type Catalog = z.infer<typeof catalogSchema>;

export type CatalogParse = { ok: true; catalog: Catalog } | { ok: false; errors: string[] };

/** Validates untrusted catalog JSON. Unknown keys are rejected on purpose. */
export function parseCatalog(input: unknown): CatalogParse {
  const result = catalogSchema.safeParse(input);
  if (result.success) return { ok: true, catalog: result.data };
  return { ok: false, errors: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
}

/** JSON Schema for the catalog, for editors and docs. */
export function catalogJsonSchema(): unknown {
  return z.toJSONSchema(catalogSchema);
}
