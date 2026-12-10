// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Bundles the CLI into a few files so Node loads hundreds of small modules as one. Command modules stay
// separate chunks (dynamic imports), so a command that does not run is not even parsed.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
rmSync(`${root}dist/bundle`, { recursive: true, force: true });

const { metafile } = await build({
  absWorkingDir: root,
  // worker-entry is the sandbox worker thread: the host starts it by file name, so it must sit next to the chunk that holds the sandbox.
  entryPoints: { version: 'src/version.ts', main: 'src/main.ts', 'worker-entry': 'node_modules/@initfinity/host-node/dist/worker-entry.js' },
  outdir: 'dist/bundle',
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  minify: true,
  legalComments: 'none',
  metafile: true,
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" },
  logLevel: 'warning',
});

// The sandbox loads QuickJS as a wasm file that sits next to the module that starts it. Find it through the
// quickjs-emscripten package the host depends on and copy it beside the worker.
const hostDir = realpathSync(`${root}node_modules/@initfinity/host-node`);
const quickjsDir = path.dirname(realpathSync(createRequire(`${hostDir}/package.json`).resolve('quickjs-emscripten')));
const wasm = createRequire(`${quickjsDir}/package.json`).resolve('@jitl/quickjs-wasmfile-release-sync/wasm');
copyFileSync(wasm, `${root}dist/bundle/emscripten-module.wasm`);

// Minification drops license comments: record what went in, for the notices step of the build script.
// The wasm is copied rather than bundled, so it is listed separately.
mkdirSync(`${root}node_modules/.cache`, { recursive: true });
writeFileSync(`${root}node_modules/.cache/bundle-meta.json`, JSON.stringify({ ...metafile, copied: [wasm] }));
