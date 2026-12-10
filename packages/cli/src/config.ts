// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { DIAGNOSTIC_DOCS } from './diagnostics-docs.js';
import { CliError } from './errors.js';
import type { FileSystem } from './fs.js';

export const CONFIG_FILE = 'initfinity.json';

/** Stable address of the `initfinity.json` JSON Schema; `init` writes it into new projects as `$schema`. */
export const CONFIG_SCHEMA_URL = 'https://initfinity.io/schemas/initfinity.json';

export const configSchema = z
  .strictObject({
  $schema: z.string().optional(),
  /** Directory scanned when a command is given no paths. */
  flows: z.string().optional(),
  /** Glob patterns (relative to this file) for flow files; when set, a directory scan keeps only matches. */
  include: z.array(z.string()).optional(),
  /** Glob patterns skipped while scanning directories. */
  exclude: z.array(z.string()).optional(),
  /** Extra catalog files (plugin or custom nodes) merged into the built-in catalog. */
  extraCatalogs: z.array(z.string()).optional(),
  /** Severity per diagnostic code: `off` hides it, `warn` and `error` set it. `--strict` still promotes warnings. */
  rules: z
    .record(z.string(), z.enum(['off', 'warn', 'error']))
    .refine((r) => Object.keys(r).every((k) => k in DIAGNOSTIC_DOCS), { message: 'unknown diagnostic code (see `initfinity explain <code>`)' })
    .optional(),
  /** Defaults for `initfinity format`; command-line flags win. */
  format: z.strictObject({ stripLayout: z.boolean().optional() }).optional(),
  /** `bundled` (default) uses the node catalog shipped with the CLI; `latest` also refreshes it from the API address once a day and uses the newer copy. */
  catalog: z.enum(['bundled', 'latest']).optional(),
  /** Defaults for `initfinity agent install`; `--target` on the command line wins. */
  agent: z.strictObject({ targets: z.array(z.enum(['agents', 'claude', 'cursor', 'copilot'])).min(1).optional() }).optional(),
  /** Named API targets, selected with `--profile <name>` or `INITFINITY_PROFILE`. Tokens stay per API address, never in this file. */
  profiles: z.record(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/i, 'profile names are letters, digits, dot, dash and underscore'), z.strictObject({ apiUrl: z.string() })).optional(),
  /** The profile used when neither `--profile` nor `INITFINITY_PROFILE` is given. */
  defaultProfile: z.string().optional(),
}).refine((c) => !c.defaultProfile || Boolean(c.profiles?.[c.defaultProfile]), { path: ['defaultProfile'], message: 'names a profile that is not in "profiles"' });

export type Config = z.infer<typeof configSchema>;

export interface FoundConfig {
  /** Absolute path of initfinity.json, or undefined when none was found. */
  file?: string;
  /** Directory patterns and relative paths resolve against. */
  dir: string;
  config: Config;
}

/** Finds initfinity.json in `cwd` or the nearest parent. */
export async function findConfig(fs: FileSystem, cwd: string): Promise<FoundConfig> {
  let dir = path.resolve(cwd);
  for (;;) {
    const file = path.join(dir, CONFIG_FILE);
    if (await fs.exists(file)) {
      let raw: unknown;
      try {
        raw = JSON.parse(await fs.readText(file));
      } catch (err) {
        throw new CliError('CONFIG_INVALID', `${file} is not valid JSON`, { pointer: file, cause: err });
      }
      const parsed = configSchema.safeParse(raw);
      if (!parsed.success) {
        const i = parsed.error.issues[0];
        throw new CliError('CONFIG_INVALID', `${file}: ${i.path.join('.') || '(root)'}: ${i.message}`, { pointer: file });
      }
      return { file, dir, config: parsed.data };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return { dir: path.resolve(cwd), config: {} };
    dir = parent;
  }
}

/** Glob to RegExp: `**` any depth, `*` within one segment, `?` one character. */
export function globToRegExp(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          out += '(?:.*/)?';
        } else out += '.*';
      } else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

export function matchesAny(patterns: readonly string[] | undefined, rel: string): boolean {
  return !!patterns?.some((p) => globToRegExp(p.replace(/^\.\//, '')).test(rel));
}

export function configJsonSchema(): unknown {
  return z.toJSONSchema(configSchema);
}
