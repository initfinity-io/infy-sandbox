// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { findConfig } from '../config.js';
import { CliError } from '../errors.js';

const IGNORED = /(?:^|[\\/])(?:node_modules|\.git)(?:[\\/]|$)/;

const output = z.object({
  runs: z.number(),
  /** Exit code of the last run. */
  exit: z.number(),
});

export default defineCommand({
  path: ['watch'],
  summary: 'Re-run a command whenever files change',
  description:
    'Runs the command once, then again after each change under the watched folders. Put the command after `--`. With JSON output every run is one line of the form {"run","exit","envelope"}; in a terminal each run prints its human output. Stop with Ctrl+C. Changes made while a run is in progress cause one more run.',
  keywords: ['rerun', 'again', 'save', 'saved', 'changes', 'monitor', 'continuously', 'automatically'],
  examples: [{ cmd: 'initfinity watch --runs 1 -- check flows', why: 'Run `check flows` now and after every change (here: once, then stop)' }],
  input: z.object({
    command: z.array(z.string()).default([]).meta({ positional: true, description: 'The command to run, after `--`' }),
    path: z.array(z.string()).default([]).meta({ description: 'Folder to watch; repeatable (default: the flows folder from initfinity.json, else the current directory)' }),
    debounce: z.number().int().min(0).default(150).meta({ description: 'Milliseconds to wait for changes to settle' }),
    runs: z.number().int().min(1).optional().meta({ description: 'Stop after this many runs' }),
    clear: z.boolean().default(false).meta({ description: 'Clear the terminal before each run (terminal output only)' }),
  }),
  output,
  errors: ['USAGE_MISSING_ARGUMENT', 'USAGE_INVALID_VALUE', 'USAGE_UNKNOWN_COMMAND'],
  scopes: [],
  effect: 'read',
  idempotent: true,
  silent: true,
  exitCode: (d) => d.exit,
  handler: async (input, ctx) => {
    const registry = ctx.registry;
    if (!registry) throw new CliError('INTERNAL', 'watch needs the command registry');
    if (input.command.length === 0) {
      throw new CliError('USAGE_MISSING_ARGUMENT', 'watch needs a command to run', { hint: 'Example: initfinity watch -- check flows' });
    }
    if (!ctx.fs.watch) throw new CliError('USAGE_INVALID_VALUE', 'This file system cannot be watched');
    const inner = registry.list().find((c) => c.path.every((w, i) => input.command[i] === w));
    if (inner && (inner.silent || inner.path[0] === 'watch')) {
      throw new CliError('USAGE_INVALID_VALUE', `"${inner.path.join(' ')}" cannot run under watch`, { pointer: 'command' });
    }

    const config = (await findConfig(ctx.fs, ctx.cwd)).config;
    const dirs = (input.path.length ? input.path : [config.flows ?? '.']).map((p) => path.resolve(ctx.cwd, p));
    const write = ctx.stdio?.write ?? ctx.log;
    const machine = ctx.machine ?? true;

    let dirty = false;
    let wake: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChange = (file: string) => {
      if (IGNORED.test(file)) return;
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(() => wake?.(), input.debounce);
    };
    const stops = dirs.map((d) => ctx.fs.watch!(d, onChange));
    const onAbort = () => wake?.();
    ctx.signal?.addEventListener('abort', onAbort);

    let runs = 0;
    let exit = 0;
    try {
      while (!ctx.signal?.aborted) {
        dirty = false;
        runs++;
        const { envelope, command, exit: code } = await registry.run(input.command, ctx);
        exit = code;
        if (machine) write(JSON.stringify({ run: runs, exit: code, envelope }));
        else {
          if (input.clear) write('\x1b[2J\x1b[H');
          write(`[run ${runs}] initfinity ${input.command.join(' ')}`);
          if (envelope.ok) write(command?.render ? command.render(envelope.data, ctx) : JSON.stringify(envelope.data));
          else {
            const e = envelope.error as { code: string; message: string; hint?: string };
            write(`error[${e.code}]: ${e.message}${e.hint ? `\n  ${e.hint}` : ''}`);
          }
        }
        if (input.runs !== undefined && runs >= input.runs) break;
        if (!dirty) await new Promise<void>((resolve) => (wake = resolve));
        wake = undefined;
      }
    } finally {
      clearTimeout(timer);
      ctx.signal?.removeEventListener('abort', onAbort);
      for (const stop of stops) stop();
    }
    return { runs, exit };
  },
});
