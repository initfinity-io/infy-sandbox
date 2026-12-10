#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// CI guards for everything that is published: the packages, the staged npm package and the binaries.
//   1. workspace rules: shipped packages depend only on shipped ones, carry their license, and are publishable;
//      every other workspace package is `private`;
//   2. sources: no relative path out of a package;
//   3. artifacts: `npm pack` file lists and contents must not contain test helpers, stale build output, secrets or
//      local paths.
// Usage: node scripts/guards/public-packages.mjs [--tarball] [--binaries <dir>]

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// Extra rules for a checkout that holds more than what is published. Absent in the public repository.
const localRules = path.join(root, 'scripts/guards/local-rules.mjs');
const LOCAL = existsSync(localRules) ? await import(pathToFileURL(localRules).href) : null;
const present = (names) => names.filter((p) => existsSync(path.join(root, 'packages', p, 'package.json')));

const APACHE_DIRS = ['fdl', 'catalog', 'cli', 'sdk', 'client', 'vscode', 'plugin-sdk', 'flow-schema', 'node-api'];
const FSL_DIRS = ['runtime', 'host-node', 'nodes-std', 'toolchain'];
/** Apache-2.0 packages that ship publicly. `sdk` is the flow builder and `client` the hosted API client. */
export const PUBLIC_PACKAGES = present(APACHE_DIRS);
/** Source-available (FSL-1.1-ALv2) packages that also ship publicly. The CLI embeds them. */
export const FSL_PACKAGES = present(FSL_DIRS);
export const SHIPPED_PACKAGES = [...PUBLIC_PACKAGES, ...FSL_PACKAGES];
/** Package names that must not be depended on, even though no folder declares them. */
export const RETIRED_PACKAGES = LOCAL?.RETIRED_PACKAGES ?? [];
// pnpm and npm are .cmd files on Windows, which only a shell can start. Every argument here is fixed.
const SHELL = process.platform === 'win32';
/** Shipped packages whose workspace folder is never published itself: the CLI is staged, the extension packaged. */
export const PRIVATE_SHIPPED = ['cli', 'vscode'];

/** Shapes that must never appear in a published file: local paths, keys, connection strings. */
export const LEAK_PATTERNS = [
  // Placeholder users (/home/me, /home/runner, ...) are fine in fixtures; a real account name is not.
  { name: 'local home path', re: /(?:\/home\/|\/Users\/)(?!(?:me|u|user|you|name|example|runner|app|dev|test|alice|bob)\/)[A-Za-z0-9._-]+\/|[A-Z]:\\Users\\(?!(?:me|user|runner)\\)/ },
  { name: 'private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----|untrusted comment: minisign encrypted secret [k]ey/ },
  { name: 'cloud or API secret', re: /AKIA[0-9A-Z]{16}|sk_live_[A-Za-z0-9]{10,}|rk_live_[A-Za-z0-9]{10,}|sk-ant-[A-Za-z0-9_-]{10,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|whsec_[A-Za-z0-9]{10,}|xox[abp]-\\d{8,}-\\d{8,}-[A-Za-z0-9]{10,}/ },
  { name: 'database or cache URL', re: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s'"`]+/ },
  ...(LOCAL?.LEAK_PATTERNS ?? []),
];

/** Returns `name` for the first leak pattern found in `text`, else null. */
export function findLeak(text) {
  // The home directory of whoever runs the guard (a build log or a path in a comment would carry it).
  const home = homedir();
  if (home.length > 6 && text.includes(home)) return 'local home path';
  for (const { name, re } of LEAK_PATTERNS) if (re.test(text)) return name;
  return null;
}

/** Local exceptions that matched nothing since the process started. */
export const unusedAllowances = () => LOCAL?.unusedAllowances() ?? [];
const applyAllowances = (text, relPath) => LOCAL?.applyAllowances(text, relPath) ?? text;

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function workspaceIndex(root) {
  const index = new Map();
  for (const group of ['apps', 'packages', 'plugins']) {
    const dir = path.join(root, group);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const file = path.join(dir, name, 'package.json');
      if (existsSync(file)) {
        const pkg = readJson(file);
        index.set(pkg.name, { dir: path.join(dir, name), pkg });
      }
    }
  }
  return index;
}

function allDeps(pkg) {
  return Object.keys({
    ...pkg.dependencies,
    ...pkg.devDependencies,
    ...pkg.peerDependencies,
    ...pkg.optionalDependencies,
  });
}

const NOTHING = /(?!)/;
/** Workspace packages that are not published and must never be mentioned by one that is. */
export const closedPackages = (rootDir = root) => LOCAL?.closedPackages(rootDir, [...APACHE_DIRS, ...FSL_DIRS]) ?? [];
export const closedPattern = (rootDir = root) => LOCAL?.closedPattern(rootDir, [...APACHE_DIRS, ...FSL_DIRS]) ?? NOTHING;

/** Problems in the content of one published file. `relPath` is used for the exceptions and in messages. */
export function scanText(text, relPath, { closed = closedPattern(), localMarkers = true } = {}) {
  const body = applyAllowances(text, relPath);
  const problems = [];
  for (const { name, re } of localMarkers ? (LOCAL?.FORBIDDEN_CONTENT ?? []) : []) if (re.test(body)) problems.push(`${relPath} contains "${name}"`);
  const named = closed.exec(body);
  if (named) problems.push(`${relPath} names the closed package ${named[0]}`);
  const leak = findLeak(body);
  if (leak) problems.push(`${relPath} contains: ${leak}`);
  for (const re of LOCAL?.DENYLIST ?? []) {
    const hit = re.exec(body);
    if (hit) problems.push(`${relPath} names a provider: "${hit[0]}"`);
  }
  return problems;
}

function* allFiles(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) yield* allFiles(full);
    else yield full;
  }
}

/** Scans every file of a built folder, such as the staged npm package. */
export function scanDirectory(dir, { label = path.basename(dir), rootDir = root } = {}) {
  const closed = closedPattern(rootDir);
  const problems = [];
  for (const file of allFiles(dir)) {
    if (file.endsWith('.wasm')) continue;
    problems.push(...scanText(readFileSync(file, 'utf8'), `${label}/${path.relative(dir, file).split(path.sep).join('/')}`, { closed }));
  }
  return problems;
}

/**
 * Compiled binaries embed our bundle next to a whole JavaScript runtime, whose own strings would trip the broad
 * patterns. Only the markers that can come from this repository are searched.
 */
export function checkBinaries(dir, { rootDir = root } = {}) {
  const closed = closedPattern(rootDir);
  const home = homedir();
  const files = [...allFiles(dir)];
  const problems = files.length ? [] : [`no binaries in ${dir}`];
  for (const file of files) {
    const body = readFileSync(file, 'latin1');
    const name = path.basename(file);
    const named = closed.exec(body);
    if (named) problems.push(`${name} names the closed package ${named[0]}`);
    for (const { name: label, re } of LOCAL?.MARKERS ?? []) {
      const hit = re.exec(body);
      if (hit) problems.push(`${name} contains a ${label}: "${hit[0]}"`);
    }
    if (home.length > 6 && body.includes(`${home}/`)) problems.push(`${name} contains a local home path`);
  }
  return problems;
}

/** Returns a list of human-readable violations (empty when clean). */
export function checkDependencyGraph({ rootDir = root, packages = SHIPPED_PACKAGES } = {}) {
  const index = workspaceIndex(rootDir);
  const closed = new Set(closedPackages(rootDir));
  // A package under test is never "closed" to itself (fixtures use names outside the shipped lists).
  for (const name of packages) closed.delete(readJson(path.join(rootDir, 'packages', name, 'package.json')).name);
  const forbidden = new Set(RETIRED_PACKAGES);
  const problems = [];
  for (const name of packages) {
    const start = readJson(path.join(rootDir, 'packages', name, 'package.json')).name;
    const seen = new Set();
    const walk = (pkgName, chain) => {
      if (seen.has(pkgName)) return;
      seen.add(pkgName);
      const entry = index.get(pkgName);
      if (!entry) return;
      for (const dep of allDeps(entry.pkg)) {
        // A closed package with no dependencies of its own to walk is still a violation.
        if (forbidden.has(dep) || (closed.has(dep) && isShippedDir(rootDir, entry.dir))) {
          problems.push(`${start} reaches ${dep} via ${[...chain, pkgName, dep].join(' -> ')}`);
        } else if (index.has(dep)) {
          walk(dep, [...chain, pkgName]);
        }
      }
    };
    walk(start, []);
  }
  return problems;
}

const isShippedDir = (rootDir, dir) => [...APACHE_DIRS, ...FSL_DIRS].some((d) => path.join(rootDir, 'packages', d) === dir);

const namesOf = (rootDir, dirs) => new Set(dirs.map((p) => readJson(path.join(rootDir, 'packages', p, 'package.json')).name));

/**
 * Apache packages depend only on Apache packages, except the CLI, which also embeds the FSL ones. FSL packages may
 * depend on both. No shipped package depends on any other workspace package.
 */
export function checkPublicOnlyWorkspaceDeps({ rootDir = root, packages = PUBLIC_PACKAGES, fsl = FSL_PACKAGES } = {}) {
  const index = workspaceIndex(rootDir);
  const apacheNames = namesOf(rootDir, packages);
  const fslNames = namesOf(rootDir, fsl);
  const problems = [];
  for (const name of [...apacheNames, ...fslNames]) {
    const fslAllowed = fslNames.has(name) || name === '@initfinity/cli';
    for (const dep of allDeps(index.get(name)?.pkg ?? {})) {
      if (!index.has(dep) || apacheNames.has(dep) || (fslAllowed && fslNames.has(dep))) continue;
      problems.push(fslNames.has(dep) ? `${name} depends on the FSL package ${dep}` : `${name} depends on the non-public workspace package ${dep}`);
    }
  }
  return problems;
}

/** Every workspace package that does not ship must be `private: true`, so a stray `pnpm -r publish` cannot ship it. */
export function checkWorkspacePrivacy({ rootDir = root, packages = SHIPPED_PACKAGES, rootPackage = true } = {}) {
  const index = workspaceIndex(rootDir);
  const publicNames = namesOf(rootDir, packages);
  const problems = [];
  for (const [name, { dir, pkg }] of index) {
    if (publicNames.has(name)) continue;
    if (pkg.private !== true) problems.push(`${name} (${path.relative(rootDir, dir)}) is not "private": true, so it could be published by accident`);
  }
  if (rootPackage && existsSync(path.join(rootDir, 'package.json')) && readJson(path.join(rootDir, 'package.json')).private !== true) problems.push('the workspace root is not "private": true');
  return problems;
}

/**
 * Libraries published to npm must be publishable and point at their folder in the public repository (provenance
 * requires it). The CLI and the editor extension ship in other forms, so their workspace packages stay private.
 */
export function checkPublishMetadata({ rootDir = root, packages = SHIPPED_PACKAGES, privateShipped = PRIVATE_SHIPPED } = {}) {
  const problems = [];
  for (const folder of packages) {
    const pkg = readJson(path.join(rootDir, 'packages', folder, 'package.json'));
    if (privateShipped.includes(folder)) {
      if (pkg.private !== true) problems.push(`${pkg.name}: must stay "private": true; it is not published from its workspace folder`);
      continue;
    }
    if (pkg.private) problems.push(`${pkg.name}: is "private", so it cannot be published`);
    if (pkg.publishConfig?.access !== 'public') problems.push(`${pkg.name}: publishConfig.access is not "public"`);
    if (pkg.repository?.url !== PUBLIC_REPOSITORY || pkg.repository?.directory !== `packages/${folder}`) problems.push(`${pkg.name}: repository does not point at packages/${folder} in the public repository`);
  }
  return problems;
}

const PUBLIC_REPOSITORY = 'git+https://github.com/initfinity-io/infy.git';

const LICENSES = {
  apache: { id: 'Apache-2.0', text: /Apache License\s+Version 2\.0/ },
  fsl: { id: 'FSL-1.1-ALv2', text: /Functional Source License, Version 1\.1/ },
};

/** Shipped packages must declare their license (Apache-2.0 or FSL) and carry LICENSE and NOTICE files that ship. */
export function checkLicensing({ rootDir = root, packages = PUBLIC_PACKAGES, fsl = FSL_PACKAGES } = {}) {
  const problems = [];
  for (const name of [...packages, ...fsl]) {
    const want = fsl.includes(name) ? LICENSES.fsl : LICENSES.apache;
    const dir = path.join(rootDir, 'packages', name);
    const pkg = readJson(path.join(dir, 'package.json'));
    if (pkg.license !== want.id) problems.push(`${pkg.name}: license is "${pkg.license}", expected ${want.id}`);
    for (const f of ['LICENSE', 'NOTICE']) {
      if (!existsSync(path.join(dir, f))) problems.push(`${pkg.name}: missing ${f}`);
      else if (!(pkg.files ?? []).includes(f)) problems.push(`${pkg.name}: ${f} is not in "files", so it would not ship`);
    }
    // The catalog's generated data has its own license, which must ship with it.
    if (name === 'catalog') {
      if (!existsSync(path.join(dir, 'DATA-LICENSE'))) problems.push(`${pkg.name}: missing DATA-LICENSE`);
      else if (!(pkg.files ?? []).includes('DATA-LICENSE')) problems.push(`${pkg.name}: DATA-LICENSE is not in "files", so it would not ship`);
    }
    const lic = path.join(dir, 'LICENSE');
    if (existsSync(lic) && !want.text.test(readFileSync(lic, 'utf8'))) problems.push(`${pkg.name}: LICENSE is not ${want.id}`);
  }
  return problems;
}

function* sourceFiles(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) yield* sourceFiles(full);
    else if (/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(entry)) yield full;
  }
}

const IMPORT_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;

/**
 * Imports that leave a package or reach one that is not published, and in `src/` (comments and tests included)
 * mentions of anything the local rules forbid.
 */
export function checkSources({ rootDir = root, packages = SHIPPED_PACKAGES } = {}) {
  const problems = [];
  const closed = new Set(closedPackages(rootDir));
  for (const name of packages) closed.delete(readJson(path.join(rootDir, 'packages', name, 'package.json')).name);
  const mention = closedPattern(rootDir);
  for (const name of packages) {
    const pkgDir = path.join(rootDir, 'packages', name);
    for (const file of sourceFiles(pkgDir)) {
      const text = readFileSync(file, 'utf8');
      const rel = path.relative(rootDir, file).split(path.sep).join('/');
      const body = applyAllowances(text, rel);
      for (const m of body.matchAll(IMPORT_RE)) {
        const spec = m[1];
        if ([...closed].some((p) => spec === p || spec.startsWith(`${p}/`))) {
          problems.push(`${rel} imports ${spec}`);
        } else if (spec.startsWith('.')) {
          const target = path.resolve(path.dirname(file), spec);
          if (path.relative(pkgDir, target).startsWith('..')) problems.push(`${rel} imports ${spec}, which leaves the package`);
        }
      }
      if (!path.relative(pkgDir, file).startsWith(`src${path.sep}`)) continue;
      body.split('\n').forEach((line, i) => {
        const hit = mention.exec(line) ?? (LOCAL?.MARKERS ?? []).map(({ re }) => re.exec(line)).find(Boolean);
        if (hit) problems.push(`${rel}:${i + 1} mentions "${hit[0]}"`);
      });
    }
  }
  return problems;
}

/** Builds the packages and everything they depend on, in dependency order. */
function buildPackages(rootDir, packages) {
  const filters = [...namesOf(rootDir, packages)].flatMap((n) => ['--filter', `${n}...`]);
  execFileSync('pnpm', [...filters, 'run', 'build'], { cwd: rootDir, shell: SHELL, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 });
}

/** Packs each shipped package (after building) and inspects the file list and the file contents. */
export function checkTarballs({ build = true, rootDir = root, packages = SHIPPED_PACKAGES } = {}) {
  const problems = [];
  const closed = closedPattern(rootDir);
  if (build) buildPackages(rootDir, packages);
  // Vendored third-party license texts ship with the binaries, so they are scanned like any published file.
  const thirdParty = path.join(rootDir, 'scripts/release/third-party');
  if (existsSync(thirdParty)) problems.push(...scanDirectory(thirdParty, { label: 'scripts/release/third-party', rootDir }));
  for (const name of packages) {
    const pkgDir = path.join(rootDir, 'packages', name);
    const pkg = readJson(path.join(pkgDir, 'package.json'));
    const raw = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: pkgDir, shell: SHELL, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).toString();
    const [report] = JSON.parse(raw);
    for (const f of report.files) {
      if (/(^|\/)(src|node_modules)\//.test(f.path) || /\.test\./.test(f.path) || /\.map$/.test(f.path)) {
        problems.push(`${pkg.name}: unexpected file in tarball: ${f.path}`);
      }
      if (/(^|\/)(testing|fixtures?|__mocks__)(\.|\/)/.test(f.path) || /(^|\/)\.env/.test(f.path) || /\.(pem|key|p12|pfx)$/.test(f.path)) {
        problems.push(`${pkg.name}: test helper or secret-looking file in tarball: ${f.path}`);
      }
      // `tsc` never cleans dist, so the output of a deleted or moved source file would still be packed.
      const built = /^dist\/(?!bundle\/)(.+?)(?:\.d\.ts|\.js)$/.exec(f.path);
      if (built && existsSync(path.join(pkgDir, 'src')) && !['.ts', '.tsx', '.mts', '.d.ts', '.js', '.mjs'].some((ext) => existsSync(path.join(pkgDir, 'src', built[1] + ext)))) {
        problems.push(`${pkg.name}: ${f.path} has no source file (stale build output)`);
      }
      const full = path.join(pkgDir, f.path);
      if (existsSync(full) && statSync(full).isFile() && statSync(full).size < 5_000_000 && !f.path.endsWith('.wasm')) {
        problems.push(...scanText(readFileSync(full, 'utf8'), `packages/${name}/${f.path}`, { closed }));
      }
    }
    if (report.files.length === 0) problems.push(`${pkg.name}: tarball is empty`);
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tarball = process.argv.includes('--tarball');
  const bin = process.argv.indexOf('--binaries');
  const problems = [...checkLicensing(), ...checkDependencyGraph(), ...checkPublicOnlyWorkspaceDeps(), ...checkWorkspacePrivacy(), ...checkPublishMetadata(), ...checkSources()];
  // A stale exception is only knowable after the tarballs were scanned.
  if (tarball) problems.push(...checkTarballs(), ...unusedAllowances());
  if (bin > -1) problems.push(...checkBinaries(path.resolve(process.argv[bin + 1] ?? '')));
  if (problems.length > 0) {
    console.error(`[guard] ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`[guard] ok: ${SHIPPED_PACKAGES.join(', ')}`);
}
