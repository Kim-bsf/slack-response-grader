// Sendblue sends a notice here for every client text (receive) and every text we send (outbound).
// We keep: message ID, in/out, time, and a scrambled code for the conversation. Nothing else.
import crypto from 'node:crypto';
import { toTextEvent } from '../lib/texts.js';
import { q, ensureSchema } from '../lib/db.js';

function safeEqual(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

// Sendblue puts your webhook secret in a request header. We also accept ?key=... in the URL.
function authorized(request) {
  const secret = process.env.SENDBLUE_WEBHOOK_SECRET;
  if (!secret || secret.length < 20) return false;
  const key = new URL(request.url).searchParams.get('key');
  if (key && safeEqual(key, secret)) return true;
  for (const [, value] of request.headers) {
    if (safeEqual(value, secret) || safeEqual(value, `Bearer ${secret}`)) return true;
  }
  return false;
}

export async function POST(request) {
  if (!authorized(request)) return new Response('unauthorized', { status: 401 });

  let payload;
  try { payload = await request.json(); } catch { return new Response('bad request', { status: 400 }); }

  let ev = null;
  try {
    ev = toTextEvent(payload); // number scrambled, words dropped
  } catch (err) {
    console.error('sendblue setup error:', err?.message);
  }
  payload = null;

  if (ev) {
    try {
      await ensureSchema();
      await q(
        // Sendblue sends several status updates per outbound text; if ANY of them shows a seat, it's human.
        `insert into text_events (id, conv, direction, at, human) values ($1, $2, $3, $4, $5)
         on conflict (id) do update set human = coalesce(text_events.human, false) or coalesce(excluded.human, false)`,
        [ev.id, ev.conv, ev.direction, ev.at, ev.human],
      );
    } catch (err) {
      console.error('text save failed:', err?.message);
    }
  }
  return new Response('ok');
}
