import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayInSentence } from '../site/app/dates.js';
import { connectProblem, TOKEN_URL } from '../site/app/screens/connect.js';
import {
  bookingLine, currentPlan, dayChoices, dayHeading, longDate, mergeEdit, parseSpend, planDue, shareText, shortDate,
} from '../site/app/screens/wording.js';
import { history, needsAnswer, ordinal, score, stats, upcomingByDay, verdict, visitNumber, waitingForReview } from '../site/app/stats.js';
import { book, NOW } from './helpers.mjs';

// Thursday 24 December 2026, 19:00 in Bangkok.
const name = (p) => (p === 'a' ? 'Sam' : 'Alex');

test('dates read as in the design, with a year only when it is another one', () => {
  assert.equal(longDate('2026-12-25', NOW), 'Friday 25 December');
  assert.equal(longDate('2027-01-01', NOW), 'Friday 1 January 2027');
  assert.equal(dayHeading('2026-12-24', NOW), 'Tonight');
  assert.equal(dayHeading('2026-12-25', NOW), 'Tomorrow');
  assert.equal(dayHeading('2026-12-27', NOW), 'Sunday 27 December');
  assert.equal(shortDate('2026-12-24', NOW), 'Tonight');
  assert.equal(shortDate('2026-12-27', NOW), 'Sun 27 Dec');
});

test('the day buttons: tonight, tomorrow and the weekend nights after them', () => {
  const offered = (date) => dayChoices(`${date}T12:00:00+07:00`).map((c) => `${c.label} ${c.value}`);
  // A Tuesday has both nights.
  assert.deepEqual(offered('2026-12-22'), ['Tonight 2026-12-22', 'Tomorrow 2026-12-23', 'Friday 2026-12-25', 'Saturday 2026-12-26']);
  assert.deepEqual(offered('2026-12-24').slice(2), ['Saturday 2026-12-26']);
  assert.deepEqual(offered('2026-12-25').slice(2), ['Sunday 2026-12-27']);
  assert.deepEqual(offered('2026-12-26').slice(2), ['Friday 2027-01-01']);
  assert.deepEqual(offered('2026-12-27').slice(2), ['Friday 2027-01-01', 'Saturday 2027-01-02']);
  // Before 04:00 "tonight" is still yesterday evening.
  assert.equal(dayChoices('2026-12-25T01:00:00+07:00')[0].value, '2026-12-24');
});

test('a day inside a sentence has no capital for the relative words', () => {
  assert.deepEqual(
    ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-27'].map((date) => dayInSentence(date, NOW)),
    ['yesterday', 'tonight', 'tomorrow', 'Sun 27 Dec'],
  );
});

test('cost typed by hand', () => {
  assert.equal(parseSpend(''), null);
  assert.equal(parseSpend('฿ 2,400'), 2400);
  assert.equal(parseSpend('0'), 0);
  for (const wrong of ['12.5', 'lots', '-3', '2000000']) assert.equal(parseSpend(wrong), undefined, wrong);
});

test('a plan is due 30 minutes after its time, or from 20:30 without one', () => {
  const due = (time, now) => planDue({ date: '2026-12-24', time }, `${now}+07:00`);
  assert.equal(due('19:30', '2026-12-24T19:59:00'), false);
  assert.equal(due('19:30', '2026-12-24T20:00:00'), true);
  assert.equal(due(null, '2026-12-24T20:29:00'), false);
  assert.equal(due(null, '2026-12-24T20:30:00'), true);
  assert.equal(due(null, '2026-12-23T23:00:00'), false);
  assert.equal(due('12:00', '2026-12-25T09:00:00'), true);
});

test('the sheet is about an unanswered old plan first, else the next one', () => {
  const plan = (id, date, status = 'planned', time = null) => ({ id, placeId: 'x', date, time, status });
  const next = [plan('later', '2026-12-30'), plan('soon', '2026-12-25'), plan('gone', '2026-12-20', 'cancelled')];
  assert.equal(currentPlan(next, 'x', NOW).id, 'soon');
  assert.equal(currentPlan([...next, plan('old', '2026-12-18')], 'x', NOW).id, 'old');
  assert.equal(currentPlan(next, 'other', NOW), null);
});

test('booking and shared text', () => {
  assert.equal(bookingLine({ booked: true, booker: 'b' }, name), 'Booked by Alex');
  assert.equal(bookingLine({ booked: true, booker: null }, name), 'Booked');
  assert.equal(bookingLine({ booked: false, booker: 'b' }, name), 'Alex is booking');
  assert.equal(bookingLine({ booked: false, booker: null }, name), 'Not booked');
  const place = { name: 'Sorellina', url: 'https://maps.app.goo.gl/x' };
  assert.equal(
    shareText({ plan: { date: '2026-12-25', time: '19:30', booked: true, booker: 'b' }, place, name, now: NOW }),
    'Sorellina, Friday 25 December, 19:30. Booked by Alex. https://maps.app.goo.gl/x',
  );
  assert.equal(
    shareText({ plan: { date: '2026-12-25', time: null, booked: false, booker: null }, place, name, now: NOW }),
    'Sorellina, Friday 25 December. https://maps.app.goo.gl/x',
  );
});

test('an edit keeps what only the other person changed and asks only about real clashes', () => {
  const base = { name: 'Kaiju', note: null, cuisines: [] };
  assert.deepEqual(mergeEdit(base, { ...base, note: 'mine' }, { ...base, name: 'Kaiju 2' }), { changes: { note: 'mine' }, clashes: [] });
  assert.deepEqual(mergeEdit(base, { ...base, note: 'mine' }, { ...base, note: 'theirs' }), { changes: { note: 'mine' }, clashes: ['note'] });
  assert.deepEqual(mergeEdit(base, { ...base, note: 'same' }, { ...base, note: 'same' }), { changes: {}, clashes: [] });
});

function been() {
  const b = book();
  const [kaiju, sorellina, somsak] = b.add('Kaiju\nSorellina\nSomsak').added;
  b.run({ type: 'editPlace', id: kaiju.id, rev: 1, changes: { area: 'Watthana' } });
  b.run({ type: 'editPlace', id: sorellina.id, rev: 1, changes: { area: 'Khlong Tan' } });
  const visit = (place, date, spend, a, bScore) => {
    const v = b.run({ type: 'saveVisit', placeId: place.id, date, spend });
    if (a) b.run({ type: 'saveReview', visitId: v.id, rating: a }, 'a');
    if (bScore) b.run({ type: 'saveReview', visitId: v.id, rating: bScore }, 'b');
    return v;
  };
  return { b, kaiju, sorellina, somsak, visit };
}

test('numbers are left out until there is something to say', () => {
  assert.deepEqual(stats(been().b.db, NOW), { tried: null, thisYear: null, spend: null, top: null, area: null, apart: null });
});

test('places tried, spend, top rated, most visited area and the widest disagreement', () => {
  const { b, kaiju, sorellina, somsak, visit } = been();
  visit(kaiju, '2025-11-01', 1000, 5, 2);
  visit(kaiju, '2026-12-01', null, 4, 4);
  visit(sorellina, '2026-12-10', 2000, 5, 4);
  visit(somsak, '2026-12-20', 301, 5, null); // one score only: not ranked
  const s = stats(b.db, NOW);
  assert.equal(s.tried, 3);
  assert.equal(s.thisYear, 3);
  assert.equal(s.spend, 1100);
  assert.deepEqual([s.top.name, s.top.average], ['Sorellina', 4.5]);
  assert.deepEqual(s.area, { area: 'Watthana', count: 2 });
  assert.deepEqual([s.apart.name, s.apart.a, s.apart.b], ['Kaiju', 5, 2]);
  assert.equal(score(4.5), '4.5');
  assert.equal(score(5), '5');
});

test('a tie for top rated goes to the most recent', () => {
  const { b, kaiju, sorellina, visit } = been();
  visit(kaiju, '2026-12-01', null, 4, 4);
  visit(sorellina, '2026-12-10', null, 4, 4);
  assert.equal(stats(b.db, NOW).top.name, 'Sorellina');
});

test('history by month, visit numbers, waiting reviews and verdicts', () => {
  const { b, kaiju, sorellina, visit } = been();
  visit(kaiju, '2026-11-30', null, 5, 5);
  visit(kaiju, '2026-12-01', null, 5, 2);
  visit(sorellina, '2026-12-10', null, null, 3);
  const months = history(b.db);
  assert.deepEqual(months.map((m) => [m.month, m.visits.length]), [['2026-12', 2], ['2026-11', 1]]);
  assert.equal(visitNumber(b.db, months[0].visits[1]), 2);
  assert.deepEqual(waitingForReview(b.db, 'a').map((v) => v.placeId), [sorellina.id]);
  assert.equal(waitingForReview(b.db, 'b').length, 0);
  assert.deepEqual(months.flatMap((m) => m.visits.map(verdict)), [null, 'disagree', 'loved']);
  assert.deepEqual([1, 2, 3, 4, 11, 22].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '22nd']);
});

test('plans that need an answer are not also upcoming', () => {
  const plan = (id, date, time = null) => ({ id, date, time, status: 'planned' });
  const plans = [plan('old', '2026-12-18'), plan('tonight', '2026-12-24', '12:00'), plan('b', '2026-12-26'), plan('a', '2026-12-25')];
  assert.deepEqual(needsAnswer(plans, NOW).map((p) => p.id), ['old', 'tonight']);
  assert.deepEqual(upcomingByDay(plans, NOW).map((d) => d.date), ['2026-12-25', '2026-12-26']);
});

test('the token page is prefilled and a refused token is explained under its field', () => {
  const url = new URL(TOKEN_URL);
  assert.equal(url.host, 'github.com');
  assert.equal(url.searchParams.get('contents'), 'write');
  assert.equal(url.searchParams.get('name'), 'Restaurants');
  assert.equal(connectProblem({ code: 'bad_input', message: 'The repo looks like owner/name.' }).field, 'repo');
  assert.match(connectProblem({ code: 'denied', message: 'This link can read but not save.' }).message, /Read and write/);
  assert.equal(connectProblem({ code: 'denied', message: 'This link no longer works.' }).field, 'token');
  assert.equal(connectProblem({ code: 'offline', message: '' }), null);
});
