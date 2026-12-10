// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { parsePortRef, validateFlow, type Diagnostic, type Flow, type FlowNode } from '@initfinity/flow-schema';
import { hashJson } from './canonical.js';
import { declare } from './declaration.js';
import { cachePolicy, checkCache } from './cache.js';
import { checkGraph } from './loops.js';
import { checkPorts } from './ports.js';
import { checkRetry, effectiveRetry } from './retry.js';
import { checkMcp, remoteHosts } from './mcp.js';
import { lintTaint } from './taint.js';
import { checkStreams, slicesOf } from './streams.js';
import { compileChildren, unionDeclaration, withRunInputs } from './subflow.js';
import { needsOf, resolveNodes } from './resolve.js';
import type { CompileResult, HostInfo, Plan, PlanEdge, PlanNode, Registry } from './types.js';

/** Structural errors that make graph analysis meaningless: stop after reporting them. */
const STRUCTURAL = new Set(['IF1301', 'IF1302', 'IF1303']);

/** compile(flow, registry, host): pure, never runs a node or touches the network. */
export function compile(input: unknown, registryIn: Registry, host: HostInfo, depth = 0): CompileResult {
  const checked = validateFlow(input);
  const diagnostics: Diagnostic[] = [...checked.diagnostics];
  if (diagnostics.some((d) => STRUCTURAL.has(d.code) && d.severity === 'error')) return { plan: undefined, diagnostics };
  const lifted = withRunInputs(input as Flow, registryIn, host);
  diagnostics.push(...lifted.diagnostics);
  const flow = lifted.flow;
  const registry = lifted.registry;

  const { resolved, diagnostics: resolveDiags } = resolveNodes(flow, registry, host);
  diagnostics.push(...resolveDiags);
  diagnostics.push(...checkPorts(flow, resolved).map((d) => (d.code === 'IF1002' && d.node && resolved.get(d.node)?.type.subflow ? { ...d, code: 'IF1308', slug: 'subflow-wiring' } : d)));
  const { analysis, diagnostics: graphDiags } = checkGraph(flow);
  diagnostics.push(...graphDiags);
  // IF1314: `$output` returns a value only from a subflow callee (depth > 0); at top level the edge goes nowhere.
  if (depth === 0) flow.edges.forEach((e, i) => {
    if (e.to.startsWith('$output.')) diagnostics.push({ code: 'IF1314', slug: 'output-edge-top-level', severity: 'warning', path: `/edges/${i}/to`, message: `Edge ${e.from} to ${e.to} returns nothing at top level. $output only returns values from a subflow; here the answer is the node's own port value.` });
  });
  const slices = slicesOf(flow, resolved);
  diagnostics.push(...checkStreams(slices));
  diagnostics.push(...checkRetry(flow));
  diagnostics.push(...checkCache(flow, resolved));
  diagnostics.push(...lintTaint(flow, resolved));
  const { declaration: own, diagnostics: needDiags } = declare(flow, resolved, host);
  diagnostics.push(...needDiags);
  const m = checkMcp(flow, resolved, host);
  diagnostics.push(...m.diagnostics);
  own.mcp = m.mcp;
  own.hosts = [...new Set([...own.hosts, ...m.hosts, ...remoteHosts(flow)])].sort();
  own.needs = [...new Set([...own.needs, ...m.needs])].sort();
  own.credentials = [...new Set([...own.credentials, ...m.credentials])].sort();
  if (m.needs.includes('secrets') && !host.permissions.secrets) diagnostics.push({ code: 'IF1201', slug: 'needs-not-granted', severity: 'error', message: 'An MCP server with a credential needs "secrets", which this host does not grant.', found: 'secrets' });
  if (m.needs.includes('exec') && !host.permissions.exec) diagnostics.push({ code: 'IF1201', slug: 'needs-not-granted', severity: 'error', message: 'A stdio MCP server needs "exec", which this host does not grant.', found: 'exec' });
  const { children, diagnostics: childDiags } = compileChildren(flow, resolved, registry, host, depth, compile);
  diagnostics.push(...childDiags);
  const declaration = unionDeclaration(own, children.values());

  if (diagnostics.some((d) => d.severity === 'error')) return { plan: undefined, diagnostics };

  const nodes: PlanNode[] = flow.nodes
    .map((node) => {
      const r = resolved.get(node.id)!;
      return { id: node.id, type: node.type, version: r.version, typeHash: r.type.hash, config: r.config, rank: analysis.rank.get(node.id)!, node: withHosts(node, needsOf(r).hosts), inputs: r.inputs, outputs: r.outputs, stream: r.type.manifest.stream === true, retry: children.has(node.id) ? undefined : effectiveRetry(flow, node), cache: cachePolicy(node, r), ...(r.type.manifest.sinks?.length ? { sinks: [...r.type.manifest.sinks] } : {}), ...(children.has(node.id) ? { child: children.get(node.id) } : {}) };
    })
    .sort((a, b) => a.rank - b.rank);
  const edges: PlanEdge[] = flow.edges.map((e, index) => ({
    index, from: parsePortRef(e.from)!, to: parsePortRef(e.to)!, kind: e.kind ?? 'data',
  }));
  const host_ = { executors: Object.fromEntries([...resolved].map(([id, r]) => [id, r.executor])) };
  const hashed = {
    nodes: nodes.map(({ id, type, version, typeHash, config, rank, node, retry, cache, child }) => ({ id, type, version, typeHash, config, rank, retry, cache, child: child?.plan.hash, timeoutMs: node.timeoutMs, sanitize: node.sanitize })),
    edges: edges.map((e) => ({ from: `${e.from.node}.${e.from.port}`, to: `${e.to.node}.${e.to.port}`, kind: e.kind })),
    loops: analysis.loops,
    // Triggers decide when a run starts, not what it does: they change the declaration the user approves but not the plan.
    declaration: { ...declaration, triggers: [] },
    ...(flow.mcpServers ? { mcpServers: flow.mcpServers } : {}),
  };
  const plan: Plan = { flowId: flow.id, nodes, edges, loops: analysis.loops, slices, declaration, ...(flow.mcpServers ? { mcpServers: flow.mcpServers } : {}), hash: hashJson(hashed), host: host_ };
  return { plan, diagnostics };
}

/** The node with the hosts its type derives from config added to its declared `needs.net`, so egress at run time allows them. */
function withHosts(node: FlowNode, hosts: string[]): FlowNode {
  if (hosts.length === 0) return node;
  return { ...node, needs: { ...node.needs, net: [...new Set([...(node.needs?.net ?? []), ...hosts])] } };
}
