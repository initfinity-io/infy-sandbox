// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { assertCredentialHost, hostMatches, type CredentialStore } from './credentials.js';

const store = (over: Partial<CredentialStore> = {}): CredentialStore => ({ resolve: () => 'secret', ...over });

describe('credential hosts', () => {
  it('matches an exact host or a subdomain of a wildcard, never the apex of a wildcard', () => {
    expect(hostMatches('api.example.com', 'API.Example.com')).toBe(true);
    expect(hostMatches('*.example.com', 'a.b.example.com')).toBe(true);
    expect(hostMatches('*.example.com', 'example.com')).toBe(false);
    expect(hostMatches('*.example.com', 'evilexample.com')).toBe(false);
    expect(hostMatches('example.com', 'a.example.com')).toBe(false);
  });

  it('allows a saved host and refuses another with permission-denied, without asking when no one can be asked', async () => {
    const s = store({ hosts: () => ['api.example.com', '*.corp.test'] });
    await expect(assertCredentialHost(s, 'c', 'api.example.com')).resolves.toBeUndefined();
    await expect(assertCredentialHost(s, 'c', 'x.corp.test')).resolves.toBeUndefined();
    await expect(assertCredentialHost(s, 'c', 'evil.test')).rejects.toMatchObject({ slug: 'permission-denied' });
  });

  it('refuses every host for a credential with no saved list and no way to ask (hosted runs)', async () => {
    await expect(assertCredentialHost(store(), 'c', 'evil.test')).rejects.toMatchObject({ slug: 'permission-denied' });
    await expect(assertCredentialHost(undefined, 'c', 'evil.test')).rejects.toMatchObject({ slug: 'permission-denied' });
  });

  it('lets a credential reach known providers without being listed', async () => {
    for (const h of ['api.openai.com', 'openrouter.ai', 'localhost']) await expect(assertCredentialHost(store(), 'c', h)).resolves.toBeUndefined();
  });

  it('asks the owner for any other host, and a no refuses it', async () => {
    const asked: string[] = [];
    const yes = store({ approveHost: (n, h) => { asked.push(`${n}@${h}`); return true; } });
    await expect(assertCredentialHost(yes, 'c', 'Hook.Example.test')).resolves.toBeUndefined();
    expect(asked).toEqual(['c@hook.example.test']);
    await expect(assertCredentialHost(store({ approveHost: () => false }), 'c', 'evil.test')).rejects.toMatchObject({ slug: 'permission-denied' });
  });

  it('does not ask about a host that is already saved', async () => {
    let asked = 0;
    await assertCredentialHost(store({ hosts: () => ['a.test'], approveHost: () => { asked++; return true; } }), 'c', 'a.test');
    expect(asked).toBe(0);
  });
});
