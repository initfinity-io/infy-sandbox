// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { PackageError, canonicalStatement, packFiles, readPackage, signPackage, unpackFiles, verifyPackage, type TrustedKey } from './package.js';

const te = new TextEncoder();
const manifest = { name: 'demo-plugin', version: '1.2.0', capabilities: ['ui', 'rooms'], network: ['api.example.com'] };
const files = () => ({ 'manifest.json': te.encode(JSON.stringify(manifest)), 'index.js': te.encode('export async function register(){}') });

async function keys() {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const trusted: TrustedKey[] = [{ keyId: 'k1', publicKey: btoa(String.fromCharCode(...raw)), notAfter: '2027-01-01T00:00:00Z' }];
  return { pair, trusted };
}

describe('package zip', () => {
  it('round trips and is the same bytes every time', () => {
    const a = packFiles(files());
    expect(packFiles({ 'index.js': files()['index.js'], 'manifest.json': files()['manifest.json'] })).toEqual(a);
    const back = unpackFiles(a);
    expect(Object.keys(back).sort()).toEqual(['index.js', 'manifest.json']);
    expect(new TextDecoder().decode(back['index.js'])).toContain('register');
  });

  it('refuses files that are not allowed, missing required files and damaged bytes', () => {
    expect(() => packFiles({ ...files(), '../evil.js': te.encode('x') })).toThrow(PackageError);
    expect(() => packFiles({ 'index.js': te.encode('x') })).toThrow(/manifest\.json/);
    const bytes = packFiles(files());
    const bad = bytes.slice();
    bad[40] ^= 0xff; // inside the first file's data
    expect(() => unpackFiles(bad)).toThrow(/damaged|Not a package/);
    expect(() => unpackFiles(bytes.slice(0, 30))).toThrow(PackageError);
    expect(() => unpackFiles(new Uint8Array(100))).toThrow(PackageError);
  });

  it('refuses a compressed entry', () => {
    const bytes = packFiles(files());
    const v = new DataView(bytes.buffer);
    // first central directory entry: method field at +10
    const cd = v.getUint32(bytes.length - 22 + 16, true);
    v.setUint16(cd + 10, 8, true);
    expect(() => unpackFiles(bytes)).toThrow(/without compression/);
  });

  it('checks the manifest', async () => {
    const bad = packFiles({ 'manifest.json': te.encode('{"name":"X","version":"1"}'), 'index.js': te.encode('x') });
    await expect(readPackage(bad)).rejects.toThrow(/kebab-case/);
    const info = await readPackage(packFiles(files()));
    expect(info.manifest.capabilities).toEqual(['ui', 'rooms']);
    expect(info.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('signature', () => {
  it('verifies what the registry signed', async () => {
    const { pair, trusted } = await keys();
    const bytes = packFiles(files());
    const sig = await signPackage(bytes, pair.privateKey, 'k1', '2026-11-20T00:00:00Z');
    const info = await verifyPackage(bytes, sig, trusted);
    expect(info.manifest.name).toBe('demo-plugin');
  });

  it('refuses a changed package, a changed statement, a wrong key and an expired key', async () => {
    const { pair, trusted } = await keys();
    const bytes = packFiles(files());
    const sig = await signPackage(bytes, pair.privateKey, 'k1', '2026-11-20T00:00:00Z');

    const other = packFiles({ ...files(), 'index.js': te.encode('export async function register(){ fetch("x") }') });
    await expect(verifyPackage(other, sig, trusted)).rejects.toThrow(/does not match/);

    const widened = { ...sig, statement: { ...sig.statement, capabilities: ['ui', 'rooms', 'fs'] } };
    await expect(verifyPackage(bytes, widened, trusted)).rejects.toThrow(/not valid/);

    await expect(verifyPackage(bytes, sig, [])).rejects.toThrow(/does not trust/);
    const wrong = (await keys()).trusted.map((k) => ({ ...k, keyId: 'k1' }));
    await expect(verifyPackage(bytes, sig, wrong)).rejects.toThrow(/not valid/);

    const late = await signPackage(bytes, pair.privateKey, 'k1', '2027-06-01T00:00:00Z');
    await expect(verifyPackage(bytes, late, trusted)).rejects.toThrow(/expired/);
  });

  it('refuses a manifest that was edited but re-hashed to match a signature of different capabilities', async () => {
    const { pair, trusted } = await keys();
    const bytes = packFiles(files());
    const sig = await signPackage(bytes, pair.privateKey, 'k1', '2026-11-20T00:00:00Z');
    // Same statement text but a package whose manifest asks for more.
    const sneaky = packFiles({ ...files(), 'manifest.json': te.encode(JSON.stringify({ ...manifest, capabilities: ['ui', 'rooms', 'fs'] })) });
    await expect(verifyPackage(sneaky, sig, trusted)).rejects.toThrow(/does not match/);
  });

  it('writes the same statement text whatever the list order', () => {
    const s = { name: 'a', version: '1.0.0', sha256: 'x', capabilities: ['b', 'a'], network: [], signedAt: 't' };
    expect(canonicalStatement(s)).toBe(canonicalStatement({ ...s, capabilities: ['a', 'b'] }));
  });
});
