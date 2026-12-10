/**
 * Calendar Sync — reads the shifts calendar and sends shift times to the grader.
 * It only READS one calendar (read-only permission). It never changes your calendar.
 *
 * HOW TO NAME SHIFTS ON THE CALENDAR:
 *   Make an event with the person's name as the title, at their shift time.
 *   "Dani"            -> Dani is on shift
 *   "Dani + Sandra"   -> both are on shift
 *   Repeating events work too.
 *
 * ✏️ EDIT THE 3 THINGS BELOW, then run setupSync once.
 */

// 1) Calendar ID: Google Calendar > ⋮ next to the shifts calendar > Settings and sharing > "Calendar ID"
var CALENDAR_ID = 'i5lb59n850ckfn1p6ta6mbrtj8@group.calendar.google.com';

// 2) Team (only these people get graded). Name must match the event titles.
//    Slack ID: click their name in Slack > ⋮ > Copy member ID
var TEAM = [
  ['Dani', 'U00000000'],
  ['Sandra', 'U00000000'],
];

// 3) Watch List: messages from these people start the stopwatch.
var WATCH = [
  ['Kim', 'U00000000'],
];

// How many days back/forward to send each sync.
var DAYS_BACK = 14;
var DAYS_AHEAD = 14;

function escapeRe_(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function syncShifts() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('GRADER_URL');
  var secret = props.getProperty('GRADER_SECRET');
  if (!url || !secret) throw new Error('Add GRADER_URL and GRADER_SECRET in Script Properties first.');

  var cal = CalendarApp.getCalendarById(CALENDAR_ID);
  if (!cal) throw new Error('Calendar not found. Check CALENDAR_ID.');

  var now = new Date();
  var from = new Date(now.getTime() - DAYS_BACK * 864e5);
  var to = new Date(now.getTime() + DAYS_AHEAD * 864e5);

  var matchers = TEAM.map(function (t) {
    return { id: t[1], re: new RegExp('(^|[^a-z])' + escapeRe_(t[0].toLowerCase()) + '([^a-z]|$)') };
  });

  var shifts = [];
  var unmatched = {};
  cal.getEvents(from, to).forEach(function (ev) {
    if (ev.isAllDayEvent()) return;
    var title = String(ev.getTitle() || '').toLowerCase();
    var hits = matchers.filter(function (m) { return m.re.test(title); });
    if (!hits.length) { unmatched[ev.getTitle()] = true; return; }
    hits.forEach(function (m) {
      shifts.push({ slackUserId: m.id, start: ev.getStartTime().toISOString(), end: ev.getEndTime().toISOString() });
    });
  });

  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + secret },
    payload: JSON.stringify({
      windowStart: from.toISOString(),
      windowEnd: to.toISOString(),
      team: TEAM.map(function (t) { return { name: t[0], slackUserId: t[1] }; }),
      watch: WATCH.map(function (w) { return { label: w[0], slackId: w[1] }; }),
      shifts: shifts,
    }),
    muteHttpExceptions: true,
  });

  var out = {};
  try { out = JSON.parse(res.getContentText()); } catch (e) {}
  Logger.log(out.ok
    ? 'Sent ' + out.shifts + ' shifts for ' + out.team + ' team members.'
    : 'Sync failed (' + res.getResponseCode() + ')');
  if (out.errors && out.errors.length) Logger.log(out.errors.join('\n'));
  var u = Object.keys(unmatched);
  if (u.length) Logger.log('These event titles did not match a TEAM name: ' + u.join(', '));
}

// Run this ONCE. It syncs now and then every 15 minutes.
function setupSync() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncShifts') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncShifts').timeBased().everyMinutes(15).create();
  syncShifts();
}
