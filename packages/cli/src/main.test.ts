// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { describe, expect, it } from 'vitest';
import { main, splitGlobalFlags, type MainIo } from './main.js';
import { CLI_VERSION } from './version.js';

function io(isTTY = false): MainIo & { out: string; err: string } {
  const o = { out: '', err: '', isTTY, env: {}, cwd: process.cwd(), stdout: (t: string) => void (o.out += t), stderr: (t: string) => void (o.err += t) };
  return o;
}

describe('main', () => {
  it('splits global flags and keeps arguments after --', () => {
    expect(splitGlobalFlags(['check', '--json', '-q', '--', '--json'])).toMatchObject({ json: true, quiet: true, rest: ['check', '--', '--json'] });
    expect(splitGlobalFlags(['--version']).version).toBe(true);
  });

  it('prints the top-level help with no arguments and command help with --help', async () => {
    const a = io();
    expect(await main([], a)).toBe(0);
    expect(a.out).toContain('Commands:');
    const b = io();
    expect(await main(['check', '--help'], b)).toBe(0);
    expect(b.out).toContain('Usage: initfinity check');
  });

  it('prints the envelope on stdout when not a TTY and human text on a TTY', async () => {
    const piped = io(false);
    expect(await main(['version'], piped)).toBe(0);
    expect(JSON.parse(piped.out)).toMatchObject({ ok: true, data: { version: expect.any(String) } });
    const tty = io(true);
    expect(await main(['version'], tty)).toBe(0);
    expect(tty.out).toBe(`${CLI_VERSION}\n`);
  });

  it('maps errors to exit codes, JSON on stdout for machines and text on stderr for humans', async () => {
    const m = io(false);
    expect(await main(['nope'], m)).toBe(2);
    expect(JSON.parse(m.out)).toMatchObject({ ok: false, error: { code: 'USAGE_UNKNOWN_COMMAND' } });
    const h = io(true);
    expect(await main(['nope', '--json'], h)).toBe(2);
    expect(JSON.parse(h.out).ok).toBe(false);
    const t = io(true);
    expect(await main(['check', '/definitely/missing.fdl'], t)).toBe(5);
    expect(t.err).toContain('error[NOT_FOUND]');
  });
});

describe('--text', () => {
  it('forces human output even when stdout is not a TTY', async () => {
    const m = io(false);
    expect(await main(['version', '--text'], m)).toBe(0);
    expect(m.out).toBe(`${CLI_VERSION}\n`);
  });
});
