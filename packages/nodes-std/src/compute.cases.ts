// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
/** Golden cases for the data nodes. `in` is what is wired; `fields` is what the node is configured with. */
export interface Case { in?: { [port: string]: unknown }; fields?: { [k: string]: unknown } }
export interface NodeCases { /** Output ports compared against the golden file. */ outputs: string[]; cases: Case[] }

import { FRAMES, FRAME_FAILING } from './frames.cases.js';

const BASE: { [type: string]: NodeCases } = {
  'json.path': { outputs: ['out'], cases: [{ in: { in: { a: { b: 5 } } }, fields: { path: 'a.b' } }, { in: { in: '{"x":[{"id":1},{"id":2}]}' }, fields: { path: 'x.id' } }, { in: { in: { id: 9 } } }, { in: { in: { a: 1 } }, fields: { path: '' } }, { in: { in: { a: null } }, fields: { path: 'a.b' } }, { in: { in: { l: [1, 2] } }, fields: { path: 'l.[*]' } }, { in: { in: 'plain' }, fields: { path: 'x' } }] },
  'object.wrap': { outputs: ['out'], cases: [{ in: { in: 3 } }, { in: { in: 'v' }, fields: { key: 'k' } }, { in: { in: null }, fields: { key: '' } }] },
  'array.join': { outputs: ['out'], cases: [{ in: { in: [1, 'a', null, { n: 2 }] } }, { in: { in: [{ n: 1 }, { n: 2 }, { m: 3 }] }, fields: { delimiter: '-', property: 'n' } }, { in: { in: 'nope' } }, { in: { in: [] } }] },
  'object.merge': { outputs: ['out'], cases: [{ in: { a: { x: 1 }, b: { y: 2 } } }, { in: { a: '{"x":1}', b: 'plain' } }, { in: { b: { y: 2 } } }, { in: { a: 5, b: '7' } }, { in: {} }] },
  compare: { outputs: ['result'], cases: [{ in: { a: 1, b: 2 }, fields: { operator: '<' } }, { in: { a: 2, b: 2 }, fields: { operator: '>=' } }, { in: { a: 'x', b: 'x' } }, { in: { a: 1, b: '1' } }, { in: { a: 1, b: '1' }, fields: { operator: '!=' } }, { in: { a: 3, b: 2 }, fields: { operator: '<=' } }, { in: { a: 3, b: 2 }, fields: { operator: '>' } }] },
  logic: { outputs: ['result'], cases: [{ in: { a: true, b: false }, fields: { operator: 'or' } }, { in: { a: true, b: true } }, { in: { a: 0 }, fields: { operator: 'not' } }, { in: { a: 1, b: 1 }, fields: { operator: 'nand' } }, { in: { a: 0, b: 0 }, fields: { operator: 'nor' } }, { in: { a: 1, b: 0 }, fields: { operator: 'xor' } }, { in: { a: 1, b: 1 }, fields: { operator: 'xnor' } }] },
  'csv.parse': { outputs: ['out', 'headers', 'count'], cases: [{ in: { in: 'a,b\n1,2\n"x,y",3' } }, { in: { in: 'a;b\n1;2' }, fields: { delimiter: ';', header: false } }, { in: { in: '' } }, { in: { in: 'a,b\r\n1\r\n\r\n2,3,4' } }] },
  'regex.match': { outputs: ['matches', 'matchDetails', 'first', 'count', 'test'], cases: [{ in: { in: 'a1 b22 c333' } }, { in: { in: 'x' } }, { in: { in: 'k=v j=w' }, fields: { pattern: '(?<k>\\w)=(\\w)', flags: 'g' } }, { in: { in: 'Ab' }, fields: { pattern: 'a', flags: 'i' } }] },
  'regex.replace': { outputs: ['out'], cases: [{ in: { in: 'a   b  c' } }, { in: { in: 'a-b' }, fields: { pattern: '-', replacement: '+', flags: 'g' } }, { in: { in: 'a-b-c' }, fields: { pattern: '-', replacement: '', flags: '' } }] },
  'object.entries': { outputs: ['keys', 'values', 'entries', 'size'], cases: [{ in: { in: { a: 1, b: 2 } } }, { in: { in: '{"z":0}' } }, { in: { in: 'bad' } }, { in: { in: {} } }] },
  'array.filter': { outputs: ['out'], cases: [{ in: { in: [{ active: true }, { active: false }, null] } }, { in: { in: [{ k: 'a' }, { k: 'b' }] }, fields: { property: 'k', value: 'b' } }, { in: { in: 'x' } }] },
  'array.edit': { outputs: ['out', 'removed', 'length'], cases: [{ in: { in: [1, 2], item: 3 } }, { in: { in: [1, 2] }, fields: { operation: 'pop' } }, { in: { in: [1, 2], item: [8, 9] }, fields: { operation: 'unshift' } }, { in: { in: [1, 2] }, fields: { operation: 'shift' } }, { in: { in: [] }, fields: { operation: 'pop' } }, { in: { in: [1] } }] },
  'text.transform': { outputs: ['out'], cases: ['upper', 'lower', 'trim', 'len', 'capitalize', 'title-case', 'kebab-case', 'snake-case', 'camel-case', 'slugify', 'reverse', 'url-encode', 'base64-encode', 'hex-encode'].map((op) => ({ in: { in: '  Héllo wörld_fooBar 1  ' }, fields: { op } })).concat([{ in: { in: 'SGVsbG8=' }, fields: { op: 'base64-decode' } }, { in: { in: '48656c6c6f' }, fields: { op: 'hex-decode' } }, { in: { in: 'a%20b' }, fields: { op: 'url-decode' } }, { in: { in: 'abcdef' }, fields: { op: 'truncate', arg: '3' } }, { in: { in: 'abcdef' }, fields: { op: 'truncate', arg: 'x' } }, { in: { in: 'a|b' }, fields: { op: 'split', arg: '|' } }, { in: { in: 'a,b' }, fields: { op: 'split' } }, { in: { in: 12 } }, { in: {} }] as never) },
  'url.parse': { outputs: ['out', 'params', 'pathname', 'hash'], cases: [{ in: { url: 'https://x.io/p/q?a=1&b=2#h' } }, { in: { url: 'https://x.io/p?a=1&b=2' }, fields: { key: 'b' } }, { in: { url: 'https://x.io/p?a=1' }, fields: { key: 'zz' } }] },
};

export const GOLDEN: { [type: string]: NodeCases } = { ...BASE, ...FRAMES };

/** Runs that must fail the node (bad input fails the node; there is no `error` output). */
export const FAILING: Array<{ type: string; case: Case }> = [
  ...FRAME_FAILING,
  { type: 'regex.match', case: { in: { in: 'x' }, fields: { pattern: '(' } } },
  { type: 'regex.replace', case: { in: { in: 'x' }, fields: { pattern: '(' } } },
  { type: 'text.transform', case: { in: { in: 'xyz' }, fields: { op: 'hex-decode' } } },
  { type: 'url.parse', case: { in: { url: 'not a url' } } },
];
