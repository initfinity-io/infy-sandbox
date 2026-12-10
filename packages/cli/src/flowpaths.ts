// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import type { CommandContext } from './define.js';
import { findConfig, matchesAny } from './config.js';
import { CliError } from './errors.js';

export type FlowFormat = 'fdl' | 'json' | 'flob';

const FLOW_EXTENSIONS: Record<string, FlowFormat> = { '.fdl': 'fdl', '.flow': 'json', '.json': 'json', '.flob': 'flob' };
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.turbo']);

export function formatOf(file: string): FlowFormat | undefined {
  return FLOW_EXTENSIONS[path.extname(file).toLowerCase()];
}

/** `file` as people read it: relative to `cwd` when inside it, always with forward slashes. */
export function reportPath(file: string, cwd: string): string {
  const rel = path.relative(path.resolve(cwd), file);
  const inside = rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  return (inside ? rel : file).split(path.sep).join('/');
}

/**
 * Turns paths and directories into a sorted list of flow files. With no paths it scans the project's
 * `flows` directory (from initfinity.json) or the current directory. Directory scans honour the config's
 * `include` and `exclude` patterns; files named on the command line are always taken.
 */
export async function expandPaths(ctx: CommandContext, inputs: readonly string[], only?: readonly FlowFormat[]): Promise<string[]> {
  const out = new Set<string>();
  const found = await findConfig(ctx.fs, ctx.cwd);
  const accept = (f: string) => {
    const fmt = formatOf(f);
    return fmt !== undefined && (!only || only.includes(fmt));
  };
  const walk = async (dir: string, depth: number) => {
    if (depth > 12) return;
    for (const e of await ctx.fs.readdir(dir)) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(found.dir, abs).split(path.sep).join('/');
      if (matchesAny(found.config.exclude, rel)) continue;
      if (e.isDirectory) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) await walk(abs, depth + 1);
      } else if (accept(e.name) && !e.name.endsWith('.json')) {
        // Bare .json is too common to treat as a flow when scanning a directory; name it explicitly instead.
        if (!found.config.include || matchesAny(found.config.include, rel)) out.add(abs);
      }
    }
  };
  const roots = inputs.length ? inputs.map((i) => path.resolve(ctx.cwd, i)) : [found.config.flows ? path.resolve(found.dir, found.config.flows) : path.resolve(ctx.cwd)];
  for (const abs of roots) {
    if (await ctx.fs.isDirectory(abs)) await walk(abs, 0);
    else if (await ctx.fs.exists(abs)) out.add(abs);
    else throw new CliError('NOT_FOUND', `No such file or directory: ${path.relative(ctx.cwd, abs) || abs}`, { pointer: abs });
  }
  return [...out].sort();
}
