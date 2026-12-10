// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createNodeHost, runFlow, type McpClient } from '@initfinity/host-node';
import { compile, type Clock, type Permissions } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from './index.js';

const DIR = join(__dirname, '../../runtime/corpus/cancel/mcp-call-canceled');

it('mcp-call-canceled: run cancel sends the MCP cancellation and does not wait past the grace period', async () => {
  const c = JSON.parse(readFileSync(join(DIR, 'case.json'), 'utf8')) as { expect: Record<string, any> };
  const flow = JSON.parse(readFileSync(join(DIR, 'flow.json'), 'utf8').replaceAll('"t.mcpcall"', '"std.mcp.call"').replaceAll('"t.const"', '"std.const"'));
  let t = 0;
  const clock: Clock = { now: () => t, sleep: async (ms, signal) => { await new Promise((r) => setTimeout(r, 0)); if (signal?.aborted) return false; t += ms; return true; } };
  let cancelSent = 0;
  let started!: () => void;
  const running = new Promise<void>((r) => (started = r));
  const client: McpClient = {
    listTools: async () => [{ name: 'slow', description: 'Slow', inputSchema: { type: 'object' } }],
    callTool: () => { started(); return new Promise(() => undefined); },
    cancel: () => { cancelSent++; },
  };
  const permissions: Permissions = { net: {}, fs: false, env: false, exec: false, code: true, secrets: true, caps: ['mcp'], mcp: ['docs'] };
  const nh = createNodeHost({ nodes: stdImpls(), permissions, clock, mcp: { connect: async () => client } });
  const compiled = compile(flow, stdRegistry(), nh.info);
  expect(compiled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const handle = await runFlow(compiled.plan!, nh, { graceMs: 5000 });
  await running;
  handle.cancel('user');
  const run = await handle.done;
  expect(run.status).toBe(c.expect.status);
  expect(cancelSent).toBe(1);
  expect(run.events.some((e) => e.type === 'CancelDelivered' && e.kind === 'mcp')).toBe(true);
  expect(run.events.filter((e) => e.type === 'NodeCanceled').map((e) => (e as { activation: string }).activation)).toEqual(c.expect.canceled);
});
