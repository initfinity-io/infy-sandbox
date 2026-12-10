// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { describeInput, kebab } from './argv.js';
import { findConfig } from './config.js';
import { DIAGNOSTIC_DOCS } from './diagnostics-docs.js';
import type { CommandContext } from './define.js';
import { buildDocs } from './docs.js';
import { expandPaths, formatOf } from './flowpaths.js';

/** Flags every command accepts, handled before a command sees its arguments. */
const GLOBAL_FLAGS = ['--json', '--text', '--quiet', '--help', '--no-color', '--profile'];

export interface Completion {
  words: string[];
  /** True when the shell should also offer ordinary file names (a path argument). */
  files: boolean;
}

/** Positional arguments that name a flow file. */
const FLOW_FILE_ARGS = new Set(['paths', 'file', 'a', 'b', 'base', 'ours', 'theirs', 'input', 'flow']);

async function flowFiles(ctx: CommandContext): Promise<string[]> {
  try {
    // .json is skipped: package.json and friends are not flows, and flows saved as JSON use .flow.
    return (await expandPaths(ctx, [])).filter((f) => formatOf(f) && path.extname(f).toLowerCase() !== '.json').map((f) => path.relative(ctx.cwd, f).split(path.sep).join('/'));
  } catch {
    return [];
  }
}

/**
 * What can come next on a partly typed command line. `words` are the arguments after the program name and the
 * last one is the (possibly empty) word being completed. Command words and flags come from the registry, flag
 * values from enums in the schemas, and a few positionals from the project: node types, diagnostic codes, doc
 * slugs and flow files. Nothing here uses the network.
 */
export async function completeWords(ctx: CommandContext, words: readonly string[]): Promise<Completion> {
  const registry = ctx.registry;
  if (!registry?.summaries || !registry.load || !registry.resolve) return { words: [], files: false };
  const cur = words.at(-1) ?? '';
  const before = words.slice(0, -1);
  const starts = (list: Iterable<string>) => [...new Set(list)].filter((w) => w.startsWith(cur)).sort();

  // The command is the longest known path made of the words before the cursor, skipping flags.
  const bareIdx = before.map((_, i) => i).filter((i) => !before[i].startsWith('-') && !(i > 0 && before[i - 1] === '--profile'));
  const bare = bareIdx.map((i) => before[i]);
  const paths = registry.summaries().map((s) => s.path);
  let command: ReturnType<NonNullable<typeof registry.resolve>>['command'] | undefined;
  let used = 0;
  for (let n = Math.min(bare.length, 3); n > 0; n--) {
    if (paths.some((p) => p.length === n && p.every((w, i) => bare[i] === w))) {
      await registry.load(bare.slice(0, n));
      command = registry.resolve(bare.slice(0, n)).command;
      used = n;
      break;
    }
  }

  if (!command) {
    if (cur.startsWith('-')) return { words: starts(GLOBAL_FLAGS), files: false };
    const next = paths.filter((p) => p.length > bare.length && bare.every((w, i) => p[i] === w)).map((p) => p[bare.length]);
    return { words: starts(next), files: false };
  }
  // A command that also has subcommands (`git`, `plugin`...) offers them first.
  const deeper = paths.filter((p) => p.length > used && bare.slice(0, used).every((w, i) => p[i] === w));
  const afterCommand = before.slice(bareIdx[used - 1] + 1);
  const hasPositional = afterCommand.some((w) => !w.startsWith('-'));
  if (deeper.length && !hasPositional && !cur.startsWith('-')) return { words: starts(deeper.map((p) => p[used])), files: false };

  const infos = describeInput(command.input);
  const flags = infos.filter((i) => !i.positional && !i.hidden);
  if (cur.startsWith('-')) {
    return { words: starts([...flags.map((f) => `--${kebab(f.name)}`), ...GLOBAL_FLAGS]), files: false };
  }

  // A flag waiting for its value.
  const prev = before.at(-1);
  if (prev?.startsWith('--') && !prev.includes('=')) {
    if (prev === '--profile') {
      try {
        return { words: starts(Object.keys((await findConfig(ctx.fs, ctx.cwd)).config.profiles ?? {})), files: false };
      } catch {
        return { words: [], files: false };
      }
    }
    const flag = flags.find((f) => (`--${f.name}` === prev || `--${kebab(f.name)}` === prev));
    if (flag && flag.kind !== 'boolean') return { words: starts(flag.enumValues ?? []), files: !flag.enumValues };
  }

  // Which positional is next.
  const positionals = infos.filter((i) => i.positional);
  let taken = 0;
  for (let i = 0; i < afterCommand.length; i++) {
    const w = afterCommand[i];
    if (w === '--') continue;
    if (w.startsWith('-')) {
      const f = flags.find((x) => (`--${x.name}` === w || `--${kebab(x.name)}` === w));
      if (f && f.kind !== 'boolean' && !w.includes('=')) i++;
      continue;
    }
    taken++;
  }
  const target = positionals[Math.min(taken, positionals.length - 1)];
  if (!target || (taken >= positionals.length && target.kind !== 'array')) return { words: [], files: false };
  if (target.enumValues) return { words: starts(target.enumValues), files: false };

  const key = `${command.path.join(' ')}:${target.name}`;
  if (key === 'nodes describe:typeKey') {
    try {
      return { words: starts((await ctx.loadCatalog()).nodes.map((n) => n.typeKey)), files: false };
    } catch {
      return { words: [], files: false };
    }
  }
  if (key === 'explain:code') return { words: starts(Object.keys(DIAGNOSTIC_DOCS)), files: false };
  if (key === 'docs get:slug') return { words: starts(buildDocs(ctx).map((d) => d.slug)), files: false };
  if (FLOW_FILE_ARGS.has(target.name)) {
    const files = (await flowFiles(ctx)).filter((f) => f.startsWith(cur));
    return { words: [...new Set(files)].sort(), files: true };
  }
  return { words: [], files: false };
}
