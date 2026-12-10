// Runs every morning (see vercel.json). Grades yesterday and DMs the report to everyone in REPORT_USER_ID.
import { checkBearer } from '../lib/security.js';
import { q, ensureSchema, isoRows } from '../lib/db.js';
import { localDayRange, yesterdayLocal } from '../lib/time.js';
import { scoreDay, formatReport } from '../lib/report.js';
import { scoreClock } from '../lib/clock.js';
import { buildWaits, scoreTexts, formatTexts, outboundStats } from '../lib/texts.js';

const KEEP_DAYS = Number(process.env.KEEP_DAYS || 90);
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();

export async function buildReport(dateStr) {
  await ensureSchema();
  const { start, end } = localDayRange(dateStr);

  const messages = isoRows(await q(
    `select channel_id, message_ts, posted_at from tracked_messages
     where posted_at >= $1 and posted_at < $2 order by posted_at limit 5000`,
    [iso(start), iso(end)],
  ), ['posted_at']);

  // Shifts that touch the day (plus a few days after, for late pickups).
  const shifts = isoRows(await q(
    `select slack_user_id, starts_at, ends_at from team_shifts where starts_at < $1 and ends_at > $2`,
    [iso(end + 4 * DAY), iso(start - DAY)],
  ), ['starts_at', 'ends_at']);

  const team = await q('select slack_user_id, name from team_members');

  const responses = isoRows(await q(
    `select r.channel_id, r.message_ts, r.responder_id, r.responded_at
     from responses r join tracked_messages m using (channel_id, message_ts)
     where m.posted_at >= $1 and m.posted_at < $2`,
    [iso(start), iso(end)],
  ), ['responded_at']);

  const clocks = isoRows(await q(
    'select user_id, direction, at from clock_events where at >= $1 and at < $2',
    [iso(start - 3 * 3600000), iso(end + DAY)],
  ), ['at']);

  const clockRows = scoreClock({ team, shifts, clocks, dayStart: start, dayEnd: end });
  let text = formatReport(dateStr, scoreDay({ messages, responses, team, shifts }), clockRows);

  if (process.env.SENDBLUE_HASH_KEY) {
    // Texts from the day before too, so a wait that started earlier isn't counted twice.
    const textEvents = isoRows(await q(
      `select conv, direction, at, human from text_events
       where (conv in (select distinct conv from text_events where direction = 'in' and at >= $1 and at < $2) and at >= $3)
          or (direction = 'out' and at >= $1 and at < $2)`,
      [iso(start), iso(end), iso(start - DAY)],
    ), ['at']);
    const waits = buildWaits(textEvents, start, end);
    const block = formatTexts(scoreTexts({ waits, team, shifts }), outboundStats(textEvents, start, end));
    // Put the texts section just above the footer line.
    const lines = text.split('\n');
    lines.splice(lines.length - 1, 0, ...block, '');
    text = lines.join('\n');
  }
  return text;
}

export async function GET(request) {
  if (!checkBearer(request.headers, 'CRON_SECRET')) return new Response('unauthorized', { status: 401 });

  const qDate = new URL(request.url).searchParams.get('date');
  const dateStr = qDate && /^\d{4}-\d{2}-\d{2}$/.test(qDate) ? qDate : yesterdayLocal();

  let text;
  try {
    text = await buildReport(dateStr);
  } catch (err) {
    console.error('report failed:', err?.message);
    return new Response('database error', { status: 500 });
  }

  // REPORT_USER_ID can be one ID or several, separated by commas: U0KIM0001,U0MGR0001
  const recipients = String(process.env.REPORT_USER_ID || '').split(',').map((s) => s.trim()).filter(Boolean);
  const results = [];
  for (const channel of recipients) {
    const r = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`,
      },
      body: JSON.stringify({ channel, text, unfurl_links: false }),
    }).then((x) => x.json());
    results.push({ to: channel, ok: r.ok, error: r.error || null });
  }

  // Housekeeping: delete old data so we never keep it longer than needed.
  const cutoff = iso(Date.now() - KEEP_DAYS * DAY);
  await tx_cleanup(cutoff);

  return Response.json({ ok: results.length > 0 && results.every((r) => r.ok), date: dateStr, sent: results });
}

async function tx_cleanup(cutoff) {
  await q('delete from responses where responded_at < $1', [cutoff]);
  await q('delete from tracked_messages where posted_at < $1', [cutoff]);
  await q('delete from team_shifts where ends_at < $1', [cutoff]);
  await q('delete from clock_events where at < $1', [cutoff]);
  await q('delete from text_events where at < $1', [cutoff]);
}
