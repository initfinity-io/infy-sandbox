// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC

const v4 = (s: string): number[] | undefined => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return undefined;
  const p = m.slice(1).map(Number);
  return p.every((n) => n <= 255) ? p : undefined;
};

/** Expands an IPv6 literal to eight 16-bit groups; an embedded IPv4 tail becomes two groups. */
function v6(s: string): number[] | undefined {
  let text = s.replace(/^\[|\]$/g, '').split('%')[0]!.toLowerCase();
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail) {
    const q = v4(tail[1]!);
    if (!q) return undefined;
    text = text.slice(0, -tail[1]!.length) + ((q[0]! << 8) | q[1]!).toString(16) + ':' + ((q[2]! << 8) | q[3]!).toString(16);
  }
  const halves = text.split('::');
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return undefined;
  const groups = [...head, ...Array(fill).fill('0'), ...rest].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : undefined;
}

const blockedV4 = ([a, b]: number[]): boolean =>
  a === 0 || a === 10 || a === 127 || (a === 100 && b! >= 64 && b! <= 127) || (a === 169 && b === 254) || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168) || a! >= 224;

/** True for loopback, link-local, RFC 1918, shared, unique-local, multicast, unspecified and metadata addresses; unparseable input is blocked. */
export function isBlockedAddress(address: string): boolean {
  const a = v4(address);
  if (a) return blockedV4(a);
  const g = v6(address);
  if (!g) return true;
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return blockedV4([g[6]! >> 8, g[6]! & 255]);
  if (g.every((x, i) => (i < 7 ? x === 0 : x <= 1))) return true;
  return (g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xffc0) === 0xfe80 || (g[0]! & 0xff00) === 0xff00 || g[0] === 0xfd00;
}

export const isIpLiteral = (host: string): boolean => v4(host) !== undefined || (host.includes(':') && v6(host) !== undefined);
