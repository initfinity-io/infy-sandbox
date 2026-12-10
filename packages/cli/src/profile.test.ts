// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { resolveApiUrl } from './api.js';
import { CliError } from './errors.js';
import { memoryFs } from './fs.js';
import { splitGlobalFlags } from './main.js';
import { resolveProfile } from './profile.js';

const config = JSON.stringify({ profiles: { staging: { apiUrl: 'https://staging.example.com' }, local: { apiUrl: 'http://localhost:8787' } }, defaultProfile: 'staging' });
const fs = () => memoryFs({ '/p/initfinity.json': config });

describe('profiles', () => {
  it('reads --profile with a space or an equals sign', () => {
    expect(splitGlobalFlags(['whoami', '--profile', 'staging']).profile).toBe('staging');
    expect(splitGlobalFlags(['whoami', '--profile=local']).profile).toBe('local');
    expect(splitGlobalFlags(['x', '--', '--profile', 'a']).profile).toBeUndefined();
  });

  it('chooses flag, then INITFINITY_PROFILE, then defaultProfile', async () => {
    expect(await resolveProfile({ fs: fs(), cwd: '/p', env: {}, flag: 'local' })).toEqual({ name: 'local', apiUrl: 'http://localhost:8787' });
    expect(await resolveProfile({ fs: fs(), cwd: '/p/sub', env: { INITFINITY_PROFILE: 'local' } })).toMatchObject({ name: 'local' });
    expect(await resolveProfile({ fs: fs(), cwd: '/p', env: {} })).toMatchObject({ name: 'staging' });
    expect(await resolveProfile({ fs: memoryFs(), cwd: '/p', env: {} })).toBeUndefined();
  });

  it('refuses an unknown profile and lists the known ones', async () => {
    const err = await resolveProfile({ fs: fs(), cwd: '/p', env: {}, flag: 'prod' }).catch((e) => e);
    expect(err).toBeInstanceOf(CliError);
    expect(err.code).toBe('USAGE_INVALID_VALUE');
    expect(err.hint).toContain('staging, local');
    const none = await resolveProfile({ fs: memoryFs(), cwd: '/p', env: {}, flag: 'prod' }).catch((e) => e);
    expect(none.hint).toContain('"profiles"');
  });

  it('ignores a broken initfinity.json unless a profile was asked for', async () => {
    const bad = memoryFs({ '/p/initfinity.json': '{nope' });
    expect(await resolveProfile({ fs: bad, cwd: '/p', env: {} })).toBeUndefined();
    await expect(resolveProfile({ fs: bad, cwd: '/p', env: {}, flag: 'a' })).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
  });

  it('rejects a defaultProfile that is not defined', async () => {
    const f = memoryFs({ '/p/initfinity.json': JSON.stringify({ defaultProfile: 'x', profiles: {} }) });
    await expect(resolveProfile({ fs: f, cwd: '/p', env: {}, flag: 'x' })).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
  });

  it('puts the profile below --api-url and INITFINITY_API_URL and above production', () => {
    const profile = { name: 'staging', apiUrl: 'https://staging.example.com' };
    expect(resolveApiUrl({ env: {}, profile })).toBe('https://staging.example.com');
    expect(resolveApiUrl({ env: { INITFINITY_API_URL: 'https://env.example.com' }, profile })).toBe('https://env.example.com');
    expect(resolveApiUrl({ env: {}, profile }, 'https://flag.example.com')).toBe('https://flag.example.com');
    expect(resolveApiUrl({ env: {} })).toBe('https://initfinity.io');
  });

  it('applies the same https and bare-address rules to a profile address', () => {
    expect(() => resolveApiUrl({ env: {}, profile: { name: 'a', apiUrl: 'http://example.com' } })).toThrow(/https/);
    expect(() => resolveApiUrl({ env: {}, profile: { name: 'a', apiUrl: 'https://example.com/x' } })).toThrow(/bare/);
  });
});
