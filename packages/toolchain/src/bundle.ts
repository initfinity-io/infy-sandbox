// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow, FlowTrigger } from '@initfinity/flow-schema';
import { compile, hashJson, moduleLayer, sha256Hex, type Declaration, type HostInfo, type Registry } from '@initfinity/runtime';

export const BUNDLE_FORMAT = 'initfinity.bundle/1';

export interface PackRef { name: string; version: string; hash: string }
export interface SubflowRef { ref: string; hash: string }

/** The deploy artifact. It holds no timestamps and no credential values, so its hash is reproducible. */
export interface Bundle {
  format: typeof BUNDLE_FORMAT;
  flow: Flow;
  flowHash: string;
  packs: PackRef[];
  subflows: SubflowRef[];
  declaration: Declaration;
  triggers: FlowTrigger[];
}

export interface BundleResult { bundle?: Bundle; hash?: string; diagnostics: Diagnostic[] }

/** A host that grants everything: a bundle records what a flow needs and leaves approval to its owner. */
const GRANT_ALL: HostInfo = {
  executors: ['quickjs', 'inline'],
  permissions: { net: {}, fs: { read: [], write: [] }, env: [], exec: true, code: true, secrets: true, caps: [] },
};

const byName = <T extends { name?: string; ref?: string }>(a: T, b: T): number => ((a.name ?? a.ref)! < (b.name ?? b.ref)! ? -1 : 1);

/** Packs the flow uses, one entry per pack. A pack whose types report different hashes hashes their sorted list. */
function packsOf(flow: Flow, registry: Registry): PackRef[] {
  const found = new Map<string, { version: string; hashes: Set<string> }>();
  for (const node of flow.nodes) {
    const r = registry.resolve(node.type);
    if (!r) continue;
    const name = r.pack?.name ?? node.type.split('.')[0]!;
    const entry = found.get(name) ?? { version: r.pack?.version ?? '0.0.0', hashes: new Set<string>() };
    entry.hashes.add(r.hash);
    found.set(name, entry);
  }
  return [...found].map(([name, e]) => ({ name, version: e.version, hash: e.hashes.size === 1 ? [...e.hashes][0]! : hashJson([...e.hashes].sort()) })).sort(byName);
}

/** Inline callees by the hash of their canonical JSON, ranges by their lock entry, and `{ flow: <hash> }` refs by that hash. */
function subflowsOf(flow: Flow, registry: Registry, lock: { [name: string]: string } | undefined): SubflowRef[] {
  const refs: SubflowRef[] = [];
  for (const node of flow.nodes) {
    if (!registry.resolve(node.type)?.subflow) continue;
    const config = node.config as { flow?: unknown; ref?: { name?: string; range?: string } | string } | undefined;
    const callee = config?.flow;
    const ranged = typeof config?.ref === 'object' ? config.ref : undefined;
    // A range resolves here, once, to the hash the project lock holds; a run never resolves it.
    if (ranged?.name !== undefined && lock?.[ranged.name] !== undefined) refs.push({ ref: node.id, hash: lock[ranged.name]! });
    else if (typeof callee === 'string') refs.push({ ref: node.id, hash: callee });
    else if (callee && typeof callee === 'object') refs.push({ ref: node.id, hash: hashJson(callee) });
  }
  return refs.sort(byName);
}

/** `infy bundle`: compile the flow, record its packs, subflows, declaration and triggers, and hash the result. */
export function createBundle(flow: Flow, base: Registry, opts: { lock?: { [name: string]: string } } = {}): BundleResult {
  // Node types the flow carries itself (`flow.modules`) sit behind the host's own; they ship inside `flow`, so the flow hash covers them.
  const layer = flow.modules ? moduleLayer(flow) : undefined;
  if (layer && layer.diagnostics.length > 0) return { diagnostics: layer.diagnostics };
  const registry: Registry = layer ? { resolve: (t) => base.resolve(t) ?? layer.registry.resolve(t) } : base;
  const { plan, diagnostics } = compile(flow, registry, { ...GRANT_ALL, ...(opts.lock ? { lock: opts.lock } : {}) });
  const errors = diagnostics.filter((d) => d.severity === 'error' && d.code !== 'IF1201');
  if (!plan || errors.length > 0) return { diagnostics: errors };
  const bundle: Bundle = {
    format: BUNDLE_FORMAT, flow, flowHash: hashJson(flow), packs: packsOf(flow, registry), subflows: subflowsOf(flow, registry, opts.lock),
    declaration: plan.declaration, triggers: flow.triggers ?? [],
  };
  return { bundle, hash: hashJson(bundle), diagnostics: diagnostics.filter((d) => d.severity !== 'error') };
}

/** Files a bundle ships as: `bundle.json` plus each pack's bytes under its hash. */
export function bundleFiles(bundle: Bundle, packBytes: Record<string, Uint8Array>): Map<string, Uint8Array | string> {
  const files = new Map<string, Uint8Array | string>([['bundle.json', JSON.stringify(bundle)]]);
  for (const p of bundle.packs) {
    const bytes = packBytes[p.hash];
    if (bytes) files.set(`packs/${p.hash.replace(':', '-')}`, bytes);
  }
  return files;
}

const mismatch = (message: string, path: string): Diagnostic => ({ code: 'IF5301', slug: 'bundle-hash-mismatch', severity: 'error', path, message });

/**
 * The hosted side's checks, as open code: the flow hash, the recomputed declaration, and every pack's bytes.
 * `registry` is built from the pack bytes the receiver trusts.
 */
export function verifyBundle(bundle: Bundle, packBytes: Record<string, Uint8Array>, registry: Registry, opts: { lock?: { [name: string]: string }; /** Packs the verifying host ships itself; they carry no bytes in a bundle. */ builtin?: (name: string) => boolean } = {}): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (hashJson(bundle.flow) !== bundle.flowHash) out.push(mismatch('The flow bytes do not match flowHash.', '/flowHash'));
  bundle.packs.forEach((p, i) => {
    // `custom` is the modules inside the flow; their bytes are the flow's own, which flowHash already covers.
    if (opts.builtin?.(p.name) || p.name === 'custom') return;
    const bytes = packBytes[p.hash];
    if (!bytes || sha256Hex(bytes) !== p.hash) out.push(mismatch(`Pack ${p.name} does not match its hash.`, `/packs/${i}`));
  });
  const again = createBundle(bundle.flow, registry, opts.lock ? { lock: opts.lock } : {});
  if (!again.bundle) out.push(mismatch('The flow no longer compiles against the supplied packs.', '/flow'));
  else if (hashJson(again.bundle.declaration) !== hashJson(bundle.declaration)) out.push(mismatch('The declaration differs from the one recomputed from the flow.', '/declaration'));
  return out;
}
