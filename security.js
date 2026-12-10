import crypto from 'node:crypto';

function safeEqual(a, b) {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

// Proves a request really came from Slack (signed with your app's Signing Secret).
export function verifySlack(headers, rawBody) {
  const secret = process.env.SLACK_SIGNING_SECRET;
  const ts = headers.get('x-slack-request-timestamp');
  const sig = headers.get('x-slack-signature');
  if (!secret || !ts || !sig) return false;
  // Reject anything older than 5 minutes (stops replayed requests).
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const expected =
    'v0=' + crypto.createHmac('sha256', secret).update(`v0:${ts}:${rawBody}`).digest('hex');
  return safeEqual(expected, sig);
}

// Checks "Authorization: Bearer <secret>" against an env var.
export function checkBearer(headers, envName) {
  const secret = process.env[envName];
  const auth = headers.get('authorization') || '';
  return Boolean(secret) && safeEqual(auth, `Bearer ${secret}`);
}
