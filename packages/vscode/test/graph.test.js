// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { graphHtml, graphSvg, flobHtml } = require('../graph');

const graph = {
  name: 'X',
  nodes: [
    { id: 'a', type: 'number', category: 'source', layer: 0, row: 0, line: 2 },
    { id: 'cmp', type: 'comparison', category: 'processor', layer: 1, row: 0, line: 4, cyclic: false },
  ],
  edges: [{ from: 'a', to: 'cmp', fromPort: 'out', toPort: 'a' }],
};

test('draws one box per node, carries the source line, and one arrow per edge', () => {
  const svg = graphSvg(graph);
  assert.strictEqual((svg.match(/class="node /g) || []).length, 2);
  assert.match(svg, /data-line="2"/);
  assert.match(svg, /data-line="4"/);
  assert.strictEqual((svg.match(/class="edge"/g) || []).length, 1);
});

test('escapes ids, types and ports taken from the flow file', () => {
  const evil = '"><script>alert(1)</script>';
  const svg = graphSvg({ name: evil, nodes: [{ id: evil, type: evil, category: evil, layer: 0, row: 0, line: 0 }, { id: 'b', type: 't', category: 'sink', layer: 1, row: 0, line: 1 }], edges: [{ from: evil, to: 'b', fromPort: evil, toPort: 'in' }] });
  assert.ok(!svg.includes('<script'), 'no raw script tag');
  assert.ok(!/class="node cat-[^"]*[<>]/.test(svg), 'category cannot break out of the class attribute');
  const html = graphHtml({ ...graph, name: evil }, 'abc');
  assert.strictEqual((html.match(/<script/g) || []).length, 1, 'only the page script');
});

test('the page allows scripts and styles by nonce only', () => {
  const html = graphHtml(graph, 'N0nce');
  assert.match(html, /default-src 'none'; style-src 'nonce-N0nce'; script-src 'nonce-N0nce'/);
  assert.ok(!/ on[a-z]+=/i.test(html), 'no inline event handlers');
});

test('explains an empty, unreadable or cyclic flow', () => {
  assert.match(graphHtml({ name: 'E', nodes: [], edges: [] }, 'n'), /no nodes yet/);
  assert.match(graphHtml(null, 'n'), /could not be read/);
  assert.match(graphHtml({ name: 'C', nodes: [{ id: 'a', type: 't', category: 'x', layer: 0, row: 0, line: 0, cyclic: true }], edges: [] }, 'n'), /cycle/);
});

test('the flob page escapes the text and runs no script', () => {
  const html = flobHtml('a(<b>)', undefined, 'n');
  assert.match(html, /a\(&lt;b&gt;\)/);
  assert.ok(!html.includes('<script'));
  assert.match(html, /script-src|default-src 'none'/);
  assert.match(flobHtml('', 'broken <file>', 'n'), /broken &lt;file&gt;/);
});
