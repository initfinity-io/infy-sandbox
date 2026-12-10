// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';
import type { FileSystem } from '../fs.js';

const MARK = '# initfinity-hook';
const ATTR_BEGIN = '# initfinity:begin';
const ATTR_END = '# initfinity:end';

export const HOOK = `#!/bin/sh
${MARK} (installed by \`initfinity git setup\`; remove with \`initfinity git setup --uninstall\`)
# Checks staged flow files. Dependency-free: needs only git and the initfinity command.
command -v initfinity >/dev/null 2>&1 || { echo "initfinity not found; skipping flow checks" >&2; exit 0; }
files=$(git diff --cached --name-only --diff-filter=ACM | grep -E '\\.(fdl|flow|flob)$')
[ -z "$files" ] && exit 0
fdl=$(printf '%s\\n' "$files" | grep -E '\\.fdl$')
status=0
if [ -n "$fdl" ]; then
  printf '%s\\n' "$fdl" | xargs initfinity format --check --text || status=1
fi
printf '%s\\n' "$files" | xargs initfinity check --text || status=1
[ "$status" -ne 0 ] && echo "Flow checks failed. Run: initfinity format && initfinity check" >&2
exit $status
`;

const ATTRIBUTES = `${ATTR_BEGIN}
*.fdl text eol=lf merge=initfinity diff=initfinity
*.flow merge=initfinity diff=initfinity
*.flob -text merge=initfinity diff=initfinity
${ATTR_END}
`;

/** Added to the repository's .git/config: git reads drivers and diff filters from config, not from .gitattributes. */
export const CONFIG_BLOCK = `${ATTR_BEGIN}
[merge "initfinity"]
\tname = Initfinity flows (merged by node and edge)
\tdriver = initfinity git merge-driver %O %A %B --path %P --marker-size %L --text
[diff "initfinity"]
\ttextconv = initfinity git textconv --text
${ATTR_END}
`;

/** Finds the hooks directory, following `.git` files used by worktrees and submodules. */
export async function findHooksDir(fs: FileSystem, cwd: string): Promise<{ root: string; hooks: string; config: string } | undefined> {
  let dir = path.resolve(cwd);
  for (;;) {
    const dotgit = path.join(dir, '.git');
    if (await fs.isDirectory(dotgit)) return { root: dir, hooks: path.join(dotgit, 'hooks'), config: path.join(dotgit, 'config') };
    if (await fs.exists(dotgit)) {
      const m = /^gitdir:\s*(.+)$/m.exec(await fs.readText(dotgit));
      if (m) {
        const gitdir = path.resolve(dir, m[1].trim());
        const common = path.join(gitdir, 'commondir');
        const base = (await fs.exists(common)) ? path.resolve(gitdir, (await fs.readText(common)).trim()) : gitdir;
        return { root: dir, hooks: path.join(base, 'hooks'), config: path.join(base, 'config') };
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export default defineCommand({
  path: ['git', 'setup'],
  summary: 'Install a pre-commit hook that checks staged flows',
  description:
    'Writes .git/hooks/pre-commit (format --check and check on staged flow files), adds line-ending rules and the merge and diff settings to .gitattributes, and registers the merge driver and diff filter in .git/config. With them, git merges .fdl and .flow files by node and edge and shows a diff without layout noise. An existing hook that was not installed by this command is never overwritten, nor is a merge driver of the same name you defined yourself.',
  examples: [{ cmd: 'initfinity git setup --dry-run', why: 'See what would change' }],
  input: z.object({
    uninstall: z.boolean().default(false).meta({ description: 'Remove the hook and the .gitattributes block' }),
    'dry-run': z.boolean().default(false).meta({ description: 'Report only' }),
  }),
  output: z.object({
    hook: z.string(),
    hookStatus: z.enum(['installed', 'updated', 'unchanged', 'removed', 'absent']),
    attributesStatus: z.enum(['installed', 'updated', 'unchanged', 'removed', 'absent']),
    configStatus: z.enum(['installed', 'updated', 'unchanged', 'removed', 'absent']),
    dryRun: z.boolean(),
  }),
  errors: ['NOT_FOUND', 'CONFLICT'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const loc = await findHooksDir(ctx.fs, ctx.cwd);
    if (!loc) throw new CliError('NOT_FOUND', 'Not inside a git repository', { hint: 'Run `git init` first.' });
    const dry = input['dry-run'];
    const hookFile = path.join(loc.hooks, 'pre-commit');
    const attrFile = path.join(loc.root, '.gitattributes');
    const configFile = loc.config;

    const hookExisting = (await ctx.fs.exists(hookFile)) ? await ctx.fs.readText(hookFile) : undefined;
    if (hookExisting !== undefined && !hookExisting.includes(MARK)) {
      throw new CliError('CONFLICT', `${path.relative(loc.root, hookFile)} already exists and was not installed by initfinity`, {
        pointer: hookFile,
        hint: 'Add `initfinity format --check` and `initfinity check` to your existing hook (or hook manager) yourself.',
      });
    }
    const configExisting = (await ctx.fs.exists(configFile)) ? await ctx.fs.readText(configFile) : undefined;
    const configBlock = new RegExp(`${ATTR_BEGIN}[\\s\\S]*?${ATTR_END}\\n?`);
    if (configExisting !== undefined && /\[merge\s+"initfinity"\]/.test(configExisting.replace(configBlock, ''))) {
      throw new CliError('CONFLICT', `${path.relative(loc.root, configFile)} already defines a merge driver named "initfinity" that this command did not write`, {
        pointer: configFile,
        hint: 'Remove that section, or point it at `initfinity git merge-driver %O %A %B --path %P --marker-size %L`.',
      });
    }
    const attrExisting = (await ctx.fs.exists(attrFile)) ? await ctx.fs.readText(attrFile) : undefined;
    const block = new RegExp(`${ATTR_BEGIN}[\\s\\S]*?${ATTR_END}\\n?`);

    let hookStatus: 'installed' | 'updated' | 'unchanged' | 'removed' | 'absent';
    let attributesStatus: typeof hookStatus;
    let configStatus: typeof hookStatus;

    if (input.uninstall) {
      hookStatus = hookExisting === undefined ? 'absent' : 'removed';
      if (hookExisting !== undefined && !dry) await ctx.fs.writeFile(hookFile, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      const has = attrExisting !== undefined && block.test(attrExisting);
      attributesStatus = has ? 'removed' : 'absent';
      if (has && !dry) await ctx.fs.writeFile(attrFile, attrExisting!.replace(block, ''));
      const hasConfig = configExisting !== undefined && configBlock.test(configExisting);
      configStatus = hasConfig ? 'removed' : 'absent';
      if (hasConfig && !dry) await ctx.fs.writeFile(configFile, configExisting!.replace(configBlock, ''));
    } else {
      hookStatus = hookExisting === undefined ? 'installed' : hookExisting === HOOK ? 'unchanged' : 'updated';
      if (hookStatus !== 'unchanged' && !dry) await ctx.fs.writeFile(hookFile, HOOK, { mode: 0o755 });
      const next = attrExisting === undefined ? ATTRIBUTES : block.test(attrExisting) ? attrExisting.replace(block, ATTRIBUTES) : attrExisting.replace(/\n*$/, '\n') + ATTRIBUTES;
      attributesStatus = attrExisting === undefined ? 'installed' : next === attrExisting ? 'unchanged' : 'updated';
      if (attributesStatus !== 'unchanged' && !dry) await ctx.fs.writeFile(attrFile, next);
      const nextConfig =
        configExisting === undefined ? CONFIG_BLOCK : configBlock.test(configExisting) ? configExisting.replace(configBlock, CONFIG_BLOCK) : configExisting.replace(/\n*$/, '\n') + CONFIG_BLOCK;
      configStatus = configExisting === undefined ? 'installed' : nextConfig === configExisting ? 'unchanged' : configBlock.test(configExisting) ? 'updated' : 'installed';
      if (configStatus !== 'unchanged' && !dry) await ctx.fs.writeFile(configFile, nextConfig);
    }
    return { hook: path.relative(ctx.cwd, hookFile) || hookFile, hookStatus, attributesStatus, configStatus, dryRun: dry };
  },
  render: (d) => `pre-commit hook: ${d.hookStatus} (${d.hook})\n.gitattributes: ${d.attributesStatus}\n.git/config (merge driver, diff filter): ${d.configStatus}${d.dryRun ? '\n(dry run; nothing written)' : ''}`,
});
