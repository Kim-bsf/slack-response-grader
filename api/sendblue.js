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
function checkAuth(request, rawBody) {
  const secret = String(process.env.SENDBLUE_WEBHOOK_SECRET || '').trim();
  if (!secret) return 'SENDBLUE_WEBHOOK_SECRET is missing in Vercel (or no redeploy after adding it)';
  if (secret.length < 20) return `SENDBLUE_WEBHOOK_SECRET is too short (${secret.length} chars, need 20+)`;
  const key = (new URL(request.url).searchParams.get('key') || '').trim();
  if (key && safeEqual(key, secret)) return null;
  const sbSecret = (request.headers.get('sb-signing-secret') || '').trim();
  if (sbSecret && safeEqual(sbSecret, secret)) return null;
  // Sendblue signature: HMAC-SHA256 of the body using the secret (hex or base64, maybe "sha256=" in front).
  const sig = (request.headers.get('x-sendblue-signature') || '').trim().replace(/^sha256=/i, '');
  if (sig) {
    const mac = crypto.createHmac('sha256', secret).update(rawBody);
    const digest = mac.digest();
    if (safeEqual(sig, digest.toString('hex')) || safeEqual(sig, digest.toString('base64'))) return null;
  }
  if (key) return `?key= in the URL does not match (URL key ${key.length} chars, Vercel secret ${secret.length} chars)`;
  return `Sendblue's secret does not match Vercel's (Sendblue sent a ${sbSecret.length}-char secret, Vercel has ${secret.length} chars)`;
}

const PRIVATE_KEYS = /content|number|email|participants|media|display_name|app_card|reply_to|thread|text|body|name|contact|phone/i;
function safeShape(p) {
  const out = { is_outbound: p.is_outbound, fields: Object.keys(p).sort() };
  for (const [k, v] of Object.entries(p)) {
    if (PRIVATE_KEYS.test(k) || k === 'message_handle') continue;
    if (v === null || typeof v === 'boolean' || typeof v === 'number') out[k] = v;
    else if (typeof v === 'string' && v.length <= 40 && !/@|\+?\d{7,}/.test(v)) out[k] = v;
    else if (typeof v === 'object') out[k] = `{${Object.keys(v).join(',')}}`;
  }
  return out;
}

export async function POST(request) {
  const raw = await request.text();
  const problem = checkAuth(request, raw);
  if (problem) {
    console.warn('sendblue rejected:', problem);
    return new Response('unauthorized', { status: 401 });
  }

  let payload;
  try { payload = JSON.parse(raw); } catch { return new Response('bad request', { status: 400 }); }

  // TEMPORARY CHECK (turn on with SENDBLUE_DEBUG=1): logs the field NAMES of each Sendblue message,
  // plus short values of harmless fields only. Never logs words, phone numbers, or emails.
  if (process.env.SENDBLUE_DEBUG === '1') {
    try { console.warn('sendblue fields:', JSON.stringify(safeShape(payload))); } catch {}
  }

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
