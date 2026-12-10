// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
'use strict';

const BOX_W = 168;
const BOX_H = 46;
const GAP_X = 72;
const GAP_Y = 28;
const PAD = 28;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}...` : s);

/**
 * Draws the graph from `initfinity/graph` as SVG. Node ids, types and port names come from the flow file,
 * so everything is escaped; the markup carries `data-line` for click-to-reveal and no inline handlers.
 */
function graphSvg(graph) {
  const nodes = graph.nodes || [];
  const at = new Map(nodes.map((n) => [n.id, { x: PAD + n.layer * (BOX_W + GAP_X), y: PAD + n.row * (BOX_H + GAP_Y) }]));
  const width = PAD * 2 + (Math.max(0, ...nodes.map((n) => n.layer)) + 1) * BOX_W + Math.max(0, ...nodes.map((n) => n.layer)) * GAP_X;
  const height = PAD * 2 + (Math.max(0, ...nodes.map((n) => n.row)) + 1) * BOX_H + Math.max(0, ...nodes.map((n) => n.row)) * GAP_Y;

  const edges = (graph.edges || [])
    .map((e) => {
      const a = at.get(e.from);
      const b = at.get(e.to);
      if (!a || !b) return '';
      const x1 = a.x + BOX_W;
      const y1 = a.y + BOX_H / 2;
      const x2 = b.x;
      const y2 = b.y + BOX_H / 2;
      const mid = Math.max(24, Math.abs(x2 - x1) / 2);
      return `<path class="edge" d="M${x1},${y1} C${x1 + mid},${y1} ${x2 - mid},${y2} ${x2},${y2}" marker-end="url(#arrow)"><title>${esc(e.from)}.${esc(e.fromPort)} -> ${esc(e.to)}.${esc(e.toPort)}</title></path>`;
    })
    .join('');

  const boxes = nodes
    .map((n) => {
      const p = at.get(n.id);
      return `<g class="node cat-${esc(String(n.category).replace(/[^a-z-]/gi, ''))}${n.cyclic ? ' cyclic' : ''}" data-line="${Number(n.line) || 0}" tabindex="0" transform="translate(${p.x},${p.y})"><rect width="${BOX_W}" height="${BOX_H}" rx="6"/><text class="id" x="10" y="19">${esc(clip(n.id, 22))}</text><text class="type" x="10" y="36">${esc(clip(n.type, 26))}</text><title>${esc(n.id)} (${esc(n.type)})${n.cyclic ? ' - part of a cycle' : ''}</title></g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(graph.name || 'Flow')} graph"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="arrowhead"/></marker></defs>${edges}${boxes}</svg>`;
}

/** The page for the graph view. Scripts and styles are allowed by nonce only. */
function graphHtml(graph, nonce) {
  const body = graph && graph.nodes && graph.nodes.length
    ? graphSvg(graph)
    : `<p class="empty">${graph ? 'This flow has no nodes yet.' : 'The flow could not be read.'}</p>`;
  const note = graph && graph.nodes && graph.nodes.some((n) => n.cyclic) ? '<p class="note">Dashed nodes are part of a cycle and sit in the last column.</p>' : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Flow graph</title><style nonce="${nonce}">
body{margin:0;padding:12px 16px;font-family:var(--vscode-font-family);color:var(--vscode-foreground);background:var(--vscode-editor-background)}
h1{font-size:1.1em;font-weight:600;margin:0 0 12px}.note,.empty{color:var(--vscode-descriptionForeground)}
.node{cursor:pointer}.node rect{fill:var(--vscode-editorWidget-background);stroke:var(--vscode-editorWidget-border,var(--vscode-focusBorder));stroke-width:1.5}
.node:hover rect,.node:focus rect{stroke:var(--vscode-focusBorder);stroke-width:2.5;outline:none}
.node .id{fill:var(--vscode-editor-foreground);font-weight:600;font-size:13px}.node .type{fill:var(--vscode-descriptionForeground);font-size:11px}
.cat-trigger rect{stroke:var(--vscode-charts-green)}.cat-source rect{stroke:var(--vscode-charts-blue)}.cat-processor rect{stroke:var(--vscode-charts-purple)}.cat-sink rect{stroke:var(--vscode-charts-orange)}.cyclic rect{stroke-dasharray:5 3}
.edge{fill:none;stroke:var(--vscode-descriptionForeground);stroke-width:1.5}.arrowhead{fill:var(--vscode-descriptionForeground)}
</style></head><body><h1>${esc((graph && graph.name) || 'Flow')}</h1>${body}${note}<script nonce="${nonce}">
const vscode=acquireVsCodeApi();
const go=(el)=>{const g=el.closest('.node');if(g)vscode.postMessage({line:Number(g.dataset.line)});};
document.addEventListener('click',(e)=>go(e.target));
document.addEventListener('keydown',(e)=>{if(e.key==='Enter'||e.key===' ')go(e.target);});
</script></body></html>`;
}

/** Read-only page showing the FDL text of a .flob file. No script runs in it. */
function flobHtml(text, error, nonce) {
  const content = error ? `<p class="err">${esc(error)}</p>` : `<pre>${esc(text)}</pre>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}';"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FLOB</title><style nonce="${nonce}">body{margin:0;padding:12px 16px;color:var(--vscode-foreground);background:var(--vscode-editor-background)}pre{font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size);white-space:pre-wrap}.err{color:var(--vscode-errorForeground)}.note{color:var(--vscode-descriptionForeground)}</style></head><body><p class="note">Binary FLOB file, shown as FDL (read only). Layout, viewport and background are not part of FDL.</p>${content}</body></html>`;
}

module.exports = { graphSvg, graphHtml, flobHtml, esc };
