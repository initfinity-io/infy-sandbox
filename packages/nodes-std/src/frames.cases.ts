// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { NodeCases } from './compute.cases.js';

const people = [{ id: 1, name: 'Ada', age: 36, team: 'a', score: '4.5' }, { id: 2, name: 'Bo', age: 29, team: 'b', score: 'x' }, { id: 3, name: 'Cy', age: null, team: 'a', score: '' }, { id: 4, name: 'Di', age: 41, team: 'b', score: '7' }];
const sales = [{ region: 'N', q: 'q1', amt: 10 }, { region: 'N', q: 'q2', amt: 20 }, { region: 'S', q: 'q1', amt: 5 }, { region: 'S', q: 'q1', amt: 7 }];

/** Golden cases for the dataframe nodes. */
export const FRAMES: { [type: string]: NodeCases } = {
  'df.from-json': { outputs: ['out', 'count'], cases: [{ in: { in: [1, 2] } }, { in: { in: '[{"a":1}]' } }, { in: { in: '{"a":1}' } }, { in: { in: 7 } }, { in: {} }] },
  'df.filter': { outputs: ['out', 'count'], cases: [{ in: { in: people }, fields: { column: 'age', operator: '>', value: '30' } }, { in: { in: people }, fields: { column: 'name', operator: 'contains', value: 'i' } }, { in: { in: people }, fields: { column: 'team', operator: '==', value: 'a' } }, { in: { in: people }, fields: { column: 'name', operator: 'starts_with', value: 'B' } }, { in: { in: people }, fields: { column: 'name', operator: 'ends_with', value: 'y' } }, { in: { in: people } }, { in: { in: people }, fields: { column: 'id', operator: '!=', value: '2' } }] },
  'df.sort': { outputs: ['out'], cases: [{ in: { in: people }, fields: { column: 'age' } }, { in: { in: people }, fields: { column: 'name', direction: 'desc' } }, { in: { in: people } }] },
  'df.slice': { outputs: ['out', 'count'], cases: [{ in: { in: people }, fields: { start: 1, end: 3 } }, { in: { in: people } }, { in: { in: people, start: 2 } }] },
  'df.select': { outputs: ['out'], cases: [{ in: { in: people }, fields: { columns: 'id, name' } }, { in: { in: people }, fields: { columns: 'age,team', mode: 'drop' } }, { in: { in: people } }, { in: { in: [1, null, { a: 1 }] }, fields: { columns: 'a' } }] },
  'df.unique': { outputs: ['out', 'count'], cases: [{ in: { in: [{ a: 1 }, { a: 1 }, { a: 2 }] } }, { in: { in: people }, fields: { column: 'team' } }] },
  'df.derive': { outputs: ['out'], cases: [{ in: { in: people }, fields: { column: 'next', left: 'age', operator: '+', right: '1' } }, { in: { in: people }, fields: { column: 'tag', left: 'name', operator: 'concat', right: '!' } }, { in: { in: people }, fields: { column: 'r', left: 'id', operator: '/', right: '0' } }, { in: { in: people }, fields: { column: 'm', left: 'id', operator: '%', right: '2' } }, { in: { in: people }, fields: { column: 'p', left: 'id', operator: '*', right: 'id' } }, { in: { in: [1, { a: 2 }] }, fields: { column: 'z', left: 'a', operator: '-', right: '1' } }] },
  'df.rename': { outputs: ['out'], cases: [{ in: { in: people }, fields: { mapping: 'name:who, age:years' } }, { in: { in: people } }] },
  'df.to-csv': { outputs: ['out'], cases: [{ in: { in: [{ a: 1, b: 'x,y' }, { a: 2, b: 'q"r' }, { a: 3, b: null }] } }, { in: { in: [{ a: 1, b: 2 }] }, fields: { delimiter: ';', header: false } }, { in: { in: [] } }] },
  'df.concat': { outputs: ['out', 'count'], cases: [{ in: { a: [{ x: 1 }], b: [{ y: 2 }] } }, { in: { a: [{ x: 1 }], b: [{ y: 2 }] }, fields: { fill: false } }, { in: { a: [{ x: 1 }] } }] },
  'df.describe': { outputs: ['out', 'rows'], cases: [{ in: { in: people } }, { in: { in: [{ a: 1 }, { a: 'x' }, { b: null }] } }, { in: { in: [] } }] },
  'df.cast': { outputs: ['out', 'failed'], cases: [{ in: { in: people }, fields: { column: 'score', type: 'number' } }, { in: { in: people }, fields: { column: 'score', type: 'integer', onError: 'keep' } }, { in: { in: [{ v: 'yes' }, { v: 0 }, { v: 'maybe' }] }, fields: { column: 'v', type: 'boolean' } }, { in: { in: [{ d: '2024-01-02' }, { d: 'nope' }] }, fields: { column: 'd', type: 'date' } }, { in: { in: [{ v: 1 }] }, fields: { column: 'v', type: 'string' } }] },
  'df.fill-null': { outputs: ['out', 'filled'], cases: [{ in: { in: people }, fields: { column: 'age', value: '0' } }, { in: { in: people }, fields: { column: 'age', mode: 'mean' } }, { in: { in: [{ a: 1 }, { a: null }, { a: 3 }, { a: '' }] }, fields: { column: 'a', mode: 'previous' } }, { in: { in: [{ a: null }, { a: 3 }] }, fields: { mode: 'next' } }, { in: { in: [{ a: null }] }, fields: { value: 'true' } }] },
  'df.groupby': { outputs: ['out', 'groups'], cases: [{ in: { in: sales }, fields: { by: 'region' } }, { in: { in: sales }, fields: { by: 'region', aggregate: 'sum', value: 'amt' } }, { in: { in: sales }, fields: { by: 'region', aggregate: 'mean', value: 'amt' } }, { in: { in: sales }, fields: { by: 'region,q', aggregates: 'count, sum:amt, max:amt, median:amt, distinct:q, first:amt, last:amt' } }, { in: { in: sales }, fields: { aggregate: 'min' } }] },
  'df.join': { outputs: ['out', 'count'], cases: [{ in: { left: [{ id: 1, a: 'x' }, { id: 2, a: 'y' }], right: [{ id: 1, b: 'p' }, { id: 3, b: 'q' }] }, fields: { leftKey: 'id' } }, { in: { left: [{ id: 1, a: 'x' }, { id: 2, a: 'y' }], right: [{ id: 1, b: 'p' }, { id: 3, b: 'q' }] }, fields: { leftKey: 'id', how: 'left' } }, { in: { left: [{ id: 1, a: 'x' }], right: [{ id: 1, a: 'p' }, { id: 3, a: 'q' }] }, fields: { leftKey: 'id', how: 'outer', suffix: '_r' } }, { in: { left: [{ id: 1 }], right: [{ k: 1, v: 2 }] }, fields: { leftKey: 'id', rightKey: 'k', how: 'right' } }] },
  'df.pivot': { outputs: ['out', 'count'], cases: [{ in: { in: sales }, fields: { index: 'region', columns: 'q', values: 'amt' } }, { in: { in: sales }, fields: { index: 'region', columns: 'q', aggregate: 'count' } }, { in: { in: sales }, fields: { index: 'region', columns: 'q', values: 'amt', aggregate: 'mean' } }] },
  'df.unpivot': { outputs: ['out', 'count'], cases: [{ in: { in: [{ id: 1, a: 2, b: 3 }, { id: 2, a: 4, b: 5 }] }, fields: { idColumns: 'id' } }, { in: { in: [{ id: 1, a: 2, b: 3 }] }, fields: { idColumns: 'id', valueColumns: 'a', variableName: 'k', valueName: 'v' } }] },
};

/** Runs that must fail the node (bad input fails the node; there is no `error` output). */
export const FRAME_FAILING: Array<{ type: string; case: { in?: { [p: string]: unknown }; fields?: { [k: string]: unknown } } }> = [
  { type: 'df.cast', case: { in: { in: people } } },
  { type: 'df.from-json', case: { in: { in: '{oops' } } },
  { type: 'df.join', case: { in: { left: [], right: [] } } },
  { type: 'df.rename', case: { in: { in: people }, fields: { mapping: 'bad' } } },
  { type: 'df.pivot', case: { in: { in: sales } } },
  { type: 'df.pivot', case: { in: { in: sales }, fields: { index: 'region', columns: 'q' } } },
];
