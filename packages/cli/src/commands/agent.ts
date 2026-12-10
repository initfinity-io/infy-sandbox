// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { z } from 'zod/v4';
import { agentsSection, cursorRule, mergeSection, skillMd, skillReferences } from '../agent-content.js';
import { findConfig } from '../config.js';
import { defineCommand } from '../define.js';
import { buildDocs } from '../docs.js';

const fileResult = z.object({
  path: z.string(),
  status: z.enum(['created', 'updated', 'unchanged', 'differs']),
  /** New content, shown only for --dry-run and for files that differ and were not updated. */
  preview: z.string().optional(),
});

const TARGETS = ['auto', 'all', 'agents', 'claude', 'cursor', 'copilot'] as const;

export default defineCommand({
  path: ['agent', 'install'],
  summary: 'Write agent instructions (AGENTS.md, a Claude skill, Cursor rules, Copilot instructions) into this project',
  description:
    'AGENTS.md (read by Codex and most other agents) and the Copilot file get a section between markers, so your own text is never touched. The Claude skill (with reference pages) and the Cursor rule are whole files that are rewritten only with --update; without it a changed file is reported as "differs" and left alone. Without --target the "agent.targets" list in initfinity.json is used; otherwise the default "auto" writes AGENTS.md and the Claude skill, plus the Cursor rule when .cursor/ exists and the Copilot file when .github/copilot-instructions.md exists; "all" writes every target.',
  examples: [
    { cmd: 'initfinity agent install --dry-run', why: 'Preview what would be written' },
    { cmd: 'initfinity agent install --target cursor', why: 'Add the Cursor rule (.cursor/rules/initfinity.mdc)' },
  ],
  input: z.object({
    target: z.enum(TARGETS).optional().meta({ description: 'Which files to write (default: "agent.targets" in initfinity.json, else auto)' }),
    update: z.boolean().default(false).meta({ description: 'Overwrite generated files (skill, references, Cursor rule) when they differ' }),
    'dry-run': z.boolean().default(false).meta({ description: 'Show the content, write nothing' }),
  }),
  output: z.object({ files: z.array(fileResult), dryRun: z.boolean() }),
  errors: [],
  scopes: [],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const cmds = ctx.registry?.list() ?? [];
    const files: z.infer<typeof fileResult>[] = [];
    const dry = input['dry-run'];
    const abs = (rel: string) => path.resolve(ctx.cwd, rel);
    const read = async (rel: string) => ((await ctx.fs.exists(abs(rel))) ? await ctx.fs.readText(abs(rel)) : undefined);

    const want = new Set<string>();
    const configured = input.target ? undefined : (await findConfig(ctx.fs, ctx.cwd)).config.agent?.targets;
    const target = input.target ?? 'auto';
    if (configured) configured.forEach((t) => want.add(t));
    else if (target === 'all') ['agents', 'claude', 'cursor', 'copilot'].forEach((t) => want.add(t));
    else if (target === 'auto') {
      want.add('agents');
      want.add('claude');
      if (await ctx.fs.exists(abs('.cursor'))) want.add('cursor');
      if (await ctx.fs.exists(abs('.github/copilot-instructions.md'))) want.add('copilot');
    } else want.add(target);

    /** A Markdown file shared with people: only the marked section is ours. */
    const section = async (rel: string) => {
      const merged = mergeSection(await read(rel), agentsSection());
      if (merged.state === 'unchanged') return void files.push({ path: rel, status: 'unchanged' });
      if (!dry) await ctx.fs.writeFile(abs(rel), merged.text);
      files.push({ path: rel, status: merged.state === 'created' ? 'created' : 'updated', ...(dry ? { preview: merged.text } : {}) });
    };
    /** A file that is entirely generated: written when new, rewritten only on request. */
    const owned = async (rel: string, next: string) => {
      const existing = await read(rel);
      if (existing === undefined) {
        if (!dry) await ctx.fs.writeFile(abs(rel), next);
        files.push({ path: rel, status: 'created', ...(dry ? { preview: next } : {}) });
      } else if (existing === next) files.push({ path: rel, status: 'unchanged' });
      else if (input.update && !dry) {
        await ctx.fs.writeFile(abs(rel), next);
        files.push({ path: rel, status: 'updated' });
      } else files.push({ path: rel, status: 'differs', preview: next });
    };

    if (want.has('agents')) await section('AGENTS.md');
    if (want.has('claude')) {
      await owned('.claude/skills/initfinity/SKILL.md', skillMd(cmds));
      for (const r of skillReferences(buildDocs(ctx))) await owned(`.claude/skills/initfinity/references/${r.file}`, r.content);
    }
    if (want.has('cursor')) await owned('.cursor/rules/initfinity.mdc', cursorRule());
    if (want.has('copilot')) await section('.github/copilot-instructions.md');
    return { files, dryRun: dry };
  },
  render: (d) => d.files.map((f) => `${f.status.padEnd(9)} ${f.path}${f.status === 'differs' ? '  (re-run with --update to overwrite)' : ''}`).join('\n'),
});
