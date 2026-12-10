// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC

type Schema = boolean | { [keyword: string]: unknown };
const kind = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (v: unknown, t: string): boolean => (t === 'number' ? typeof v === 'number' : t === 'integer' ? Number.isInteger(v) : kind(v) === t || (t === 'object' && kind(v) === 'object'));

/** The common JSON Schema keywords (type, enum, const, required, properties, items, bounds, pattern), enough to catch a wrong run input early. Unknown keywords are ignored. */
export function checkValue(schema: Schema, value: unknown, at = '$'): string[] {
  if (schema === true) return [];
  if (schema === false) return [`${at}: no value is allowed here`];
  const out: string[] = [];
  const t = schema.type;
  if (t !== undefined) {
    const types = Array.isArray(t) ? (t as string[]) : [t as string];
    if (!types.some((x) => isType(value, x))) return [`${at}: expected ${types.join(' or ')}, got ${kind(value)}`];
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) out.push(`${at}: not one of ${JSON.stringify(schema.enum)}`);
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) out.push(`${at}: must equal ${JSON.stringify(schema.const)}`);
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) out.push(`${at}: below the minimum ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) out.push(`${at}: above the maximum ${schema.maximum}`);
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) out.push(`${at}: shorter than ${schema.minLength}`);
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) out.push(`${at}: longer than ${schema.maxLength}`);
    if (typeof schema.pattern === 'string') { try { if (!new RegExp(schema.pattern).test(value)) out.push(`${at}: does not match ${schema.pattern}`); } catch { /* an unusable pattern is not the caller's fault */ } }
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) out.push(`${at}: fewer than ${schema.minItems} items`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) out.push(`${at}: more than ${schema.maxItems} items`);
    if (schema.items !== undefined && !Array.isArray(schema.items)) value.forEach((v, i) => out.push(...checkValue(schema.items as Schema, v, `${at}[${i}]`)));
  }
  if (kind(value) === 'object') {
    const obj = value as Record<string, unknown>;
    for (const r of (Array.isArray(schema.required) ? schema.required : []) as string[]) if (!(r in obj)) out.push(`${at}.${r}: required`);
    const props = (schema.properties ?? {}) as Record<string, Schema>;
    for (const [k, sub] of Object.entries(props)) if (k in obj) out.push(...checkValue(sub, obj[k], `${at}.${k}`));
    if (schema.additionalProperties === false) for (const k of Object.keys(obj)) if (!(k in props)) out.push(`${at}.${k}: not allowed`);
  }
  return out;
}

/** Checks run inputs against the flow's declared schemas; undeclared names are reported too. */
export function checkRunInputs(declared: Record<string, Schema> | undefined, values: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [name, v] of Object.entries(values)) {
    const schema = declared?.[name];
    if (schema === undefined) out.push(`${name}: the flow does not declare this input`);
    else out.push(...checkValue(schema, v, name));
  }
  return out;
}
