// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));

test('package.json points at files that exist', () => {
  const pkg = read('package.json');
  for (const f of [pkg.main, pkg.contributes.languages[0].configuration, pkg.contributes.grammars[0].path]) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f);
  }
});

test('every regex in the grammar compiles and rules referenced by include exist', () => {
  const g = read('syntaxes/fdl.tmLanguage.json');
  const walk = (o) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if (['match', 'begin', 'end'].includes(k)) new RegExp(v.replace(/\(\?<!/g, '(?<!'));
      if (k === 'include') assert.ok(g.repository[v.slice(1)], `missing rule ${v}`);
      walk(v);
    }
  };
  walk(g);
});

test('the node, edge and header patterns match real FDL lines', () => {
  const g = read('syntaxes/fdl.tmLanguage.json').repository;
  assert.ok(new RegExp(g.version.match).test('#fdl 0'));
  assert.ok(new RegExp(g.header.match).test('flow "Hello \\"x\\""'));
  const node = new RegExp(g.node.begin).exec('- a(number) value=10');
  assert.deepStrictEqual([node[2], node[4]], ['a', 'number']);
  assert.ok(new RegExp(g.edge.match).test('a.out -> cmp.a'));
  assert.ok(!new RegExp(g.edge.match).test('a(number) value=1'));
});

test('the grammar reads FDL 1: dotted node types, $input edges and edge kinds', () => {
  const g = read('syntaxes/fdl.tmLanguage.json').repository;
  assert.ok(new RegExp(g.version.match).test('#fdl 1'));
  const node = new RegExp(g.node.begin).exec('total(std.math) op=add');
  assert.strictEqual(node[4], 'std.math');
  assert.ok(new RegExp(g.edge.match).test('$input.a -> total.a'));
  assert.ok(new RegExp(g.edge.match).test('a.out -error-> handler.in'));
});

test('server resolution prefers the setting', () => {
  const Module = require('node:module');
  const load = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'vscode') return { workspace: { getConfiguration: () => ({ get: () => '/opt/initfinity' }) } };
    if (request === 'vscode-languageclient/node') return {};
    return load.call(this, request, ...rest);
  };
  try {
    assert.strictEqual(require('../extension.js').resolveServer('/nowhere'), '/opt/initfinity');
  } finally {
    Module._load = load;
  }
});
