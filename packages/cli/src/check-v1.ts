// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { parseFlowFdl } from '@initfinity/fdl';
import { scan } from './fdl-scan.js';

export interface V1Diagnostic { severity: 'error' | 'warning'; code: string; message: string; line: number; column: number; endColumn?: number; nodeId?: string; path?: string; slug?: string; found?: unknown; fixes?: Array<{ title: string; safe: boolean; patch?: Array<{ op: string; path: string; value?: unknown }> }> }
export interface V1Result { flow?: Record<string, unknown>; diagnostics: V1Diagnostic[]; text: string }

/** True when the file text is an `initfinity.flow/1` document (JSON) or FDL 1, so v1 checking applies. */
export function isV1Text(text: string, ext: string): boolean {
  if (ext === '.fdl') return /^(?:[ \t]*\n)*[ \t]*#fdl[ \t]+1\b/.test(text) || !/#fdl[ \t]+\d/.test(text.slice(0, 200)) && /^\s*flow\s+"/m.test(text);
  if (ext !== '.json' && ext !== '.flow') return false;
  try { return (JSON.parse(text) as { format?: unknown })?.format === 'initfinity.flow/1'; } catch { return false; }
}

const fail = (code: string, message: string): V1Diagnostic => ({ severity: 'error', code, message, line: 1, column: 1 });

/** Loads one v1 file and checks it: syntax, structure (IF13xx), then the compile pass against the standard nodes. */
export async function checkV1(text: string, ext: string, strict: boolean): Promise<V1Result> {
  const diagnostics: V1Diagnostic[] = [];
  let value: unknown;
  if (ext === '.fdl') {
    const p = parseFlowFdl(text, { strict });
    diagnostics.push(...p.diagnostics);
    value = p.flow;
    if (!p.ok) return { diagnostics, text };
  } else {
    try { value = JSON.parse(text); } catch (e) { return { diagnostics: [fail('invalid-json', e instanceof Error ? e.message : String(e))], text }; }
  }
  const [schema, rt, std] = await Promise.all([import('@initfinity/flow-schema'), import('@initfinity/runtime'), import('@initfinity/nodes-std')]);
  // In FDL the finding sits on its node's id or its edge, so an editor and a terminal both point at the right line.
  const at = ext === '.fdl' ? scan(text) : undefined;
  const where = (d: { node?: string; path?: string }): { line: number; column: number; endColumn?: number } => {
    const edge = /^\/edges\/(\d+)/.exec(d.path ?? '');
    const node = /^\/nodes\/(\d+)/.exec(d.path ?? '');
    const e = edge ? at?.edges[Number(edge[1])] : undefined;
    if (e) return { line: e.line + 1, column: e.from.start + 1 };
    const n = d.node ? at?.nodes.find((x) => x.id === d.node) : node ? at?.nodes[Number(node[1])] : undefined;
    return n ? { line: n.line + 1, column: n.idStart + 1, endColumn: n.idStart + n.id.length + 1 } : { line: 1, column: 1 };
  };
  const toCli = (d: { severity: 'error' | 'warning' | 'info'; code: string; slug: string; message: string; node?: string; path?: string; found?: unknown; fixes?: V1Diagnostic['fixes'] }): V1Diagnostic => ({ severity: d.severity === 'error' ? 'error' : 'warning', code: d.code, slug: d.slug, message: d.message, ...where(d), ...(d.node ? { nodeId: d.node } : {}), ...(d.path ? { path: d.path } : {}), ...(d.found !== undefined ? { found: d.found } : {}), ...(d.fixes?.length ? { fixes: d.fixes } : {}) });
  const validated = schema.validateFlow(value);
  diagnostics.push(...validated.diagnostics.map(toCli));
  if (!validated.flow || validated.diagnostics.some((d) => d.severity === 'error')) return { diagnostics, text };
  const host = { executors: ['quickjs', 'inline', 'native'], permissions: { net: {}, fs: { read: [], write: [] }, env: [], exec: true, code: true, secrets: true, caps: [], mcp: Object.keys(validated.flow.mcpServers ?? {}) } };
  const layer = validated.flow.modules ? rt.moduleLayer(validated.flow) : undefined;
  diagnostics.push(...(layer?.diagnostics ?? []).map(toCli));
  const base = std.stdRegistry();
  const compiled = rt.compile(validated.flow, layer ? { resolve: (t) => base.resolve(t) ?? layer.registry.resolve(t), keys: () => [...(base.keys?.() ?? []), ...(layer.registry.keys?.() ?? [])] } : base, host as never);
  // What the host will allow is the host's business, so `check` leaves permission findings to `run`.
  diagnostics.push(...compiled.diagnostics.filter((d) => d.code !== 'IF1201').map((d) => toCli(d as never)));
  return { flow: validated.flow as unknown as Record<string, unknown>, diagnostics, text };
}
