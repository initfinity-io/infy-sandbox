// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow } from '@initfinity/flow-schema';
import { contractOf } from './contract.js';

export interface McpTool { name: string; description?: string; inputSchema: Record<string, unknown>; outputSchema: Record<string, unknown> }

const objectSchema = (props: Record<string, unknown>): Record<string, unknown> => {
  const clean = Object.fromEntries(Object.entries(props).map(([k, v]) => { const { required: _r, ...rest } = v as Record<string, unknown>; return [k, rest]; }));
  const required = Object.entries(props).filter(([, v]) => (v as { required?: unknown }).required === true).map(([k]) => k).sort();
  return { type: 'object', properties: clean, ...(required.length ? { required } : {}), additionalProperties: false };
};

/**
 * The MCP tool for a flow, built from the same contract as `check --against` and the bundle.
 * A flow with no declared inputs and outputs is untyped and cannot be served.
 */
export function mcpToolOf(flow: Flow): { tool?: McpTool; diagnostics: Diagnostic[] } {
  const c = contractOf(flow);
  if (!c.inputs && !c.outputs) {
    return { diagnostics: [{ code: 'IF1407', slug: 'flow-untyped', severity: 'error', message: `Flow ${flow.id} declares no inputs or outputs, so it cannot be served as an MCP tool. Declare both in the flow.`, path: '/inputs' }] };
  }
  return { tool: { name: flow.id, ...(flow.name ? { description: flow.name } : {}), inputSchema: objectSchema(c.inputs ?? {}), outputSchema: objectSchema(c.outputs ?? {}) }, diagnostics: [] };
}
