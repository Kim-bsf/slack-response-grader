// Pure scoring logic (no database) so it can be tested.
import { isOnShift, onShiftMinutes, TZ } from './time.js';
import { grade, gradeRank, scale } from './grade.js';

// Rules (based on who is on the Google Calendar when the message lands):
// 1. Someone is on shift and one of them picks it up -> normal, their on-shift time counts.
// 2. Someone is on shift, but only an OFF-shift person picks it up
//      -> on-shift people get a MISS, picker-upper gets credit,
//         note: "Dani should have picked up, Sandra did".
// 3. Someone is on shift and nobody picks it up -> MISS for each on-shift person.
// 4. Nobody is on shift -> track who picked it up first + how long. Nobody gets dinged.
export function scoreDay({ messages, responses, team, shifts }) {
  const names = Object.fromEntries(team.map((t) => [t.slack_user_id, t.name]));
  const shiftsBy = {};
  for (const s of shifts) (shiftsBy[s.slack_user_id] ||= []).push(s);

  const people = {};
  const person = (id) => (people[id] ||= { id, name: names[id] || id, times: [], missed: 0 });
  for (const t of team) if (shiftsBy[t.slack_user_id]) person(t.slack_user_id); // show everyone who worked

  const respBy = {};
  for (const r of responses) {
    if (!names[r.responder_id]) continue; // only team members count
    (respBy[`${r.channel_id}|${r.message_ts}`] ||= []).push(r);
  }

  const coveredForOthers = []; // rule 2
  const missed = [];           // rule 3
  const afterHours = [];       // rule 4
  let answered = 0;

  for (const m of messages) {
    const posted = Date.parse(m.posted_at);
    const list = (respBy[`${m.channel_id}|${m.message_ts}`] || [])
      .sort((a, b) => Date.parse(a.responded_at) - Date.parse(b.responded_at));
    if (list.length) answered++;

    const onShift = Object.keys(names).filter((id) => isOnShift(posted, shiftsBy[id]));
    const clockMin = (r) => (Date.parse(r.responded_at) - posted) / 60000;
    // On shift when they responded -> count only on-shift minutes.
    // Off shift (covering for someone) -> count the real clock time it took.
    const credit = (r) => {
      const at = Date.parse(r.responded_at);
      const mine = shiftsBy[r.responder_id];
      person(r.responder_id).times.push(isOnShift(at, mine) ? onShiftMinutes(posted, at, mine) : (at - posted) / 60000);
    };

    if (!onShift.length) {
      afterHours.push({ m, by: list[0] ? names[list[0].responder_id] : null, minutes: list[0] ? clockMin(list[0]) : null });
      continue;
    }

    const onShiftPick = list.find((r) => onShift.includes(r.responder_id));
    if (onShiftPick) {
      credit(onShiftPick);
    } else if (list.length) {
      credit(list[0]);
      onShift.forEach((id) => person(id).missed++);
      coveredForOthers.push({ m, should: onShift.map((id) => names[id]), did: names[list[0].responder_id], minutes: clockMin(list[0]) });
    } else {
      onShift.forEach((id) => person(id).missed++);
      missed.push({ m, should: onShift.map((id) => names[id]) });
    }
  }

  const rows = Object.values(people).map((p) => {
    const handled = p.times.length;
    const avg = handled ? p.times.reduce((a, b) => a + b, 0) / handled : 0;
    return { ...p, handled, avg, slowest: handled ? Math.max(...p.times) : 0, grade: grade(avg, handled, p.missed) };
  });
  rows.sort((a, b) => gradeRank(a.grade) - gradeRank(b.grade) || a.avg - b.avg);

  return { total: messages.length, answered, rows, coveredForOthers, missed, afterHours };
}

function fmtMin(n) {
  if (n < 1) return `${Math.round(n * 60)}s`;
  if (n < 60) return `${n.toFixed(1)} min`;
  return `${(n / 60).toFixed(1)} hr`;
}

function joinNames(list) {
  return list.length <= 2 ? list.join(' & ') : `${list.slice(0, -1).join(', ')} & ${list.at(-1)}`;
}

function where(m) {
  const link = `https://slack.com/archives/${m.channel_id}/p${String(m.message_ts).replace('.', '')}`;
  const time = new Date(m.posted_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
  return `<#${m.channel_id}> <${link}|${time}>`;
}

export function formatReport(dateStr, s, clockRows = null) {
  const label = new Date(`${dateStr}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
  const lines = [
    `📋 *Slack Response Report — ${label}*`,
    `Tracked messages: *${s.total}*  ·  Picked up: *${s.answered}*  ·  Missed: *${s.missed.length}*  ·  Outside hours: *${s.afterHours.length}*`,
    '',
  ];

  if (!s.rows.length) lines.push('_No one was scheduled and no team responses this day._');
  for (const r of s.rows) {
    lines.push(
      `*${r.grade}*  ${r.name}  —  ${r.handled} handled  ·  avg ${r.handled ? fmtMin(r.avg) : '—'}  ·  slowest ${r.handled ? fmtMin(r.slowest) : '—'}  ·  ${r.missed} missed`,
    );
  }

  if (s.missed.length) {
    lines.push('', '❌ *Missed — no one picked up:*');
    for (const x of s.missed) lines.push(`• ${where(x.m)} — ${joinNames(x.should)} was on shift`);
  }
  if (s.coveredForOthers.length) {
    lines.push('', '🔁 *Picked up by someone off shift:*');
    for (const x of s.coveredForOthers) {
      lines.push(`• ${where(x.m)} — ${joinNames(x.should)} should have picked up, ${x.did} did _(${fmtMin(x.minutes)} later)_`);
    }
  }
  if (s.afterHours.length) {
    lines.push('', '🌙 *Outside team working hours — no one dinged:*');
    for (const x of s.afterHours) {
      lines.push(`• ${where(x.m)} — ` + (x.by ? `${x.by} picked up first _(${fmtMin(x.minutes)} later)_` : '_not picked up yet_'));
    }
  }

  if (clockRows) lines.push('', ...formatClock(clockRows));

  const [a, b, c, d] = scale();
  lines.push('', `_Times count only during each person's calendar shift. Grades: A ≤${a} min · B ≤${b} · C ≤${c} · D ≤${d} · F over ${d}. Every 20% missed drops one letter._`);
  return lines.join('\n');
}

function clockTime(ms) {
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
}

export function formatClock(rows) {
  const out = ['🕘 *Sign in / sign off:*'];
  if (rows.channelsSet === false) out.push('⚠️ _CLOCK_CHANNEL_IDS is not set in Vercel, so sign-ins are not being checked._');
  else if (rows.seen === 0 && rows.length) out.push('⚠️ _No sign-in or sign-off posts were recognized this day. Check the channel ID and the words the team uses._');
  else if (rows.seen !== undefined) out.push(`_${rows.seen} sign-in/sign-off posts recognized_`);
  if (!rows.length) return [...out, '_No one was scheduled._'];
  const flagged = rows.filter((r) => r.flags.length);
  if (!flagged.length) return [...out, '✅ Everyone signed in and off on time.'];
  for (const r of flagged) {
    const notes = r.flags.map((f) => {
      if (f.type === 'noSignIn') return '❗ never signed in';
      if (f.type === 'late') return `signed in *${fmtMin(f.min)} late* (${clockTime(r.signIn)})`;
      if (f.type === 'early') return `signed off *${fmtMin(f.min)} early* (${clockTime(r.signOut)})`;
      return "didn't sign off";
    });
    out.push(`• ${r.name} _(shift ${clockTime(r.shift.start)}–${clockTime(r.shift.end)})_ — ${notes.join(' · ')}`);
  }
  const ok = rows.length - flagged.length;
  if (ok) out.push(`✅ ${ok} other shift${ok === 1 ? '' : 's'} on time.`);
  return out;
}
