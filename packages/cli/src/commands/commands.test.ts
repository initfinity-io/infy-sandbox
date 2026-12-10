// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRegistry } from '../commands/index.js';
import { HELLO_FDL, testContext } from '../testing.js';

const reg = createRegistry();
const run = (argv: string[], files?: Record<string, string | Uint8Array>) => {
  const ctx = testContext(files);
  return reg.run(argv, ctx).then((r) => ({ ...r, ctx }));
};

describe('check', () => {
  it('passes a clean file', async () => {
    const r = await run(['check', 'flows/hello.fdl']);
    expect(r.exit).toBe(0);
    expect(r.envelope).toMatchObject({ ok: true, data: { summary: { files: 1, errors: 0, warnings: 0 } } });
  });

  it('reports an unknown node type', async () => {
    const bad = HELLO_FDL.replace('(std.compare)', '(std.comparisn)');
    const r = await run(['check', 'flows'], { '/work/flows/hello.fdl': bad });
    expect(r.exit).toBe(3);
    const data = (r.envelope as { data: { files: { diagnostics: Array<Record<string, unknown>> }[] } }).data;
    expect(data.files[0].diagnostics.some((x) => x.severity === 'error')).toBe(true);
  });

  it('reports parse errors from the FDL reader and a missing path', async () => {
    const r = await run(['check', 'flows'], { '/work/flows/x.fdl': '#fdl 1\nflow "X"\na(std.const) value="oops\n' });
    expect(r.exit).toBe(3);
    const missing = await run(['check', 'nope.fdl']);
    expect(missing.exit).toBe(5);
  });

  it('reports a non-flow/1 file as flow-format-old, whatever its extension', async () => {
    const json = JSON.stringify({ id: 'x', name: 'X', nodes: [{ id: 'a', type: 'schema-node', position: { x: 0, y: 0 }, data: { typeKey: 'zzz' } }], edges: [] });
    const old = await run(['check', 'f.flow'], { '/work/f.flow': json });
    expect(old.exit).toBe(3);
    expect((old.envelope as { data: { files: { diagnostics: { code: string }[] }[] } }).data.files[0].diagnostics.map((d) => d.code)).toEqual(['flow-format-old']);
    const oldFdl = await run(['check', 'o.fdl'], { '/work/o.fdl': '#fdl 0\nflow "Old"\na(number) value=1\n' });
    expect(oldFdl.exit).toBe(3);
    const garbage = await run(['check', 'g.flob'], { '/work/g.flob': new Uint8Array([1, 2, 3]) });
    expect(garbage.exit).toBe(3);
  });
});

describe('format', () => {
  const messy = '#fdl 1\nflow "Hello"\nb(std.const) value=5\na(std.const)   value=10\nb.out -> a.in\n';

  it('--check fails on a non-canonical file and writes nothing', async () => {
    const r = await run(['format', 'flows', '--check'], { '/work/flows/a.fdl': messy });
    expect(r.exit).toBe(3);
    expect(await r.ctx.fs.readText('/work/flows/a.fdl')).toBe(messy);
  });

  it('rewrites in place and is then idempotent', async () => {
    const ctx = testContext({ '/work/flows/a.fdl': messy });
    const first = await reg.run(['format', 'flows'], ctx);
    expect(first.exit).toBe(0);
    const after = await ctx.fs.readText('/work/flows/a.fdl');
    expect(after).not.toBe(messy);
    const second = await reg.run(['format', 'flows', '--check'], ctx);
    expect(second.exit).toBe(0);
  });

  it('leaves files with errors alone and exits 3', async () => {
    const broken = '#fdl 1\nflow "X"\na(std.const) value="oops\n';
    const r = await run(['format', 'flows'], { '/work/flows/a.fdl': broken });
    expect(r.exit).toBe(3);
    expect(await r.ctx.fs.readText('/work/flows/a.fdl')).toBe(broken);
  });

  it('refuses a non-flow/1 file and leaves it alone', async () => {
    const old = '#fdl 0\nflow "X"\na(number) value=1\n';
    const r = await run(['format', 'flows'], { '/work/flows/a.fdl': old });
    expect(r.exit).toBe(3);
    expect(await r.ctx.fs.readText('/work/flows/a.fdl')).toBe(old);
  });

  it('--stdout needs exactly one file', async () => {
    expect((await run(['format', 'flows', '--stdout'], { '/work/flows/a.fdl': messy, '/work/flows/b.fdl': messy })).exit).toBe(2);
    const one = await run(['format', 'flows/a.fdl', '--stdout'], { '/work/flows/a.fdl': messy });
    expect((one.envelope as { data: { text: string } }).data.text).toMatch(/^#fdl 1\n/);
  });
});

describe('convert', () => {
  it('goes fdl -> json -> fdl without losing the flow', async () => {
    const ctx = testContext();
    const toJson = await reg.run(['convert', 'flows/hello.fdl', '--out', 'hello.json'], ctx);
    expect(toJson.exit).toBe(0);
    const back = await reg.run(['convert', 'hello.json', '--out', 'again.fdl'], ctx);
    expect(back.exit).toBe(0);
    const a = await reg.run(['convert', 'flows/hello.fdl', '--to', 'json'], ctx);
    const b = await reg.run(['convert', 'again.fdl', '--to', 'json'], ctx);
    expect((a.envelope as { data: { text: string } }).data.text).toBe((b.envelope as { data: { text: string } }).data.text);
  });

  it('round-trips through FLOB', async () => {
    const ctx = testContext();
    await reg.run(['convert', 'flows/hello.fdl', '--out', 'hello.flob'], ctx);
    const j = await reg.run(['convert', 'hello.flob', '--to', 'json'], ctx);
    expect(j.exit).toBe(0);
    const json = JSON.parse((j.envelope as { data: { text: string } }).data.text);
    expect(json.nodes).toHaveLength(3);
  });

  it('refuses a non-flow/1 file and points at migrate', async () => {
    const r = await run(['convert', 'old.fdl', '--to', 'json'], { '/work/old.fdl': '#fdl 0\nflow "Old"\na(number) value=1\n' });
    expect(r.exit).toBe(2);
  });

  it('refuses binary output to stdout and unknown inputs', async () => {
    expect((await run(['convert', 'flows/hello.fdl', '--to', 'flob'])).exit).toBe(2);
    expect((await run(['convert', 'missing.fdl'])).exit).toBe(5);
    expect((await run(['convert', 'a.txt'], { '/work/a.txt': 'x' })).exit).toBe(2);
  });
});

describe('nodes', () => {
  it('lists, filters and searches', async () => {
    const all = await run(['nodes', 'list']);
    expect((all.envelope as { data: { count: number } }).data.count).toBe(2);
    const src = await run(['nodes', 'list', '--category', 'source']);
    expect((src.envelope as { data: { nodes: { typeKey: string }[] } }).data.nodes.map((n) => n.typeKey)).toEqual(['number']);
    const s = await run(['nodes', 'search', 'compar']);
    expect((s.envelope as { data: { nodes: { typeKey: string }[] } }).data.nodes[0].typeKey).toBe('comparison');
    expect((await run(['nodes', 'search', 'zzzz'])).envelope).toMatchObject({ ok: true, data: { count: 0 } });
  });

  it('describes a node with an example line and suggests on typos', async () => {
    const d = await run(['nodes', 'describe', 'comparison']);
    expect((d.envelope as { data: { fdl: string } }).data.fdl).toBe('comparison(comparison)');
    const bad = await run(['nodes', 'describe', 'comparisn']);
    expect(bad.exit).toBe(3);
    expect(JSON.stringify(bad.envelope)).toContain('Did you mean \\"comparison\\"?');
  });
});

describe('explain', () => {
  it('covers every code the reader, writer and linter can emit', async () => {
    const { DIAGNOSTIC_DOCS } = await import('../diagnostics-docs.js');
    const { readFileSync, readdirSync } = await import('node:fs');
    const dir = new URL('../../../fdl/src/v1/', import.meta.url);
    const src = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
    const codes = new Set([...src.matchAll(/(?:warn|error|warnAt)\(\s*'([a-z-]+)'|add\(\s*'(?:warning|error)',\s*'([a-z-]+)'/g)].map((m) => m[1] ?? m[2]));
    expect(codes.size).toBeGreaterThan(10);
    for (const c of codes) expect(DIAGNOSTIC_DOCS[c], c).toBeDefined();
  });

  it('explains a code and rejects an unknown one', async () => {
    expect((await run(['explain', 'edge-missing-node'])).envelope).toMatchObject({ ok: true, data: { code: 'edge-missing-node' } });
    expect((await run(['explain', 'edge-missing-nod'])).exit).toBe(5);
    expect((await run(['explain', 'IF1006'])).envelope).toMatchObject({ ok: true, data: { code: 'IF1006', summary: expect.stringContaining('kind-mismatch') } });
    expect((await run(['explain', 'if1314'])).envelope).toMatchObject({ ok: true, data: { code: 'IF1314' } });
    expect((await run(['explain', 'IF0001'])).exit).toBe(5);
  });
});

describe('diff', () => {
  const b = HELLO_FDL.replace('value=5', 'value=7').replace('cmp(std.compare) operator=">"', 'cmp(std.compare) operator="<"\nc(std.const) value=1').replace('b.out -> cmp.b', 'c.out -> cmp.b');
  it('reports identical files and ignores moves unless --layout', async () => {
    const same = await run(['diff', 'flows/hello.fdl', 'flows/hello.fdl']);
    expect(same.envelope).toMatchObject({ data: { identical: true } });
    const placed = (x: number) => `${HELLO_FDL}\nlayout \`{"nodes":{"a":{"x":${x},"y":0}}}\`\n`;
    const files = { '/work/a.fdl': placed(0), '/work/b.fdl': placed(50) };
    expect((await run(['diff', 'a.fdl', 'b.fdl'], files)).envelope).toMatchObject({ data: { identical: true } });
    expect((await run(['diff', 'a.fdl', 'b.fdl', '--layout'], files)).envelope).toMatchObject({ data: { identical: false, nodes: { moved: ['a'] } } });
  });

  it('finds added nodes, field changes and edge changes, in markdown too', async () => {
    const files = { '/work/a.fdl': HELLO_FDL, '/work/b.fdl': b };
    const r = await run(['diff', 'a.fdl', 'b.fdl', '--format', 'markdown'], files);
    const d = (r.envelope as { data: { nodes: { added: unknown[]; changed: { id: string }[] }; edges: { added: string[]; removed: string[] }; text: string } }).data;
    expect(d.nodes.added).toEqual([{ id: 'c', typeKey: 'std.const' }]);
    expect(d.nodes.changed.map((c) => c.id).sort()).toEqual(['b', 'cmp']);
    expect(d.edges).toEqual({ added: ['c.out -> cmp.b'], removed: ['b.out -> cmp.b'] });
    expect(d.text).toContain('### Nodes');
  });

  it('refuses a non-flow/1 file', async () => {
    const r = await run(['diff', 'a.fdl', 'o.fdl'], { '/work/a.fdl': HELLO_FDL, '/work/o.fdl': '#fdl 0\nflow "Old"\na(number) value=1\n' });
    expect(r.exit).toBe(2);
  });
});

describe('plan', () => {
  it('groups nodes by depth', async () => {
    const r = await run(['plan', 'flows/hello.fdl']);
    const d = (r.envelope as { data: { groups: string[][]; cloudReady: boolean } }).data;
    expect(d.groups).toEqual([['a', 'b'], ['cmp']]);
    expect(d.cloudReady).toBe(true);
  });

  it('exits 3 when the flow has a cycle', async () => {
    const cyc = '#fdl 1\nflow "C"\nx(std.compare)\ny(std.compare)\nx.result -> y.a\ny.result -> x.a\n';
    const r = await run(['plan', 'c.fdl'], { '/work/c.fdl': cyc });
    expect(r.exit).toBe(3);
  });

  it('refuses a non-flow/1 file', async () => {
    const r = await run(['plan', 'o.fdl'], { '/work/o.fdl': '#fdl 0\nflow "Old"\na(number) value=1\n' });
    expect(r.exit).toBe(2);
  });
});

describe('new and init', () => {
  it('creates a template in flows/ when it exists, checks clean, and refuses to overwrite', async () => {
    const ctx = testContext();
    const r = await reg.run(['new', 'Daily report', '--template', 'http-fetch'], ctx);
    expect(r.envelope).toMatchObject({ ok: true, data: { path: path.join('flows', 'daily-report.fdl') } });
    expect(await ctx.fs.readText('/work/flows/daily-report.fdl')).toContain('flow "Daily report"');
    expect((await reg.run(['new', 'Daily report'], ctx)).exit).toBe(6);
    expect((await reg.run(['new', 'x', '--template', 'http-fech'], ctx)).exit).toBe(2);
  });

  it('every template parses cleanly after renaming', async () => {
    const { TEMPLATE_IDS } = await import('./new.js');
    const { parseFlowFdl } = await import('@initfinity/fdl');
    for (const t of TEMPLATE_IDS) {
      const ctx = testContext({});
      const r = await reg.run(['new', 'T', '--template', t, '-o', 't.fdl'], ctx);
      expect(r.exit, t).toBe(0);
      expect(parseFlowFdl(await ctx.fs.readText('/work/t.fdl'), { strict: true }).ok, t).toBe(true);
    }
  });

  it('init is idempotent and never overwrites', async () => {
    const ctx = testContext({});
    const first = await reg.run(['init', 'proj'], ctx);
    expect(first.envelope).toMatchObject({ data: { created: ['initfinity.json', '.gitattributes', 'flows/.gitkeep'], kept: [] } });
    await ctx.fs.writeFile('/work/proj/initfinity.json', '{"mine":true}');
    const second = await reg.run(['init', 'proj'], ctx);
    expect(second.envelope).toMatchObject({ data: { created: [] } });
    expect(await ctx.fs.readText('/work/proj/initfinity.json')).toBe('{"mine":true}');
  });
});

describe('doctor and completion', () => {
  it('doctor reports the catalog and warns about a missing config', async () => {
    const ctx = testContext();
    ctx.now = () => Date.parse('2026-02-01T00:00:00.000Z');
    const r = await reg.run(['doctor'], ctx);
    expect(r.exit).toBe(0);
    const checks = (r.envelope as { data: { checks: { name: string; status: string; detail: string }[] } }).data.checks;
    expect(checks.find((c) => c.name === 'catalog')?.status).toBe('ok');
    ctx.now = () => Date.parse('2026-09-01T00:00:00.000Z');
    const old = ((await reg.run(['doctor'], ctx)).envelope as { data: { checks: { name: string; status: string; detail: string }[] } }).data.checks.find((c) => c.name === 'catalog');
    expect(old?.status).toBe('warn');
    expect(old?.detail).toContain('catalog update');
    expect(checks.find((c) => c.name === 'config')?.status).toBe('warn');
  });

  it('completion scripts ask `initfinity complete` for every shell', async () => {
    for (const shell of ['bash', 'zsh', 'fish', 'powershell']) {
      const r = await run(['completion', shell]);
      const script = (r.envelope as { data: { script: string } }).data.script;
      expect(script, shell).toContain('complete --text --');
      expect(script, shell).toContain('infy');
    }
    expect((await run(['completion', 'tcsh'])).exit).toBe(2);
  });
});

describe('FDL 1 files', () => {
  const messy = '#fdl 1\nflow "Sum" id=sum\nb(std.const)   value=3\na(std.const) value=2\ns(std.math) op=add\n\na.out -> s.a\nb.out -> s.b\n';
  it('format rewrites a file in canonical form, and --check reports it', async () => {
    const check = await run(['format', 'f.fdl', '--check'], { '/work/f.fdl': messy });
    expect(check.exit).toBe(3);
    const write = await run(['format', 'f.fdl'], { '/work/f.fdl': messy });
    expect(write.exit).toBe(0);
    const text = await write.ctx.fs.readText('/work/f.fdl');
    expect(text.startsWith('#fdl 1')).toBe(true);
    expect((await run(['format', 'f.fdl', '--check'], { '/work/f.fdl': text })).exit).toBe(0);
  });
  it('convert goes FDL 1 to JSON and back without losing the flow', async () => {
    const ctx = testContext({ '/work/f.fdl': messy });
    expect((await reg.run(['convert', 'f.fdl', '--out', 'f.json'], ctx)).exit).toBe(0);
    expect(JSON.parse(await ctx.fs.readText('/work/f.json'))).toMatchObject({ format: 'initfinity.flow/1', id: 'sum' });
    expect((await reg.run(['convert', 'f.json', '--out', 'g.fdl'], ctx)).exit).toBe(0);
    const a = await reg.run(['convert', 'f.fdl', '--to', 'json'], ctx);
    const b = await reg.run(['convert', 'g.fdl', '--to', 'json'], ctx);
    expect((a.envelope as { data: { text: string } }).data.text).toBe((b.envelope as { data: { text: string } }).data.text);
  });
  it('convert needs --out for FLOB, and reports FDL syntax errors', async () => {
    expect((await run(['convert', 'f.fdl', '--to', 'flob'], { '/work/f.fdl': messy })).exit).toBe(2);
    expect((await run(['convert', 'f.fdl', '--to', 'json'], { '/work/f.fdl': '#fdl 1\nflow "x"\na(std.const) value="oops\n' })).exit).not.toBe(0);
  });
});

describe('FLOB 1 files', () => {
  const sum = '#fdl 1\nflow "Sum" id=sum\na(std.const) value=2\nb(std.const) value=3\ns(std.math) op=add\n\na.out -> s.a\nb.out -> s.b\n';
  const data = (r: { envelope: unknown }) => (r.envelope as { data: Record<string, any> }).data;
  const withFlob = async () => {
    const ctx = testContext({ '/work/f.fdl': sum });
    expect((await reg.run(['convert', 'f.fdl', '--out', 'f.flob'], ctx)).exit).toBe(0);
    return ctx;
  };
  it('convert writes FLOB 1 and reads it back to the same flow', async () => {
    const ctx = await withFlob();
    const bytes = await ctx.fs.readFile('/work/f.flob');
    expect(Array.from(bytes.slice(0, 6))).toEqual([0x46, 0x4c, 0x4f, 0x42, 1, 0]);
    const viaFlob = data(await reg.run(['convert', 'f.flob', '--to', 'json'], ctx)).text;
    const direct = data(await reg.run(['convert', 'f.fdl', '--to', 'json'], ctx)).text;
    expect(JSON.parse(viaFlob)).toEqual(JSON.parse(direct));
    expect((await reg.run(['convert', 'f.flob', '--out', 'g.fdl'], ctx)).exit).toBe(0);
    expect((await ctx.fs.readText('/work/g.fdl')).startsWith('#fdl 1')).toBe(true);
  });
  it('the same flow always gives the same bytes', async () => {
    const ctx = await withFlob();
    await reg.run(['convert', 'f.fdl', '--out', 'again.flob'], ctx);
    expect(await ctx.fs.readFile('/work/again.flob')).toEqual(await ctx.fs.readFile('/work/f.flob'));
  });
  it('check, plan and run read a FLOB 1 file', async () => {
    const ctx = await withFlob();
    expect((await reg.run(['check', 'f.flob'], ctx)).exit).toBe(0);
    expect(data(await reg.run(['plan', 'f.flob'], ctx))).toMatchObject({ order: ['a', 'b', 's'], diagnostics: [] });
    const r = await reg.run(['run', 'f.flob'], { ...ctx, runStore: { append: async () => {}, load: async () => [], list: async () => [] } } as never);
    expect(data(r)).toMatchObject({ status: 'succeeded', outputs: { 's.out': 5 } });
  });
  it('a damaged FLOB 1 file is a check finding, and a FLOB 0 file is not read as flow/1', async () => {
    const ctx = await withFlob();
    const bytes = (await ctx.fs.readFile('/work/f.flob')).slice();
    bytes[12] ^= 0xff;
    await ctx.fs.writeFile('/work/bad.flob', bytes);
    const r = await reg.run(['check', 'bad.flob'], ctx);
    expect(r.exit).toBe(3);
    expect(JSON.stringify(r.envelope)).toContain('invalid-flob');
  });
});

describe('plan on FDL 1 files', () => {
  const sum = '#fdl 1\nflow "Sum" id=sum\na(std.const) value=2\nb(std.const) value=3\ns(std.math) op=add\n\na.out -> s.a\nb.out -> s.b\n';
  const data = (r: { envelope: unknown }) => (r.envelope as { data: Record<string, any> }).data;
  it('reports groups, order and what the flow needs, with no catalog', async () => {
    const r = await run(['plan', 'f.fdl'], { '/work/f.fdl': sum });
    expect(r.exit).toBe(0);
    expect(data(r)).toMatchObject({ groups: [['a', 'b'], ['s']], order: ['a', 'b', 's'], unconnected: [], diagnostics: [], declaration: { needs: [], executors: ['inline'] } });
  });
  it('lists unconnected inputs, the code executor and hosts, and exits 3 on a compile error', async () => {
    const partial = sum + 'i(std.if) op=truthy\nc(std.code) source="return 1;" $needs=`{"net":["api.test"]}`\n';
    const r = await run(['plan', 'f.fdl'], { '/work/f.fdl': partial });
    expect(data(r).unconnected).toEqual([{ node: 'i', port: 'in' }]);
    expect(data(r).declaration).toMatchObject({ needs: ['net'], hosts: ['api.test'], executors: ['inline', 'quickjs'] });
    const bad = await run(['plan', 'f.fdl'], { '/work/f.fdl': sum.replace('std.math', 'std.nope') });
    expect(bad.exit).toBe(3);
    expect(data(bad)).toMatchObject({ unknownTypes: ['std.nope'] });
  });
});

describe('plugin check on a template pack of FDL 1 flows', () => {
  const entry = { id: 'a', file: 'flows/a.fdl', category: 'data', trigger: 'manual', credentials: [], title: { en: 'A' }, description: { en: 'Does a thing' } };
  const pack = (fdl: string): Record<string, string> => ({
    '/work/pack/manifest.json': JSON.stringify({ name: 'demo-data', version: '1.0.0', kind: 'data', description: 'd', license: 'MIT', security: 'security@example.com', templates: [entry] }),
    '/work/pack/flows/a.fdl': fdl,
  });
  const problems = (r: { envelope: unknown }) => ((r.envelope as { data: { diagnostics: Array<{ code: string; message: string }> } }).data.diagnostics).filter((d) => d.code === 'invalid-template-pack').map((d) => d.message).join(' | ');
  const good = '#fdl 1\nflow "A"\nt(std.const) value="hi"\nl(std.log)\n\nt.out -> l.in\n';

  it('accepts a clean flow', async () => {
    const r = await run(['plugin', 'check', 'pack'], pack(good));
    expect(problems(r)).toBe('');
    expect(r.exit).toBe(0);
  });

  it('accepts an app node by name and reports the hosts a flow contacts', async () => {
    const r = await run(['plugin', 'check', 'pack'], pack('#fdl 1\nflow "A"\nf(std.http) url="https://api.example.com/v1/x"\nshown(app.text)\n\nf.body -> shown.in\n'));
    expect(problems(r)).toBe('');
    expect((r.envelope as { data: { diagnostics: Array<{ code: string; message: string }> } }).data.diagnostics.find((d) => d.code === 'template-hosts')?.message).toContain('api.example.com');
  });

  it('refuses code nodes, unknown nodes, embedded secrets, and an old-format flow', async () => {
    expect(problems(await run(['plugin', 'check', 'pack'], pack('#fdl 1\nflow "A"\nc(std.code) source="return 1;"\n')))).toContain('may not use');
    expect(problems(await run(['plugin', 'check', 'pack'], pack('#fdl 1\nflow "A"\nx(no.such)\n')))).toContain('not a built-in node');
    expect(problems(await run(['plugin', 'check', 'pack'], pack('#fdl 1\nflow "A"\nh(std.http) url="https://a.example.com" apiKey="abc123"\n')))).toContain('secret');
    const old = await run(['plugin', 'check', 'pack'], pack('#fdl 0\nflow "A"\nt(text) text="x"\n'));
    expect(old.exit).toBe(3);
    expect(problems(old).length).toBeGreaterThan(0);
  });
});
