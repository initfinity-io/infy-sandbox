// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { findConfig } from './config.js';
import { CliError } from './errors.js';
import type { FileSystem } from './fs.js';

/**
 * Picks the named API target: `--profile`, then `INITFINITY_PROFILE`, then `defaultProfile` in initfinity.json.
 * Returns undefined when none applies. A broken initfinity.json only matters here when a profile was asked for
 * by name; otherwise it is left for the commands that read the file to report.
 */
export async function resolveProfile(opts: { fs: FileSystem; cwd: string; env: Readonly<Record<string, string | undefined>>; flag?: string }): Promise<{ name: string; apiUrl: string } | undefined> {
  const asked = opts.flag ?? (opts.env.INITFINITY_PROFILE || undefined);
  let found;
  try {
    found = await findConfig(opts.fs, opts.cwd);
  } catch (err) {
    if (asked) throw err;
    return undefined;
  }
  const name = asked ?? found.config.defaultProfile;
  if (!name) return undefined;
  const profile = found.config.profiles?.[name];
  if (!profile) {
    const known = Object.keys(found.config.profiles ?? {});
    throw new CliError('USAGE_INVALID_VALUE', `Unknown profile "${name}"`, {
      pointer: opts.flag ? '--profile' : 'INITFINITY_PROFILE',
      hint: known.length ? `Profiles in ${found.file}: ${known.join(', ')}` : `Add a "profiles" entry to ${found.file ?? 'initfinity.json'}, for example {"profiles": {"staging": {"apiUrl": "https://staging.example.com"}}}`,
    });
  }
  return { name, apiUrl: profile.apiUrl };
}
