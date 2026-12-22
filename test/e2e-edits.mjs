// node test/e2e-edits.mjs [name]. Two phones saving at cross purposes, a lost answer, and double taps,
// in a real browser against the fake GitHub.
import assert from 'node:assert/strict';
import { apply, seedDb, serialize } from '../site/app/core.js';
import { createFakeGitHub } from './fake-github.mjs';
import { launchChromium, phone, serve } from './e2e-kit.mjs';
import { LIST } from './helpers.mjs';

const browser = await launchChromium();
if (!browser) {
  console.log('e2e-edits: skipped. No Playwright with a downloaded Chromium was found on this machine.');
  process.exit(0);
}
const site = await serve();
const TODAY = '2026-12-24'; // a Thursday
const EVENING = `${TODAY}T19:00:00+07:00`;

/** A list of the seed places with whatever `build` does to it. -> {hub, ids, act} */
function shared(build = () => {}) {
  let n = 0;
  const run = (db, action, me) => apply(db, action, { me, now: EVENING, newId: () => `fixture-${++n}` });
  let db = run(seedDb(LIST), { type: 'setPeople', a: 'Sam', b: 'Alex' }, 'a').db;
  const ids = db.places.map((p) => p.id);
  build((action, me = 'a') => {
    const out = run(db, action, me);
    db = out.db;
    return out.result;
  }, ids);
  const hub = createFakeGitHub({ content: serialize(db) });
  /** The other phone saves. */
  const act = (action, me = 'b') => {
    const out = run(hub.db, action, me);
    hub.write(serialize(out.db));
    return out.result;
  };
  return { hub, ids, act };
}

/** A phone on the shared list. net.lose drops the next save's answer and the reads after it; net.gate holds saves. */
async function join(problems, hub, me, now = EVENING) {
  const net = { lose: false, deaf: false, gate: null };
  const through = {
    async handle(request) {
      if (net.deaf) return null;
      if (request.method === 'PUT' && net.gate) await net.gate;
      const out = await hub.handle(request);
      if (request.method !== 'PUT' || !net.lose) return out;
      Object.assign(net, { lose: false, deaf: true });
      return null;
    },
  };
  const self = await phone(browser, site, { name: me, hub: through, problems });
  self.expected.push(/Failed to load resource/);
  await self.page.clock.setFixedTime(new Date(now));
  await self.page.goto(`${site.url}#repo=${hub.repo}&token=${hub.token}&me=${me}`);
  await self.page.locator('.tabs button').first().waitFor();
  await self.page.waitForFunction(() => localStorage.getItem('restaurants:cache:v2') !== null);
  return { ...self, net };
}

const top = (page) => page.locator('dialog.sheet[open]:not(.closing)').last();
const button = (scope, name) => scope.getByRole('button', { name, exact: true }).first();
const click = (scope, name) => button(scope, name).click();
const tab = (page, name) => page.locator('.tabs button', { hasText: name }).click();
const sees = (locator) => locator.first().waitFor({ state: 'visible' });
const shown = (page, words) => sees(page.getByText(words).filter({ visible: true }));
const noSheets = (page) => page.waitForFunction(() => !document.querySelector('dialog.sheet'));
const twice = (locator) => locator.evaluate((node) => (node.click(), node.click()));
/** Look at the shared list now, as coming back to the page would. */
const back = async (phoneNow) => {
  phoneNow.net.deaf = false;
  await phoneNow.page.evaluate(() => dispatchEvent(new Event('online')));
};
const rest = () => new Promise((done) => setTimeout(done, 400));
async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    assert.ok(Date.now() < end, `timed out waiting for ${what}`);
    await rest();
  }
}
const gate = () => {
  let open;
  const promise = new Promise((done) => (open = done));
  return { promise, open };
};
const planned = (hub) => hub.db.plans.filter((p) => p.status === 'planned');
const planRow = (page, name) => page.locator('.view-plans .row-main', { hasText: name });

/** The winner screen for a place, by way of a wheel holding only it. */
async function winner(page) {
  await page.locator('.hub').click();
  await sees(page.locator('.winner'));
}

const planDinner = (run, placeId, more = {}) =>
  run({ type: 'savePlan', placeId, date: TODAY, time: '18:00', note: null, booked: false, booker: null, ...more });

const scenarios = {
  // Finding 4.
  async 'no Undo for a visit the other phone recorded'(problems) {
    const { hub, act, ids } = shared((run, ids) => planDinner(run, ids[0]));
    const b = await join(problems, hub, 'b');
    await tab(b.page, 'Plans');
    await sees(button(b.page, 'Yes, we went').or(b.page.locator('.view-plans .row-main')));
    // The plan is not due yet at 19:00 by the list's rule, so go from the place sheet.
    await planRow(b.page, hub.db.places[0].name).click();
    const visit = act({ type: 'saveVisit', id: 'theirs', placeId: ids[0], planId: hub.db.plans[0].id, date: TODAY }, 'a');
    act({ type: 'saveReview', visitId: visit.id, rating: 5 }, 'a');
    await click(top(b.page), 'We went');
    await sees(top(b.page).getByRole('button', { name: 'Later', exact: true }));
    await click(top(b.page), 'Later');
    await shown(b.page, 'Saved. You can review it later');
    assert.equal(await b.page.locator('.toast-action').count(), 0, 'Undo would remove the other person’s visit');
    await b.context.close();
  },

  // Finding 5.
  async 'a changed plan after a lost answer is saved'(problems) {
    const { hub } = shared();
    const a = await join(problems, hub, 'a');
    await winner(a.page);
    await click(a.page.locator('.winner'), 'Plan it');
    await top(a.page).getByText('18:00', { exact: true }).click();
    a.net.lose = true;
    await click(top(a.page), 'Save plan');
    await shown(a.page, 'Could not confirm it was saved. Check before trying again.');
    await back(a);
    assert.equal(planned(hub)[0].time, '18:00', 'the first save landed');
    await top(a.page).getByText('19:00', { exact: true }).click();
    await click(top(a.page), 'Try again');
    await until(() => planned(hub)[0].time === '19:00', 'the changed time to be saved');
    assert.equal(planned(hub).length, 1);
    await a.context.close();
  },

  async 'a plan changed by both after a lost answer asks'(problems) {
    const { hub, act } = shared();
    const a = await join(problems, hub, 'a');
    await winner(a.page);
    await click(a.page.locator('.winner'), 'Plan it');
    await top(a.page).getByText('18:00', { exact: true }).click();
    a.net.lose = true;
    await click(top(a.page), 'Save plan');
    await shown(a.page, 'Could not confirm it was saved. Check before trying again.');
    await back(a);
    act({ type: 'editPlan', id: planned(hub)[0].id, rev: 1, changes: { time: '20:00' } });
    await top(a.page).getByText('19:00', { exact: true }).click();
    await click(top(a.page), 'Try again');
    await shown(a.page, 'Alex changed this while you were editing.');
    assert.equal(planned(hub)[0].time, '20:00');
    await click(top(a.page), 'Save this version');
    await until(() => planned(hub)[0].time === '19:00', 'my version to be saved');
    await a.context.close();
  },

  // Finding 6.
  async 'two costs for one dinner are a choice'(problems) {
    const { hub, act } = shared((run, ids) => run({ type: 'saveVisit', id: 'v1', placeId: ids[0], date: TODAY, spend: 1000 }));
    const a = await join(problems, hub, 'a');
    await tab(a.page, 'Been');
    await click(a.page.locator('.view-been'), 'Add yours');
    await top(a.page).getByRole('radiogroup', { name: 'Rating' }).locator('input[tabindex="0"]').press('4');
    await top(a.page).getByLabel('What did it cost, for both?').fill('1600');
    act({ type: 'editVisit', id: 'v1', rev: 1, changes: { spend: 1800 } });
    await click(top(a.page), 'Save review');
    await shown(a.page, 'Alex changed this while you were editing.');
    assert.equal(hub.db.visits[0].spend, 1800, 'nothing is overwritten before the choice');
    await top(a.page).getByText('Alex\'s: 1800').click();
    await click(top(a.page), 'Save this version');
    await until(() => hub.db.visits[0].reviews.a, 'the review');
    assert.equal(hub.db.visits[0].spend, 1800);
    await a.context.close();
  },

  async 'a changed cost after a lost answer is saved without asking'(problems) {
    const { hub } = shared((run, ids) => run({ type: 'saveVisit', id: 'v1', placeId: ids[0], date: TODAY, spend: 1000 }));
    const a = await join(problems, hub, 'a');
    await tab(a.page, 'Been');
    await click(a.page.locator('.view-been'), 'Add yours');
    await top(a.page).getByRole('radiogroup', { name: 'Rating' }).locator('input[tabindex="0"]').press('4');
    await top(a.page).getByLabel('What did it cost, for both?').fill('1600');
    a.net.lose = true;
    await click(top(a.page), 'Save review');
    await shown(a.page, 'Could not confirm it was saved. Check before trying again.');
    await back(a);
    await top(a.page).getByLabel('What did it cost, for both?').fill('1700');
    await click(top(a.page), 'Try again');
    await until(() => hub.db.visits[0].reviews.a, 'the review');
    assert.equal(hub.db.visits[0].spend, 1700);
    await a.context.close();
  },

  async 'a choice made in one conflict round holds in the next'(problems) {
    const { hub, act, ids } = shared();
    const a = await join(problems, hub, 'a');
    await tab(a.page, 'Places');
    await a.page.locator('.view-places .row-main', { hasText: hub.db.places[0].name }).click();
    await click(top(a.page), 'Edit place');
    const sheet = top(a.page);
    await sheet.getByLabel('Phone (optional)').fill('081 000 0000');
    await sheet.getByRole('button', { name: 'Korean', exact: true }).click();
    const rev = () => hub.db.places[0].rev;
    act({ type: 'editPlace', id: ids[0], rev: rev(), changes: { cuisines: ['Italian'] } });
    await click(sheet, 'Save');
    await shown(a.page, 'Alex changed this while you were editing.');
    await sheet.getByText("Alex's: Italian").click();
    act({ type: 'editPlace', id: ids[0], rev: rev(), changes: { note: 'Ask for the corner' } });
    await click(sheet, 'Save this version');
    await until(() => hub.db.places[0].phone, 'my version to be saved');
    assert.deepEqual(hub.db.places[0].cuisines, ['Italian'], 'the cuisine I gave up came back');
    assert.equal(hub.db.places[0].phone, '081 000 0000');
    assert.equal(hub.db.places[0].note, 'Ask for the corner');
    await a.context.close();
  },

  async 'answering a plan leaves a corrected date alone'(problems) {
    const { hub, act, ids } = shared((run, ids) => planDinner(run, ids[0]));
    const b = await join(problems, hub, 'b');
    await tab(b.page, 'Plans');
    await planRow(b.page, hub.db.places[0].name).click();
    const visit = act({ type: 'saveVisit', id: 'theirs', placeId: ids[0], planId: hub.db.plans[0].id }, 'a');
    act({ type: 'editVisit', id: visit.id, rev: visit.rev, changes: { date: '2026-12-23' } }, 'a');
    await click(top(b.page), 'We went');
    await sees(top(b.page).getByRole('button', { name: 'Later', exact: true }));
    assert.deepEqual(hub.db.visits.map((v) => v.date), ['2026-12-23']);
    await b.context.close();
  },

  async 'no Undo for a visit changed after it landed'(problems) {
    const { hub, act } = shared((run, ids) => planDinner(run, ids[0]));
    const a = await join(problems, hub, 'a');
    await tab(a.page, 'Plans');
    await planRow(a.page, hub.db.places[0].name).click();
    a.net.lose = true;
    await click(top(a.page), 'We went');
    await shown(a.page, 'Could not confirm it was saved. Check before trying again.');
    await back(a);
    act({ type: 'editVisit', id: hub.db.visits[0].id, rev: 1, changes: { spend: 900 } });
    await click(top(a.page), 'Try again');
    await sees(top(a.page).getByRole('button', { name: 'Later', exact: true }));
    await click(top(a.page), 'Later');
    await shown(a.page, 'Saved. You can review it later');
    assert.equal(await a.page.locator('.toast-action').count(), 0, 'Undo would remove what Alex added');
    await a.context.close();
  },

  // Finding 7.
  async 'a cancelled plan is not edited'(problems) {
    const { hub, act } = shared((run, ids) => planDinner(run, ids[0]));
    const a = await join(problems, hub, 'a');
    await tab(a.page, 'Plans');
    await planRow(a.page, hub.db.places[0].name).click();
    await click(top(a.page), 'Change');
    await top(a.page).getByText('19:00', { exact: true }).click();
    act({ type: 'editPlan', id: hub.db.plans[0].id, rev: 1, changes: { status: 'cancelled' } });
    await click(top(a.page), 'Save plan');
    await shown(a.page, 'This plan was cancelled, so your changes were not saved.');
    assert.deepEqual([hub.db.plans[0].status, hub.db.plans[0].time], ['cancelled', '18:00']);
    assert.ok(await top(a.page).locator('.button.primary').isDisabled(), 'no saving over it');
    await a.context.close();
  },

  async 'a plan already gone to is not edited or removed'(problems) {
    const { hub, act, ids } = shared((run, ids) => planDinner(run, ids[0]));
    const a = await join(problems, hub, 'a');
    await tab(a.page, 'Plans');
    await planRow(a.page, hub.db.places[0].name).click();
    await click(top(a.page), 'Change');
    act({ type: 'saveVisit', id: 'v1', placeId: ids[0], planId: hub.db.plans[0].id, date: TODAY });
    await click(top(a.page), 'Remove plan');
    await shown(a.page, 'This dinner has already happened, so the plan was not changed.');
    assert.equal(hub.db.plans[0].status, 'went');
    await a.context.close();
  },

  // Finding 8.
  async 'yes for a half past midnight plan, the same night'(problems) {
    const { hub } = shared((run, ids) => planDinner(run, ids[0], { time: '00:30' }));
    const a = await join(problems, hub, 'a', '2026-12-25T02:45:00+07:00');
    // The plan is for the 24th's small hours' next day.
    const stored = hub.db;
    stored.plans[0].date = '2026-12-25';
    hub.write(stored);
    await a.page.reload();
    await tab(a.page, 'Plans');
    await click(a.page.locator('.view-plans'), 'Yes, we went');
    await until(() => hub.db.visits.length, 'the visit');
    assert.equal(hub.db.visits[0].date, '2026-12-25');
    assert.equal(hub.db.plans[0].status, 'went');
    await a.context.close();
  },

  // Finding 9.
  async 'a double tap saves one plan'(problems) {
    const { hub } = shared();
    const a = await join(problems, hub, 'a');
    await winner(a.page);
    const held = gate();
    a.net.gate = held.promise;
    const go = a.page.locator('.winner .button.primary');
    await twice(go);
    await go.evaluate((node) => node.click());
    const disabled = await go.getAttribute('aria-disabled');
    held.open();
    await until(() => planned(hub).length, 'the plan');
    await rest();
    assert.equal(hub.db.plans.length, 1);
    assert.equal(disabled, 'true');
    await a.context.close();
  },

  async 'double taps on the other save buttons save once'(problems) {
    const { hub } = shared((run, ids) => planDinner(run, ids[0]));
    const a = await join(problems, hub, 'a');
    await tab(a.page, 'Plans');
    await planRow(a.page, hub.db.places[0].name).click();
    const held = gate();
    a.net.gate = held.promise;
    const keen = () => top(a.page).locator('[data-key="keen"]');
    await keen().evaluate((node) => node.click());
    await keen().evaluate((node) => node.click()); // drawn again by now
    held.open();
    a.net.gate = null;
    await until(() => hub.db.places[0].keen.length, 'the keen mark');
    await rest();
    assert.deepEqual(hub.db.places[0].keen, ['a'], 'the second tap did not take it back');
    const commits = hub.commits.length;
    await click(top(a.page), 'Change');
    await twice(button(top(a.page), 'Remove plan'));
    await until(() => !planned(hub).length, 'the removal');
    await rest();
    assert.equal(hub.commits.length, commits + 1);
    await a.context.close();
  },

  // Finding 10.
  async 'a row opens the plan it shows'(problems) {
    const { hub } = shared((run, ids) => {
      planDinner(run, ids[0], { date: '2026-12-25', note: 'friday' });
      planDinner(run, ids[0], { date: '2026-12-26', note: 'saturday' });
    });
    const a = await join(problems, hub, 'a');
    await tab(a.page, 'Plans');
    await planRow(a.page, hub.db.places[0].name).nth(1).click();
    await sees(top(a.page).getByText('saturday'));
    await click(top(a.page), 'Change');
    assert.equal(await top(a.page).getByLabel('Note').inputValue(), 'saturday');
    await a.context.close();
  },
};

let failed = 0;
for (const [name, run] of Object.entries(scenarios)) {
  if (process.argv[2] && !name.includes(process.argv[2])) continue;
  const problems = [];
  try {
    await run(problems);
  } catch (error) {
    problems.push(error.message.split('\n').slice(0, 8).join('\n    '));
  }
  console.log(`${problems.length ? 'not ok' : 'ok'} - ${name}`);
  for (const problem of problems) console.log(`    ${problem}`);
  if (problems.length) failed++;
  await Promise.all(browser.contexts().map((c) => c.close()));
}
await browser.close();
await site.close();
process.exit(failed ? 1 : 0);
