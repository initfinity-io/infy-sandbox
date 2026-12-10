// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { decodeFlowFlob, FLOB_FLOW_VERSION, parseFlowFdl } from '@initfinity/fdl';
import type { CommandContext } from './define.js';
import { CliError } from './errors.js';
import { msg } from './run-messages.js';

/** Reads an `initfinity.flow/1` file written as JSON or FDL 1. Syntax errors in FDL are findings for `check`, so they stop the load here. */
export async function loadFlowV1(ctx: CommandContext, file: string): Promise<{ flow: { format?: string; triggers?: Array<{ id: string; kind: string; input?: Record<string, string> }> } & Record<string, unknown>; abs: string }> {
  const abs = path.resolve(ctx.cwd, file);
  if (!(await ctx.fs.exists(abs))) throw new CliError('NOT_FOUND', `No such file: ${file}`, { pointer: abs });
  if (path.extname(abs).toLowerCase() === '.flob') {
    try { return { flow: (await decodeFlowFlob(await ctx.fs.readFile(abs))) as never, abs }; } catch (e) { throw new CliError('USAGE_INVALID_VALUE', `${file}: ${e instanceof Error ? e.message : String(e)}`, { pointer: abs }); }
  }
  const text = await ctx.fs.readText(abs);
  if (path.extname(abs).toLowerCase() === '.fdl') {
    const p = parseFlowFdl(text);
    if (!p.ok) throw new CliError('USAGE_INVALID_VALUE', `${file}: ${p.diagnostics.find((d) => d.severity === 'error')?.message ?? 'not valid FDL 1'}`, { pointer: abs, hint: 'Run `infy check` for every finding.' });
    return { flow: p.flow as never, abs };
  }
  let flow: { format?: string };
  try { flow = JSON.parse(text); } catch { throw new CliError('USAGE_INVALID_VALUE', msg('run.badJson'), { pointer: abs }); }
  if (flow.format !== 'initfinity.flow/1') throw new CliError('USAGE_INVALID_VALUE', msg('run.notFlow'), { pointer: abs });
  return { flow: flow as never, abs };
}

/** True for FDL 1 text (`#fdl 1`) and for JSON that declares `initfinity.flow/1`. */
export function isFlowV1Text(text: string): boolean {
  if (/^\s*#fdl\s+1\b/m.test(text.slice(0, 4096))) return true;
  try { return (JSON.parse(text) as { format?: unknown }).format === 'initfinity.flow/1'; } catch { return false; }
}

/** True when the bytes are a FLOB 1 file, the binary form of an `initfinity.flow/1` flow. */
export function isFlowV1Bytes(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x46 && bytes[1] === 0x4c && bytes[2] === 0x4f && bytes[3] === 0x42 && bytes[4] === FLOB_FLOW_VERSION;
}

/**
 * Reads a flow file as text for the checkers. A FLOB 1 file comes back as its flow written as JSON (with `ext` `.json`);
 * anything else comes back as it is. A FLOB 1 file that cannot be read comes back with `problem` set.
 */
export async function readFlowText(ctx: CommandContext, abs: string): Promise<{ text: string; ext: string; problem?: string }> {
  const ext = path.extname(abs).toLowerCase();
  if (ext !== '.flob') return { text: await ctx.fs.readText(abs), ext };
  const bytes = await ctx.fs.readFile(abs);
  if (!isFlowV1Bytes(bytes)) return { text: '', ext };
  try { return { text: JSON.stringify(await decodeFlowFlob(bytes)), ext: '.json' }; } catch (e) { return { text: '', ext, problem: e instanceof Error ? e.message : String(e) }; }
}

/** A JSON value given inline, or `@file` to read it from a file. */
export async function jsonArg(ctx: CommandContext, value: string, flag: string): Promise<unknown> {
  let text = value;
  if (value.startsWith('@')) {
    const abs = path.resolve(ctx.cwd, value.slice(1));
    if (!(await ctx.fs.exists(abs))) throw new CliError('NOT_FOUND', `No such file: ${value.slice(1)}`, { pointer: abs });
    text = await ctx.fs.readText(abs);
  }
  try { return JSON.parse(text); } catch { throw new CliError('USAGE_INVALID_VALUE', `${flag} needs JSON, inline or as @file`, { pointer: flag }); }
}

/** The refusal for a file that is not initfinity.flow/1. */
export const oldFormatError = (file: string): CliError =>
  new CliError('USAGE_INVALID_VALUE', `${file} is not an initfinity.flow/1 file`, { pointer: file, hint: 'If it came from the Initfinity web app, open it there and save it again.' });
