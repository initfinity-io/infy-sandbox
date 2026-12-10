// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { MODULE_LIMITS, MODULE_TYPE, type Diagnostic, type Flow } from '@initfinity/flow-schema';
import { hashJson } from './canonical.js';
import type { NodeManifest, Registry, ResolvedType } from './types.js';

/** What a host needs to run one embedded module: the module text and the needs it declared. The host's `quickjs` impl shape. */
export interface ModuleImpl { executor: 'quickjs'; code: string; needs?: readonly 'net'[] }

const PORT_KINDS = new Set(['any', 'string', 'number', 'boolean', 'json', 'array', 'object', 'blob', 'trigger']);
const FIELD_KINDS = new Set(['string', 'number', 'boolean', 'json', 'select']);
const MAX_TIMEOUT_MS = 60_000;
const KEYS = new Set(['type', 'version', 'inputs', 'outputs', 'config', 'needs', 'timeoutMs']);

const bad = (type: string, message: string): Diagnostic => ({ code: 'IF1003', slug: 'config-schema', severity: 'error', message: `Module ${type}: ${message}`, path: `/modules/${type}/manifest` });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function portProblem(what: string, ports: unknown): string | undefined {
  if (ports === undefined) return undefined;
  if (!isObject(ports)) return `${what} must be an object`;
  for (const [name, p] of Object.entries(ports)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return `${what} port "${name}" is not a plain name`;
    if (!isObject(p) || !PORT_KINDS.has(String(p.kind))) return `${what} port "${name}" has no known kind`;
  }
  return undefined;
}

/** Why a module manifest cannot be used, or undefined. Modules run untrusted: network is the only thing they may ask for, and they never read credentials. */
export function moduleManifestProblem(type: string, m: unknown): string | undefined {
  if (!isObject(m)) return 'the manifest is not an object';
  for (const k of Object.keys(m)) if (!KEYS.has(k)) return `the manifest key "${k}" is not allowed in an embedded module`;
  if (m.type !== type) return `the manifest type must be ${type}`;
  if (!Number.isInteger(m.version) || (m.version as number) < 1) return 'version must be an integer of at least 1';
  const p = portProblem('inputs', m.inputs) ?? portProblem('outputs', m.outputs);
  if (p) return p;
  if (m.config !== undefined) {
    if (!isObject(m.config)) return 'config must be an object';
    for (const [name, f] of Object.entries(m.config)) {
      if (!isObject(f) || !FIELD_KINDS.has(String(f.kind))) return `config field "${name}" has a kind an embedded module cannot use (credentials are never available to it)`;
    }
  }
  if (m.needs !== undefined && (!Array.isArray(m.needs) || m.needs.some((n) => n !== 'net'))) return 'needs may only list "net"';
  if (m.timeoutMs !== undefined && (!Number.isInteger(m.timeoutMs) || (m.timeoutMs as number) < 1 || (m.timeoutMs as number) > MAX_TIMEOUT_MS)) return `timeoutMs must be an integer from 1 to ${MAX_TIMEOUT_MS}`;
  return undefined;
}

/**
 * The node types a flow carries itself (`flow.modules`). They always run in the untrusted executor and sit apart from the
 * host's own types: only ids of the form `custom.<name>` resolve here, so a module can never stand in for `std.*` or `app.*`.
 */
export function moduleLayer(flow: Flow): { registry: Registry; impls: { [type: string]: ModuleImpl }; diagnostics: Diagnostic[] } {
  const byType = new Map<string, ResolvedType>();
  const impls: { [type: string]: ModuleImpl } = {};
  const diagnostics: Diagnostic[] = [];
  const all = Object.entries(flow.modules ?? {});
  const size = (code: unknown): number => (typeof code === 'string' ? new TextEncoder().encode(code).length : 0);
  if (all.length > MODULE_LIMITS.count) diagnostics.push(bad('modules', `a flow can carry up to ${MODULE_LIMITS.count} modules`));
  if (all.reduce((n, [, m]) => n + size(m?.code), 0) > MODULE_LIMITS.totalBytes) diagnostics.push(bad('modules', `modules together are over ${MODULE_LIMITS.totalBytes} bytes`));
  for (const [type, m] of all) {
    if (typeof m?.code !== 'string') { diagnostics.push(bad(type, 'the code must be text')); continue; }
    if (size(m.code) > MODULE_LIMITS.codeBytes) { diagnostics.push(bad(type, `the code is over ${MODULE_LIMITS.codeBytes} bytes`)); continue; }
    if (!MODULE_TYPE.test(type)) { diagnostics.push(bad(type, 'the type must look like custom.<name>')); continue; }
    const problem = moduleManifestProblem(type, m.manifest);
    if (problem) { diagnostics.push(bad(type, problem)); continue; }
    const manifest = m.manifest as unknown as NodeManifest;
    const needs = (manifest.needs ?? []) as readonly 'net'[];
    byType.set(type, { manifest: { ...manifest, inputs: manifest.inputs ?? {}, outputs: manifest.outputs ?? {} }, hash: hashJson({ manifest: m.manifest, code: m.code } as never), executor: 'quickjs', pack: { name: 'custom', version: '0.0.0' } });
    impls[type] = { executor: 'quickjs', code: m.code, ...(needs.length ? { needs } : {}) };
  }
  return { registry: { resolve: (t) => byType.get(t), keys: () => [...byType.keys()] }, impls, diagnostics };
}
