// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Standalone on purpose: the root vite.config.ts pulls in the app's Pyodide and
// asset plugins, which fail when vitest is run from a workspace package.
export default defineConfig({
  // Test node types, read from the runtime's source: they are not part of any published package.
  resolve: { alias: { '@initfinity/runtime-testing': fileURLToPath(new URL('../runtime/src/testing/plan-fixtures.ts', import.meta.url)) } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
