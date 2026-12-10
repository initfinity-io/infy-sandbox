// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TEMPLATE_NODES, MAX_TEMPLATE_NODES, dataPackageProblems, summarizeFlow1, templateEntryProblems, type FlowInspector, type FlowSummary } from './data-package.js';
import { MAX_FLOW_BYTES, MAX_FLOW_FILES, PackageError, crc32, packFiles, readPackage, unpackFiles } from './package.js';

const te = new TextEncoder();
const entry = (over: Record<string, unknown> = {}) => ({
  id: 'csv-clean', file: 'flows/csv-clean.fdl', category: 'data', trigger: 'manual', credentials: [],
  title: { en: 'CSV cleanup' }, description: { en: 'Fix types, fill gaps and remove duplicates.' }, ...over,
});
const manifest = (over: Record<string, unknown> = {}) => ({ name: 'recipes-data', version: '1.0.0', kind: 'data', templates: [entry()], ...over });
const flow = () => te.encode('#fdl 0\nflow "x"\n');
const files = (over: Record<string, Uint8Array> = {}, m: Record<string, unknown> = manifest()) => ({ 'manifest.json': te.encode(JSON.stringify(m)), 'flows/csv-clean.fdl': flow(), ...over });
const summary = (over: Partial<FlowSummary> = {}): FlowSummary => ({ nodeTypes: ['std.const', 'std.df.cast'], nodeCount: 4, hosts: [], secrets: [], problems: [], ...over });
const inspect = (s: FlowSummary = summary()): FlowInspector => () => s;
const check = (m: Record<string, unknown> = manifest(), f: Record<string, Uint8Array> = files(), i: FlowInspector = inspect(), o = {}) => dataPackageProblems(m, f, i, o);

describe('package rules for data packages', () => {
  it('packs and reads a data package without index.js', async () => {
    const bytes = packFiles(files());
    const back = unpackFiles(bytes);
    expect(Object.keys(back).sort()).toEqual(['flows/csv-clean.fdl', 'manifest.json']);
    const info = await readPackage(bytes);
    expect(info.manifest.name).toBe('recipes-data');
    expect(info.manifest.kind).toBe('data');
  });

  it('refuses code in a data package, and flows in a code package', () => {
    expect(() => packFiles(files({ 'index.js': te.encode('x') }))).toThrow(/no index\.js/);
    expect(() => packFiles({ 'manifest.json': te.encode(JSON.stringify({ name: 'code-plugin', version: '1.0.0' })), 'index.js': te.encode('x'), 'flows/a.fdl': flow() })).toThrow(/Only a data package/);
    expect(() => packFiles({ 'manifest.json': te.encode(JSON.stringify({ name: 'code-plugin', version: '1.0.0' })) })).toThrow(/needs index\.js/);
  });

  it('applies the same rules when reading, so a hand-made zip cannot sneak code into a data package', () => {
    // Build a legal code package, then flip "code" to "data" in its manifest (same length) and fix the CRC,
    // which is what an attacker without packFiles would do. The reader must still refuse it.
    const manifestText = '{"name":"code-plugin","version":"1.0.0","kind":"code"}';
    const code = packFiles({ 'manifest.json': te.encode(manifestText), 'index.js': te.encode('x') });
    expect(unpackFiles(code)['index.js']).toBeDefined();
    const forged = code.slice();
    const find = (needle: Uint8Array, from = 0) => {
      outer: for (let i = from; i <= forged.length - needle.length; i++) {
        for (let j = 0; j < needle.length; j++) if (forged[i + j] !== needle[j]) continue outer;
        return i;
      }
      return -1;
    };
    const at = find(te.encode('"kind":"code"'));
    forged.set(te.encode('"kind":"data"'), at);
    const bodyAt = find(te.encode('{"name"'));
    const body = forged.slice(bodyAt, bodyAt + te.encode(manifestText).length);
    const crc = crc32(body);
    const name = te.encode('manifest.json');
    const local = find(name) - 30;
    const central = find(name, local + 30 + name.length) - 46;
    const view = new DataView(forged.buffer);
    view.setUint32(local + 14, crc, true);
    view.setUint32(central + 16, crc, true);
    expect(() => unpackFiles(forged)).toThrow(/no index\.js/);
  });

  it('only allows flows/<name>.fdl paths', () => {
    for (const bad of ['flows/../x.fdl', 'flows/a/b.fdl', 'flows/A.fdl', 'flows/.fdl', 'flows/a.flow', 'other/a.fdl', 'flows/' + 'x'.repeat(41) + '.fdl']) {
      expect(() => packFiles(files({ [bad]: flow() }))).toThrow(PackageError);
    }
  });

  it('caps the number and size of flows', () => {
    const many: Record<string, Uint8Array> = {};
    for (let i = 0; i <= MAX_FLOW_FILES; i++) many[`flows/f${i}.fdl`] = flow();
    expect(() => packFiles(files(many))).toThrow(/at most 20/);
    expect(() => packFiles(files({ 'flows/big.fdl': new Uint8Array(MAX_FLOW_BYTES + 1) }))).toThrow(/larger than/);
  });

  it('still needs a manifest', () => {
    expect(() => packFiles({ 'flows/a.fdl': flow() })).toThrow(/manifest\.json/);
  });
});

describe('templateEntryProblems', () => {
  it('accepts a good manifest and a cron entry with a schedule', () => {
    expect(templateEntryProblems(manifest())).toEqual([]);
    expect(templateEntryProblems(manifest({ templates: [entry({ trigger: 'cron', schedule: 'daily_9am', credentials: ['webhookUrl'], local: false })] }))).toEqual([]);
  });

  it('requires kind data, and no capabilities, network, hooks or settings', () => {
    expect(templateEntryProblems(manifest({ kind: undefined }))).toContain('manifest kind must be "data"');
    for (const key of ['capabilities', 'network', 'hooks', 'settings']) {
      expect(templateEntryProblems(manifest({ [key]: ['x'] }))).toContain(`a data package may not declare ${key}`);
      expect(templateEntryProblems(manifest({ [key]: [] }))).toEqual([]);
    }
  });

  it('needs a non-empty, bounded template list', () => {
    expect(templateEntryProblems(manifest({ templates: undefined }))).toEqual(['manifest templates must list at least one template']);
    expect(templateEntryProblems(manifest({ templates: [] }))).toEqual(['manifest templates must list at least one template']);
    const many = Array.from({ length: 21 }, (_, i) => entry({ id: `t${i}`, file: `flows/t${i}.fdl` }));
    expect(templateEntryProblems(manifest({ templates: many }))[0]).toMatch(/at most 20/);
  });

  it('rejects bad ids, files, enums, duplicates and unknown fields', () => {
    const p = templateEntryProblems(manifest({
      templates: [
        entry({ id: 'Bad Id' }), entry({ file: 'flows/../x.fdl' }), entry({ category: 'games' }), entry({ trigger: 'push' }),
        entry({ credentials: ['password'] }), entry({ schedule: 'hourly', trigger: 'cron' }), entry({ note: 'install me first' }), entry({ local: 'yes' }),
      ],
    }));
    for (const re of [/\.id must be lowercase/, /\.file must look like/, /\.category must be/, /\.trigger must be/, /\.credentials must be/, /\.schedule must be/, /unknown field "note"/, /\.local must be/]) {
      expect(p.some((m) => re.test(m)), String(re)).toBe(true);
    }
    const dup = templateEntryProblems(manifest({ templates: [entry(), entry({ file: 'flows/other.fdl' }), entry({ id: 'other' })] }));
    expect(dup).toContain('templates[1].id "csv-clean" is used twice');
    expect(dup).toContain('templates[2].file "flows/csv-clean.fdl" is used twice');
  });

  it('ties schedule to cron', () => {
    expect(templateEntryProblems(manifest({ templates: [entry({ trigger: 'cron' })] }))).toContain('templates[0] is a cron template and needs a schedule');
    expect(templateEntryProblems(manifest({ templates: [entry({ schedule: 'daily_9am' })] }))).toContain('templates[0].schedule applies only to cron templates');
  });

  it('checks titles and descriptions: English required, others optional, length and characters', () => {
    expect(templateEntryProblems(manifest({ templates: [entry({ title: { de: 'x' } })] }))).toContain('templates[0].title needs a en text');
    expect(templateEntryProblems(manifest({ templates: [entry({ title: { en: 'a', fr: 'b' } })] }))).toContain('templates[0].title has an unknown language "fr"');
    expect(templateEntryProblems(manifest({ templates: [entry({ title: { en: 'x'.repeat(61) } })] }))).toContain('templates[0].title.en is longer than 60 characters');
    expect(templateEntryProblems(manifest({ templates: [entry({ description: { en: 'x'.repeat(301) } })] }))).toContain('templates[0].description.en is longer than 300 characters');
    expect(templateEntryProblems(manifest({ templates: [entry({ title: { en: '<b>hi</b>' } })] }))[0]).toMatch(/control characters or angle brackets/);
    expect(templateEntryProblems(manifest({ templates: [entry({ title: { en: 'a\u0000b' } })] }))[0]).toMatch(/control characters/);
    expect(templateEntryProblems(manifest({ templates: [entry({ title: { en: ' ' } })] }))[0]).toMatch(/must be text/);
    expect(templateEntryProblems(manifest({ templates: [entry({ title: 'plain' })] }))[0]).toMatch(/object with an en text/);
    expect(templateEntryProblems(manifest({ templates: [entry({ title: { en: 'ok', de: 'gut', es: 'bien' } })] }))).toEqual([]);
  });

  it('first-party packs must ship every locale', () => {
    const p = templateEntryProblems(manifest(), { requireAllLocales: true });
    expect(p).toEqual(expect.arrayContaining(['templates[0].title needs a de text', 'templates[0].title needs a es text', 'templates[0].description needs a de text', 'templates[0].description needs a es text']));
    const full = entry({ title: { en: 'a', de: 'b', es: 'c' }, description: { en: 'a', de: 'b', es: 'c' } });
    expect(templateEntryProblems(manifest({ templates: [full] }), { requireAllLocales: true })).toEqual([]);
  });
});

describe('dataPackageProblems', () => {
  it('passes a clean package and reports its hosts sorted and lowercased', () => {
    const r = check(manifest(), files(), inspect(summary({ hosts: ['Api.Example.com', 'a.test', 'api.example.com'] })));
    expect(r).toEqual({ problems: [], hosts: ['a.test', 'api.example.com'] });
  });

  it('checks that listed files exist and flow files are listed', () => {
    expect(check(manifest(), { 'manifest.json': files()['manifest.json'] }).problems).toContain('flows/csv-clean.fdl is listed in templates but missing from the package');
    expect(check(manifest(), files({ 'flows/extra.fdl': flow() })).problems).toContain('flows/extra.fdl is in the package but not listed in templates');
  });

  it('refuses every node type that runs code, once per flow', () => {
    for (const t of FORBIDDEN_TEMPLATE_NODES) {
      const r = check(manifest(), files(), inspect(summary({ nodeTypes: ['std.const', t, t] })));
      expect(r.problems).toEqual([`flows/csv-clean.fdl uses ${t}, which a template may not use because it runs code`]);
    }
  });

  it('limits node count and refuses empty flows', () => {
    expect(check(manifest(), files(), inspect(summary({ nodeCount: MAX_TEMPLATE_NODES + 1 }))).problems[0]).toMatch(/has 201 nodes; the limit is 200/);
    expect(check(manifest(), files(), inspect(summary({ nodeCount: MAX_TEMPLATE_NODES }))).problems).toEqual([]);
    expect(check(manifest(), files(), inspect(summary({ nodeCount: 0 }))).problems).toContain('flows/csv-clean.fdl has no nodes');
  });

  it('reports secrets, and passes on the parser and validator problems', () => {
    const r = check(manifest(), files(), inspect(summary({ secrets: ['hook.url'], problems: ['line 3: unknown node type "nope"'] })));
    expect(r.problems).toContain('flows/csv-clean.fdl appears to contain a secret at hook.url; templates hold no credentials');
    expect(r.problems).toContain('flows/csv-clean.fdl: line 3: unknown node type "nope"');
  });

  it('keeps checking other flows after one fails, and survives an inspector that throws', () => {
    const m = manifest({ templates: [entry(), entry({ id: 'second', file: 'flows/second.fdl' })] });
    const f = files({ 'flows/second.fdl': te.encode('bad') });
    const i: FlowInspector = (t) => { if (t === 'bad') throw new Error('boom'); return summary({ nodeTypes: ['std.code'] }); };
    const r = check(m, f, i);
    expect(r.problems).toEqual(['flows/csv-clean.fdl uses std.code, which a template may not use because it runs code', 'flows/second.fdl could not be read: boom']);
  });

  it('refuses text that is not UTF-8', () => {
    const r = check(manifest(), files({ 'flows/csv-clean.fdl': new Uint8Array([0xff, 0xfe, 0xfd]) }));
    expect(r.problems).toContain('flows/csv-clean.fdl is not valid UTF-8 text');
  });

  it('includes the manifest problems and still checks the flows', () => {
    const r = check(manifest({ capabilities: ['ui'] }), files(), inspect(summary({ nodeTypes: ['app.wasm'] })));
    expect(r.problems).toEqual(['a data package may not declare capabilities', 'flows/csv-clean.fdl uses app.wasm, which a template may not use because it runs code']);
  });

  it('does not crash on a malformed template list', () => {
    expect(() => check(manifest({ templates: [null, 5, 'x', { file: 3 }] }), files()).problems).not.toThrow();
  });
});

describe('summarizeFlow1', () => {
  const builtIn = (t: string) => t.startsWith('std.') || t.startsWith('app.');
  const flow = (nodes: Array<{ id: string; type: string; config?: unknown }>) => ({ nodes });

  it('lists node types, hosts and embedded secrets, and passes the parser\'s problems through', () => {
    const s = summarizeFlow1(flow([
      { id: 'a', type: 'std.http', config: { url: 'https://API.example.com/v1/x', headers: { authorization: 'Bearer abcdef0123456789abcdef' } } },
      { id: 'b', type: 'std.log', config: { prefix: 'x' } },
    ]), builtIn, ['line 3: bad']);
    expect(s.nodeTypes).toEqual(['std.http', 'std.log']);
    expect(s.nodeCount).toBe(2);
    expect(s.hosts).toEqual(['api.example.com']);
    expect(s.secrets.length).toBeGreaterThan(0);
    expect(s.problems).toEqual(['line 3: bad']);
  });

  it('flags a type that is not built in, by node id', () => {
    const s = summarizeFlow1(flow([{ id: 'x', type: 'custom.thing' }]), builtIn);
    expect(s.problems).toEqual(['node "x" uses "custom.thing", which is not a built-in node']);
  });

  it('reads a node with no config', () => {
    expect(summarizeFlow1(flow([{ id: 'a', type: 'std.const' }]), builtIn)).toMatchObject({ nodeCount: 1, hosts: [], secrets: [], problems: [] });
  });
});
