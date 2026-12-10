// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Flow, Registry } from '@initfinity/runtime';

type Runtime = typeof import('@initfinity/runtime');

/** What the node types a flow carries itself (`flow.modules`) add to a run. */
export interface ModuleSetup {
  registry: Registry;
  /** Problems with the modules themselves; each one is an error. */
  diagnostics: Array<{ code: string; severity: 'error'; message: string; node?: string }>;
}

/**
 * Adds a flow's own node types (`custom.*`) to the registry and to the host's node table, so a local run sees the same
 * nodes a hosted run does. `nodes` is the table the host was built with: types left from an earlier load of the flow are
 * dropped first, so a reload that removes or edits a module does not keep running the old one.
 */
export function withModules(rt: Runtime, flow: Flow, own: Registry, nodes: Record<string, unknown>): ModuleSetup {
  for (const type of Object.keys(nodes)) if (type.startsWith('custom.')) delete nodes[type];
  if (!flow.modules) return { registry: own, diagnostics: [] };
  const layer = rt.moduleLayer(flow);
  Object.assign(nodes, layer.impls);
  return {
    registry: { resolve: (t) => own.resolve(t) ?? layer.registry.resolve(t), keys: () => [...(own.keys?.() ?? []), ...(layer.registry.keys?.() ?? [])] },
    diagnostics: layer.diagnostics.map((d) => ({ code: d.code, severity: 'error' as const, message: d.message })),
  };
}
