// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { checkV1 } from './check-v1.js';
import { findNode } from './commands/nodes.js';
import { TEST_CATALOG } from './testing.js';

describe('a node type that only the app provides', () => {
  it('is reported by check on its line, with no spelling suggestion', async () => {
    const r = await checkV1('#fdl 1\nflow "A"\nshown(app.text)\n', '.fdl', false);
    const d = r.diagnostics.find((x) => x.code === 'IF1001');
    expect(d).toMatchObject({ severity: 'error', nodeId: 'shown', line: 3 });
    expect(d?.message).toContain('available in the Initfinity app');
    expect(d?.message).not.toContain('Did you mean');
  });

  it('is explained by nodes describe', () => {
    expect(() => findNode(TEST_CATALOG, 'app.text')).toThrow(/available in the Initfinity app/);
  });
});
