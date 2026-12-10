#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// Writes `checksums.txt` (sha256sum format) for every initfinity-* file in a directory.
//   node scripts/release/checksums.mjs dist/release
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('usage: checksums.mjs <dir>');
const files = readdirSync(dir).filter((f) => f.startsWith('initfinity-')).sort();
if (files.length === 0) throw new Error(`No initfinity-* files in ${dir}`);
const lines = files.map((f) => `${createHash('sha256').update(readFileSync(path.join(dir, f))).digest('hex')}  ${f}`);
writeFileSync(path.join(dir, 'checksums.txt'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
