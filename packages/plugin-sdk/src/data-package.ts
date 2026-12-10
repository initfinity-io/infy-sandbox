// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
/**
 * Checks for a data package: starter flows with no code. Pure and dependency-free, so the
 * CLI, the registry and the app run the same rules. Reading a flow needs the FDL parser and the node catalog, which
 * this package does not depend on, so the caller passes a `FlowInspector` that parses one flow and reports what it holds.
 */
import type { TemplateEntry } from './types.js';
import { FLOW_FILE, MAX_FLOW_FILES } from './package.js';

/**
 * Node types that run author code or a module, or hold another flow that could; a template may not use them.
 * (A flow that defines its own node types, `custom.*`, is refused as not built in.)
 */
export const FORBIDDEN_TEMPLATE_NODES: readonly string[] = ['std.code', 'app.python', 'app.wasm', 'std.subflow'];
export const MAX_TEMPLATE_NODES = 200;
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 300;

const CATEGORIES = ['monitoring', 'reporting', 'integration', 'ai', 'data', 'utilities'];
const TRIGGERS = ['cron', 'http', 'manual'];
const CREDENTIALS = ['webhookUrl', 'openaiKey'];
const SCHEDULES = ['every_5_min', 'every_10_min', 'every_15_min', 'daily_9am', 'weekly_monday', 'weekdays_9am'];
const ENTRY_KEYS = ['id', 'file', 'category', 'trigger', 'credentials', 'schedule', 'local', 'title', 'description'];
const LOCALES = ['en', 'de', 'es'] as const;
const TEMPLATE_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const dec = new TextDecoder('utf-8', { fatal: true });

/** What a caller learned by parsing one flow. Anything the parser or validator complained about goes in `problems`. */
export interface FlowSummary {
  nodeTypes: string[];
  nodeCount: number;
  /** Hostnames of literal URLs in url-type fields. Hosts built at run time are not found. */
  hosts: string[];
  /** Places where a secret appears to be embedded (a key, token or password value). */
  secrets: string[];
  /** Strict parse errors and validation errors against the built-in nodes, already worded. */
  problems: string[];
}

export type FlowInspector = (fdl: string) => FlowSummary;

/** The part of a parsed flow/1 flow a summary reads. */
export interface Flow1Like {
  nodes: Array<{ id: string; type: string; config?: unknown }>;
}

/**
 * What a flow/1 template holds, for a caller that has parsed it: node types, hosts and embedded secrets from each
 * node's config, and a problem for every type that is not built in. `problems` carries what the parser reported.
 */
export function summarizeFlow1(flow: Flow1Like, isBuiltIn: (type: string) => boolean, problems: string[] = []): FlowSummary {
  const all = [...problems];
  const nodeTypes: string[] = [];
  const hosts = new Set<string>();
  const secrets: string[] = [];
  for (const node of flow.nodes) {
    nodeTypes.push(node.type);
    if (!isBuiltIn(node.type)) all.push(`node "${node.id}" uses "${node.type}", which is not a built-in node`);
    const found = scanNodeData(node.config, node.id);
    found.hosts.forEach((h) => hosts.add(h));
    secrets.push(...found.secrets);
  }
  return { nodeTypes, nodeCount: flow.nodes.length, hosts: [...hosts], secrets, problems: all };
}

export interface DataPackageOptions {
  /** First-party packs must ship every locale (`en`, `de` and `es`); third parties need only English. */
  requireAllLocales?: boolean;
}

export interface DataPackageReport {
  /** One message per problem; empty means the package can be offered. */
  problems: string[];
  /** Every literal host the flows contact, sorted, for the install screen and the reviewer. */
  hosts: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function localizedProblems(value: unknown, what: string, max: number, all: boolean): string[] {
  if (!isObject(value)) return [`${what} must be an object with an en text`];
  const out: string[] = [];
  for (const key of Object.keys(value)) if (!(LOCALES as readonly string[]).includes(key)) out.push(`${what} has an unknown language "${key}"`);
  for (const loc of LOCALES) {
    const t = (value as Record<string, unknown>)[loc];
    if (t === undefined) {
      if (loc === 'en' || all) out.push(`${what} needs a ${loc} text`);
      continue;
    }
    if (typeof t !== 'string' || t.trim() === '') out.push(`${what}.${loc} must be text`);
    else if (t.length > max) out.push(`${what}.${loc} is longer than ${max} characters`);
    else if (/[\u0000-\u001f\u007f<>]/.test(t)) out.push(`${what}.${loc} may not contain control characters or angle brackets`);
  }
  return out;
}

/** Checks the manifest side of a data package: kind, empty capabilities, and the template list. */
export function templateEntryProblems(manifest: Record<string, unknown>, options: DataPackageOptions = {}): string[] {
  const out: string[] = [];
  if (manifest.kind !== 'data') out.push('manifest kind must be "data"');
  for (const key of ['capabilities', 'network', 'hooks', 'settings'] as const) {
    const v = manifest[key];
    if (v !== undefined && !(Array.isArray(v) && v.length === 0)) out.push(`a data package may not declare ${key}`);
  }
  const list = manifest.templates;
  if (!Array.isArray(list) || list.length === 0) return [...out, 'manifest templates must list at least one template'];
  if (list.length > MAX_FLOW_FILES) return [...out, `manifest templates may list at most ${MAX_FLOW_FILES}`];
  const ids = new Set<string>();
  const files = new Set<string>();
  list.forEach((raw, i) => {
    const at = `templates[${i}]`;
    if (!isObject(raw)) { out.push(`${at} must be an object`); return; }
    for (const k of Object.keys(raw)) if (!ENTRY_KEYS.includes(k)) out.push(`${at} has an unknown field "${k}"`);
    const e = raw as unknown as TemplateEntry;
    if (typeof e.id !== 'string' || !TEMPLATE_ID.test(e.id)) out.push(`${at}.id must be lowercase letters, digits, dash or underscore, up to 40`);
    else if (ids.has(e.id)) out.push(`${at}.id "${e.id}" is used twice`);
    else ids.add(e.id);
    if (typeof e.file !== 'string' || !FLOW_FILE.test(e.file)) out.push(`${at}.file must look like flows/name.fdl`);
    else if (files.has(e.file)) out.push(`${at}.file "${e.file}" is used twice`);
    else files.add(e.file);
    if (!CATEGORIES.includes(e.category as string)) out.push(`${at}.category must be one of ${CATEGORIES.join(', ')}`);
    if (!TRIGGERS.includes(e.trigger as string)) out.push(`${at}.trigger must be one of ${TRIGGERS.join(', ')}`);
    if (!Array.isArray(e.credentials) || e.credentials.some((c) => !CREDENTIALS.includes(c))) out.push(`${at}.credentials must be a list of ${CREDENTIALS.join(', ')}`);
    if (e.schedule !== undefined && !SCHEDULES.includes(e.schedule)) out.push(`${at}.schedule must be one of ${SCHEDULES.join(', ')}`);
    if (e.trigger === 'cron' && e.schedule === undefined) out.push(`${at} is a cron template and needs a schedule`);
    if (e.trigger !== 'cron' && e.schedule !== undefined) out.push(`${at}.schedule applies only to cron templates`);
    if (e.local !== undefined && typeof e.local !== 'boolean') out.push(`${at}.local must be true or false`);
    out.push(...localizedProblems(e.title, `${at}.title`, TITLE_MAX, !!options.requireAllLocales));
    out.push(...localizedProblems(e.description, `${at}.description`, DESCRIPTION_MAX, !!options.requireAllLocales));
  });
  return out;
}

/**
 * The whole data-package check: the manifest side, that every listed file is in the package and every flow file is
 * listed, and, for each flow, what `inspect` reports plus the rules that need no parser (forbidden node types, node
 * count, embedded secrets). A flow that fails does not stop the others from being checked.
 */
export function dataPackageProblems(manifest: Record<string, unknown>, files: Record<string, Uint8Array>, inspect: FlowInspector, options: DataPackageOptions = {}): DataPackageReport {
  const problems = templateEntryProblems(manifest, options);
  const hosts = new Set<string>();
  const entries = Array.isArray(manifest.templates) ? (manifest.templates as unknown[]).filter((e): e is TemplateEntry => isObject(e) && typeof e.file === 'string') : [];
  const listed = new Set(entries.map((e) => e.file));

  for (const name of Object.keys(files)) {
    if (FLOW_FILE.test(name) && !listed.has(name)) problems.push(`${name} is in the package but not listed in templates`);
  }
  for (const e of entries) {
    const label = e.file;
    const bytes = files[e.file];
    if (!bytes) { problems.push(`${label} is listed in templates but missing from the package`); continue; }
    let text: string;
    try { text = dec.decode(bytes); } catch { problems.push(`${label} is not valid UTF-8 text`); continue; }
    let summary: FlowSummary;
    try { summary = inspect(text); } catch (err) { problems.push(`${label} could not be read: ${err instanceof Error ? err.message : 'unknown error'}`); continue; }
    for (const m of summary.problems) problems.push(`${label}: ${m}`);
    const bad = [...new Set(summary.nodeTypes.filter((t) => FORBIDDEN_TEMPLATE_NODES.includes(t)))];
    if (bad.length) problems.push(`${label} uses ${bad.join(', ')}, which a template may not use because it runs code`);
    if (summary.nodeCount > MAX_TEMPLATE_NODES) problems.push(`${label} has ${summary.nodeCount} nodes; the limit is ${MAX_TEMPLATE_NODES}`);
    if (summary.nodeCount === 0) problems.push(`${label} has no nodes`);
    for (const s of summary.secrets) problems.push(`${label} appears to contain a secret at ${s}; templates hold no credentials`);
    for (const h of summary.hosts) hosts.add(h.toLowerCase());
  }
  return { problems, hosts: [...hosts].sort() };
}

const URL_IN_TEXT = /\bhttps?:\/\/[^\s"'<>`)\]}]+/gi;
const SECRET_KEY = /(api[_-]?key|token|secret|passw(or)?d|authorization|bearer|credential(?!id))/i;
const SECRET_VALUE: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /AKIA[0-9A-Z]{16}/,
  /sk-ant-[A-Za-z0-9_-]{10,}/,
  /sk_live_[A-Za-z0-9]{10,}/,
  /gh[pousr]_[A-Za-z0-9]{30,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
];
const MAX_DEPTH = 8;

/**
 * Finds literal hosts and apparent embedded secrets in one node's data. Shared by the registry scan and the CLI so
 * both judge a flow the same way. A secret is a token-shaped value, or a literal value under a key named like one
 * (`{{ }}` and `${ }` placeholders do not count).
 */
export function scanNodeData(data: unknown, id: string): { hosts: string[]; secrets: string[] } {
  const hosts = new Set<string>();
  const secrets: string[] = [];
  const walk = (value: unknown, path: string, key: string, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    if (typeof value === 'string') {
      for (const m of value.match(URL_IN_TEXT) ?? []) {
        try { hosts.add(new URL(m).hostname.toLowerCase()); } catch { /* not a URL */ }
      }
      if (SECRET_VALUE.some((re) => re.test(value))) secrets.push(path);
      else if (SECRET_KEY.test(key) && value.trim() !== '' && !value.includes('{{') && !/^\$?\{/.test(value)) secrets.push(path);
      return;
    }
    if (Array.isArray(value)) { value.forEach((v, i) => walk(v, `${path}[${i}]`, key, depth + 1)); return; }
    if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`, k, depth + 1);
  };
  walk(data, id, '', 0);
  return { hosts: [...hosts], secrets };
}
