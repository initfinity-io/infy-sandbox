// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(what, fn, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(200);
  }
}

// Logged, so a failure that carries no message (VS Code's `Canceled`) still shows which step it was.
function execute(command, ...args) {
  console.log(`initfinity e2e: ${command}`);
  return vscode.commands.executeCommand(command, ...args);
}

async function run() {
  const dir = process.env.INITFINITY_E2E_DIR;
  const uri = vscode.Uri.file(path.join(dir, 'hello.fdl'));
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc);
  assert.strictEqual(doc.languageId, 'fdl');
  console.log('initfinity e2e: started');

  // Diagnostics from `initfinity lsp`
  const diag = await until('the unknown node type diagnostic', () => vscode.languages.getDiagnostics(uri).find((d) => d.code === 'IF1001'));
  assert.strictEqual(diag.range.start.line, 2);

  // Quick-fix
  const actions = await execute('vscode.executeCodeActionProvider', uri, diag.range, 'quickfix');
  const fix = actions.find((a) => a.title === 'Change the type to std.const');
  assert.ok(fix, `quick-fix offered, got: ${actions.map((a) => a.title).join(' | ')}`);
  assert.ok(await vscode.workspace.applyEdit(fix.edit));
  assert.match(doc.lineAt(2).text, /^a\(std\.const\)/);
  await until('the diagnostic to clear', () => vscode.languages.getDiagnostics(uri).length === 0);

  // Completion on a blank line (snippets)
  const blank = new vscode.Position(5, 0);
  const completions = await execute('vscode.executeCompletionItemProvider', uri, blank);
  const labels = completions.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
  assert.ok(labels.includes('edge') && labels.includes('std.const'), `snippets offered, got ${labels.length} items`);

  // Hover
  const hovers = await execute('vscode.executeHoverProvider', uri, new vscode.Position(2, 4));
  assert.match(hovers.map((h) => h.contents.map((c) => c.value).join('')).join(''), /std\.const/);

  // Code lens
  const lenses = await execute('vscode.executeCodeLensProvider', uri);
  const lensTitles = lenses.map((l) => l.command && l.command.title);
  assert.ok(lensTitles.includes('Open in Initfinity'), `open lens, got ${lensTitles.join(' | ')}`);
  assert.ok(lensTitles.includes('1 reference'), 'reference count lens');

  // Graph view
  await execute('initfinity.showGraph', uri.toString());
  const tabLabels = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label));
  await until('the graph tab', () => tabLabels().includes('Graph: hello.fdl'));

  // Read-only .flob viewer
  const flob = vscode.Uri.file(path.join(dir, 'ok.flob'));
  await execute('vscode.open', flob);
  await until('the flob viewer', () =>
    vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.input instanceof vscode.TabInputCustom && t.input.viewType === 'initfinity.flob')),
  );
  await vscode.window.showTextDocument(doc);

  // Rename and references
  const refs = await execute('vscode.executeReferenceProvider', uri, new vscode.Position(6, 1));
  assert.strictEqual(refs.length, 2, 'header and one edge');
  const edit = await execute('vscode.executeDocumentRenameProvider', uri, new vscode.Position(6, 1), 'first');
  assert.ok(await vscode.workspace.applyEdit(edit));
  assert.match(doc.getText(), /first\(std\.const\)/);
  assert.match(doc.getText(), /first\.out -> cmp\.a/);
}

module.exports = { run: async () => {
  await run();
  console.log('initfinity e2e: all checks passed');
} };
