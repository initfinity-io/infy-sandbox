// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC

/** A host-side refusal. The driver turns `slug` into the node's error and the code from the table. */
export class CapError extends Error {
  constructor(
    public slug: 'permission-denied' | 'egress-blocked' | 'credential-unavailable' | 'mcp-not-approved' | 'remote-host-not-granted',
    message: string,
    /** What would allow it, in the host's own terms: `fs`, `env`, `exec`, `code` or `cap:<name>`. Each host says how to grant it (a flag, a setting, a button). */
    public grant?: string,
  ) {
    super(message);
  }
}
