// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { FLOW_FORMAT, type EdgeKind, type Flow, type FlowNode, type FlowTrigger, type JsonSchema, type JsonValue, type McpServer } from '@initfinity/flow-schema';

/** Per-node options beyond type and config. Everything in the flow format a node can carry. */
export type NodeOptions = Partial<Pick<FlowNode, 'version' | 'needs' | 'retry' | 'cache' | 'timeoutMs' | 'sanitize' | 'executor'>>;

/** A node already added to a flow; `port('out')` names one of its ports for `connect`. */
export interface NodeHandle { readonly id: string; port(name: string): string }

export interface FlowBuilder {
  /** Adds a node. Ids are the author's own strings: the builder never invents one, so two runs give the same flow. */
  node(id: string, type: string, config?: { [key: string]: JsonValue }, options?: NodeOptions): NodeHandle;
  /** Adds an edge between two `node.port` references (a handle's `port()` or a string). `kind` defaults to data. */
  connect(from: string, to: string, kind?: EdgeKind): FlowBuilder;
  input(name: string, schema: JsonSchema): FlowBuilder;
  output(name: string, schema: JsonSchema): FlowBuilder;
  trigger(trigger: FlowTrigger): FlowBuilder;
  mcpServer(name: string, server: McpServer): FlowBuilder;
  /** The flow as plain `initfinity.flow/1` data, in the order it was built. */
  build(): Flow;
}

export interface FlowMeta { name?: string; version?: string; description?: string }

/** A typed builder for `initfinity.flow/1`. Layout is never written here; it lives in the layout file. */
export function flow(id: string, meta: FlowMeta = {}): FlowBuilder {
  const nodes: FlowNode[] = [];
  const edges: Flow['edges'] = [];
  const inputs: { [k: string]: JsonSchema } = {};
  const outputs: { [k: string]: JsonSchema } = {};
  const triggers: FlowTrigger[] = [];
  const mcpServers: { [k: string]: McpServer } = {};
  const b: FlowBuilder = {
    node(nid, type, config = {}, options = {}) {
      if (nodes.some((n) => n.id === nid)) throw new Error(`Node id "${nid}" is used twice in flow "${id}"`);
      if (nid.includes('.')) throw new Error(`Node id "${nid}" cannot contain a dot`);
      const { version = 1, ...rest } = options;
      nodes.push({ id: nid, type, version, config, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) });
      return { id: nid, port: (name) => `${nid}.${name}` };
    },
    connect(from, to, kind) { edges.push({ from, to, ...(kind && kind !== 'data' ? { kind } : {}) }); return b; },
    input(name, schema) { inputs[name] = schema; return b; },
    output(name, schema) { outputs[name] = schema; return b; },
    trigger(t) { triggers.push(t); return b; },
    mcpServer(name, s) { mcpServers[name] = s; return b; },
    build() {
      return {
        format: FLOW_FORMAT, id, name: meta.name ?? id,
        ...(meta.version ? { version: meta.version } : {}), ...(meta.description ? { description: meta.description } : {}),
        nodes: nodes.map((n) => ({ ...n })), edges: edges.map((e) => ({ ...e })),
        ...(Object.keys(inputs).length ? { inputs: { ...inputs } } : {}), ...(Object.keys(outputs).length ? { outputs: { ...outputs } } : {}),
        ...(triggers.length ? { triggers: [...triggers] } : {}), ...(Object.keys(mcpServers).length ? { mcpServers: { ...mcpServers } } : {}),
      };
    },
  };
  return b;
}
