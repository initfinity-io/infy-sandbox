// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { decodeFlowFlob, encodeFlowFlob, parseFlowFdl } from '@initfinity/fdl';
import { checkV1 } from './check-v1.js';

const root = fileURLToPath(new URL('../../../examples/', import.meta.url));
const dir = (d: string) => readdirSync(root + d).filter((f) => f.endsWith('.fdl')).sort();
const update = process.env.UPDATE_EXAMPLES === '1';

describe.skipIf(!existsSync(root))('examples', () => {
  const flows = existsSync(root) ? dir('flows') : [];
  it('has the samples the README lists', () => {
    expect(flows).toEqual(['approval.fdl', 'branch.fdl', 'double.fdl', 'fetch.fdl', 'greeting.fdl', 'hello.fdl', 'sum.fdl']);
  });
  it.each(flows)('%s: the JSON and FLOB hold the same flow as the FDL, and it checks clean', async (file) => {
    const name = file.replace(/\.fdl$/, '');
    const text = readFileSync(`${root}flows/${file}`, 'utf8');
    const parsed = parseFlowFdl(text);
    expect(parsed.diagnostics).toEqual([]);
    const json = JSON.stringify(parsed.flow, null, 2) + '\n';
    const flob = await encodeFlowFlob(parsed.flow as never);
    if (update) { writeFileSync(`${root}flows/${name}.json`, json); writeFileSync(`${root}flows/${name}.flob`, flob); }
    expect(readFileSync(`${root}flows/${name}.json`, 'utf8'), 'run UPDATE_EXAMPLES=1 to regenerate').toBe(json);
    expect(new Uint8Array(readFileSync(`${root}flows/${name}.flob`)), 'run UPDATE_EXAMPLES=1 to regenerate').toEqual(flob);
    expect(await decodeFlowFlob(flob)).toEqual(parsed.flow);
    const checked = await checkV1(text, '.fdl', false);
    expect(checked.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });
  it.each([['type-mismatch.fdl', 'IF1006'], ['unknown-node.fdl', 'IF1001'], ['syntax.fdl', 'unterminated-string']])('invalid/%s gives %s', async (file, code) => {
    const checked = await checkV1(readFileSync(`${root}invalid/${file}`, 'utf8'), '.fdl', false);
    expect(checked.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toContain(code);
  });
});
