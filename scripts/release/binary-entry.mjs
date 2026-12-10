// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Entry point compiled into the single-file binaries. A binary has no node_modules, so the node catalogs are
// embedded here and the CLI finds them through a global instead of resolving @initfinity/catalog.
import en from '../../packages/catalog/data/catalog.json' with { type: 'json' };
import de from '../../packages/catalog/data/catalog.de.json' with { type: 'json' };
import { main } from '../../packages/cli/dist/bundle/main.js';

globalThis.__INITFINITY_CATALOGS__ = { en, de };
process.exitCode = await main(process.argv.slice(2));
