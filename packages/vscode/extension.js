// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
'use strict';
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { flobHtml, graphHtml } = require('./graph');
const { LanguageClient } = require('vscode-languageclient/node');

let client;

/** Setting, then the workspace's node_modules/.bin, then PATH. */
function resolveServer(root) {
  const configured = vscode.workspace.getConfiguration('initfinity').get('path');
  if (configured) return configured;
  if (root) {
    const bin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'initfinity.cmd' : 'initfinity');
    if (fs.existsSync(bin)) return bin;
  }
  return 'initfinity';
}

async function start(context) {
  const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  const root = folder && folder.uri.fsPath;
  const command = resolveServer(root);
  client = new LanguageClient(
    'initfinity',
    'Initfinity',
    { command, args: ['lsp'], options: { cwd: root, shell: process.platform === 'win32' } },
    {
      documentSelector: [{ scheme: 'file', language: 'fdl' }, { scheme: 'untitled', language: 'fdl' }],
      middleware: {
        provideCodeLenses: (document, token, next) =>
          vscode.workspace.getConfiguration('initfinity').get('codeLens', true) ? next(document, token) : [],
      },
    },
  );
  context.subscriptions.push({ dispose: () => client && client.stop() });
  try {
    await client.start();
  } catch (err) {
    client = undefined;
    vscode.window.showErrorMessage(
      `Initfinity could not start "${command} lsp": ${err instanceof Error ? err.message : err}. Install the CLI (npm install -g initfinity) or set "initfinity.path".`,
    );
  }
}

async function restart(context) {
  if (client) await client.stop().catch(() => undefined);
  client = undefined;
  await start(context);
}

/** Launch the flow in the web app through the CLI (`initfinity open`). */
async function openInApp(uri) {
  const target = vscode.Uri.parse(uri);
  if (target.scheme !== 'file') {
    vscode.window.showInformationMessage('Save the flow to a file first, then open it in Initfinity.');
    return;
  }
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === target.toString());
  if (doc && doc.isDirty) await doc.save();
  const folder = vscode.workspace.getWorkspaceFolder(target);
  const command = resolveServer(folder && folder.uri.fsPath);
  execFile(command, ['open', target.fsPath], { cwd: folder && folder.uri.fsPath, shell: process.platform === 'win32' }, (err, _out, stderr) => {
    if (err) vscode.window.showErrorMessage(`Initfinity could not open the flow: ${(stderr || err.message).trim()}`);
  });
}

async function showReferences(uri, line, character) {
  const target = vscode.Uri.parse(uri);
  await vscode.commands.executeCommand('editor.action.findReferences', target, new vscode.Position(line, character));
}

const nonce = () => require('node:crypto').randomBytes(16).toString('base64');

/** One graph view per flow file; it redraws when the file changes. */
const graphViews = new Map();

async function showGraph(context, uriString) {
  const active = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
  const chosen = uriString || (active && active.languageId === 'fdl' ? active.uri.toString() : undefined);
  if (!chosen) {
    vscode.window.showInformationMessage('Open an FDL flow first, then run "Initfinity: Show Graph".');
    return;
  }
  const target = vscode.Uri.parse(chosen);
  const key = target.toString();
  const existing = graphViews.get(key);
  if (existing) {
    existing.panel.reveal(vscode.ViewColumn.Beside, true);
    return existing.draw();
  }
  const panel = vscode.window.createWebviewPanel('initfinity.graph', `Graph: ${path.basename(target.path)}`, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true });
  let timer;
  const draw = async () => {
    let graph = null;
    try {
      graph = client ? await client.sendRequest('initfinity/graph', { textDocument: { uri: key } }) : null;
    } catch {
      graph = null;
    }
    panel.webview.html = graphHtml(graph, nonce());
  };
  const subs = [
    panel.webview.onDidReceiveMessage(async (msg) => {
      const line = Number(msg && msg.line);
      if (!Number.isInteger(line) || line < 0) return;
      const doc = await vscode.workspace.openTextDocument(target);
      const editor = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preserveFocus: false });
      const pos = new vscode.Position(Math.min(line, doc.lineCount - 1), 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() !== key) return;
      clearTimeout(timer);
      timer = setTimeout(() => void draw(), 250);
    }),
  ];
  panel.onDidDispose(() => {
    clearTimeout(timer);
    subs.forEach((s) => s.dispose());
    graphViews.delete(key);
  });
  graphViews.set(key, { panel, draw });
  context.subscriptions.push(panel);
  await draw();
}

/** Opens `.flob` files read-only, as FDL text produced by `initfinity convert`. */
class FlobEditorProvider {
  openCustomDocument(uri) {
    return { uri, dispose() {} };
  }

  resolveCustomEditor(document, panel) {
    panel.webview.options = { enableScripts: false };
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    const command = resolveServer(folder && folder.uri.fsPath);
    return new Promise((resolve) => {
      execFile(
        command,
        ['convert', document.uri.fsPath, '--to', 'fdl', '--json'],
        { cwd: folder && folder.uri.fsPath, shell: process.platform === 'win32', maxBuffer: 16 * 1024 * 1024 },
        (err, stdout, stderr) => {
          let text = '';
          let error;
          try {
            const out = JSON.parse(stdout);
            if (out.ok) text = out.data.text || '';
            else error = out.error && out.error.message;
          } catch {
            error = (stderr || (err && err.message) || 'Could not run initfinity').trim();
          }
          panel.webview.html = flobHtml(text, error, nonce());
          resolve();
        },
      );
    });
  }
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('initfinity.open', openInApp),
    vscode.commands.registerCommand('initfinity.showReferences', showReferences),
    vscode.commands.registerCommand('initfinity.showGraph', (uri) => showGraph(context, uri)),
    vscode.window.registerCustomEditorProvider('initfinity.flob', new FlobEditorProvider(), { supportsMultipleEditorsPerDocument: true }),
  );
  context.subscriptions.push(vscode.commands.registerCommand('initfinity.restartServer', () => restart(context)));

  // The server reads `initfinity.json` (extra catalogs, rule levels) when it starts, so restart it after a change.
  let timer;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void restart(context), 300);
  };
  const watcher = vscode.workspace.createFileSystemWatcher('**/initfinity.json');
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(later),
    watcher.onDidCreate(later),
    watcher.onDidDelete(later),
    vscode.workspace.onDidChangeConfiguration((e) => (e.affectsConfiguration('initfinity.path') || e.affectsConfiguration('initfinity.codeLens')) && later()),
    { dispose: () => clearTimeout(timer) },
  );
  return start(context);
}

async function deactivate() {
  if (client) await client.stop();
}

module.exports = { activate, deactivate, resolveServer };
