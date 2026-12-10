// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow } from '@initfinity/flow-schema';

/** What a pack version declares. Pure data; the registry and the project supply it. */
export interface PackInfo { version: string; needs?: string[]; hosts?: string[]; executors?: string[]; credentials?: string[]; sinks?: string[]; deprecated?: boolean; /** The candidate's node manifest, so the CLI can compile the flow against it without a registry. */ manifest?: unknown }

export const DECLARATIONS = ['needs', 'hosts', 'executors', 'credentials', 'sinks'] as const;
export type Declaration = (typeof DECLARATIONS)[number];
export interface Delta { added: string[]; removed: string[] }

export interface UpgradePlan {
  changedNodes: string[];
  diff: Record<Declaration, Delta>;
  declarationChanged: boolean;
  deprecations: Diagnostic[];
  recheck: 'ok' | Diagnostic[];
  /** The pins that would result; nothing is applied until confirmed. */
  next: Record<string, string>;
}

const major = (v: string): number => Number(/^(\d+)/.exec(v)?.[1] ?? 0);
const delta = (a: string[] = [], b: string[] = []): Delta => ({ added: b.filter((x) => !a.includes(x)).sort(), removed: a.filter((x) => !b.includes(x)).sort() });
const diffOf = (a: PackInfo, b: PackInfo) => Object.fromEntries(DECLARATIONS.map((k) => [k, delta(a[k], b[k])])) as Record<Declaration, Delta>;

const deprecated = (name: string, v: string): Diagnostic => ({ code: 'IF1408', slug: 'pack-deprecated', severity: 'warning', message: `pack ${name} ${v} is deprecated`, found: { pack: name, version: v } });

/** Pins that name an installed pack, one entry per pack the flow uses. */
const used = (flow: Flow, packs: Record<string, PackInfo>): string[] => [...new Set(flow.nodes.map((n) => n.type))].filter((t) => t in packs).sort();

/** `infy upgrade`: the candidate diff for every pack the flow uses. */
export function planUpgrade(opts: { flow: Flow; current: Record<string, PackInfo>; candidate: Record<string, PackInfo>; recheck?: (candidate: Record<string, PackInfo>) => Diagnostic[] }): UpgradePlan {
  const diff: Record<Declaration, Delta> = { needs: { added: [], removed: [] }, hosts: { added: [], removed: [] }, executors: { added: [], removed: [] }, credentials: { added: [], removed: [] }, sinks: { added: [], removed: [] } };
  const changedNodes: string[] = [];
  const next: Record<string, string> = {};
  const deprecations: Diagnostic[] = [];
  for (const name of used(opts.flow, opts.current)) {
    const cur = opts.current[name]!, cand = opts.candidate[name];
    next[name] = cur.version;
    if (!cand || cand.version === cur.version) continue;
    next[name] = cand.version;
    if (major(cur.version) !== major(cand.version)) changedNodes.push(`${name}@${major(cur.version)}->${major(cand.version)}`);
    const d = diffOf(cur, cand);
    for (const k of DECLARATIONS) { diff[k].added.push(...d[k].added); diff[k].removed.push(...d[k].removed); }
    if (cand.deprecated) deprecations.push(deprecated(name, cand.version));
  }
  for (const k of DECLARATIONS) { diff[k].added.sort(); diff[k].removed.sort(); }
  const issues = opts.recheck?.({ ...opts.current, ...opts.candidate }) ?? [];
  return { changedNodes, diff, declarationChanged: DECLARATIONS.some((k) => diff[k].added.length + diff[k].removed.length > 0), deprecations, recheck: issues.length ? issues : 'ok', next };
}

/** Pins change only on confirmation, and a changed declaration asks again. */
export function applyUpgrade(pins: Record<string, string>, plan: UpgradePlan, confirm: boolean): { pins: Record<string, string>; pinsUpdated: boolean; reprompt: boolean } {
  if (!confirm) return { pins: { ...pins }, pinsUpdated: false, reprompt: false };
  const merged = { ...pins, ...plan.next };
  return { pins: merged, pinsUpdated: JSON.stringify(merged) !== JSON.stringify(pins), reprompt: plan.declarationChanged };
}

/** `infy check`: deprecated pins and available upgrades, never applied. */
export function checkPins(opts: { flow: Flow; current: Record<string, PackInfo>; candidate: Record<string, PackInfo> }): { diagnostics: Diagnostic[]; upgradesAvailable: string[] } {
  const diagnostics: Diagnostic[] = [], upgradesAvailable: string[] = [];
  for (const name of used(opts.flow, opts.current)) {
    const cur = opts.current[name]!, cand = opts.candidate[name];
    if (cur.deprecated) diagnostics.push(deprecated(name, cur.version));
    if (cand && cand.version !== cur.version) upgradesAvailable.push(`${name}@${cand.version}`);
  }
  return { diagnostics, upgradesAvailable };
}

/** The registry's publish gate: a patch or minor may not grow any declaration. */
export function checkPublish(prev: PackInfo, next: PackInfo): { accepted: boolean; diagnostics: Diagnostic[] } {
  if (major(next.version) > major(prev.version)) return { accepted: true, diagnostics: [] };
  const d = diffOf(prev, next);
  const diagnostics = DECLARATIONS.filter((k) => d[k].added.length > 0).map((k): Diagnostic => ({ code: 'IF5401', slug: 'release-adds-declaration', severity: 'error', message: `a patch or minor release may not add ${k}; publish a major`, expected: { major: major(prev.version) + 1 }, found: { version: next.version, [k]: d[k].added } }));
  return { accepted: diagnostics.length === 0, diagnostics };
}
