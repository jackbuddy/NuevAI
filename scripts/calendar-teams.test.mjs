// Unit tests for the calendar's follow-team and time helpers (lib/calendar.ts, lib/ux-logic.ts). `node scripts/calendar-teams.test.mjs` (Node 22.6+).
// Pure functions only: no DOM, no storage, no network, so they are idempotent and run in milliseconds.
import assert from 'node:assert/strict';
import { teamCanon, timeLabel, fmtTime, onDay, iso, parseISO } from '../lib/calendar.ts';
import { parseTeam, topicOf } from '../lib/ux-logic.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; } };
const ev = (o) => ({ summary: 'X', event_date: '2026-12-01', end_date: '2026-12-01', when: '', time: '', all_day: false, start_time: '19:30', end_time: null,
  location: null, description: null, category: 'athletics', kind: 'game', home_away: null, ...o });

// ---- teamCanon: the same team worded two ways must compare equal; different teams must not
t('canon: word order does not matter', () => assert.equal(teamCanon('us boys basketball varsity'), teamCanon('us boys varsity basketball')));
t('canon: JV and varsity are different teams', () => assert.notEqual(teamCanon('us boys basketball jv'), teamCanon('us boys basketball varsity')));
t('canon: boys and girls are different teams', () => assert.notEqual(teamCanon('us boys soccer'), teamCanon('us girls soccer')));
t('canon: repeated and surrounding spaces are ignored', () => assert.equal(teamCanon('  us  boys   soccer '), 'boys soccer us'));
t('canon: empty and spaces-only keys give an empty string', () => { assert.equal(teamCanon(''), ''); assert.equal(teamCanon('   '), ''); });
t('canon: idempotent', () => { const k = teamCanon('us girls basketball'); assert.equal(teamCanon(k), k); });
t('canon: parseTeam keys of the two wordings match', () => {
  const a = parseTeam('US Boys JV Basketball - Game San Mateo High School - Away'), b = parseTeam('US Boys Basketball JV - Game San Mateo - Away');
  assert.ok(a && b); assert.equal(teamCanon(a.key), teamCanon(b.key));
});
t('canon: MS teams with different squads stay different', () => {
  const a = parseTeam("MS (5th/6th - JVA) Boys' Basketball  - Game - Away"), b = parseTeam("MS (5th/6th - JVB2) Boys' Basketball  - Game - Away");
  assert.ok(a && b); assert.notEqual(teamCanon(a.key), teamCanon(b.key));
});

// ---- timeLabel: start == end shows once; boundaries
t('time: a single time when end equals start (the feed sometimes repeats it)', () => assert.equal(timeLabel(ev({ start_time: '19:30', end_time: '19:30' })), '7:30 PM'));
t('time: a range', () => assert.equal(timeLabel(ev({ start_time: '16:30', end_time: '17:00' })), '4:30 PM – 5 PM'));
t('time: start only', () => assert.equal(timeLabel(ev({ start_time: '17:30', end_time: null })), '5:30 PM'));
t('time: all-day wins over any times', () => assert.equal(timeLabel(ev({ all_day: true, start_time: '09:00', end_time: '10:00' })), 'All day'));
t('time: no start time gives an empty label, not "undefined"', () => assert.equal(timeLabel(ev({ start_time: null, end_time: null })), ''));
t('fmtTime: midnight, noon, minutes', () => { assert.equal(fmtTime('00:00'), '12 AM'); assert.equal(fmtTime('12:00'), '12 PM'); assert.equal(fmtTime('00:05'), '12:05 AM'); assert.equal(fmtTime('23:59'), '11:59 PM'); assert.equal(fmtTime(null), ''); });

// ---- multi-day events and date helpers (off-by-one boundaries)
t('onDay: inclusive at both ends, false just outside', () => {
  const e = ev({ event_date: '2026-11-23', end_date: '2026-11-27' });
  assert.ok(onDay(e, '2026-11-23')); assert.ok(onDay(e, '2026-11-27')); assert.ok(onDay(e, '2026-11-25'));
  assert.ok(!onDay(e, '2026-11-22')); assert.ok(!onDay(e, '2026-11-28'));
});
t('iso/parseISO: round trip, month and year boundaries, leap day', () => {
  for (const d of ['2026-12-31', '2027-01-01', '2028-02-29', '2026-03-08', '2026-11-01']) assert.equal(iso(parseISO(d)), d);
});

// ---- the lunch line question is not a menu question (no menu loading text, no campus nudge)
t('topic: lunch line is not the lunch menu', () => {
  assert.equal(topicOf('How many people are in the lunch line?'), 'other');
  assert.equal(topicOf('is the cafeteria line long'), 'other');
  assert.equal(topicOf('lunch queue?'), 'other');
});
t('topic: real menu questions still are', () => { assert.equal(topicOf("What's for lunch today?"), 'lunch'); assert.equal(topicOf('cafeteria menu'), 'lunch'); });


// ---- the Home "Your teams" card matches events to followed teams the same way (regression: a follow stored under one spelling found no games under the other)
const mineOf = (follow, events) => events.filter((e) => teamCanon(parseTeam(e.summary)?.key ?? '') === teamCanon(follow.key));
t('home strip: a team followed as "Varsity Basketball" finds games titled "Basketball Varsity"', () => {
  const follow = parseTeam('US Boys Varsity Basketball - Game - Away');
  const games = [ev({ summary: 'US Boys Basketball Varsity - Game San Mateo - Away' }), ev({ summary: 'US Boys Basketball JV - Game San Mateo - Away' }), ev({ summary: 'US Girls Basketball - Game X - Home' })];
  assert.deepEqual(mineOf(follow, games).map((e) => e.summary), ['US Boys Basketball Varsity - Game San Mateo - Away']);
});
t('home strip: followed teams stored under two spellings collapse to one', () => {
  const f = [parseTeam('US Boys Varsity Basketball - Game - Away'), parseTeam('US Boys Basketball Varsity - Game X - Away')];
  assert.equal(f.filter((x, i) => f.findIndex((g) => teamCanon(g.key) === teamCanon(x.key)) === i).length, 1);
});

console.log(`${passed} calendar-teams tests passed`);
