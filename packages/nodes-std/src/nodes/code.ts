// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type PortType } from '@initfinity/node-api';

/** Manifest of `std.code`. It never runs inline: the host runs `CODE_SOURCE` in the QuickJS sandbox. */
export const codeNode = defineNode({
  type: 'code', version: 1, inputs: { in: port.any({ optional: true }) }, outputs: { out: port.any() },
  config: { source: field.string({ default: 'return inputs.in;' }), inputs: field.json({ optional: true }), outputs: field.json({ optional: true }) },
  run: () => { throw new NodeError('executor-unavailable', 'std.code runs in the sandbox only.'); },
});

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,15}$/;
const KINDS = ['any', 'string', 'number', 'boolean', 'object', 'array', 'json'] as const;
type Kind = (typeof KINDS)[number];

/** Parse `name` or `name:type` entries. Undefined when the list is absent, empty, or has a bad, reserved, repeated name or an unknown type. */
export function declaredPorts(value: unknown): Array<{ name: string; kind: Kind }> | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const seen = new Set<string>();
  const out: Array<{ name: string; kind: Kind }> = [];
  for (const entry of value) {
    if (typeof entry !== 'string') return undefined;
    const [name = '', kind = 'any', ...rest] = entry.split(':');
    if (rest.length > 0 || !NAME.test(name) || name === 'in' || name === 'out' || seen.has(name) || !(KINDS as readonly string[]).includes(kind)) return undefined;
    seen.add(name);
    out.push({ name, kind: kind as Kind });
  }
  return out;
}

/** The port names a `std.code` config declares, or undefined when it declares none or declares them wrongly (the node then fails when it runs). */
export function declaredNames(value: unknown): string[] | undefined {
  return declaredPorts(value)?.map((p) => p.name);
}

const typed = (kind: Kind, optional: boolean): PortType => (kind === 'array' ? port.array(port.any(), optional ? { optional } : {}) : port[kind](optional ? { optional } : {}));

/** Ports that depend on config: declared inputs replace `in`, declared outputs replace `out`. An entry may carry a type, as `count:number`. */
export function codePorts(config: { [key: string]: unknown }): { inputs?: { [name: string]: PortType }; outputs?: { [name: string]: PortType } } {
  const ins = declaredPorts(config.inputs);
  const outs = declaredPorts(config.outputs);
  return {
    ...(ins ? { inputs: Object.fromEntries(ins.map((p) => [p.name, typed(p.kind, true)])) } : {}),
    ...(outs ? { outputs: Object.fromEntries(outs.map((p) => [p.name, typed(p.kind, false)])) } : {}),
  };
}

/**
 * The module the sandbox runs for every `std.code` node. `source` is the body of an async function with `inputs`
 * and `ctx` in scope. Without declared outputs the return value is the `out` port. With `outputs: [...]` it must
 * return an object: an undeclared key fails the node, a declared key it leaves out is null. Declared names are
 * checked again here, because a bad list leaves the default ports in place at compile time.
 */
export const CODE_SOURCE = `const AsyncFunction = (async function () {}).constructor;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,15}$/;
const KINDS = ['any', 'string', 'number', 'boolean', 'object', 'array', 'json'];
const names = (what, v) => {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) throw new Error(what + ' must be a list of names');
  if (v.length === 0) return null;
  const seen = new Set();
  const list = [];
  for (const e of v) {
    const parts = typeof e === 'string' ? e.split(':') : [];
    const n = parts[0], k = parts[1] === undefined ? 'any' : parts[1];
    if (parts.length > 2 || !NAME.test(n || '') || n === 'in' || n === 'out' || seen.has(n) || !KINDS.includes(k)) throw new Error(what + ' has a bad or repeated name or type: ' + String(e));
    seen.add(n);
    list.push({ name: n, kind: k });
  }
  return list;
};
const matches = (kind, v) => kind === 'any' || kind === 'json' || (kind === 'array' ? Array.isArray(v) : kind === 'object' ? v !== null && typeof v === 'object' && !Array.isArray(v) : typeof v === kind);
export default {
  async run(inputs, ctx) {
    names('inputs', ctx.config.inputs);
    const outs = names('outputs', ctx.config.outputs);
    const fn = new AsyncFunction('inputs', 'ctx', String(ctx.config.source ?? ''));
    const r = await fn(inputs, ctx);
    if (!outs) return { out: r === undefined ? null : r };
    if (r === null || typeof r !== 'object' || Array.isArray(r)) throw new Error('The code must return an object with the declared outputs: ' + outs.map((o) => o.name).join(', '));
    const declared = outs.map((o) => o.name);
    for (const k of Object.keys(r)) if (!declared.includes(k)) throw new Error('The code returned "' + k + '", which is not a declared output');
    const result = {};
    for (const o of outs) {
      const v = r[o.name] === undefined ? null : r[o.name];
      if (v !== null && !matches(o.kind, v)) throw new Error('Output "' + o.name + '" must be ' + o.kind);
      result[o.name] = v;
    }
    return result;
  },
};
`;
