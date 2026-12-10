// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/** Value and port types. Every type maps to WIT: string, f64, bool, list, record, option and blob (resource handle). */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** A content-addressed media handle. Ordinary value to the scheduler; bytes never enter events or traces. */
export interface Blob {
  $blob: string;
  mime: string;
  size: number;
}

export type PortKind = 'any' | 'string' | 'number' | 'boolean' | 'json' | 'array' | 'object' | 'blob' | 'trigger';

export interface PortType {
  kind: PortKind;
  /** Arrays: the item type. Ports typed `array` collect one value per inbound edge. */
  items?: PortType;
  /** Blobs: mime pattern such as `image/*`. */
  mime?: string;
  optional?: boolean;
  description?: string;
}

export type Needs = 'net' | 'fs' | 'env' | 'exec' | 'secrets' | 'blob' | 'secrets:raw' | `cap:${string}`;

export type FieldType =
  | { kind: 'string' | 'number' | 'boolean' | 'json'; default?: Json; optional?: boolean }
  | { kind: 'select'; options: readonly string[]; default?: string; optional?: boolean }
  | { kind: 'credential'; scheme?: CredentialScheme; optional?: boolean };

/** How the host places a credential on a request. `bearer` is the default. A `basic` value is `user:password`. */
export type CredentialScheme =
  | { type: 'bearer' }
  | { type: 'basic' }
  | { type: 'header'; name: string }
  | { type: 'query'; name: string }
  /** The credential's value is the whole request URL (a chat webhook URL is itself the secret). The host must still be in the node's `needs.net`. */
  | { type: 'url' };

export interface Credential {
  /** Opaque handle. Pass it to ctx.fetch; node code cannot read the secret. */
  readonly $credential: string;
  /** The scheme declared on the config field; absent means bearer. */
  readonly scheme?: CredentialScheme;
}
