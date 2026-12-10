// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { isBlockedAddress, isIpLiteral } from './address.js';
import { CapError } from './errors.js';

/** What the node asked for besides the URL. Sent only to the host first requested. */
export interface EgressRequest { method?: string; body?: string }

export interface EgressResponse { status: number; headers?: { [name: string]: string }; body?: unknown }

/** What the host supplies: DNS and a connection to an address it already checked. */
export interface EgressTransport {
  resolve(host: string): Promise<string[]>;
  /** Connects to `address` (not to the name) and returns the response without following redirects. */
  connect(url: URL, address: string, headers?: { [name: string]: string }, req?: EgressRequest): Promise<EgressResponse>;
}

export interface EgressOptions {
  /** Hosts from the flow's `needs.net`; `*.example.com` matches subdomains. */
  hosts: readonly string[];
  /** Local development only; ignored when `hostKind` is `hosted`. */
  allowPrivate?: boolean;
  hostKind?: 'local' | 'hosted';
  maxRedirects?: number;
  /** Sent only to the host first requested, never on a redirect to another host. */
  headers?: { [name: string]: string };
}

const matches = (pattern: string, host: string): boolean =>
  pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1 : pattern === host;

/** Egress guard for one node: declared hosts, blocked ranges after DNS, every redirect hop, connect to the checked address. */
export function createEgress(t: EgressTransport, o: EgressOptions): (url: string, req?: EgressRequest) => Promise<EgressResponse> {
  const allowPrivate = o.allowPrivate === true && o.hostKind !== 'hosted';
  const limit = o.maxRedirects ?? 5;
  return async function fetchGuarded(start, first) {
    let url = new URL(start);
    let req = first;
    const origin = url.hostname;
    for (let hop = 0; ; hop++) {
      const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      const addresses = isIpLiteral(host) ? [host] : await t.resolve(host);
      // Every address that passed the check is a candidate; a name with an IPv6 and an IPv4 record may listen on only one.
      const usable = allowPrivate ? addresses : addresses.filter((a) => !isBlockedAddress(a));
      const address = usable[0];
      if (address === undefined) throw new CapError('egress-blocked', `${host} resolves to a private or reserved address.`);
      if (!o.hosts.some((p) => matches(p.toLowerCase(), host))) throw new CapError('permission-denied', `The flow does not declare network access to ${host}.`);
      const sameHost = url.hostname === origin;
      let res: EgressResponse | undefined;
      let failure: unknown;
      for (const a of usable) {
        try {
          res = await t.connect(url, a, sameHost ? o.headers : undefined, sameHost ? req : undefined);
          break;
        } catch (err) {
          failure = err;
          if (err instanceof CapError) throw err;
        }
      }
      if (res === undefined) throw failure;
      const next = res.status >= 300 && res.status < 400 ? res.headers?.location : undefined;
      if (next === undefined) return res;
      if (hop >= limit) throw new CapError('egress-blocked', 'Too many redirects.');
      // 303, and 301 or 302 after a POST, turn into a GET without a body; 307 and 308 keep both (RFC 9110 section 15.4).
      const m = (req?.method ?? 'GET').toUpperCase();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && m === 'POST')) req = undefined;
      url = new URL(next, url);
    }
  };
}
