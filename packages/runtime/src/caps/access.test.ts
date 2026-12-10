// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import type { Permissions } from '../plan/index.js';
import { createAccess } from './access.js';

const access = (root: string) => createAccess({ fs: { read: [root], write: [root] } } as unknown as Permissions);
const allowed = (root: string, path: string) => {
  try { access(root).fs(path, 'read'); return true; } catch { return false; }
};

describe('file path permissions', () => {
  it('allows the folder and what is inside it', () => {
    expect(allowed('/data', '/data')).toBe(true);
    expect(allowed('/data', '/data/a.txt')).toBe(true);
    expect(allowed('/data', '/database/a.txt')).toBe(false);
    expect(allowed('/data', '/data/../etc/passwd')).toBe(false);
  });

  it('accepts either separator under a Windows root', () => {
    expect(allowed('C:\\work', 'C:\\work\\a.txt')).toBe(true);
    expect(allowed('C:\\work\\', 'C:/work/a.txt')).toBe(true);
    expect(allowed('\\\\server\\share', '\\\\server\\share\\a.txt')).toBe(true);
    expect(allowed('C:\\work', 'C:\\workshop\\a.txt')).toBe(false);
  });

  it('refuses to climb out with backslashes', () => {
    expect(allowed('C:\\work', 'C:\\work\\..\\secret')).toBe(false);
    expect(allowed('C:/work', 'C:/work/..\\..\\secret')).toBe(false);
  });

  it('keeps a backslash as part of a name elsewhere', () => {
    expect(allowed('/data', '/data\\a.txt')).toBe(false);
  });
});
