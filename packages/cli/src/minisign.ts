// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { createHash, createPublicKey, verify } from 'node:crypto';

/**
 * Verifier for minisign signatures (https://jedisct1.github.io/minisign/). It exists so `upgrade` can check a
 * release without shelling out to a tool that may not be installed. Verification only; signing is done by the
 * release workflow with the real `minisign`.
 */
export interface MinisignKey {
  keyId: Buffer;
  key: Buffer;
}

export interface MinisignSignature {
  prehashed: boolean;
  keyId: Buffer;
  signature: Buffer;
  trustedComment: string;
  globalSignature: Buffer;
}

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

function decode(line: string, length: number, what: string): Buffer {
  const text = line.trim();
  if (!B64.test(text)) throw new Error(`${what} is not base64`);
  const raw = Buffer.from(text, 'base64');
  if (raw.length !== length) throw new Error(`${what} has the wrong length`);
  return raw;
}

/** Accepts the contents of a `.pub` file, or just its base64 line. */
export function parsePublicKey(text: string): MinisignKey {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('untrusted comment:'));
  const raw = decode(lines[0] ?? '', 42, 'Public key');
  if (raw.subarray(0, 2).toString('latin1') !== 'Ed') throw new Error('Public key is not an Ed25519 minisign key');
  return { keyId: raw.subarray(2, 10), key: raw.subarray(10, 42) };
}

export function parseSignature(text: string): MinisignSignature {
  const lines = text.split(/\r?\n/);
  if (!lines[0]?.startsWith('untrusted comment:')) throw new Error('Signature file does not start with an untrusted comment');
  const raw = decode(lines[1] ?? '', 74, 'Signature');
  const algorithm = raw.subarray(0, 2).toString('latin1');
  if (algorithm !== 'ED' && algorithm !== 'Ed') throw new Error('Unsupported signature algorithm');
  const trusted = lines[2] ?? '';
  if (!trusted.startsWith('trusted comment: ')) throw new Error('Signature has no trusted comment');
  return {
    prehashed: algorithm === 'ED',
    keyId: raw.subarray(2, 10),
    signature: raw.subarray(10, 74),
    trustedComment: trusted.slice('trusted comment: '.length),
    globalSignature: decode(lines[3] ?? '', 64, 'Global signature'),
  };
}

function ed25519Verify(key: Buffer, message: Uint8Array, signature: Buffer): boolean {
  const publicKey = createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, key]), format: 'der', type: 'spki' });
  return verify(null, message, publicKey, signature);
}

export type MinisignResult = { ok: true; trustedComment: string; keyId: string } | { ok: false; reason: string };

/** True only when `signatureText` is a valid signature of `data` by one of `keys`, and its trusted comment is signed too. */
export function verifyMinisign(data: Uint8Array, signatureText: string, keys: readonly MinisignKey[]): MinisignResult {
  let sig: MinisignSignature;
  try {
    sig = parseSignature(signatureText);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
  const key = keys.find((k) => k.keyId.equals(sig.keyId));
  if (!key) return { ok: false, reason: 'The signature was made by a key this CLI does not trust' };
  const message = sig.prehashed ? createHash('blake2b512').update(data).digest() : data;
  if (!ed25519Verify(key.key, message, sig.signature)) return { ok: false, reason: 'The signature does not match the file' };
  const global = Buffer.concat([sig.signature, Buffer.from(sig.trustedComment, 'utf8')]);
  if (!ed25519Verify(key.key, global, sig.globalSignature)) return { ok: false, reason: 'The signature comment was altered' };
  return { ok: true, trustedComment: sig.trustedComment, keyId: key.keyId.toString('hex') };
}
