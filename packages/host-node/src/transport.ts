// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import type { EgressResponse, EgressTransport } from '@initfinity/runtime';

const MAX_BODY = 32 * 1024 * 1024;

/** Real DNS, and a connection to the address the guard already checked. TLS still verifies the original name. */
export const nodeTransport: EgressTransport = {
  async resolve(host) {
    return (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  },
  connect(url, address, headers, request) {
    const lib = url.protocol === 'https:' ? https : http;
    return new Promise<EgressResponse>((resolve, reject) => {
      const body = request?.body;
      const method = (request?.method ?? 'GET').toUpperCase();
      const req = lib.request(url, {
        method,
        headers: body === undefined ? headers : { ...headers, 'content-length': String(Buffer.byteLength(body)) },
        // Pin the socket to the checked address; the name is only used for Host and SNI.
        lookup: (_h, _o, cb) => (_o && (_o as { all?: boolean }).all ? (cb as unknown as (e: null, a: unknown) => void)(null, [{ address, family: address.includes(':') ? 6 : 4 }]) : cb(null, address, address.includes(':') ? 6 : 4)),
      }, (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) req.destroy(new Error('Response body too large.')); else chunks.push(c); });
        res.on('end', () => {
          const out: { [k: string]: string } = {};
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) out[k] = Array.isArray(v) ? v.join(', ') : v;
          resolve({ status: res.statusCode ?? 0, headers: out, body: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end(body);
    });
  },
};
