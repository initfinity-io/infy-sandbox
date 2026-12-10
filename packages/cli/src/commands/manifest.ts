// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/** Command names and summaries without importing any command, so `--help` stays cheap. `lazy.test.ts` keeps it in step with the definitions. */
export interface ManifestEntry {
  path: readonly string[];
  summary: string;
  /** The command inspects the whole registry (completion, docs, MCP...), so every command is loaded first. */
  all?: boolean;
  /** Left out of the top-level help (plumbing that shells and tools call). */
  hidden?: boolean;
}

export const COMMAND_MANIFEST: readonly ManifestEntry[] = [
  { path: ['agent', 'install'], summary: 'Write agent instructions (AGENTS.md, a Claude skill, Cursor rules, Copilot instructions) into this project', all: true },
  { path: ['complete'], summary: 'Print completion candidates for a partly typed command line (called by the shell scripts)', hidden: true },
  { path: ['check'], summary: 'Parse, validate and lint flow files' },
  { path: ['cli', 'search'], summary: 'Find the command for a task', all: true },
  { path: ['completion'], summary: 'Print a shell completion script' },
  { path: ['convert'], summary: 'Convert a flow between FDL 1, JSON and FLOB 1' },
  { path: ['diff'], summary: 'Show the semantic difference between two flows' },
  { path: ['docs', 'get'], summary: 'Print one documentation page', all: true },
  { path: ['docs', 'llms'], summary: 'Print llms.txt for the CLI documentation', all: true },
  { path: ['docs', 'search'], summary: 'Search the bundled documentation', all: true },
  { path: ['doctor'], summary: 'Check the installation and project setup' },
  { path: ['explain'], summary: 'Explain a diagnostic code from `check`' },
  { path: ['flows', 'list'], summary: 'List your flows in the cloud' },
  { path: ['flows', 'pull'], summary: 'Download a cloud flow as an FDL file' },
  { path: ['flows', 'push'], summary: 'Upload a flow file to the cloud' },
  { path: ['flows', 'diff'], summary: 'Compare a linked file with its cloud flow' },
  { path: ['flows', 'restore'], summary: 'Put an earlier version of a cloud flow back' },
  { path: ['flows', 'versions'], summary: 'List the saved versions of a cloud flow' },
  { path: ['flows', 'link'], summary: 'Tie a local file to an existing cloud flow' },
  { path: ['flows', 'enable'], summary: 'Switch a cloud flow on' },
  { path: ['flows', 'disable'], summary: 'Switch a cloud flow off' },
  { path: ['backups', 'create'], summary: 'Upload a .zip file as a cloud backup' },
  { path: ['backups', 'list'], summary: 'List your cloud backups' },
  { path: ['credentials', 'create'], summary: 'Store a new credential (the value is read from stdin or a hidden prompt)' },
  { path: ['credentials', 'delete'], summary: 'Delete a stored credential' },
  { path: ['credentials', 'list'], summary: 'List your stored credentials (names only)' },
  { path: ['credentials', 'replace'], summary: 'Replace a credential\'s value (read from stdin or a hidden prompt)' },
  { path: ['flows', 'publish'], summary: 'Put a snapshot of a cloud flow on a public page' },
  { path: ['flows', 'published'], summary: 'List your public pages' },
  { path: ['flows', 'unpublish'], summary: 'Take a public page down' },
  { path: ['flows', 'run'], summary: 'Run a cloud flow, or a local file without saving it' },
  { path: ['flows', 'runs'], summary: 'Show recent runs of a cloud flow' },
  { path: ['flows', 'logs'], summary: 'Show runs of a cloud flow as they happen' },
  { path: ['flows', 'schedules'], summary: 'List the schedules your live flows run on' },
  { path: ['org', 'use'], summary: 'Sign in again for an organization' },
  { path: ['orgs', 'list'], summary: 'List the organizations you belong to' },
  { path: ['usage'], summary: 'Show this month\'s hosted-flow usage' },
  { path: ['flows', 'unlink'], summary: 'Forget which cloud flow a file belongs to' },
  { path: ['catalog', 'update'], summary: 'Download the current node catalog into the local cache' },
  { path: ['format'], summary: 'Rewrite FDL files in canonical form' },
  { path: ['git', 'setup'], summary: 'Install a pre-commit hook that checks staged flows' },
  { path: ['git', 'merge-driver'], summary: 'Merge three versions of a flow by node and edge (the git merge driver)' },
  { path: ['git', 'textconv'], summary: 'Print a flow as canonical text without layout (the git diff filter)' },
  { path: ['init'], summary: 'Set up a flows repository' },
  { path: ['login'], summary: 'Sign in through your browser' },
  { path: ['logout'], summary: 'Remove the saved sign-in from this machine' },
  { path: ['lsp'], summary: 'Run the FDL 1 language server over stdio' },
  { path: ['mcp'], summary: 'Run an MCP server over stdio', all: true },
  { path: ['merge'], summary: 'Merge two changed versions of a flow with their common ancestor' },
  { path: ['new'], summary: 'Create a flow file from a template' },
  { path: ['nodes', 'describe'], summary: 'Show a node type: fields, ports, credentials and an example line' },
  { path: ['nodes', 'list'], summary: 'List the node types in the catalog' },
  { path: ['nodes', 'search'], summary: 'Search node types by name, keyword or description' },
  { path: ['open'], summary: 'Open a flow in the web app' },
  { path: ['bundle'], summary: 'Pack a flow with its declaration into a bundle' },
  { path: ['build'], summary: 'Generate a flow file from its builder source' },
  { path: ['test'], summary: 'Replay a recorded run against the current flow' },
  { path: ['run'], summary: 'Run a flow on this machine' },
  { path: ['plan'], summary: 'Show how a flow would run, without running it' },
  { path: ['plugin', 'check'], summary: 'Validate a plugin and emit a catalog for initfinity.json' },
  { path: ['plugin', 'new'], summary: 'Scaffold a plugin folder' },
  { path: ['plugin', 'pack'], summary: 'Build a registry package (.ifp) from a plugin folder' },
  { path: ['plugin', 'publish'], summary: 'Upload a plugin to the catalog' },
  { path: ['plugin', 'status'], summary: 'Show the review status of one of your plugin versions' },
  { path: ['plugin', 'terms'], summary: 'Show the plugin developer terms' },
  { path: ['plugin', 'withdraw'], summary: 'Hide one of your plugins from the catalog' },
  { path: ['schema'], summary: 'Print the JSON Schema of a command', all: true },
  { path: ['pack', 'lint'], summary: 'Find module-level mutable state in pack source (IF1404)' },
  { path: ['trigger', 'fire'], summary: "Fire one of a flow's triggers with a payload and run it locally" },
  { path: ['runs', 'prune'], summary: 'Delete old local run logs from .infy/runs' },
  { path: ['eval'], summary: 'Score a flow against a file of cases' },
  { path: ['deploy'], summary: 'Send a flow bundle to a hosted endpoint for the owner to approve' },
  { path: ['dev'], summary: 'Watch a flow, re-check it on every save and serve a local page to fire its triggers' },
  { path: ['upgrade'], summary: 'Show what newer pack versions change for a flow, and move the pins on confirmation' },
  { path: ['self-update'], summary: 'Update a downloaded binary, or show how to update an npm or Homebrew install' },
  { path: ['version'], summary: 'Print the CLI version' },
  { path: ['watch'], summary: 'Re-run a command whenever files change', all: true },
  { path: ['whoami'], summary: 'Show who you are signed in as' },
];

export function topHelp(bin = 'initfinity'): string {
  const lines = [`Usage: ${bin} <command> [options]`, '', 'Commands:'];
  for (const c of COMMAND_MANIFEST.filter((m) => !m.hidden).sort((a, b) => a.path.join(' ').localeCompare(b.path.join(' ')))) lines.push(`  ${c.path.join(' ').padEnd(22)}${c.summary}`);
  lines.push('', `Run \`${bin} <command> --help\` for the options of a command.`, '', 'Initfinity is a trademark of Magos Holdings, LLC.');
  return lines.join('\n') + '\n';
}
