// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import { CliError } from './errors.js';

export interface SecretInput {
  /** The stream to read: process.stdin. A terminal gets a hidden prompt; anything else is read to the end. */
  input: NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?: (raw: boolean) => unknown };
  /** Where the prompt goes. Always stderr, so a pipe of stdout never carries it. */
  write: (text: string) => void;
}

const noValue = () => new CliError('USAGE_MISSING_VALUE', 'No value was given', { hint: 'Pipe the value on stdin (for example `pass show x | initfinity credentials create --name X`) or run it in a terminal to type it.' });

/**
 * Reads a secret without it touching a command line, the screen or the shell history.
 *
 * Piped input is read whole, minus one trailing newline (so `echo`, `printf` and files all work).
 * In a terminal the prompt is shown, keystrokes are not echoed, backspace edits, Enter or Ctrl-D ends
 * and Ctrl-C cancels. The value is never logged or put in an error message.
 */
export async function readSecret(io: SecretInput, prompt: string): Promise<string> {
  const { input } = io;
  if (!input.isTTY || !input.setRawMode) {
    const chunks: string[] = [];
    input.setEncoding?.('utf8');
    for await (const chunk of input as AsyncIterable<string | Uint8Array>) chunks.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk));
    const value = chunks.join('').replace(/\r?\n$/, '');
    if (value.length === 0) throw noValue();
    return value;
  }

  io.write(prompt);
  input.setRawMode(true);
  input.resume();
  input.setEncoding?.('utf8');
  let value = '';
  try {
    await new Promise<void>((resolve, reject) => {
      const onData = (data: string | Uint8Array) => {
        for (const ch of typeof data === 'string' ? data : new TextDecoder().decode(data)) {
          if (ch === '\r' || ch === '\n' || ch === '\u0004') return done(resolve);
          if (ch === '\u0003') return done(() => reject(new CliError('USAGE_MISSING_VALUE', 'Cancelled', { hint: 'Nothing was stored.' })));
          if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
          else if (ch >= ' ') value += ch;
        }
      };
      const done = (finish: () => void) => {
        input.off('data', onData);
        finish();
      };
      input.on('data', onData);
    });
  } finally {
    input.setRawMode(false);
    input.pause();
    io.write('\n');
  }
  if (value.length === 0) throw noValue();
  return value;
}
