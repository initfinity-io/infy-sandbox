// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { topHelp } from './commands/manifest.js';
import { CLI_VERSION } from './version.js';
import type { CommandContext } from './define.js';
import { CliError } from './errors.js';
import { nodeFs } from './fs.js';
import type { Catalog } from '@initfinity/catalog';
import type { Registry } from './registry.js';

export interface MainIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
}

interface GlobalFlags {
  json: boolean;
  text: boolean;
  quiet: boolean;
  help: boolean;
  version: boolean;
  /** Named API target from `initfinity.json` (`--profile <name>`). */
  profile?: string;
  rest: string[];
}

/** Pulls the flags every command shares out of argv, honouring `--` as "everything after is an argument". */
export function splitGlobalFlags(argv: readonly string[]): GlobalFlags {
  const flags: GlobalFlags = { json: false, text: false, quiet: false, help: false, version: false, rest: [] };
  let afterDashes = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (afterDashes) flags.rest.push(token);
    else if (token === '--') {
      afterDashes = true;
      flags.rest.push(token);
    } else if (token === '--json') flags.json = true;
    else if (token === '--text') flags.text = true;
    else if (token === '--quiet' || token === '-q') flags.quiet = true;
    else if (token === '--help' || token === '-h') flags.help = true;
    else if (token === '--no-color') continue;
    else if (token === '--profile' && i + 1 < argv.length) flags.profile = argv[++i];
    else if (token.startsWith('--profile=')) flags.profile = token.slice('--profile='.length);
    else flags.rest.push(token);
  }
  if (flags.rest[0] === '--version') {
    flags.version = true;
    flags.rest.shift();
  }
  return flags;
}

export function defaultIo(): MainIo {
  // A reader that stops early (`initfinity check | head`) closes the pipe; that is not an error worth a stack trace.
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EPIPE') process.exit(process.exitCode ?? 0);
      throw err;
    });
  }
  return {
    stdout: (t) => void process.stdout.write(t),
    stderr: (t) => void process.stderr.write(t),
    isTTY: Boolean(process.stdout.isTTY),
    env: process.env,
    cwd: process.cwd(),
  };
}

export async function main(argv: readonly string[], io: MainIo = defaultIo(), injected?: Registry): Promise<number> {
  const flags = splitGlobalFlags(argv);
  const fs = nodeFs();
  let catalogPromise: Promise<Catalog> | undefined;
  const abort = new AbortController();
  const stop = () => abort.abort();
  const ctx: CommandContext = {
    log: (m) => {
      if (!flags.quiet) io.stderr(m.endsWith('\n') ? m : m + '\n');
    },
    env: io.env,
    cwd: io.cwd,
    fs,
    loadCatalog: () =>
      (catalogPromise ??= (async () => {
        const { loadProjectCatalog } = await import('./catalog.js');
        const { resolveApiUrl } = await import('./api.js');
        return loadProjectCatalog({ fs, env: io.env, cwd: io.cwd, fetch: ctx.fetch, signal: abort.signal, apiUrl: () => resolveApiUrl(ctx) });
      })()),
    confirm: async () => false,
    machine: flags.json || (!io.isTTY && !flags.text),
    signal: abort.signal,
    readSecret: async (prompt) => (await import('./secret-input.js')).readSecret({ input: process.stdin, write: (t) => void io.stderr(t) }, prompt),
    openUrl: async (url) => (await import('./launch.js')).launchUrl(url, io.env),
    fetch: (input, init) => fetch(input, init),
    install: (await import('./install.js')).currentInstallInfo(),
    credentials: (await import('./credentials.js')).createCredentialStore({ fs, env: io.env }),
    stdio: {
      lines: (async function* () {
        const { createInterface } = await import('node:readline');
        for await (const line of createInterface({ input: process.stdin })) yield line;
      })(),
      write: (line) => void io.stdout(line + '\n'),
      raw: { input: process.stdin, write: (text) => void io.stdout(text) },
    },
  };

  if (flags.version) {
    io.stdout(flags.json ? JSON.stringify({ ok: true, data: { version: CLI_VERSION } }) + '\n' : CLI_VERSION + '\n');
    return 0;
  }
  if (!injected && flags.rest.length === 0) {
    io.stdout(topHelp());
    return 0;
  }
  const registry = injected ?? (await import('./commands/lazy.js')).createLazyRegistry();
  if (flags.help || flags.rest.length === 0) {
    try {
      await registry.load(flags.rest);
      const { command } = registry.resolve(flags.rest);
      io.stdout(registry.helpFor(command));
    } catch (err) {
      if (flags.rest.length > 0 && err instanceof CliError) return emitError(io, flags.json, err);
      io.stdout(registry.helpTop());
    }
    return 0;
  }

  try {
    const { resolveProfile } = await import('./profile.js');
    ctx.profile = await resolveProfile({ fs, cwd: io.cwd, env: io.env, flag: flags.profile });
  } catch (err) {
    if (err instanceof CliError) return emitError(io, flags.json, err);
    throw err;
  }

  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const { envelope, command, exit } = await registry.run(flags.rest, ctx).finally(() => {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  });
  const machine = flags.json || (!io.isTTY && !flags.text);
  if (envelope.ok && command?.silent) return exit;
  if (envelope.ok) {
    if (machine || !command?.render) io.stdout(JSON.stringify(envelope) + '\n');
    else io.stdout(command.render(envelope.data, ctx) + '\n');
  } else if (machine) {
    io.stdout(JSON.stringify(envelope) + '\n');
  } else {
    io.stderr(humanError(envelope.error));
  }
  return exit;
}

function humanError(e: { code: string; message: string; hint?: string; docs?: string }): string {
  return `error[${e.code}]: ${e.message}\n${e.hint ? `  ${e.hint}\n` : ''}${e.docs ? `  ${e.docs}\n` : ''}`;
}

function emitError(io: MainIo, json: boolean, err: CliError): number {
  if (json || !io.isTTY) io.stdout(JSON.stringify({ ok: false, error: err.toJSON() }) + '\n');
  else io.stderr(humanError(err.toJSON()));
  return err.exit;
}
