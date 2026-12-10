// Slack sends every event here. We keep timestamps + IDs only.
import { verifySlack } from '../lib/security.js';
import { toMetadata, tsToIso } from '../lib/events.js';
import { q, ensureSchema } from '../lib/db.js';

export async function POST(request) {
  const raw = await request.text();
  if (!verifySlack(request.headers, raw)) return new Response('unauthorized', { status: 401 });

  let body;
  try { body = JSON.parse(raw); } catch { return new Response('bad request', { status: 400 }); }

  if (body.type === 'url_verification') return Response.json({ challenge: body.challenge });
  if (body.type !== 'event_callback') return new Response('ok');

  // Strip the event down to metadata right away. `body` (with text) is not used after this line.
  const meta = toMetadata(body.event);
  body = null;

  if (meta) {
    try {
      await save(meta);
    } catch (err) {
      // Log only the error message — never the event.
      console.error('save failed:', err?.message);
    }
  }
  return new Response('ok');
}

export async function save(meta) {
  await ensureSchema();

  if (meta.kind === 'clock') {
    await q(
      `insert into clock_events (channel_id, message_ts, user_id, direction, at)
       values ($1, $2, $3, $4, $5) on conflict do nothing`,
      [meta.channel, meta.ts, meta.who, meta.dir, tsToIso(meta.ts)],
    );
    return;
  }

  if (meta.kind === 'new') {
    const ids = [meta.author, meta.botId].filter(Boolean);
    const watched = await q('select 1 from watch_list where slack_id = any($1::text[]) limit 1', [ids]);
    if (!watched.length) return; // not from someone on the watch list
    await q(
      `insert into tracked_messages (channel_id, message_ts, author_id, posted_at)
       values ($1, $2, $3, $4) on conflict do nothing`,
      [meta.channel, meta.ts, meta.author, tsToIso(meta.ts)],
    );
    return;
  }

  // emoji or reply: only counts if it's on a tracked message
  if (!meta.who) return;
  const msg = await q('select author_id from tracked_messages where channel_id = $1 and message_ts = $2', [meta.channel, meta.ts]);
  if (!msg.length || msg[0].author_id === meta.who) return; // untracked, or author reacting to themselves

  // "on conflict do nothing" keeps each person's FIRST response
  await q(
    `insert into responses (channel_id, message_ts, responder_id, responded_at, kind)
     values ($1, $2, $3, $4, $5) on conflict do nothing`,
    [meta.channel, meta.ts, meta.who, tsToIso(meta.at), meta.kind],
  );
}
