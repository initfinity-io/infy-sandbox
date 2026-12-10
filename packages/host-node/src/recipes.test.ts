// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { main as nodeScript } from './recipes/node-script.js';
import { main as customHost } from './recipes/custom-host.js';
import { main as resume } from './recipes/resume.js';

/** The embed recipes run in CI, so the code on the docs pages cannot rot. */
describe('embed recipes', () => {
  it('node script: two nodes, one run', async () => { expect(await nodeScript()).toBe(2); });
  it('custom host: a clock and execute are enough', async () => { expect(await customHost()).toEqual(['a', 'b']); });
  it('resume: a stored run waits, then finishes with the answer', async () => { expect(await resume()).toEqual({ first: 'suspended', second: 'succeeded' }); });
});
