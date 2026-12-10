// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Json } from './types.js';

/** Throw from a node to fail its activation with a stable code. */
export class NodeError extends Error {
  readonly code: string;
  readonly data?: Json;
  readonly retryable: boolean;
  constructor(code: string, message: string, opts: { data?: Json; retryable?: boolean } = {}) {
    super(message);
    this.name = 'NodeError';
    this.code = code;
    this.data = opts.data;
    this.retryable = opts.retryable ?? false;
  }
}
