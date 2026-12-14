// Sign-in / sign-off detection + scoring.
// Only runs on messages in CLOCK_CHANNEL_IDS. The text is checked for a few words,
// turned into "in" or "out", and thrown away. Nothing else is read or kept.

const DEFAULT_IN =
  'sign in, signing in, signed in, sign on, signing on, signed on, clock in, clocking in, clocked in, log in, logging in, logged in, log on, logging on, logged on';
const DEFAULT_OUT =
  'sign off, signing off, signed off, sign out, signing out, signed out, clock out, clocking out, clocked out, log off, logging off, logged off, log out, logging out, logged out';

function list(v) {
  return String(v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}
function wordsRegex(words) {
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'));
  return new RegExp(`(^|[^a-z])(${esc.join('|')})([^a-z]|$)`, 'i');
}

export function clockChannels() {
  return new Set(list(process.env.CLOCK_CHANNEL_IDS).map((s) => s.toUpperCase()));
}

// Returns 'in', 'out', or null. If a message has both kinds of words, it's ignored.
export function detectClock(text) {
  const t = String(text || '');
  const isIn = wordsRegex(list(process.env.SIGN_IN_WORDS || DEFAULT_IN)).test(t);
  const isOut = wordsRegex(list(process.env.SIGN_OUT_WORDS || DEFAULT_OUT)).test(t);
  if (isIn === isOut) return null;
  return isIn ? 'in' : 'out';
}

const MIN = 60000;

// Joins back-to-back calendar blocks (e.g. 9–12 and 12–5) into one shift.
function mergeShifts(windows) {
  const sorted = windows
    .map((w) => ({ start: Date.parse(w.starts_at), end: Date.parse(w.ends_at) }))
    .sort((a, b) => a.start - b.start);
  const out = [];
  for (const w of sorted) {
    const last = out.at(-1);
    if (last && w.start <= last.end) last.end = Math.max(last.end, w.end);
    else out.push({ ...w });
  }
  return out;
}

// For every shift that STARTED on the report day, compare to sign-in/out.
export function scoreClock({ team, shifts, clocks, dayStart, dayEnd }) {
  const seen = clocks.filter((c) => Date.parse(c.at) >= dayStart && Date.parse(c.at) < dayEnd).length;
  const grace = Number(process.env.CLOCK_GRACE_MIN || 5) * MIN;
  const names = Object.fromEntries(team.map((t) => [t.slack_user_id, t.name]));
  const rows = [];

  for (const id of Object.keys(names)) {
    const mine = mergeShifts(shifts.filter((s) => s.slack_user_id === id));
    const events = clocks
      .filter((c) => c.user_id === id)
      .map((c) => ({ dir: c.direction, at: Date.parse(c.at) }))
      .sort((a, b) => a.at - b.at);

    for (const sh of mine) {
      if (sh.start < dayStart || sh.start >= dayEnd) continue;
      const signIn = events.find((e) => e.dir === 'in' && e.at >= sh.start - 2 * 60 * MIN && e.at < sh.end);
      const outs = events.filter((e) => e.dir === 'out' && e.at >= (signIn?.at ?? sh.start) && e.at <= sh.end + 3 * 60 * MIN);
      const signOut = outs.at(-1);

      const row = { name: names[id], shift: sh, signIn: signIn?.at ?? null, signOut: signOut?.at ?? null, flags: [] };
      if (!signIn) row.flags.push({ type: 'noSignIn' });
      else if (signIn.at - sh.start > grace) row.flags.push({ type: 'late', min: (signIn.at - sh.start) / MIN });
      if (signIn && !signOut) row.flags.push({ type: 'noSignOut' });
      else if (signOut && sh.end - signOut.at > grace) row.flags.push({ type: 'early', min: (sh.end - signOut.at) / MIN });
      rows.push(row);
    }
  }
  rows.sort((a, b) => a.shift.start - b.shift.start);
  rows.seen = seen;
  rows.channelsSet = clockChannels().size > 0;
  return rows;
}
