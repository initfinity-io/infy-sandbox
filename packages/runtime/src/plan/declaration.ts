// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Flow } from '@initfinity/flow-schema';
import type { Declaration, HostInfo, Permissions } from './types.js';
import type { Diagnostic } from '@initfinity/flow-schema';
import { needsOf, type Resolved } from './resolve.js';

const sorted = (s: Iterable<string>): string[] => [...new Set(s)].sort();

/** The flow-level permission declaration plus IF1201 for needs the host denies. */
export function declare(flow: Flow, resolved: Map<string, Resolved>, host: HostInfo): { declaration: Declaration; diagnostics: Diagnostic[] } {
  const needs = new Set<string>();
  const hosts = new Set<string>();
  const credentials = new Set<string>();
  const executors = new Set<string>();
  const sanitize: string[] = [];
  const diagnostics: Diagnostic[] = [];
  flow.nodes.forEach((node, i) => {
    const r = resolved.get(node.id);
    if (!r) return;
    const derived = needsOf(r);
    const own = new Set<string>(derived.needs);
    const declared = [...new Set([...(node.needs?.net ?? []), ...derived.hosts])];
    if (declared.length) { own.add('net'); declared.forEach((h) => hosts.add(h)); }
    if (node.needs?.fs) own.add('fs');
    if (node.needs?.env?.length) own.add('env');
    for (const [key, field] of Object.entries(r.type.manifest.config ?? {})) {
      const v = r.config[key];
      if (field.kind === 'credential' && typeof v === 'string') { credentials.add(v); own.add('secrets'); }
    }
    for (const need of own) {
      needs.add(need);
      const denied = denial(need, host.permissions, declared);
      if (denied) diagnostics.push({
        code: 'IF1201', slug: 'needs-not-granted', severity: 'error', node: node.id, path: `/nodes/${i}`,
        message: `Node ${node.id} needs "${need}", which this host does not grant. ${denied}`, found: need,
      });
    }
    executors.add(r.executor);
    if (node.sanitize) sanitize.push(node.id);
  });
  const declaration: Declaration = {
    needs: sorted(needs), hosts: sorted(hosts), credentials: sorted(credentials), executors: sorted(executors),
    triggers: sorted((flow.triggers ?? []).map((t) => t.kind)), sanitize: sanitize.sort(), mcp: [],
  };
  return { declaration, diagnostics };
}

function denial(need: string, p: Permissions, hosts: string[]): string | undefined {
  switch (need) {
    case 'net': {
      if (p.net === false) return 'Network access is not granted.';
      const allow = p.net.allow;
      const blocked = allow ? hosts.filter((h) => !allow.some((a) => a === h || (a.startsWith('*.') && h.endsWith(a.slice(1))))) : [];
      return blocked.length > 0 ? `Hosts not allowed: ${blocked.join(', ')}.` : undefined;
    }
    case 'fs': return p.fs === false ? 'File access is not granted.' : undefined;
    case 'env': return p.env === false ? 'Environment access is not granted.' : undefined;
    case 'exec': return p.exec ? undefined : 'Subprocesses are not granted.';
    case 'secrets':
    case 'secrets:raw': return p.secrets ? undefined : 'Credentials are not granted.';
    default:
      if (need.startsWith('cap:') && !p.caps.includes(need.slice(4))) return `The "${need.slice(4)}" capability is not granted.`;
      return undefined;
  }
}
