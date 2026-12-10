// Time-zone and shift math. No libraries needed.
export const TZ = process.env.TIMEZONE || 'America/Chicago';
const DAY_MS = 86400000;

const fmtCache = {};
function fmt(tz) {
  return (fmtCache[tz] ||= new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }));
}

export function localParts(utcMs, tz = TZ) {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, hh: +p.hour, mm: +p.minute, ss: +p.second };
}

function offsetMs(utcMs, tz) {
  const p = localParts(utcMs, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss) - Math.floor(utcMs / 1000) * 1000;
}

// Local wall-clock time -> UTC milliseconds (handles daylight saving).
export function localToUtc(y, m, d, hh = 0, mm = 0, tz = TZ) {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const first = guess - offsetMs(guess, tz);
  return guess - offsetMs(first, tz);
}

// Shifts now come from Google Calendar as real dated blocks:
// windows = [{ starts_at: ISO, ends_at: ISO }, ...]

export function isOnShift(t, windows) {
  return (windows || []).some((w) => Date.parse(w.starts_at) <= t && t < Date.parse(w.ends_at));
}

// Minutes between startMs and endMs that fall inside this person's shifts.
export function onShiftMinutes(startMs, endMs, windows) {
  if (endMs <= startMs || !windows?.length) return 0;
  let total = 0;
  for (const w of windows) {
    const overlap = Math.min(endMs, Date.parse(w.ends_at)) - Math.max(startMs, Date.parse(w.starts_at));
    if (overlap > 0) total += overlap;
  }
  return total / 60000;
}

// Start/end (UTC ms) of a local calendar date, e.g. "2026-12-08".
export function localDayRange(dateStr, tz = TZ) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const start = localToUtc(y, m, d, 0, 0, tz);
  const n = new Date(Date.UTC(y, m - 1, d) + DAY_MS);
  const end = localToUtc(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), 0, 0, tz);
  return { start, end };
}

export function yesterdayLocal(nowMs = Date.now(), tz = TZ) {
  const p = localParts(nowMs, tz);
  const y = new Date(Date.UTC(p.y, p.m - 1, p.d) - DAY_MS);
  return y.toISOString().slice(0, 10);
}
