// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { checkRunInputs, checkValue } from './input-check.js';

describe('checkValue', () => {
  it('accepts matching values and reports type, enum and bounds', () => {
    expect(checkValue({ type: 'string', enum: ['a', 'b'] }, 'a')).toEqual([]);
    expect(checkValue({ type: 'integer' }, 1.5, 'n')).toEqual(['n: expected integer, got number']);
    expect(checkValue({ type: ['string', 'null'] }, null)).toEqual([]);
    expect(checkValue({ type: 'number', minimum: 1, maximum: 3 }, 9)).toEqual(['$: above the maximum 3']);
    expect(checkValue({ enum: [1, 2] }, 3)).toHaveLength(1);
  });
  it('walks objects and arrays and ignores keywords it does not know', () => {
    const s = { type: 'object', required: ['id'], properties: { id: { type: 'string' }, tags: { type: 'array', items: { type: 'string' }, maxItems: 2 } }, additionalProperties: false, $comment: 'x', format: 'uri' };
    expect(checkValue(s, { id: 'a', tags: ['x'] })).toEqual([]);
    expect(checkValue(s, { tags: ['x', 2, 'z'], extra: 1 }).sort()).toEqual(['$.extra: not allowed', '$.id: required', '$.tags: more than 2 items', '$.tags[1]: expected string, got integer'].sort());
    expect(checkValue(false, 1)).toHaveLength(1);
  });
});

describe('checkRunInputs', () => {
  it('names undeclared inputs and bad values', () => {
    expect(checkRunInputs({ n: { type: 'number' } }, { n: 'x', m: 1 })).toEqual(['n: expected number, got string', 'm: the flow does not declare this input']);
    expect(checkRunInputs(undefined, {})).toEqual([]);
  });
});
