// node test/e2e.mjs. Two phones against a fake GitHub in a real browser, then every screen at three
// widths in light and dark. E2E_SHOTS=<folder> also saves a picture of each state.
import assert from 'node:assert/strict';
import { apply, seedDb, serialize } from '../site/app/core.js';
import { addDays, tonight } from '../site/app/dates.js';
import { resolveDb } from '../tools/resolve.mjs';
import { createFakeGitHub } from './fake-github.mjs';
import { audit, launchChromium, phone, serve, shooting, shot } from './e2e-kit.mjs';
import { LIST, seeded } from './helpers.mjs';

const browser = await launchChromium();
if (!browser) {
  console.log('e2e: skipped. No Playwright with a downloaded Chromium was found on this machine.');
  console.log('     Set PLAYWRIGHT_CORE to a playwright-core folder whose browser is installed.');
  process.exit(0);
}
const site = await serve();
const fakeHub = (content = seeded()) => createFakeGitHub({ repo: 'owner/data', token: 'github_pat_test', content });
const linkTo = (hub, me) => `${site.url}#repo=${hub.repo}&token=${hub.token}&me=${me}`;

// ---- driving ----

const top = (page) => page.locator('dialog.sheet[open]:not(.closing)').last();
const button = (scope, name, exact = true) => scope.getByRole('button', { name, exact }).first();
const click = (scope, name, exact) => button(scope, name, exact).click();
/** Look at the shared list now, as coming back to the page would. */
const catchUp = (page) => page.evaluate(() => dispatchEvent(new Event('online')));
const tab = (page, name) => page.locator('.tabs button', { hasText: name }).click();
const row = (page, name) => page.locator('.view-places .row', { has: page.locator('.row-name', { hasText: name }) });
const sheetNamed = (page, title) => page.locator('dialog.sheet[open]:not(.closing)', { has: page.getByRole('heading', { name: title, exact: true }) });
const sees = (locator) => locator.first().waitFor({ state: 'visible' });
const gone = (locator) => locator.first().waitFor({ state: 'hidden' });
const text = (page, words) => page.getByText(words).filter({ visible: true });
const noSheets = (page) => page.waitForFunction(() => !document.querySelector('dialog.sheet'));
async function closeSheets(page) {
  while (await page.locator('dialog.sheet[open]:not(.closing)').count()) {
    const before = await page.locator('dialog.sheet').count();
    await top(page).locator('.sheet-close').first().click();
    await page.waitForFunction((n) => document.querySelectorAll('dialog.sheet').length < n, before);
  }
}
/** The sheets take one history entry; wait until closing has given it back. */
const settledHistory = (page) => page.waitForFunction(() => !history.state?.sheet);
async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return;
    assert.ok(Date.now() < end, `timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 100));
  }
}

/** The label under the pointer, read from the drawing itself and not from the app's own sums. */
const underPointer = (page) =>
  page.evaluate(() => {
    const art = document.querySelector('.wheel-art');
    const turned = Number(/rotate\((-?[\d.]+)deg\)/.exec(art.style.transform)?.[1] ?? 0);
    const labels = [...art.querySelectorAll('.label')].map((node) => {
      const middle = Number(/rotate\((-?[\d.]+)\)/.exec(node.getAttribute('transform'))[1]) + 90;
      const off = (((middle + turned) % 360) + 360) % 360;
      return { text: node.textContent, off: Math.min(off, 360 - off) };
    });
    return { ...labels.sort((a, b) => a.off - b.off)[0], slices: labels.length };
  });

/** The score, by its number key. */
const score = (page, n) => top(page).getByRole('radiogroup', { name: 'Rating' }).locator('input[tabindex="0"]').press(String(n));

async function namesAsked(page, a = 'Sam', b = 'Alex', who = a) {
  await sees(sheetNamed(page, 'Who is at the table?'));
  await top(page).getByLabel('Fork').fill(a);
  await top(page).getByLabel('Spoon').fill(b);
  await click(top(page), 'Save names');
  await sees(sheetNamed(page, 'Whose phone is this?'));
  await top(page).locator('.person-tile', { hasText: who }).click();
}

async function add(page, lines) {
  await tab(page, 'Add');
  await sees(sheetNamed(page, 'Add places'));
  await top(page).getByLabel('Google Maps links or names, one per line').fill(lines);
  await click(top(page), 'Add');
}

// ---- scenarios ----

/** Phone-only first use, connect, the second phone, adding, choosing, going and remembering. */
async function story(problems) {
  const hub = fakeHub();
  const a = await phone(browser, site, { name: 'story A', hub, problems, motion: 'no-preference' });
  const A = a.page;
  await A.goto(site.url);
  await sees(text(A, 'Where tonight?').or(text(A, 'Where next?')));
  await sees(button(A, '9 places on the wheel'));
  assert.equal(hub.requests.length, 0, 'phone-only use asks GitHub nothing');

  // Phone-only: the first keen tap asks for names; Undo brings a removed place back.
  await tab(A, 'Places');
  await row(A, 'Kaiju').locator('.keen-button').click();
  await namesAsked(A);
  await until(async () => (await row(A, 'Kaiju').locator('.keen-button').getAttribute('aria-pressed')) === 'true', 'the keen mark');
  await noSheets(A);
  await add(A, 'Green Table');
  await sees(sheetNamed(A, 'Added Green Table'));
  await click(top(A), 'Done');
  await noSheets(A);
  await sees(text(A, 'This list is only on this phone.'));

  // Connect, bringing this phone's list in.
  await click(A, 'Share it with someone');
  await top(A).getByLabel('Data repo').fill(hub.repo);
  await top(A).getByLabel('Token').fill('github_pat_wrong');
  a.expected.push(/Failed to load resource/);
  await click(top(A), 'Connect');
  await sees(text(A, 'GitHub does not accept this token.'));
  await top(A).getByLabel('Token').fill(hub.token);
  await click(top(A), 'Connect');
  await sees(sheetNamed(A, 'Use the list on this phone?'));
  await shot(A, 'use-this-list');
  await click(top(A), 'Yes, use it');
  await sees(sheetNamed(A, 'Alex can join now'));
  await shot(A, 'can-join');
  await click(top(A), 'Send the link');
  await sees(text(A, 'Link copied'));
  const link = await A.evaluate(() => navigator.clipboard.readText());
  assert.ok(link.startsWith(site.url) && link.endsWith('&me=b'), 'the link sent is the other person’s');
  await click(top(A), 'Done');
  await noSheets(A);
  assert.equal(hub.db.places.length, 10, 'the phone’s list was brought in');
  assert.deepEqual(hub.db.people, { a: 'Sam', b: 'Alex' });

  // The second phone joins by the private link.
  const b = await phone(browser, site, { name: 'story B', hub, problems });
  const B = b.page;
  await B.goto(link);
  await sees(button(B, '10 places on the wheel'));
  await sees(button(B, 'Settings. This phone is Alex’s.'.replace('’', "'")));
  assert.ok(B.url().includes('#repo='), 'the link stays in the address');

  // Pasted links and names, one of them twice.
  await add(B, 'https://www.google.com/maps/place/Blue+Door,+5+Sukhumvit+Rd,+Khlong+Tan,+Khlong+Toei,+Bangkok+10110/data=!4m2!3m1!1s0x1:0x2\nhttps://maps.app.goo.gl/abcDEF123\nPaper Lantern\nKaiju');
  await sees(sheetNamed(B, 'Added 3 places'));
  await sees(top(B).getByText('Already on the list'));
  await sees(top(B).getByText('Looking up the name'));
  await click(top(B), 'Done');
  await noSheets(B);

  // The lookup Action finishes; the open phone follows by itself.
  await tab(B, 'Places');
  await sees(row(B, 'Looking up the name'));
  const found = 'https://www.google.com/maps/place/Red+Kettle,+9+Sukhumvit+Rd,+Khlong+Tan,+Khlong+Toei,+Bangkok+10110/data=!4m2!3m1!1s0x3:0x4';
  const looked = await resolveDb(hub.db, { fetch: async () => new Response(null, { status: 302, headers: { location: found } }) });
  hub.write(serialize(looked.db), 'Look up places');
  await sees(row(B, 'Red Kettle'));

  // Both keen on two places, then B filters to them.
  await tab(A, 'Places');
  await catchUp(A);
  await sees(row(A, 'Red Kettle'));
  await row(A, 'Somsak').locator('.keen-button').click();
  await until(() => hub.db.places.find((p) => p.name === 'Somsak').keen.length === 1, 'Sam keen on Somsak');
  await row(B, 'Kaiju').locator('.keen-button').click();
  await until(() => hub.db.places.find((p) => p.name === 'Kaiju').keen.length === 2, 'both keen on Kaiju');
  await row(B, 'Somsak').locator('.keen-button').click();
  await until(() => hub.db.places.find((p) => p.name === 'Somsak').keen.length === 2, 'both keen on Somsak');
  await tab(B, 'Tonight');
  await click(B, 'Both keen');
  await sees(button(B, '2 places on the wheel'));

  // Spin with motion off goes straight to the winner; with motion on, the name under the pointer wins.
  await B.emulateMedia({ reducedMotion: 'no-preference' });
  await B.locator('.hub').click();
  await until(async () => (await B.locator('.hub').textContent()) === 'Skip', 'the spin');
  await B.locator('.hub').click();
  await sees(B.locator('.winner-name'));
  const winner = await B.locator('.winner-name').textContent();
  const pointed = await underPointer(B);
  assert.equal(pointed.text, winner, 'the winner is the name under the pointer');
  assert.equal(pointed.slices, 8);
  await B.emulateMedia({ reducedMotion: 'reduce' });
  await sees(text(B, 'You are both keen'));

  await click(B.locator('.winner'), 'Go here tonight');
  await gone(B.locator('.winner'));
  await sees(B.locator('.pinned', { hasText: winner }));
  await sees(text(B, 'Planned for tonight'));

  // The other phone sees the plan, and both say they went.
  await catchUp(A);
  await tab(A, 'Plans');
  await sees(A.locator('.view-plans .row', { hasText: winner }));
  await tab(A, 'Tonight');
  await sees(A.locator('.pinned', { hasText: winner }));
  await A.locator('.pinned-main').click();
  await click(top(A), 'We went');
  await sees(sheetNamed(A, `How was ${winner}?`));

  // Sam's review; Alex cannot see it until theirs is saved.
  await score(A, 5);
  await top(A).getByLabel('What do we order again?').fill('cacio e pepe');
  await top(A).getByLabel('What did it cost, for both?').fill('2400');
  await click(top(A), 'Save review');
  await until(() => hub.db.visits[0]?.reviews.a, 'the first review');
  await until(async () => !(await sheetNamed(A, `How was ${winner}?`).count()), 'the review form to close');
  await closeSheets(A);

  await catchUp(B);
  await tab(B, 'Been');
  await sees(B.getByText('Waiting for your score'));
  await sees(B.getByText('Scored. Add yours to see.'));
  assert.equal(await text(B, 'cacio e pepe').count(), 0, 'Sam’s review is covered');
  await click(B.locator('.view-been'), 'Add yours');
  await sees(sheetNamed(B, `How was ${winner}?`));
  await sees(top(B).getByText('Sam has scored it. Save yours to see.'));
  assert.equal(await text(B, 'cacio e pepe').count(), 0, 'and still covered in the form');
  await score(B, 3);
  await top(B).getByLabel('Anything to remember?').fill('Ask for the window');
  await click(top(B), 'Save review');
  await sees(sheetNamed(B, winner).getByText('cacio e pepe'));
  await click(top(B), 'Done');
  await noSheets(B);
  await sees(text(B, 'You disagree on this one'));
  await catchUp(A);
  await tab(A, 'Been');
  await sees(A.getByText('Ask for the window'));
  const stats = B.locator('.view-been .been-stats');
  for (const line of ['Places tried', 'This year', 'Average spend, for two', '฿2,400', `${winner}, 4`, `${winner}, 5 and 3`]) {
    await sees(stats.getByText(line));
  }
  await Promise.all([a.context.close(), b.context.close()]);
}

/** An edit clash, remove and undo, and the shortlist reveal. */
async function together(problems) {
  const hub = fakeHub();
  hub.write({ ...hub.db, people: { a: 'Sam', b: 'Alex' }, seeded: false });
  const [a, b] = await Promise.all(['a', 'b'].map((me) => phone(browser, site, { name: `together ${me}`, hub, problems })));
  const [A, B] = [a.page, b.page];
  await Promise.all([A.goto(linkTo(hub, 'a')), B.goto(linkTo(hub, 'b'))]);
  const kaiju = () => hub.db.places.find((p) => p.name.startsWith('Kaiju'));

  // Both open the same place to edit. B saves first.
  for (const page of [A, B]) {
    await tab(page, 'Places');
    await row(page, 'Kaiju').locator('.row-main').click();
    await click(top(page), 'Edit place');
    await sees(sheetNamed(page, 'Edit place'));
  }
  await top(B).getByLabel('Note (optional)').fill('Sit at the bar');
  await click(top(B), 'Save');
  await until(() => kaiju().note === 'Sit at the bar', 'the first edit');
  await top(A).getByLabel('Note (optional)').fill('Book ahead');
  await click(top(A), 'Save');
  await sees(top(A).getByText('Alex changed this while you were editing.'));
  await sees(top(A).getByText('Yours: Book ahead'));
  await sees(top(A).getByText('Alex’s: Sit at the bar'.replace('’', "'")));
  await shot(A, 'edit-clash');
  await click(top(A), 'Save this version');
  await until(() => kaiju().note === 'Book ahead', 'my version');
  await closeSheets(A);
  await closeSheets(B);

  // Remove, then Undo.
  await row(A, 'Somsak').locator('.row-main').click();
  await click(top(A), 'Remove from the list');
  await sees(text(A, 'Removed Somsak'));
  await noSheets(A);
  assert.equal(await row(A, 'Somsak').count(), 0);
  await click(A, 'Undo');
  await sees(row(A, 'Somsak'));
  await until(() => !hub.db.places.find((p) => p.name === 'Somsak').removedAt, 'the undo');

  // Each picks in private; the picks show when both are done.
  for (const page of [A, B]) await tab(page, 'Tonight');
  const pick = async (page, names) => {
    await click(page.locator('.view-tonight'), 'Shortlist', false);
    await sees(sheetNamed(page, 'Tonight’s shortlist'));
    for (const name of names) await top(page).locator('.row-check', { hasText: name }).getByRole('checkbox').check();
    await click(top(page), 'Done picking');
  };
  await pick(A, ['Kaiju', 'Sorellina', 'Somsak']);
  await sees(top(A).getByText('Alex has not finished picking.'));
  await sees(A.locator('.chip', { hasText: 'Shortlist, waiting for Alex' }));
  await click(B.locator('.view-tonight'), 'Shortlist', false);
  assert.equal(await top(B).locator('.row-check input:checked').count(), 0, 'Sam’s picks are not shown to Alex');
  await top(B).locator('.sheet-close').click();
  await noSheets(B);
  await pick(B, ['Sorellina']);
  await sees(top(B).getByText('You both picked Sorellina'));
  // The other phone hears of it at its next refresh.
  await catchUp(A);
  await sees(top(A).getByText('You both picked Sorellina'));
  await click(top(B), 'Go here tonight');
  await sees(B.locator('.pinned', { hasText: 'Sorellina' }));
  await Promise.all([a.context.close(), b.context.close()]);
}

/** Offline spin, a refused save keeping its text, a dead token, and opening offline. */
async function trouble(problems) {
  const hub = fakeHub();
  hub.write({ ...hub.db, people: { a: 'Sam', b: 'Alex' }, seeded: false });
  const a = await phone(browser, site, { name: 'trouble', hub, problems, sw: true });
  const A = a.page;
  await A.goto(linkTo(hub, 'a'));
  await sees(button(A, '9 places on the wheel'));
  await A.evaluate(() => navigator.serviceWorker.ready);
  await A.waitForFunction(() => !!navigator.serviceWorker.controller);

  await a.setOffline(true);
  await sees(text(A, 'Offline. You can read and spin, but not save.'));
  await A.locator('.hub').click();
  await sees(A.locator('.winner-name'));
  assert.equal(await button(A.locator('.winner'), 'Go here tonight').isDisabled(), true);
  await shot(A, 'winner-offline');
  await click(A.locator('.winner'), 'Close');
  await gone(A.locator('.winner'));
  await tab(A, 'Add');
  await top(A).getByLabel('Google Maps links or names, one per line').fill('Night Market Noodles');
  await sees(top(A).getByText('You are offline. Your text is safe here.'));
  assert.equal(await button(top(A), 'Add').isDisabled(), true);
  await shot(A, 'add-offline');
  await closeSheets(A);
  await settledHistory(A);

  // Closed and opened again with no network: the app and the last list are both there.
  await A.reload();
  await sees(button(A, '9 places on the wheel'));
  await sees(text(A, 'Offline. You can read and spin, but not save.'));
  await tab(A, 'Add');
  assert.equal(await top(A).getByLabel('Google Maps links or names, one per line').inputValue(), 'Night Market Noodles');
  await a.setOffline(false);
  await until(() => button(top(A), 'Add').isEnabled(), 'being back online');

  // A save that fails on the way keeps the form and its text.
  hub.failNext(500, 500, 500);
  await click(top(A), 'Add');
  await sees(top(A).getByText(/^Not saved\.|Could not/));
  await shot(A, 'add-failed');
  assert.equal(await top(A).getByLabel('Google Maps links or names, one per line').inputValue(), 'Night Market Noodles');
  hub.failures.length = 0;
  await click(top(A), 'Try again');
  await sees(sheetNamed(A, 'Added Night Market Noodles'));
  await click(top(A), 'Done');
  await noSheets(A);

  // The token is revoked.
  hub.revoked = true;
  await A.evaluate(() => dispatchEvent(new Event('online')));
  await sees(text(A, 'This private link has stopped working.'));
  await click(A, 'How');
  await click(top(A), 'Paste a new link');
  await sees(A.getByRole('heading', { name: 'This link has stopped working' }));
  await sees(A.locator('main.locked'));
  await A.getByLabel('Or paste a new link here').fill(linkTo(hub, 'a'));
  await click(A, 'Open the list');
  await sees(text(A, 'That link does not open this list.'));
  await shot(A, 'refused-after-paste');
  await click(A, 'Use this phone only');
  await sees(button(A, '9 places on the wheel'));
  assert.ok(!A.url().includes('token='), 'the dead token leaves the address');
  await a.context.close();
}

/** The ticks of the first version of the page carry over. */
async function upgrade(problems) {
  const a = await phone(browser, site, { name: 'upgrade', problems });
  await a.context.addInitScript(
    (ids) => localStorage.setItem('restaurants:unticked:v1', JSON.stringify(ids)),
    LIST.restaurants.slice(0, 2).map((r) => r.id),
  );
  await a.page.goto(site.url);
  await sees(button(a.page, '7 of 9 on the wheel'));
  await click(a.page, '7 of 9 on the wheel');
  assert.equal(await top(a.page).locator('.row-check input:checked').count(), 7);
  await a.context.close();
}

// ---- every screen ----

/** A list with something in every state. */
function busyDb() {
  const now = new Date().toISOString();
  const day = tonight(Date.now());
  let db = seedDb(LIST);
  let n = 0;
  const run = (action, me = 'a') => {
    const out = apply(db, action, { me, now, newId: () => `fixture-${++n}` });
    db = out.db;
    return out.result;
  };
  const [sparrow, kaiju, sorellina, rangoon, saphan] = db.places.map((p) => p.id);
  run({ type: 'setPeople', a: 'Sam', b: 'Alex' });
  const long = run({ type: 'addPlaces', text: 'ร้านก๋วยเตี๋ยวเรือป้าแจ๋ว ซอยสุขุมวิท 49 ชั้นบน\nThe Very Long Named Restaurant And Wine Bar Of Upper Sukhumvit Road' }).added;
  for (const id of [kaiju, sorellina, long[0].id]) run({ type: 'setKeen', id, keen: true });
  for (const id of [sorellina, rangoon]) run({ type: 'setKeen', id, keen: true }, 'b');
  const tag = (id, changes) => run({ type: 'editPlace', id, rev: db.places.find((p) => p.id === id).rev, changes });
  tag(sorellina, { cuisines: ['Italian'], price: 3, occasions: ['Date night'], phone: '02 123 4567', bookingUrl: 'https://example.com/book', note: 'Ask for the terrace.\nCash is fine.' });
  tag(kaiju, { cuisines: ['Japanese'], price: 2 });
  tag(rangoon, { cuisines: ['Burmese'], price: 2, occasions: ['With friends'] });
  const visit = (placeId, days, spend, a, b) => {
    const v = run({ type: 'saveVisit', placeId, planId: null, date: addDays(day, -days), spend });
    for (const [me, rating] of [['a', a], ['b', b]]) {
      if (rating) run({ type: 'saveReview', visitId: v.id, rating, line: 'Loud but worth it', orderAgain: 'cacio e pepe', goBack: 'yes' }, me);
    }
    return v;
  };
  visit(sorellina, 40, 2400, 5, 4);
  visit(sorellina, 9, 3100, 5, 5);
  visit(kaiju, 3, 1800, 5, 2);
  visit(rangoon, 20, null, null, 4);
  run({ type: 'savePlan', placeId: sorellina, date: day, time: '23:59', note: 'Table outside, bring cash', booked: true, booker: 'b' });
  run({ type: 'savePlan', placeId: kaiju, date: addDays(day, 3), time: null, note: null, booked: false, booker: 'a' });
  run({ type: 'savePlan', placeId: saphan, date: addDays(day, -2), time: '19:00', note: null, booked: false, booker: null });
  const [lost] = run({ type: 'addPlaces', text: 'https://maps.app.goo.gl/lost999' }).added;
  run({ type: 'resolvePlace', id: lost.id, url: lost.url, outcome: { ok: false, error: 'The link could not be read. Type the name instead.' } });
  return { db, ids: { sparrow, kaiju, sorellina, rangoon } };
}

const SIZES = [['390', 390, 664], ['320', 320, 568], ['1280', 1280, 800]];
const SCHEMES = ['light', 'dark'];

/** Each state once, then checked and pictured at every width in light and dark. */
async function look(page, name, problems) {
  for (const [label, width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    for (const scheme of SCHEMES) {
      await page.emulateMedia({ colorScheme: scheme });
      // Layout follows a resize a frame or two later.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 60))));
      await audit(page, `${name} at ${label} ${scheme}`, problems);
      if (shooting) await shot(page, `${name}-${label}-${scheme}`);
    }
  }
  await page.setViewportSize({ width: 390, height: 664 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 60))));
}

async function tour(problems) {
  const { db } = busyDb();
  const hub = fakeHub(serialize(db));
  const a = await phone(browser, site, { name: 'tour', hub, problems });
  const A = a.page;
  await A.goto(linkTo(hub, 'a'));
  await sees(A.locator('.pinned'));
  await look(A, 'tonight', problems);
  await A.locator('.hub').click();
  await sees(A.locator('.winner-name'));
  await look(A, 'winner', problems);
  await click(A.locator('.winner'), 'Close');
  await gone(A.locator('.winner'));
  await A.emulateMedia({ reducedMotion: 'no-preference' });
  await A.locator('.hub').click();
  await A.waitForTimeout(900);
  await shot(A, 'spinning');
  await A.locator('.hub').click();
  await sees(A.locator('.winner-name'));
  await click(A.locator('.winner'), 'Close');
  await gone(A.locator('.winner'));
  await A.emulateMedia({ reducedMotion: 'reduce' });

  await click(A, 'places on the wheel', false);
  await look(A, 'on-the-wheel', problems);
  await closeSheets(A);
  await click(A.locator('.view-tonight'), 'Filter', false);
  await look(A, 'filters', problems);
  await closeSheets(A);
  await click(A.locator('.view-tonight'), 'Shortlist', false);
  await look(A, 'shortlist-picking', problems);
  for (const name of ['Kaiju', 'Sorellina']) await top(A).locator('.row-check', { hasText: name }).getByRole('checkbox').check();
  await click(top(A), 'Done picking');
  await sees(top(A).getByText('has not finished picking.'));
  await look(A, 'shortlist-waiting', problems);
  await closeSheets(A);
  const withPicks = hub.db;
  withPicks.shortlists[tonight(Date.now())].b = { placeIds: withPicks.shortlists[tonight(Date.now())].a.placeIds, done: true };
  hub.write(withPicks);
  await A.evaluate(() => dispatchEvent(new Event('online')));
  await sees(A.locator('.chip', { hasText: 'Shortlist ready' }));
  await click(A.locator('.view-tonight'), 'Shortlist ready');
  await look(A, 'shortlist-reveal', problems);
  await closeSheets(A);

  await tab(A, 'Places');
  await look(A, 'places', problems);
  await A.getByLabel('Search places').fill('zzz');
  await look(A, 'places-no-match', problems);
  await A.getByLabel('Search places').fill('');

  await tab(A, 'Add');
  await sees(sheetNamed(A, 'Add places'));
  await look(A, 'add', problems);
  await top(A).getByLabel('Google Maps links or names, one per line').fill('Morning Glory\nKaiju\nhttps://example.com/not-maps\nhttps://maps.app.goo.gl/zzTop123');
  await click(top(A), 'Add');
  await sees(sheetNamed(A, 'Added 2 places'));
  await look(A, 'add-result', problems);
  await click(top(A), 'Add details');
  await look(A, 'quick-details', problems);
  await closeSheets(A);

  await row(A, 'Sorellina').locator('.row-main').click();
  await sees(sheetNamed(A, 'Sorellina'));
  await look(A, 'place-planned', problems);
  await top(A).locator('.sheet-scroll').evaluate((n) => (n.scrollTop = n.scrollHeight / 2));
  await look(A, 'place-planned-scrolled', problems);
  await click(top(A), 'Remove from the list');
  await look(A, 'remove-ask', problems);
  await click(top(A), 'Keep it');
  await click(top(A), 'Edit place');
  await look(A, 'edit-place', problems);
  await top(A).locator('.sheet-close').click();
  await click(top(A), 'Change', true);
  await sees(sheetNamed(A, 'Change the plan'));
  await look(A, 'plan-form', problems);
  await closeSheets(A);
  await row(A, 'ร้านก๋วย').locator('.row-main').click();
  await look(A, 'place-thai', problems);
  await click(top(A), 'Plan it');
  await look(A, 'plan-new', problems);
  await closeSheets(A);
  await row(A, 'Very Long Named').locator('.row-main').click();
  await look(A, 'place-long-name', problems);
  await closeSheets(A);

  await row(A, 'Could not find its name').count();
  await look(A, 'places-failed-lookup', problems);
  await click(A, 'Name it');
  await look(A, 'name-it', problems);
  await closeSheets(A);
  await tab(A, 'Plans');
  await look(A, 'plans', problems);
  await tab(A, 'Been');
  await look(A, 'been', problems);

  // We went, its drawing, the form, and the reveal.
  await A.emulateMedia({ reducedMotion: 'no-preference' });
  await row(A, 'Somsak').count();
  await tab(A, 'Places');
  await row(A, 'Rangoon').locator('.row-main').click();
  await click(top(A), 'We went again');
  await A.waitForTimeout(500);
  await shot(A, 'we-went');
  await sees(sheetNamed(A, 'How was Rangoon Tea House Bangkok?'));
  await look(A, 'review', problems);
  await score(A, 4);
  await look(A, 'review-scored', problems);
  await click(top(A), 'Later');
  await sees(sheetNamed(A, 'Leave without saving?'));
  await look(A, 'leave-without-saving', problems);
  await click(top(A), 'Leave');
  await closeSheets(A);
  await tab(A, 'Been');
  await click(A.locator('.view-been'), 'Add yours');
  await score(A, 2);
  await click(top(A), 'Save review');
  await sees(top(A).getByRole('button', { name: 'Done' }));
  await look(A, 'review-reveal', problems);
  await closeSheets(A);
  await A.emulateMedia({ reducedMotion: 'reduce' });

  await A.getByRole('button', { name: /^Settings/ }).filter({ visible: true }).first().click();
  await look(A, 'settings', problems);
  await top(A).locator('.sheet-scroll').evaluate((n) => (n.scrollTop = n.scrollHeight));
  await look(A, 'settings-end', problems);
  await click(top(A), 'Forget this phone');
  await look(A, 'forget-ask', problems);
  await click(top(A), 'Keep it');
  await closeSheets(A);

  // Stale, offline and dead-link banners.
  await tab(A, 'Tonight');
  a.expected.push(/Failed to load resource/);
  hub.failNext(500);
  await A.evaluate(() => dispatchEvent(new Event('online')));
  await sees(text(A, 'Could not refresh.'));
  await look(A, 'banner-stale', problems);
  await a.setOffline(true);
  await sees(text(A, 'Offline. You can read and spin'));
  await look(A, 'banner-offline', problems);
  await a.setOffline(false);
  hub.revoked = true;
  await A.evaluate(() => dispatchEvent(new Event('online')));
  await sees(text(A, 'This private link has stopped working.'));
  await look(A, 'banner-dead-link', problems);
  await click(A, 'How');
  await look(A, 'how-to-fix', problems);
  await click(top(A), 'Paste a new link');
  await sees(A.locator('main.locked'));
  await look(A, 'refused', problems);
  await a.context.close();
}

/** The empty and first-run states. */
async function empties(problems) {
  const a = await phone(browser, site, { name: 'empties', problems });
  const A = a.page;
  await A.goto(site.url);
  await sees(A.locator('.hub'));
  await look(A, 'first-run', problems);
  await tab(A, 'Plans');
  await look(A, 'plans-empty', problems);
  await tab(A, 'Been');
  await look(A, 'been-empty', problems);
  await tab(A, 'Places');
  await A.locator('.list-note').scrollIntoViewIfNeeded();
  await look(A, 'places-local-end', problems);
  await click(A, 'Share it with someone');
  await look(A, 'connect', problems);
  await closeSheets(A);
  await row(A, 'Kaiju').locator('.keen-button').click();
  await look(A, 'names', problems);
  await top(A).getByLabel('Fork').fill('Sam');
  await top(A).getByLabel('Spoon').fill('Alex');
  await click(top(A), 'Save names');
  await look(A, 'whose-phone', problems);
  await top(A).locator('.person-tile', { hasText: 'Sam' }).click();
  await noSheets(A);

  await tab(A, 'Tonight');
  await click(A, '9 places on the wheel');
  await click(top(A), 'Select none');
  await closeSheets(A);
  await sees(text(A, 'The wheel is empty'));
  await look(A, 'wheel-empty', problems);
  await click(A, 'Put all 9 back');
  await click(A.locator('.view-tonight'), 'Been before');
  await sees(text(A, 'Nothing matches'));
  await look(A, 'nothing-matches', problems);
  await click(A.locator('.view-tonight'), 'Clear filters');
  await click(A, '9 places on the wheel');
  await click(top(A), 'Select none');
  await top(A).locator('.row-check input').first().check();
  await closeSheets(A);
  await sees(text(A, 'The only one left.'));
  await look(A, 'one-left', problems);
  await A.locator('.hub').click();
  await click(A.locator('.winner'), 'Not tonight');
  await sees(text(A, 'is out until tomorrow'));

  // A slow push picks nothing; then one phone passed between two for the shortlist.
  await A.goto(site.url);
  await click(A, 'on the wheel', false);
  await click(top(A), 'Start over');
  await closeSheets(A);
  await A.emulateMedia({ reducedMotion: 'no-preference' });
  const disc = await A.locator('.wheel-disc').boundingBox();
  const y = disc.y + 70;
  await A.mouse.move(disc.x + disc.width / 2 - 40, y);
  await A.mouse.down();
  await A.mouse.move(disc.x + disc.width / 2 + 40, y, { steps: 8 });
  await A.waitForTimeout(200);
  await A.mouse.up();
  await sees(text(A, 'Tap Spin to let it choose.'));
  await shot(A, 'slow-push');
  await A.emulateMedia({ reducedMotion: 'reduce' });
  await click(A.locator('.view-tonight'), 'Shortlist', false);
  await top(A).locator('.row-check', { hasText: 'Kaiju' }).getByRole('checkbox').check();
  await click(top(A), 'Done picking');
  await sees(top(A).getByText('Now pass the phone to Alex'));
  await look(A, 'pass-the-phone', problems);
  await click(top(A), 'Alex is ready');
  assert.equal(await top(A).locator('.row-check input:checked').count(), 0);
  await top(A).locator('.row-check', { hasText: 'Sorellina' }).getByRole('checkbox').check();
  await click(top(A), 'Done picking');
  await sees(top(A).getByText('No match'));
  await look(A, 'no-match-reveal', problems);
  await click(top(A), 'Spin all 2');
  await sees(A.locator('.chip', { hasText: 'From the shortlist' }));
  await sees(button(A, '2 places on the wheel'));
  await look(A, 'from-the-shortlist', problems);

  // Phone-only: a short link has no name until someone types one; a removed place can come back.
  await add(A, 'https://maps.app.goo.gl/noName42');
  await sees(top(A).getByText('Needs a name'));
  await look(A, 'needs-a-name', problems);
  await top(A).getByLabel('Name for link 1').fill('Corner Table');
  await click(top(A), 'Save names');
  await click(top(A), 'Done');
  await noSheets(A);
  await tab(A, 'Places');
  await row(A, 'Somsak').locator('.row-main').click();
  await click(top(A), 'Remove from the list');
  await noSheets(A);
  await add(A, 'Somsak');
  await sees(top(A).getByText('You removed these before'));
  await look(A, 'removed-before', problems);
  await click(top(A), 'Bring back');
  await sees(top(A).getByText('Back on the list'));
  await closeSheets(A);

  // Every place said "not tonight".
  const single = await phone(browser, site, { name: 'single', problems });
  const one = apply(seedDb({ version: 1, restaurants: LIST.restaurants.slice(0, 1) }), { type: 'setPeople', a: 'Sam', b: 'Alex' }, { me: 'a', now: new Date().toISOString(), newId: () => 'x' }).db;
  await single.context.addInitScript((db) => localStorage.setItem('restaurants:db:v2', db), serialize(one));
  await single.page.goto(site.url);
  await single.page.locator('.hub').click();
  await click(single.page.locator('.winner'), 'Not tonight');
  await sees(text(single.page, 'That was all of them'));
  await look(single.page, 'all-out', problems);
  await single.context.close();

  // No places at all.
  const none = await phone(browser, site, { name: 'no places', problems });
  await none.context.addInitScript(() =>
    localStorage.setItem('restaurants:db:v2', JSON.stringify({ version: 2, seeded: false, people: { a: null, b: null }, places: [], plans: [], visits: [], shortlists: {} })));
  await none.page.goto(site.url);
  await sees(text(none.page, 'Nothing to choose from yet'));
  await look(none.page, 'no-places', problems);
  await tab(none.page, 'Places');
  await look(none.page, 'places-empty', problems);
  await Promise.all([a.context.close(), none.context.close()]);
}

// ---- running ----

const only = process.argv[2];
const scenarios = Object.entries({ story, together, trouble, upgrade, tour, empties }).filter(([name]) => !only || name === only);
const started = Date.now();
const results = await Promise.all(
  scenarios.map(async ([name, run]) => {
    const problems = [];
    try {
      await run(problems);
    } catch (error) {
      problems.push(error.message.split('\n').slice(0, 14).join('\n'));
      for (const [i, context] of browser.contexts().entries()) {
        const page = context.pages()[0];
        if (page && shooting) await shot(page, `failed-${name}-${i}`).catch(() => {});
      }
    }
    const unique = [...new Set(problems)];
    console.log(`${unique.length ? 'not ok' : 'ok'} - ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    for (const problem of unique.slice(0, 30)) console.log(`    ${problem}`);
    if (unique.length > 30) console.log(`    and ${unique.length - 30} more`);
    return unique.length;
  }),
);
await browser.close();
await site.close();
const failed = results.filter(Boolean).length;
console.log(`e2e: ${scenarios.length - failed} of ${scenarios.length} scenarios passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
