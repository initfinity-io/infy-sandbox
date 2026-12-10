// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import type { FileSystem } from './fs.js';

/**
 * Where the CLI keeps its sign-in.
 *
 * Order of preference: the operating system's keychain (macOS `security`, Linux `secret-tool`), then a
 * private file. No native module is involved, so the single-file binaries stay portable. Windows and
 * machines without a usable keychain (CI, SSH, containers) use the file; on those, prefer the
 * `INITFINITY_TOKEN` environment variable, which is read first and never written anywhere.
 *
 * The secret never appears on a command line: both keychain tools receive it on stdin.
 */

export interface StoredCredential {
  token: string;
  /** ISO time the token stops working. */
  expiresAt: string;
  scopes: string[];
}

export type StoreKind = 'keychain' | 'file';

export interface CredentialStore {
  load(apiUrl: string): Promise<{ credential: StoredCredential; store: StoreKind } | null>;
  /** Saves the credential and says where it went. */
  save(apiUrl: string, credential: StoredCredential): Promise<StoreKind>;
  /** Removes it from every place it may be. True when something was removed. */
  remove(apiUrl: string): Promise<boolean>;
}

export interface RunResult {
  code: number;
  stdout: string;
}
/** Runs a program with optional stdin. Never rejects; a missing program or a timeout is a non-zero code. */
export type RunTool = (cmd: string, args: readonly string[], input?: string) => Promise<RunResult>;

export function nodeRun(timeoutMs = 5000): RunTool {
  return (cmd, args, input) =>
    new Promise((resolve) => {
      const child = execFile(cmd, [...args], { timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout) => {
        const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? ((err as unknown as { code: number }).code) : 1) : 0;
        resolve({ code, stdout: String(stdout ?? '') });
      });
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(input ?? '');
    });
}

const SERVICE = 'initfinity';

/** Keychain tools keep one string; JSON would need quoting in macOS `security -i`, so it is base64. */
const encode = (c: StoredCredential) => Buffer.from(JSON.stringify(c)).toString('base64');
function decode(raw: string): StoredCredential | null {
  try {
    const v = JSON.parse(Buffer.from(raw.trim(), 'base64').toString('utf8')) as Partial<StoredCredential>;
    return typeof v.token === 'string' && typeof v.expiresAt === 'string' && Array.isArray(v.scopes) ? (v as StoredCredential) : null;
  } catch {
    return null;
  }
}

interface Keychain {
  get(account: string): Promise<string | null>;
  set(account: string, secret: string): Promise<boolean>;
  del(account: string): Promise<boolean>;
}

/** `security -i` reads commands from stdin, which keeps the secret out of the process list. */
function macKeychain(run: RunTool): Keychain {
  const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  return {
    get: async (account) => {
      const r = await run('security', ['find-generic-password', '-s', SERVICE, '-a', account, '-w']);
      return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
    },
    set: async (account, secret) => (await run('security', ['-i'], `add-generic-password -U -s ${q(SERVICE)} -a ${q(account)} -w ${q(secret)}\n`)).code === 0,
    del: async (account) => (await run('security', ['delete-generic-password', '-s', SERVICE, '-a', account])).code === 0,
  };
}

function linuxKeychain(run: RunTool): Keychain {
  return {
    get: async (account) => {
      const r = await run('secret-tool', ['lookup', 'service', SERVICE, 'account', account]);
      return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
    },
    set: async (account, secret) => (await run('secret-tool', ['store', '--label', 'Initfinity CLI', 'service', SERVICE, 'account', account], secret)).code === 0,
    del: async (account) => (await run('secret-tool', ['clear', 'service', SERVICE, 'account', account])).code === 0,
  };
}

export function credentialsFile(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform, home = os.homedir()): string {
  const base =
    platform === 'win32'
      ? (env.APPDATA ?? path.join(home, 'AppData', 'Roaming'))
      : (env.XDG_CONFIG_HOME ?? path.join(home, '.config'));
  return path.join(base, 'initfinity', 'credentials.json');
}

export interface StoreOptions {
  fs: FileSystem;
  env: Readonly<Record<string, string | undefined>>;
  platform?: NodeJS.Platform;
  run?: RunTool;
  home?: string;
}

export function createCredentialStore(options: StoreOptions): CredentialStore {
  const platform = options.platform ?? process.platform;
  const run = options.run ?? nodeRun();
  const file = credentialsFile(options.env, platform, options.home);
  const useKeychain = options.env.INITFINITY_NO_KEYCHAIN !== '1';
  const keychain: Keychain | null = !useKeychain ? null : platform === 'darwin' ? macKeychain(run) : platform === 'linux' ? linuxKeychain(run) : null;

  const readFile = async (): Promise<Record<string, StoredCredential>> => {
    if (!(await options.fs.exists(file))) return {};
    try {
      const v = JSON.parse(await options.fs.readText(file)) as Record<string, unknown>;
      const out: Record<string, StoredCredential> = {};
      for (const [k, raw] of Object.entries(v)) {
        const c = raw as Partial<StoredCredential>;
        if (typeof c?.token === 'string' && typeof c.expiresAt === 'string' && Array.isArray(c.scopes)) out[k] = c as StoredCredential;
      }
      return out;
    } catch {
      return {};
    }
  };
  const writeFile = (all: Record<string, StoredCredential>) => options.fs.writeFile(file, JSON.stringify(all, null, 2) + '\n', { mode: 0o600 });

  return {
    async load(apiUrl) {
      if (keychain) {
        const raw = await keychain.get(apiUrl);
        const credential = raw ? decode(raw) : null;
        if (credential) return { credential, store: 'keychain' };
      }
      const fromFile = (await readFile())[apiUrl];
      return fromFile ? { credential: fromFile, store: 'file' } : null;
    },
    async save(apiUrl, credential) {
      if (keychain && (await keychain.set(apiUrl, encode(credential)))) {
        // Do not leave an older copy lying in the file.
        const all = await readFile();
        if (all[apiUrl]) {
          delete all[apiUrl];
          await writeFile(all);
        }
        return 'keychain';
      }
      const all = await readFile();
      all[apiUrl] = credential;
      await writeFile(all);
      return 'file';
    },
    async remove(apiUrl) {
      let removed = false;
      if (keychain && (await keychain.get(apiUrl))) removed = (await keychain.del(apiUrl)) || removed;
      const all = await readFile();
      if (all[apiUrl]) {
        delete all[apiUrl];
        await writeFile(all);
        removed = true;
      }
      return removed;
    },
  };
}
