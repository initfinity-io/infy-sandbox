// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (c) 2026 Magos Holdings, LLC
import { defineNode, field, port, NodeError } from '@initfinity/node-api';

const str = (v: unknown): string => (v == null ? '' : String(v).trim());
const pad = (n: number, w = 2): string => String(Math.abs(n)).padStart(w, '0');
type Fmt = Intl.DateTimeFormat;
const makeFmt = (tz: string, extra: Intl.DateTimeFormatOptions): Fmt => {
  try { return new Intl.DateTimeFormat('en-US', { hourCycle: 'h23', timeZone: tz || undefined, ...extra }); } catch { throw new NodeError('bad-time-zone', `Unknown time zone: ${tz}`); }
};
const WALL: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' };

const fieldsAt = (fmt: Fmt, ms: number): { y: number; mo: number; d: number; h: number; mi: number; s: number } => {
  const o: { [k: string]: string } = {};
  for (const p of fmt.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: Number(o.year), mo: Number(o.month), d: Number(o.day), h: Number(o.hour) % 24, mi: Number(o.minute), s: Number(o.second) };
};
/** Offset of a zone from UTC in minutes at an instant. */
const offsetAt = (fmt: Fmt, ms: number): number => {
  const f = fieldsAt(fmt, ms);
  return Math.round((Date.UTC(f.y, f.mo - 1, f.d, f.h, f.mi, f.s) - Math.floor(ms / 1000) * 1000) / 60000);
};

/**
 * Reads a time as an instant. A number below 1e11 is seconds, otherwise milliseconds. A time with an offset is taken as written; one without is a wall time in `fromFmt`'s zone.
 * A wall time that does not exist (spring-forward gap) moves forward by the gap; an ambiguous one (fall-back hour) takes the first occurrence.
 */
function instantOf(raw: unknown, fromFmt: Fmt, nowMs: number): number {
  if (raw == null || raw === '') return nowMs;
  if (typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw)))) { const n = Number(raw); return Math.abs(n) < 1e11 ? n * 1000 : n; }
  const s = str(raw);
  const tPos = s.search(/[T ]/);
  const tail = tPos >= 0 ? s.slice(tPos + 1) : '';
  if (/[Zz]$/.test(s) || /[+-][0-9]{2}(:?[0-9]{2})?$/.test(tail)) return Date.parse(s.replace(' ', 'T'));
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[T ]([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{1,3}))?)?)?$/.exec(s);
  if (!m) throw new NodeError('bad-time', 'Time must be an ISO date or time, or a number of seconds or milliseconds.');
  const [y, mo, d, h, mi, sec, frac] = [m[1], m[2], m[3], m[4] || 0, m[5] || 0, m[6] || 0, m[7] ? Number(m[7].padEnd(3, '0')) : 0].map(Number) as [number, number, number, number, number, number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi, sec, frac);
  if (new Date(wall).getUTCMonth() !== mo - 1 || new Date(wall).getUTCDate() !== d || h > 23 || mi > 59 || sec > 59) throw new NodeError('bad-time', 'Time must be a real calendar date and clock time.');
  const guess = wall - offsetAt(fromFmt, wall) * 60000;
  const again = wall - offsetAt(fromFmt, guess) * 60000;
  if (again === guess) return again;
  const back = fieldsAt(fromFmt, again);
  return Date.UTC(back.y, back.mo - 1, back.d, back.h, back.mi, back.s) !== Math.floor(wall / 1000) * 1000 ? Math.max(guess, again) : again;
}

/** Converts a time between IANA zones with `Intl`; no network. Wired inputs win over the settings. An empty zone is UTC. */
export const timeZone = defineNode({
  type: 'time.zone', version: 1,
  inputs: { time: port.any({ optional: true }), fromZone: port.string({ optional: true }), toZone: port.string({ optional: true }) },
  outputs: { iso: port.string(), date: port.string(), localTime: port.string(), utc: port.string(), epoch: port.number(), offset: port.string(), offsetMinutes: port.number(), abbreviation: port.string(), isDst: port.boolean() },
  config: { time: field.string({ default: '' }), fromZone: field.string({ default: '' }), toZone: field.string({ default: '' }) },
  run: async (i, ctx) => {
    const toZone = str(i.toZone ?? ctx.config.toZone), fromZone = str(i.fromZone ?? ctx.config.fromZone);
    const toFmt = makeFmt(toZone, WALL), fromFmt = makeFmt(fromZone, WALL);
    const raw = i.time ?? ctx.config.time;
    const ms = instantOf(raw, fromFmt, raw == null || raw === '' ? await ctx.now() : 0);
    if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) throw new NodeError('bad-time', 'Time is not a valid date.');
    const f = fieldsAt(toFmt, ms);
    const off = offsetAt(toFmt, ms);
    const offset = `${off < 0 ? '-' : '+'}${pad(Math.trunc(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
    const date = `${pad(f.y, 4)}-${pad(f.mo)}-${pad(f.d)}`, time = `${pad(f.h)}:${pad(f.mi)}:${pad(f.s)}`;
    const year = new Date(ms).getUTCFullYear();
    const jan = offsetAt(toFmt, Date.UTC(year, 0, 1)), jul = offsetAt(toFmt, Date.UTC(year, 6, 1));
    let abbreviation = '';
    try { abbreviation = new Intl.DateTimeFormat('en-US', { timeZone: toZone || undefined, timeZoneName: 'short' }).formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName')?.value ?? ''; } catch { /* leave empty */ }
    return { iso: `${date}T${time}${offset}`, date, localTime: time, utc: new Date(ms).toISOString(), epoch: Math.floor(ms / 1000), offset, offsetMinutes: off, abbreviation, isDst: jan !== jul && off === Math.max(jan, jul) };
  },
});

const RAD = Math.PI / 180, DEG = 180 / Math.PI;

/**
 * Sunrise, sunset and solar noon from the NOAA solar equations (zenith 90.833 degrees, so refraction and the sun's radius are included); no network.
 * Accurate to about a minute at mid latitudes and worse near the poles. Where the sun does not rise or set, `state` is `polar-day` or `polar-night` and the rise and set are null.
 */
export const timeSun = defineNode({
  type: 'time.sun', version: 1,
  inputs: { latitude: port.number({ optional: true }), longitude: port.number({ optional: true }), date: port.string({ optional: true }), timezone: port.string({ optional: true }) },
  outputs: { sunrise: port.any(), sunset: port.any(), solarNoon: port.string(), sunriseLocal: port.any(), sunsetLocal: port.any(), solarNoonLocal: port.string(), dayLength: port.number(), state: port.string() },
  config: { date: field.string({ default: '' }), timezone: field.string({ default: '' }) },
  run: async (i, ctx) => {
    const lat = Number(i.latitude ?? 0), lon = Number(i.longitude ?? 0);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new NodeError('bad-latitude', 'Latitude must be between -90 and 90.');
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) throw new NodeError('bad-longitude', 'Longitude must be between -180 and 180.');
    const tz = str(i.timezone ?? ctx.config.timezone);
    makeFmt(tz, {});
    const local = (ms: number): string => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz || undefined }).format(new Date(ms));
    let dateStr = str(i.date ?? ctx.config.date);
    if (!dateStr) {
      const now = await ctx.now();
      dateStr = tz ? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(now)) : new Date(now + (lon / 15) * 3600000).toISOString().slice(0, 10);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) throw new NodeError('bad-date', 'Date must be YYYY-MM-DD.');
    const dayStart = Date.UTC(Number(dateStr.slice(0, 4)), Number(dateStr.slice(5, 7)) - 1, Number(dateStr.slice(8, 10)));
    if (Number.isNaN(dayStart) || new Date(dayStart).toISOString().slice(0, 10) !== dateStr) throw new NodeError('bad-date', 'Date must be a real calendar date.');
    const sunAt = (minutes: number): { decl: number; eqTime: number } => {
      const T = (dayStart / 86400000 + 2440587.5 + minutes / 1440 - 2451545) / 36525;
      const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
      const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
      const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
      const C = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * RAD) * 0.000289;
      const omega = 125.04 - 1934.136 * T;
      const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * RAD);
      const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(omega * RAD);
      const y = Math.tan((eps / 2) * RAD) ** 2;
      return {
        decl: Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD)) * DEG,
        eqTime: 4 * DEG * (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) - 0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD)),
      };
    };
    const hourAngle = (decl: number): 'day' | 'night' | number => {
      const c = Math.cos(90.833 * RAD) / (Math.cos(lat * RAD) * Math.cos(decl * RAD)) - Math.tan(lat * RAD) * Math.tan(decl * RAD);
      return c > 1 ? 'night' : c < -1 ? 'day' : Math.acos(c) * DEG;
    };
    let noon = 720 - 4 * lon;
    for (let k = 0; k < 2; k++) noon = 720 - 4 * lon - sunAt(noon).eqTime;
    const noonMs = dayStart + noon * 60000;
    const ha0 = hourAngle(sunAt(noon).decl);
    if (typeof ha0 === 'string') return { sunrise: null, sunset: null, solarNoon: new Date(noonMs).toISOString(), sunriseLocal: null, sunsetLocal: null, solarNoonLocal: local(noonMs), dayLength: ha0 === 'day' ? 86400 : 0, state: ha0 === 'day' ? 'polar-day' : 'polar-night' };
    const event = (sign: number): number => {
      let t = noon + sign * 4 * ha0;
      for (let k = 0; k < 2; k++) { const ha = hourAngle(sunAt(t).decl); if (typeof ha === 'string') break; t = 720 - 4 * lon - sunAt(t).eqTime + sign * 4 * ha; }
      return dayStart + t * 60000;
    };
    const rise = event(-1), set = event(1);
    return { sunrise: new Date(rise).toISOString(), sunset: new Date(set).toISOString(), solarNoon: new Date(noonMs).toISOString(), sunriseLocal: local(rise), sunsetLocal: local(set), solarNoonLocal: local(noonMs), dayLength: Math.round((set - rise) / 1000), state: 'normal' };
  },
});
