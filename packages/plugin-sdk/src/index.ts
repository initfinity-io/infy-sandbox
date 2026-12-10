// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { PluginModule } from './types.js';

export * from './types.js';

/** Identity helper that type-checks a plugin: `export default definePlugin({ manifest, register })`. */
export function definePlugin<T extends PluginModule>(plugin: T): T {
  return plugin;
}

/** The loader reads named exports, so spread a definition into them: `export const { manifest, register, dispose } = plugin`. */
export const PLUGIN_API_VERSION = '0.1.0';
export * from './package.js';
export * from './data-package.js';
export * from './revocation.js';
