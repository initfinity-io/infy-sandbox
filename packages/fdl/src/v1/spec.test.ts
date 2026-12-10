// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { FLOW_FDL_EXAMPLES, flowFdlExamplesForPrompt, parseFlowFdl } from './index.js';

describe('FDL 1 teaching examples', () => {
  it.each(FLOW_FDL_EXAMPLES.map((e) => [e.id, e.fdl]))('%s parses strictly with no diagnostics', (_id, fdl) => {
    const r = parseFlowFdl(fdl, { strict: true });
    expect(r.diagnostics).toEqual([]);
    expect(r.flow.nodes.length).toBeGreaterThan(0);
  });

  it('wraps each example in fdl tags and filters by id', () => {
    const text = flowFdlExamplesForPrompt(['branch']);
    expect(text).toContain('<fdl>');
    expect(text).not.toContain('Ticker');
  });
});
