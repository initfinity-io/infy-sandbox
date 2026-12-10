// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Flow } from '@initfinity/flow-schema';
import { isSubschema } from './subschema.js';

/** A flow's declared interface. One shape serves `check --against`, the MCP tool and the bundle manifest. */
export interface Contract { version?: string; inputs?: Record<string, unknown>; outputs?: Record<string, unknown> }

export interface ContractChange { kind: 'input-removed' | 'input-added-required' | 'input-narrowed' | 'output-removed' | 'output-widened'; name: string }

export interface ContractReport { breaking: boolean; requiresMajor: boolean; changes: ContractChange[]; diagnostics: Diagnostic[] }

export const contractOf = (flow: Pick<Flow, 'version' | 'inputs' | 'outputs'>): Contract => ({ version: flow.version, inputs: flow.inputs, outputs: flow.outputs });

const major = (v: string | undefined): number | undefined => { const m = /^(\d+)\./.exec(v ?? ''); return m ? Number(m[1]) : undefined; };
const requiredFlag = (s: unknown): boolean => typeof s === 'object' && s !== null && (s as { required?: unknown }).required === true;

/** The changes between two contracts that break a consumer. */
export function contractChanges(prev: Contract, next: Contract): ContractChange[] {
  const out: ContractChange[] = [];
  const pi = prev.inputs ?? {}, ni = next.inputs ?? {}, po = prev.outputs ?? {}, no = next.outputs ?? {};
  for (const name of Object.keys(pi)) {
    if (!(name in ni)) out.push({ kind: 'input-removed', name });
    else if (!isSubschema(pi[name], ni[name])) out.push({ kind: 'input-narrowed', name });
  }
  for (const name of Object.keys(ni)) if (!(name in pi) && requiredFlag(ni[name])) out.push({ kind: 'input-added-required', name });
  for (const name of Object.keys(po)) {
    if (!(name in no)) out.push({ kind: 'output-removed', name });
    else if (!isSubschema(no[name], po[name])) out.push({ kind: 'output-widened', name });
  }
  return out;
}

const WHY: Record<ContractChange['kind'], string> = {
  'input-removed': 'was removed', 'input-added-required': 'is new and required', 'input-narrowed': 'accepts fewer values than before',
  'output-removed': 'was removed', 'output-widened': 'can now produce values it did not before, or changed type',
};

/** `infy check --against <prev>`: a breaking change without a major version bump is IF1402. */
export function checkAgainst(prev: Contract, next: Contract): ContractReport {
  const changes = contractChanges(prev, next);
  const breaking = changes.length > 0;
  const bumped = major(next.version) !== undefined && major(prev.version) !== undefined && major(next.version)! > major(prev.version)!;
  const diagnostics: Diagnostic[] = breaking && !bumped ? changes.map((c) => ({
    code: 'IF1402', slug: 'breaking-without-major', severity: 'error' as const, path: `/${c.kind.startsWith('input') ? 'inputs' : 'outputs'}/${c.name}`,
    message: `The ${c.kind.startsWith('input') ? 'input' : 'output'} "${c.name}" ${WHY[c.kind]}, which breaks callers. Bump the major version from ${prev.version ?? 'the previous release'} to ${next.version ?? 'the next one'}.`,
  })) : [];
  return { breaking, requiresMajor: breaking, changes, diagnostics };
}
