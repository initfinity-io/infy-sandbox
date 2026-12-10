// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
// @ts-nocheck - These bodies work on untyped row data and are not typed yet. The golden tests in compute.test.ts hold their behavior.
import { defineNode, field, port, NodeError } from '@initfinity/node-api';
import { frame } from './frame.js';

const dfCastConfig = { column: field.string({ default: "" }), type: field.select(["number", "integer", "string", "boolean", "date"], "number"), onError: field.select(["null", "keep"], "null") };
export const dfCast = defineNode({
  type: "df.cast", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), failed: port.number() },
  config: dfCastConfig,
  run: (ports, ctx) => frame(ctx, ports, dfCastConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const cols = String(inputs.column || '').split(',').map((s) => s.trim()).filter(Boolean);
      const type = String(inputs.type || 'number');
      const keep = inputs.onError === 'keep';
      if (!cols.length) throw new NodeError('df-error', 'Name at least one column to convert');

      const FAIL = Symbol('fail');
      const convert = (v) => {
        if (v === null || v === undefined) return null;
        switch (type) {
          case 'string': return typeof v === 'object' ? JSON.stringify(v) : String(v);
          case 'number':
          case 'integer': {
            if (typeof v === 'string' && v.trim() === '') return FAIL;
            if (typeof v === 'boolean' || typeof v === 'object') return FAIL;
            const n = Number(typeof v === 'string' ? v.trim() : v);
            if (!Number.isFinite(n)) return FAIL;
            return type === 'integer' ? Math.trunc(n) : n;
          }
          case 'boolean': {
            if (typeof v === 'boolean') return v;
            const s = String(v).trim().toLowerCase();
            if (['true', '1', 'yes', 'y'].includes(s)) return true;
            if (['false', '0', 'no', 'n'].includes(s)) return false;
            return FAIL;
          }
          case 'date': {
            if (typeof v === 'object') return FAIL;
            const d = new Date(v);
            return Number.isNaN(d.getTime()) ? FAIL : d.toISOString();
          }
          default: return FAIL;
        }
      };

      let failed = 0;
      const out = arr.map((row) => {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) return row;
        const o = { ...row };
        for (const c of cols) {
          if (!(c in o)) continue;
          const r = convert(o[c]);
          if (r === FAIL) { failed++; if (!keep) o[c] = null; }
          else o[c] = r;
        }
        return o;
      });
      return { out, failed };

  }),
});

const dfConcatConfig = { fill: field.boolean({ default: true }) };
export const dfConcat = defineNode({
  type: "df.concat", version: 1,
  inputs: { a: port.any({ optional: true }), b: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), count: port.number() },
  config: dfConcatConfig,
  run: (ports, ctx) => frame(ctx, ports, dfConcatConfig, (inputs) => {
      const a = Array.isArray(inputs.a) ? inputs.a : [];
      const b = Array.isArray(inputs.b) ? inputs.b : [];
      const rows = a.concat(b);
      const fill = inputs.fill === undefined ? true : !!inputs.fill;
      if (!fill) return { out: rows, count: rows.length };

      const isObj = (r) => r !== null && typeof r === 'object' && !Array.isArray(r);
      const cols = [];
      const seen = new Set();
      for (const r of rows) if (isObj(r)) for (const c of Object.keys(r)) if (!seen.has(c)) { seen.add(c); cols.push(c); }
      const out = rows.map((r) => {
        if (!isObj(r)) return r;
        const o = {};
        for (const c of cols) o[c] = c in r ? r[c] : null;
        return o;
      });
      return { out, count: out.length };

  }),
});

const dfDeriveConfig = { column: field.string({ default: "derived" }), left: field.string({ default: "" }), operator: field.select(["+", "-", "*", "/", "%", "concat"], "+"), right: field.string({ default: "" }) };
export const dfDerive = defineNode({
  type: "df.derive", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()) },
  config: dfDeriveConfig,
  run: (ports, ctx) => frame(ctx, ports, dfDeriveConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const newCol = String(inputs.column || 'derived');
      const leftKey = String(inputs.left ?? '');
      const rightKey = String(inputs.right ?? '');
      const op = String(inputs.operator || '+');

      const resolve = (row, key) => {
        if (key in row) return row[key];
        const n = Number(key);
        return isNaN(n) ? key : n;
      };

      const out = arr.map(row => {
        if (!row || typeof row !== 'object') return row;
        const lv = resolve(row, leftKey);
        const rv = resolve(row, rightKey);
        let result;
        if (op === 'concat') {
          result = String(lv ?? '') + String(rv ?? '');
        } else {
          const ln = Number(lv);
          const rn = Number(rv);
          if (op === '+') result = ln + rn;
          else if (op === '-') result = ln - rn;
          else if (op === '*') result = ln * rn;
          else if (op === '/') result = rn !== 0 ? ln / rn : null;
          else if (op === '%') result = rn !== 0 ? ln % rn : null;
        }
        return { ...row, [newCol]: result };
      });

      return { out };

  }),
});

const dfDescribeConfig = {  };
export const dfDescribe = defineNode({
  type: "df.describe", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), rows: port.number() },
  config: dfDescribeConfig,
  run: (ports, ctx) => frame(ctx, ports, dfDescribeConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const isObj = (r) => r !== null && typeof r === 'object' && !Array.isArray(r);
      const rows = arr.filter(isObj);
      const cols = [];
      const seen = new Set();
      for (const r of rows) for (const c of Object.keys(r)) if (!seen.has(c)) { seen.add(c); cols.push(c); }
      const missing = (v) => v === null || v === undefined || v === '';

      const out = cols.map((c) => {
        const vals = rows.map((r) => r[c]);
        const present = vals.filter((v) => !missing(v));
        const types = new Set(present.map((v) => (Array.isArray(v) ? 'array' : typeof v)));
        const type = types.size === 0 ? 'empty' : types.size === 1 ? [...types][0] : 'mixed';
        const unique = new Set(present.map((v) => JSON.stringify(v))).size;
        const info = { column: c, type, count: present.length, nulls: vals.length - present.length, unique, min: null, max: null, mean: null };
        if (type === 'number') {
          const nums = present.filter((v) => Number.isFinite(v));
          if (nums.length) {
            info.min = nums.reduce((a, b) => Math.min(a, b), Infinity);
            info.max = nums.reduce((a, b) => Math.max(a, b), -Infinity);
            info.mean = nums.reduce((a, b) => a + b, 0) / nums.length;
          }
        }
        return info;
      });
      return { out, rows: rows.length };

  }),
});

const dfFillNullConfig = { column: field.string({ default: "" }), mode: field.select(["value", "previous", "next", "mean"], "value"), value: field.string({ default: "" }) };
export const dfFillNull = defineNode({
  type: "df.fill-null", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), filled: port.number() },
  config: dfFillNullConfig,
  run: (ports, ctx) => frame(ctx, ports, dfFillNullConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const only = String(inputs.column || '').split(',').map((s) => s.trim()).filter(Boolean);
      const mode = String(inputs.mode || 'value');
      const missing = (v) => v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v));
      const isObj = (r) => r !== null && typeof r === 'object' && !Array.isArray(r);

      const lit = (() => {
        const s = inputs.value === undefined || inputs.value === null ? '' : String(inputs.value);
        if (s.trim() !== '' && Number.isFinite(Number(s))) return Number(s);
        if (s === 'true') return true;
        if (s === 'false') return false;
        return s;
      })();

      const colSet = new Set();
      for (const r of arr) if (isObj(r)) for (const c of Object.keys(r)) colSet.add(c);
      const cols = only.length ? only : [...colSet];

      const out = arr.map((r) => (isObj(r) ? { ...r } : r));
      let filled = 0;
      for (const c of cols) {
        if (mode === 'mean') {
          const nums = arr.filter((r) => isObj(r) && !missing(r[c]) && Number.isFinite(Number(r[c]))).map((r) => Number(r[c]));
          if (!nums.length) continue;
          const mean = nums.reduce((x, y) => x + y, 0) / nums.length;
          for (const r of out) if (isObj(r) && missing(r[c])) { r[c] = mean; filled++; }
        } else if (mode === 'previous' || mode === 'next') {
          const idx = mode === 'previous' ? out.map((_, i) => i) : out.map((_, i) => out.length - 1 - i);
          let last;
          let have = false;
          for (const i of idx) {
            const r = out[i];
            if (!isObj(r)) continue;
            if (!missing(r[c])) { last = r[c]; have = true; }
            else if (have) { r[c] = last; filled++; }
          }
        } else {
          for (const r of out) if (isObj(r) && missing(r[c])) { r[c] = lit; filled++; }
        }
      }
      return { out, filled };

  }),
});

const dfFilterConfig = { column: field.string({ default: "" }), operator: field.select(["==", "!=", ">", "<", ">=", "<=", "contains", "starts_with", "ends_with"], "=="), value: field.string({ default: "" }) };
export const dfFilter = defineNode({
  type: "df.filter", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), count: port.number() },
  config: dfFilterConfig,
  run: (ports, ctx) => frame(ctx, ports, dfFilterConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const col = String(inputs.column || '');
      const op = String(inputs.operator || '==');
      const target = String(inputs.value ?? '');

      if (!col) return { out: arr, count: arr.length };

      const out = arr.filter(row => {
        const raw = row?.[col];
        const rawStr = String(raw ?? '');
        const bothNumeric = !isNaN(Number(raw)) && !isNaN(Number(target)) && target !== '';
        const rv = bothNumeric ? Number(raw) : rawStr;
        const tv = bothNumeric ? Number(target) : target;

        switch (op) {
          case '==': return rv == tv;
          case '!=': return rv != tv;
          case '>':  return rv > tv;
          case '<':  return rv < tv;
          case '>=': return rv >= tv;
          case '<=': return rv <= tv;
          case 'contains':   return rawStr.includes(target);
          case 'starts_with': return rawStr.startsWith(target);
          case 'ends_with':   return rawStr.endsWith(target);
          default: return true;
        }
      });

      return { out, count: out.length };

  }),
});

const dfFromJsonConfig = {  };
export const dfFromJson = defineNode({
  type: "df.from-json", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), count: port.number() },
  config: dfFromJsonConfig,
  run: (ports, ctx) => frame(ctx, ports, dfFromJsonConfig, (inputs) => {
      const raw = inputs.in;
      if (Array.isArray(raw)) {
        return { out: raw, count: raw.length };
      }
      if (typeof raw === 'string') {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return { out: parsed, count: parsed.length };
          return { out: [parsed], count: 1 };
        } catch (e) {
          throw new NodeError('df-error', String(e));
        }
      }
      if (raw !== null && raw !== undefined) {
        return { out: [raw], count: 1 };
      }
      return { out: [], count: 0 };

  }),
});

const dfGroupbyConfig = { by: field.string({ default: "" }), aggregate: field.select(["count", "sum", "mean", "min", "max"], "count"), value: field.string({ default: "" }), aggregates: field.string({ default: "" }) };
export const dfGroupby = defineNode({
  type: "df.groupby", version: 1,
  inputs: { in: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), groups: port.number() },
  config: dfGroupbyConfig,
  run: (ports, ctx) => frame(ctx, ports, dfGroupbyConfig, (inputs) => {
      const arr = Array.isArray(inputs.in) ? inputs.in : [];
      const byCols = String(inputs.by || '').split(',').map((c) => c.trim()).filter(Boolean);
      const agg = String(inputs.aggregate || 'count');
      const valCol = String(inputs.value || '');
      const spec = String(inputs.aggregates || '').split(',').map((c) => c.trim()).filter(Boolean);

      if (!byCols.length) return { out: [], groups: 0 };

      const groups = new Map();
      for (const row of arr) {
        const keys = byCols.map((c) => row?.[c]);
        const k = JSON.stringify(keys);
        if (!groups.has(k)) groups.set(k, { keys, rows: [] });
        groups.get(k).rows.push(row);
      }

      if (spec.length) {
        // Several aggregates at once: "count", "sum:amount", "mean:price" ...
        // Columns are named count, sum_amount, mean_price. Empty and non-numeric values are skipped.
        const FNS = ['count', 'sum', 'mean', 'min', 'max', 'median', 'first', 'last', 'distinct'];
        const parsed = spec.map((t) => {
          const i = t.indexOf(':');
          const fn = (i < 0 ? t : t.slice(0, i)).trim();
          const col = i < 0 ? '' : t.slice(i + 1).trim();
          if (!FNS.includes(fn)) throw new Error('Unknown aggregate "' + fn + '"; use ' + FNS.join(', '));
          if (fn !== 'count' && !col) throw new Error('"' + fn + '" needs a column, e.g. ' + fn + ':amount');
          return { fn, col, name: fn === 'count' && !col ? 'count' : fn + '_' + col };
        });
        const out = [];
        for (const { keys, rows } of groups.values()) {
          const rec = {};
          byCols.forEach((c, i) => { rec[c] = keys[i]; });
          for (const { fn, col, name } of parsed) {
            const raw = rows.map((r) => r?.[col]);
            const present = raw.filter((v) => v !== null && v !== undefined && v !== '');
            const nums = present.map(Number).filter((n) => Number.isFinite(n));
            let v = null;
            if (fn === 'count') v = col ? present.length : rows.length;
            else if (fn === 'distinct') v = new Set(present.map((x) => JSON.stringify(x))).size;
            else if (fn === 'first') v = present.length ? present[0] : null;
            else if (fn === 'last') v = present.length ? present[present.length - 1] : null;
            else if (nums.length) {
              if (fn === 'sum') v = nums.reduce((a, b) => a + b, 0);
              else if (fn === 'mean') v = nums.reduce((a, b) => a + b, 0) / nums.length;
              else if (fn === 'min') v = nums.reduce((a, b) => Math.min(a, b), Infinity);
              else if (fn === 'max') v = nums.reduce((a, b) => Math.max(a, b), -Infinity);
              else if (fn === 'median') {
                const s = nums.slice().sort((a, b) => a - b);
                const m = Math.floor(s.length / 2);
                v = s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
              }
            }
            rec[name] = v;
          }
          out.push(rec);
        }
        return { out, groups: out.length };
      }

      const out = [];
      for (const { keys, rows } of groups.values()) {
        let result;
        if (agg === 'count') {
          result = rows.length;
        } else {
          const nums = rows.map(r => Number(r?.[valCol])).filter(n => !isNaN(n));
          if (agg === 'sum') result = nums.reduce((a, b) => a + b, 0);
          else if (agg === 'mean') result = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
          else if (agg === 'min') result = nums.length ? Math.min(...nums) : null;
          else if (agg === 'max') result = nums.length ? Math.max(...nums) : null;
        }
        const rec = {};
        byCols.forEach((c, i) => { rec[c] = keys[i]; });
        rec[agg] = result;
        out.push(rec);
      }

      return { out, groups: out.length };

  }),
});

const dfJoinConfig = { leftKey: field.string({ default: "" }), rightKey: field.string({ default: "" }), how: field.select(["inner", "left", "right", "outer"], "inner"), suffix: field.string({ default: "_right" }) };
export const dfJoin = defineNode({
  type: "df.join", version: 1,
  inputs: { left: port.any({ optional: true }), right: port.any({ optional: true }) },
  outputs: { out: port.array(port.any()), count: port.number() },
  config: dfJoinConfig,
  run: (ports, ctx) => frame(ctx, ports, dfJoinConfig, (inputs) => {
      const MAX_ROWS = 100000;
      const left = Array.isArray(inputs.left) ? inputs.left : [];
      const right = Array.isArray(inputs.right) ? inputs.right : [];
      const lk = String(inputs.leftKey || '').trim();
      const rk = String(inputs.rightKey || '').trim() || lk;
      const how = String(inputs.how || 'inner');
      const suffix = inputs.suffix === undefined || inputs.suffix === null ? '_right' : String(inputs.suffix);
      if (!lk) throw new NodeError('df-error', 'Set the key column to join on');

      const isObj = (r) => r !== null && typeof r === 'object' && !Array.isArray(r);
      const cols = (rows) => { const s = new Set(); for (const r of rows) if (isObj(r)) for (const c of Object.keys(r)) s.add(c); return [...s]; };
      const lCols = cols(left);
      const rCols = cols(right);
      const lSet = new Set(lCols);
      const sameKey = lk === rk;
      // A missing key never matches anything, not even another missing key.
      const keyOf = (r, k) => (isObj(r) && r[k] !== undefined && r[k] !== null ? JSON.stringify(r[k]) : null);

      const index = new Map();
      right.forEach((r, i) => {
        const k = keyOf(r, rk);
        if (k === null) return;
        if (!index.has(k)) index.set(k, []);
        index.get(k).push(i);
      });

      const merge = (l, r) => {
        const o = {};
        for (const c of lCols) o[c] = l && c in l ? l[c] : null;
        for (const c of rCols) {
          if (sameKey && c === rk) continue;
          const name = lSet.has(c) ? c + suffix : c;
          o[name] = r && c in r ? r[c] : null;
        }
        if (!l) o[lk] = r ? r[rk] : null;
        return o;
      };

      const out = [];
      const usedRight = new Set();
      for (const l of left) {
        const k = keyOf(l, lk);
        const hits = k === null ? undefined : index.get(k);
        if (hits && hits.length) {
          for (const i of hits) {
            usedRight.add(i);
            out.push(merge(l, right[i]));
            if (out.length > MAX_ROWS) throw new NodeError('df-error', 'Join result is over ' + MAX_ROWS + ' rows');
          }
        } else if (how === 'left' || how === 'outer') {
          out.push(merge(l, null));
          if (out.length > MAX_ROWS) throw new NodeError('df-error', 'Join result is over ' + MAX_ROWS + ' rows');
        }
      }
      if (how === 'right' || how === 'outer') {
        right.forEach((r, i) => {
          if (!usedRight.has(i)) out.push(merge(null, r));
        });
        if (out.length > MAX_ROWS) throw new NodeError('df-error', 'Join result is over ' + MAX_ROWS + ' rows');
      }
      return { out, count: out.length };

  }),
});
