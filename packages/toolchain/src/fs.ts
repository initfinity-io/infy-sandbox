// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC

/** The files a toolchain command reads and writes. A host supplies the real one; tests use `memoryFs`. */
export interface ProjectFs {
  read(path: string): Promise<string | undefined>;
  write(path: string, text: string): Promise<void>;
}

/** An in-memory file system that records every write, so a test can show a file was never touched. */
export function memoryFs(files: Record<string, string> = {}): ProjectFs & { files: Map<string, string>; writes: string[] } {
  const map = new Map(Object.entries(files));
  const writes: string[] = [];
  return { files: map, writes, read: async (p) => map.get(p), write: async (p, text) => { writes.push(p); map.set(p, text); } };
}
