// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { writeFileSync } from 'node:fs';
import { render } from './render.mjs';

writeFileSync(new URL('../src/schema.ts', import.meta.url), await render());
console.log('wrote src/schema.ts');
