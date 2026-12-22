import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAllowed, normaliseUrl, parseEntries, parseMapsUrl } from '../site/app/maps.js';
import { resolveLink } from '../tools/resolve.mjs';

const BASE = 'https://www.google.com/maps';
const name = (path) => parseMapsUrl(`${BASE}${path}`).name;
const joined = (first) => parseMapsUrl(`${BASE}/place/${first},+Phra+Khanong,+Bangkok+10110/data=!4m2`);

test('place link with coordinates keeps the whole name', () => {
  const r = parseMapsUrl(`${BASE}/place/Some,+Cafe,+Bar/@13.7,100.5,17z/data=!4m6!3m5!1s0xAAA:0xBBB!8m2!3d13.7!4d100.5`);
  assert.deepEqual(r, { kind: 'place', name: 'Some, Cafe, Bar', address: null, placeId: '0xaaa:0xbbb' });
});

test('joined name and address', () => {
  const r = parseMapsUrl(`${BASE}/place/Somsak,+1319+Sukhumvit+Rd,+Phra+Khanong+Nuea/data=!4m2!3m1!1s0x1a:0x2b!18m1!1e1?g_st=aw`);
  assert.equal(r.name, 'Somsak');
  assert.equal(r.address, '1319 Sukhumvit Rd, Phra Khanong Nuea');
  assert.equal(r.placeId, '0x1a:0x2b');
});

test('house numbers glued to the name are cut, other numbers stay', () => {
  const cases = {
    'the+sparrow+28%2F12+Sukhumvit+61': 'the sparrow',
    'Kaiju+135+Sukhumvit+Rd': 'Kaiju',
    'Rangoon+Tea+House+Bangkok+6+Soi+Sangchai': 'Rangoon Tea House Bangkok',
    'Toritaro+bangkok+124+Sukhumvit+53+Alley': 'Toritaro bangkok',
    'Saphan+55': 'Saphan 55',
    'Bar+335+Bangkok': 'Bar 335 Bangkok',
    'Soi+38+Noodles': 'Soi 38 Noodles',
    'Soi+38+Street+Food': 'Soi 38 Street Food',
    'Saphan+55+135+Sukhumvit+Rd': 'Saphan 55',
    // Known ambiguity: fix such a name in the JSON.
    'Studio+54+Soi+11': 'Studio',
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(joined(input).name, expected, input);
  assert.equal(joined('the+sparrow+28%2F12+Sukhumvit+61').address, '28/12 Sukhumvit 61, Phra Khanong, Bangkok 10110');
});

test('unit numbers before the name are skipped, but a numeric name is not', () => {
  assert.equal(name('/place/2,+Sorellina,+7+Soi+Sukhumvit+34,+Bangkok/data=!4m2'), 'Sorellina');
  assert.equal(name('/place/100,+55+Sukhumvit+Rd,+Bangkok/data=!4m2'), '100');
  assert.equal(name('/place/100,+Soi+Ari,+Bangkok/data=!4m2'), '100');
});

test('decoding: Thai, encoded plus, malformed escapes', () => {
  assert.equal(name(`/place/${encodeURIComponent('ร้านอาหาร')}/@1,2`), 'ร้านอาหาร');
  assert.equal(name('/place/A%2BB+Cafe/@1,2'), 'A+B Cafe');
  assert.equal(name('/place/100%+Good/@1,2'), '100% Good');
});

test('q and query forms, ftid, pins and lists', () => {
  assert.equal(name('?q=Kaiju,+135+Sukhumvit+Rd,+Bangkok'), 'Kaiju');
  assert.equal(name('/search/?api=1&query=Chez%20Papa'), 'Chez Papa');
  assert.equal(parseMapsUrl('https://maps.google.com/?q=Cafe&ftid=0xA:0xB').placeId, '0xa:0xb');
  assert.equal(parseMapsUrl(`${BASE}/search/13.735009,+100.579001?entry=tts`).kind, 'pin');
  assert.equal(parseMapsUrl(`${BASE}?q=13.7,+100.5`).kind, 'pin');
  assert.equal(parseMapsUrl(`${BASE}/@13.7,100.5,15z/data=!4m3!11m2!2sabc!3e3`).kind, 'list');
  assert.equal(parseMapsUrl(`${BASE}/placelists/list/abc`).kind, 'list');
});

test('a pin written in degrees, minutes and seconds is not a name', () => {
  const dms = '13%C2%B044\'06.0%22N+100%C2%B034\'44.4%22E';
  for (const path of [`/place/${dms}/@13.735,100.579,17z`, `/search/${dms}`, `?q=${dms}`]) {
    assert.equal(parseMapsUrl(`${BASE}${path}`).kind, 'pin', path);
  }
});

test('parseEntries reads links, names and blanks', () => {
  const entries = parseEntries('  chez   Papa \r\n\r\nlook at this https://maps.app.goo.gl/abc?g_st=aw yum\n' + 'x'.repeat(200));
  assert.deepEqual(entries.slice(0, 2), [
    { type: 'name', name: 'chez Papa' },
    { type: 'link', url: 'https://maps.app.goo.gl/abc?g_st=aw' },
  ]);
  assert.equal(entries[2].name.length, 120);
});

test('normaliseUrl drops only tracking and the hash', () => {
  assert.equal(normaliseUrl('https://maps.app.goo.gl/abc?g_st=aw#x'), 'https://maps.app.goo.gl/abc');
});

test('allowed hosts', () => {
  const ok = [
    'https://maps.app.goo.gl/abc', 'https://goo.gl/maps/abc', 'https://www.google.co.th/maps/place/x',
    'https://google.com/maps', 'https://maps.google.com/?q=x',
  ];
  const bad = [
    'http://maps.app.goo.gl/abc', 'https://google.com.evil.tld/maps', 'https://evilgoogle.com/maps',
    'https://user@www.google.com/maps', 'https://www.google.com:8443/maps', 'https://goo.gl/abc',
    'https://www.google.com/url?q=x', 'https://www.google.com/mapsx', 'https://consent.google.com/maps',
  ];
  for (const url of ok) assert.ok(isAllowed(new URL(url)), url);
  for (const url of bad) assert.ok(!isAllowed(new URL(url)), url);
});

const redirect = (location, status = 302) => ({
  status,
  headers: new Headers(location ? { location } : {}),
});

function fakeFetch(...responses) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'manual');
    const next = responses[Math.min(calls.length, responses.length) - 1];
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetch, calls };
}

const SHORT = 'https://maps.app.goo.gl/abc';

test('follows a redirect and stops at the first hop with a name', async () => {
  const { fetch, calls } = fakeFetch(redirect(`${BASE}/place/Cafe/@1,2`));
  assert.equal((await resolveLink(SHORT, { fetch })).name, 'Cafe');
  assert.equal(calls.length, 1);
});

test('relative Location is resolved against the current hop', async () => {
  const { fetch } = fakeFetch(redirect('https://www.google.com/maps?cid=1'), redirect('/maps/place/Cafe/@1,2'));
  assert.equal((await resolveLink(SHORT, { fetch })).name, 'Cafe');
});

test('a disallowed hop is never fetched', async () => {
  for (const target of ['https://evil.tld/maps/place/x', 'http://www.google.com/maps/place/x']) {
    const { fetch, calls } = fakeFetch(redirect(target));
    await assert.rejects(resolveLink(SHORT, { fetch }), /not an allowed/);
    assert.deepEqual(calls, [SHORT]);
  }
  const { fetch, calls } = fakeFetch(redirect());
  await assert.rejects(resolveLink('https://example.com/x', { fetch }), /not an allowed/);
  assert.equal(calls.length, 0);
});

test('loop, missing Location, no name, client error', async () => {
  const loop = fakeFetch(redirect(SHORT));
  await assert.rejects(resolveLink(SHORT, { fetch: loop.fetch }), /too many redirects/);
  assert.equal(loop.calls.length, 6);
  await assert.rejects(resolveLink(SHORT, fakeFetch(redirect())), /no destination/);
  await assert.rejects(resolveLink(SHORT, fakeFetch({ status: 200 })), /type the restaurant name/);
  await assert.rejects(resolveLink(SHORT, fakeFetch(redirect(`${BASE}/search/1.5,+2.5`))), /type the restaurant name/);
  const gone = fakeFetch({ status: 404 });
  await assert.rejects(resolveLink(SHORT, { fetch: gone.fetch }), /404/);
  assert.equal(gone.calls.length, 1);
});

test('retries once on network errors and 5xx', async () => {
  const good = redirect(`${BASE}/place/Cafe/@1,2`);
  for (const first of [new Error('reset'), { status: 503 }]) {
    const { fetch, calls } = fakeFetch(first, good);
    assert.equal((await resolveLink(SHORT, { fetch })).name, 'Cafe');
    assert.equal(calls.length, 2);
  }
  const down = fakeFetch(new Error('offline'));
  await assert.rejects(resolveLink(SHORT, { fetch: down.fetch }), /network failure/);
  assert.equal(down.calls.length, 2);
});
