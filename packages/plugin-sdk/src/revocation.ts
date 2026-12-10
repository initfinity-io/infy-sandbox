// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/** A registry revocation. `versionRange` is `*`, an exact version, `<x.y.z` or `<=x.y.z`. */
export interface Revocation {
  name: string;
  versionRange: string;
  reason: string;
  revokedAt: string;
}

const CORE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Orders two semver versions; a pre-release sorts before its release. Returns null when either is not semver. */
export function compareVersions(a: string, b: string): number | null {
  const x = CORE.exec(a);
  const y = CORE.exec(b);
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) {
    const d = Number(x[i]) - Number(y[i]);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (x[4] === y[4]) return 0;
  if (x[4] === undefined) return 1;
  if (y[4] === undefined) return -1;
  return x[4] < y[4] ? -1 : 1;
}

export function isValidRange(range: string): boolean {
  if (range === '*') return true;
  const m = /^(<=|<)?(.+)$/.exec(range);
  return !!m && CORE.test(m[2]);
}

/** Whether a version falls in a range. A range that cannot be read matches nothing. */
export function versionInRange(version: string, range: string): boolean {
  if (range === '*') return true;
  if (!isValidRange(range)) return false;
  const m = /^(<=|<)?(.+)$/.exec(range)!;
  const c = compareVersions(version, m[2]);
  if (c === null) return false;
  if (m[1] === '<') return c < 0;
  if (m[1] === '<=') return c <= 0;
  return c === 0;
}

/** The first revocation that applies to this plugin version, if any. */
export function findRevocation(list: Revocation[], name: string, version: string): Revocation | undefined {
  return list.find((r) => r.name === name && versionInRange(version, r.versionRange));
}
