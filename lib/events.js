// Turns a Slack event into a tiny "metadata only" object.
// THIS IS THE PRIVACY GATE: message text is never copied or saved.
// The ONLY time text is looked at: messages in sign-in channels (CLOCK_CHANNEL_IDS),
// where it's checked for sign-in/sign-off words and turned into just "in" or "out".
import { clockChannels, detectClock } from './clock.js';

const IGNORED_SUBTYPES = new Set([
  'message_changed', 'message_deleted', 'channel_join', 'channel_leave', 'channel_topic',
  'channel_purpose', 'channel_name', 'channel_archive', 'channel_unarchive', 'pinned_item',
  'unpinned_item', 'group_join', 'group_leave',
]);

export function toMetadata(e) {
  if (!e || typeof e !== 'object') return null;

  if (e.type === 'reaction_added') {
    if (e.item?.type !== 'message') return null;
    return { kind: 'emoji', channel: e.item.channel, ts: e.item.ts, who: e.user, at: e.event_ts };
  }

  if (e.type !== 'message' || IGNORED_SUBTYPES.has(e.subtype)) return null;
  if (e.channel_type === 'im' || e.channel_type === 'mpim') return null; // never DMs

  const isReply = e.thread_ts && e.thread_ts !== e.ts;

  // Sign-in channels: a NEW post with sign-in/off words is a clock in/out.
  // Everything else in that channel (tasks, replies, emojis) is tracked like normal.
  if (!isReply && clockChannels().has(String(e.channel).toUpperCase())) {
    const dir = detectClock(e.text);
    // If a Slack Workflow/bot posts the sign-in ("@Dani signed in"), credit the person it tags.
    const tagged = String(e.text || '').match(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/);
    const who = e.bot_id || !e.user ? tagged?.[1] : e.user;
    if (dir && who) return { kind: 'clock', channel: e.channel, ts: e.ts, who, dir };
  }

  if (isReply) {
    return { kind: 'reply', channel: e.channel, ts: e.thread_ts, who: e.user, at: e.ts };
  }

  return {
    kind: 'new',
    channel: e.channel,
    ts: e.ts,
    author: e.user || e.bot_id,
    botId: e.bot_id || null,
  };
}

export function tsToIso(ts) {
  return new Date(Math.round(Number(ts) * 1000)).toISOString();
}
