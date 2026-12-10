// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/**
 * The registry package (`.ifp`) and its signature. Only web-standard APIs are used
 * (Uint8Array, TextEncoder, WebCrypto), so the same code runs in the CLI, the Worker and the browser.
 *
 * A package is a zip that stores its files uncompressed, so reading one needs no inflate code and the bytes of a
 * package are the same on every machine. The registry signs a statement about the package, not the zip itself.
 */

export const PACKAGE_EXTENSION = '.ifp';
export const MAX_PACKAGE_BYTES = 2 * 1024 * 1024;
export const PACKAGE_FILES = ['manifest.json', 'index.js', 'README.md', 'icon.png'] as const;
/** Starter flows of a data package: `flows/<name>.fdl`, a few per package, each small. */
export const FLOW_FILE = /^flows\/[a-z0-9][a-z0-9_-]{0,39}\.fdl$/;
export const MAX_FLOW_FILES = 20;
export const MAX_FLOW_BYTES = 128 * 1024;

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export class PackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackageError';
  }
}

// ---------------------------------------------------------------------------
// Zip (stored entries only)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// A fixed timestamp (1980-01-01) keeps the bytes, and so the hash, the same for the same files.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

/** Builds a package from files; entries are sorted by name. */
export function packFiles(files: Record<string, Uint8Array>): Uint8Array {
  checkNames(Object.keys(files));
  checkKind(files);
  const names = Object.keys(files).sort();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const name of names) {
    const data = files[name];
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, DOS_TIME, true);
    lv.setUint16(12, DOS_DATE, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    parts.push(local, data);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, DOS_TIME, true);
    cv.setUint16(14, DOS_DATE, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);
    offset += local.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, names.length, true);
  ev.setUint16(10, names.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  if (out.length > MAX_PACKAGE_BYTES) throw new PackageError(`The package is larger than ${MAX_PACKAGE_BYTES} bytes`);
  return out;
}

/** The kind a manifest declares. Anything unreadable counts as a code plugin, which then fails the usual checks. */
function kindOf(manifestBytes: Uint8Array | undefined): 'code' | 'data' {
  if (!manifestBytes) return 'code';
  try {
    const m = JSON.parse(dec.decode(manifestBytes)) as { kind?: unknown };
    return m && typeof m === 'object' && m.kind === 'data' ? 'data' : 'code';
  } catch {
    return 'code';
  }
}

/**
 * A code plugin needs `manifest.json` and `index.js` and carries no flows. A data plugin needs `manifest.json`,
 * has **no `index.js`** (so nothing in it can run), and may carry flows. Both rules matter: a data package is
 * reviewed lightly because it holds no code.
 */
function checkKind(files: Record<string, Uint8Array>): void {
  if (!files['manifest.json']) throw new PackageError('The package needs manifest.json');
  const names = Object.keys(files);
  const flows = names.filter((n) => FLOW_FILE.test(n));
  if (kindOf(files['manifest.json']) === 'data') {
    if (files['index.js']) throw new PackageError('A data package has no index.js');
    if (flows.length > MAX_FLOW_FILES) throw new PackageError(`A data package may have at most ${MAX_FLOW_FILES} flows`);
    for (const n of flows) if (files[n].length > MAX_FLOW_BYTES) throw new PackageError(`"${n}" is larger than ${MAX_FLOW_BYTES} bytes`);
  } else {
    if (!files['index.js']) throw new PackageError('The package needs index.js');
    if (flows.length > 0) throw new PackageError('Only a data package can carry flows');
  }
}

function checkNames(names: string[]): void {
  const seen = new Set<string>();
  for (const n of names) {
    if (!(PACKAGE_FILES as readonly string[]).includes(n) && !FLOW_FILE.test(n)) throw new PackageError(`"${n}" is not allowed in a package; only ${PACKAGE_FILES.join(', ')} and flows/<name>.fdl`);
    if (seen.has(n)) throw new PackageError(`"${n}" appears twice`);
    seen.add(n);
  }
}

/** Reads a package written by `packFiles` (or any zip with stored entries). Anything unusual is refused. */
export function unpackFiles(bytes: Uint8Array): Record<string, Uint8Array> {
  if (bytes.length > MAX_PACKAGE_BYTES) throw new PackageError(`The package is larger than ${MAX_PACKAGE_BYTES} bytes`);
  if (bytes.length < 22) throw new PackageError('Not a package');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record has no comment in our packages, so it is the last 22 bytes; a zip with a comment is refused.
  const e = bytes.length - 22;
  if (v.getUint32(e, true) !== 0x06054b50 || v.getUint16(e + 20, true) !== 0) throw new PackageError('Not a package');
  const count = v.getUint16(e + 10, true);
  const cdSize = v.getUint32(e + 12, true);
  let p = v.getUint32(e + 16, true);
  if (p + cdSize !== e) throw new PackageError('Not a package');
  if (count > PACKAGE_FILES.length + MAX_FLOW_FILES) throw new PackageError('The package has too many files');
  const out: Record<string, Uint8Array> = {};
  for (let i = 0; i < count; i++) {
    if (p + 46 > e || v.getUint32(p, true) !== 0x02014b50) throw new PackageError('Not a package');
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const csize = v.getUint32(p + 20, true);
    const usize = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true);
    const xlen = v.getUint16(p + 30, true);
    const clen = v.getUint16(p + 32, true);
    const lo = v.getUint32(p + 42, true);
    if (flags & 1) throw new PackageError('Encrypted packages are not allowed');
    if (method !== 0 || csize !== usize) throw new PackageError('Package files must be stored without compression');
    let name: string;
    try { name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen)); } catch { throw new PackageError('A file name is not valid text'); }
    if (name in out) throw new PackageError(`"${name}" appears twice`);
    checkNames([name]);
    if (lo + 30 > e || v.getUint32(lo, true) !== 0x04034b50) throw new PackageError('Not a package');
    const start = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true);
    if (start + usize > e) throw new PackageError('Not a package');
    const data = bytes.slice(start, start + usize);
    if (crc32(data) !== crc) throw new PackageError(`"${name}" is damaged`);
    out[name] = data;
    p += 46 + nlen + xlen + clen;
  }
  if (p !== e) throw new PackageError('Not a package');
  checkKind(out);
  return out;
}

// ---------------------------------------------------------------------------
// Hash, statement, signature
// ---------------------------------------------------------------------------

const toHex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
}

/** What the registry vouches for. The list order is fixed so the signed text is the same everywhere. */
export interface SignedStatement {
  name: string;
  version: string;
  sha256: string;
  capabilities: string[];
  network: string[];
  signedAt: string;
}

export interface PackageSignature {
  keyId: string;
  /** Base64 Ed25519 signature of `canonicalStatement(statement)`. */
  signature: string;
  statement: SignedStatement;
}

export interface TrustedKey {
  keyId: string;
  /** Base64 raw Ed25519 public key (32 bytes). */
  publicKey: string;
  /** The key signs nothing new after this time; versions it signed earlier still verify. ISO date. */
  notAfter: string;
}

export function canonicalStatement(s: SignedStatement): string {
  return JSON.stringify({
    name: s.name,
    version: s.version,
    sha256: s.sha256,
    capabilities: [...s.capabilities].sort(),
    network: [...s.network].sort(),
    signedAt: s.signedAt,
  });
}

const b64 = {
  encode: (b: Uint8Array) => btoa(String.fromCharCode(...b)),
  decode: (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
};

export interface PackageInfo {
  manifest: { name: string; version: string; capabilities: string[]; network: string[]; [k: string]: unknown };
  files: Record<string, Uint8Array>;
  sha256: string;
}

const NAME = /^[a-z][a-z0-9-]{2,39}$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Reads a package and checks its manifest has what the registry needs. */
export async function readPackage(bytes: Uint8Array): Promise<PackageInfo> {
  const files = unpackFiles(bytes);
  let manifest: unknown;
  try { manifest = JSON.parse(dec.decode(files['manifest.json'])); } catch { throw new PackageError('manifest.json is not valid JSON'); }
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) throw new PackageError('manifest.json must be an object');
  const m = manifest as Record<string, unknown>;
  if (typeof m.name !== 'string' || !NAME.test(m.name)) throw new PackageError('manifest name must be kebab-case, 3 to 40 characters');
  if (typeof m.version !== 'string' || !SEMVER.test(m.version)) throw new PackageError('manifest version must be semver');
  const list = (v: unknown, what: string) => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new PackageError(`manifest ${what} must be a list of text`);
    return v as string[];
  };
  return {
    manifest: { ...m, name: m.name, version: m.version, capabilities: list(m.capabilities, 'capabilities'), network: list(m.network, 'network') },
    files,
    sha256: await sha256Hex(bytes),
  };
}

/** Signs the statement for a package (registry side, and tests). `privateKey` is a WebCrypto Ed25519 private key. */
export async function signPackage(bytes: Uint8Array, privateKey: CryptoKey, keyId: string, signedAt: string): Promise<PackageSignature> {
  const info = await readPackage(bytes);
  const statement: SignedStatement = { name: info.manifest.name, version: info.manifest.version, sha256: info.sha256, capabilities: info.manifest.capabilities, network: info.manifest.network, signedAt };
  const sig = await crypto.subtle.sign('Ed25519', privateKey, enc.encode(canonicalStatement(statement)) as BufferSource);
  return { keyId, signature: b64.encode(new Uint8Array(sig)), statement };
}

/**
 * Checks a downloaded package against a signature and the keys the app trusts. Throws `PackageError` with a reason;
 * returns the package contents when everything matches.
 */
export async function verifyPackage(bytes: Uint8Array, sig: PackageSignature, keys: TrustedKey[]): Promise<PackageInfo> {
  const key = keys.find((k) => k.keyId === sig.keyId);
  if (!key) throw new PackageError('The package was signed with a key this app does not trust');
  const signedAt = Date.parse(sig.statement.signedAt);
  if (!Number.isFinite(signedAt)) throw new PackageError('The signature has no valid date');
  if (signedAt > Date.parse(key.notAfter)) throw new PackageError('The signing key had expired when this was signed');
  let publicKey: CryptoKey;
  try {
    publicKey = await crypto.subtle.importKey('raw', b64.decode(key.publicKey) as BufferSource, 'Ed25519', false, ['verify']);
  } catch {
    throw new PackageError('The trusted key is not usable');
  }
  let ok = false;
  try {
    ok = await crypto.subtle.verify('Ed25519', publicKey, b64.decode(sig.signature) as BufferSource, enc.encode(canonicalStatement(sig.statement)) as BufferSource);
  } catch {
    ok = false;
  }
  if (!ok) throw new PackageError('The signature is not valid');
  const info = await readPackage(bytes);
  const s = sig.statement;
  if (info.sha256 !== s.sha256) throw new PackageError('The package does not match what was signed');
  if (info.manifest.name !== s.name || info.manifest.version !== s.version) throw new PackageError('The package name or version differs from what was signed');
  const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
  if (!same(info.manifest.capabilities, s.capabilities) || !same(info.manifest.network, s.network)) {
    throw new PackageError('The capabilities or network list differ from what was signed');
  }
  return info;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}$/;

/**
 * What the catalog requires beyond a readable manifest: a license for users and a
 * security contact. Returns one message per problem; empty means fine.
 */
export function registryManifestProblems(manifest: Record<string, unknown>): string[] {
  const out: string[] = [];
  const lic = manifest.license;
  if (typeof lic !== 'string' || lic.trim() === '') out.push('manifest needs a license (an SPDX id such as MIT, or LicenseRef-...)');
  else if (lic.length > 100) out.push('manifest license is longer than 100 characters');
  const sec = manifest.security;
  if (typeof sec !== 'string' || sec.trim() === '') out.push('manifest needs a security contact (an email address or an https address)');
  else if (!(EMAIL.test(sec) || /^https:\/\/[^\s]{4,190}$/.test(sec))) out.push('manifest security must be an email address or an https address');
  return out;
}
