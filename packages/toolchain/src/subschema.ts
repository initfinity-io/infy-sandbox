// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { canonicalJson } from '@initfinity/runtime';

type Schema = Record<string, unknown>;
const KNOWN = new Set(['type', 'enum', 'const', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'pattern', 'format', 'minItems', 'maxItems', 'items', 'properties', 'required', 'additionalProperties', 'description', 'title', 'default', 'examples', 'anyOf', 'oneOf']);

const isObj = (v: unknown): v is Schema => typeof v === 'object' && v !== null && !Array.isArray(v);
const typeOfValue = (v: unknown): string => v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v;
const typesOf = (s: Schema): string[] | undefined => s.type === undefined ? undefined : [s.type].flat() as string[];
const covers = (wide: string, narrow: string): boolean => wide === narrow || (wide === 'number' && narrow === 'integer');
/** Flow inputs mark requiredness with `required: true` on the schema itself; it is not part of the value's shape. */
const shape = (s: Schema): Schema => { const { required, ...rest } = s; return typeof required === 'boolean' ? rest : s; };
const isAny = (s: Schema): boolean => Object.keys(s).every((k) => !['type', 'enum', 'const', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'pattern', 'format', 'minItems', 'maxItems', 'items', 'properties', 'required', 'additionalProperties', 'anyOf', 'oneOf'].includes(k));
const values = (s: Schema): unknown[] | undefined => s.const !== undefined ? [s.const] : Array.isArray(s.enum) ? s.enum : undefined;

/** Does `value` satisfy the schema? Covers the keywords `isSubschema` understands; anything else is treated as not satisfied. */
function valid(value: unknown, s: Schema): boolean {
  if (Object.keys(s).some((k) => !KNOWN.has(k))) return false;
  const t = typesOf(s);
  if (t && !t.some((x) => covers(x, typeOfValue(value)))) return false;
  const vs = values(s);
  if (vs && !vs.some((v) => canonicalJson(v) === canonicalJson(value))) return false;
  if (typeof value === 'number') {
    if (typeof s.minimum === 'number' && value < s.minimum) return false;
    if (typeof s.maximum === 'number' && value > s.maximum) return false;
    if (typeof s.exclusiveMinimum === 'number' && value <= s.exclusiveMinimum) return false;
    if (typeof s.exclusiveMaximum === 'number' && value >= s.exclusiveMaximum) return false;
  }
  if (typeof value === 'string') {
    if (typeof s.minLength === 'number' && value.length < s.minLength) return false;
    if (typeof s.maxLength === 'number' && value.length > s.maxLength) return false;
    if (typeof s.pattern === 'string' && !new RegExp(s.pattern).test(value)) return false;
  }
  if (Array.isArray(value)) {
    if (typeof s.minItems === 'number' && value.length < s.minItems) return false;
    if (typeof s.maxItems === 'number' && value.length > s.maxItems) return false;
    if (isObj(s.items) && !value.every((v) => valid(v, s.items as Schema))) return false;
  }
  if (isObj(value)) {
    if (Array.isArray(s.required) && s.required.some((k) => !(k in value))) return false;
    const props = isObj(s.properties) ? s.properties : {};
    for (const [k, v] of Object.entries(value)) {
      if (isObj(props[k]) ? !valid(v, props[k] as Schema) : s.additionalProperties === false) return false;
    }
  }
  if (Array.isArray(s.anyOf) && !s.anyOf.some((b) => isObj(b) && valid(value, b))) return false;
  if (Array.isArray(s.oneOf) && s.oneOf.filter((b) => isObj(b) && valid(value, b)).length !== 1) return false;
  return true;
}

/**
 * Is every value of `a` also a value of `b`? Sound but incomplete: a schema it cannot prove narrower is reported as not narrower,
 * so a contract check errs toward asking for a major bump, never toward missing a breaking change.
 */
export function isSubschema(aIn: unknown, bIn: unknown): boolean {
  if (aIn === false || bIn === true) return true;
  if (!isObj(aIn) || !isObj(bIn)) return false;
  const a = shape(aIn), b = shape(bIn);
  if (canonicalJson(a) === canonicalJson(b) || isAny(b)) return true;
  if (Object.keys(b).some((k) => !KNOWN.has(k)) || Object.keys(a).some((k) => !KNOWN.has(k))) return false;
  if (Array.isArray(a.anyOf) || Array.isArray(a.oneOf)) return ([...(a.anyOf as unknown[] ?? []), ...(a.oneOf as unknown[] ?? [])]).every((x) => isSubschema({ ...a, anyOf: undefined, oneOf: undefined, ...(isObj(x) ? x : {}) }, b));
  if (Array.isArray(b.anyOf) || Array.isArray(b.oneOf)) {
    const rest = { ...b, anyOf: undefined, oneOf: undefined };
    return isSubschema(a, rest) && ([...(b.anyOf as unknown[] ?? []), ...(b.oneOf as unknown[] ?? [])]).some((x) => isSubschema(a, x));
  }
  const bt = typesOf(b);
  if (bt) {
    const at = typesOf(a) ?? (values(a) ? [...new Set(values(a)!.map(typeOfValue))] : undefined);
    if (!at || !at.every((x) => bt.some((y) => covers(y, x)))) return false;
  }
  const bv = values(b);
  if (bv) { const av = values(a); if (!av || !av.every((v) => bv.some((w) => canonicalJson(v) === canonicalJson(w)))) return false; }
  const av = values(a);
  if (av && !av.every((v) => valid(v, { ...b, enum: undefined, const: undefined }))) return false;
  for (const [key, lower] of [['minimum', true], ['exclusiveMinimum', true], ['minLength', true], ['minItems', true], ['maximum', false], ['exclusiveMaximum', false], ['maxLength', false], ['maxItems', false]] as const) {
    if (typeof b[key] !== 'number') continue;
    const x = a[key];
    if (typeof x !== 'number' && !(av && av.every((v) => valid(v, { [key]: b[key] })))) return false;
    if (typeof x === 'number' && (lower ? x < (b[key] as number) : x > (b[key] as number))) return false;
  }
  for (const key of ['pattern', 'format'] as const) if (b[key] !== undefined && a[key] !== b[key] && !(av && av.every((v) => valid(v, { [key]: b[key] })))) return false;
  if (isObj(b.items) && !(isObj(a.items) ? isSubschema(a.items, b.items) : false)) return false;
  const bReq = Array.isArray(b.required) ? b.required as string[] : [];
  const aReq = Array.isArray(a.required) ? a.required as string[] : [];
  if (bReq.some((k) => !aReq.includes(k))) return false;
  const aProps = isObj(a.properties) ? a.properties : {};
  const bProps = isObj(b.properties) ? b.properties : {};
  for (const [k, bs] of Object.entries(bProps)) if (!(isObj(aProps[k]) ? isSubschema(aProps[k], bs) : (a.additionalProperties === false || isAny(bs as Schema)))) return false;
  if (b.additionalProperties === false && (a.additionalProperties !== false || Object.keys(aProps).some((k) => !(k in bProps)))) return false;
  return true;
}
