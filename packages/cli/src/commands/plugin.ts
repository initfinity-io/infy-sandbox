// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { createHash } from 'node:crypto';
import path from 'node:path';
import { CATALOG_SCHEMA_VERSION, nodeSchema, type Catalog, type CatalogNode } from '@initfinity/catalog';
import { parseFlowFdl } from '@initfinity/fdl';
import type { stdRegistry } from '@initfinity/nodes-std';
import { FLOW_FILE, PACKAGE_FILES, PackageError, dataPackageProblems, packFiles, readPackage, registryManifestProblems, summarizeFlow1, type FlowInspector } from '@initfinity/plugin-sdk';
import type { FileSystem } from '../fs.js';
import { DEFAULT_API_URL, apiRequest, resolveApiUrl, resolveCredential } from '../api.js';
import { z } from 'zod/v4';
import { defineCommand } from '../define.js';
import { CliError } from '../errors.js';

const CAPABILITIES = ['ui', 'engine', 'commands', 'settings', 'hotkeys', 'fs', 'events', 'clipboard', 'credentials', 'notifications', 'outputs', 'canvas', 'rooms', 'assistant'] as const;
const NAME = /^[a-z][a-z0-9-]*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const NETWORK_HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const TYPE_KEY = /^[A-Za-z0-9_-]+$/;

const manifestSchema = z.looseObject({
  name: z.string().regex(NAME, 'must be kebab-case: lowercase letters, digits and hyphens, starting with a letter'),
  version: z.string().regex(SEMVER, 'must be a semver version such as 1.0.0'),
  description: z.string().optional(),
  author: z.string().optional(),
  license: z.string().max(100).optional(),
  security: z.string().max(200).optional(),
  apiVersion: z.string().optional(),
  capabilities: z.array(z.enum(CAPABILITIES)).optional(),
  hooks: z.array(z.enum(['beforeNodeExecute'])).optional(),
  settings: z.unknown().optional(),
  network: z.array(z.string().regex(NETWORK_HOST, 'must be an exact hostname such as api.example.com (no wildcard, IP address, port or path)')).optional(),
});

const SETTING_KEY = /^[A-Za-z0-9_-]{1,32}$/;
const settingField = z.looseObject({
  key: z.string().regex(SETTING_KEY, 'must be letters, digits, hyphens or underscores (up to 32)'),
  type: z.enum(['boolean', 'string', 'number', 'select', 'color']),
  label: z.string().min(1).max(80),
  description: z.string().min(1).max(240).optional(),
  default: z.union([z.string(), z.number(), z.boolean()]),
  options: z.array(z.looseObject({ value: z.string().min(1).max(80), label: z.string().min(1).max(80) })).min(1).max(20).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});
const settingsSchema = z.array(settingField).max(24);

const diagnostic = z.object({
  severity: z.enum(['error', 'warning']),
  code: z.string(),
  message: z.string(),
  file: z.string(),
});
type Diagnostic = z.infer<typeof diagnostic>;

/** `nodes.json` entries are catalog nodes with the boring parts defaulted. */
const NODE_DEFAULTS = { category: 'processor', runsIn: ['browser'], keywords: [], fields: [], ports: [], credentials: [] };

const output = z.object({
  dir: z.string(),
  name: z.string().optional(),
  version: z.string().optional(),
  nodes: z.array(z.string()),
  diagnostics: z.array(diagnostic),
  summary: z.object({ errors: z.number(), warnings: z.number() }),
  /** Where the catalog was written, when --out is given and there are no errors. */
  out: z.string().optional(),
});

function catalogRevision(nodes: CatalogNode[]): string {
  return createHash('sha256').update(JSON.stringify(nodes)).digest('hex').slice(0, 16);
}

/** The files of a plugin or template-pack folder that go into a package. */
async function folderFiles(fs: FileSystem, dir: string): Promise<Record<string, Uint8Array>> {
  const files: Record<string, Uint8Array> = {};
  for (const name of PACKAGE_FILES) {
    const file = path.join(dir, name);
    if (await fs.exists(file)) files[name] = await fs.readFile(file);
  }
  const flows = path.join(dir, 'flows');
  if (await fs.isDirectory(flows)) {
    for (const e of await fs.readdir(flows)) {
      const rel = `flows/${e.name}`;
      if (!e.isDirectory && FLOW_FILE.test(rel)) files[rel] = await fs.readFile(path.join(flows, e.name));
    }
  }
  return files;
}

/**
 * Reads one template flow the way the registry will: strict FDL 1, built-in node types, literal hosts, embedded secrets.
 * The headless registry knows the `std.*` types; an `app.*` type (an editor-only node) is accepted by name, since the
 * registry that publishes the pack holds the full list.
 */
function flowInspector(std: ReturnType<typeof stdRegistry>): FlowInspector {
  return (fdl) => {
    const result = parseFlowFdl(fdl, { strict: true });
    const problems = result.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message);
    return summarizeFlow1(result.flow, (type) => std.resolve(type) !== undefined || /^app\.[a-z][a-z0-9.-]*$/.test(type), problems);
  };
}

export default defineCommand({
  path: ['plugin', 'check'],
  summary: 'Validate a plugin and emit a catalog for initfinity.json',
  description:
    'Reads manifest.json, index.js and the optional nodes.json of a plugin folder. Plugin code is never run; it is only scanned for the exports and API calls the plugin loader expects. With --out, writes a catalog file that you list under extraCatalogs in initfinity.json so `check` knows the plugin nodes. Exits 3 when an error is found.',
  examples: [
    { cmd: 'initfinity plugin check plugins/my-plugin', why: 'Validate a plugin folder' },
    { cmd: 'initfinity plugin check plugins/my-plugin --out plugins/my-plugin.catalog.json', why: 'Also emit the catalog file for extraCatalogs' },
  ],
  input: z.object({
    dir: z.string().default('.').meta({ positional: true, description: 'Plugin folder (default: current directory)' }),
    out: z.string().optional().meta({ description: 'Write the catalog file here when the plugin has no errors' }),
  }),
  output,
  errors: ['NOT_FOUND'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  exitCode: (d) => (d.summary.errors > 0 ? 3 : 0),
  handler: async (input, ctx) => {
    const dir = path.resolve(ctx.cwd, input.dir);
    if (!(await ctx.fs.isDirectory(dir))) throw new CliError('NOT_FOUND', `${input.dir} is not a folder`, { pointer: input.dir });
    const diagnostics: Diagnostic[] = [];
    const add = (severity: Diagnostic['severity'], code: string, message: string, file: string) => diagnostics.push({ severity, code, message, file });

    // A template pack (manifest kind "data") has flows and no code; check it the way the registry will.
    const manifestPath = path.join(dir, 'manifest.json');
    if (await ctx.fs.exists(manifestPath)) {
      let probe: Record<string, unknown> | undefined;
      try { probe = JSON.parse(await ctx.fs.readText(manifestPath)) as Record<string, unknown>; } catch { /* reported below */ }
      if (probe && probe.kind === 'data') {
        const report = dataPackageProblems(probe, await folderFiles(ctx.fs, dir), flowInspector((await import('@initfinity/nodes-std')).stdRegistry()));
        for (const m of report.problems) add('error', 'invalid-template-pack', m, 'manifest.json');
        for (const m of registryManifestProblems(probe)) add('warning', 'registry-manifest', `${m}; the catalog refuses a pack without it`, 'manifest.json');
        if (!probe.description) add('warning', 'missing-description', 'manifest.json has no description', 'manifest.json');
        if (report.hosts.length) add('warning', 'template-hosts', `flows contact ${report.hosts.join(', ')}; a person reviews that before the pack is approved`, 'flows');
        const errors = diagnostics.filter((d) => d.severity === 'error').length;
        return {
          dir,
          ...(typeof probe.name === 'string' ? { name: probe.name } : {}),
          ...(typeof probe.version === 'string' ? { version: probe.version } : {}),
          nodes: [],
          diagnostics,
          summary: { errors, warnings: diagnostics.length - errors },
        };
      }
    }

    // manifest.json
    let name: string | undefined;
    let version: string | undefined;
    let declared: string[] = [];
    let declaredHooks: string[] = [];
    const manifestFile = path.join(dir, 'manifest.json');
    if (!(await ctx.fs.exists(manifestFile))) add('error', 'missing-manifest', 'manifest.json is missing', 'manifest.json');
    else {
      let raw: unknown;
      try {
        raw = JSON.parse(await ctx.fs.readText(manifestFile));
      } catch {
        add('error', 'invalid-manifest', 'manifest.json is not valid JSON', 'manifest.json');
      }
      if (raw !== undefined) {
        const parsed = manifestSchema.safeParse(raw);
        if (!parsed.success) {
          for (const i of parsed.error.issues) add('error', 'invalid-manifest', `${i.path.join('.') || 'manifest'}: ${i.message}`, 'manifest.json');
        } else {
          ({ name, version } = parsed.data);
          declared = parsed.data.capabilities ?? [];
          declaredHooks = parsed.data.hooks ?? [];
          if (parsed.data.settings !== undefined) {
            const st = settingsSchema.safeParse(parsed.data.settings);
            if (!st.success) {
              for (const i of st.error.issues) add('error', 'invalid-settings', `settings.${i.path.join('.')}: ${i.message}`, 'manifest.json');
            } else {
              const seen = new Set<string>();
              for (const f of st.data) {
                if (seen.has(f.key)) add('error', 'invalid-settings', `settings: key "${f.key}" appears twice`, 'manifest.json');
                seen.add(f.key);
                const ok = f.type === 'boolean' ? typeof f.default === 'boolean' : f.type === 'number' ? typeof f.default === 'number' : typeof f.default === 'string';
                if (!ok) add('error', 'invalid-settings', `settings.${f.key}: default does not fit type ${f.type}`, 'manifest.json');
                if (f.type === 'select' && !f.options) add('error', 'invalid-settings', `settings.${f.key}: a select needs options`, 'manifest.json');
                if (/token|password|passwd|secret|api[ _-]?key/i.test(`${f.key} ${f.label}`)) {
                  add('warning', 'secret-setting', `settings.${f.key}: settings are stored unencrypted in the workspace; use the credential flow for secrets`, 'manifest.json');
                }
              }
            }
          }
          for (const problem of registryManifestProblems(parsed.data as Record<string, unknown>)) add('warning', 'registry-manifest', `${problem}; the catalog refuses a plugin without it`, 'manifest.json');
          if (!parsed.data.description) add('warning', 'missing-description', 'manifest.json has no description', 'manifest.json');
        }
      }
    }

    // index.js (scanned, never executed)
    const indexFile = path.join(dir, 'index.js');
    if (!(await ctx.fs.exists(indexFile))) add('error', 'missing-entry', 'index.js is missing', 'index.js');
    else {
      const src = await ctx.fs.readText(indexFile);
      if (!/export\s+(?:async\s+)?function\s+register\b|export\s+(?:const|let)\s+register\b|export\s*\{[^}]*\bregister\b/.test(src)) {
        add('error', 'missing-register', 'index.js must export a register(api) function', 'index.js');
      }
      if (!/export\s+(?:const|let|var)\s+manifest\b|export\s*\{[^}]*\bmanifest\b/.test(src) && !(await ctx.fs.exists(manifestFile))) {
        add('warning', 'missing-manifest-export', 'index.js does not export a manifest', 'index.js');
      }
      const used = new Set([...src.matchAll(/\bapi\.([a-z]+)\b/g)].map((m) => m[1]));
      for (const cap of CAPABILITIES) {
        if (used.has(cap) && !declared.includes(cap)) add('warning', 'undeclared-capability', `index.js uses api.${cap} but manifest.json does not list the "${cap}" capability`, 'index.js');
      }
      const usesSetBody = /\.setBody\s*\(/.test(src);
      const usesBodyBinding = /\{body\.[A-Za-z0-9_-]+\}/.test(src);
      if (usesSetBody && !usesBodyBinding) {
        add('warning', 'setbody-unbound', 'index.js calls ctx.setBody but no body widget reads {body.key}; the values are never shown', 'index.js');
      }
      if (usesBodyBinding && !usesSetBody) {
        add('warning', 'body-binding-unset', 'index.js has a {body.key} binding but never calls ctx.setBody; the widget stays empty', 'index.js');
      }
      if (/\.openTab\s*\(/.test(src) && !/target\s*:\s*['"]tab['"]/.test(src)) {
        add('warning', 'opentab-no-view', "index.js calls ui.openTab but registers no view with target: 'tab'; openTab returns false", 'index.js');
      }
      if (/\bregisterNodeType\s*\(/.test(src)) {
        add('error', 'removed-api', 'api.engine.registerNodeType is not available to sandboxed plugins; define nodes with api.nodes.define({ typeKey, display, ports, run })', 'index.js');
      }
      if (/\bbeforeNodeExecute\b/.test(src) && !declaredHooks.includes('beforeNodeExecute')) {
        add('error', 'undeclared-hook', 'index.js taps beforeNodeExecute but manifest.json does not list it under "hooks"; the host refuses the tap', 'index.js');
      }
      if (/\b(beforeNodeExecute|afterNodeExecute)\b/.test(src) && !declared.includes('outputs')) {
        add('error', 'undeclared-capability', 'index.js taps a node hook, which needs the "outputs" capability in manifest.json; the host refuses the tap', 'index.js');
      }
      if (/\bmodifyNodeDefinitions\b/.test(src)) {
        add('error', 'removed-api', 'The modifyNodeDefinitions hook is gone; use api.nodes.patch(typeKey, { display, fields, keywords, example })', 'index.js');
      }
    }

    // nodes.json
    const nodes: CatalogNode[] = [];
    const nodesFile = path.join(dir, 'nodes.json');
    if (await ctx.fs.exists(nodesFile)) {
      let raw: unknown;
      try {
        raw = JSON.parse(await ctx.fs.readText(nodesFile));
      } catch {
        add('error', 'invalid-nodes', 'nodes.json is not valid JSON', 'nodes.json');
      }
      if (raw !== undefined) {
        if (!Array.isArray(raw)) add('error', 'invalid-nodes', 'nodes.json must be an array of node descriptions', 'nodes.json');
        else {
          const seen = new Set<string>();
          raw.forEach((entry, idx) => {
            const label = typeof entry?.typeKey === 'string' ? entry.typeKey : `#${idx + 1}`;
            const parsed = nodeSchema.safeParse({ ...NODE_DEFAULTS, ...(entry as object) });
            if (!parsed.success) {
              for (const i of parsed.error.issues) add('error', 'invalid-node', `${label}: ${i.path.join('.') || 'node'}: ${i.message}`, 'nodes.json');
              return;
            }
            const n = parsed.data;
            if (!TYPE_KEY.test(n.typeKey)) add('error', 'invalid-type-key', `${n.typeKey}: FDL type keys use letters, digits, hyphens and underscores only`, 'nodes.json');
            else if (name && !n.typeKey.startsWith(`${name}-`) && !n.typeKey.startsWith(`${name.replaceAll('-', '_')}_`)) {
              add('warning', 'unprefixed-type-key', `${n.typeKey}: start type keys with "${name}-" so they cannot collide with built-in nodes`, 'nodes.json');
            }
            if (seen.has(n.typeKey)) add('error', 'duplicate-type-key', `${n.typeKey} is described twice`, 'nodes.json');
            seen.add(n.typeKey);
            if (n.fields.some((f, i) => n.fields.findIndex((g) => g.key === f.key) !== i)) add('error', 'duplicate-field', `${n.typeKey}: two fields share a key`, 'nodes.json');
            nodes.push(n);
          });
        }
      }
    } else {
      add('warning', 'missing-nodes', 'nodes.json is missing; `initfinity check` will not know this plugin\'s nodes', 'nodes.json');
    }

    const errors = diagnostics.filter((d) => d.severity === 'error').length;
    let out: string | undefined;
    if (input.out && errors === 0) {
      const catalog: Catalog = {
        catalogSchema: CATALOG_SCHEMA_VERSION,
        catalogRevision: catalogRevision(nodes),
        appVersion: version ?? '0.0.0',
        generatedAt: new Date().toISOString(),
        lang: 'en',
        nodes,
      };
      out = path.resolve(ctx.cwd, input.out);
      await ctx.fs.writeFile(out, JSON.stringify(catalog, null, 2) + '\n');
    }
    return {
      dir,
      ...(name ? { name } : {}),
      ...(version ? { version } : {}),
      nodes: nodes.map((n) => n.typeKey),
      diagnostics,
      summary: { errors, warnings: diagnostics.length - errors },
      ...(out ? { out } : {}),
    };
  },
  render: (d) => {
    const lines = d.diagnostics.map((x) => `${x.file} ${x.severity} ${x.code}: ${x.message}`);
    lines.push(`${d.name ?? 'plugin'}${d.version ? ` ${d.version}` : ''}: ${d.nodes.length} node type${d.nodes.length === 1 ? '' : 's'}, ${d.summary.errors} error${d.summary.errors === 1 ? '' : 's'}, ${d.summary.warnings} warning${d.summary.warnings === 1 ? '' : 's'}`);
    if (d.out) lines.push(`Wrote ${d.out}; add it to "extraCatalogs" in initfinity.json.`);
    return lines.join('\n');
  },
});

export const pluginNew = defineCommand({
  path: ['plugin', 'new'],
  summary: 'Scaffold a plugin folder',
  description: 'Creates manifest.json, index.js, an empty nodes.json and README.md in a new folder named after the plugin. With --data it creates a template pack instead: manifest.json, flows/hello.fdl and README.md.',
  examples: [
    { cmd: 'initfinity plugin new acme-tools', why: 'Create plugins/acme-tools, or ./acme-tools when there is no plugins folder' },
    { cmd: 'initfinity plugin new acme-recipes --data', why: 'Create a template pack of starter flows' },
  ],
  input: z.object({
    name: z.string().meta({ positional: true, description: 'Plugin name: lowercase letters, digits and hyphens' }),
    out: z.string().optional().meta({ alias: 'o', description: 'Folder to create (default plugins/<name> when plugins/ exists, otherwise <name>)' }),
    force: z.boolean().default(false).meta({ description: 'Write into a folder that already has a manifest.json' }),
    data: z.boolean().default(false).meta({ description: 'Scaffold a template pack (starter flows, no code) instead of a plugin' }),
  }),
  output: z.object({ dir: z.string(), files: z.array(z.string()) }),
  errors: ['USAGE_INVALID_VALUE', 'CONFLICT'],
  scopes: [],
  effect: 'write',
  idempotent: false,
  handler: async (input, ctx) => {
    if (!NAME.test(input.name)) {
      throw new CliError('USAGE_INVALID_VALUE', `"${input.name}" is not a valid plugin name`, { pointer: 'name', hint: 'Use lowercase letters, digits and hyphens, starting with a letter.' });
    }
    const rel = input.out ?? ((await ctx.fs.isDirectory(path.resolve(ctx.cwd, 'plugins'))) ? path.join('plugins', input.name) : input.name);
    const dir = path.resolve(ctx.cwd, rel);
    if (!input.force && (await ctx.fs.exists(path.join(dir, 'manifest.json')))) {
      throw new CliError('CONFLICT', `${rel}/manifest.json already exists`, { pointer: rel, hint: 'Pick another name or pass --force.' });
    }
    const files: Record<string, string> = input.data ? {
      'manifest.json': JSON.stringify({
        name: input.name, version: '0.1.0', kind: 'data', description: 'Describe the starter flows in this pack', license: 'MIT', security: 'you@example.com',
        templates: [{ id: 'hello', file: 'flows/hello.fdl', category: 'utilities', trigger: 'manual', credentials: [], title: { en: 'Hello flow' }, description: { en: 'Shows a greeting in the log.' } }],
      }, null, 2) + '\n',
      'flows/hello.fdl': '#fdl 1\nflow "Hello flow"\ngreeting(std.const) value="Hello"\nlog(std.log)\ngreeting.out -> log.in\n',
      'README.md': `# ${input.name}\n\nAn Initfinity template pack: starter flows with no code.\n\n- \`manifest.json\` lists each template (id, file, category, trigger, credentials, title and description). English is required; \`de\` and \`es\` are optional.\n- \`flows/*.fdl\` are the flows. They may use built-in nodes only, hold no secrets, and cannot use code nodes.\n\nCheck and pack it:\n\n\`\`\`sh\ninitfinity plugin check .\ninitfinity plugin pack .\n\`\`\`\n`,
    } : {
      'manifest.json': JSON.stringify({ name: input.name, version: '0.1.0', description: 'Describe what this plugin adds', license: 'MIT', security: 'you@example.com', apiVersion: '0.1.0', capabilities: ['commands', 'notifications'] }, null, 2) + '\n',
      'index.js': `export const manifest = {
  name: '${input.name}',
  version: '0.1.0',
  description: 'Describe what this plugin adds',
  apiVersion: '0.1.0',
  capabilities: ['commands', 'notifications'],
};

/** @param {import('@initfinity/plugin-sdk').PluginAPI} api Every call returns a promise. */
export async function register(api) {
  await api.commands.register('${input.name}-hello', () => api.notifications.toast('Hello from ${input.name}'), 'Show a greeting');
}

// Optional: everything registered above is removed when the plugin stops.
export async function dispose() {}
`,
      'nodes.json': '[]\n',
      'README.md': `# ${input.name}\n\nAn Initfinity plugin.\n\n- \`manifest.json\` names and versions the plugin. Change \`license\` to the license users get and \`security\` to where people should report a security problem: the catalog requires both.\n- \`index.js\` exports \`manifest\` and \`register(api)\`; the plugin runs in a sandbox frame, so every \`api\` call is async and UI is declarative. Types: \`@initfinity/plugin-sdk\`.\n- \`nodes.json\` describes the node types the plugin adds, so \`initfinity check\` and editors know them. Each entry needs a \`typeKey\` starting with \`${input.name}-\` and a \`label\`; ports, fields and keywords are optional.\n\nCheck it and emit a catalog:\n\n\`\`\`sh\ninitfinity plugin check . --out ${input.name}.catalog.json\n\`\`\`\n\nThen list that file under \`extraCatalogs\` in \`initfinity.json\`.\n`,
    };
    for (const [file, text] of Object.entries(files)) await ctx.fs.writeFile(path.join(dir, file), text);
    return { dir: rel, files: Object.keys(files) };
  },
  render: (d) => `Created ${d.dir} (${d.files.join(', ')})`,
});

export const pluginPack = defineCommand({
  path: ['plugin', 'pack'],
  summary: 'Build a registry package (.ifp) from a plugin folder',
  description:
    'Packs manifest.json, index.js and the optional README.md and icon.png into <name>-<version>.ifp, a zip with stored entries that gives the same bytes every time. The registry signs the package after its own scan; you never sign it. Run `plugin check` first; pack only refuses what the registry would refuse outright.',
  examples: [{ cmd: 'initfinity plugin pack plugins/my-plugin', why: 'Write my-plugin-<version>.ifp in the current folder' }],
  input: z.object({
    dir: z.string().default('.').meta({ positional: true, description: 'Plugin folder (default: current directory)' }),
    out: z.string().optional().meta({ alias: 'o', description: 'Package file to write (default <name>-<version>.ifp in the current folder)' }),
  }),
  output: z.object({ file: z.string(), bytes: z.number(), sha256: z.string(), name: z.string(), version: z.string(), capabilities: z.array(z.string()), network: z.array(z.string()) }),
  errors: ['NOT_FOUND', 'USAGE_INVALID_VALUE'],
  scopes: [],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const dir = path.resolve(ctx.cwd, input.dir);
    if (!(await ctx.fs.isDirectory(dir))) throw new CliError('NOT_FOUND', `${input.dir} is not a folder`, { pointer: input.dir });
    const files = await folderFiles(ctx.fs, dir);
    try {
      const bytes = packFiles(files);
      const info = await readPackage(bytes);
      const file = input.out ?? `${info.manifest.name}-${info.manifest.version}.ifp`;
      await ctx.fs.writeFile(path.resolve(ctx.cwd, file), bytes);
      return { file, bytes: bytes.length, sha256: info.sha256, name: info.manifest.name, version: info.manifest.version, capabilities: info.manifest.capabilities, network: info.manifest.network };
    } catch (e) {
      if (e instanceof PackageError) throw new CliError('USAGE_INVALID_VALUE', e.message, { pointer: input.dir, hint: 'Run `plugin check` to see what to fix.' });
      throw e;
    }
  },
  render: (d) => `Wrote ${d.file} (${d.bytes} bytes)\nsha256 ${d.sha256}\nasks for: ${d.capabilities.join(', ') || 'no capabilities'}${d.network.length ? `; network: ${d.network.join(', ')}` : ''}`,
});

const apiUrlInput = z.string().optional().meta({ description: `API address (default ${DEFAULT_API_URL}, or INITFINITY_API_URL)` });
const scanOut = z.object({ blocked: z.array(z.string()), review: z.array(z.string()), notes: z.array(z.string()) });

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

export const pluginTerms = defineCommand({
  path: ['plugin', 'terms'],
  summary: 'Show the plugin developer terms',
  description: 'Prints the plugin developer terms and their version. Publishing needs the version accepted: pass it to `plugin publish --accept-terms`.',
  examples: [{ cmd: 'initfinity plugin terms', why: 'Read the terms before your first publish' }],
  input: z.object({ 'api-url': apiUrlInput }),
  output: z.object({ version: z.string(), text: z.string() }),
  errors: ['AUTH_REQUIRED', 'NETWORK', 'RATE_LIMITED'],
  scopes: ['plugins:publish'],
  untrusted: [],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/plugins/terms', { token: cred.token });
    return data;
  },
  render: (d) => `Version ${d.version}\n\n${d.text}`,
});

export const pluginPublish = defineCommand({
  path: ['plugin', 'publish'],
  summary: 'Upload a plugin to the catalog',
  description:
    'Packs a plugin folder (or takes a .ifp file from `plugin pack`) and uploads it. The catalog scans every version. A clean update of a plugin that was already reviewed is signed at once; a new plugin, or one asking for filesystem, assistant, credential, clipboard or network access, waits for a person to review it. A version the scan blocks is refused with the reasons. You must accept the developer terms once (`plugin terms`). At most 10 uploads an hour.',
  keywords: ['catalog', 'registry', 'upload', 'submit', 'release', 'cloud'],
  examples: [
    { cmd: 'initfinity plugin publish plugins/my-plugin --accept-terms v-test', why: 'Pack and upload; prints whether it is approved or waiting for review' },
    { cmd: 'initfinity plugin publish plugins/my-plugin --accept-terms v-test', why: 'Accept the terms version you read, then upload' },
  ],
  input: z.object({
    source: z.string().default('.').meta({ positional: true, description: 'Plugin folder or a .ifp file (default: current directory)' }),
    'accept-terms': z.string().optional().meta({ description: 'The terms version you have read (see `plugin terms`)' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ name: z.string(), version: z.string(), status: z.enum(['pending', 'approved']), scan: scanOut }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'USAGE_INVALID_VALUE', 'PUBLISH_BLOCKED', 'CONFLICT', 'NETWORK', 'RATE_LIMITED'],
  scopes: ['plugins:publish'],
  untrusted: [],
  effect: 'write',
  idempotent: false,
  handler: async (input, ctx) => {
    const target = path.resolve(ctx.cwd, input.source);
    let bytes: Uint8Array;
    if (target.endsWith('.ifp')) {
      if (!(await ctx.fs.exists(target))) throw new CliError('NOT_FOUND', `${input.source} does not exist`, { pointer: input.source });
      bytes = await ctx.fs.readFile(target);
    } else {
      if (!(await ctx.fs.isDirectory(target))) throw new CliError('NOT_FOUND', `${input.source} is not a folder or a .ifp file`, { pointer: input.source });
      const files = await folderFiles(ctx.fs, target);
      try {
        bytes = packFiles(files);
      } catch (e) {
        if (e instanceof PackageError) throw new CliError('USAGE_INVALID_VALUE', e.message, { pointer: input.source, hint: 'Run `plugin check` to see what to fix.' });
        throw e;
      }
    }
    let name: string;
    try {
      name = (await readPackage(bytes)).manifest.name;
    } catch (e) {
      if (e instanceof PackageError) throw new CliError('USAGE_INVALID_VALUE', e.message, { pointer: input.source });
      throw e;
    }
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'post', '/plugins/{name}/versions', {
      params: { path: { name } },
      body: { package: b64(bytes), ...(input['accept-terms'] !== undefined ? { acceptTerms: input['accept-terms'] } : {}) },
      token: cred.token,
    });
    return data;
  },
  render: (d) =>
    `${d.name} ${d.version}: ${d.status === 'approved' ? 'approved and signed; it is in the catalog' : 'uploaded; a person will review it before it is signed'}` +
    (d.scan.review.length ? `\nReview because: ${d.scan.review.join('; ')}` : '') +
    (d.scan.notes.length ? `\nNotes: ${d.scan.notes.join('; ')}` : ''),
});

export const pluginStatus = defineCommand({
  path: ['plugin', 'status'],
  summary: 'Show the review status of one of your plugin versions',
  description: 'Shows whether a version you uploaded is waiting for review, approved or rejected, with the scan findings and the reviewer\'s note. Only the plugin\'s author can see this.',
  examples: [{ cmd: 'initfinity plugin status my-plugin 1.0.0', why: 'Check whether the review has finished' }],
  input: z.object({
    name: z.string().meta({ positional: true, description: 'Plugin name' }),
    version: z.string().meta({ positional: true, description: 'Version, for example 1.0.0' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ name: z.string(), version: z.string(), status: z.enum(['pending', 'approved', 'rejected']), scan: scanOut, reviewNote: z.string().nullable(), createdAt: z.string() }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'NETWORK', 'RATE_LIMITED'],
  scopes: ['plugins:publish'],
  untrusted: ['reviewNote'],
  effect: 'read',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'get', '/plugins/{name}/versions/{version}', { params: { path: { name: input.name, version: input.version } }, token: cred.token });
    return { ...data, createdAt: String(data.createdAt) };
  },
  render: (d) => `${d.name} ${d.version}: ${d.status}${d.reviewNote ? `\nReviewer: ${d.reviewNote}` : ''}${d.scan.blocked.length ? `\nBlocked: ${d.scan.blocked.join('; ')}` : ''}${d.scan.review.length ? `\nReview because: ${d.scan.review.join('; ')}` : ''}`,
});

export const pluginWithdraw = defineCommand({
  path: ['plugin', 'withdraw'],
  summary: 'Hide one of your plugins from the catalog',
  description: 'Hides every version of the plugin: the catalog stops offering it and no updates ship. People who already installed it keep their working copies, and Initfinity keeps the stored packages. Publishing a new version makes the plugin visible again. Only the plugin\'s author can do this.',
  keywords: ['unpublish', 'hide', 'remove', 'catalog', 'registry', 'cloud'],
  examples: [{ cmd: 'initfinity plugin withdraw my-plugin', why: 'Take my-plugin out of the catalog' }],
  input: z.object({
    name: z.string().meta({ positional: true, description: 'Plugin name' }),
    'api-url': apiUrlInput,
  }),
  output: z.object({ name: z.string(), hidden: z.number() }),
  errors: ['AUTH_REQUIRED', 'NOT_FOUND', 'NETWORK', 'RATE_LIMITED'],
  scopes: ['plugins:publish'],
  effect: 'write',
  idempotent: true,
  handler: async (input, ctx) => {
    const apiUrl = resolveApiUrl(ctx, input['api-url']);
    const cred = await resolveCredential(ctx, apiUrl);
    const { data } = await apiRequest(ctx, apiUrl, 'post', '/plugins/{name}/withdraw', { params: { path: { name: input.name } }, token: cred.token });
    return data;
  },
  render: (d) => `${d.name} is hidden from the catalog (${d.hidden} version${d.hidden === 1 ? '' : 's'}). Installed copies keep working.`,
});
