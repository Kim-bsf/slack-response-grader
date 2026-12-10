// Database: free Postgres from Vercel > Storage (Neon). Vercel adds DATABASE_URL for you.
// Tables are created automatically the first time the app runs.
// NOTE: there is NO column for message text anywhere. The database can't hold what anyone said.
import { neon } from '@neondatabase/serverless';

let driver;
export function setDriver(d) { driver = d; ready = null; } // used by tests only
function sql() { return (driver ||= neon(process.env.DATABASE_URL)); }

// Run one query with $1, $2... placeholders (values are never pasted into the SQL text).
export function q(text, params = []) {
  return sql().query(text, params);
}

// Run several queries as one all-or-nothing transaction.
export function tx(list) {
  const s = sql();
  return s.transaction(list.map(([text, params]) => s.query(text, params || [])));
}

const SCHEMA = [
  `create table if not exists tracked_messages (
     channel_id text not null, message_ts text not null, author_id text not null,
     posted_at timestamptz not null, primary key (channel_id, message_ts))`,
  `create index if not exists tracked_messages_posted_at on tracked_messages (posted_at)`,
  `create table if not exists responses (
     channel_id text not null, message_ts text not null, responder_id text not null,
     responded_at timestamptz not null, kind text not null check (kind in ('emoji','reply')),
     primary key (channel_id, message_ts, responder_id))`,
  `create index if not exists responses_message_ts on responses (message_ts)`,
  `create table if not exists team_members (slack_user_id text primary key, name text not null)`,
  `create table if not exists team_shifts (
     slack_user_id text not null, starts_at timestamptz not null, ends_at timestamptz not null)`,
  `create index if not exists team_shifts_range on team_shifts (starts_at, ends_at)`,
  `create table if not exists watch_list (slack_id text primary key, label text)`,
  `create table if not exists clock_events (
     channel_id text not null, message_ts text not null, user_id text not null,
     direction text not null check (direction in ('in','out')), at timestamptz not null,
     primary key (channel_id, message_ts))`,
  `create index if not exists clock_events_at on clock_events (at)`,
  // Sendblue: conv is a scrambled code, NOT a phone number. No message words.
  `create table if not exists text_events (
     id text primary key, conv text not null,
     direction text not null check (direction in ('in','out')), at timestamptz not null)`,
  `create index if not exists text_events_conv_at on text_events (conv, at)`,
  `alter table text_events add column if not exists human boolean`,
];

let ready;
export function ensureSchema() {
  return (ready ||= (async () => { for (const s of SCHEMA) await q(s); })().catch((e) => { ready = null; throw e; }));
}

// Postgres gives back Date objects; the report code wants ISO strings.
export function isoRows(rows, cols) {
  return rows.map((r) => {
    const o = { ...r };
    for (const c of cols) if (o[c] instanceof Date) o[c] = o[c].toISOString();
    return o;
  });
}
