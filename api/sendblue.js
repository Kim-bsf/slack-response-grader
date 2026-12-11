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
// Returns null if OK, or a short reason (never includes the secret) if not.
function checkAuth(request) {
  const secret = String(process.env.SENDBLUE_WEBHOOK_SECRET || '').trim();
  if (!secret) return 'SENDBLUE_WEBHOOK_SECRET is missing in Vercel (or no redeploy after adding it)';
  if (secret.length < 20) return `SENDBLUE_WEBHOOK_SECRET is too short (${secret.length} chars, need 20+)`;
  const key = (new URL(request.url).searchParams.get('key') || '').trim();
  if (key && safeEqual(key, secret)) return null;
  for (const [, value] of request.headers) {
    const v = String(value).trim();
    if (safeEqual(v, secret) || safeEqual(v, `Bearer ${secret}`)) return null;
  }
  const headerNames = [...request.headers.keys()].filter((h) => /sb|sendblue|secret|sign|auth|token/i.test(h));
  return key
    ? `?key= is in the URL but does not match (URL key ${key.length} chars, Vercel secret ${secret.length} chars)`
    : `no ?key= in the URL; secret-like headers seen: ${headerNames.join(', ') || 'none'}`;
}

export async function POST(request) {
  const problem = checkAuth(request);
  if (problem) {
    console.warn('sendblue rejected:', problem);
    return new Response('unauthorized', { status: 401 });
  }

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
