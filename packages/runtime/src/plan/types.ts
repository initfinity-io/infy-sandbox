// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, EdgeKind, Flow, FlowNode, JsonValue, RetryPolicy } from '@initfinity/flow-schema';
import type { NodeDefinition, PortType } from '@initfinity/node-api';
import type { CachePolicy } from './cache.js';
import type { Child } from './subflow.js';
import type { LoopBody } from './graph.js';

export type PortMap = Record<string, PortType>;

/** What compile needs to know about a node type; never the `run` function. */
export type NodeManifest = Omit<NodeDefinition, 'run'>;

export interface ResolvedType {
  manifest: NodeManifest;
  /** Content hash of the pack module that provides the type. */
  hash: string;
  /** Executor the pack declares: `quickjs` for untrusted, `inline` for signed first-party. */
  executor: string;
  /** The pack that provides the type. Absent: the part of the type before its first dot, at version `0.0.0`. */
  pack?: { name: string; version: string };
  /** The node runs an inline callee flow as a child run. */
  subflow?: boolean;
  /** Taint labels the node's outputs carry from its own effects; derived from `needs` when absent. */
  effects?: string[];
  /** Nodes whose ports depend on config (subflows, remote adapters). Overlays the manifest ports. */
  ports?(config: { [key: string]: JsonValue }): { inputs?: PortMap; outputs?: PortMap };
  /** Rules between config fields that the per-field schema cannot say (one field needed only when another is set). Each problem is a config-schema error on `path` (a config key). */
  check?(config: { [key: string]: JsonValue }): { path: string; message: string }[];
  /**
   * What this node needs for this config, in place of `manifest.needs` (a node that calls out only when it has its own
   * key). `hosts` are the hosts it will reach; they join the node's declared `needs.net`, so the author need not list them.
   */
  needsFor?(config: { [key: string]: JsonValue }): { needs: string[]; hosts?: string[] };
}

/** Where node types come from: installed packs, official registry cache, test fixtures. */
export interface Registry {
  /** The newest version of `type` the registry holds, or undefined when the type is unknown. */
  resolve(type: string): ResolvedType | undefined;
  /** Every type the registry holds, so an unknown type can suggest the nearest name. Optional. */
  keys?(): string[];
}

export interface Permissions {
  net: false | { allow?: string[] };
  fs: false | { read: string[]; write: string[] };
  env: false | string[];
  exec: boolean;
  code: boolean;
  secrets: boolean;
  caps: string[];
  /** MCP servers approved to run, by flow-level name. Absent means none. */
  mcp?: string[];
}

export interface HostInfo {
  permissions: Permissions;
  /** Executors this host can run, such as `quickjs` and `inline`. */
  executors: string[];
  /** MCP transports this host supports; absent means all. */
  mcpTransports?: ('http' | 'stdio')[];
  /** Project lock: subflow name to the hash its range resolved to. Ranges without an entry fail compile with IF1311. */
  lock?: { [name: string]: string };
}

export interface PlanNode {
  id: string;
  type: string;
  version: number;
  typeHash: string;
  config: { [key: string]: JsonValue };
  rank: number;
  node: FlowNode;
  /** Effective ports after config-dependent overlays; not part of the plan hash. */
  inputs: PortMap;
  outputs: PortMap;
  /** The node calls ctx.emit; its slice runs once per wave. */
  stream: boolean;
  /** Own retry policy, else the flow default. */
  retry?: RetryPolicy;
  /** Set when the flow opted in and the manifest allows it. */
  cache?: CachePolicy;
  /** Sinks a tainted input must be cleared for. */
  sinks?: string[];
  /** Compiled callee of a subflow node. */
  child?: Child;
}

export interface PlanEdge {
  index: number;
  from: { node: string; port: string };
  to: { node: string; port: string };
  kind: EdgeKind;
}

export interface Declaration {
  needs: string[];
  hosts: string[];
  credentials: string[];
  executors: string[];
  triggers: string[];
  sanitize: string[];
  /** MCP servers and the tools a flow calls on each; hosts add the schema hash when they pin. */
  mcp: { server: string; endpoint: string; tools: { name: string }[] }[];
}

export interface Plan {
  flowId: string;
  nodes: PlanNode[];
  edges: PlanEdge[];
  loops: LoopBody[];
  /** Stream node to the sorted ids it feeds, derived from the edges. */
  slices: { [stream: string]: string[] };
  declaration: Declaration;
  /** The flow's MCP servers, so a host can connect. */
  mcpServers?: Flow['mcpServers'];
  hash: string;
  /** Host-dependent facts excluded from the hash. */
  host: { executors: Record<string, string> };
}

export interface CompileResult {
  plan: Plan | undefined;
  diagnostics: Diagnostic[];
}

export type { Flow };
