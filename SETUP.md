# ⏱ Slack Response Grader — Setup Guide

**What it does:** When someone on your **Watch List** (like you or Jaymie) posts in a tracked channel, a stopwatch starts. It checks your **shifts Google Calendar** to see who was supposed to be on. When a team member reacts with any emoji or replies in the thread, the stopwatch stops. Every morning you get a Slack DM with grades, misses, and notes.

**What it can NOT do:**
- ❌ It can't see DMs or group DMs. It doesn't have permission.
- ❌ It can't see private channels.
- ❌ It can't see any public channel you haven't invited it to.
- ❌ It can't save what anyone wrote. The database has no spot for message text.
- ❌ It doesn't look at the words in any message, except in your sign-in channel(s), where it only checks for words like "signing on" or "signing off."

It takes about 35–40 minutes. Do the steps in order.

---

## Step 1 — Put the code on GitHub · 3 min

1. Unzip `slack-response-grader.zip`.
2. On GitHub, click **New repository**. Name it `slack-response-grader` and set it to **Private**.
3. Click **uploading an existing file** and drag in everything from inside the unzipped folder. Then click **Commit**.

## Step 2 — Put it online (Vercel) · 5 min

1. On Vercel, click **Add New**, then **Project**, then import `slack-response-grader`.
2. Before you click Deploy, open **Environment Variables** and add these:

| Name | What to put |
|---|---|
| `SHEET_SYNC_SECRET` | make up a long random password (32+ characters, use a password generator). The calendar script uses it. |
| `CRON_SECRET` | another, different long random password |
| `REPORT_USER_ID` | **your** Slack member ID (in Slack, click your name, then **⋮**, then **Copy member ID**) |

3. Click **Deploy**. Copy your site address, for example `https://slack-response-grader.vercel.app`.

## Step 3 — Add the free database (inside Vercel) · 3 min

1. In your Vercel project, click the **Storage** tab, then **Create Database**.
2. Pick **Neon** (Serverless Postgres), then choose the **Free** plan.
3. Pick the region closest to you (for example, US East), name it `slack-response-grader`, and click **Create**.
4. When it asks to connect, choose **this project** and leave **Production** checked.
   - Leave the **prefix** box **empty**. The code looks for the name `DATABASE_URL`.
5. That's it. Vercel adds the database key (`DATABASE_URL`) for you. 🔒 You never have to copy it.
6. The code builds its own tables the first time it runs, so there's no SQL to paste.

(You'll redeploy in Step 4, which turns the database on.)

## Step 4 — Make the Slack app · 7 min

1. Open `slack-app-manifest.yml` and replace `YOUR-APP` with your Vercel address from Step 2.
2. Go to **api.slack.com/apps**, click **Create New App**, choose **From a manifest**, pick your workspace, paste the file, and click **Create**.
   - Slack may say the Request URL isn't verified yet. That's normal. Keep going.
3. Click **Install to Workspace**, then **Allow**.
4. Copy two things into Vercel's Environment Variables:
   - **OAuth & Permissions**, then **Bot User OAuth Token** (starts with `xoxb-`). Save it as `SLACK_BOT_TOKEN`.
   - **Basic Information**, then **Signing Secret**. Save it as `SLACK_SIGNING_SECRET`.
5. In Vercel, go to **Deployments**, click **⋯** on the newest one, and click **Redeploy**.
6. Back in Slack's app page, go to **Event Subscriptions**, click **Retry** next to the URL until it says **Verified ✓**, then click **Save Changes**.

## Step 5 — Invite the bot to your task channels · 1 min

In each channel you want tracked, type:

```
/invite @Response Timer
```

Only invite it to work channels. You can remove it anytime with `/remove @Response Timer`.

## Step 6 — Set up sign-in channels · 3 min

1. **Invite the bot** to the channel(s) where people sign in and off. These must be public channels.
   ```
   /invite @Response Timer
   ```
2. **Get the channel ID.** Click the channel name at the top, scroll to the bottom of the pop-up, and copy the **Channel ID**. It starts with `C`.
3. In Vercel's **Environment Variables**, add:
   - `CLOCK_CHANNEL_IDS` = the channel ID. For more than one, separate them with commas: `C0123ABC,C0456DEF`
4. **Redeploy** (Deployments, then **⋯**, then **Redeploy**).

**What counts as signing in or off:** any message in that channel with words like:
- **In:** sign in, signing on, signed on, clocking in, logged in, logging on…
- **Off:** sign off, signing off, signed out, clocking out, logged off…

So "Good morning! Signing on 🙌" counts as **in**. A message with both kinds of words, like "signing on, will sign off at 5," is skipped so it can't guess wrong.

**Optional settings** (Vercel env vars):
- `SIGN_IN_WORDS` / `SIGN_OUT_WORDS`: your own word lists, separated by commas, if your team uses different phrases (for example, `here, hopping on`).
- `CLOCK_GRACE_MIN`: how many minutes late or early is still OK. The default is `5`.

Messages in sign-in channels are **only** used for sign-in tracking. They never start the response stopwatch.

## Step 7 — Connect the shifts calendar · 10 min

**A. Make the calendar**
1. In Google Calendar, click **+** next to "Other calendars", then **Create new calendar**. Name it `BSF Shifts`.
2. Add each shift as an event. **The event title is the person's name**, for example `Dani`, at their shift time.
   - Two people on together? Title it `Dani + Sandra`.
   - Same shift every week? Make it a **repeating** event.
   - Don't use all-day events. They're skipped.
3. Open the calendar's **⋮**, then **Settings and sharing**, scroll down, and copy the **Calendar ID**.

**B. Add the sync script**
1. Go to **script.google.com**, click **New project**, and name it `Shift Sync`.
2. Click the **gear (Project Settings)** and check ✅ **Show "appsscript.json" manifest file**.
3. Back in **Editor**, open `appsscript.json`, replace everything with the file `apps-script/appsscript.json`, and save.
   (This limits the script to **read-only** calendar access.)
4. Open `Code.gs`, replace everything with `apps-script/CalendarSync.gs`, then fill in the 3 things at the top:
   - `CALENDAR_ID`: from A3
   - `TEAM`: each person's name (spelled like the event titles) and Slack member ID
   - `WATCH`: people whose messages start the stopwatch
   - Slack member ID: click their name in Slack, then **⋮**, then **Copy member ID**
5. **Gear**, then **Script Properties**. Add:
   - `GRADER_URL` = `https://YOUR-APP.vercel.app/api/shifts`
   - `GRADER_SECRET` = same value as `SHEET_SYNC_SECRET` in Vercel
6. Pick **setupSync** in the dropdown, click **Run**, then click **Allow**.
7. Open **Execution log**. You should see `Sent X shifts for Y team members.` If it lists titles that "did not match," fix the spelling on the calendar.

After that, it re-checks the calendar **every 15 minutes**. Just edit the calendar, and the grader catches up. (It looks 14 days back and 14 days ahead. If you fix a shift from last week, the grade for that day updates next time it's reported.)

**Adding or removing a team member:** edit the `TEAM` list in the script and save. That's it.

## Step 8 — Test it · 3 min

1. Put a test shift on the calendar for a team member for right now. Wait 15 minutes, or run `syncShifts` in the script.
2. From that team member's account, post "signing on" in the sign-in channel.
3. From a Watch List account, post a test message in a tracked channel.
4. From the team member's account, react with any emoji.
5. In Vercel, go to **Settings**, then **Cron Jobs**, and click **Run** next to `/api/daily-report`.
   - That grades **yesterday**. To see today's test right away, wait until tomorrow morning's report.
6. Check your Slack DMs for the report from **Response Timer**. ✅ Tomorrow's report will show today's test.

---

## How the grading works

The bot looks at **who was on the calendar at the minute the message was posted.**

| What happened | What the report shows | Who gets dinged |
|---|---|---|
| Someone on shift picks it up | Normal: their time counts | Nobody |
| Someone on shift, **nobody** picks it up | ❌ *Missed — Dani was on shift* | The person(s) on shift |
| Someone on shift, but an **off-shift** person picks it up | 🔁 *Dani should have picked up, Sandra did (35 min later)* | Dani gets a miss. Sandra gets credit |
| **Nobody** on shift | 🌙 *Outside team working hours: Sandra picked up first (12.5 hr later)* | Nobody |

- "Picking up" = any emoji reaction or thread reply.
- Response time only counts minutes **while the responder was on shift**. If Sandra picks up 5 minutes after her shift starts, she gets 5 minutes, not 2 hours.
- Only people in the `TEAM` list are graded.

**Sign in / sign off** (its own section of the report, doesn't change grades):
- 🕘 *Dani (shift 9:00 AM–1:00 PM): signed in 12 min late (9:12 AM) · signed off 20 min early (12:40 PM)*
- 🕘 *Azita (shift 9:00 AM–5:00 PM): ❗ never signed in*
- Sign-ins up to 2 hours before a shift count. Back-to-back calendar blocks (9–12, then 12–5) count as one shift.

**Grades** (average on-shift minutes): **A** 5 min or less · **B** 15 or less · **C** 30 or less · **D** 60 or less · **F** over 60.
**Every 20% of tasks missed drops one letter.** For example, someone who would get an A but missed 2 of 3 tasks (67%) ends up with a D.

To change the grade scale, add the Vercel env var `GRADE_MINUTES` = `3,10,20,45` (A, B, C, D limits), then redeploy.

**Report time:** about 8 AM Central every day (Vercel may run it a little later within that hour). It grades the day before.

---

## 🔒 Security checklist (what's protecting you)

- **No DM or private-channel permissions.** Slack won't even send those messages to the app.
- **Words are never saved.** `lib/events.js` keeps only who, which channel, and what time. In sign-in channels, it checks for sign-in/off words, keeps just "in" or "out," and throws the message away. The database has no column for text.
- **No message logging.** The code never prints Slack messages to Vercel logs.
- **Fake requests get blocked.** Every Slack request is checked with your Signing Secret. The calendar sync and the daily report each need their own secret password.
- **Database is private.** It has its own separate database with nothing else in it. Only your Vercel app has the key, and Vercel stores it for you, so it never gets copied or pasted anywhere.
- **Old data deletes itself.** Anything older than 90 days is removed each morning. Change this with the `KEEP_DAYS` env var.
- **Secrets live only in Vercel and Script Properties.** They're never in the code or the calendar.

- **Calendar access is read-only.** The script can't change or delete any event, and it only opens the one calendar ID you give it. Extra-safe option: run the script from a separate Google account that only has the shifts calendar shared with it.

**Want it to track a private channel later?** Add the `groups:history` scope and the `message.groups` event in the Slack app, reinstall, and invite it to that channel. It will still only hear channels it's invited to.

**Tip:** Tell the team the timer is on and how it's graded. People respond better to a scoreboard they know about, and the rules are fair: off-shift time never counts, and nobody is dinged for messages when no one is scheduled.
