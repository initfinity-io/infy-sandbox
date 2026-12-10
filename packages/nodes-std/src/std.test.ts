// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { createNodeHost, runFlow } from '@initfinity/host-node';
import { compile, startRun, type Permissions } from '@initfinity/runtime';
import { stdImpls, stdRegistry } from './index.js';

const perms: Permissions = { net: {}, fs: false, env: false, exec: false, code: true, secrets: true, caps: [] };
const flow = (nodes: object[], edges: object[] = []) => ({ format: 'initfinity.flow/1', id: 'f', name: 'f', nodes: nodes.map((n) => ({ version: 1, config: {}, ...n })), edges });
const run = async (f: object, o: { allowPrivate?: boolean; credentials?: { resolve(n: string): string | undefined } } = {}) => {
  const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, ...o });
  const c = compile(f, stdRegistry(), nh.info);
  expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { nh, plan: c.plan!, r: await (await runFlow(c.plan!, nh)).done };
};
const C = (id: string, value: unknown) => ({ id, type: 'std.const', config: { value } });

describe('nodes-std', () => {
  it('if routes to one port and skips the other', async () => {
    const { r } = await run(flow([C('v', 5), { id: 'i', type: 'std.if', config: { op: 'gt', than: 3 } }, { id: 'y', type: 'std.merge' }, { id: 'n', type: 'std.merge' }],
      [{ from: 'v.out', to: 'i.in' }, { from: 'i.then', to: 'y.items' }, { from: 'i.else', to: 'n.items' }]));
    expect(r.state.outputs['y.out']).toEqual([5]);
    expect(r.state.acts['n@0.0']?.status).toBe('skipped');
  });

  it('first and merge take values in edge order; math, json and template compute', async () => {
    const { r } = await run(flow([
      C('a', 6), C('b', 3), C('o', { user: { name: 'Ada' }, n: [1, 2] }),
      { id: 'm', type: 'std.math', config: { op: 'div' } },
      { id: 'f', type: 'std.first' },
      { id: 'g', type: 'std.json', config: { op: 'get', path: 'user.name' } },
      { id: 't', type: 'std.text.template', config: { template: 'Hi {{user.name}} {{n}} {{nope}}!' } },
    ], [{ from: 'a.out', to: 'm.a' }, { from: 'b.out', to: 'm.b' }, { from: 'b.out', to: 'f.items' }, { from: 'a.out', to: 'f.items' }, { from: 'o.out', to: 'g.in' }, { from: 'o.out', to: 't.values' }]));
    expect(r.state.outputs).toMatchObject({ 'm.out': 2, 'f.out': 3, 'g.out': 'Ada', 't.out': 'Hi Ada [1,2] !' });
  });

  it('math divides by zero with a node error; json parse failure is parse-error', async () => {
    const z = await run(flow([C('a', 1), C('b', 0), { id: 'm', type: 'std.math', config: { op: 'div' } }], [{ from: 'a.out', to: 'm.a' }, { from: 'b.out', to: 'm.b' }]));
    expect(z.r.error).toMatchObject({ message: 'Cannot divide by zero.' });
    const p = await run(flow([C('a', '{x'), { id: 'j', type: 'std.json', config: { op: 'parse' } }], [{ from: 'a.out', to: 'j.in' }]));
    expect(p.r.status).toBe('failed');
  });

  it('state.set then state.get round-trips', async () => {
    const { r } = await run(flow([C('a', 'v'), { id: 's', type: 'std.state.set', config: { key: 'k' } }, { id: 'g', type: 'std.state.get', config: { key: 'k' } }],
      [{ from: 'a.out', to: 's.in' }, { from: 's.out', to: 'g.after' }]));
    expect(r.state.outputs['g.out']).toBe('v');
  });

  it('http goes through the guard with declared hosts, parses json and fails on an error status', async () => {
    const server = http.createServer((req, res) => { res.statusCode = req.url === '/bad' ? 502 : 200; res.end('{"ok":true}'); });
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as { port: number }).port;
    try {
      const get = (path: string) => flow([{ id: 'h', type: 'std.http', config: { url: `http://localhost:${port}${path}` }, needs: { net: ['localhost'] } }]);
      expect((await run(get('/ok'), { allowPrivate: true })).r.state.outputs).toMatchObject({ 'h.status': 200, 'h.json': { ok: true } });
      const bad = (await run(get('/bad'), { allowPrivate: true })).r;
      expect(bad.status).toBe('failed');
      expect(bad.error).toMatchObject({ message: 'HTTP 502' });
    } finally { server.close(); }
  });

  it('http posts to a URL held in a credential and keeps the URL out of the log', async () => {
    const seen: string[] = [];
    const server = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { seen.push(`${req.method} ${req.url} ${req.headers['content-type'] ?? ''} ${b}`); res.end('ok'); }); });
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as { port: number }).port;
    const secret = `http://localhost:${port}/hook/T0-SECRET`;
    const post = (cfg: object) => flow([C('b', { text: 'hi' }), { id: 'h', type: 'std.http', config: { method: 'POST', urlSecret: 'hook', ...cfg }, needs: { net: ['localhost'] } }], [{ from: 'b.out', to: 'h.body' }]);
    try {
      const credentials = { resolve: (n: string) => (n === 'hook' ? secret : undefined) };
      const ok = await run(post({}), { allowPrivate: true, credentials });
      expect(ok.r.state.outputs['h.status']).toBe(200);
      expect(seen).toEqual(['POST /hook/T0-SECRET application/json {"text":"hi"}']);
      expect(JSON.stringify(ok.r.events)).not.toContain('T0-SECRET');
      // The host is still checked against the node's declared hosts.
      const other = flow([C('b', 1), { id: 'h', type: 'std.http', config: { urlSecret: 'hook' }, needs: { net: ['example.com'] } }], [{ from: 'b.out', to: 'h.body' }]);
      expect((await run(other, { allowPrivate: true, credentials })).r.status).toBe('failed');
      // A dead endpoint fails with a message that does not repeat the URL.
      server.close();
      const dead = await run(post({}), { allowPrivate: true, credentials });
      expect(dead.r.status).toBe('failed');
      expect(JSON.stringify(dead.r.events)).not.toContain('T0-SECRET');
      // A missing credential fails before any call, and a node with neither url nor credential fails too.
      expect((await run(post({}), { allowPrivate: true, credentials: { resolve: () => undefined } })).r.error).toMatchObject({ slug: 'credential-unavailable' });
      expect((await run(flow([{ id: 'h', type: 'std.http', config: {}, needs: { net: ['localhost'] } }]), { allowPrivate: true })).r.status).toBe('failed');
    } finally { server.close(); }
  });

  describe('approve and ask', () => {
    const f = (cfg: object, node = 'std.approve') => flow([C('s', 7), { id: 'a', type: node, config: { title: 'ok?', ...cfg } }, { id: 'p', type: 'std.merge' }],
      [{ from: 's.out', to: 'a.in' }, { from: node === 'std.ask' ? 'a.out' : 'a.approved', to: 'p.items' }]);

    it('suspends with a prompt and resumes on approval', async () => {
      const { nh, plan, r } = await run(f({}));
      expect(r).toMatchObject({ status: 'suspended', awaiting: ['a@0.0'] });
      expect(r.events.find((e) => e.type === 'NodeSuspended')).toMatchObject({ kind: 'approve', prompt: { title: 'ok?' } });
      const again = await (await runFlow(plan, nh, { runId: 'x', resume: false, log: r.events, answer: { activation: 'a@0.0', answer: 'approve', by: 'me' } })).done;
      expect(again.state.outputs['p.out']).toEqual([7]);
    });

    it('timeoutSec routes to the timeout port when it fires', async () => {
      const { r } = await run(f({ timeoutSec: 60 }));
      expect(r.events.find((e) => e.type === 'NodeSuspended')).toMatchObject({ timeout: { ms: 60_000, outputs: { timeout: 7 } } });
    });

    it('ask emits the answer on out', async () => {
      const { nh, plan, r } = await run(f({}, 'std.ask'));
      const again = await (await runFlow(plan, nh, { log: r.events, answer: { activation: 'a@0.0', answer: 'hello' } })).done;
      expect(again.state.outputs['p.out']).toEqual(['hello']);
    });

    it('ask validates the answer against its options', async () => {
      const { nh, plan, r } = await run(f({ schema: { enum: ['a', 'b'] } }, 'std.ask'));
      expect(r.status).toBe('suspended');
      const bad = await (await runFlow(plan, nh, { log: r.events, answer: { activation: 'a@0.0', answer: 'zzz' } })).done;
      expect(bad.error).toMatchObject({ code: 'IF4301' });
    });
  });

  it('time.now, crypto.hash and crypto.uuid compute and replay', async () => {
    const f = flow([{ id: 't', type: 'std.time.now' }, { id: 'u', type: 'std.crypto.uuid' }, C('x', 'abc'), { id: 'h', type: 'std.crypto.hash' }], [{ from: 'x.out', to: 'h.in' }]);
    const { nh, plan, r } = await run(f);
    expect(r.state.outputs['h.out']).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(r.state.outputs['u.out']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const replay = await startRun(plan, nh.forPlan(plan), { log: r.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished') as never }).done;
    expect(replay.state.outputs).toEqual(r.state.outputs);
  });

  it('llm records the completion, replays without the provider, and labels its output', async () => {
    let calls = 0;
    const llm = { complete: async (r: { messages: Array<{ content: string }> }) => { calls++; return { text: `re: ${r.messages.at(-1)!.content}`, usage: { inputTokens: 3, outputTokens: 2 } }; } };
    const f = flow([C('p', 'hi'), { id: 'm', type: 'std.llm', config: { model: 'x' } }], [{ from: 'p.out', to: 'm.prompt' }]);
    const nh = createNodeHost({ nodes: stdImpls(), permissions: { ...perms, caps: ['llm'] }, llm });
    const c = compile(f, stdRegistry(), nh.info);
    expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const r = await (await runFlow(c.plan!, nh)).done;
    expect(r.state.outputs).toMatchObject({ 'm.text': 're: hi', 'm.usage': { inputTokens: 3, outputTokens: 2 } });
    const replay = await startRun(c.plan!, nh.forPlan(c.plan!), { log: r.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished') as never }).done;
    expect(replay.state.outputs).toEqual(r.state.outputs);
    expect(calls).toBe(1);
    const bare = createNodeHost({ nodes: stdImpls(), permissions: { ...perms, caps: ['llm'] } });
    expect((await (await runFlow(c.plan!, bare)).done).status).toBe('failed');
  });

  it('delay waits once on the host clock, replays without waiting, and cancel interrupts it', async () => {
    const slept: number[] = [];
    const clock = { now: () => 1_000, sleep: async (ms: number, sg?: AbortSignal) => { slept.push(ms); return sg?.aborted ? false : true; } };
    const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, clock });
    const c = compile(flow([C('v', 'x'), { id: 'd', type: 'std.delay', config: { ms: 5000 } }], [{ from: 'v.out', to: 'd.in' }]), stdRegistry(), nh.info);
    const r = await (await runFlow(c.plan!, nh)).done;
    expect(r.state.outputs['d.out']).toBe('x');
    expect(slept).toEqual([5000]);
    const replay = await startRun(c.plan!, nh.forPlan(c.plan!), { log: r.events.filter((e) => e.type !== 'NodeCompleted' && e.type !== 'RunFinished') as never }).done;
    expect(replay.state.outputs['d.out']).toBe('x');
    expect(slept).toEqual([5000]);
    const bad = compile(flow([C('v', 'x'), { id: 'd', type: 'std.delay', config: { ms: -1 } }], [{ from: 'v.out', to: 'd.in' }]), stdRegistry(), nh.info);
    expect((await (await runFlow(bad.plan!, nh)).done).error).toMatchObject({ slug: 'bad-sleep' });
    const slow = createNodeHost({ nodes: stdImpls(), permissions: perms, clock: { now: () => 0, sleep: (_ms, sg) => new Promise<boolean>((res) => sg?.addEventListener('abort', () => res(false))) } });
    const h = await runFlow(c.plan!, slow);
    setTimeout(() => h.cancel(), 20);
    expect((await h.done).status).toBe('canceled');
  });
});

describe('std.choose', () => {
  const choose = (cfg: object, extra: object[] = [], edges: object[] = []) => flow([...extra, { id: 'c', type: 'std.choose', config: cfg }], edges);
  it('suspends with the options, accepts one of them, and gives it on out', async () => {
    const { nh, plan, r } = await run(choose({ message: 'Pick', options: 'Red\n Green\n\nBlue', defaultValue: '2' }));
    expect(r.status).toBe('suspended');
    expect(r.events.find((e) => e.type === 'NodeSuspended')).toMatchObject({ kind: 'ask', prompt: { title: 'Pick', options: ['Red', 'Green', 'Blue'], defaultIndex: 1 } });
    const bad = await (await runFlow(plan, nh, { log: r.events, answer: { activation: 'c@0.0', answer: 'Pink' } })).done;
    expect(bad.error).toMatchObject({ code: 'IF4301' });
    const ok = await (await runFlow(plan, nh, { log: r.events, answer: { activation: 'c@0.0', answer: 'Blue' } })).done;
    expect(ok.state.outputs['c.out']).toBe('Blue');
  });
  it('takes the question from a wired object and the options from a wired string', async () => {
    const { r } = await run(choose({}, [C('m', { data: { text: 'Which?' } }), C('o', 'A\nB')], [{ from: 'm.out', to: 'c.message' }, { from: 'o.out', to: 'c.options' }]));
    expect(r.events.find((e) => e.type === 'NodeSuspended')).toMatchObject({ prompt: { title: 'Which?', options: ['A', 'B'] } });
  });
  it('fails with no options', async () => {
    expect((await run(choose({ options: '  ' }))).r.status).toBe('failed');
  });
});

describe('std.math.expr', () => {
  const expr = (formula: string, ins: Array<[string, unknown]> = []) => run(flow([...ins.map(([p, v]) => C(`i_${p}`, v)), { id: 'm', type: 'std.math.expr', config: { formula } }], ins.map(([p]) => ({ from: `i_${p}.out`, to: `m.${p}` }))));
  it('evaluates over a, b, c and d, with 0 for what is not wired', async () => {
    expect((await expr('a * b + c', [['a', 3], ['b', 4]])).r.state.outputs['m.out']).toBe(12);
    expect((await expr('a % 3 == 0', [['a', 9]])).r.state.outputs['m.out']).toBe(true);
    expect((await expr('sqrt(16) + max(a, 2)', [['a', 5]])).r.state.outputs['m.out']).toBe(9);
    expect((await expr('')).r.state.outputs['m.out']).toBe(0);
    expect((await expr('a + b', [['a', '1'], ['b', 2]])).r.state.outputs['m.out']).toBe(3);
    expect((await expr('[a, b] * 2', [['a', 1], ['b', 2]])).r.state.outputs['m.out']).toEqual([2, 4]);
  });
  it('fails the node for a formula that does not run or reaches for the disabled functions', async () => {
    for (const f of ['a +', 'nope(1)', 'sin(t * 0.1)', 'import({x: 1})', 'evaluate("1")', 'createUnit("foo")', 'parse("1")']) expect((await expr(f, [['a', 1]])).r.status, f).toBe('failed');
  });
});

describe('std.time', () => {
  const at = async (nodes: object[], edges: object[] = [], now = Date.UTC(2024, 5, 15, 23, 30, 5)) => {
    const nh = createNodeHost({ nodes: stdImpls(), permissions: perms, clock: { now: () => now, sleep: async () => true } });
    const c = compile(flow(nodes, edges) as never, stdRegistry(), nh.info);
    expect(c.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    return (await runFlow(c.plan!, nh)).done;
  };
  it('time.now gives the parts in UTC, or in the zone asked for', async () => {
    const r = await at([{ id: 'u', type: 'std.time.now' }, { id: 'k', type: 'std.time.now', config: { timeZone: 'Asia/Tokyo' } }, { id: 'x', type: 'std.time.now', config: { timeZone: 'Nope/Zone' } }]);
    expect(r.status).toBe('failed');
    const ok = await at([{ id: 'u', type: 'std.time.now' }, { id: 'k', type: 'std.time.now', config: { timeZone: 'Asia/Tokyo' } }]);
    expect([ok.state.outputs['u.year'], ok.state.outputs['u.month'], ok.state.outputs['u.day'], ok.state.outputs['u.hour'], ok.state.outputs['u.minute'], ok.state.outputs['u.second'], ok.state.outputs['u.unix']]).toEqual([2024, 6, 15, 23, 30, 5, 1718494205]);
    expect([ok.state.outputs['k.day'], ok.state.outputs['k.hour']]).toEqual([16, 8]);
  });
  it('time.elapsed marks a start and measures from it', async () => {
    const r = await at([{ id: 'a', type: 'std.time.elapsed', config: { mode: 'mark' } }, { id: 'b', type: 'std.time.elapsed', config: { mode: 'measure' } }, C('s', Date.UTC(2024, 5, 15, 23, 30, 0))], [{ from: 's.out', to: 'b.in' }]);
    expect([r.state.outputs['a.marked'], r.state.outputs['a.elapsed']]).toEqual([true, 0]);
    expect([r.state.outputs['b.elapsed'], r.state.outputs['b.seconds'], r.state.outputs['b.marked']]).toEqual([5000, 5, false]);
  });
});

describe('std.ask message and default', () => {
  it('a wired message replaces the title, and the default goes into the prompt', async () => {
    const { r } = await run(flow([C('m', { text: 'Your name?' }), { id: 'a', type: 'std.ask', config: { title: 'x', default: 'Ada' } }], [{ from: 'm.out', to: 'a.message' }]));
    expect(r.events.find((e) => e.type === 'NodeSuspended')).toMatchObject({ prompt: { title: 'Your name?', default: 'Ada' } });
  });
});

describe('std.const', () => {
  it('outputs its value, and a value wired to in replaces it', async () => {
    const alone = await run(flow([C('c', { a: 1 })]));
    expect(alone.r.state.outputs['c.out']).toEqual({ a: 1 });
    const wired = await run(flow([C('src', [1, 2]), C('c', { a: 1 })], [{ from: 'src.out', to: 'c.in' }]));
    expect(wired.r.state.outputs['c.out']).toEqual([1, 2]);
  });
  it('keeps a wired text as text, and a wired null counts as nothing wired', async () => {
    const text = await run(flow([C('src', '{"a":1}'), C('c', 0)], [{ from: 'src.out', to: 'c.in' }]));
    expect(text.r.state.outputs['c.out']).toBe('{"a":1}');
    const nul = await run(flow([C('src', null), C('c', 7)], [{ from: 'src.out', to: 'c.in' }]));
    expect(nul.r.state.outputs['c.out']).toBe(7);
  });
});

describe('node looks', () => {
  it('every std node has an icon of its own and none is the fallback gear', async () => {
    const { stdLooks, stdNodes } = await import('./index.js');
    const types = stdNodes.map((d) => `std.${d.type}`);
    const missing = types.filter((t) => !stdLooks[t]);
    expect(missing, 'std nodes without a look').toEqual([]);
    const icons = types.map((t) => stdLooks[t]!.icon);
    expect(icons.filter((i) => i === '⚙️')).toEqual([]);
    const dup = icons.filter((i, n) => icons.indexOf(i) !== n);
    expect(dup, 'icons used by more than one node').toEqual([]);
    expect(Object.keys(stdLooks).filter((t) => !types.includes(t)), 'looks for nodes that do not exist').toEqual([]);
  });
});
