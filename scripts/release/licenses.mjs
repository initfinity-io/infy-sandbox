// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
// The license of the distributed command (the `initfinity` npm package and the standalone binaries) and the files
// that must travel with it. The command is built from Apache-2.0 packages and FSL-1.1-ALv2 packages.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTICES_FILE } from './notices.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

export const DIST_LICENSE = 'Apache-2.0 AND FSL-1.1-ALv2';
/** Package folders under packages/ that are inlined into the command and are under FSL-1.1-ALv2. */
export const BUNDLED_FSL = ['runtime', 'host-node', 'nodes-std', 'toolchain'];

const read = (...parts) => readFileSync(path.join(root, 'packages', ...parts), 'utf8');

/** Notices for the Bun runtime in the binaries; named for the version the release workflow builds with. */
export const BUN_NOTICES = 'third-party/bun-1.4.4.md';

/** Written by packages/cli/scripts/bundle.mjs from what it inlined. */
function thirdPartyNotices() {
  const file = path.join(root, 'packages/cli/dist', NOTICES_FILE);
  if (!existsSync(file)) throw new Error('Run `pnpm --filter @initfinity/cli build` first');
  return readFileSync(file, 'utf8');
}

const componentNotice = () => `
Licenses of the components
--------------------------

This distribution is licensed as ${DIST_LICENSE}.

The following components are included in it under the Functional Source License,
Version 1.1, ALv2 Future License (see LICENSE-FSL):

${BUNDLED_FSL.map((p) => `  - ${JSON.parse(read(p, 'package.json')).name}`).join('\n')}

Each version of these components becomes available under the Apache License,
Version 2.0 on the second anniversary of the date that version was made available.

The remaining Initfinity code is under the Apache License, Version 2.0 (see
LICENSE). The catalog data is under the Initfinity Catalog Data License (see
DATA-LICENSE). Third-party components are under their own licenses (see
${NOTICES_FILE}).
`;

/** File name -> content for the license files that ship with the command. */
export function licenseFiles() {
  return {
    LICENSE: read('cli', 'LICENSE'),
    'LICENSE-FSL': read(BUNDLED_FSL[0], 'LICENSE'),
    'DATA-LICENSE': read('catalog', 'DATA-LICENSE'),
    NOTICE: read('cli', 'NOTICE').replace('(cli package)', '(command line)') + componentNotice(),
    [NOTICES_FILE]: thirdPartyNotices(),
  };
}

/** The same files, and the notices for the embedded Bun runtime, as one release asset next to the binaries. */
export function combinedLicenses() {
  const rule = '='.repeat(80);
  const bun = readFileSync(new URL(BUN_NOTICES, import.meta.url), 'utf8');
  return Object.entries({ ...licenseFiles(), 'THIRDPARTY-NOTICES (Bun runtime)': bun })
    .map(([name, text]) => `${rule}\n${name}\n${rule}\n\n${text.trim()}\n`)
    .join('\n');
}
