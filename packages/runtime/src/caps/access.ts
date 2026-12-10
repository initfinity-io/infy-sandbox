// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Permissions } from '../plan/index.js';
import { CapError } from './errors.js';

// Windows paths take either separator. Elsewhere a backslash is part of a file name, so it only separates under a drive or UNC root.
const WINDOWS_ROOT = /^(?:[A-Za-z]:|\\\\)/;
const slashes = (s: string): string => s.replace(/\\/g, '/');
const within = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`);
const under = (path: string, roots: string[]): boolean => roots.some((r) => r === '*' || (WINDOWS_ROOT.test(r) ? within(slashes(path), slashes(r)) : within(path, r)));
const deny = (what: string, grant: string): never => { throw new CapError('permission-denied', `${what} is not allowed.`, grant); };

/** Call-time checks for what `needs` could not make knowable at compile time. */
export interface Access {
  fs(path: string, mode: 'read' | 'write'): void;
  env(name: string): void;
  exec(): void;
  code(): void;
  cap(name: string): void;
}

export function createAccess(p: Permissions): Access {
  return {
    fs(path, mode) {
      if (path.split(/[\\/]/).includes('..')) deny(`Path ${path}`, 'fs');
      if (p.fs === false || !under(path, p.fs[mode])) deny(`${mode === 'read' ? 'Reading' : 'Writing'} ${path}`, 'fs');
    },
    env(name) { if (p.env === false || !(p.env.includes('*') || p.env.includes(name))) deny(`Reading the environment variable ${name}`, 'env'); },
    exec() { if (!p.exec) deny('Starting a subprocess', 'exec'); },
    code() { if (!p.code) deny('Running untrusted code', 'code'); },
    cap(name) { if (!p.caps.includes(name)) deny(`The host capability ${name}`, `cap:${name}`); },
  };
}
