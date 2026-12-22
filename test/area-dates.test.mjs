import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaFor } from '../site/app/area.js';
import * as d from '../site/app/dates.js';

test('areas from sois, named places and khet', () => {
  const cases = {
    '1 Sukhumvit 11, Bangkok': 'Nana', '2 Sukhumvit 19': 'Asok', 'Sukhumvit Soi 39': 'Phrom Phong',
    '7 Soi Sukhumvit 34, Khlong Tan, Khlong Toei, Bangkok 10110': 'Phrom Phong',
    '124 Sukhumvit 53 Alley, Watthana': 'Thong Lo', '28/12 Sukhumvit 61, Watthana': 'Ekkamai',
    'ซอยสุขุมวิท 71': 'Phra Khanong', '5 Sukhumvit 77/1': 'On Nut', 'Sukhumvit 50': 'On Nut',
    '1319 Sukhumvit Rd, Phra Khanong Nuea, Watthana, Bangkok 10110': 'Watthana',
    '12 Thonglor 10': 'Thong Lo', 'Ekamai 12': 'Ekkamai', '9 Sathorn Road': 'Sathon', 'Silom Rd': 'Silom',
    'Soi Ari 1, Phaya Thai': 'Ari', '30 Charoen Krung Rd, Bang Rak': 'Charoen Krung',
    'Phra Sumen, Phra Nakhon, Bangkok 10200': 'Old Town',
    '6 Soi Sangchai, Phra Khanong, Khlong Toei, Bangkok 10110': 'Khlong Toei',
    '1 Some Rd, Khet Chatuchak, Bangkok': 'Chatuchak', 'Somewhere, Chiang Mai 50200': null, 'Mario Rd': null,
  };
  for (const [address, area] of Object.entries(cases)) assert.equal(areaFor(address), area, address);
  assert.equal(areaFor(null), null);
});

test('Bangkok today and tonight, in any zone', () => {
  assert.equal(d.today('2026-12-24T16:59:00Z'), '2026-12-24');
  assert.equal(d.today('2026-12-24T17:00:00Z'), '2026-12-25');
  assert.equal(d.tonight('2026-12-24T20:59:00Z'), '2026-12-24'); // 03:59
  assert.equal(d.tonight('2026-12-24T21:00:00Z'), '2026-12-25'); // 04:00
  assert.equal(d.clockTime('2026-12-24T11:40:00Z'), '18:40');
  assert.equal(d.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(d.msUntilNextDay('2026-12-24T16:00:00Z'), 3600_000);
  assert.equal(d.msUntilNextDay('2026-12-24T17:00:00Z'), 4 * 3600_000);
  assert.ok(d.isDate('2028-02-29') && !d.isDate('2026-02-29') && !d.isDate('26-1-1') && d.isTime('00:00') && !d.isTime('24:00'));
});

const plan = (date, time = null, extra = {}) => ({ id: 'p1', date, time, status: 'planned', note: null, booked: false, ...extra });

test('tonight’s plan, upcoming order and did-you-go', () => {
  const plans = [plan('2026-12-26'), plan('2026-12-24'), plan('2026-12-24', '19:30'), plan('2026-12-23'), plan('2026-12-25', '12:00', { status: 'cancelled' })];
  const now = '2026-12-24T19:00:00Z'; // 02:00 on the 25th
  assert.equal(d.tonightPlan(plans, now), plans[2]);
  assert.deepEqual(d.upcomingPlans(plans, now), [plans[2], plans[1], plans[0]]);
  assert.equal(d.tonightPlan(plans, '2026-12-25T10:00:00Z'), null);
  assert.equal(d.didYouGo(plans[2], '2026-12-24T14:29:00Z'), false);
  assert.equal(d.didYouGo(plans[2], '2026-12-24T14:30:00Z'), true); // 21:30
  assert.equal(d.didYouGo(plans[1], '2026-12-24T20:59:00Z'), false);
  assert.equal(d.didYouGo(plans[1], '2026-12-24T21:00:00Z'), true); // 04:00 next day
  assert.equal(d.didYouGo(plans[4], '2027-01-01T00:00:00Z'), false);
});

test('date formatting', () => {
  const now = '2026-12-24T05:00:00Z';
  const said = ['2026-12-24', '2026-12-25', '2026-12-23', '2026-12-31', '2027-01-01'].map((x) => d.formatDate(x, now));
  assert.deepEqual(said, ['Today', 'Tomorrow', 'Yesterday', 'Thu 31 Dec', 'Fri 1 Jan 2027']);
  assert.equal(d.formatMonth('2027-01-05'), 'January 2027');
});

const place = { name: 'Chez, Papa; ร้านอาหาร'.repeat(4), address: '1 Sukhumvit 11', url: 'https://maps.app.goo.gl/a' };

test('ics: two hours in Bangkok time, all day when untimed, escaped and folded', () => {
  const now = '2026-12-20T00:00:00Z';
  const timed = d.icsFor({ plan: plan('2026-12-31', '23:00', { note: 'a\nb', booked: true }), place, now });
  assert.match(timed, /DTSTART;TZID=Asia\/Bangkok:20261231T230000\r\n/);
  assert.match(timed, /DTEND;TZID=Asia\/Bangkok:20270101T010000\r\n/);
  assert.match(timed, /DTSTAMP:20261220T000000Z/);
  assert.ok(timed.replace(/\r\n /g, '').includes('SUMMARY:Chez\\, Papa\\; ร้านอาหาร'));
  assert.ok(timed.replace(/\r\n /g, '').includes('DESCRIPTION:a\\nb\\nBooked\\nhttps://maps.app.goo.gl/a'));
  for (const line of timed.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
  const allDay = d.icsFor({ plan: plan('2026-12-31'), place, now });
  assert.match(allDay, /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101/);
  assert.ok(!allDay.includes('VTIMEZONE'));
});

test('Google Calendar link and share text', () => {
  const url = new URL(d.googleCalendarUrl({ plan: plan('2026-12-24', '19:30'), place }));
  assert.equal(url.searchParams.get('dates'), '20261224T193000/20261224T213000');
  assert.equal(url.searchParams.get('ctz'), 'Asia/Bangkok');
  assert.equal(url.searchParams.get('text'), place.name);
  assert.equal(new URL(d.googleCalendarUrl({ plan: plan('2026-12-24'), place })).searchParams.get('dates'), '20261224/20261225');
  const text = d.planText({ plan: plan('2026-12-24', '19:30'), place: { name: 'Kaiju', address: null, url: 'u' }, now: '2026-12-24T00:00:00Z' });
  assert.equal(text, 'Kaiju, Today, 19:30\nu');
});
