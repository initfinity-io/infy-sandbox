// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
// @ts-nocheck - These bodies work on untyped row data and are not typed yet. The golden tests in compute.test.ts hold their behavior.
import { defineNode, field, port, NodeError } from '@initfinity/node-api';
import { frame } from './frame.js';

const dfPivotConfig = { index: field.string({ default: "" }), columns: field.string({ default: "" }), values: field.string({ default: "" }), aggregate: field.select(["sum", "mean", "min", "max", "count", "first"], "sum") };
export const dfPivot = defineNode({
  type: "df.pivot", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), count: port.number() },
  config: dfPivotConfig,
  run: (ports, ctx) => frame(ctx, ports, dfPivotConfig, (inputs) => {
      const MAX_COLUMNS = 200;
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const index = String(inputs.index || '').trim();
      const pivotCol = String(inputs.columns || '').trim();
      const valCol = String(inputs.values || '').trim();
      const agg = String(inputs.aggregate || 'sum');
      if (!index || !pivotCol) throw new NodeError('df-error', 'Set the row column and the column to spread');
      if (agg !== 'count' && !valCol) throw new NodeError('df-error', 'Set the column to aggregate');

      const isObj = (r) => r !== null && typeof r === 'object' && !Array.isArray(r);
      const cells = new Map();
      const rowKeys = new Map();
      const colNames = [];
      const colSeen = new Set();
      for (const r of arr) {
        if (!isObj(r)) continue;
        const rk = JSON.stringify(r[index]);
        const cn = String(r[pivotCol]);
        if (!colSeen.has(cn)) {
          if (colSeen.size >= MAX_COLUMNS) throw new NodeError('df-error', 'More than ' + MAX_COLUMNS + ' distinct values in "' + pivotCol + '"');
          colSeen.add(cn);
          colNames.push(cn);
        }
        if (!rowKeys.has(rk)) rowKeys.set(rk, r[index]);
        const ck = rk + '\u0000' + cn;
        if (!cells.has(ck)) cells.set(ck, []);
        cells.get(ck).push(r[valCol]);
      }

      const reduce = (vals) => {
        if (agg === 'count') return vals.length;
        if (agg === 'first') return vals[0] === undefined ? null : vals[0];
        const nums = vals.filter((v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))).map(Number);
        if (!nums.length) return null;
        if (agg === 'sum') return nums.reduce((a, b) => a + b, 0);
        if (agg === 'mean') return nums.reduce((a, b) => a + b, 0) / nums.length;
        if (agg === 'min') return nums.reduce((a, b) => Math.min(a, b), Infinity);
        if (agg === 'max') return nums.reduce((a, b) => Math.max(a, b), -Infinity);
        return null;
      };

      const out = [];
      for (const [rk, rv] of rowKeys) {
        const row = { [index]: rv };
        for (const cn of colNames) {
          const vals = cells.get(rk + '\u0000' + cn);
          row[cn] = vals ? reduce(vals) : null;
        }
        out.push(row);
      }
      return { out, count: out.length };

  }),
});

const dfRenameConfig = { mapping: field.string({ default: "" }) };
export const dfRename = defineNode({
  type: "df.rename", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()) },
  config: dfRenameConfig,
  run: (ports, ctx) => frame(ctx, ports, dfRenameConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const map = new Map();
      for (const part of String(inputs.mapping || '').split(',')) {
        const t = part.trim();
        if (!t) continue;
        const i = t.indexOf(':');
        if (i <= 0 || i === t.length - 1) throw new NodeError('df-error', 'Use old:new pairs separated by commas (got "' + t + '")');
        map.set(t.slice(0, i).trim(), t.slice(i + 1).trim());
      }
      if (map.size === 0) return { out: arr };

      const out = arr.map((row) => {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) return row;
        const o = {};
        for (const [k, v] of Object.entries(row)) o[map.has(k) ? map.get(k) : k] = v;
        return o;
      });
      return { out };

  }),
});

const dfSelectConfig = { columns: field.string({ default: "" }), mode: field.select(["keep", "drop"], "keep") };
export const dfSelect = defineNode({
  type: "df.select", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()) },
  config: dfSelectConfig,
  run: (ports, ctx) => frame(ctx, ports, dfSelectConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const cols = String(inputs.columns || '').split(',').map(s => s.trim()).filter(Boolean);
      const drop = inputs.mode === 'drop';

      if (cols.length === 0) return { out: arr };

      const out = arr.map(row => {
        if (!row || typeof row !== 'object') return row;
        const entries = Object.entries(row);
        const kept = drop
          ? entries.filter(([k]) => !cols.includes(k))
          : entries.filter(([k]) => cols.includes(k));
        return Object.fromEntries(kept);
      });

      return { out };

  }),
});

const dfSliceConfig = { start: field.number({ default: 0 }), end: field.number({ default: 100 }) };
export const dfSlice = defineNode({
  type: "df.slice", version: 1,
  inputs: { in: port.any({ optional: true }), start: port.number({ optional: true }), end: port.number({ optional: true }) },
  outputs: { out: port.array(port.any()), count: port.number() },
  config: dfSliceConfig,
  run: (ports, ctx) => frame(ctx, ports, dfSliceConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const start = Number(inputs.start ?? 0);
      const end = Number(inputs.end ?? 100);
      const out = arr.slice(start, end);
      return { out, count: out.length };

  }),
});

const dfSortConfig = { column: field.string({ default: "" }), direction: field.select(["asc", "desc"], "asc") };
export const dfSort = defineNode({
  type: "df.sort", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()) },
  config: dfSortConfig,
  run: (ports, ctx) => frame(ctx, ports, dfSortConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const col = String(inputs.column || '');
      const desc = inputs.direction === 'desc';

      if (!col) return { out: arr };

      const out = [...arr].sort((a, b) => {
        const av = a?.[col];
        const bv = b?.[col];
        const an = typeof av === 'number' && typeof bv === 'number';
        let cmp;
        if (an) {
          cmp = av - bv;
        } else {
          cmp = String(av ?? '').localeCompare(String(bv ?? ''));
        }
        return desc ? -cmp : cmp;
      });

      return { out };

  }),
});

const dfToCsvConfig = { delimiter: field.string({ default: "," }), header: field.boolean({ default: true }) };
export const dfToCsv = defineNode({
  type: "df.to-csv", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.string() },
  config: dfToCsvConfig,
  run: (ports, ctx) => frame(ctx, ports, dfToCsvConfig, (inputs) => {
      try {
        const arr = Array.isArray(inputs.in) ? inputs.in : [];
        const delim = String(inputs.delimiter ?? ',');
        const hasHeader = inputs.header !== false;

        if (arr.length === 0) return { out: '' };

        const headers = Object.keys(arr[0] ?? {});

        const escape = val => {
          const s = val === null || val === undefined ? '' : String(val);
          if (s.includes(delim) || s.includes('"') || s.includes('\n')) {
            return '"' + s.replace(/"/g, '""') + '"';
          }
          return s;
        };

        const lines = [];
        if (hasHeader) lines.push(headers.map(escape).join(delim));

        for (const row of arr) {
          lines.push(headers.map(h => escape(row?.[h])).join(delim));
        }

        return { out: lines.join('\n') };
      } catch (e) {
        throw new NodeError('df-error', String(e));
      }

  }),
});

const dfUniqueConfig = { column: field.string({ default: "" }) };
export const dfUnique = defineNode({
  type: "df.unique", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), count: port.number() },
  config: dfUniqueConfig,
  run: (ports, ctx) => frame(ctx, ports, dfUniqueConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const col = String(inputs.column || '');

      if (!col) {
        const seen = new Set();
        const out = arr.filter(row => {
          const key = JSON.stringify(row);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        return { out, count: out.length };
      }

      const seen = new Set();
      const out = arr.filter(row => {
        const key = row?.[col];
        const k = JSON.stringify(key);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });

      return { out, count: out.length };

  }),
});

const dfUnpivotConfig = { idColumns: field.string({ default: "" }), valueColumns: field.string({ default: "" }), variableName: field.string({ default: "variable" }), valueName: field.string({ default: "value" }) };
export const dfUnpivot = defineNode({
  type: "df.unpivot", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), count: port.number() },
  config: dfUnpivotConfig,
  run: (ports, ctx) => frame(ctx, ports, dfUnpivotConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const ids = String(inputs.idColumns || '').split(',').map((s) => s.trim()).filter(Boolean);
      const vals = String(inputs.valueColumns || '').split(',').map((s) => s.trim()).filter(Boolean);
      const varName = String(inputs.variableName || 'variable');
      const valName = String(inputs.valueName || 'value');
      const out = [];
      for (const r of arr) {
        if (r === null || typeof r !== 'object' || Array.isArray(r)) continue;
        const base = {};
        for (const c of ids) if (c in r) base[c] = r[c];
        const stack = vals.length ? vals.filter((c) => c in r) : Object.keys(r).filter((c) => !ids.includes(c));
        for (const c of stack) out.push({ ...base, [varName]: c, [valName]: r[c] });
      }
      return { out, count: out.length };

  }),
});
