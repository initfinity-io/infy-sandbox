#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Fails unless the release tag, packages/cli/package.json and the CLI's own version constant all agree.
//   node scripts/release/check-version.mjs v0.2.0    (prints the version on success)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const tag = process.argv[2] ?? '';
const m = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(tag);
if (!m) throw new Error(`Tag "${tag}" must look like v1.2.3 or v1.2.3-rc.1`);
const pkg = JSON.parse(readFileSync(`${root}packages/cli/package.json`, 'utf8')).version;
const constant = /CLI_VERSION = '([^']+)'/.exec(readFileSync(`${root}packages/cli/src/version.ts`, 'utf8'))?.[1];
if (pkg !== m[1] || constant !== m[1]) throw new Error(`Version mismatch: tag ${m[1]}, package.json ${pkg}, src/version.ts ${constant}`);
console.log(m[1]);
