// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
export type Severity = 'error' | 'warning' | 'info';

/** A compile or check finding. `code` and `slug` are listed by `infy explain`. */
export interface Diagnostic {
  code: string;
  slug: string;
  severity: Severity;
  message: string;
  /** Node id, edge index or flow-level path the finding is about. */
  node?: string;
  path?: string;
  /** Plain values describing the mismatch, English-free. */
  expected?: unknown;
  found?: unknown;
  /** Ordered, best first. */
  fixes?: Fix[];
}

export interface Fix {
  title: string;
  /** True only when applying the patch cannot change run behavior or widen permissions. */
  safe: boolean;
  /** RFC 6902 patch against the flow JSON; present only when the change is mechanical. */
  patch?: PatchOp[];
}

export type PatchOp =
  | { op: 'add' | 'replace' | 'test'; path: string; value: unknown }
  | { op: 'remove'; path: string }
  | { op: 'move' | 'copy'; from: string; path: string };
