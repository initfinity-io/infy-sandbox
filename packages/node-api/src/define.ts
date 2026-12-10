// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Ctx } from './ctx.js';
import type { Blob, FieldType, Json, Needs, PortType } from './types.js';

export type PortMap = Record<string, PortType>;
export type FieldMap = Record<string, FieldType>;
export type Values = Record<string, Json | Blob | undefined>;

export type Sink = 'exec' | 'fs.write' | 'net';

export interface NodeDefinition<I extends PortMap = PortMap, O extends PortMap = PortMap, C extends FieldMap = FieldMap> {
  /** Unique within a pack. Packs namespace it as `<pack>.<type>`. */
  type: string;
  /** Integer, starts at 1. Bump it when `config` changes and add a `migrate` step. */
  version: number;
  inputs: I;
  outputs: O;
  config?: C;
  needs?: readonly Needs[];
  /** Per-activation timeout; the host cap wins. */
  timeoutMs?: number;
  stream?: boolean;
  suspends?: boolean;
  /** Sinks a tainted input must be cleared for. */
  sinks?: readonly Sink[];
  /** Opt in to the result cache. Never with `now` or `random`. */
  cacheable?: { effects: 'none' | 'fetch'; ttlSec?: number };
  /** Pure config migrations, keyed by the version they upgrade from. */
  migrate?: Record<number, (config: Record<string, Json>) => Record<string, Json>>;
  run(inputs: Values, ctx: Ctx): Promise<Values> | Values;
}

/** Identity helper that fixes the shape of a node module. The runtime reads the default export. */
export function defineNode<I extends PortMap, O extends PortMap, C extends FieldMap = FieldMap>(def: NodeDefinition<I, O, C>): NodeDefinition<I, O, C> {
  if (!Number.isInteger(def.version) || def.version < 1) throw new TypeError(`defineNode(${def.type}): version must be an integer of at least 1`);
  if (def.cacheable && (def.needs ?? []).some((n) => n === 'secrets:raw')) throw new TypeError(`defineNode(${def.type}): a cacheable node cannot use secrets:raw`);
  return def;
}
