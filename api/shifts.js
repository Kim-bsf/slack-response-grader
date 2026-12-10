// The Google Calendar script pushes the team, watch list, and shift blocks here.
// (Env var is still named SHEET_SYNC_SECRET so you don't have to change Vercel.)
import { checkBearer } from '../lib/security.js';
import { tx, ensureSchema } from '../lib/db.js';

const SLACK_ID = /^[UWB][A-Z0-9]{5,}$/;
const DAY = 86400000;

function iso(v) {
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export async function POST(request) {
  if (!checkBearer(request.headers, 'SHEET_SYNC_SECRET')) {
    return new Response('unauthorized', { status: 401 });
  }

  let body;
  try { body = await request.json(); } catch { return new Response('bad json', { status: 400 }); }

  const errors = [];
  const team = [];
  for (const r of body.team || []) {
    const id = String(r.slackUserId || '').trim();
    if (!SLACK_ID.test(id)) { errors.push(`Team: bad Slack ID for "${String(r.name).slice(0, 40)}"`); continue; }
    team.push({ slack_user_id: id, name: String(r.name || '').trim().slice(0, 60) });
  }
  const watch = [];
  for (const r of body.watch || []) {
    const id = String(r.slackId || '').trim();
    if (!SLACK_ID.test(id)) { errors.push(`Watch list: bad Slack ID for "${String(r.label).slice(0, 40)}"`); continue; }
    watch.push({ slack_id: id, label: String(r.label || '').trim().slice(0, 60) });
  }

  const winStart = iso(body.windowStart), winEnd = iso(body.windowEnd);
  if (!winStart || !winEnd || Date.parse(winEnd) - Date.parse(winStart) > 62 * DAY || winEnd <= winStart) {
    return Response.json({ ok: false, errors: ['Bad date window. Nothing changed.'] }, { status: 400 });
  }
  const teamIds = new Set(team.map((t) => t.slack_user_id));
  const shifts = [];
  for (const r of body.shifts || []) {
    const row = { slack_user_id: String(r.slackUserId || '').trim(), starts_at: iso(r.start), ends_at: iso(r.end) };
    if (!teamIds.has(row.slack_user_id) || !row.starts_at || !row.ends_at || row.ends_at <= row.starts_at) continue;
    shifts.push(row);
  }

  if (!team.length || !watch.length) {
    return Response.json({ ok: false, errors: [...errors, 'Need at least 1 team member and 1 watch-list person. Nothing changed.'] }, { status: 400 });
  }

  const col = (rows, k) => rows.map((r) => r[k]);
  try {
    await ensureSchema();
    // All-or-nothing: if any part fails, nothing changes.
    await tx([
      ['delete from team_members'],
      ['delete from watch_list'],
      // Replace only the shifts inside the window the calendar sent (older history stays).
      ['delete from team_shifts where starts_at >= $1 and starts_at < $2', [winStart, winEnd]],
      ['insert into team_members (slack_user_id, name) select * from unnest($1::text[], $2::text[]) on conflict do nothing',
        [col(team, 'slack_user_id'), col(team, 'name')]],
      ['insert into watch_list (slack_id, label) select * from unnest($1::text[], $2::text[]) on conflict do nothing',
        [col(watch, 'slack_id'), col(watch, 'label')]],
      ['insert into team_shifts (slack_user_id, starts_at, ends_at) select * from unnest($1::text[], $2::timestamptz[], $3::timestamptz[])',
        [col(shifts, 'slack_user_id'), col(shifts, 'starts_at'), col(shifts, 'ends_at')]],
    ]);
  } catch (err) {
    console.error('shift save failed:', err?.message);
    return Response.json({ ok: false, errors: ['Database save failed'] }, { status: 500 });
  }

  return Response.json({ ok: true, team: team.length, watch: watch.length, shifts: shifts.length, errors });
}
