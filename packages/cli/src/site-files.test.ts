// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { CONFIG_SCHEMA_URL, configSchema } from './config.js';
import { DIAGNOSTIC_DOCS } from './diagnostics-docs.js';
import { flowJsonSchema, FLOW_SCHEMA_URL } from './flow-schema.js';
import { cliSiteFiles, configJsonSchema } from './site-files.js';
import { parseFlowFdl } from '@initfinity/fdl';
import { HELLO_FDL } from './testing.js';

describe('site files', () => {
  const schema = configJsonSchema() as { $id: string; additionalProperties: boolean; properties: Record<string, any> };

  it('publishes the config schema at its stable address', () => {
    expect(schema.$id).toBe(CONFIG_SCHEMA_URL);
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties).sort()).toEqual(['$schema', 'agent', 'catalog', 'defaultProfile', 'exclude', 'extraCatalogs', 'flows', 'format', 'include', 'profiles', 'rules']);
  });

  it('lists the diagnostic codes allowed in rules', () => {
    expect(schema.properties.rules.propertyNames.enum).toEqual(Object.keys(DIAGNOSTIC_DOCS).sort());
    expect(schema.properties.rules.additionalProperties.enum).toEqual(['off', 'warn', 'error']);
  });

  it('accepts what init writes', () => {
    expect(configSchema.safeParse({ $schema: CONFIG_SCHEMA_URL, flows: 'flows', extraCatalogs: [] }).success).toBe(true);
  });

  it('renders llms.txt, llms-full.txt and the schema', () => {
    const files = new Map(cliSiteFiles().map((f) => [f.fileName, f.content]));
    expect([...files.keys()].sort()).toEqual(['cli/llms-full.txt', 'cli/llms.txt', 'schemas/flow.json', 'schemas/initfinity.json']);
    expect(files.get('cli/llms.txt')).toContain('command/check');
    expect(files.get('cli/llms-full.txt')!.length).toBeGreaterThan(files.get('cli/llms.txt')!.length);
    expect(JSON.parse(files.get('schemas/initfinity.json')!).$id).toBe(CONFIG_SCHEMA_URL);
  });
});

describe('flow schema', () => {
  it('describes a flow/1 file and is the one the parser accepts', () => {
    const flow = parseFlowFdl(HELLO_FDL).flow!;
    const s = flowJsonSchema() as { required: string[]; properties: Record<string, { const?: string }> };
    expect(s.required).toEqual(expect.arrayContaining(['format', 'id', 'name', 'nodes', 'edges']));
    expect(s.properties.format.const).toBe(flow.format);
  });

  it('is published at its stable address', () => {
    const published = JSON.parse(cliSiteFiles().find((f) => f.fileName === 'schemas/flow.json')!.content);
    expect(published.$id).toBe(FLOW_SCHEMA_URL);
    expect(published).toEqual(JSON.parse(JSON.stringify(flowJsonSchema())));
    expect(published.required).toEqual(expect.arrayContaining(['format', 'id', 'name', 'nodes', 'edges']));
  });
});
