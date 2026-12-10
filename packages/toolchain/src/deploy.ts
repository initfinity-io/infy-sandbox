// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic } from '@initfinity/flow-schema';
import { hashJson, type Registry } from '@initfinity/runtime';
import { bundleFiles, verifyBundle, type Bundle } from './bundle.js';

/** What `infy deploy` sends: `bundle.json`, each pack by hash, and each pack's countersignature. */
export type Upload = Map<string, Uint8Array | string>;

export interface Receipt {
  accepted: boolean;
  diagnostics: Diagnostic[];
  bundleHash?: string;
  /** Local approvals do not carry over: the hosted owner approves, pinned to the bundle hash. */
  awaitingOwnerApproval?: boolean;
  approvalPinnedTo?: string;
  /** Triggers attach only after the declaration is approved. */
  triggersAttached?: boolean;
}

export interface DeployTarget { receive(upload: Upload): Promise<Receipt> }

const err = (code: string, slug: string, message: string, path?: string): Diagnostic => ({ code, slug, severity: 'error', message, ...(path ? { path } : {}) });
export const sigPath = (hash: string): string => `packs/${hash.replace(':', '-')}.sig`;

/** `infy deploy`: refuse what must not ship, then upload the bundle exactly as built. Nothing is rewritten. */
export async function deploy(o: { bundle: Bundle; packBytes: Record<string, Uint8Array>; countersignatures?: Record<string, string>; inlineDev?: string[]; target: DeployTarget }): Promise<Receipt> {
  if (o.inlineDev && o.inlineDev.length > 0) {
    return { accepted: false, diagnostics: o.inlineDev.map((n) => err('IF5302', 'inline-dev-refused', `Pack ${n} was opted into inline with --inline and cannot be deployed.`)) };
  }
  const files = bundleFiles(o.bundle, o.packBytes);
  for (const [hash, sig] of Object.entries(o.countersignatures ?? {})) files.set(sigPath(hash), sig);
  return o.target.receive(files);
}

/**
 * The hosted side's checks as open code, with an in-memory approval step. `countersign` computes the signature a
 * pack hash must carry; the real service supplies its own.
 */
export function verifierTarget(o: { registry: Registry; countersign: (hash: string) => string; lock?: { [name: string]: string }; builtin?: (name: string) => boolean }): DeployTarget & { approve(bundleHash: string): boolean; attached(bundleHash: string): boolean } {
  const approved = new Set<string>();
  return {
    async receive(upload) {
      const raw = upload.get('bundle.json');
      if (typeof raw !== 'string') return { accepted: false, diagnostics: [err('IF5301', 'bundle-hash-mismatch', 'The upload has no bundle.json.')] };
      const bundle = JSON.parse(raw) as Bundle;
      const bytes: Record<string, Uint8Array> = {};
      for (const p of bundle.packs) { const b = upload.get(`packs/${p.hash.replace(':', '-')}`); if (b instanceof Uint8Array) bytes[p.hash] = b; }
      const diagnostics = verifyBundle(bundle, bytes, o.registry, { ...(o.lock ? { lock: o.lock } : {}), ...(o.builtin ? { builtin: o.builtin } : {}) });
      for (const p of bundle.packs) if (!o.builtin?.(p.name) && upload.get(sigPath(p.hash)) !== o.countersign(p.hash)) diagnostics.push(err('IF5301', 'bundle-hash-mismatch', `Pack ${p.name} has a bad countersignature.`, `/packs/${p.name}`));
      if (diagnostics.length > 0) return { accepted: false, diagnostics };
      const bundleHash = hashJson(bundle);
      return { accepted: true, diagnostics: [], bundleHash, awaitingOwnerApproval: !approved.has(bundleHash), approvalPinnedTo: bundleHash, triggersAttached: approved.has(bundleHash) };
    },
    approve: (h) => { approved.add(h); return true; },
    attached: (h) => approved.has(h),
  };
}
