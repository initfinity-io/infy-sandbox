// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { EXIT_CODES } from './docs.js';
import { RUN_EXIT } from './commands/run.js';

/** The documented exit table must agree with the code. */
describe('generated reference stays honest', () => {
  it('every run outcome exit code is in the documented exit table', () => {
    const documented = EXIT_CODES.map(([n]) => n as number);
    for (const code of Object.values(RUN_EXIT)) expect(documented).toContain(code);
    expect(new Set(documented).size).toBe(documented.length);
  });
});
