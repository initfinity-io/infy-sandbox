// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Removes comments from a package's built JavaScript, keeping the license header. Declaration files are left alone,
// so their documentation still shows in editors. Run from the package folder, after tsc:
//   node ../../scripts/release/strip-comments.mjs dist
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// The package's own TypeScript: the repository root need not depend on it.
const ts = createRequire(path.resolve('package.json'))('typescript');

function* jsFiles(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    // `bundle/` is minified by the bundler, which drops comments itself.
    if (statSync(full).isDirectory()) {
      if (name !== 'bundle') yield* jsFiles(full);
    } else if (/\.[cm]?js$/.test(name)) yield full;
  }
}

export function stripComments(source) {
  const lines = source.split('\n');
  const shebang = lines[0]?.startsWith('#!') ? [lines.shift()] : [];
  const header = [];
  while (/^\/\/ (SPDX-License-Identifier|Copyright)/.test(lines[0] ?? '')) header.push(lines.shift());
  const { outputText } = ts.transpileModule(lines.join('\n'), {
    compilerOptions: { removeComments: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, newLine: ts.NewLineKind.LineFeed },
  });
  return [...shebang, ...header, outputText].join('\n');
}

if (process.argv[2]) {
  for (const file of jsFiles(path.resolve(process.argv[2]))) writeFileSync(file, stripComments(readFileSync(file, 'utf8')));
}
