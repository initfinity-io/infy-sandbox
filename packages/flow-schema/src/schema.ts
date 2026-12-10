// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
const nodeId = { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_-]*$' };
const obj = { type: 'object' };
const retry = {
  type: 'object',
  required: ['max', 'backoff', 'delayMs'],
  additionalProperties: false,
  properties: {
    max: { type: 'integer', minimum: 0, maximum: 10 },
    backoff: { enum: ['fixed', 'exponential'] },
    delayMs: { type: 'integer', minimum: 0 },
    maxDelayMs: { type: 'integer', minimum: 0 },
    on: { type: 'array', items: { type: 'string' } },
  },
};

/** JSON Schema (draft 2020-12) for initfinity.flow/1. Structural only; the runtime compile step checks the rest. */
export const flowJsonSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://initfinity.io/schemas/flow-1.json',
  title: 'initfinity.flow/1',
  type: 'object',
  required: ['format', 'id', 'name', 'nodes', 'edges'],
  properties: {
    format: { const: 'initfinity.flow/1' },
    id: { type: 'string', minLength: 1 },
    name: { type: 'string', minLength: 1 },
    version: { type: 'string', pattern: '^\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?$' },
    description: { type: 'string' },
    nodes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'type', 'version', 'config'],
        properties: {
          id: nodeId,
          type: { type: 'string', minLength: 1 },
          version: { type: 'integer', minimum: 1 },
          config: obj,
          needs: obj,
          retry,
          cache: { oneOf: [{ type: 'boolean' }, { type: 'object', properties: { ttlSec: { type: 'integer', minimum: 1 } }, additionalProperties: false }] },
          timeoutMs: { type: 'integer', minimum: 1 },
          sanitize: { type: 'boolean' },
          executor: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    edges: {
      type: 'array',
      items: {
        type: 'object',
        required: ['from', 'to'],
        properties: {
          from: { type: 'string', pattern: '^[^.]+\\..+$' },
          to: { type: 'string', pattern: '^[^.]+\\..+$' },
          kind: { enum: ['data', 'loop', 'error'] },
        },
        additionalProperties: false,
      },
    },
    inputs: { type: 'object', additionalProperties: true },
    outputs: { type: 'object', additionalProperties: true },
    triggers: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'kind', 'config'],
        properties: {
          id: { type: 'string', minLength: 1 },
          kind: { enum: ['manual', 'cron', 'webhook', 'event'] },
          config: obj,
          input: obj,
          concurrency: { type: 'object', properties: { max: { type: 'integer', minimum: 1 }, overflow: { enum: ['queue', 'drop', 'cancel-oldest'] }, queueDepth: { type: 'integer', minimum: 0 } }, additionalProperties: false },
          idempotency: { type: 'object', required: ['key'], properties: { key: { type: 'string' }, ttlSec: { type: 'integer', minimum: 1 } }, additionalProperties: false },
        },
        additionalProperties: false,
      },
    },
    mcpServers: { type: 'object', additionalProperties: true },
    retry,
    limits: { type: 'object', additionalProperties: { type: 'integer', minimum: 0 } },
    modules: {
      type: 'object',
      propertyNames: { pattern: '^custom\\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
      additionalProperties: { type: 'object', required: ['manifest', 'code'], properties: { manifest: obj, code: { type: 'string', maxLength: 65536 } }, additionalProperties: false },
      maxProperties: 32,
    },
    layout: obj,
  },
  additionalProperties: false,
} as const;
