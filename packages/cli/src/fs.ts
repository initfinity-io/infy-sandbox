// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { watch as fsWatch } from 'node:fs';
import { chmod, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface DirEntry {
  name: string;
  isDirectory: boolean;
}

/** The only door handlers use to touch files, so tests and the MCP server can swap it. */
export interface FileSystem {
  readFile(file: string): Promise<Uint8Array>;
  readText(file: string): Promise<string>;
  writeFile(file: string, data: string | Uint8Array, options?: { mode?: number }): Promise<void>;
  exists(file: string): Promise<boolean>;
  isDirectory(file: string): Promise<boolean>;
  readdir(dir: string): Promise<DirEntry[]>;
  /** Resolves symbolic links; absent on file systems that have none (memory). Throws when the path does not exist. */
  realpath?(file: string): Promise<string>;
  /** Calls `onChange` with the absolute path of a changed file under `dir`. Returns a function that stops watching. */
  watch?(dir: string, onChange: (file: string) => void): () => void;
}

export function nodeFs(): FileSystem {
  return {
    readFile: async (f) => new Uint8Array(await readFile(f)),
    readText: (f) => readFile(f, 'utf8'),
    writeFile: async (f, data, options) => {
      await mkdir(path.dirname(f), { recursive: true });
      // Create with the mode so a secret is never readable between write and chmod; chmod covers an existing file.
      await writeFile(f, data, options?.mode !== undefined ? { mode: options.mode } : undefined);
      if (options?.mode !== undefined) await chmod(f, options.mode);
    },
    exists: async (f) => stat(f).then(() => true, () => false),
    isDirectory: async (f) => stat(f).then((s) => s.isDirectory(), () => false),
    readdir: async (d) => (await readdir(d, { withFileTypes: true })).map((e) => ({ name: e.name, isDirectory: e.isDirectory() })),
    realpath: (f) => realpath(f),
    watch: (dir, onChange) => {
      const listener = (_event: string, name: string | Buffer | null) => onChange(name ? path.join(dir, String(name)) : dir);
      let w;
      try {
        w = fsWatch(dir, { recursive: true }, listener);
      } catch {
        w = fsWatch(dir, listener); // platforms without recursive watching see the top level only
      }
      return () => w.close();
    },
  };
}

/** In-memory file system for tests and for running command examples without touching disk. */
export function memoryFs(initial: Record<string, string | Uint8Array> = {}): FileSystem & { files: Map<string, Uint8Array>; modes: Map<string, number> } {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const files = new Map<string, Uint8Array>();
  const modes = new Map<string, number>();
  // Keys are POSIX paths. On Windows the commands resolve to `D:\\work\\x`, which is the same file as `/work/x`.
  const norm = (f: string) => path.posix.normalize(path.sep === '\\' ? f.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '') : f);
  for (const [k, v] of Object.entries(initial)) files.set(norm(k), typeof v === 'string' ? enc.encode(v) : v);

  const dirChildren = (dir: string): DirEntry[] => {
    const prefix = norm(dir).replace(/\/$/, '') + '/';
    const seen = new Map<string, boolean>();
    for (const key of files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash === -1) seen.set(rest, false);
      else seen.set(rest.slice(0, slash), true);
    }
    return [...seen].map(([name, isDirectory]) => ({ name, isDirectory }));
  };
  const watchers = new Set<{ dir: string; onChange: (file: string) => void }>();
  const notify = (file: string) => {
    // Handed out in the platform's own form, as the disk watcher does.
    for (const w of watchers) if (file.startsWith(w.dir.replace(/\/$/, '') + '/')) w.onChange(path.resolve(file));
  };
  const notFound = (f: string) => Object.assign(new Error(`ENOENT: no such file or directory, open '${f}'`), { code: 'ENOENT' });

  return {
    files,
    modes,
    readFile: async (f) => {
      const v = files.get(norm(f));
      if (!v) throw notFound(f);
      return v;
    },
    readText: async (f) => {
      const v = files.get(norm(f));
      if (!v) throw notFound(f);
      return dec.decode(v);
    },
    writeFile: async (f, data, options) => {
      files.set(norm(f), typeof data === 'string' ? enc.encode(data) : data);
      if (options?.mode !== undefined) modes.set(norm(f), options.mode);
      notify(norm(f));
    },
    watch: (dir, onChange) => {
      const w = { dir: norm(dir), onChange };
      watchers.add(w);
      return () => void watchers.delete(w);
    },
    exists: async (f) => files.has(norm(f)) || dirChildren(f).length > 0,
    isDirectory: async (f) => !files.has(norm(f)) && dirChildren(f).length > 0,
    readdir: async (d) => {
      const c = dirChildren(d);
      if (c.length === 0) throw notFound(d);
      return c;
    },
  };
}
