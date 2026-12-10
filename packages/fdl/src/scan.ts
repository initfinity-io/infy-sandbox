// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { Diagnostic, Severity } from './types.js';

/** A slice of the source text with its absolute offset. */
export interface Seg {
  text: string;
  offset: number;
}

/** Maps absolute offsets to 1-based line and column. */
export class LineIndex {
  private readonly starts: number[] = [0];

  constructor(text: string) {
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) this.starts.push(i + 1);
    }
  }

  locate(offset: number): { line: number; column: number } {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - this.starts[lo] + 1 };
  }
}

/** Collects diagnostics with positions resolved from absolute offsets. */
export class Reporter {
  readonly diagnostics: Diagnostic[] = [];

  constructor(private readonly index: LineIndex) {}

  add(severity: Severity, code: string, message: string, offset: number, length = 1): void {
    const { line, column } = this.index.locate(offset);
    this.diagnostics.push({ severity, code, message, line, column, endColumn: column + Math.max(1, length) });
  }

  warn(code: string, message: string, offset: number, length?: number): void {
    this.add('warning', code, message, offset, length);
  }

  error(code: string, message: string, offset: number, length?: number): void {
    this.add('error', code, message, offset, length);
  }
}

/**
 * Splits text into statements at newlines that are outside double quotes and backticks.
 * A `#` comment line is cut at the end of its line without tracking quotes, so an
 * apostrophe or stray quote in a comment cannot swallow the lines after it.
 */
export function splitStatements(text: string): Seg[] {
  const out: Seg[] = [];
  let start = 0;
  let inDouble = false;
  let inTick = false;
  let escaped = false;
  let blank = true; // only whitespace seen so far in this statement

  const flush = (end: number) => {
    if (end > start) out.push({ text: text.slice(start, end), offset: start });
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      if (inDouble || inTick) escaped = true;
      blank = false;
      continue;
    }
    if (ch === '#' && blank && !inDouble && !inTick) {
      let end = text.indexOf('\n', i);
      if (end === -1) end = text.length;
      flush(end);
      start = end + 1;
      i = end;
      blank = true;
      continue;
    }
    if (ch === '"' && !inTick) {
      inDouble = !inDouble;
      blank = false;
      continue;
    }
    if (ch === '`' && !inDouble) {
      inTick = !inTick;
      blank = false;
      continue;
    }
    if (ch === '\n' && !inDouble && !inTick) {
      flush(i);
      start = i + 1;
      blank = true;
      continue;
    }
    if (ch !== ' ' && ch !== '\t' && ch !== '\r') blank = false;
  }
  flush(text.length);
  return out;
}



/** Single-pass unescape for double-quoted strings. Unknown escapes are kept literally. */
export function unescapeQuoted(value: string): string {
  if (!value.includes('\\')) return value;
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch !== '\\' || i === value.length - 1) {
      out += ch;
      continue;
    }
    const next = value[i + 1];
    switch (next) {
      case 'n': out += '\n'; i++; break;
      case 'r': out += '\r'; i++; break;
      case 't': out += '\t'; i++; break;
      case '"': out += '"'; i++; break;
      case '\\': out += '\\'; i++; break;
      case 'u': {
        const hex = value.slice(i + 2, i + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 5;
        } else {
          out += ch;
        }
        break;
      }
      default:
        out += ch; // keep the backslash; the next char is appended on the next iteration
    }
  }
  return out;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Escapes a string for use between double quotes. */
export function escapeQuoted(value: string): string {
  let out = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
  if (CONTROL.test(out)) {
    out = out.replace(new RegExp(CONTROL.source, 'g'), (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  }
  return out;
}

/** True when a bare token would be read back as a number, so the string must be quoted. */
export function looksNumeric(raw: string): boolean {
  return raw.trim() !== '' && !Number.isNaN(Number(raw));
}

export interface ScannedField {
  key: string;
  value: unknown;
  /** Offset of the key relative to the scanned text. */
  at: number;
}

const KEY = /^[A-Za-z0-9_$-]+/;

/**
 * Scans `key=value` pairs. Values are bare (`GET`, `42`, `true`), double-quoted (escapes)
 * or backtick-fenced JSON. Anything else is reported and skipped.
 */
export function scanFields(text: string, base: number, reporter: Reporter): ScannedField[] {
  const out: ScannedField[] = [];
  let i = 0;
  const n = text.length;

  while (i < n) {
    while (i < n && /\s/.test(text[i])) i++;
    if (i >= n) break;

    const km = KEY.exec(text.slice(i));
    if (!km || text[i + km[0].length] !== '=') {
      let j = i;
      while (j < n && !/\s/.test(text[j])) j++;
      reporter.warn('unexpected-token', `Unexpected "${text.slice(i, j)}" (expected key=value)`, base + i, j - i);
      i = j;
      continue;
    }

    const key = km[0];
    const keyAt = i;
    i += key.length + 1;
    let value: unknown;

    if (text[i] === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      if (j >= n) {
        reporter.error('unterminated-string', `Unterminated string for "${key}"`, base + i, n - i);
        value = unescapeQuoted(text.slice(i + 1));
        i = n;
      } else {
        value = unescapeQuoted(text.slice(i + 1, j));
        i = j + 1;
      }
    } else if (text[i] === '`') {
      let j = i + 1;
      while (j < n && text[j] !== '`') j += text[j] === '\\' ? 2 : 1;
      const closed = j < n;
      const raw = text.slice(i + 1, closed ? j : n);
      if (!closed) reporter.error('unterminated-string', `Unterminated backtick value for "${key}"`, base + i, n - i);
      try {
        value = JSON.parse(raw);
      } catch {
        // Raw backtick text is valid (multi-line code). Only warn when it looks like broken JSON.
        if (/^\s*[{[]/.test(raw)) {
          reporter.warn('invalid-json', `Backtick value for "${key}" looks like JSON but is not valid; kept as text`, base + i, raw.length + 2);
        }
        value = raw;
      }
      i = closed ? j + 1 : n;
    } else {
      let j = i;
      while (j < n && !/\s/.test(text[j])) j++;
      const raw = text.slice(i, j);
      if (raw === '') {
        reporter.warn('missing-value', `"${key}=" has no value`, base + keyAt, key.length + 1);
        value = '';
      } else if (raw === 'true') value = true;
      else if (raw === 'false') value = false;
      else if (looksNumeric(raw)) value = Number(raw);
      else value = raw;
      i = j;
    }

    out.push({ key, value, at: keyAt });
  }
  return out;
}
