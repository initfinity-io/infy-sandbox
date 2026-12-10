// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic } from '@initfinity/flow-schema';

/**
 * `infy pack test` lint for inline-eligible node source: no module-level mutable state and none of the
 * globals the untrusted executor removes. A text scan, not a parser: it blanks strings and comments,
 * then tracks brace depth, so it can miss exotic code and never runs the source.
 */
const BANNED: Array<[RegExp, string]> = [
  [/\bDate\.now\b/, 'Date.now'], [/\bnew\s+Date\s*\(\s*\)/, 'new Date()'], [/\bMath\.random\b/, 'Math.random'],
  [/\b(?:setTimeout|setInterval|setImmediate|queueMicrotask)\b/, 'timers'], [/(?<![.\w])fetch\s*\(/, 'fetch'], [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
  [/\bWeakRef\b/, 'WeakRef'], [/\bFinalizationRegistry\b/, 'FinalizationRegistry'], [/\bSharedArrayBuffer\b/, 'SharedArrayBuffer'], [/\bAtomics\b/, 'Atomics'],
];

/** Same length, with comment and string contents replaced by spaces so offsets and lines survive. */
export function blank(src: string): string {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!, n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') { out += ' '; i++; } i--; continue; }
    if (c === '/' && n === '*') { while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; } out += '  '; i++; continue; }
    if (c === '"' || c === "'" || c === '`') {
      out += c; i++;
      while (i < src.length && src[i] !== c) { if (src[i] === '\\') { out += ' '; i++; } out += src[i] === '\n' ? '\n' : ' '; i++; }
      out += c; continue;
    }
    out += c;
  }
  return out;
}

const line = (s: string, at: number): number => s.slice(0, at).split('\n').length;
const err = (file: string, ln: number, message: string, found: string): Diagnostic => ({ code: 'IF1404', slug: 'module-state', severity: 'error', message, path: `${file}:${ln}`, found });

export function lintNodeSource(source: string, file = 'node.js'): Diagnostic[] {
  const s = blank(source);
  const out: Diagnostic[] = [];
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') depth--;
    else if (depth === 0 && /[lvc]/.test(c) && (i === 0 || /[\s;}]/.test(s[i - 1]!))) {
      const rest = s.slice(i);
      const m = /^(let|var|const)\s+([\w$]+)\s*(?::[^=;]+)?(=\s*(\[\s*\]|\{\s*\}|new\s+(?:Map|Set|WeakMap|WeakSet|Array|Object)\b))?/.exec(rest);
      if (!m) continue;
      const mutable = m[1] !== 'const' || m[3] !== undefined;
      if (mutable) out.push(err(file, line(s, i), `Module-level state \`${m[2]}\` can change between activations; keep it in ctx.state.`, `${m[1]} ${m[2]}`));
      i += m[0].length - 1;
    }
  }
  for (const [re, name] of BANNED) {
    const m = re.exec(s);
    if (m) out.push(err(file, line(s, m.index), `\`${name}\` is not available to untrusted nodes; use ctx.`, name));
  }
  return out;
}
