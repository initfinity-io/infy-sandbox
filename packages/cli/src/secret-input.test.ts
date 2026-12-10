// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { readSecret, type SecretInput } from './secret-input.js';

const piped = (text: string): SecretInput['input'] => Readable.from([Buffer.from(text)]) as unknown as SecretInput['input'];

/** A terminal stand-in: records raw-mode changes and lets a test type keys. */
function terminal() {
  const emitter = new EventEmitter();
  const raw: boolean[] = [];
  const input = Object.assign(emitter, {
    isTTY: true,
    setRawMode: (on: boolean) => void raw.push(on),
    resume: () => undefined,
    pause: () => undefined,
    setEncoding: () => undefined,
  });
  const out: string[] = [];
  return { input: input as unknown as SecretInput['input'], type: (keys: string) => emitter.emit('data', keys), raw, out, write: (t: string) => void out.push(t) };
}

describe('readSecret', () => {
  it('reads piped input to the end and drops one trailing newline', async () => {
    const out: string[] = [];
    expect(await readSecret({ input: piped('s3cret\n'), write: (t) => void out.push(t) }, 'Value: ')).toBe('s3cret');
    expect(await readSecret({ input: piped('line1\nline2\r\n'), write: () => undefined }, 'Value: ')).toBe('line1\nline2');
    expect(await readSecret({ input: piped('no-newline'), write: () => undefined }, 'Value: ')).toBe('no-newline');
    expect(out).toEqual([]); // no prompt when piped
  });

  it('refuses empty piped input', async () => {
    await expect(readSecret({ input: piped(''), write: () => undefined }, 'x')).rejects.toMatchObject({ code: 'USAGE_MISSING_VALUE' });
    await expect(readSecret({ input: piped('\n'), write: () => undefined }, 'x')).rejects.toMatchObject({ code: 'USAGE_MISSING_VALUE' });
  });

  it('in a terminal shows the prompt, never echoes the keys, and restores the terminal', async () => {
    const t = terminal();
    const pending = readSecret(t, 'Value (hidden): ');
    t.type('abc');
    t.type('d\u007f'); // typed d, then backspace
    t.type('\r');
    expect(await pending).toBe('abc');
    expect(t.out.join('')).toBe('Value (hidden): \n');
    expect(t.out.join('')).not.toContain('abc');
    expect(t.raw).toEqual([true, false]);
  });

  it('takes a pasted value that ends in Enter, ignores control keys, and ends on Ctrl-D', async () => {
    const t = terminal();
    const pending = readSecret(t, 'x');
    t.type('pasted-value\n');
    expect(await pending).toBe('pasted-value');
    const t2 = terminal();
    const p2 = readSecret(t2, 'x');
    t2.type('ab\u001bcd\u0004');
    expect(await p2).toBe('abcd');
  });

  it('cancels on Ctrl-C without a value, and still restores the terminal', async () => {
    const t = terminal();
    const pending = readSecret(t, 'x');
    t.type('abc\u0003');
    await expect(pending).rejects.toMatchObject({ code: 'USAGE_MISSING_VALUE', message: 'Cancelled' });
    expect(t.raw).toEqual([true, false]);
  });

  it('refuses an empty entry', async () => {
    const t = terminal();
    const pending = readSecret(t, 'x');
    t.type('\r');
    await expect(pending).rejects.toMatchObject({ code: 'USAGE_MISSING_VALUE' });
  });
});
