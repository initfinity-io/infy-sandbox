// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { flowJsonSchema as flow1Schema } from '@initfinity/flow-schema';

/** Where the hosted schema for flow/1 JSON files lives. */
export const FLOW_SCHEMA_URL = 'https://initfinity.io/schemas/flow.json';

/** The `initfinity.flow/1` JSON schema, published at its stable address. */
export function flowJsonSchema(): Record<string, unknown> {
  return {
    ...(flow1Schema as unknown as Record<string, unknown>),
    $id: FLOW_SCHEMA_URL,
    description: 'An initfinity.flow/1 flow saved as JSON. For version control prefer FDL 1 (.fdl); `initfinity convert` goes both ways.',
  };
}
