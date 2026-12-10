// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Writes flow.schema.json from the compiled schema constant. Run after `pnpm build`.
import { writeFileSync } from 'node:fs';
import { flowJsonSchema } from '../dist/index.js';
writeFileSync(new URL('../flow.schema.json', import.meta.url), JSON.stringify(flowJsonSchema, null, 2) + '\n');
