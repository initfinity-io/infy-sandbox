// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { createRegistry } from './commands/index.js';
import { CONFIG_FILE, CONFIG_SCHEMA_URL, configSchema } from './config.js';
import { DIAGNOSTIC_DOCS } from './diagnostics-docs.js';
import { buildDocs, type Doc } from './docs.js';
import { flowJsonSchema } from './flow-schema.js';
import { llmsTxt } from './llms.js';

/** JSON Schema for `initfinity.json`, generated from the schema the CLI validates with. */
export function configJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(configSchema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  const properties = { ...(schema.properties as Record<string, Record<string, unknown>>) };
  // The code check is a refinement, which JSON Schema cannot express; list the codes instead.
  properties.rules = {
    ...properties.rules,
    propertyNames: { enum: Object.keys(DIAGNOSTIC_DOCS).sort() },
  };
  delete properties.$schema;
  const { $schema: _draft, ...rest } = schema;
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: CONFIG_SCHEMA_URL,
    title: CONFIG_FILE,
    description: 'Project configuration for the Initfinity CLI, language server and GitHub Action.',
    ...rest,
    properties: { $schema: { type: 'string', description: 'Address of this schema, for editor completion.' }, ...properties },
  };
}

export interface CliSiteFile {
  /** Path inside the site output. */
  fileName: string;
  content: string;
}

/** Generated CLI documentation and schemas the site publishes. Same sources as `initfinity docs`. */
export function cliSiteFiles(): CliSiteFile[] {
  const docs: Doc[] = buildDocs({ registry: createRegistry() } as unknown as Parameters<typeof buildDocs>[0]);
  return [
    { fileName: 'cli/llms.txt', content: llmsTxt(docs, false) },
    { fileName: 'cli/llms-full.txt', content: llmsTxt(docs, true) },
    { fileName: 'schemas/initfinity.json', content: JSON.stringify(configJsonSchema(), null, 2) + '\n' },
    { fileName: 'schemas/flow.json', content: JSON.stringify(flowJsonSchema(), null, 2) + '\n' },
  ];
}
