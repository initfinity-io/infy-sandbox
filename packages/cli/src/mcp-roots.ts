// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The most client roots read; a client that lists more is not describing a project. */
const MAX_CLIENT_ROOTS = 64;

/**
 * The folders from a client's `roots/list` answer that a server started with `--roots-from-client` may use.
 * Only local `file:` URIs count. The file system root, the home directory and any folder that contains the
 * home directory are dropped: a client that declares `/` or `~` is not naming a project, and honouring it
 * would hand the agent `~/.ssh` and every other secret on the disk.
 */
export function clientRootPaths(roots: unknown, home?: string): string[] {
  if (!Array.isArray(roots)) return [];
  const homeDir = home ? path.resolve(home) : undefined;
  const out: string[] = [];
  for (const entry of roots.slice(0, MAX_CLIENT_ROOTS)) {
    const uri = (entry as { uri?: unknown } | null)?.uri;
    if (typeof uri !== 'string') continue;
    let p: string;
    try {
      const url = new URL(uri);
      if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost')) continue;
      p = path.resolve(fileURLToPath(url));
    } catch {
      continue;
    }
    if (!path.isAbsolute(p) || path.parse(p).root === p) continue;
    if (homeDir) {
      const rel = path.relative(p, homeDir);
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) continue; // p is the home directory or contains it
    }
    if (!out.includes(p)) out.push(p);
  }
  return out;
}
