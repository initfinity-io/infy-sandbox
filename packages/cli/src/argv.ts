// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { z } from 'zod/v4';
import { CliError } from './errors.js';

/**
 * Small argv parser driven by a zod object schema. About flags, `=` values, repeats, `--no-x`, positionals,
 * `--` and did-you-mean; everything else (types, defaults, ranges) is decided by the schema itself.
 */

interface PropertyInfo {
  name: string;
  kind: 'boolean' | 'number' | 'string' | 'array';
  itemKind?: 'number' | 'string';
  positional: boolean;
  alias?: string;
  required: boolean;
  description?: string;
  enumValues?: string[];
  hasDefault: boolean;
  defaultValue?: unknown;
  hidden: boolean;
}

type JsonSchema = {
  type?: string;
  enum?: unknown[];
  const?: unknown;
  items?: JsonSchema;
  properties?: Record<string, JsonSchema & Record<string, unknown>>;
  required?: string[];
  default?: unknown;
  description?: string;
  anyOf?: JsonSchema[];
} & Record<string, unknown>;

function kindOf(prop: JsonSchema): Pick<PropertyInfo, 'kind' | 'itemKind' | 'enumValues'> {
  let schema = prop;
  if (schema.anyOf) {
    const nonNull = schema.anyOf.filter((s) => s.type !== 'null');
    if (nonNull.length === 1) schema = nonNull[0];
  }
  if (schema.type === 'boolean') return { kind: 'boolean' };
  if (schema.type === 'number' || schema.type === 'integer') return { kind: 'number' };
  if (schema.type === 'array') {
    const item = schema.items ?? {};
    return { kind: 'array', itemKind: item.type === 'number' || item.type === 'integer' ? 'number' : 'string' };
  }
  const enumValues = schema.enum?.map(String) ?? (schema.const !== undefined ? [String(schema.const)] : undefined);
  return { kind: 'string', enumValues };
}

/** The spelling a person types: `allowNet` is `allow-net` (both are accepted). */
export const kebab = (name: string): string => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export function describeInput(schema: z.ZodType): PropertyInfo[] {
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema;
  const props = json.properties ?? {};
  const required = new Set(json.required ?? []);
  return Object.entries(props).map(([name, p]) => {
    const kind = kindOf(p);
    return {
      name,
      ...kind,
      positional: p.positional === true,
      alias: typeof p.alias === 'string' ? p.alias : undefined,
      required: required.has(name),
      description: p.description,
      hasDefault: 'default' in p,
      defaultValue: p.default,
      hidden: p.hidden === true,
    };
  });
}

function distance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

export function suggest(word: string, candidates: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestScore = Math.max(2, Math.floor(word.length / 3));
  for (const c of candidates) {
    const d = distance(word, c);
    if (d <= bestScore) {
      best = c;
      bestScore = d;
    }
  }
  return best;
}

function coerce(info: PropertyInfo, raw: string, flag: string): unknown {
  const kind = info.kind === 'array' ? (info.itemKind ?? 'string') : info.kind;
  if (kind === 'number') {
    const n = Number(raw);
    if (raw.trim() === '' || Number.isNaN(n)) {
      throw new CliError('USAGE_INVALID_VALUE', `${flag} expects a number, got "${raw}"`, { pointer: flag });
    }
    return n;
  }
  if (kind === 'boolean') {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    throw new CliError('USAGE_INVALID_VALUE', `${flag} expects true or false, got "${raw}"`, { pointer: flag });
  }
  return raw;
}

/**
 * Parses `tokens` (without the command words) against `schema`, then validates the result with the schema.
 * Throws `CliError` with a USAGE_* code on any problem.
 */
export function parseArgv(schema: z.ZodType, tokens: readonly string[]): Record<string, unknown> {
  const infos = describeInput(schema);
  const byName = new Map(infos.map((i) => [i.name, i]));
  const byAlias = new Map(infos.filter((i) => i.alias).map((i) => [i.alias as string, i]));
  const flagNames = infos.filter((i) => !i.positional).map((i) => `--${kebab(i.name)}`);
  const positionals = infos.filter((i) => i.positional);
  const out: Record<string, unknown> = {};
  const positionalValues: string[] = [];

  const put = (info: PropertyInfo, value: unknown) => {
    if (info.kind === 'array') {
      (out[info.name] ??= [] as unknown[]);
      (out[info.name] as unknown[]).push(value);
    } else {
      out[info.name] = value;
    }
  };

  let i = 0;
  let flagsDone = false;
  while (i < tokens.length) {
    const tok = tokens[i++];
    if (flagsDone || tok === '-' || !tok.startsWith('-') || /^-\d/.test(tok)) {
      positionalValues.push(tok);
      continue;
    }
    if (tok === '--') {
      flagsDone = true;
      continue;
    }

    let info: PropertyInfo | undefined;
    let name = tok;
    let inline: string | undefined;

    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      name = eq === -1 ? tok : tok.slice(0, eq);
      inline = eq === -1 ? undefined : tok.slice(eq + 1);
      const bare = name.slice(2);
      info = byName.get(bare) ?? byName.get(bare.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()));
      if (!info && bare.startsWith('no-')) {
        const target = byName.get(bare.slice(3));
        if (target?.kind === 'boolean') {
          if (inline !== undefined) throw new CliError('USAGE_INVALID_VALUE', `${name} does not take a value`, { pointer: name });
          out[target.name] = false;
          continue;
        }
      }
      if (info?.positional) info = undefined;
    } else {
      const short = tok.slice(1);
      const eq = short.indexOf('=');
      const key = eq === -1 ? short : short.slice(0, eq);
      inline = eq === -1 ? undefined : short.slice(eq + 1);
      name = `-${key}`;
      info = byAlias.get(key);
    }

    if (!info) {
      const hint = name.startsWith('--') ? suggest(name, flagNames) : undefined;
      throw new CliError('USAGE_UNKNOWN_FLAG', `Unknown option ${name}`, {
        pointer: name,
        hint: hint ? `Did you mean ${hint}?` : undefined,
      });
    }

    if (info.kind === 'boolean') {
      out[info.name] = inline === undefined ? true : coerce(info, inline, name);
      continue;
    }
    let raw = inline;
    if (raw === undefined) {
      const next = tokens[i];
      if (next === undefined || (next.startsWith('-') && next !== '-' && !/^-\d/.test(next))) {
        throw new CliError('USAGE_MISSING_VALUE', `${name} needs a value`, { pointer: name });
      }
      raw = next;
      i++;
    }
    put(info, coerce(info, raw, name));
  }

  let p = 0;
  for (const info of positionals) {
    if (info.kind === 'array') {
      const rest = positionalValues.slice(p);
      p = positionalValues.length;
      if (rest.length > 0) out[info.name] = rest.map((v) => coerce(info, v, info.name));
    } else if (p < positionalValues.length) {
      out[info.name] = coerce(info, positionalValues[p++], info.name);
    }
  }
  if (p < positionalValues.length) {
    throw new CliError('USAGE_TOO_MANY_ARGUMENTS', `Unexpected argument "${positionalValues[p]}"`, { pointer: positionalValues[p] });
  }

  const result = schema.safeParse(out);
  if (result.success) return result.data as Record<string, unknown>;

  const issue = result.error.issues[0];
  const where = issue.path.join('.');
  const positional = positionals.some((x) => x.name === where);
  const missing = issue.code === 'invalid_type' && (issue as { input?: unknown }).input === undefined;
  const flag = positional ? `<${where}>` : `--${where}`;
  if (missing) {
    throw new CliError('USAGE_MISSING_ARGUMENT', `Missing required ${positional ? 'argument' : 'option'} ${flag}`, { pointer: flag });
  }
  const allowed = byName.get(where)?.enumValues;
  throw new CliError('USAGE_INVALID_VALUE', `${flag}: ${issue.message}`, {
    pointer: flag,
    hint: allowed ? `Allowed values: ${allowed.join(', ')}.` : undefined,
  });
}
