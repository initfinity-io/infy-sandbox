// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, type Json } from '@initfinity/node-api';

/** What the host provides behind `ctx.cap('remote')`: submit once, poll the recorded job, return the outputs. */
export interface RemoteCapability {
  call(req: { adapter: string; endpoint: string; request: Json; timeoutSec: number }): Promise<{ [port: string]: Json }>;
}

declare module '@initfinity/node-api' {
  interface Capabilities { remote: RemoteCapability }
}

/** Runs work on external compute through an adapter. The job's result object supplies the output ports. */
export const remoteCall = defineNode({
  type: 'remote.call', version: 1, needs: ['cap:remote'],
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.any() },
  config: { adapter: field.string(), endpoint: field.string(), request: field.json({ optional: true }), timeoutSec: field.number({ default: 600 }) },
  run: async (_i, ctx) => (await ctx.cap('remote').call({
    adapter: String(ctx.config.adapter), endpoint: String(ctx.config.endpoint),
    request: (ctx.config.request ?? {}) as Json, timeoutSec: Number(ctx.config.timeoutSec ?? 600),
  })) as never,
});
