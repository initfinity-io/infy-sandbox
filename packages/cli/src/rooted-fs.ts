// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { CliError } from './errors.js';
import type { FileSystem } from './fs.js';

/**
 * A file system that only reaches inside the given folders. The MCP server hands it to every tool, so an
 * agent that is talked into `../../.ssh/config` (or a symbolic link that points there) gets a refusal, not
 * the file. Reads and writes outside throw; `exists` and `isDirectory` answer false, so a search that walks
 * up from the working directory for a config file stops at the edge instead of failing.
 */
export function rootedFs(base: FileSystem, roots: readonly string[] | (() => readonly string[]), cwd: string): FileSystem {
  // A function lets the allowed folders change while the server runs (folders a client declares after it connects).
  const current = () => (typeof roots === 'function' ? roots() : roots).map((r) => path.resolve(cwd, r));

  /** The real location of a path that may not exist yet: the real folder of its nearest existing ancestor plus the rest. */
  async function real(file: string): Promise<string> {
    if (!base.realpath) return file;
    let rest = '';
    let head = file;
    for (;;) {
      try {
        return path.join(await base.realpath(head), rest);
      } catch {
        const parent = path.dirname(head);
        if (parent === head) return file;
        rest = path.join(path.basename(head), rest);
        head = parent;
      }
    }
  }

  const within = (file: string, root: string) => file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

  async function allowed(file: string): Promise<boolean> {
    const abs = path.resolve(cwd, file);
    const resolvedRoots = current();
    if (!resolvedRoots.some((r) => within(abs, r))) return false;
    if (!base.realpath) return true;
    const actual = await real(abs);
    for (const r of resolvedRoots) if (within(actual, await real(r))) return true;
    return false;
  }

  async function check(file: string): Promise<void> {
    if (await allowed(file)) return;
    throw new CliError('USAGE_INVALID_VALUE', `${file} is outside the folders this MCP server may use`, {
      hint: 'Start the server with `initfinity mcp --root <dir>` to allow another folder, or use a path inside the project.',
      pointer: file,
    });
  }

  const abs = (f: string) => path.resolve(cwd, f);
  return {
    readFile: async (f) => (await check(f), base.readFile(abs(f))),
    readText: async (f) => (await check(f), base.readText(abs(f))),
    writeFile: async (f, data, options) => (await check(f), base.writeFile(abs(f), data, options)),
    exists: async (f) => ((await allowed(f)) ? base.exists(abs(f)) : false),
    isDirectory: async (f) => ((await allowed(f)) ? base.isDirectory(abs(f)) : false),
    readdir: async (d) => (await check(d), base.readdir(abs(d))),
    ...(base.realpath ? { realpath: async (f: string) => (await check(f), base.realpath!(abs(f))) } : {}),
    ...(base.watch
      ? {
          watch: (dir: string, onChange: (file: string) => void) => {
            if (!current().some((r) => within(path.resolve(cwd, dir), r))) throw new CliError('USAGE_INVALID_VALUE', `${dir} is outside the folders this MCP server may use`, { pointer: dir });
            return base.watch!(abs(dir), onChange);
          },
        }
      : {}),
  };
}
