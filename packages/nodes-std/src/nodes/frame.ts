// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Ctx, FieldType, Json } from '@initfinity/node-api';

/**
 * The inputs object the dataframe bodies expect: configured fields (with their defaults, which the host does not apply),
 * then wired values on top. Unwired and null ports are left out, so the body sees them as `undefined`.
 */
export function frame(ctx: Ctx, ports: { [k: string]: Json | undefined }, config: { [k: string]: FieldType }, body: (inputs: { [k: string]: unknown }) => { [k: string]: Json | undefined }): { [k: string]: Json | undefined } {
  const inputs: { [k: string]: unknown } = {};
  for (const [k, f] of Object.entries(config)) if ('default' in f && f.default !== undefined) inputs[k] = f.default;
  Object.assign(inputs, ctx.config);
  for (const [k, v] of Object.entries(ports)) if (v !== undefined && v !== null) inputs[k] = v;
  return body(inputs);
}
