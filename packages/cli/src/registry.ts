// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { describeInput, kebab, parseArgv, suggest } from './argv.js';
import { untrustedPaths, type AnyCommand, type CommandContext } from './define.js';
import { CliError, ERROR_TABLE, type ErrorCode } from './errors.js';

export type Envelope<T = unknown> =
  | { ok: true; data: T; untrusted?: readonly string[] }
  | { ok: false; error: ReturnType<CliError['toJSON']> };

/** A command known by path and summary only; its module (and schemas) load when it first runs. */
export interface LazyCommand {
  path: readonly string[];
  summary: string;
  load: () => Promise<AnyCommand>;
  /** The command inspects the whole registry (completion, docs, MCP...), so every command is loaded first. */
  all?: boolean;
}

const startsWith = (path: readonly string[], argv: readonly string[]) => path.length <= argv.length && path.every((w, i) => argv[i] === w);

export class Registry {
  private readonly commands: AnyCommand[] = [];
  private lazy: LazyCommand[] = [];

  register(...defs: AnyCommand[]): this {
    for (const def of defs) {
      const key = def.path.join(' ');
      if (this.commands.some((c) => c.path.join(' ') === key)) throw new Error(`Duplicate command: ${key}`);
      for (const code of def.errors) {
        if (!(code in ERROR_TABLE)) throw new Error(`Command ${key} lists unregistered error code ${String(code)}`);
      }
      this.commands.push(def);
    }
    return this;
  }

  registerLazy(...stubs: LazyCommand[]): this {
    for (const stub of stubs) {
      const key = stub.path.join(' ');
      if (this.lazy.some((c) => c.path.join(' ') === key) || this.commands.some((c) => c.path.join(' ') === key)) throw new Error(`Duplicate command: ${key}`);
      this.lazy.push(stub);
    }
    return this;
  }

  /** Loads the command argv selects, or every command when it is one that inspects the registry. */
  async load(argv: readonly string[]): Promise<void> {
    let best: LazyCommand | undefined;
    for (const c of this.lazy) if (startsWith(c.path, argv) && (!best || c.path.length > best.path.length)) best = c;
    if (!best) return;
    const loadedLonger = this.commands.some((c) => startsWith(c.path, argv) && c.path.length >= best.path.length);
    if (loadedLonger) return;
    if (best.all) await this.ready();
    else await this.materialize(best);
  }

  /** Loads every lazy command. After this `list()` is complete. */
  async ready(): Promise<void> {
    for (const stub of [...this.lazy]) await this.materialize(stub);
  }

  private async materialize(stub: LazyCommand): Promise<void> {
    if (!this.lazy.includes(stub)) return;
    const def = await stub.load();
    this.lazy = this.lazy.filter((s) => s !== stub);
    this.register(def);
  }

  /** Path and summary of every command, loaded or not, for the top-level help. */
  summaries(): Array<{ path: readonly string[]; summary: string }> {
    return [...this.commands, ...this.lazy].sort((a, b) => a.path.join(' ').localeCompare(b.path.join(' ')));
  }

  list(): readonly AnyCommand[] {
    return [...this.commands].sort((a, b) => a.path.join(' ').localeCompare(b.path.join(' ')));
  }

  /** Picks the command whose path is the longest prefix of `argv`; the remaining tokens are its arguments. */
  resolve(argv: readonly string[]): { command: AnyCommand; rest: string[] } {
    let best: AnyCommand | undefined;
    for (const c of this.commands) {
      if (c.path.length <= argv.length && c.path.every((w, i) => argv[i] === w) && (!best || c.path.length > best.path.length)) {
        best = c;
      }
    }
    if (best) return { command: best, rest: argv.slice(best.path.length) };

    const word = argv.find((t) => !t.startsWith('-')) ?? '';
    const firstWords = [...new Set(this.summaries().map((c) => c.path[0]))];
    const guess = word ? suggest(word, firstWords) : undefined;
    throw new CliError('USAGE_UNKNOWN_COMMAND', word ? `Unknown command "${word}"` : 'No command given', {
      pointer: word || undefined,
      hint: guess ? `Did you mean "${guess}"?` : undefined,
    });
  }

  /** Parses argv, runs the command and wraps the result in the one envelope used for success and failure. */
  async run(argv: readonly string[], ctx: CommandContext): Promise<{ envelope: Envelope; command?: AnyCommand; exit: number }> {
    let command: AnyCommand | undefined;
    try {
      await this.load(argv);
      const resolved = this.resolve(argv);
      command = resolved.command;
      return await this.execute(command, parseArgv(command.input, resolved.rest), ctx);
    } catch (err) {
      return this.failure(err, command);
    }
  }

  /** Runs a command with already-structured input (MCP, tests). Input is validated against the command's schema. */
  async runStructured(command: AnyCommand, raw: unknown, ctx: CommandContext): Promise<{ envelope: Envelope; command?: AnyCommand; exit: number }> {
    const parsed = command.input.safeParse(raw ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return this.failure(new CliError('USAGE_INVALID_VALUE', `${issue.path.join('.') || 'input'}: ${issue.message}`, { pointer: issue.path.join('.') || undefined }), command);
    }
    try {
      return await this.execute(command, parsed.data, ctx);
    } catch (err) {
      return this.failure(err, command);
    }
  }

  private async execute(command: AnyCommand, input: unknown, ctx: CommandContext) {
    const data = await command.handler(input, { ...ctx, registry: this });
    const parsed = command.output.safeParse(data);
    if (!parsed.success) {
      throw new CliError('INTERNAL', `Command ${command.path.join(' ')} returned data that does not match its output schema`, {
        pointer: parsed.error.issues[0]?.path.join('.') || undefined,
      });
    }
    const untrusted = untrustedPaths(command, parsed.data);
    return { envelope: { ok: true, data: parsed.data, ...(untrusted.length ? { untrusted } : {}) } as Envelope, command, exit: command.exitCode?.(parsed.data) ?? 0 };
  }

  private failure(err: unknown, command?: AnyCommand) {
    const error = err instanceof CliError ? err : new CliError('INTERNAL', err instanceof Error ? err.message : String(err), { cause: err });
    return { envelope: { ok: false, error: error.toJSON() } as Envelope, command, exit: error.exit };
  }

  /** Exit code for an envelope. */
  static exitCode(envelope: Envelope): number {
    return envelope.ok ? 0 : ERROR_TABLE[envelope.error.code as ErrorCode]?.exit ?? 1;
  }

  // ---- Adapters generated from the same definitions ----

  helpFor(command: AnyCommand, bin = 'initfinity'): string {
    const props = describeInput(command.input);
    const positionals = props.filter((p) => p.positional);
    const flags = props.filter((p) => !p.positional && !p.hidden);
    const usage = [bin, ...command.path, ...positionals.map((p) => (p.required ? `<${p.name}>` : `[${p.name}${p.kind === 'array' ? '...' : ''}]`)), flags.length ? '[options]' : '']
      .filter(Boolean)
      .join(' ');
    const lines = [command.summary, '', `Usage: ${usage}`];
    if (command.description) lines.push('', command.description);
    if (positionals.length) {
      lines.push('', 'Arguments:');
      for (const p of positionals) lines.push(`  ${p.name.padEnd(18)}${p.description ?? ''}`.trimEnd());
    }
    if (flags.length) {
      lines.push('', 'Options:');
      for (const f of flags) {
        const name = `${f.alias ? `-${f.alias}, ` : ''}--${f.kind === 'boolean' && f.defaultValue === true ? 'no-' : ''}${kebab(f.name)}${f.kind === 'boolean' ? '' : f.enumValues ? ` <${f.enumValues.join('|')}>` : ` <${f.kind === 'array' ? f.itemKind : f.kind}>`}`;
        const dflt = f.hasDefault && f.defaultValue !== undefined && f.defaultValue !== false ? ` (default: ${JSON.stringify(f.defaultValue)})` : '';
        lines.push(`  ${name.padEnd(30)}${(f.description ?? '') + dflt}`.trimEnd());
      }
    }
    if (command.examples.length) {
      lines.push('', 'Examples:');
      for (const e of command.examples) lines.push(`  ${e.cmd}`, `      ${e.why}`);
    }
    lines.push('', `Exit codes: 0 ok; ${[...new Set(command.errors.map((c) => ERROR_TABLE[c].exit))].sort().join(', ') || '1'} on the errors listed in the docs.`);
    return lines.join('\n') + '\n';
  }

  helpTop(bin = 'initfinity'): string {
    const lines = [`Usage: ${bin} <command> [options]`, '', 'Commands:'];
    for (const c of this.summaries()) lines.push(`  ${c.path.join(' ').padEnd(22)}${c.summary}`);
    lines.push('', `Run \`${bin} <command> --help\` for the options of a command.`);
    return lines.join('\n') + '\n';
  }

  /** Tool list for the MCP server, derived from the same definitions. */
  toMcpTools(): Array<{
    name: string;
    description: string;
    inputSchema: unknown;
    outputSchema: unknown;
    annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean };
  }> {
    return this.list().map((c) => ({
      name: c.path.join('_'),
      description: c.summary,
      inputSchema: z.toJSONSchema(c.input, { io: 'input', unrepresentable: 'any' }),
      outputSchema: z.toJSONSchema(c.output, { unrepresentable: 'any' }),
      annotations: {
        readOnlyHint: c.effect === 'read',
        destructiveHint: c.effect === 'destructive',
        idempotentHint: c.idempotent,
      },
    }));
  }

  /** Markdown reference for the docs site and `llms.txt`. */
  toMarkdown(bin = 'initfinity'): string {
    const out = ['# Command reference', ''];
    for (const c of this.list()) {
      out.push(`## ${bin} ${c.path.join(' ')}`, '', c.summary, '', '```text', this.helpFor(c, bin).trimEnd(), '```', '');
    }
    return out.join('\n');
  }
}
