// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { CredentialScheme, FieldType, Json, PortType } from './types.js';

type PortOpts = { optional?: boolean; description?: string };

export const port = {
  any: (o: PortOpts = {}): PortType => ({ kind: 'any', ...o }),
  string: (o: PortOpts = {}): PortType => ({ kind: 'string', ...o }),
  number: (o: PortOpts = {}): PortType => ({ kind: 'number', ...o }),
  boolean: (o: PortOpts = {}): PortType => ({ kind: 'boolean', ...o }),
  json: (o: PortOpts = {}): PortType => ({ kind: 'json', ...o }),
  object: (o: PortOpts = {}): PortType => ({ kind: 'object', ...o }),
  array: (items: PortType = { kind: 'any' }, o: PortOpts = {}): PortType => ({ kind: 'array', items, ...o }),
  /** `mime` is a pattern such as `image/*`; compile rejects an image output wired to an audio input. */
  blob: (mime = '*/*', o: PortOpts = {}): PortType => ({ kind: 'blob', mime, ...o }),
  /** `null` and `false` deliver a skip. */
  trigger: (o: PortOpts = {}): PortType => ({ kind: 'trigger', ...o }),
};

type FieldOpts<T> = { default?: T; optional?: boolean };

export const field = {
  string: (o: FieldOpts<string> = {}): FieldType => ({ kind: 'string', ...o }),
  number: (o: FieldOpts<number> = {}): FieldType => ({ kind: 'number', ...o }),
  boolean: (o: FieldOpts<boolean> = {}): FieldType => ({ kind: 'boolean', ...o }),
  json: (o: FieldOpts<Json> = {}): FieldType => ({ kind: 'json', ...o }),
  select: (options: readonly string[], def?: string, o: { optional?: boolean } = {}): FieldType => ({ kind: 'select', options, default: def, ...o }),
  credential: (o: { optional?: boolean; scheme?: CredentialScheme } = {}): FieldType => ({ kind: 'credential', ...o }),
};
