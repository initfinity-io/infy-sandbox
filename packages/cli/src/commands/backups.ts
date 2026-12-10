// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { DEFAULT_API_URL, apiRequest, resolveApiUrl, resolveCredential } from '../api.js';
import { CliError } from '../errors.js';
import { defineCommand } from '../define.js';

const apiUrlInput = z.string().optional().meta({ description: `API address (default ${DEFAULT_API_URL}, or INITFINITY_API_URL)` });

const backupShape = z.object({ id: z.string(), name: z.string(), size: z.number(), createdAt: z.string() });

const mb = (bytes: number) => `${(bytes / 1_000_000).toFixed(bytes >= 10_000_000 ? 0 : 1)} MB`;

export const backupsList = defineCommand({
  path: ['backups', 'list'],
  summary: 'List your cloud backups',
  description: 'Shows the backups stored in your account, newest first, with the space used and your allowance. Backups are zips of the web app file system; restoring one is done in the web app. Needs a personal sign-in with the backups:manage scope (not one limited to specific flows or bound to an organization).',
  keywords: ['backup', 'zip', 'storage', 'quota', 'cloud'],
  examples: [{ cmd: 'initfinity backups list', why: 'See stored backups and how much of the allowance is used' }],
  input: z.object({ 'api-url': apiUrlInput }),
  output: z.object({ backups: z.array(backupShape), usedBytes: z.number(), quotaBytes: z.number() }),
  errors: ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED'],
  scopes: ['backups:manage'],
  untrusted: ['backups.name'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/backups', { token: cred.token });
    return { backups: data.backups.map((b) => ({ ...b, createdAt: String(b.createdAt) })), usedBytes: data.usedBytes, quotaBytes: data.quotaBytes };
  },
  render: (d) =>
    [
      d.backups.length === 0 ? 'No backups' : d.backups.map((b) => `${b.id}  ${b.createdAt.slice(0, 10)}  ${mb(b.size).padStart(7)}  ${b.name}`).join('\n'),
      `Using ${mb(d.usedBytes)} of ${mb(d.quotaBytes)}`,
    ].join('\n'),
});

export const backupsCreate = defineCommand({
  path: ['backups', 'create'],
  summary: 'Upload a .zip file as a cloud backup',
  description:
    'Uploads a local .zip to your backup storage (Pro or Team plan). The file goes straight to storage on a short-lived address and the API then registers it, so the size you are charged is the size stored. A backup the web app can restore is a zip made by its file explorer; this command does not check the contents, only that the file is a zip. Restoring stays in the web app. If registering fails after the upload, the stored file is not listed and does not count against your allowance; run `backups list` before trying again.',
  keywords: ['backup', 'upload', 'zip', 'storage', 'cloud'],
  examples: [{ cmd: 'initfinity backups create nightly.zip', why: 'Store the zip as a backup named nightly.zip' }],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Path of the .zip file' }),
    name: z.string().optional().meta({ description: 'Backup name (default: the file name)' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ backup: backupShape }),
  errors: ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE', 'NOT_FOUND', 'CONFLICT'],
  scopes: ['backups:manage'],
  untrusted: ['backup.name'],
  effect: 'write',
  idempotent: false,
  handler: async (input, ctx) => {
    const target = path.resolve(ctx.cwd, input.file);
    if (path.extname(target).toLowerCase() !== '.zip') throw new CliError('USAGE_INVALID_VALUE', 'A backup must be a .zip file', { pointer: input.file });
    if (!(await ctx.fs.exists(target))) throw new CliError('NOT_FOUND', `No such file: ${input.file}`, { pointer: input.file });
    const bytes = await ctx.fs.readFile(target);
    // "PK" and a record marker; an empty archive starts with the end-of-directory record instead.
    const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5) && (bytes[3] === 4 || bytes[3] === 6);
    if (!isZip) throw new CliError('USAGE_INVALID_VALUE', 'That file is not a zip archive', { pointer: input.file });
    const name = (input.name ?? path.basename(target)).trim();
    if (!name || name.length > 200 || /[\\/]/.test(name)) throw new CliError('USAGE_INVALID_VALUE', '--name must be 1 to 200 characters with no slashes', { pointer: '--name' });

    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data: slot } = await apiRequest(ctx, apiUrl, 'post', '/backups/uploads', { token: cred.token, body: { name, size: bytes.length } });

    // The address is storage, not the API: it carries its own signature, so the token must never go with it.
    const upload = new URL(slot.uploadUrl);
    const local = new URL(apiUrl);
    if (upload.protocol !== 'https:' && !(local.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(local.hostname))) {
      throw new CliError('NETWORK', 'The storage address is not https; refusing to upload');
    }
    if (!ctx.fetch) throw new CliError('NETWORK', 'Network access is not available here', { hint: 'Run this command in a terminal.' });
    ctx.log(`Uploading ${mb(bytes.length)} ...`);
    let res: Response;
    try {
      res = await ctx.fetch(upload, { method: 'PUT', body: bytes as BodyInit, headers: { 'Content-Type': 'application/zip' }, redirect: 'error', ...(ctx.signal ? { signal: ctx.signal } : {}) });
    } catch (e) {
      throw new CliError('NETWORK', `The upload to storage failed: ${e instanceof Error ? e.message : String(e)}`, { hint: 'Nothing was registered; run the command again.' });
    }
    if (!res.ok) throw new CliError('NETWORK', `Storage refused the upload (status ${res.status})`, { hint: 'Nothing was registered; run the command again.' });

    const { data: backup } = await apiRequest(ctx, apiUrl, 'post', '/backups', { token: cred.token, body: { key: slot.key, name } });
    return { backup: { ...backup, createdAt: String(backup.createdAt) } };
  },
  render: (d) => `Stored backup ${d.backup.id} (${d.backup.name}, ${mb(d.backup.size)})`,
});
