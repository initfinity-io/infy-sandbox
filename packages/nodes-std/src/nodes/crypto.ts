// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError, type Credential } from '@initfinity/node-api';
import { decodeBytes, encodeBytes, ENCODINGS, messageText } from './bytes.js';

const subtle = (): SubtleCrypto => globalThis.crypto.subtle;
type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (s: string): Bytes => new TextEncoder().encode(s) as Bytes;
const HASHES = ['SHA-256', 'SHA-384', 'SHA-512'] as const;

/** The key a node signs or encrypts with: the credential in config (read once, never returned or logged), else a wired `key` string. */
async function keyText(ctx: { config: { [k: string]: unknown }; reveal?: (c: Credential) => Promise<string> }, wired: unknown): Promise<string> {
  // Config holds the credential's name; a handle object is accepted too.
  const named = ctx.config.key;
  const handle: Credential | undefined = typeof named === 'string' && named ? { $credential: named } : named && typeof named === 'object' && '$credential' in named ? (named as Credential) : undefined;
  const text = handle ? await ctx.reveal!(handle) : typeof wired === 'string' ? wired : '';
  if (!text.trim()) throw new NodeError('no-key', 'No key was provided. Choose a credential for the key.');
  return text.trim();
}

const hashOf = (v: unknown, d: string): string => { const h = String(v ?? d).toUpperCase(); if (!(HASHES as readonly string[]).includes(h)) throw new NodeError('bad-algorithm', `Unknown algorithm ${h}.`); return h; };

/** Signs a message with HMAC. The key is a credential (or a wired `key`); the signature is text in the chosen encoding. */
export const hmacSign = defineNode({
  type: 'crypto.hmac.sign', version: 1, needs: ['secrets:raw'],
  inputs: { in: port.any({ optional: true }), key: port.string({ optional: true }) },
  outputs: { signature: port.string() },
  config: { algorithm: field.select(HASHES, 'SHA-256'), encoding: field.select(ENCODINGS, 'hex'), key: field.credential({ optional: true }) },
  run: async ({ in: v, key }, ctx) => {
    const k = await subtle().importKey('raw', utf8(await keyText(ctx, key)), { name: 'HMAC', hash: hashOf(ctx.config.algorithm, 'SHA-256') }, false, ['sign']);
    return { signature: encodeBytes(new Uint8Array(await subtle().sign('HMAC', k, utf8(messageText(v)))), String(ctx.config.encoding ?? 'hex')) };
  },
});

/** Checks an HMAC signature in constant time. A missing or malformed signature is `valid: false`; a missing key fails the node. */
export const hmacVerify = defineNode({
  type: 'crypto.hmac.verify', version: 1, needs: ['secrets:raw'],
  inputs: { in: port.any({ optional: true }), signature: port.string({ optional: true }), key: port.string({ optional: true }) },
  outputs: { valid: port.boolean() },
  config: { algorithm: field.select(HASHES, 'SHA-256'), signatureEncoding: field.select(ENCODINGS, 'hex'), key: field.credential({ optional: true }) },
  run: async ({ in: v, signature, key }, ctx) => {
    const k = await subtle().importKey('raw', utf8(await keyText(ctx, key)), { name: 'HMAC', hash: hashOf(ctx.config.algorithm, 'SHA-256') }, false, ['verify']);
    const text = typeof signature === 'string' ? signature.trim() : '';
    if (!text) return { valid: false };
    let sig: Bytes;
    try { sig = decodeBytes(text, String(ctx.config.signatureEncoding ?? 'hex'), 'signature') as Bytes; } catch { return { valid: false }; }
    return { valid: await subtle().verify('HMAC', k, sig, utf8(messageText(v))) };
  },
});

const ITERATIONS = 600_000;
async function aesKey(passphrase: string, salt: Bytes, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', utf8(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

/**
 * Encrypts text with AES-256-GCM. The key is derived from the passphrase with PBKDF2 (SHA-256, 600,000 rounds) and a fresh random salt;
 * the IV is fresh random too. Keep `ciphertext`, `iv` and `salt` together: all three are needed to decrypt.
 */
export const aesEncrypt = defineNode({
  type: 'crypto.aes.encrypt', version: 1, needs: ['secrets:raw'],
  inputs: { in: port.any({ optional: true }), key: port.string({ optional: true }) },
  outputs: { ciphertext: port.string(), iv: port.string(), salt: port.string() },
  config: { encoding: field.select(ENCODINGS, 'base64'), key: field.credential({ optional: true }) },
  run: async ({ in: v, key }, ctx) => {
    const enc = String(ctx.config.encoding ?? 'base64');
    const passphrase = await keyText(ctx, key);
    const salt = (await ctx.randomBytes(16)) as Bytes;
    const iv = (await ctx.randomBytes(12)) as Bytes;
    const out = await subtle().encrypt({ name: 'AES-GCM', iv }, await aesKey(passphrase, salt, 'encrypt'), utf8(messageText(v)));
    return { ciphertext: encodeBytes(new Uint8Array(out), enc), iv: encodeBytes(iv, enc), salt: encodeBytes(salt, enc) };
  },
});

/** Decrypts what `crypto.aes.encrypt` made. A wrong key or changed data fails the node with `decrypt-failed`. */
export const aesDecrypt = defineNode({
  type: 'crypto.aes.decrypt', version: 1, needs: ['secrets:raw'],
  inputs: { in: port.string(), iv: port.string(), salt: port.string(), key: port.string({ optional: true }) },
  outputs: { out: port.string() },
  config: { encoding: field.select(ENCODINGS, 'base64'), key: field.credential({ optional: true }) },
  run: async ({ in: text, iv, salt, key }, ctx) => {
    const enc = String(ctx.config.encoding ?? 'base64');
    const passphrase = await keyText(ctx, key);
    const k = await aesKey(passphrase, decodeBytes(String(salt).trim(), enc, 'salt') as Bytes, 'decrypt');
    try {
      return { out: new TextDecoder().decode(await subtle().decrypt({ name: 'AES-GCM', iv: decodeBytes(String(iv).trim(), enc, 'iv') as Bytes }, k, decodeBytes(String(text).trim(), enc, 'ciphertext') as Bytes)) };
    } catch (e) {
      if (e instanceof NodeError) throw e;
      throw new NodeError('decrypt-failed', 'The data could not be decrypted: the key is wrong or the data was changed.');
    }
  },
});
