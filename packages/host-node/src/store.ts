// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { appendFile, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logged } from '@initfinity/runtime';

/** One JSONL event log per run, so `--resume` can fold it back. */
export interface RunStore {
  append(runId: string, ev: Logged): Promise<void>;
  load(runId: string): Promise<Logged[]>;
  list(): Promise<string[]>;
}

const safe = (id: string) => { if (!/^[\w.-]+$/.test(id)) throw new Error(`Invalid run id ${id}.`); return id; };

/** The directory store also reports when a run last changed and can delete one, for `runs prune`. */
export interface FileRunStore extends RunStore {
  stat(runId: string): Promise<{ mtimeMs: number; bytes: number } | undefined>;
  remove(runId: string): Promise<void>;
}

export function fileRunStore(dir: string): FileRunStore {
  const file = (id: string) => join(dir, `${safe(id)}.jsonl`);
  return {
    async append(id, ev) {
      await mkdir(dir, { recursive: true });
      await appendFile(file(id), JSON.stringify(ev) + '\n');
    },
    async load(id) {
      let text: string;
      try { text = await readFile(file(id), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
      const lines = text.split('\n').filter(Boolean);
      const out: Logged[] = [];
      for (const [i, l] of lines.entries()) {
        try { out.push(JSON.parse(l) as Logged); } catch (e) { if (i === lines.length - 1) break; throw e; } // a torn last line from a crash is dropped
      }
      return out;
    },
    async stat(id) {
      try { const st = await stat(file(id)); return { mtimeMs: st.mtimeMs, bytes: st.size }; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw e; }
    },
    async remove(id) { await rm(file(id), { force: true }); },
    async list() {
      try { return (await readdir(dir)).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -6)).sort(); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
    },
  };
}
