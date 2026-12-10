// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import path from 'node:path';
import { writeFlowFdl } from '@initfinity/fdl';
import type { Flow } from '@initfinity/flow-schema';
import { z } from 'zod/v4';
import { DEFAULT_API_URL, apiRequest, resolveApiUrl, resolveCredential } from '../api.js';
import { findConfig } from '../config.js';
import { defineCommand, type CommandContext } from '../define.js';
import { CliError } from '../errors.js';
import { diffFlows, renderDiff, stable } from '../flowdiff.js';
import { isFlowV1Bytes, isFlowV1Text, loadFlowV1, oldFormatError } from '../v1-flow.js';
import { openLinks } from '../links.js';

const apiUrlInput = z.string().optional().meta({ description: `API address (default ${DEFAULT_API_URL}, or INITFINITY_API_URL)` });
const MAX_PAGES = 20;

const FLOW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const idempotencyInput = z.string().optional().meta({ description: 'Make a repeated call safe: the same key returns the first result instead of acting again (1 to 128 characters: letters, digits, . _ : -). A random key is used by default, which only protects the automatic retries of this one call; pass your own, such as the CI job id, to protect a re-run of the whole job' });

/** The key to send: the one given, or a fresh random one. */
function keyFor(given: string | undefined): string {
  if (given === undefined) return crypto.randomUUID();
  if (!KEY_PATTERN.test(given)) throw new CliError('USAGE_INVALID_VALUE', 'The idempotency key must be 1 to 128 characters: letters, digits, and . _ : -', { pointer: '--idempotency-key' });
  return given;
}

const FDL_ONLY = 'Only .fdl files are linked to cloud flows';

function assertFlowId(id: string): void {
  if (!FLOW_ID.test(id)) throw new CliError('USAGE_INVALID_VALUE', `Not a flow id: ${id}`, { pointer: 'id', hint: 'Run `initfinity flows list` to see ids.' });
}

/** Reads the stored JSON of a cloud flow as flow/1, filling a missing id or name from the record. */
function storedFlow(data: { id: string; name: string; definition: string }): Flow {
  try {
    const value = JSON.parse(data.definition) as unknown;
    if (typeof value !== 'object' || value === null || (value as Flow).format !== 'initfinity.flow/1' || !Array.isArray((value as Flow).nodes) || !Array.isArray((value as Flow).edges)) throw new Error('not an initfinity.flow/1 flow');
    return { ...(value as Flow), id: (value as Flow).id || data.id, name: (value as Flow).name || data.name };
  } catch (err) {
    throw new CliError('FDL_PARSE', 'The stored flow could not be read as initfinity.flow/1', { cause: err, hint: 'Open it in the web app (it converts an old flow on open) and save it again, then retry.' });
  }
}

/** Loads a local flow/1 file and fails with the first error, so callers only ever see a valid Flow. */
async function loadValid(ctx: CommandContext, file: string, display: string): Promise<{ flow: Flow; format: string }> {
  if (!(await ctx.fs.exists(file))) throw new CliError('NOT_FOUND', `No such file: ${display}`, { pointer: display });
  const ok = path.extname(file).toLowerCase() === '.flob' ? isFlowV1Bytes(await ctx.fs.readFile(file)) : isFlowV1Text(await ctx.fs.readText(file));
  if (!ok) throw oldFormatError(display);
  try {
    const { flow } = await loadFlowV1(ctx, file);
    return { flow: flow as unknown as Flow, format: path.extname(file).slice(1) };
  } catch (err) {
    if (err instanceof CliError && err.code === 'USAGE_INVALID_VALUE') throw new CliError('FDL_PARSE', err.message, { pointer: display, ...(err.hint ? { hint: err.hint } : {}) });
    throw err;
  }
}

const flowSummary = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  bytes: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const flowsList = defineCommand({
  path: ['flows', 'list'],
  summary: 'List your flows in the cloud',
  description: 'Lists hosted flows, newest first, without their contents. Use --all to follow every page (up to 2000 flows).',
  keywords: ['cloud', 'hosted', 'remote', 'account', 'ls'],
  examples: [
    { cmd: 'initfinity flows list', why: 'Show your most recently changed flows' },
    { cmd: 'initfinity flows list --all', why: 'Follow every page instead of the first 50' },
  ],
  input: z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50).meta({ description: 'Flows per page (1 to 100)' }),
    cursor: z.string().optional().meta({ description: 'Continue from a cursor printed by an earlier call' }),
    all: z.boolean().default(false).meta({ description: 'Follow every page' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ apiUrl: z.string(), flows: z.array(flowSummary), nextCursor: z.string().nullable() }),
  errors: ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:read'],
  untrusted: ['flows[].name'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const flows: z.infer<typeof flowSummary>[] = [];
    let cursor = input.cursor;
    for (let page = 0; page < (input.all ? MAX_PAGES : 1); page++) {
      const { data } = await apiRequest(ctx, apiUrl, 'get', '/flows', { params: { query: { limit: input.limit, cursor } }, token: cred.token });
      flows.push(...data.flows);
      cursor = data.nextCursor ?? undefined;
      if (!cursor) break;
    }
    return { apiUrl, flows, nextCursor: cursor ?? null };
  },
  render: (d) => {
    if (d.flows.length === 0) return 'No flows.';
    const lines = d.flows.map((f) => `${f.id}  ${f.enabled ? 'on ' : 'off'}  ${f.updatedAt.slice(0, 10)}  ${f.name}`);
    if (d.nextCursor) lines.push(`More: initfinity flows list --cursor ${d.nextCursor}`);
    return lines.join('\n');
  },
});

/** File-name safe form of a flow name. The name is untrusted text, so only plain characters survive. */
export function slugify(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || 'flow';
}

export const flowsPull = defineCommand({
  path: ['flows', 'pull'],
  summary: 'Download a cloud flow as an FDL file',
  description:
    'Fetches one flow and writes it as FDL, remembering which cloud flow the file is (in .initfinity/links.json, kept out of git). Pulling again updates the same file. A file that is not linked to this flow is not overwritten without --force. ',
  keywords: ['download', 'fetch', 'clone', 'checkout', 'sync', 'export', 'cloud', 'hosted'],
  examples: [
    { cmd: 'initfinity flows pull 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c', why: 'Write the flow into the flows directory' },
    { cmd: 'initfinity flows pull 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c --out flows/mine.fdl', why: 'Choose the file name' },
    { cmd: 'initfinity flows pull 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c --stdout', why: 'Print the FDL and write nothing' },
  ],
  input: z.object({
    id: z.string().meta({ positional: true, description: 'Flow id from `flows list`' }),
    out: z.string().optional().meta({ alias: 'o', description: 'File to write (default: a name taken from the flow, in the flows directory)' }),
    force: z.boolean().default(false).meta({ description: 'Overwrite a file that is not linked to this flow' }),
    stdout: z.boolean().default(false).meta({ description: 'Print the FDL instead of writing a file' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({
    id: z.string(),
    name: z.string(),
    etag: z.string(),
    file: z.string().optional(),
    text: z.string().optional(),
    dropped: z.array(z.string()),
  }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'CONFLICT', 'NETWORK', 'RATE_LIMITED', 'FDL_PARSE', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:read'],
  untrusted: ['name', 'text', 'file'],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    assertFlowId(input.id);
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const data = await fetchFlow(ctx, apiUrl, cred.token, input.id);

    const flow = storedFlow(data);
    let written: ReturnType<typeof writeFlowFdl>;
    try {
      written = writeFlowFdl(flow);
    } catch (err) {
      throw new CliError('FDL_PARSE', 'The stored flow could not be converted to FDL', { cause: err, hint: 'Open it in the web app and save it again, then retry.' });
    }
    for (const d of written.diagnostics) ctx.log(`warning ${d.code}: ${d.message}`);
    const dropped: string[] = [];

    if (input.stdout) return { id: data.id, name: data.name, etag: data.etag, text: written.text, dropped };

    const found = await findConfig(ctx.fs, ctx.cwd);
    const dir = input.out ? ctx.cwd : found.config.flows ? path.resolve(found.dir, found.config.flows) : ctx.cwd;
    const target = path.resolve(dir, input.out ?? `${slugify(data.name)}.fdl`);
    if (path.extname(target).toLowerCase() !== '.fdl') {
      throw new CliError('USAGE_INVALID_VALUE', '--out must end in .fdl', { pointer: '--out' });
    }
    const links = await openLinks(ctx);
    const existing = links.get(apiUrl, target);
    if ((await ctx.fs.exists(target)) && existing?.id !== data.id && !input.force) {
      throw new CliError('CONFLICT', `${links.rel(target)} already exists and is not linked to this flow`, {
        hint: 'Choose another name with --out, or pass --force to overwrite it.',
        pointer: links.rel(target),
      });
    }
    await ctx.fs.writeFile(target, written.text);
    links.set(apiUrl, target, { id: data.id, etag: data.etag });
    await links.save();
    return { id: data.id, name: data.name, etag: data.etag, file: links.rel(target), dropped };
  },
  render: (d) => (d.text !== undefined ? d.text.replace(/\n$/, '') : `Wrote ${d.file} from "${d.name}"`),
});

/** One flow with its definition. The route can answer 304 only to a conditional request, which this never sends. */
async function fetchFlow(ctx: CommandContext, apiUrl: string, token: string, id: string) {
  const { data } = await apiRequest(ctx, apiUrl, 'get', '/flows/{id}', { params: { path: { id } }, token });
  if (!data) throw new CliError('INTERNAL', 'The API answered without the flow');
  return data;
}

const flowRef = z.string().meta({ positional: true, description: 'A flow id, or a .fdl file that is linked to one' });

/** An id as given, or the id (and last known etag) a linked file points at. */
async function resolveRef(ctx: CommandContext, apiUrl: string, ref: string): Promise<{ id: string; file?: string; etag?: string }> {
  if (FLOW_ID.test(ref)) return { id: ref };
  const links = await openLinks(ctx);
  const target = path.resolve(ctx.cwd, ref);
  const link = links.get(apiUrl, target);
  if (!link) throw new CliError('NOT_FOUND', `${ref} is not a flow id and is not linked to one`, { hint: 'Pass a flow id, or link the file with `initfinity flows link <file> <id>`.' });
  return { id: link.id, file: target, etag: link.etag };
}

export const flowsPush = defineCommand({
  path: ['flows', 'push'],
  summary: 'Upload a flow file to the cloud',
  description:
    'A linked file updates its cloud flow; an unlinked file creates a new flow and links it (that creation is retried safely after a network failure, and --idempotency-key makes a re-run of a CI job create it only once). The update is refused when the cloud copy changed since your last pull or push (exit 6): run `flows diff`, merge, and push again, or pass --force to overwrite. Properties FDL cannot carry (viewport, background) are kept from the cloud copy. A flow that is live needs the flows:deploy scope to change; new flows start switched off.',
  keywords: ['upload', 'save', 'sync', 'publish', 'update', 'cloud', 'hosted', 'send'],
  examples: [
    { cmd: 'initfinity flows push flows/hello.fdl --dry-run', why: 'See whether it would create or update, without sending anything' },
    { cmd: 'initfinity flows push flows/hello.fdl', why: 'Upload the file' },
  ],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Flow file (.fdl)' }),
    force: z.boolean().default(false).meta({ description: 'Overwrite even if the cloud copy changed since you last pulled' }),
    'dry-run': z.boolean().default(false).meta({ description: 'Report what would happen and send nothing' }),
    'idempotency-key': idempotencyInput,
    'api-url': apiUrlInput,
  }),
  output: z.object({
    action: z.enum(['created', 'updated', 'unchanged']),
    dryRun: z.boolean(),
    /** True when the cloud answered from an earlier call with the same idempotency key. */
    replayed: z.boolean().optional(),
    id: z.string().optional(),
    name: z.string(),
    etag: z.string().optional(),
    file: z.string(),
  }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'CONFLICT', 'NETWORK', 'RATE_LIMITED', 'FDL_PARSE', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:write'],
  untrusted: ['name', 'file'],
  effect: 'write',
  idempotent: false,
  handler: async (input, ctx) => {
    const target = path.resolve(ctx.cwd, input.file);
    if (path.extname(target).toLowerCase() !== '.fdl') throw new CliError('USAGE_INVALID_VALUE', FDL_ONLY, { pointer: input.file, hint: 'Convert it first: `initfinity convert <file> --to fdl`.' });
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const links = await openLinks(ctx);
    const file = links.rel(target);
    const link = links.get(apiUrl, target);
    const { flow: local } = await loadValid(ctx, target, input.file);

    if (!link) {
      if (input['dry-run']) return { action: 'created' as const, dryRun: true, name: local.name, file };
      const { data, headers } = await apiRequest(ctx, apiUrl, 'post', '/flows', {
        body: { name: local.name, definition: JSON.stringify(local) },
        token: cred.token,
        idempotencyKey: keyFor(input['idempotency-key']),
      });
      links.set(apiUrl, target, { id: data.id, etag: data.etag });
      await links.save();
      return { action: 'created' as const, dryRun: false, replayed: headers.get('idempotent-replayed') === 'true', id: data.id, name: data.name, etag: data.etag, file };
    }

    const remote = await fetchFlow(ctx, apiUrl, cred.token, link.id);
    if (remote.etag !== link.etag && !input.force) {
      throw new CliError('CONFLICT', `The cloud copy of ${file} changed since you last pulled or pushed it`, {
        hint: `Run \`initfinity flows diff ${file}\` to see how, merge the changes, and push again; or pass --force to overwrite the cloud copy.`,
        pointer: file,
      });
    }

    // The file carries the whole flow, layout included, so what is uploaded is the file.
    const base = storedFlow(remote);
    const merged: Flow = local;

    if (stable(merged) === stable(base) && merged.name === remote.name) {
      if (!input['dry-run'] && link.etag !== remote.etag) {
        links.set(apiUrl, target, { id: link.id, etag: remote.etag });
        await links.save();
      }
      return { action: 'unchanged' as const, dryRun: input['dry-run'], id: link.id, name: remote.name, etag: remote.etag, file };
    }
    if (input['dry-run']) return { action: 'updated' as const, dryRun: true, id: link.id, name: merged.name, etag: remote.etag, file };

    if (remote.enabled) ctx.guardLive?.(`push to the live flow "${remote.name}"`);
    const { data } = await apiRequest(ctx, apiUrl, 'put', '/flows/{id}', {
      params: { path: { id: link.id }, header: { 'If-Match': remote.etag } },
      body: { name: merged.name, definition: JSON.stringify(merged) },
      token: cred.token,
    });
    links.set(apiUrl, target, { id: data.id, etag: data.etag });
    await links.save();
    return { action: 'updated' as const, dryRun: false, id: data.id, name: data.name, etag: data.etag, file };
  },
  render: (d) => {
    const verb = d.dryRun ? { created: 'Would create', updated: 'Would update', unchanged: 'No changes to push for' }[d.action] : { created: 'Created', updated: 'Updated', unchanged: 'No changes to push for' }[d.action];
    return `${verb} "${d.name}" from ${d.file}${d.id ? ` (${d.id})` : ''}`;
  },
});

export const flowsDiff = defineCommand({
  path: ['flows', 'diff'],
  summary: 'Compare a linked file with its cloud flow',
  description: 'Shows what a push would change, and whether the cloud copy has changed since your last pull or push. Compares nodes, fields and edges by id; moving nodes is not a difference.',
  keywords: ['compare', 'difference', 'changed', 'cloud', 'remote', 'conflict', 'status'],
  examples: [{ cmd: 'initfinity flows diff flows/hello.fdl', why: 'See how the file differs from the cloud copy' }],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'A linked .fdl file' }),
    format: z.enum(['text', 'markdown']).default('text').meta({ description: 'How the differences are written' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({
    id: z.string(),
    identical: z.boolean(),
    remoteChanged: z.boolean(),
    text: z.string(),
  }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'NETWORK', 'RATE_LIMITED', 'FDL_PARSE', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:read'],
  untrusted: ['text'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const target = path.resolve(ctx.cwd, input.file);
    if (path.extname(target).toLowerCase() !== '.fdl') throw new CliError('USAGE_INVALID_VALUE', FDL_ONLY, { pointer: input.file });
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const links = await openLinks(ctx);
    const link = links.get(apiUrl, target);
    if (!link) throw new CliError('NOT_FOUND', `${links.rel(target)} is not linked to a cloud flow`, { hint: 'Link it with `initfinity flows link <file> <id>`, or create the flow with `initfinity flows push`.' });
    const { flow: local } = await loadValid(ctx, target, input.file);
    const remote = await fetchFlow(ctx, apiUrl, cred.token, link.id);
    // Cloud on the left, file on the right: "added" means a push would add it.
    const d = diffFlows(storedFlow(remote), local, { layout: false });
    return { id: link.id, identical: d.identical, remoteChanged: remote.etag !== link.etag, text: renderDiff(d, input.format) };
  },
  render: (d) => `${d.remoteChanged ? 'The cloud copy has changed since your last pull or push.\n' : ''}${d.text}`,
});

export const flowsVersions = defineCommand({
  path: ['flows', 'versions'],
  summary: 'List the saved versions of a cloud flow',
  description: 'Newest first. The cloud keeps a limited number of versions, set by your plan. Each version has an etag; the current one matches the etag `flows pull` prints.',
  keywords: ['history', 'revisions', 'log', 'previous', 'cloud'],
  examples: [{ cmd: 'initfinity flows versions 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c', why: 'Show the saved versions' }],
  input: z.object({
    flow: flowRef,
    limit: z.coerce.number().int().min(1).max(50).default(20).meta({ description: 'Versions to show (1 to 50)' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({
    id: z.string(),
    versions: z.array(z.object({ id: z.string(), name: z.string(), etag: z.string(), bytes: z.number(), createdAt: z.string() })),
  }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:read'],
  untrusted: ['versions[].name'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { id } = await resolveRef(ctx, apiUrl, input.flow);
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/flows/{id}/versions', { params: { path: { id }, query: { limit: input.limit } }, token: cred.token });
    return { id, versions: data.versions };
  },
  render: (d) => (d.versions.length ? d.versions.map((v) => `${v.createdAt.slice(0, 19).replace('T', ' ')}  ${v.id}  ${v.bytes}B  ${v.name}`).join('\n') : 'No saved versions.'),
});

export const flowsLink = defineCommand({
  path: ['flows', 'link'],
  summary: 'Tie a local file to an existing cloud flow',
  description: 'Records that a .fdl file is a cloud flow, so `flows push` updates it instead of creating a new one. If the file already matches the cloud copy the link starts in step; otherwise it starts out of step, and the first push needs --force (or pull the cloud copy over the file first).',
  keywords: ['connect', 'associate', 'attach', 'cloud', 'hosted'],
  examples: [{ cmd: 'initfinity flows link flows/hello.fdl 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c', why: 'Make this file the cloud flow' }],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Local .fdl file' }),
    id: z.string().meta({ positional: true, description: 'Flow id from `flows list`' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ file: z.string(), id: z.string(), inStep: z.boolean() }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'NETWORK', 'RATE_LIMITED', 'FDL_PARSE', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:read'],
  untrusted: ['file'],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    assertFlowId(input.id);
    const target = path.resolve(ctx.cwd, input.file);
    if (path.extname(target).toLowerCase() !== '.fdl') throw new CliError('USAGE_INVALID_VALUE', FDL_ONLY, { pointer: input.file });
    if (!(await ctx.fs.exists(target))) throw new CliError('NOT_FOUND', `No such file: ${input.file}`, { pointer: input.file });
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { flow: local } = await loadValid(ctx, target, input.file);
    const remote = await fetchFlow(ctx, apiUrl, cred.token, input.id);
    const inStep = diffFlows(storedFlow(remote), local, { layout: false }).identical;
    const links = await openLinks(ctx);
    // An empty etag matches nothing, so the first push stops until the person has looked.
    links.set(apiUrl, target, { id: input.id, etag: inStep ? remote.etag : '' });
    await links.save();
    return { file: links.rel(target), id: input.id, inStep };
  },
  render: (d) => `Linked ${d.file} to ${d.id}${d.inStep ? '' : ' (the file differs from the cloud copy; run `initfinity flows diff` before pushing)'}`,
});

export const flowsUnlink = defineCommand({
  path: ['flows', 'unlink'],
  summary: 'Forget which cloud flow a file belongs to',
  description: 'Removes the link only. The file and the cloud flow are not changed; the next push of the file creates a new flow.',
  keywords: ['disconnect', 'detach', 'remove', 'cloud'],
  examples: [{ cmd: 'initfinity flows unlink flows/hello.fdl', why: 'Stop treating the file as a cloud flow' }],
  input: z.object({
    file: z.string().meta({ positional: true, description: 'Local .fdl file' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ file: z.string(), id: z.string() }),
  errors: ['NOT_FOUND'],
  scopes: [],
  untrusted: ['file'],
  effect: 'write',
  idempotent: false,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const links = await openLinks(ctx);
    const target = path.resolve(ctx.cwd, input.file);
    const link = links.get(apiUrl, target);
    if (!link) throw new CliError('NOT_FOUND', `${links.rel(target)} is not linked`, { pointer: input.file });
    links.remove(apiUrl, target);
    await links.save();
    return { file: links.rel(target), id: link.id };
  },
  render: (d) => `Unlinked ${d.file} from ${d.id}`,
});

// ── enable, run and usage ────────────────────────────────────────────────────

const sleepFor = (ctx: CommandContext, ms: number) => (ctx.sleep ? ctx.sleep(ms) : new Promise<void>((resolve) => setTimeout(resolve, ms)));

const liveOutput = z.object({ id: z.string(), name: z.string(), enabled: z.boolean(), etag: z.string() });

function liveCommand(enable: boolean) {
  const verb = enable ? 'enable' : 'disable';
  return defineCommand({
    path: ['flows', verb],
    summary: enable ? 'Switch a cloud flow on' : 'Switch a cloud flow off',
    description: enable
      ? 'Makes the flow live: its triggers and schedules start working and it counts against your hosted-flow slots. Given a linked file, it switches on only if the cloud copy is still the one you last pushed or pulled (exit 6 otherwise), so CI turns on exactly what it pushed. Refused with exit 3 when the flow cannot go live (missing credential, unsafe code node, plan limit).'
      : 'Switches the flow off: triggers and schedules stop, and the hosted-flow slot is freed. The flow and its history are kept.',
    keywords: enable ? ['go live', 'deploy', 'activate', 'host', 'publish', 'start', 'turn on', 'cloud'] : ['undeploy', 'stop', 'pause', 'deactivate', 'turn off', 'cloud'],
    examples: [{ cmd: `initfinity flows ${verb} 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c`, why: enable ? 'Make the flow live' : 'Switch the flow off' }],
    input: z.object({ flow: flowRef, 'api-url': apiUrlInput }),
    output: liveOutput,
    errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'CONFLICT', 'DEPLOY_BLOCKED', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
    scopes: ['flows:deploy'],
    untrusted: ['name'],
    effect: 'write',
    idempotent: true,
    handler: async (input, ctx) => {
      const apiUrl = resolveApiUrl(ctx, input['api-url']);
      const cred = await resolveCredential(ctx, apiUrl);
      const ref = await resolveRef(ctx, apiUrl, input.flow);
      // A linked file pins the switch-on to the version it was last in step with.
      if (enable && ref.file && ref.etag === '') {
        throw new CliError('CONFLICT', `${input.flow} is not in step with its cloud flow`, { hint: `Run \`initfinity flows diff ${input.flow}\`, then push or pull, and enable it again.`, pointer: input.flow });
      }
      const { data } = await apiRequest(ctx, apiUrl, 'post', enable ? '/flows/{id}/deploy' : '/flows/{id}/undeploy', {
        params: { path: { id: ref.id }, header: enable && ref.etag ? { 'If-Match': ref.etag } : {} },
        token: cred.token,
      });
      return { id: data.id, name: data.name, enabled: data.enabled, etag: data.etag };
    },
    render: (d) => `${d.enabled ? 'Switched on' : 'Switched off'} "${d.name}" (${d.id})`,
  });
}

export const flowsEnable = liveCommand(true);
export const flowsDisable = liveCommand(false);

const publicUrl = (apiUrl: string, path: string): string => {
  try {
    return new URL(path, apiUrl).toString();
  } catch {
    return path;
  }
};

export const flowsPublish = defineCommand({
  path: ['flows', 'publish'],
  summary: 'Put a snapshot of a cloud flow on a public page',
  description:
    'Publishes the saved cloud flow at a public address (initfinity.io/f/<your-subdomain>/<slug>) where anyone can view and fork it. It is a snapshot of the flow as stored in the cloud now, not of a local file: run `flows push` first if you have local edits. The page does not run the flow and does not include credential values. Publishing the same --slug again replaces the page and sends it back to review. Refused with exit 3 when the flow cannot be published (a plaintext secret in a field, no subdomain set in your account, the published-page limit, or a flow that belongs to an organization). Needs the flows:publish scope, which no login preset includes.',
  keywords: ['share', 'public', 'page', 'fork', 'gallery', 'link', 'cloud'],
  examples: [
    { cmd: 'initfinity flows publish 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c --slug daily-digest', why: 'Publish the flow at /f/<you>/daily-digest' },
    { cmd: 'initfinity flows publish 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c --slug daily-digest --title "Daily digest" --description "Emails me the news"', why: 'Set the page title and description' },
  ],
  input: z.object({
    flow: flowRef,
    slug: z.string().meta({ description: 'Page address segment: 3 to 30 lowercase letters, digits or hyphens' }),
    title: z.string().max(120).optional().meta({ description: 'Page title (default: the flow name)' }),
    description: z.string().max(500).optional().meta({ description: 'Short description shown on the page' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ id: z.string(), slug: z.string(), title: z.string(), url: z.string() }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'PUBLISH_BLOCKED', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:publish'],
  untrusted: ['title'],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { id } = await resolveRef(ctx, apiUrl, input.flow);
    const { data } = await apiRequest(ctx, apiUrl, 'post', '/flows/{id}/publish', {
      params: { path: { id } },
      body: { slug: input.slug, ...(input.title !== undefined ? { title: input.title } : {}), ...(input.description !== undefined ? { description: input.description } : {}) },
      token: cred.token,
    });
    ctx.log('note: this page is public; anyone with the link can view and fork the flow as it is stored in the cloud.');
    return { id, slug: data.slug, title: data.title, url: publicUrl(apiUrl, data.url) };
  },
  render: (d) => `Published "${d.title}" at ${d.url}`,
});

export const flowsPublished = defineCommand({
  path: ['flows', 'published'],
  summary: 'List your public pages',
  description: 'Lists the pages you have published, newest edit first, with their public address and whether an admin has approved them for search engines. Shows no flow content. Use the slug with `flows unpublish`. A token limited to specific flows cannot list pages (exit 4).',
  keywords: ['public', 'pages', 'shared', 'list', 'slug', 'cloud'],
  examples: [{ cmd: 'initfinity flows published', why: 'See which flows are public and their addresses' }],
  input: z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50).meta({ description: 'Most pages to list (1 to 100)' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({
    pages: z.array(z.object({ slug: z.string(), title: z.string(), description: z.string().nullable(), url: z.string().nullable(), status: z.string(), reviewed: z.boolean(), updatedAt: z.string() })),
  }),
  errors: ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:read'],
  untrusted: ['pages.title', 'pages.description'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/published', { params: { query: { limit: input.limit } }, token: cred.token });
    return { pages: data.pages.map((p) => ({ ...p, url: p.url === null ? null : publicUrl(apiUrl, p.url), updatedAt: String(p.updatedAt) })) };
  },
  render: (d) => (d.pages.length === 0 ? 'No published pages' : d.pages.map((p) => `${p.slug}  ${p.url ?? '(no subdomain)'}  ${p.status}${p.reviewed ? '' : ', in review'}  "${p.title}"`).join('\n')),
});

export const flowsUnpublish = defineCommand({
  path: ['flows', 'unpublish'],
  summary: 'Take a public page down',
  description: 'Removes the public page with this slug. The flow itself is untouched, and you can publish it again later. Links to the page stop working at once; copies that people already forked stay theirs.',
  keywords: ['unshare', 'public', 'page', 'remove', 'cloud'],
  examples: [{ cmd: 'initfinity flows unpublish daily-digest', why: 'Take /f/<you>/daily-digest down' }],
  input: z.object({
    slug: z.string().meta({ positional: true, description: 'The page slug used when publishing' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ slug: z.string(), unpublished: z.literal(true) }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:publish'],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'delete', '/published/{slug}', { params: { path: { slug: input.slug } }, token: cred.token });
    return { slug: data.slug, unpublished: data.unpublished };
  },
  render: (d) => `Unpublished ${d.slug}`,
});

export const flowsRestore = defineCommand({
  path: ['flows', 'restore'],
  summary: 'Put an earlier version of a cloud flow back',
  description:
    'Makes the cloud flow match a saved version (ids come from `flows versions`). The version it replaces stays in the history, so a restore can be undone by restoring that one. It does not switch the flow on or off, and changing a live flow needs the flows:deploy scope. A restore that your plan no longer allows (for example a schedule that is now too frequent) is refused with exit 2 and the reason. Local files are not touched: afterwards run `flows pull` to bring the file in step.',
  keywords: ['rollback', 'revert', 'undo', 'previous', 'history', 'cloud'],
  examples: [{ cmd: 'initfinity flows restore 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c 9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d', why: 'Roll the flow back to that version' }],
  input: z.object({
    flow: flowRef,
    version: z.string().meta({ positional: true, description: 'Version id from `flows versions`' }),
    'api-url': apiUrlInput,
  }),
  output: liveOutput.extend({ version: z.string() }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'CONFLICT', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:write'],
  untrusted: ['name'],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { id } = await resolveRef(ctx, apiUrl, input.flow);
    if (!FLOW_ID.test(input.version)) throw new CliError('USAGE_INVALID_VALUE', `Not a version id: ${input.version}`, { pointer: 'version', hint: 'Run `initfinity flows versions <flow>` to see ids.' });
    // Restoring is a deliberate overwrite, so it starts from whatever the cloud holds now. If-Match
    // still guards the moment between this read and the write.
    const current = await fetchFlow(ctx, apiUrl, cred.token, id);
    const { data } = await apiRequest(ctx, apiUrl, 'post', '/flows/{id}/versions/{versionId}/restore', {
      params: { path: { id, versionId: input.version }, header: { 'If-Match': current.etag } },
      token: cred.token,
    });
    return { id: data.id, name: data.name, enabled: data.enabled, etag: data.etag, version: input.version };
  },
  render: (d) => `Restored "${d.name}" (${d.id}) to version ${d.version}`,
});

const TERMINAL = new Set(['completed', 'failed', 'skipped']);
const execution = z.object({
  id: z.string(),
  status: z.string(),
  error: z.string().nullable(),
  result: z.string().nullable().optional(),
  durationMs: z.number().nullable().optional(),
  draft: z.boolean().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
type Execution = z.infer<typeof execution>;

export const flowsRun = defineCommand({
  path: ['flows', 'run'],
  summary: 'Run a cloud flow, or a local file without saving it',
  description:
    'Starts one run of a flow that is live (see `flows enable`) and prints its execution id. With --file it runs a local .fdl file as it is on disk, without saving or enabling anything: nothing appears in `flows list`, no live-flow slot is used, and the run record is kept for 24 hours so you can read it with `flows runs` (at most 20 are kept at once). That is the way to try an edit to a flow that is already live. With --draft it also runs a flow that is switched off, so you can test an edit (`flows push`, then `flows run --draft`) without using one of your live-flow slots: the flow stays off and no schedules are created, but the run uses your real hosted credentials, makes real outbound calls and counts against your run allowance. With --wait it follows the run to the end and prints the result; a run that ends in an error exits 1 so scripts and CI stop. The run counts against your monthly run allowance. The payload is the trigger data the flow receives (a JSON object, up to 64 KB). Starting the run is retried safely after a network failure; pass --idempotency-key (for example the CI job id) so that re-running a whole job does not start a second run.',
  keywords: ['execute', 'trigger', 'invoke', 'start', 'fire', 'cloud', 'hosted', 'ci'],
  examples: [
    { cmd: 'initfinity flows run 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c', why: 'Start a run and return at once' },
    { cmd: 'initfinity flows run 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c --payload \'{"name":"Ada"}\' --wait', why: 'Send trigger data and wait for the result' },
    { cmd: 'initfinity flows run 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c --draft', why: 'Try a flow that is switched off, without enabling it' },
    { cmd: 'initfinity flows run --file flows/hello.fdl --wait', why: 'Try the file on disk without saving it to the cloud' },
  ],
  input: z.object({
    flow: flowRef.optional(),
    file: z.string().optional().meta({ description: 'Run this local .fdl file without saving it (a draft run; nothing is created in your flow list)' }),
    payload: z.string().optional().meta({ description: 'Trigger data as a JSON object' }),
    'payload-file': z.string().optional().meta({ description: 'Read the trigger data from a JSON file instead' }),
    target: z.string().optional().meta({ description: 'Start from this node (id or label) instead of the default' }),
    draft: z.boolean().default(false).meta({ description: 'Run a flow that is switched off, without enabling it' }),
    wait: z.boolean().default(false).meta({ description: 'Wait for the run to finish and print its result' }),
    timeout: z.coerce.number().int().min(1).max(900).default(120).meta({ description: 'Seconds to wait with --wait (1 to 900)' }),
    'idempotency-key': idempotencyInput,
    'api-url': apiUrlInput,
  }),
  output: z.object({ id: z.string(), inline: z.boolean().optional(), expiresAt: z.string().optional(), replayed: z.boolean().optional(), executionId: z.string(), status: z.string(), result: z.string().nullable().optional(), error: z.string().nullable().optional(), durationMs: z.number().nullable().optional() }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'CONFLICT', 'FLOW_NOT_LIVE', 'FDL_PARSE', 'RUN_FAILED', 'RUN_TIMEOUT', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:run', 'executions:read'],
  untrusted: ['result', 'error'],
  effect: 'write',
  idempotent: false,
  handler: async (input, ctx) => {
    if (input.payload !== undefined && input['payload-file'] !== undefined) {
      throw new CliError('USAGE_INVALID_VALUE', 'Use --payload or --payload-file, not both', { pointer: '--payload' });
    }
    let raw = input.payload;
    if (input['payload-file'] !== undefined) {
      const file = path.resolve(ctx.cwd, input['payload-file']);
      if (!(await ctx.fs.exists(file))) throw new CliError('NOT_FOUND', `No such file: ${input['payload-file']}`, { pointer: '--payload-file' });
      raw = await ctx.fs.readText(file);
    }
    let payload: Record<string, unknown> | undefined;
    if (raw !== undefined) {
      try {
        const value = JSON.parse(raw) as unknown;
        if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object');
        payload = value as Record<string, unknown>;
      } catch {
        throw new CliError('USAGE_INVALID_VALUE', 'The payload must be a JSON object', { pointer: input.payload !== undefined ? '--payload' : '--payload-file' });
      }
    }

    if ((input.flow === undefined) === (input.file === undefined)) {
      throw new CliError('USAGE_INVALID_VALUE', input.flow === undefined ? 'Name a flow to run, or pass --file with a local .fdl file' : 'Use a flow or --file, not both', { pointer: input.flow === undefined ? 'flow' : '--file' });
    }
    // Read and check the file before any sign-in or network use, so a mistake in it costs nothing.
    let inline: { name: string; definition: string } | undefined;
    if (input.file !== undefined) {
      const target = path.resolve(ctx.cwd, input.file);
      if (path.extname(target).toLowerCase() !== '.fdl') throw new CliError('USAGE_INVALID_VALUE', 'Only .fdl files can be run this way', { pointer: '--file', hint: 'Convert it first: `initfinity convert <file> --to fdl`.' });
      const { flow: local } = await loadValid(ctx, target, input.file);
      inline = { name: local.name, definition: JSON.stringify(local) };
    }

    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    let id: string;
    let started: { executionId: string; status: string; flowId?: string; expiresAt?: string };
    let startHeaders: Headers;
    if (inline) {
      const r = await apiRequest(ctx, apiUrl, 'post', '/runs', {
        body: { definition: inline.definition, name: inline.name, ...(payload ? { payload } : {}), ...(input.target ? { target: input.target } : {}) },
        token: cred.token,
        idempotencyKey: keyFor(input['idempotency-key']),
      });
      started = r.data;
      startHeaders = r.headers;
      id = r.data.flowId;
      ctx.log(`note: inline run of ${input.file}; it uses your real hosted credentials, makes real outbound calls and counts against your run allowance. Nothing was saved to your flows; the run record is kept until ${r.data.expiresAt.slice(0, 16).replace('T', ' ')} UTC (read it with \`initfinity flows runs ${id}\`).`);
    } else {
      ({ id } = await resolveRef(ctx, apiUrl, input.flow!));
      const r = await apiRequest(ctx, apiUrl, 'post', '/flows/{id}/run', {
        params: { path: { id } },
        body: { ...(payload ? { payload } : {}), ...(input.target ? { target: input.target } : {}), ...(input.draft ? { draft: true } : {}) },
        token: cred.token,
        idempotencyKey: keyFor(input['idempotency-key']),
      });
      started = r.data;
      startHeaders = r.headers;
      if (input.draft) ctx.log('note: draft run; it uses your real hosted credentials, makes real outbound calls and counts against your run allowance. The flow stays switched off.');
    }
    const replayed = startHeaders.get('idempotent-replayed') === 'true';
    if (replayed) ctx.log(`note: this run was already started by an earlier call with the same idempotency key (${started.executionId})`);
    const extra = inline ? { inline: true as const, expiresAt: started.expiresAt } : {};
    if (!input.wait) return { id, ...extra, replayed, executionId: started.executionId, status: started.status, result: null, error: null, durationMs: null };

    const now = () => ctx.now?.() ?? Date.now();
    const deadline = now() + input.timeout * 1000;
    let last: Execution = { id: started.executionId, status: started.status, error: null };
    let delay = 500;
    while (!TERMINAL.has(last.status) && last.status !== 'waiting') {
      if (now() >= deadline) {
        throw new CliError('RUN_TIMEOUT', `Run ${started.executionId} was still ${last.status} after ${input.timeout} seconds`, {
          hint: `It may still finish. Check \`initfinity flows runs ${id} --execution ${started.executionId}\`.`,
        });
      }
      await sleepFor(ctx, delay);
      delay = Math.min(Math.round(delay * 1.5), 3000);
      ({ data: last } = await apiRequest(ctx, apiUrl, 'get', '/flows/{id}/executions/{executionId}', { params: { path: { id, executionId: started.executionId } }, token: cred.token }));
    }
    const out = { id, ...extra, replayed, executionId: started.executionId, status: last.status, result: last.result ?? null, error: last.error, durationMs: last.durationMs ?? null };
    if (last.status === 'failed') {
      // The error text belongs to the flow, so it is shown but never trusted; the envelope carries the full record.
      throw new CliError('RUN_FAILED', `Run ${started.executionId} failed${last.error ? `: ${last.error.slice(0, 300)}` : ''}`, { hint: 'Read the error above, or the run history with `initfinity flows runs`.' });
    }
    return out;
  },
  render: (d) => {
    const head = `Run ${d.executionId}: ${d.status}${d.durationMs ? ` in ${d.durationMs} ms` : ''}`;
    return d.result ? `${head}\n${d.result}` : head;
  },
});

export const flowsRuns = defineCommand({
  path: ['flows', 'runs'],
  summary: 'Show recent runs of a cloud flow',
  description: 'Lists the most recent runs with their status, newest first. Pass --execution to read one run in full, including its result.',
  keywords: ['executions', 'history', 'logs', 'results', 'status', 'cloud'],
  examples: [{ cmd: 'initfinity flows runs 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c', why: 'See the latest runs' }],
  input: z.object({
    flow: flowRef,
    limit: z.coerce.number().int().min(1).max(50).default(20).meta({ description: 'Runs to list (1 to 50)' }),
    execution: z.string().optional().meta({ description: 'Show this one run in full' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ id: z.string(), executions: z.array(execution).optional(), execution: execution.optional() }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: ['executions:read'],
  untrusted: ['executions[].error', 'execution.error', 'execution.result'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { id } = await resolveRef(ctx, apiUrl, input.flow);
    if (input.execution !== undefined) {
      if (!FLOW_ID.test(input.execution)) throw new CliError('USAGE_INVALID_VALUE', `Not an execution id: ${input.execution}`, { pointer: '--execution' });
      const { data } = await apiRequest(ctx, apiUrl, 'get', '/flows/{id}/executions/{executionId}', { params: { path: { id, executionId: input.execution } }, token: cred.token });
      return { id, execution: data };
    }
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/flows/{id}/executions', { params: { path: { id }, query: { limit: input.limit } }, token: cred.token });
    return { id, executions: data.executions };
  },
  render: (d) => {
    if (d.execution) return `${d.execution.id}  ${d.execution.status}${d.execution.draft ? '  (draft)' : ''}\n${d.execution.error ?? ''}${d.execution.result ?? ''}`.trimEnd();
    if (!d.executions?.length) return 'No runs yet.';
    return d.executions.map((e) => `${(e.createdAt ?? '').slice(0, 19).replace('T', ' ')}  ${e.id}  ${e.status.padEnd(9)}  ${e.durationMs ?? '-'} ms${e.draft ? '  (draft)' : ''}${e.error ? `  ${e.error.slice(0, 80)}` : ''}`).join('\n');
  },
});

const LOG_POLL_MIN_MS = 2000;
const LOG_POLL_MAX_MS = 15_000;
const LOG_MAX_FAILURES = 5;

/** Waits `ms`, or less when the person presses Ctrl-C, so a follow ends at once. */
function waitFor(ctx: CommandContext, ms: number): Promise<void> {
  if (ctx.sleep) return ctx.sleep(ms);
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      ctx.signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    ctx.signal?.addEventListener('abort', done, { once: true });
  });
}

const logEvent = z.object({
  id: z.string(),
  status: z.string(),
  error: z.string().nullable(),
  durationMs: z.number().nullable().optional(),
  draft: z.boolean().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export const flowsLogs = defineCommand({
  path: ['flows', 'logs'],
  summary: 'Show runs of a cloud flow as they happen',
  description:
    'Prints the latest runs oldest first, one line each (status, duration, first part of any error). With --follow it keeps checking and prints a line whenever a run starts or changes status, backing off from 2 to 15 seconds while nothing happens, until Ctrl-C or --timeout. ' +
    'This is a status tail: the cloud stores a run\'s status, result and error but no per-node log, so there is nothing finer to show yet. Read one run in full with `flows runs --execution`. With JSON output every line is {"event":"run","flowId","execution"} and the last is {"event":"end","reason","events"}.',
  keywords: ['tail', 'follow', 'stream', 'watch', 'status', 'runs', 'executions', 'cloud', 'monitor'],
  examples: [
    { cmd: 'initfinity flows logs 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c', why: 'See the last 10 runs' },
    { cmd: 'initfinity flows logs 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c --limit 3', why: 'See the last 3 runs (add --follow to keep watching; examples are run by the tests, which cannot wait)' },
  ],
  input: z.object({
    flow: flowRef,
    follow: z.boolean().default(false).meta({ description: 'Keep checking and print new runs and status changes' }),
    limit: z.coerce.number().int().min(1).max(50).default(10).meta({ description: 'Runs to show first (1 to 50)' }),
    timeout: z.coerce.number().int().min(1).max(3600).default(600).meta({ description: 'With --follow, stop after this many seconds (default 600)' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ id: z.string(), events: z.number(), reason: z.enum(['done', 'timeout', 'interrupted']) }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'NETWORK', 'RATE_LIMITED'],
  scopes: ['executions:read'],
  untrusted: ['execution.error'],
  effect: 'read',
  idempotent: true,
  silent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { id } = await resolveRef(ctx, apiUrl, input.flow);
    const write = ctx.stdio?.write ?? ctx.log;
    const machine = ctx.machine ?? true;
    const now = () => ctx.now?.() ?? Date.now();

    const seen = new Map<string, string>();
    let events = 0;
    const emit = (e: z.infer<typeof logEvent>) => {
      seen.set(e.id, e.status);
      events++;
      if (machine) write(JSON.stringify({ event: 'run', flowId: id, execution: e, untrusted: ['execution.error'] }));
      else write(`${(e.updatedAt ?? e.createdAt ?? '').slice(0, 19).replace('T', ' ')}  ${e.id}  ${e.status.padEnd(9)}  ${e.durationMs ?? '-'} ms${e.draft ? '  (draft)' : ''}${e.error ? `  ${e.error.slice(0, 120).replace(/\s+/g, ' ')}` : ''}`);
    };
    const fetchRuns = async (limit: number) => (await apiRequest(ctx, apiUrl, 'get', '/flows/{id}/executions', { params: { path: { id }, query: { limit } }, token: cred.token })).data.executions;
    const finish = (reason: 'done' | 'timeout' | 'interrupted') => {
      if (machine) write(JSON.stringify({ event: 'end', reason, events }));
      else if (input.follow) ctx.log(reason === 'timeout' ? `Stopped after ${input.timeout} seconds.` : reason === 'interrupted' ? 'Stopped.' : '');
      return { id, events, reason };
    };

    for (const e of [...(await fetchRuns(input.limit))].reverse()) emit(e);
    if (!input.follow) return finish('done');

    const deadline = now() + input.timeout * 1000;
    let delay = LOG_POLL_MIN_MS;
    let failures = 0;
    while (!ctx.signal?.aborted) {
      const remaining = deadline - now();
      if (remaining <= 0) return finish('timeout');
      await waitFor(ctx, Math.min(delay, remaining));
      if (ctx.signal?.aborted) break;
      let runs: z.infer<typeof logEvent>[];
      try {
        runs = await fetchRuns(50);
        failures = 0;
      } catch (err) {
        // A dropped connection or a rate limit should not end a long tail; anything else (sign-in, a deleted flow) should.
        if (!(err instanceof CliError) || (err.code !== 'NETWORK' && err.code !== 'RATE_LIMITED') || ++failures >= LOG_MAX_FAILURES) throw err;
        ctx.log(`warning: ${err.message}; trying again`);
        delay = Math.min(delay * 2, LOG_POLL_MAX_MS);
        continue;
      }
      let changed = false;
      for (const e of [...runs].reverse()) {
        if (seen.get(e.id) === e.status) continue;
        emit(e);
        changed = true;
      }
      delay = changed ? LOG_POLL_MIN_MS : Math.min(Math.round(delay * 1.5), LOG_POLL_MAX_MS);
    }
    return finish('interrupted');
  },
});

export const flowsSchedules = defineCommand({
  path: ['flows', 'schedules'],
  summary: 'List the schedules your live flows run on',
  description:
    'Shows each schedule the platform will really fire: the cron expression (UTC), when it last ran and when it runs next, soonest first. A schedule comes from an interval node in the flow, so you change it by editing the flow; a flow that is switched off has none. Pass a flow to see only its schedules.',
  keywords: ['cron', 'interval', 'timer', 'next run', 'recurring', 'cloud'],
  examples: [{ cmd: 'initfinity flows schedules', why: 'See what runs next' }, { cmd: 'initfinity flows schedules 3f2a9c4e-1b7d-4e55-9a0c-7d1e2f3a4b5c', why: 'Only one flow' }],
  input: z.object({
    flow: z.string().optional().meta({ positional: true, description: 'A flow id, or a .fdl file that is linked to one (default: all your flows)' }),
    limit: z.coerce.number().int().min(1).max(100).default(50).meta({ description: 'Schedules to list (1 to 100)' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({
    apiUrl: z.string(),
    schedules: z.array(z.object({ flowId: z.string(), flowName: z.string(), nodeId: z.string(), cron: z.string(), enabled: z.boolean(), lastRunAt: z.string().nullable(), nextRunAt: z.string() })),
  }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'NETWORK', 'RATE_LIMITED', 'USAGE_INVALID_VALUE'],
  scopes: ['flows:read'],
  untrusted: ['schedules[].flowName', 'schedules[].nodeId'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const flow = input.flow === undefined ? undefined : (await resolveRef(ctx, apiUrl, input.flow)).id;
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/schedules', { params: { query: { limit: input.limit, flow } }, token: cred.token });
    return { apiUrl, schedules: data.schedules };
  },
  render: (d) =>
    d.schedules.length
      ? d.schedules.map((s) => `${s.nextRunAt.slice(0, 16).replace('T', ' ')} UTC  ${s.cron.padEnd(14)}  ${s.flowName}  (${s.flowId})${s.enabled ? '' : '  paused'}`).join('\n')
      : 'No schedules. Only flows that are switched on and have an interval node are scheduled.',
});

export const usage = defineCommand({
  path: ['usage'],
  summary: 'Show this month\'s hosted-flow usage',
  description: 'Runs and outbound requests used this month against your plan, and when the counters reset. `used` is null when the counter could not be read, which is not the same as zero.',
  keywords: ['quota', 'limit', 'allowance', 'runs', 'plan', 'billing', 'cloud'],
  examples: [{ cmd: 'initfinity usage', why: 'See how many runs are left this month' }],
  input: z.object({ 'api-url': apiUrlInput }),
  output: z.object({
    apiUrl: z.string(),
    plan: z.string(),
    runs: z.object({ used: z.number().nullable(), limit: z.number() }),
    outbound: z.object({ used: z.number().nullable(), limit: z.number() }),
    resetAt: z.string(),
  }),
  errors: ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED'],
  scopes: ['account:read'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/usage', { token: cred.token });
    return { apiUrl, plan: data.plan, runs: { used: data.used, limit: data.limit }, outbound: data.outbound, resetAt: data.resetAt };
  },
  render: (d) => {
    const n = (v: number | null) => (v === null ? 'unknown' : String(v));
    return `${d.plan} plan\nRuns:      ${n(d.runs.used)} of ${d.runs.limit}\nOutbound:  ${n(d.outbound.used)} of ${d.outbound.limit}\nResets:    ${d.resetAt.slice(0, 10)}`;
  },
});
