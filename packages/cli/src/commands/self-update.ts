// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import { assetName, detectChannel } from '../install.js';
import { RELEASE_PUBLIC_KEYS } from '../release-keys.js';
import { checkRemoteUrl, downloadVerified, fetchLatestVersion, replaceBinary } from '../release.js';
import { compareVersions } from '../semver.js';
import { CLI_VERSION } from '../version.js';

const CHANNELS = ['npm', 'homebrew', 'binary', 'dev', 'unknown'] as const;

export default defineCommand({
  path: ['self-update'],
  summary: 'Update a downloaded binary, or show how to update an npm or Homebrew install',
  description:
    'Looks up the newest published release. A binary installed with the install script is replaced in place after its ' +
    'download is checked against a signed checksum. npm and Homebrew installs are never touched; the command to run is printed.',
  keywords: ['update', 'newer', 'latest', 'release', 'version', 'outdated', 'install'],
  examples: [
    { cmd: 'initfinity self-update --check', why: 'See whether a newer release exists without changing anything' },
    { cmd: 'initfinity self-update', why: 'Update a binary install, or print the command for npm and Homebrew' },
    { cmd: 'initfinity self-update --channel next', why: 'Follow the pre-release channel' },
  ],
  input: z.object({
    check: z.boolean().default(false).meta({ description: 'Only report; change nothing' }),
    channel: z.enum(['stable', 'next']).default('stable').meta({ description: 'Release channel to follow' }),
    registry: z.string().optional().meta({ description: 'Package registry to ask for the newest version (default: the npm registry)' }),
    from: z.string().optional().meta({ hidden: true, description: 'Release download location, for mirrors and tests' }),
  }),
  output: z.object({
    channel: z.enum(CHANNELS),
    current: z.string(),
    latest: z.string().nullable(),
    updateAvailable: z.boolean(),
    action: z.enum(['none', 'run-command', 'upgraded']),
    command: z.string().optional(),
    installedTo: z.string().optional(),
    note: z.string().optional(),
  }),
  errors: ['NETWORK', 'NOT_FOUND', 'USAGE_INVALID_VALUE', 'INTEGRITY_FAILED', 'UPGRADE_FAILED'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    if (!ctx.fetch || !ctx.install) throw new CliError('NETWORK', 'Network access is not available here', { hint: 'Run `initfinity self-update` in a terminal.' });
    const channel = detectChannel(ctx.install, ctx.env);
    const registry = input.registry ? checkRemoteUrl(input.registry, '--registry') : undefined;
    const from = input.from ? checkRemoteUrl(input.from, '--from') : undefined;
    const base = { channel, current: CLI_VERSION };

    const latest = await fetchLatestVersion({ fetch: ctx.fetch, registry, channel: input.channel, signal: ctx.signal });
    if (!latest) return { ...base, latest: null, updateAvailable: false, action: 'none' as const, note: `No ${input.channel} release is published yet.` };
    if (compareVersions(latest, CLI_VERSION) <= 0) return { ...base, latest, updateAvailable: false, action: 'none' as const, note: 'Already up to date.' };

    const tag = input.channel === 'next' ? 'next' : 'latest';
    if (channel === 'npm') return { ...base, latest, updateAvailable: true, action: 'run-command' as const, command: `npm install -g initfinity@${tag}` };
    if (channel === 'homebrew') return { ...base, latest, updateAvailable: true, action: 'run-command' as const, command: 'brew upgrade initfinity' };
    if (channel !== 'binary') {
      return {
        ...base,
        latest,
        updateAvailable: true,
        action: 'none' as const,
        note: channel === 'dev' ? 'This is a development checkout; update it with git.' : 'Could not tell how this copy was installed; update it with the tool you used.',
      };
    }
    if (input.check) return { ...base, latest, updateAvailable: true, action: 'none' as const, command: 'initfinity self-update' };

    const asset = assetName(latest, ctx.install);
    if (!asset) throw new CliError('UPGRADE_FAILED', `No binary is published for ${ctx.install.platform} ${ctx.install.arch}`, { hint: 'Install with npm instead: npm install -g initfinity.' });
    ctx.log(`Downloading ${asset}...`);
    const bytes = await downloadVerified({ fetch: ctx.fetch, releaseBase: from, version: latest, asset, keys: RELEASE_PUBLIC_KEYS, signal: ctx.signal });
    await replaceBinary(ctx.install.execPath, bytes, ctx.install.platform);
    return { ...base, latest, updateAvailable: true, action: 'upgraded' as const, installedTo: ctx.install.execPath };
  },
  render: (d) => {
    const lines: string[] = [];
    if (d.action === 'upgraded') lines.push(`Updated ${d.current} to ${d.latest} (${d.installedTo})`);
    else if (d.updateAvailable) lines.push(`Version ${d.latest} is available (you have ${d.current}).`);
    else lines.push(d.note ?? `You have ${d.current}.`);
    if (d.action !== 'upgraded' && d.updateAvailable && d.note) lines.push(d.note);
    if (d.command) lines.push(`Run: ${d.command}`);
    return lines.join('\n');
  },
});
