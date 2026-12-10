// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Json } from '@initfinity/node-api';

const MAX_FORMULA = 2000;

type Evaluate = (text: string, scope: Record<string, unknown>) => unknown;
const refuse = (name: string) => () => { throw new Error(`Function ${name} is disabled in formulas.`); };

/**
 * mathjs with the functions that can reach outside an expression turned off, as its security notes advise for untrusted input:
 * no `import`, `createUnit`, `evaluate`, `parse`, `simplify`, `derivative` or `resolve` inside a formula.
 * Built on first use, not at import: creating the full function set costs about 80 ms, and a hosted worker pays that on every cold start otherwise.
 */
let evaluator: Promise<Evaluate> | undefined;
function loadEvaluator(): Promise<Evaluate> {
  return evaluator ??= import('mathjs').then(({ all, create }) => {
    const math = create(all);
    const evaluate = math.evaluate.bind(math) as Evaluate;
    math.import({ import: refuse('import'), createUnit: refuse('createUnit'), reviver: refuse('reviver'), evaluate: refuse('evaluate'), parse: refuse('parse'), simplify: refuse('simplify'), derivative: refuse('derivative'), resolve: refuse('resolve') }, { override: true });
    return evaluate;
  });
}

/** A formula result as JSON: matrices become lists, and numbers with a unit, complex or exact values become their text. */
function toJson(v: unknown): Json {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean' || typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(toJson);
  if (typeof v === 'object' && typeof (v as { toArray?: unknown }).toArray === 'function') return toJson((v as { toArray(): unknown }).toArray());
  return String(v);
}

/** Evaluates a formula over `a`, `b`, `c` and `d` (0 when not wired) with the mathjs expression language. A formula that does not parse or run fails the node. */
export const mathExpr = defineNode({
  type: 'math.expr', version: 1,
  inputs: { a: port.any({ optional: true }), b: port.any({ optional: true }), c: port.any({ optional: true }), d: port.any({ optional: true }) },
  outputs: { out: port.any() },
  config: { formula: field.string({ default: 'a + b + c + d' }) },
  run: async ({ a, b, c, d }, ctx) => {
    const text = typeof ctx.config.formula === 'string' && ctx.config.formula.trim() ? ctx.config.formula : 'a + b + c + d';
    if (text.length > MAX_FORMULA) throw new NodeError('bad-formula', `The formula is longer than ${MAX_FORMULA} characters.`);
    const scope = { a: a ?? 0, b: b ?? 0, c: c ?? 0, d: d ?? 0 };
    try { return { out: toJson((await loadEvaluator())(text, scope)) }; } catch (e) { throw new NodeError('bad-formula', e instanceof Error ? e.message : 'The formula could not be evaluated.'); }
  },
});
