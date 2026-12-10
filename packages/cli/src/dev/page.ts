// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/** The local dev page: findings, triggers to fire, runs with their trace, and answers for runs that wait on a person. No external assets. */
export const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>infy dev</title>
<style>
body{font:14px system-ui,sans-serif;margin:1.5rem auto;max-width:56rem;padding:0 1rem;color:#1b1b1f}
h1{font-size:1.2rem}h2{font-size:1rem;margin-top:1.5rem}
pre{background:#f4f4f6;padding:.6rem;overflow:auto;border-radius:6px}
button{font:inherit;padding:.3rem .7rem;margin-right:.4rem}
.err{color:#b00020}table{border-collapse:collapse;width:100%;margin:.4rem 0}td,th{border-bottom:1px solid #8884;padding:.2rem .4rem;text-align:left;vertical-align:top}details>summary{cursor:pointer}
.err{color:#b00020}.ok{color:#1a7f37}
@media (prefers-color-scheme:dark){body{background:#16161a;color:#e6e6ea}pre{background:#23232a}}
</style></head><body>
<h1 id="title">infy dev</h1>
<h2>Findings</h2><div id="findings"></div>
<h2>Triggers</h2><div id="triggers"></div>
<h2>Runs</h2><div id="runs"></div>
<script>
const token = new URLSearchParams(location.search).get('token');
const api = (p, o) => fetch(p, { ...o, headers: { 'x-infy-token': token, 'content-type': 'application/json' } }).then((r) => r.json());
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const open = new Set();
const traces = {};
const traceTable = (t) => !t ? 'Loading' : '<table><tr><th>Node</th><th>Status</th><th>Tries</th><th>ms</th><th>Inputs</th><th>Outputs</th><th>Error</th></tr>' + t.map((n) => '<tr><td>' + esc(n.nodeId) + (n.wave ? ' w' + n.wave : '') + (n.iteration && n.iteration.length ? ' [' + n.iteration.join('.') + ']' : '') + '</td><td>' + esc(n.status) + (n.cached ? ' (cached)' : '') + '</td><td>' + (n.attempts || 1) + '</td><td>' + Math.round(n.durationMs || 0) + '</td><td><code>' + esc(JSON.stringify(n.inputs && n.inputs.value !== undefined ? n.inputs.value : n.inputs)) + '</code></td><td><code>' + esc(JSON.stringify(n.outputs && n.outputs.value !== undefined ? n.outputs.value : n.outputs)) + '</code></td><td class="err">' + (n.error ? esc(n.error.code + ' ' + n.error.message) : '') + '</td></tr>').join('') + '</table>';
async function draw() {
  const s = await api('/api/state');
  for (const id of open) { const r = await api('/api/runs/' + encodeURIComponent(id)); traces[id] = r.trace || []; }
  document.getElementById('title').textContent = 'infy dev: ' + s.file;
  document.getElementById('findings').innerHTML = s.diagnostics.length ? s.diagnostics.map((d) => '<div class="err">' + esc(d.code) + ' ' + esc(d.message) + '</div>').join('') : '<div class="ok">No findings</div>';
  document.getElementById('triggers').innerHTML = s.triggers.map((t) => '<div>' + esc(t.id) + ' (' + esc(t.kind) + ') <button data-fire="' + esc(t.id) + '">Fire with {}</button></div>').join('') || 'None declared';
  document.getElementById('runs').innerHTML = s.runs.map((r) => '<div><b>' + esc(r.id) + '</b> ' + esc(r.status) + (r.awaiting ? ' waiting on ' + r.awaiting.map((a) => esc(a) + ' <button data-answer="' + esc(r.id) + '|' + esc(a) + '|approve">approve</button><button data-answer="' + esc(r.id) + '|' + esc(a) + '|reject">reject</button>').join(', ') : '') + '<pre>' + esc(JSON.stringify(r.outputs, null, 2)) + '</pre><details data-trace="' + esc(r.id) + '"' + (open.has(r.id) ? ' open' : '') + '><summary>Trace</summary>' + (open.has(r.id) ? traceTable(traces[r.id]) : '') + '</details></div>').join('') || 'No runs yet';
}
document.addEventListener('toggle', (e) => { const id = e.target.dataset && e.target.dataset.trace; if (!id) return; if (e.target.open) open.add(id); else open.delete(id); draw(); }, true);
document.addEventListener('click', async (e) => {
  const f = e.target.dataset && e.target.dataset.fire;
  if (f) await api('/api/fire/' + encodeURIComponent(f), { method: 'POST', body: '{}' });
  const a = e.target.dataset && e.target.dataset.answer;
  if (a) { const [id, act, v] = a.split('|'); await api('/api/runs/' + encodeURIComponent(id) + '/answer', { method: 'POST', body: JSON.stringify({ activation: act, value: v }) }); }
  draw();
});
draw(); setInterval(draw, 1500);
</script></body></html>
`;
