// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { FieldType, PortType } from '@initfinity/node-api';
import { subflowPorts } from '../plan/index.js';
import type { NodeManifest, Registry, ResolvedType } from '../plan/index.js';

const any: PortType = { kind: 'any', optional: true };
const arr: PortType = { kind: 'array', items: any };
const ports = (...names: string[]): Record<string, PortType> => Object.fromEntries(names.map((n) => [n, any]));
/** `name` is free-form json; `name:number` is a number field. All optional. */
const json = (...keys: string[]): Record<string, FieldType> =>
  Object.fromEntries(keys.map((k) => {
    const [name, kind] = k.split(':');
    return [name!, { kind: kind ?? 'json', optional: true } as FieldType];
  }));

const blob = (mime: string): PortType => ({ kind: 'blob', mime });

interface Spec { inputs?: Record<string, PortType>; outputs?: Record<string, PortType>; config?: string[]; stream?: boolean; needs?: NodeManifest['needs']; cacheable?: NodeManifest['cacheable']; subflow?: boolean; effects?: string[]; sinks?: NodeManifest['sinks'] }

const SPECS: Record<string, Spec> = {
  'const': { outputs: ports('out'), config: ['value'] },
  'add': { inputs: ports('in'), outputs: ports('out'), config: ['by:number'] },
  'sum': { inputs: { items: arr }, outputs: ports('out') },
  'merge': { inputs: { items: arr }, outputs: ports('out') },
  'if': { inputs: ports('in'), outputs: ports('then', 'else'), config: ['test', 'than'] },
  'lt': { inputs: ports('in'), outputs: ports('again', 'done'), config: ['n:number'] },
  'step': { inputs: ports('init', 'loop'), outputs: ports('out') },
  'inc': { inputs: ports('in'), outputs: ports('out') },
  'stream': { outputs: ports('out'), config: ['final', 'items', 'hold', 'failAfter', 'maxConcurrentWaves'], stream: true },
  'ask': { inputs: ports('in'), outputs: ports('out') },
  'now': { outputs: ports('out') },
  'tick': { inputs: ports('in'), outputs: ports('out') },
  'setstate': { inputs: ports('in'), outputs: ports('out'), config: ['key'] },
  'getstate': { inputs: ports('after'), outputs: ports('out'), config: ['key'] },
  'random': { outputs: ports('out') },
  'flaky': { inputs: ports('in'), outputs: ports('out') },
  'approve': { inputs: ports('in'), outputs: ports('approved', 'rejected', 'timeout'), config: ['title', 'body', 'options', 'timeoutSec:number'] },
  'failn': { outputs: ports('out'), config: ['code', 'times:number'] },
  'hang': { inputs: ports('in'), outputs: ports('out'), config: ['completeOnAttempt:number', 'completeAfterMs:number', 'releaseAfterMs:number', 'ignoreSignal'] },
  'clock': { outputs: ports('out') },
  'rand': { outputs: ports('out') },
  'date': { outputs: ports('out'), config: ['ms:number', 'method'] },
  'timer': { outputs: ports('out') },
  'globals': { outputs: ports('out') },
  'leak': { outputs: ports('out'), config: ['kind'] },
  'escape': { outputs: ports('out') },
  'pass': { inputs: ports('in'), outputs: ports('out') },
  'fetch': { outputs: ports('out'), config: ['url'], needs: ['net'], cacheable: { effects: 'fetch' } },
  'sub': { config: ['flow', 'ref'], subflow: true },
  'llm': { inputs: ports('prompt'), outputs: ports('text'), config: ['text'], effects: ['llm'] },
  'exec': { inputs: ports('cmd'), outputs: ports('out'), needs: ['exec'], sinks: ['exec'] },
  'cacheable': { inputs: ports('in'), outputs: ports('out'), config: ['by:number'], cacheable: { effects: 'none' } },
  'secretfetch': { inputs: ports('in'), outputs: ports('out'), config: ['url', 'credential:credential'], needs: ['net', 'secrets'], cacheable: { effects: 'fetch' } },
  'blob': { outputs: ports('out'), config: ['bytes', 'fill', 'mime'] },
  'blobuse': { inputs: ports('in'), outputs: ports('out'), config: ['accepts'] },
  'progress': { inputs: ports('in'), outputs: ports('out'), config: ['calls:number', 'overMs:number', 'previews:number'] },
  'big': { outputs: ports('out'), config: ['bytes:number', 'fill'] },
  'warn': { outputs: ports('out', 'error') },
  'fail': { inputs: ports('in'), outputs: ports('out', 'error'), config: ['code', 'message', 'throwPlain'] },
};

/** Manifests for the corpus fixture pack (`t.*`), enough for compile; the runner supplies behavior. */
export function fixtureRegistry(extra: Record<string, ResolvedType> = {}): Registry {
  return {
    resolve(type) {
      if (extra[type]) return extra[type];
      const name = type.startsWith('t.') ? type.slice(2) : undefined;
      const spec = name ? SPECS[name] : undefined;
      if (!spec) return undefined;
      const manifest: NodeManifest = { type, version: 1, inputs: spec.inputs ?? {}, outputs: spec.outputs ?? {}, config: json(...(spec.config ?? [])), needs: spec.needs, stream: spec.stream, cacheable: spec.cacheable, sinks: spec.sinks };
      const ports = name === 'blob' ? (c: Record<string, unknown>) => ({ outputs: { out: blob(String(c.mime)) } }) : name === 'blobuse' ? (c: Record<string, unknown>) => ({ inputs: { in: blob(String(c.accepts)) } }) : undefined;
      return { manifest, effects: spec.effects, subflow: spec.subflow, ports: spec.subflow ? subflowPorts : ports, hash: `sha256:fixture-${type}`, executor: 'quickjs' };
    },
  };
}
