// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createHost, type HostCoreOptions, type NodeHost } from './core.js';
import { Sandbox, type SandboxOptions } from './sandbox.js';
import { nodeTransport } from './transport.js';

export { runFlow, type NodeHost, type NodeImpl, type RunFlowOptions } from './core.js';

export interface NodeHostOptions extends Omit<HostCoreOptions, 'transport' | 'sandbox' | 'fs'> {
  transport?: HostCoreOptions['transport'];
  /** Where untrusted code runs: `worker` (default) puts QuickJS in a worker thread with a watchdog; `none` runs it on the main thread. */
  isolation?: 'worker' | 'none';
  sandbox?: SandboxOptions;
}

/** The host for Node: system fetch with the SSRF policy, real files for `ctx.fs`, and QuickJS in a worker thread. */
export function createNodeHost({ isolation, sandbox, transport, ...o }: NodeHostOptions): NodeHost {
  return createHost({
    ...o,
    transport: transport ?? nodeTransport,
    fs: { readText: (p) => readFile(p, 'utf8'), writeText: (p, d) => writeFile(p, d), list: (p) => readdir(p), remove: (p) => unlink(p) },
    ...(isolation === 'none' ? {} : { sandbox: () => new Sandbox(sandbox) }),
  });
}
