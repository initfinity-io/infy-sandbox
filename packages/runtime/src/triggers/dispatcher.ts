// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, FlowTrigger } from '@initfinity/flow-schema';
import type { Json } from '../events/index.js';

/** Applies each trigger's concurrency policy to a stream of fires. The reducer never sees a fire that did not start a run. */
export type FireDecision =
  | { decision: 'started' | 'canceledOldest' | 'queued' | 'deduped'; trigger: string }
  | { decision: 'dropped'; trigger: string; reason: 'overflow' | 'queue-full' };

/** A started run: `cancel` stops it, `done` settles when it has finished for any reason. */
export interface StartedRun { cancel(): void; done: Promise<unknown> }

export interface DispatcherOptions {
  triggers: readonly FlowTrigger[];
  /** Most runs this host runs at once for one trigger. */
  hostRunCap?: number;
  now(): number;
  /** Starts a run for an accepted fire. */
  start(trigger: FlowTrigger, payload: Json): StartedRun;
}

export const DEFAULT_HOST_RUN_CAP = 8;
export const DEFAULT_QUEUE_DEPTH = 100;
const DEFAULT_TTL_SEC = 86_400;

/** `$.a.b` into a payload; undefined when the path is not there. */
const read = (payload: Json, path: string): Json | undefined => {
  let v: Json | undefined = payload;
  for (const k of path.replace(/^\$\.?/, '').split('.').filter(Boolean)) v = v !== null && typeof v === 'object' ? (v as Record<string, Json>)[k] : undefined;
  return v;
};

/** Flow inputs from a trigger payload: each `input` entry names a flow input and a `$.path` into the payload. */
export function mapTriggerInput(t: Pick<FlowTrigger, 'input'>, payload: Json): { [name: string]: Json } {
  const out: { [name: string]: Json } = {};
  for (const [name, path] of Object.entries(t.input ?? {})) {
    const v = read(payload, path);
    if (v !== undefined) out[name] = v;
  }
  return out;
}

interface Slot { run: StartedRun }
interface Lane { active: Slot[]; queue: Json[]; seen: Map<string, number> }

export interface Dispatcher {
  fire(triggerId: string, payload: Json): FireDecision;
  /** The `max` this trigger really gets after the host cap. */
  effectiveMax(triggerId: string): number;
  /** IF1312 for each policy above the host cap. */
  diagnostics: Diagnostic[];
}

export function createDispatcher(o: DispatcherOptions): Dispatcher {
  const cap = o.hostRunCap ?? DEFAULT_HOST_RUN_CAP;
  const byId = new Map(o.triggers.map((t) => [t.id, t]));
  const lanes = new Map<string, Lane>(o.triggers.map((t) => [t.id, { active: [], queue: [], seen: new Map() }]));
  const max = (t: FlowTrigger): number => Math.min(t.concurrency?.max ?? cap, cap);
  const diagnostics: Diagnostic[] = o.triggers.filter((t) => (t.concurrency?.max ?? 0) > cap).map((t) => ({
    code: 'IF1312', slug: 'concurrency-above-host-cap', severity: 'warning', node: t.id,
    message: `Trigger ${t.id} asks for ${t.concurrency!.max} concurrent runs; this host allows ${cap}.`, expected: { max: cap }, found: { max: t.concurrency!.max },
  }));

  const launch = (t: FlowTrigger, lane: Lane, payload: Json): void => {
    const slot: Slot = { run: o.start(t, payload) };
    lane.active.push(slot);
    const release = () => {
      lane.active = lane.active.filter((s) => s !== slot);
      const next = lane.queue.shift();
      if (next !== undefined && lane.active.length < max(t)) launch(t, lane, next);
    };
    slot.run.done.then(release, release);
  };

  return {
    diagnostics,
    effectiveMax: (id) => max(byId.get(id)!),
    fire(id, payload) {
      const t = byId.get(id);
      if (!t) throw new Error(`Unknown trigger ${id}`);
      const lane = lanes.get(id)!;
      // Idempotency is checked before concurrency.
      let key: string | undefined;
      if (t.idempotency) {
        const k = read(payload, t.idempotency.key);
        if (k !== undefined) {
          key = JSON.stringify(k);
          const until = lane.seen.get(key);
          if (until !== undefined && until > o.now()) return { decision: 'deduped', trigger: id };
        }
      }
      const remember = () => { if (key !== undefined) lane.seen.set(key, o.now() + (t.idempotency!.ttlSec ?? DEFAULT_TTL_SEC) * 1000); };
      if (lane.active.length < max(t)) { remember(); launch(t, lane, payload); return { decision: 'started', trigger: id }; }
      const overflow = t.concurrency?.overflow ?? 'queue';
      if (overflow === 'drop') return { decision: 'dropped', trigger: id, reason: 'overflow' };
      if (overflow === 'cancel-oldest') {
        remember();
        lane.active[0]!.run.cancel();
        // The canceled run frees its slot when its `done` settles; the new run starts now so the fire is not lost.
        launch(t, lane, payload);
        return { decision: 'canceledOldest', trigger: id };
      }
      if (lane.queue.length >= (t.concurrency?.queueDepth ?? DEFAULT_QUEUE_DEPTH)) return { decision: 'dropped', trigger: id, reason: 'queue-full' };
      remember();
      lane.queue.push(payload);
      return { decision: 'queued', trigger: id };
    },
  };
}
