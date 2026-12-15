// Sendblue texts: wait-time tracking with NO phone numbers and NO message words saved.
import crypto from 'node:crypto';
import { isOnShift, onShiftMinutes, TZ } from './time.js';
import { grade, gradeRank } from './grade.js';

// Turns a phone number into a one-way scrambled code. Same client = same code,
// but nobody can turn the code back into the number.
export function scrambleContact(raw) {
  const key = process.env.SENDBLUE_HASH_KEY;
  if (!key) throw new Error('SENDBLUE_HASH_KEY missing');
  let v = String(raw || '').trim().toLowerCase();
  if (!v.includes('@')) {
    v = v.replace(/\D/g, '');
    if (v.length === 10) v = '1' + v;
  }
  if (!v) return null;
  return crypto.createHmac('sha256', key).update(v).digest('hex').slice(0, 20);
}

// Which Sendblue "source" labels mean automation. Change with SENDBLUE_AUTO_SOURCES if needed.
function autoSources() {
  return new Set(String(process.env.SENDBLUE_AUTO_SOURCES || 'ghl,api,automation,workflow,zapier,make,n8n,ai,bot')
    .split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
}
export function isHumanSend(p) {
  const src = String(p.source || '').trim().toLowerCase();
  if (src) return !autoSources().has(src);       // labeled: anything not an automation = a person
  return Boolean(p.seat_id || p.sender_email);   // unlabeled: fall back to dashboard seat
}

// THE PRIVACY GATE for Sendblue: keeps only direction, time, message ID, and scrambled code.
export function toTextEvent(p) {
  if (!p || typeof p !== 'object') return null;
  if (p.group_id) return null; // skip group chats
  const status = String(p.status || '').toUpperCase();
  if (['ERROR', 'FAILED', 'DECLINED'].includes(status)) return null; // failed sends aren't replies
  const at = Date.parse(p.date_sent);
  const conv = scrambleContact(p.number || (p.is_outbound ? p.to_number : p.from_number));
  if (!p.message_handle || !conv || !Number.isFinite(at)) return null;
  return {
    id: String(p.message_handle).slice(0, 100),
    conv,
    direction: p.is_outbound ? 'out' : 'in',
    at: new Date(at).toISOString(),
    // Sendblue labels where each sent text came from in "source" (e.g. "ghl" = GoHighLevel automation).
    // We only keep yes/no for "a person sent this" — never the label, email, or seat itself.
    human: p.is_outbound ? isHumanSend(p) : null,
  };
}

// Builds "waits": a client texts (maybe several times) -> first HUMAN reply after.
// Only dashboard replies (human = true) count. Automated texts (GHL flows) are skipped,
// and so is anything within AUTO_REPLY_SECONDS of the client's text.
export function buildWaits(events, dayStart, dayEnd) {
  const autoMs = Number(process.env.AUTO_REPLY_SECONDS || 15) * 1000;
  const byConv = {};
  for (const e of events) (byConv[e.conv] ||= []).push({ ...e, t: Date.parse(e.at) });

  const waits = [];
  for (const list of Object.values(byConv)) {
    list.sort((a, b) => a.t - b.t);
    let open = null;   // the first unanswered client text
    let lastIn = null; // the latest client text (for auto-reply check)
    for (const e of list) {
      if (e.direction === 'in') {
        if (!open) open = { conv: e.conv, start: e.t, reply: null };
        lastIn = e.t;
      } else if (open) {
        if (e.human !== true) continue;        // automation (GHL), not a person
        if (e.t - lastIn <= autoMs) continue; // instant = automated, not a human reply
        open.reply = e.t;
        waits.push(open);
        open = null;
      }
    }
    if (open) waits.push(open);
  }
  return waits.filter((w) => w.start >= dayStart && w.start < dayEnd).sort((a, b) => a.start - b.start);
}

// Same calendar rules as Slack. One shared line, so the replier is whoever was on shift when the reply went out.
export function scoreTexts({ waits, team, shifts, now = Date.now() }) {
  const names = Object.fromEntries(team.map((t) => [t.slack_user_id, t.name]));
  const shiftsBy = {};
  for (const s of shifts) (shiftsBy[s.slack_user_id] ||= []).push(s);
  const onAt = (t) => Object.keys(names).filter((id) => isOnShift(t, shiftsBy[id]));

  const people = {};
  const person = (id) => (people[id] ||= { id, name: names[id], times: [], missed: 0 });
  const missed = [], covered = [], afterHours = [];
  let replied = 0, totalWait = 0;

  for (const w of waits) {
    const onStart = onAt(w.start);
    if (w.reply) { replied++; totalWait += (w.reply - w.start) / 60000; }

    if (!onStart.length) {
      afterHours.push({ w, by: w.reply ? onAt(w.reply).map((id) => names[id]) : null });
      continue;
    }
    if (!w.reply) {
      onStart.forEach((id) => person(id).missed++);
      missed.push({ w, should: onStart.map((id) => names[id]), waiting: (now - w.start) / 60000 });
      continue;
    }
    const onReply = onAt(w.reply);
    const same = onStart.filter((id) => onReply.includes(id));
    if (same.length) {
      same.forEach((id) => person(id).times.push(onShiftMinutes(w.start, w.reply, shiftsBy[id])));
    } else {
      onStart.forEach((id) => person(id).missed++);
      onReply.forEach((id) => person(id).times.push(onShiftMinutes(w.start, w.reply, shiftsBy[id])));
      // (onReply people are on shift at reply time, so on-shift minutes are right here)
      covered.push({ w, should: onStart.map((id) => names[id]), did: onReply.map((id) => names[id]) });
    }
  }

  const rows = Object.values(people).map((p) => {
    const handled = p.times.length;
    const avg = handled ? p.times.reduce((a, b) => a + b, 0) / handled : 0;
    return { ...p, handled, avg, grade: grade(avg, handled, p.missed) };
  });
  rows.sort((a, b) => gradeRank(a.grade) - gradeRank(b.grade) || a.avg - b.avg);
  return { total: waits.length, replied, avgWait: replied ? totalWait / replied : 0, rows, missed, covered, afterHours };
}

function fmtMin(n) {
  if (n < 1) return `${Math.round(n * 60)}s`;
  if (n < 60) return `${n.toFixed(1)} min`;
  return `${(n / 60).toFixed(1)} hr`;
}
const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
const tag = (w) => `client #${w.conv.slice(0, 4)}`;
const names = (l) => (l.length <= 2 ? l.join(' & ') : `${l.slice(0, -1).join(', ')} & ${l.at(-1)}`);

// Counts how many outbound texts were human vs automated on the day.
export function outboundStats(events, dayStart, dayEnd) {
  const out = events.filter((e) => e.direction === 'out' && Date.parse(e.at) >= dayStart && Date.parse(e.at) < dayEnd);
  const human = out.filter((e) => e.human === true).length;
  return { human, auto: out.length - human };
}

export function formatTexts(s, stats = null) {
  const out = [
    '📱 *Sendblue texts:*',
    `Client texts: *${s.total}*  ·  Replied: *${s.replied}*  ·  Avg wait: *${s.replied ? fmtMin(s.avgWait) : '—'}*  ·  No reply: *${s.missed.length}*`,
  ];
  if (stats) out.push(`Texts sent: *${stats.human}* by people (dashboard)  ·  *${stats.auto}* automated (skipped)`);
  if (stats && stats.auto > 0 && stats.human === 0) {
    return [...out, "⚠️ _No texts were marked as sent from the dashboard, so the grader can't tell people from automation yet. Grades are paused for texts. Tell Claude so it can be fixed._"];
  }
  if (!s.total) return [...out, '_No client texts this day._'];
  for (const r of s.rows) {
    out.push(`*${r.grade}*  ${r.name}  —  ${r.handled} replied  ·  avg ${r.handled ? fmtMin(r.avg) : '—'}  ·  ${r.missed} missed`);
  }
  for (const x of s.missed) {
    out.push(`❌ Text from ${tag(x.w)} at ${clock(x.w.start)} — ${names(x.should)} on shift, *no reply* (waiting ${fmtMin(x.waiting)})`);
  }
  for (const x of s.covered) {
    const did = x.did.length ? names(x.did) : 'someone off shift';
    out.push(`🔁 Text from ${tag(x.w)} at ${clock(x.w.start)} — ${names(x.should)} should have replied, ${did} did _(${fmtMin((x.w.reply - x.w.start) / 60000)} later)_`);
  }
  for (const x of s.afterHours) {
    const who = x.by === null ? '_no reply yet_' : `${x.by.length ? names(x.by) : 'someone'} replied _(${fmtMin((x.w.reply - x.w.start) / 60000)} later)_`;
    out.push(`🌙 Text from ${tag(x.w)} at ${clock(x.w.start)} — outside team hours, no one dinged — ${who}`);
  }
  return out;
}
