// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { CredentialStore } from '@initfinity/runtime';

const envName = (name: string): string => `INFY_CRED_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;

/**
 * Credentials from explicit environment entries: `INFY_CRED_<NAME>`. Nothing else in the environment is
 * readable. `INFY_CRED_<NAME>_HOSTS` lists the hosts the credential may be sent to (comma separated, `*.example.com`
 * allowed); without it the credential goes only to known model providers, and nothing can ask.
 */
export function envCredentials(env: { [k: string]: string | undefined } = process.env): CredentialStore {
  return {
    resolve: (name) => env[envName(name)],
    hosts: (name) => env[`${envName(name)}_HOSTS`]?.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
  };
}
