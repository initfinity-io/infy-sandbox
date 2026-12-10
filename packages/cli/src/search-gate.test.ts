// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { createRegistry } from './commands/index.js';
import { testContext } from './testing.js';

type Task = [phrase: string, command: string];

/**
 * Phrasings people use for each command. The tuning set is what the synonym table and descriptions were
 * adjusted against; the held-out set was written separately and measured before any tuning, so it shows
 * how the index copes with wording nobody tuned for. Do not tune against it: when it misses, add a
 * similar phrasing to the tuning set instead.
 */
export const TUNING: Task[] = [
  ['validate my flow file', 'check'],
  ['lint a flow', 'check'],
  ['find errors in a flow', 'check'],
  ['export flow to json', 'convert'],
  ['convert fdl to flob', 'convert'],
  ['pretty print a flow file', 'format'],
  ['make formatting canonical', 'format'],
  ['compare two flows', 'diff'],
  ['switch a cloud flow on', 'flows enable'],
  ['undeploy a flow', 'flows disable'],
  ['what changed between versions', 'diff'],
  ['find a node type for http requests', 'nodes search'],
  ['show the fields of a node', 'nodes describe'],
  ['list all nodes', 'nodes list'],
  ['what order will nodes run in', 'plan'],
  ['start a new flow from a template', 'new'],
  ['set up a flows repository', 'init'],
  ['why does the cli not work', 'doctor'],
  ['explain a diagnostic code', 'explain'],
  ['install shell completions', 'completion'],
  ['give my coding agent instructions', 'agent install'],
  ['json schema of command options', 'schema'],
  ['search the documentation', 'docs search'],
  ['run an mcp server', 'mcp'],
  ['update the cli to the latest release', 'self-update'],
  ['is my flow ok', 'check'],
  ['are there any problems in this file', 'check'],
  ['clean up indentation of a flow', 'format'],
  ['what is different between two files', 'diff'],
  ['nodes with no connection', 'plan'],
  ['the cli keeps failing', 'doctor'],
  ['connect an ai assistant to the cli', 'mcp'],
  ['is there a newer release', 'self-update'],
  ['run a command again each time files are saved', 'watch'],
  ['how do i check the cli version', 'version'],
  ['create a project configuration file', 'init'],
  ['hook that runs before git commits', 'git setup'],
  ['validate my node plugin', 'plugin check'],
  ['view a flow in the web editor', 'open'],
];

export const HELDOUT: Task[] = [
  ['is this flow valid', 'check'],
  ['check flows in ci', 'check'],
  ['does my fdl file have problems', 'check'],
  ['turn an fdl file into json', 'convert'],
  ['make a flob from a flow', 'convert'],
  ['translate a json flow into fdl', 'convert'],
  ['tidy up the whitespace in my flow', 'format'],
  ['normalise a flow file', 'format'],
  ['rewrite files in canonical style', 'format'],
  ['what is different in this branch', 'diff'],
  ['semantic difference of two flow files', 'diff'],
  ['show me what nodes were added', 'diff'],
  ['which node has a number input', 'nodes search'],
  ['look up a node by keyword', 'nodes search'],
  ['what ports does the comparison node have', 'nodes describe'],
  ['give me a line of fdl for a node type', 'nodes describe'],
  ['all available node types', 'nodes list'],
  ['which nodes can run in the cloud', 'nodes list'],
  ['execution order of a flow', 'plan'],
  ['which nodes are not connected', 'plan'],
  ['can this flow run headless', 'plan'],
  ['create a flow file', 'new'],
  ['scaffold a new flow', 'new'],
  ['initialize a project for flows', 'init'],
  ['create initfinity.json', 'init'],
  ['diagnose my installation', 'doctor'],
  ['cli is broken what is wrong', 'doctor'],
  ['what does unknown-port mean', 'explain'],
  ['help me understand this warning code', 'explain'],
  ['tab completion for bash', 'completion'],
  ['zsh autocomplete', 'completion'],
  ['add instructions for claude code', 'agent install'],
  ['write agents.md', 'agent install'],
  ['set up cursor rules', 'agent install'],
  ['what inputs does a command accept', 'schema'],
  ['machine readable description of a command', 'schema'],
  ['how do quoting rules work in fdl', 'docs search'],
  ['read the fdl syntax guide', 'docs get'],
  ['print llms.txt', 'docs llms'],
  ['expose tools to an ai assistant', 'mcp'],
  ['model context protocol', 'mcp'],
  ['install a newer version', 'self-update'],
  ['am i on the latest version', 'self-update'],
  ['which version is installed', 'version'],
  ['open the flow in the browser', 'open'],
  ['view my flow in the editor', 'open'],
  ['run check whenever a file changes', 'watch'],
  ['rerun on save', 'watch'],
  ['block commits with broken flows', 'git setup'],
  ['pre-commit hook for flows', 'git setup'],
  ['validate a plugin', 'plugin check'],
  ['create a plugin', 'plugin new'],
  ['editor language server', 'lsp'],
];

const reg = createRegistry();

async function measure(tasks: Task[]) {
  let top1 = 0;
  let top3 = 0;
  const misses: string[] = [];
  for (const [task, want] of tasks) {
    const r = await reg.run(['cli', 'search', task, '--limit', '3'], testContext());
    const cmds = ((r.envelope as { data: { matches: { command: string }[] } }).data.matches).map((m) => m.command.replace('initfinity ', ''));
    if (cmds[0] === want) top1++;
    if (cmds.includes(want)) top3++;
    else misses.push(`${task} -> ${cmds.join(', ')} (want ${want})`);
  }
  return { top1: top1 / tasks.length, top3: top3 / tasks.length, misses };
}

describe('cli search discovery gate', () => {
  it('finds the right command for the tuning phrasings', async () => {
    const m = await measure(TUNING);
    expect(m.top3, m.misses.join('\n')).toBeGreaterThanOrEqual(0.95);
    expect(m.top1).toBeGreaterThanOrEqual(0.8);
  });

  it('holds up on phrasings nobody tuned for', async () => {
    const m = await measure(HELDOUT);
    console.log(`held-out: top1 ${(m.top1 * 100).toFixed(0)}%, top3 ${(m.top3 * 100).toFixed(0)}%\n${m.misses.join('\n')}`);
    expect(m.top3, m.misses.join('\n')).toBeGreaterThanOrEqual(0.9);
    expect(m.top1).toBeGreaterThanOrEqual(0.7);
  });
});
