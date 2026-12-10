// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { lintNodeSource } from './packlint.js';

/** `determinism/module-state-lint`: the corpus flow names the node, the source below is what `pack test` scans. */
const codes = (src: string) => lintNodeSource(src).map((d) => d.code);

describe('pack lint', () => {
  it('module-level mutable state is IF1404 with a line', () => {
    const d = lintNodeSource(`import x from 'y';\nlet count = 0;\nexport default defineNode({ run() { count++; } });`);
    expect(d).toMatchObject([{ code: 'IF1404', severity: 'error', path: 'node.js:2' }]);
  });
  it('flags var, empty containers and Map or Set, but not literals, functions or state inside run', () => {
    expect(codes('var a = 1;')).toEqual(['IF1404']);
    expect(codes('const seen = new Map();')).toEqual(['IF1404']);
    expect(codes('const acc = [];')).toEqual(['IF1404']);
    expect(codes('const TABLE = { a: 1, b: 2 };\nconst N = 3;\nconst f = () => 1;\nexport default { run() { let x = 0; const m = new Map(); return { x }; } };')).toEqual([]);
  });
  it('flags the globals the untrusted executor removes', () => {
    expect(codes('export default { run() { return Date.now(); } };')).toEqual(['IF1404']);
    expect(codes('export default { run() { return Math.random() + fetch("x"); } };').length).toBe(2);
    expect(codes('export default { run() { return new Date(5).getTime(); } };')).toEqual([]);
  });
  it('ignores comments and strings', () => {
    expect(codes('// let x = 1;\n/* var y; */\nexport default { run() { return "let z = Date.now()"; } };')).toEqual([]);
  });
});
