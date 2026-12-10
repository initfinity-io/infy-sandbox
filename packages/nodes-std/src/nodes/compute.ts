// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Json } from '@initfinity/node-api';

/** Ports carry JSON, so a missing value is `null`, never `undefined`. */
const j = (v: unknown): Json => (v === undefined ? null : (v as Json));
const str = (v: unknown, fallback = ''): string => (v === undefined || v === null ? fallback : String(v));
/** A config value, or the field's default when the flow leaves it out. */
const cfg = (v: unknown, def: string): string => (v === undefined || v === null ? def : String(v));
const isObj = (v: unknown): v is { [k: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `a.b.c`, `[*]`, and a step over an array maps the key over its items. A string input is parsed as JSON when it can be. */
export const jsonPath = defineNode({
  type: 'json.path', version: 1, inputs: { in: port.any() }, outputs: { out: port.any() },
  config: { path: field.string({ default: 'id' }) },
  run: ({ in: input }, ctx) => {
    const path = cfg(ctx.config.path, 'id');
    let data: unknown = input;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { /* keep the string */ } }
    if (!path) return { out: j(data) };
    const out = path.split('.').reduce<unknown>((acc, part) => {
      if (acc === undefined || acc === null) return undefined;
      if (part === '[*]') return Array.isArray(acc) ? acc : undefined;
      if (Array.isArray(acc)) return acc.map((i) => i && (i as { [k: string]: unknown })[part]);
      return (acc as { [k: string]: unknown })[part];
    }, data);
    return { out: j(out) };
  },
});

/** Wraps a value as `{ [key]: value }`, which also makes text from an HTTP body into data. */
export const objectWrap = defineNode({
  type: 'object.wrap', version: 1, inputs: { in: port.any() }, outputs: { out: port.object() },
  config: { key: field.string({ default: 'value' }) },
  run: ({ in: v }, ctx) => ({ out: { [str(ctx.config.key, 'value') || 'value']: j(v) } }),
});

/** Joins an array into text. Objects use `property` when they have it, and JSON otherwise. */
export const arrayJoin = defineNode({
  type: 'array.join', version: 1, inputs: { in: port.any() }, outputs: { out: port.string() },
  config: { delimiter: field.string({ default: ', ' }), property: field.string({ optional: true }) },
  run: ({ in: input }, ctx) => {
    const arr = Array.isArray(input) ? input : [];
    const delim = cfg(ctx.config.delimiter, ', ');
    const prop = ctx.config.property ? str(ctx.config.property) : '';
    return { out: arr.map((item) => {
      if (item === null || item === undefined) return '';
      if (typeof item === 'object') {
        const v = (item as { [k: string]: unknown })[prop];
        if (prop && v !== undefined) return String(v);
        return JSON.stringify(item);
      }
      return String(item);
    }).join(delim) };
  },
});

const asObject = (val: unknown, label: string): { [k: string]: unknown } => {
  if (val === undefined || val === null) return {};
  if (typeof val === 'object') return val as { [k: string]: unknown };
  try {
    const parsed: unknown = JSON.parse(String(val));
    return typeof parsed === 'object' && parsed !== null ? (parsed as { [k: string]: unknown }) : { [label]: parsed };
  } catch { return { [label]: val }; }
};

/** `b` wins over `a`. Text is read as JSON when it is; anything else becomes `{ valueA }` or `{ valueB }`. */
export const objectMerge = defineNode({
  type: 'object.merge', version: 1, inputs: { a: port.any({ optional: true }), b: port.any({ optional: true }) }, outputs: { out: port.object() },
  run: ({ a, b }) => ({ out: { ...asObject(a, 'valueA'), ...asObject(b, 'valueB') } as { [k: string]: Json } }),
});

/** Loose comparison, as the editor node did it: `==` and `!=` coerce, the rest compare as written. */
export const compare = defineNode({
  type: 'compare', version: 1, inputs: { a: port.any({ optional: true }), b: port.any({ optional: true }) }, outputs: { result: port.boolean() },
  config: { operator: field.select(['==', '!=', '>', '<', '>=', '<='], '==') },
  run: ({ a, b }, ctx) => {
    const x = a as never, y = b as never;
    switch (str(ctx.config.operator, '==')) {
      // eslint-disable-next-line eqeqeq
      case '!=': return { result: x != y };
      case '>': return { result: x > y };
      case '<': return { result: x < y };
      case '>=': return { result: x >= y };
      case '<=': return { result: x <= y };
      // eslint-disable-next-line eqeqeq
      default: return { result: x == y };
    }
  },
});

export const logic = defineNode({
  type: 'logic', version: 1, inputs: { a: port.any({ optional: true }), b: port.any({ optional: true }) }, outputs: { result: port.boolean() },
  config: { operator: field.select(['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor'], 'and') },
  run: ({ a: ra, b: rb }, ctx) => {
    const a = Boolean(ra), b = Boolean(rb);
    switch (str(ctx.config.operator, 'and')) {
      case 'or': return { result: a || b };
      case 'not': return { result: !a };
      case 'nand': return { result: !(a && b) };
      case 'nor': return { result: !(a || b) };
      case 'xor': return { result: a !== b };
      case 'xnor': return { result: a === b };
      default: return { result: a && b };
    }
  },
});

function parseCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') quoted = !quoted;
    else if (ch === delimiter && !quoted) { result.push(cur.trim()); cur = ''; } else cur += ch;
  }
  result.push(cur.trim());
  return result;
}

/** One object per row, keyed by the header (or `col0`, `col1`... without one). Quotes group a delimiter; they do not escape. */
export const csvParse = defineNode({
  type: 'csv.parse', version: 1, inputs: { in: port.string() }, outputs: { out: port.array(port.any()), headers: port.array(port.string()), count: port.number() },
  config: { delimiter: field.string({ default: ',' }), header: field.boolean({ default: true }) },
  run: ({ in: text }, ctx) => {
    const delimiter = cfg(ctx.config.delimiter, ',') || ',';
    const hasHeader = ctx.config.header !== false;
    const lines = str(text).split(/\r?\n/).filter((l) => l.trim());
    if (lines.length === 0) return { out: [], headers: [], count: 0 };
    const headers = hasHeader ? parseCsvLine(lines[0]!, delimiter) : lines[0]!.split(delimiter).map((_, i) => `col${i}`);
    const out = (hasHeader ? lines.slice(1) : lines).map((line) => {
      const vals = parseCsvLine(line, delimiter);
      const obj: { [k: string]: Json } = {};
      headers.forEach((h, i) => { obj[h] = vals[i] ?? ''; });
      return obj;
    });
    return { out, headers, count: out.length };
  },
});

function regexOf(config: { [k: string]: unknown }, defaultPattern: string, global: boolean): RegExp {
  let flags = cfg(config.flags, 'g') || 'g';
  if (global && !flags.includes('g')) flags += 'g';
  try { return new RegExp(cfg(config.pattern, defaultPattern), flags); } catch (e) { throw new NodeError('bad-pattern', e instanceof Error ? e.message : 'The pattern is not a valid regular expression.'); }
}

/** All matches of `pattern` in the text (`g` is always on). An invalid pattern fails the node. */
export const regexMatch = defineNode({
  type: 'regex.match', version: 1, inputs: { in: port.string() },
  outputs: { matches: port.array(port.string()), matchDetails: port.array(port.any()), first: port.any(), count: port.number(), test: port.boolean() },
  config: { pattern: field.string({ default: '\\d+' }), flags: field.string({ default: 'g' }) },
  run: ({ in: text }, ctx) => {
    const details = [...str(text).matchAll(regexOf(ctx.config, '\\d+', true))].map((m) => ({ match: m[0], groups: m.slice(1).map(j), index: m.index ?? 0, named: { ...(m.groups ?? {}) } as { [k: string]: Json } }));
    return { matches: details.map((m) => m.match), matchDetails: details, first: details[0]?.match ?? null, count: details.length, test: details.length > 0 };
  },
});

export const regexReplace = defineNode({
  type: 'regex.replace', version: 1, inputs: { in: port.string() }, outputs: { out: port.string() },
  config: { pattern: field.string({ default: '\\s+' }), replacement: field.string({ default: ' ' }), flags: field.string({ default: 'g' }) },
  run: ({ in: text }, ctx) => ({ out: str(text).replace(regexOf(ctx.config, '\\s+', false), cfg(ctx.config.replacement, ' ')) }),
});

/** Keys, values and `{ key, value }` entries of an object. Text is read as JSON; anything that is not an object gives empty lists. */
export const objectEntries = defineNode({
  type: 'object.entries', version: 1, inputs: { in: port.any() },
  outputs: { keys: port.array(port.string()), values: port.array(port.any()), entries: port.array(port.any()), size: port.number() },
  run: ({ in: raw }) => {
    const obj = isObj(raw) ? raw : (() => { try { return JSON.parse(str(raw, '{}') || '{}') as unknown; } catch { return {}; } })();
    const o = (isObj(obj) ? obj : typeof obj === 'object' && obj !== null ? obj : {}) as { [k: string]: Json };
    return { keys: Object.keys(o), values: Object.values(o), entries: Object.entries(o).map(([key, value]) => ({ key, value })), size: Object.keys(o).length };
  },
});

/** Keeps the objects whose `property` equals `value`, compared as text. */
export const arrayFilter = defineNode({
  type: 'array.filter', version: 1, inputs: { in: port.any() }, outputs: { out: port.array(port.any()) },
  config: { property: field.string({ default: 'active' }), value: field.string({ default: 'true' }) },
  run: ({ in: input }, ctx) => {
    const prop = cfg(ctx.config.property, 'active'), target = cfg(ctx.config.value, 'true');
    return { out: (Array.isArray(input) ? input : []).filter((item) => !!item && String((item as { [k: string]: unknown })[prop]) === target) as Json[] };
  },
});

/** Pushes or unshifts `item` (an array adds each of its items), or pops or shifts one off. Works on a copy. */
export const arrayEdit = defineNode({
  type: 'array.edit', version: 1, inputs: { in: port.any(), item: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), removed: port.any(), length: port.number() },
  config: { operation: field.select(['push', 'pop', 'unshift', 'shift'], 'push') },
  run: ({ in: input, item }, ctx) => {
    const arr: Json[] = Array.isArray(input) ? [...(input as Json[])] : [];
    const add = Array.isArray(item) ? (item as Json[]) : item === undefined || item === null ? [] : [item as Json];
    let removed: Json | undefined;
    switch (str(ctx.config.operation, 'push')) {
      case 'pop': removed = arr.pop(); break;
      case 'unshift': arr.unshift(...add); break;
      case 'shift': removed = arr.shift(); break;
      default: arr.push(...add);
    }
    return { out: arr, removed: j(removed), length: arr.length };
  },
});

const words = (v: string): string[] => v.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
const cap = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
const TRANSFORMS = ['upper', 'lower', 'trim', 'len', 'capitalize', 'title-case', 'kebab-case', 'snake-case', 'camel-case', 'slugify', 'reverse', 'truncate', 'split', 'base64-encode', 'base64-decode', 'url-encode', 'url-decode', 'hex-encode', 'hex-decode'] as const;

/** Text operations. An input that cannot be decoded fails the node. */
export const textTransform = defineNode({
  type: 'text.transform', version: 1, inputs: { in: port.any() }, outputs: { out: port.any() },
  config: { op: field.select(TRANSFORMS, 'upper'), arg: field.string({ default: '' }) },
  run: ({ in: input }, ctx) => {
    const s = str(input), op = str(ctx.config.op, 'upper'), arg = str(ctx.config.arg);
    const bad = (m: string) => new NodeError('bad-input', m);
    try {
      switch (op) {
        case 'lower': return { out: s.toLowerCase() };
        case 'trim': return { out: s.trim() };
        case 'len': return { out: s.length };
        case 'capitalize': return { out: s.charAt(0).toUpperCase() + s.slice(1) };
        case 'title-case': return { out: words(s).map(cap).join(' ') };
        case 'kebab-case': return { out: words(s).map((w) => w.toLowerCase()).join('-') };
        case 'snake-case': return { out: words(s).map((w) => w.toLowerCase()).join('_') };
        case 'camel-case': return { out: words(s).map((w, i) => (i === 0 ? w.toLowerCase() : cap(w))).join('') };
        case 'slugify': return { out: words(s.normalize('NFD').replace(/[̀-ͯ]/g, '')).map((w) => w.toLowerCase()).join('-') };
        case 'reverse': return { out: Array.from(s).reverse().join('') };
        case 'url-encode': return { out: encodeURIComponent(s) };
        case 'url-decode': return { out: decodeURIComponent(s) };
        case 'base64-encode': return { out: btoa(unescape(encodeURIComponent(s))) };
        case 'base64-decode': return { out: decodeURIComponent(escape(atob(s))) };
        case 'hex-encode': return { out: Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, '0')).join('') };
        case 'hex-decode': {
          const h = s.trim();
          if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) throw bad('Not valid hex.');
          const bytes = new Uint8Array(h.length / 2);
          for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
          return { out: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
        }
        case 'truncate': {
          const n = Math.max(0, Math.floor(Number(arg)));
          return { out: arg !== '' && Number.isFinite(n) ? Array.from(s).slice(0, n).join('') : s };
        }
        case 'split': return { out: s.split(arg === '' ? ',' : arg) };
        default: return { out: s.toUpperCase() };
      }
    } catch (e) {
      throw e instanceof NodeError ? e : bad(e instanceof Error ? e.message : 'The input cannot be transformed.');
    }
  },
});

/** Splits a URL: the query as an object, one named parameter on `out` when `key` is set, the path and the hash. */
export const urlParse = defineNode({
  type: 'url.parse', version: 1, inputs: { url: port.string() },
  outputs: { out: port.any(), params: port.object(), pathname: port.string(), hash: port.string() },
  config: { key: field.string({ default: '' }) },
  run: ({ url: raw }, ctx) => {
    let u: URL;
    try { u = new URL(str(raw)); } catch { throw new NodeError('bad-url', 'That is not a valid URL.'); }
    const params: { [k: string]: string } = {};
    u.searchParams.forEach((v, k) => { params[k] = v; });
    const key = str(ctx.config.key);
    return { out: key ? u.searchParams.get(key) : params, params, pathname: u.pathname, hash: u.hash };
  },
});
