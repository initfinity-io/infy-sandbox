// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import type { CommandContext } from './define.js';

/** The toolchain's file door over the CLI's: paths are relative to the working directory. */
export function projectFs(ctx: CommandContext): { read(p: string): Promise<string | undefined>; write(p: string, text: string): Promise<void> } {
  const abs = (p: string) => path.resolve(ctx.cwd, p);
  return {
    read: async (p) => ((await ctx.fs.exists(abs(p))) ? ctx.fs.readText(abs(p)) : undefined),
    write: (p, text) => ctx.fs.writeFile(abs(p), text),
  };
}
