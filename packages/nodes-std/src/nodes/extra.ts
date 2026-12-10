// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Credential, type Json } from '@initfinity/node-api';
import { decodeBytes, encodeBytes } from './bytes.js';

type Bytes = Uint8Array<ArrayBuffer>;
const subtle = (): SubtleCrypto => globalThis.crypto.subtle;
const utf8 = (s: string): Bytes => new TextEncoder().encode(s) as Bytes;
const ALGS = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' } as const;
type Alg = keyof typeof ALGS;

const algOf = (v: unknown): Alg => {
  const a = String(v ?? 'HS256').toUpperCase();
  if (!(a in ALGS)) throw new NodeError('bad-algorithm', `Unsupported algorithm ${a}; use HS256, HS384 or HS512.`);
  return a as Alg;
};

async function jwtKey(ctx: { config: { [k: string]: unknown }; reveal?: (c: Credential) => Promise<string> }, wired: unknown): Promise<string> {
  const named = ctx.config.key;
  const handle: Credential | undefined = typeof named === 'string' && named ? { $credential: named } : named && typeof named === 'object' && '$credential' in named ? (named as Credential) : undefined;
  const text = handle ? await ctx.reveal!(handle) : typeof wired === 'string' ? wired : '';
  if (!text.trim()) throw new NodeError('no-key', 'No key was provided. Choose a credential for the key.');
  return text.trim();
}

const b64u = (b: Uint8Array): string => encodeBytes(b, 'base64url');
const parseJson = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(bytes));

/** Splits a token into its three parts and reads header and payload. The signature is not looked at. */
function readToken(token: unknown): { parts: string[]; header: { [k: string]: unknown }; payload: { [k: string]: unknown } } {
  const parts = String(token ?? '').trim().split('.');
  if (parts.length !== 3) throw new NodeError('bad-token', 'This is not a JWT: expected three parts.');
  try {
    const header = parseJson(decodeBytes(parts[0]!, 'base64url', 'header')) as { [k: string]: unknown };
    const payload = parseJson(decodeBytes(parts[1]!, 'base64url', 'payload')) as { [k: string]: unknown };
    if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object') throw new Error('shape');
    return { parts, header, payload };
  } catch {
    throw new NodeError('bad-token', 'The token is malformed.');
  }
}

/** Reads a JWT without checking its signature. Use `crypto.jwt.verify` before trusting anything in the payload. */
export const jwtDecode = defineNode({
  type: 'crypto.jwt.decode', version: 1, inputs: { in: port.string() },
  outputs: { header: port.object(), payload: port.object(), expired: port.any() },
  run: async ({ in: token }, ctx) => {
    const { header, payload } = readToken(token);
    const now = Math.floor((await ctx.now()) / 1000);
    return { header: header as Json, payload: payload as Json, expired: typeof payload.exp === 'number' ? now > payload.exp : null };
  },
});

/** Signs a payload as an HS256, HS384 or HS512 JWT. `iat` is set from the run clock; `exp` is `iat` plus `expiresIn` seconds unless the payload has one (0 means none). */
export const jwtSign = defineNode({
  type: 'crypto.jwt.sign', version: 1, needs: ['secrets:raw'],
  inputs: { in: port.any(), key: port.string({ optional: true }) }, outputs: { token: port.string() },
  config: { algorithm: field.select(['HS256', 'HS384', 'HS512'], 'HS256'), expiresIn: field.number({ default: 3600 }), key: field.credential({ optional: true }) },
  run: async ({ in: value, key }, ctx) => {
    const alg = algOf(ctx.config.algorithm);
    let payload: unknown = value;
    if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch { throw new NodeError('bad-payload', 'The payload must be a JSON object.'); } }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw new NodeError('bad-payload', 'The payload must be a JSON object.');
    const now = Math.floor((await ctx.now()) / 1000);
    const claims: { [k: string]: unknown } = { ...(payload as object) };
    if (claims.iat === undefined) claims.iat = now;
    const ttl = Math.floor(Number(ctx.config.expiresIn ?? 3600));
    if (ttl > 0 && claims.exp === undefined) claims.exp = now + ttl;
    const data = `${b64u(utf8(JSON.stringify({ alg, typ: 'JWT' })))}.${b64u(utf8(JSON.stringify(claims)))}`;
    const k = await subtle().importKey('raw', utf8(await jwtKey(ctx, key)), { name: 'HMAC', hash: ALGS[alg] }, false, ['sign']);
    return { token: `${data}.${b64u(new Uint8Array(await subtle().sign('HMAC', k, utf8(data))))}` };
  },
});

/**
 * Checks a JWT's signature and its `exp` and `nbf` claims. The algorithm is pinned by the node, never taken from the token, which blocks `none` and key-confusion swaps.
 * A bad token is `valid: false` with a `reason`; a missing key fails the node.
 */
export const jwtVerify = defineNode({
  type: 'crypto.jwt.verify', version: 1, needs: ['secrets:raw'],
  inputs: { in: port.string(), key: port.string({ optional: true }) }, outputs: { valid: port.boolean(), payload: port.any(), reason: port.string() },
  config: { algorithm: field.select(['HS256', 'HS384', 'HS512'], 'HS256'), leeway: field.number({ default: 0 }), key: field.credential({ optional: true }) },
  run: async ({ in: token, key }, ctx) => {
    const alg = algOf(ctx.config.algorithm);
    const text = await jwtKey(ctx, key);
    const no = (reason: string) => ({ valid: false, payload: null, reason });
    let t: ReturnType<typeof readToken>;
    try { t = readToken(token); } catch (e) { return no((e as Error).message); }
    if (t.header.alg !== alg) return no(`The token algorithm does not match ${alg}.`);
    const k = await subtle().importKey('raw', utf8(text), { name: 'HMAC', hash: ALGS[alg] }, false, ['verify']);
    let ok = false;
    try { ok = await subtle().verify('HMAC', k, decodeBytes(t.parts[2]!, 'base64url', 'signature') as Bytes, utf8(`${t.parts[0]}.${t.parts[1]}`)); } catch { return no('The token is malformed.'); }
    if (!ok) return no('The signature is not valid.');
    const now = Math.floor((await ctx.now()) / 1000);
    const leeway = Math.max(0, Number(ctx.config.leeway) || 0);
    if (typeof t.payload.exp === 'number' && now > t.payload.exp + leeway) return no('The token has expired.');
    if (typeof t.payload.nbf === 'number' && now < t.payload.nbf - leeway) return no('The token is not valid yet.');
    return { valid: true, payload: t.payload as Json, reason: '' };
  },
});

const FORMATS = ['email', 'uuid', 'url', 'number', 'json', 'phone', 'date', 'required'] as const;

/** Checks `in` against a format. `valid` and `invalid` are both given so either side can be wired; `message` says what was wrong. */
export const validate = defineNode({
  type: 'validate', version: 1, inputs: { in: port.any({ optional: true }) },
  outputs: { valid: port.boolean(), invalid: port.boolean(), message: port.string() },
  config: { format: field.select(FORMATS, 'email') },
  run: ({ in: value }, ctx) => {
    const fmt = String(ctx.config.format ?? 'email');
    const str = value === undefined || value === null ? '' : typeof value === 'string' ? value : String(value);
    const bad: { [k: string]: string } = { email: 'Invalid email address', uuid: 'Invalid UUID', url: 'Invalid URL', number: 'Not a valid number', json: 'Invalid JSON', phone: 'Invalid phone number', date: 'Invalid date', required: 'Value is required' };
    if (!(fmt in bad)) throw new NodeError('bad-format', `Unknown format ${fmt}.`);
    const ok =
      fmt === 'email' ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str) :
      fmt === 'uuid' ? /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str) :
      fmt === 'url' ? URL.canParse(str) :
      fmt === 'number' ? str.trim() !== '' && !Number.isNaN(Number(str)) :
      fmt === 'json' ? (() => { try { JSON.parse(str); return true; } catch { return false; } })() :
      fmt === 'phone' ? /^\+?[\d\s\-()]{7,15}$/.test(str) :
      fmt === 'date' ? !Number.isNaN(new Date(str).getTime()) :
      value !== undefined && value !== null && str.trim() !== '';
    return { valid: ok, invalid: !ok, message: ok ? '' : bad[fmt]! };
  },
});

/** Passes `in` to `out` while the gate is open, and to `blocked` while it is closed. The gate is the wired `open` input, else the `open` setting. */
export const gate = defineNode({
  type: 'gate', version: 1, inputs: { in: port.any(), open: port.boolean({ optional: true }) }, outputs: { out: port.any(), blocked: port.any() },
  config: { isOpen: field.boolean({ default: false }) },
  run: ({ in: v, open }, ctx) => ((open !== undefined && open !== null ? Boolean(open) : Boolean(ctx.config.isOpen)) ? { out: v as never } : { blocked: v as never }),
});

/** Reads one item of an array by index. Wire `done` and a loop edge back to `index` to walk the array one item per pass. */
export const arrayItem = defineNode({
  type: 'array.item', version: 1, inputs: { in: port.any(), index: port.number({ optional: true }) },
  outputs: { item: port.any(), idx: port.number(), count: port.number(), done: port.boolean() },
  config: { index: field.number({ default: 0 }) },
  run: ({ in: list, index }, ctx) => {
    const arr = Array.isArray(list) ? list : [];
    const idx = Math.floor(Number(index ?? ctx.config.index ?? 0)) || 0;
    return { item: (arr[idx] ?? null) as never, idx, count: arr.length, done: idx >= arr.length - 1 };
  },
});

/** A value kept by name for the rest of the run: `get`, `set`, `delete` or `clear`. The names in use are listed in `keys`. Like `std.variable`, it belongs to the run and starts empty in every run. */
export const kv = defineNode({
  type: 'kv', version: 1, inputs: { value: port.any({ optional: true }), key: port.string({ optional: true }) },
  outputs: { out: port.any(), has: port.boolean(), keys: port.array(port.string()), size: port.number() },
  config: { operation: field.select(['get', 'set', 'delete', 'clear'], 'get'), key: field.string({ default: 'myKey' }) },
  run: async ({ value, key }, ctx) => {
    const op = String(ctx.config.operation ?? 'get');
    if (!['get', 'set', 'delete', 'clear'].includes(op)) throw new NodeError('bad-operation', `Unknown operation ${op}.`);
    const name = String(key ?? ctx.config.key ?? '');
    const index = ((await ctx.state.get('kv:keys')) as string[] | undefined) ?? [];
    let keys = [...index];
    if (op === 'set') { await ctx.state.set(`kv:v:${name}`, (value ?? null) as Json); if (!keys.includes(name)) keys.push(name); }
    else if (op === 'delete') { await ctx.state.set(`kv:v:${name}`, null); keys = keys.filter((k) => k !== name); }
    else if (op === 'clear') { for (const k of keys) await ctx.state.set(`kv:v:${k}`, null); keys = []; }
    if (keys.length !== index.length || keys.some((k, n) => k !== index[n])) await ctx.state.set('kv:keys', keys);
    const has = keys.includes(name);
    return { out: has ? (((await ctx.state.get(`kv:v:${name}`)) ?? null) as Json) : null, has, keys, size: keys.length };
  },
});

/** Reads, writes, lists or deletes files in the paths the host allows. `write` makes the folder if the host does. */
export const fsNode = defineNode({
  type: 'fs', version: 1, needs: ['fs'], inputs: { path: port.string({ optional: true }), content: port.any({ optional: true }) },
  outputs: { out: port.any() },
  config: { operation: field.select(['read', 'write', 'list', 'delete'], 'read'), path: field.string({ default: '/data/file.txt' }) },
  run: async ({ path, content }, ctx) => {
    if (!ctx.fs) throw new NodeError('permission-denied', 'File access is not granted.');
    const op = String(ctx.config.operation ?? 'read');
    const p = String(path ?? ctx.config.path ?? '/');
    if (op === 'read') return { out: await ctx.fs.readText(p) };
    if (op === 'write') { await ctx.fs.writeText(p, content == null ? '' : typeof content === 'string' ? content : JSON.stringify(content)); return { out: null }; }
    if (op === 'list') return { out: await ctx.fs.list(p) };
    if (op === 'delete') { await ctx.fs.remove(p); return { out: null }; }
    throw new NodeError('bad-operation', `Unknown operation ${op}.`);
  },
});

/**
 * Runs a flow inside this one. `flow` is the callee: its `inputs` and `outputs` become this node's ports (same names), `$input.<name>` and `$output.<name>` edges inside
 * it carry the values across, and its nodes live in `nodes` and `edges`. The runtime runs the callee itself, so this definition never runs.
 */
export const subflow = defineNode({
  type: 'subflow', version: 1, inputs: {}, outputs: {},
  config: { flow: field.json(), ref: field.json({ optional: true }) },
  run: () => { throw new NodeError('subflow-not-run', 'A subflow node is run by the runtime, not as a node.'); },
});
