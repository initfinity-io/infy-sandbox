// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { parsePortRef, type Diagnostic, type Flow } from '@initfinity/flow-schema';
import type { Resolved } from './resolve.js';
import type { Declaration, HostInfo } from './types.js';

/** Type ids of the MCP consumer node: the std pack and the corpus fixture. */
export const isMcpCall = (type: string): boolean => type === 'std.mcp.call' || type === 't.mcpcall';
const isLlm = (type: string): boolean => type === 'std.llm' || type === 't.llm';

export const isRemoteCall = (type: string): boolean => type === 'std.remote.call' || type === 't.remote';

/** Endpoint hosts of `remote.call` nodes; they belong in `declaration.hosts`. */
export function remoteHosts(flow: Flow): string[] {
  const out = new Set<string>();
  for (const n of flow.nodes) {
    if (!isRemoteCall(n.type) || typeof n.config?.endpoint !== 'string') continue;
    try { out.add(new URL(n.config.endpoint).hostname); } catch { /* a bad endpoint fails at run time */ }
  }
  return [...out];
}

/** What a flow declares about MCP servers: pins by tool name, hosts, the `exec` need for stdio, IF1203, IF1307, IF1405. */
export function checkMcp(flow: Flow, resolved: Map<string, Resolved>, host: HostInfo): { mcp: Declaration['mcp']; needs: string[]; hosts: string[]; credentials: string[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const tools = new Map<string, Set<string>>();
  const needs = new Set<string>();
  const hosts = new Set<string>();
  const credentials = new Set<string>();
  flow.nodes.forEach((node, i) => {
    if (!isMcpCall(node.type)) return;
    const server = String(node.config?.server ?? '');
    const spec = flow.mcpServers?.[server];
    if (!spec) {
      diagnostics.push({ code: 'IF1307', slug: 'unknown-mcp-server', severity: 'error', node: node.id, path: `/nodes/${i}/config/server`, message: `Node ${node.id} calls the MCP server "${server}", which the flow does not declare in mcpServers.`, found: server });
      return;
    }
    if (spec.transport === 'stdio') {
      if (host.mcpTransports && !host.mcpTransports.includes('stdio')) {
        diagnostics.push({ code: 'IF1203', slug: 'mcp-transport-unsupported', severity: 'error', node: node.id, path: `/nodes/${i}/config/server`, message: `The MCP server "${server}" uses stdio, which this host does not support. Use an http server.`, found: 'stdio' });
        return;
      }
      needs.add('exec');
    } else {
      hosts.add(new URL(spec.url).hostname);
      if (spec.credential) { credentials.add(spec.credential); needs.add('secrets'); }
    }
    if (typeof node.config?.tool === 'string') tools.set(server, (tools.get(server) ?? new Set()).add(node.config.tool));
  });
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const hasBoth = flow.nodes.some((n) => isMcpCall(n.type)) && flow.nodes.some((n) => isLlm(n.type));
  if (hasBoth) flow.edges.forEach((e, i) => {
    const from = parsePortRef(e.from);
    const to = parsePortRef(e.to);
    const a = from && byId.get(from.node);
    const b = to && byId.get(to.node);
    if (a && b && to && isMcpCall(a.type) && isLlm(b.type) && to.port === 'system') {
      diagnostics.push({ code: 'IF1405', slug: 'mcp-output-to-system', severity: 'warning', node: b.id, path: `/edges/${i}`, message: `Output of ${a.id} (an MCP tool result) feeds the system prompt of ${b.id}. Tool results are untrusted data; send them to the user prompt instead.` });
    }
  });
  const mcp = [...tools].sort(([x], [y]) => x.localeCompare(y)).map(([server, names]) => {
    const spec = flow.mcpServers![server]!;
    const endpoint = spec.transport === 'http' ? spec.url : `stdio:${[spec.command, ...(spec.args ?? [])].join(' ')}`;
    return { server, endpoint, tools: [...names].sort().map((name) => ({ name })) };
  });
  void resolved;
  return { mcp, needs: [...needs], hosts: [...hosts], credentials: [...credentials], diagnostics };
}
