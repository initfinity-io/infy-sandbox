// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { CATALOG_STALE_DAYS, catalogOrigin } from '../catalog-cache.js';
import { defineCommand } from '../define.js';
import { findConfig, CONFIG_FILE } from '../config.js';
import { detectChannel } from '../install.js';
import { fetchLatestVersion } from '../release.js';
import { compareVersions } from '../semver.js';
import { CLI_VERSION } from './version.js';

const check = z.object({ name: z.string(), status: z.enum(['ok', 'warn', 'fail']), detail: z.string() });

export default defineCommand({
  path: ['doctor'],
  summary: 'Check the installation and project setup',
  keywords: ['broken', 'failing', 'fails', 'problem', 'diagnose', 'installation', 'troubleshoot', 'not', 'working', 'health'],
  examples: [{ cmd: 'initfinity doctor', why: 'Find out why something is not working' }],
  input: z.object({ offline: z.boolean().default(false).meta({ description: 'Skip the check for a newer version' }) }),
  output: z.object({ checks: z.array(check), ok: z.boolean() }),
  errors: [],
  scopes: [],
  effect: 'read',
  idempotent: true,
  exitCode: (d) => (d.ok ? 0 : 1),
  handler: async (input, ctx) => {
    const checks: z.infer<typeof check>[] = [];
    const add = (name: string, status: 'ok' | 'warn' | 'fail', detail: string) => checks.push({ name, status, detail });

    add('cli', 'ok', `initfinity ${CLI_VERSION}`);
    if ((process.versions as Record<string, string | undefined>).bun) {
      add('runtime', 'ok', `built-in Bun ${(process.versions as Record<string, string | undefined>).bun}`);
    } else {
      const major = Number(process.versions.node.split('.')[0]);
      add('node', major >= 22 ? 'ok' : 'fail', `Node ${process.versions.node}${major >= 22 ? '' : ' (22 or newer is required)'}`);
    }

    try {
      const c = await ctx.loadCatalog();
      const age = Math.floor(((ctx.now?.() ?? Date.now()) - Date.parse(c.generatedAt)) / 86_400_000);
      const where = catalogOrigin(c) === 'cache' ? 'refreshed copy' : 'bundled';
      const stale = catalogOrigin(c) === 'bundled' && age > CATALOG_STALE_DAYS;
      add('catalog', stale ? 'warn' : 'ok', `${c.nodes.length} nodes, revision ${c.catalogRevision}, language ${c.lang} (${where}${Number.isFinite(age) ? `, ${age} day(s) old` : ''})${stale ? '; run `initfinity catalog update` and set "catalog": "latest" in initfinity.json for newer nodes' : ''}`);
    } catch (err) {
      add('catalog', 'fail', err instanceof Error ? err.message : String(err));
    }

    try {
      const found = await findConfig(ctx.fs, ctx.cwd);
      if (found.file) add('config', 'ok', `${path.relative(ctx.cwd, found.file) || CONFIG_FILE}${found.config.extraCatalogs?.length ? `, ${found.config.extraCatalogs.length} extra catalog(s)` : ''}`);
      else add('config', 'warn', `No ${CONFIG_FILE} found; run \`initfinity init\` to create one`);
    } catch (err) {
      add('config', 'fail', err instanceof Error ? err.message : String(err));
    }

    if (ctx.install) add('install', 'ok', detectChannel(ctx.install, ctx.env));
    if (ctx.fetch && !input.offline) {
      try {
        const latest = await fetchLatestVersion({ fetch: ctx.fetch, signal: ctx.signal, timeoutMs: 3000 });
        if (!latest) add('update', 'ok', 'no release is published yet');
        else if (compareVersions(latest, CLI_VERSION) > 0) add('update', 'warn', `${latest} is available; run \`initfinity self-update\``);
        else add('update', 'ok', 'up to date');
      } catch (err) {
        add('update', 'warn', `could not check for a newer version (${err instanceof Error ? err.message : String(err)}); use --offline to skip`);
      }
    }

    add('color', 'ok', ctx.env.NO_COLOR ? 'NO_COLOR is set' : 'enabled when stdout is a terminal');
    return { checks, ok: !checks.some((c) => c.status === 'fail') };
  },
  render: (d) => [...d.checks.map((c) => `${c.status === 'ok' ? 'ok  ' : c.status === 'warn' ? 'warn' : 'FAIL'} ${c.name.padEnd(8)} ${c.detail}`), d.ok ? 'All good' : 'Problems found'].join('\n'),
});
