// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Third-party notices for a bundle. The bundlers strip license comments, so the license texts of everything they
// inline are written to a file that ships next to the bundle. The package list comes from the esbuild metafile, so
// it is what was actually bundled, not what package.json declares.
//   node ../../scripts/release/notices.mjs "<product>"   (from a package folder, after its bundler)
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const NOTICES_FILE = 'THIRDPARTY-NOTICES.txt';

const LICENSE_FILE = /^(licen[sc]e|copying|unlicense)(\.|-|$)/i;
const NOTICE_FILE = /^notice(\.|$)/i;
const PERMISSION = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** The package folder that holds a file: the nearest package.json that names a package. */
export function packageDirOf(file) {
  for (let dir = path.dirname(realpathSync(file)); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const manifest = path.join(dir, 'package.json');
    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name) return dir;
  }
  throw new Error(`No package.json above ${file}`);
}

/** Folders of the packages that have code in the output of an esbuild build. */
export function bundledPackageDirs(metafile, workingDir) {
  const inputs = Object.values(metafile.outputs).flatMap((output) =>
    Object.entries(output.inputs).filter(([, input]) => input.bytesInOutput > 0).map(([file]) => file),
  );
  // Workspace packages resolve to packages/<name>, so only third-party code is left under node_modules.
  const files = new Set(inputs.map((f) => path.resolve(workingDir, f)).filter((f) => existsSync(f) && realpathSync(f).includes(`${path.sep}node_modules${path.sep}`)));
  return [...new Set([...files].map(packageDirOf))];
}

const texts = (dir, pattern) =>
  readdirSync(dir).filter((n) => pattern.test(n)).sort().map((n) => readFileSync(path.join(dir, n), 'utf8').replace(/\r\n/g, '\n').trim()).filter(Boolean);

/** License text of one package. Throws rather than leave a package without one. */
function licenseOf(dir, pkg) {
  const found = [...texts(dir, LICENSE_FILE), ...texts(dir, NOTICE_FILE)];
  if (texts(dir, LICENSE_FILE).length) return found.join('\n\n');
  // The package ships no license file: only a plain MIT declaration can be reconstructed from the manifest.
  const author = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
  if (pkg.license !== 'MIT' || !author) throw new Error(`No license text for ${pkg.name}@${pkg.version} (${pkg.license ?? 'undeclared'})`);
  return [`MIT License\n\nCopyright (c) ${author.replace(/\s*<[^>]*>/g, '').trim()}\n\n${PERMISSION}`, ...found].join('\n\n');
}

/** The notices document for the given package folders; `product` names what they are included in. */
export function notices(product, dirs) {
  const groups = new Map(); // text -> Set<"name@version">
  for (const dir of dirs) {
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const text = licenseOf(dir, pkg);
    if (!groups.has(text)) groups.set(text, new Set());
    groups.get(text).add(`${pkg.name}@${pkg.version}`);
  }
  const sections = [...groups]
    .map(([text, ids]) => ({ text, ids: [...ids].sort() }))
    .sort((a, b) => a.ids[0].localeCompare(b.ids[0], 'en'))
    .map(({ text, ids }) => `${ids.map((id) => ` - ${id}`).join('\n')}\n\n${text}`);
  return `Third-party software notices\n\n${product} includes the open source packages below, each under its own license.\n\n${sections.join('\n\n-----------\n\n')}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const meta = JSON.parse(readFileSync('node_modules/.cache/bundle-meta.json', 'utf8'));
  const dirs = new Set([...bundledPackageDirs(meta, process.cwd()), ...(meta.copied ?? []).map(packageDirOf)]);
  writeFileSync(path.join('dist', NOTICES_FILE), notices(process.argv[2], dirs));
  console.log(`notices: ${dirs.size} third-party packages -> dist/${NOTICES_FILE}`);
}
