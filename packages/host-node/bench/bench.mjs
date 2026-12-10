// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
// Benchmarks: scheduler overhead per node, cold start, QuickJS call cost, 10k-node compile.
// Usage: node bench/bench.mjs [--write] [--check]   (needs a built dist)
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineNode } from '@initfinity/node-api';
import { compile } from '@initfinity/runtime';
import { createNodeHost, runFlow } from '../dist/index.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const TOL = Number(process.env.BENCH_TOLERANCE ?? 0.1);
const BASELINE = `${here}baseline.json`;
const any = { kind: 'any', optional: true };
const man = (type) => ({ type, version: 1, inputs: { in: any }, outputs: { out: any }, config: {} });
const registry = { resolve: (type) => ({ manifest: man(type), hash: `sha256:${type}`, executor: type === 'x.js' ? 'quickjs' : 'inline' }) };
const perms = { net: {}, fs: false, env: false, exec: false, code: true, secrets: false, caps: [] };
const add = defineNode({ type: 'x.add', version: 1, inputs: { in: any }, outputs: { out: any }, run: (i) => ({ out: (i.in ?? 0) + 1 }) });
const JS = 'export default { async run(i) { return { out: (i.in ?? 0) + 1 }; } };';
const chain = (n, type) => ({
  format: 'initfinity.flow/1', id: 'bench', name: 'bench',
  nodes: Array.from({ length: n }, (_, k) => ({ id: `n${k}`, type, version: 1, config: {} })),
  edges: Array.from({ length: n - 1 }, (_, k) => ({ from: `n${k}.out`, to: `n${k + 1}.in` })),
});
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const timed = async (f) => { const t = performance.now(); await f(); return performance.now() - t; };
const host = (isolation) => createNodeHost({ nodes: { 'x.add': { executor: 'inline', def: add }, 'x.js': { executor: 'quickjs', code: JS } }, permissions: perms, isolation });

async function runChain(n, type, isolation) {
  const nh = host(isolation);
  const { plan, diagnostics } = compile(chain(n, type), registry, nh.info);
  if (!plan) throw new Error(JSON.stringify(diagnostics.slice(0, 2)));
  const ms = await timed(async () => { const r = await (await runFlow(plan, nh, { limits: { nodeOutputBytes: 1 << 20 } })).done; if (r.status !== 'succeeded') throw new Error(JSON.stringify(r.error)); });
  nh.dispose();
  return ms;
}

if (process.argv[2] === '--cold') {
  const t0 = Number(process.argv[3]);
  const nh = host('none');
  const { plan } = compile(chain(3, 'x.add'), registry, nh.info);
  await (await runFlow(plan, nh)).done;
  console.log(Date.now() - t0);
  process.exit(0);
}

const results = {};
const REPEAT = 5;
// Scheduler overhead: inline chain, ms per node.
{ const N = 2000; await runChain(200, 'x.add', 'none'); const xs = []; for (let i = 0; i < REPEAT; i++) xs.push((await runChain(N, 'x.add', 'none')) / N); results.schedulerMsPerNode = +median(xs).toFixed(4); }
// QuickJS call cost: per call, in-process and in a worker.
for (const iso of ['none', 'worker']) { const N = 500; await runChain(20, 'x.js', iso); const xs = []; for (let i = 0; i < REPEAT; i++) xs.push((await runChain(N, 'x.js', iso)) / N); results[`quickjsMsPerCall_${iso}`] = +median(xs).toFixed(4); }
// Compile time at 10k nodes.
{ const f = chain(10_000, 'x.add'); const nh = host('none'); compile(chain(200, 'x.add'), registry, nh.info); const xs = []; for (let i = 0; i < REPEAT; i++) xs.push(await timed(() => { const r = compile(f, registry, nh.info); if (!r.plan) throw new Error(JSON.stringify(r.diagnostics.slice(0, 2))); })); results.compile10kMs = +median(xs).toFixed(1); }
// Cold start: fresh process, import to first result, in ms.
{ const xs = []; for (let i = 0; i < REPEAT; i++) { const t0 = Date.now(); const p = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--cold', String(t0)], { encoding: 'utf8' }); if (p.status !== 0) throw new Error(p.stderr); xs.push(Number(p.stdout.trim())); } results.coldStartMs = median(xs); }

console.log(JSON.stringify(results, null, 2));
if (process.argv.includes('--write')) writeFileSync(BASELINE, JSON.stringify({ node: process.version, platform: `${process.platform}-${process.arch}`, results }, null, 2) + '\n');
if (process.argv.includes('--check')) {
  if (!existsSync(BASELINE)) throw new Error('no baseline.json; run with --write');
  const base = JSON.parse(readFileSync(BASELINE, 'utf8')).results;
  const bad = Object.entries(results).filter(([k, v]) => v > base[k] * (1 + TOL)).map(([k, v]) => `${k}: ${v} vs ${base[k]}`);
  if (bad.length) { console.error(`regressions over ${TOL * 100}%:\n` + bad.join('\n')); process.exit(1); }
  console.log('within tolerance of baseline');
}
