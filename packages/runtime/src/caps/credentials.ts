// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { CapError } from './errors.js';

/** Host auth provider: the current value for a credential name, or undefined when missing or revoked. */
export interface CredentialStore {
  resolve(name: string): Promise<string | undefined> | string | undefined;
  /** The hosts this credential may be sent to, as the owner saved them (`api.example.com` or `*.example.com`). Absent means none were saved. */
  hosts?(name: string): Promise<readonly string[] | undefined> | readonly string[] | undefined;
  /**
   * Asked when a credential would go to a host that is neither saved for it nor a known provider. A host that can ask
   * its owner (the editor) answers and remembers a yes; a host that cannot (hosted runs) leaves it out, so the answer is no.
   */
  approveHost?(name: string, host: string): Promise<boolean> | boolean;
}

/** Resolves late, at effect time; a missing credential fails the activation before the call (IF3401, never retried). */
export async function resolveCredential(store: CredentialStore | undefined, name: string): Promise<string> {
  const value = await store?.resolve(name);
  if (value === undefined) throw new CapError('credential-unavailable', `The credential ${name} is not available.`);
  return value;
}

/** Model and webhook providers every credential may reach without being listed: the places such keys belong. */
export const KNOWN_CREDENTIAL_HOSTS: readonly string[] = ['api.openai.com', 'openrouter.ai', 'api.anthropic.com', 'localhost', '127.0.0.1', '[::1]'];

/** True when `host` is `pattern` or, for `*.example.com`, a subdomain of it. Both are compared in lower case. */
export function hostMatches(pattern: string, host: string): boolean {
  const p = pattern.trim().toLowerCase();
  const h = host.toLowerCase();
  return p.startsWith('*.') ? h.endsWith(p.slice(1)) : p === h;
}

/**
 * Lets a credential go to `host` only when its owner saved that host for it, it is a known provider, or the owner
 * approves it now. A shared flow can name any `url` or `baseUrl`, so without this a credential with the same name in
 * the receiver's vault would be sent wherever the flow says. Throws `permission-denied` before anything is sent.
 */
export async function assertCredentialHost(store: CredentialStore | undefined, name: string, host: string): Promise<void> {
  const h = host.toLowerCase();
  const saved = await store?.hosts?.(name);
  if (saved?.some((p) => hostMatches(p, h))) return;
  if (KNOWN_CREDENTIAL_HOSTS.some((p) => hostMatches(p, h))) return;
  if (await store?.approveHost?.(name, h)) return;
  throw new CapError('permission-denied', `The credential ${name} is not allowed to be sent to ${h}. Add the host to the credential's allowed hosts to permit it.`);
}
